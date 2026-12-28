/* ============================================================
   CLOUD SYNC  --  Supabase storage behind the existing app
   Loaded before every other app script.

   How it works (plain English):
   - The phone keeps its own copy (IndexedDB + localStorage), so
     every screen works exactly as before, and offline too.
   - Every change is also put in an "outbox" and sent to Supabase
     in the background. If you're offline it waits and retries.
   - When the app opens or comes back to the front, it sends the
     outbox, then pulls the cloud copy so phone and laptop match.
   - The first time a device that already has data signs in, that
     data is snapshotted (kept forever, on the device) and anything
     not yet in the cloud is offered for upload. Nothing is lost.

   Tables (see supabase/schema.sql):
     entries   : id, date, type, data (everything else, as JSON)
     app_state : key -> JSON value (settings, goals, weeks, monsters,
                 plus the app's one-time flags)
   ============================================================ */

const CLOUD_SESSION_KEY = 'tt_cloud_session';
const CLOUD_OUTBOX_KEY  = 'tt_outbox';
const CLOUD_ADOPTED_KEY = 'tt_cloud_adopted';   /* this device has done its first sync */
const CLOUD_SIG_KEY     = 'tt_cloud_sig';       /* fingerprint of the last cloud copy pulled */
const CLOUD_SYNCED_AT   = 'tt_cloud_synced_at';

/* localStorage key -> app_state key. JSON ones are stored as JSON,
   the flags as plain strings. */
const CLOUD_STATE_KEYS = {
  tt_config:           'settings',
  tt_goals:            'goals',
  tt_weeks:            'weeks',
  tt_monsters:         'monsters',
  tt_cfg_match_v2:     'flag:tt_cfg_match_v2',
  tt_match_entries_v2: 'flag:tt_match_entries_v2',
  tt_last_backup:      'flag:tt_last_backup',
};
const CLOUD_JSON_KEYS = new Set(['tt_config', 'tt_goals', 'tt_weeks', 'tt_monsters']);
const CLOUD_LS_FOR = Object.fromEntries(Object.entries(CLOUD_STATE_KEYS).map(([ls, k]) => [k, ls]));

const CLOUD_PAGE = 1000;   /* Supabase returns at most 1000 rows per request */
const CLOUD_BATCH = 200;   /* rows per upload request */

/* ----------------------------------------------------------
   Watch localStorage: any write to a synced key is queued.
   This catches every save path in the app without touching it.
   ---------------------------------------------------------- */
const _lsSet    = Storage.prototype.setItem;
const _lsRemove = Storage.prototype.removeItem;
let _cloudMuted = false;   /* true while writing a pulled cloud copy */

Storage.prototype.setItem = function (k, v) {
  _lsSet.call(this, k, v);
  if (this === window.localStorage && !_cloudMuted && k in CLOUD_STATE_KEYS) cloudQueueState(k);
};
Storage.prototype.removeItem = function (k) {
  _lsRemove.call(this, k);
  if (this === window.localStorage && !_cloudMuted && k in CLOUD_STATE_KEYS) cloudQueueState(k);
};

function cloudMutedWrite(fn) {
  _cloudMuted = true;
  try { fn(); } finally { _cloudMuted = false; }
}

/* ----------------------------------------------------------
   Session (email + password login)
   ---------------------------------------------------------- */
let _cloudSession = null;
let _refreshing   = null;

function cloudLoadSession() {
  if (_cloudSession) return _cloudSession;
  try { _cloudSession = JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY)); } catch { _cloudSession = null; }
  return _cloudSession;
}

function cloudSaveSession(s) {
  _cloudSession = s ? {
    access_token:  s.access_token,
    refresh_token: s.refresh_token,
    expires_at:    s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
    email:         s.user?.email || _cloudSession?.email || '',
    user_id:       s.user?.id || _cloudSession?.user_id || '',
  } : null;
  if (_cloudSession) _lsSet.call(localStorage, CLOUD_SESSION_KEY, JSON.stringify(_cloudSession));
  else _lsRemove.call(localStorage, CLOUD_SESSION_KEY);
}

function cloudSignedIn() { return !!cloudLoadSession()?.refresh_token; }
function cloudEmail()    { return cloudLoadSession()?.email || ''; }

class CloudAuthError extends Error {}
class CloudOfflineError extends Error {}

async function cloudAuthRequest(grant, body) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch { throw new CloudOfflineError('No connection'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json.error_description || json.msg || json.message || `Login failed (${res.status})`;
    throw new CloudAuthError(msg === 'Invalid login credentials' ? 'Wrong email or password.' : msg);
  }
  return json;
}

async function cloudSignIn(email, password) {
  cloudSaveSession(await cloudAuthRequest('password', { email, password }));
}

/* A valid access token, refreshing it when it is about to expire */
async function cloudToken() {
  const s = cloudLoadSession();
  if (!s?.refresh_token) throw new CloudAuthError('Signed out');
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  if (!_refreshing) {
    _refreshing = cloudAuthRequest('refresh_token', { refresh_token: s.refresh_token })
      .then(json => { cloudSaveSession(json); return json.access_token; })
      .catch(err => { if (err instanceof CloudAuthError) cloudSaveSession(null); throw err; })
      .finally(() => { _refreshing = null; });
  }
  return _refreshing;
}

/* ----------------------------------------------------------
   Database requests (Supabase REST)
   ---------------------------------------------------------- */
async function cloudApi(path, { method = 'GET', body, prefer, headers = {} } = {}) {
  const token = await cloudToken();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new CloudOfflineError('No connection'); }
  if (res.status === 401) { cloudSaveSession(null); throw new CloudAuthError('Signed out'); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.message || `Cloud error ${res.status}`);
  }
  return res.status === 204 || method !== 'GET' ? null : res.json();
}

function entryToRow(e) {
  const { id, date, type, ...data } = e;
  return { id, date, type, data };
}

function rowToEntry(r) {
  return { ...r.data, id: r.id, date: r.date, type: r.type };
}

function cloudIdList(ids) {
  return `(${ids.map(id => `"${String(id).replace(/"/g, '')}"`).join(',')})`;
}

/* Everything in the cloud: { entries, state: {lsKey: string}, sig } */
async function cloudFetchAll() {
  const rows = [];
  for (let offset = 0; ; offset += CLOUD_PAGE) {
    const page = await cloudApi(
      `entries?select=id,date,type,data,updated_at&order=id&limit=${CLOUD_PAGE}&offset=${offset}`);
    rows.push(...page);
    if (page.length < CLOUD_PAGE) break;
  }
  const stateRows = await cloudApi('app_state?select=key,value,updated_at');
  const state = {};
  stateRows.forEach(r => {
    const ls = CLOUD_LS_FOR[r.key];
    if (!ls) return;
    state[ls] = CLOUD_JSON_KEYS.has(ls) ? JSON.stringify(r.value) : String(r.value);
  });
  const latest = [...rows, ...stateRows].reduce((m, r) => r.updated_at > m ? r.updated_at : m, '');
  return {
    entries: rows.map(rowToEntry),
    state,
    sig: `${rows.length}|${stateRows.length}|${latest}`,
  };
}

/* ----------------------------------------------------------
   Outbox: changes waiting to be sent
     entries    : { id: {op:'put', row} | {op:'delete'} }
     state      : { lsKey: n }   (latest value is read when sending)
     replaceAll : true after an import (cloud entries wiped first)
   ---------------------------------------------------------- */
function cloudLoadOutbox() {
  try {
    const o = JSON.parse(localStorage.getItem(CLOUD_OUTBOX_KEY));
    if (o && o.entries && o.state) return o;
  } catch { /* fall through */ }
  return { entries: {}, state: {}, replaceAll: false };
}

function cloudSaveOutbox(o) {
  _lsSet.call(localStorage, CLOUD_OUTBOX_KEY, JSON.stringify(o));
}

function cloudPendingCount() {
  const o = cloudLoadOutbox();
  return Object.keys(o.entries).length + Object.keys(o.state).length + (o.replaceAll ? 1 : 0);
}

/* Goes up with every change made on this device, so a pull can tell that
   something was logged while it was running, even if it's already sent */
let _cloudEdits = 0;

function cloudQueueEntries(entries) {
  _cloudEdits++;
  const o = cloudLoadOutbox();
  entries.forEach(e => { o.entries[e.id] = { op: 'put', row: entryToRow(e) }; });
  cloudSaveOutbox(o);
  cloudScheduleFlush();
}

function cloudQueueEntry(entry)  { cloudQueueEntries([entry]); }

function cloudQueueDelete(id) {
  _cloudEdits++;
  const o = cloudLoadOutbox();
  o.entries[id] = { op: 'delete' };
  cloudSaveOutbox(o);
  cloudScheduleFlush();
}

/* Import: the cloud's entries are replaced by these */
function cloudQueueReplaceAll(entries) {
  _cloudEdits++;
  const o = cloudLoadOutbox();
  o.replaceAll = true;
  o.entries = {};
  entries.forEach(e => { o.entries[e.id] = { op: 'put', row: entryToRow(e) }; });
  cloudSaveOutbox(o);
  cloudScheduleFlush();
}

function cloudQueueState(lsKey) {
  _cloudEdits++;
  const o = cloudLoadOutbox();
  o.state[lsKey] = (o.state[lsKey] || 0) + 1;
  cloudSaveOutbox(o);
  cloudScheduleFlush();
}

/* ----------------------------------------------------------
   Send the outbox. Only what was sent is removed, so a change
   made while sending is kept for the next round.
   Returns true when the outbox is empty afterwards.
   ---------------------------------------------------------- */
let _flushing = null;
let cloudLastError = '';   /* shown in Settings when an upload keeps failing */
let _flushTimer = null;

function cloudScheduleFlush() {
  if (!cloudSignedIn()) return;
  clearTimeout(_flushTimer);
  _flushTimer = setTimeout(() => cloudFlush().catch(() => {}), 400);
}

function cloudFlush() {
  if (_flushing) return _flushing;
  _flushing = (async () => {
    try { const r = await cloudFlushOnce(); cloudLastError = ''; return r; }
    catch (err) { cloudLastError = err.message; throw err; }
    finally { _flushing = null; cloudNotify(); }
  })();
  return _flushing;
}

async function cloudFlushOnce() {
  const sent = cloudLoadOutbox();
  const ids  = Object.keys(sent.entries);
  const keys = Object.keys(sent.state);
  if (!sent.replaceAll && !ids.length && !keys.length) return true;

  if (sent.replaceAll) {
    await cloudApi('entries?id=not.is.null', { method: 'DELETE', prefer: 'return=minimal' });
    const o = cloudLoadOutbox(); o.replaceAll = false; cloudSaveOutbox(o);
  }

  const puts = ids.filter(id => sent.entries[id].op === 'put').map(id => sent.entries[id].row);
  const dels = ids.filter(id => sent.entries[id].op === 'delete');
  for (let i = 0; i < puts.length; i += CLOUD_BATCH) {
    await cloudApi('entries?on_conflict=id', {
      method: 'POST', body: puts.slice(i, i + CLOUD_BATCH),
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }
  for (let i = 0; i < dels.length; i += CLOUD_BATCH) {
    await cloudApi(`entries?id=in.${encodeURIComponent(cloudIdList(dels.slice(i, i + CLOUD_BATCH)))}`,
      { method: 'DELETE', prefer: 'return=minimal' });
  }

  for (const ls of keys) {
    const key = CLOUD_STATE_KEYS[ls];
    const raw = localStorage.getItem(ls);
    if (raw === null) {
      await cloudApi(`app_state?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE', prefer: 'return=minimal' });
    } else {
      const value = CLOUD_JSON_KEYS.has(ls) ? JSON.parse(raw) : raw;
      await cloudApi('app_state?on_conflict=user_id,key', {
        method: 'POST', body: { key, value },
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
    }
  }

  /* Remove what was sent, unless it changed again meanwhile */
  const now = cloudLoadOutbox();
  ids.forEach(id => {
    if (JSON.stringify(now.entries[id]) === JSON.stringify(sent.entries[id])) delete now.entries[id];
  });
  keys.forEach(k => { if (now.state[k] === sent.state[k]) delete now.state[k]; });
  cloudSaveOutbox(now);
  return !Object.keys(now.entries).length && !Object.keys(now.state).length && !now.replaceAll;
}

/* ----------------------------------------------------------
   Pull: write the cloud copy onto this device. Anything logged while
   it's being written is kept on top of it.
   ---------------------------------------------------------- */
async function cloudApplyLocal(cloud) {
  const edits = _cloudEdits;
  await openDB();
  const tx    = _db.transaction([STORE], 'readwrite');
  const store = tx.objectStore(STORE);
  store.clear().onsuccess = () => {
    const o = cloudLoadOutbox();
    if (!o.replaceAll) cloud.entries.forEach(e => store.put(e));
    Object.entries(o.entries).forEach(([id, x]) => x.op === 'put' ? store.put(rowToEntry(x.row)) : store.delete(id));
  };
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror    = ev => reject(ev.target.error);
  });

  const waiting = cloudLoadOutbox().state;   /* changed here since the pull: ours is newer */
  cloudMutedWrite(() => {
    Object.keys(CLOUD_STATE_KEYS).forEach(ls => {
      if (ls in waiting) return;
      if (ls in cloud.state) localStorage.setItem(ls, cloud.state[ls]);
      else localStorage.removeItem(ls);
    });
  });

  /* Drop the in-memory copies so every screen reads the new data */
  _weeks = null;
  _monsters = null;
  /* Something changed meanwhile: forget the fingerprint so the next sync pulls again */
  if (_cloudEdits === edits) _lsSet.call(localStorage, CLOUD_SIG_KEY, cloud.sig);
  else _lsRemove.call(localStorage, CLOUD_SIG_KEY);
  CONFIG = loadConfig();   /* may re-run a settings migration; that is queued as normal */
}

/* ----------------------------------------------------------
   Full sync: send, then pull if anything changed.
   Returns 'changed' | 'same' | 'offline' | 'signed-out'
   ---------------------------------------------------------- */
let _syncing = null;

function cloudSync() {
  if (_syncing) return _syncing;
  _syncing = (async () => {
    try {
      if (!cloudSignedIn()) return 'signed-out';
      for (let i = 0; i < 3; i++) {
        const empty = await cloudFlush();
        if (!empty) return 'offline';
        const edits = _cloudEdits;
        const cloud = await cloudFetchAll();
        _lsSet.call(localStorage, CLOUD_SYNCED_AT, new Date().toISOString());
        /* Logged during the download: that copy may be out of date, so send and fetch again */
        if (_cloudEdits !== edits || cloudPendingCount()) continue;
        if (cloud.sig === localStorage.getItem(CLOUD_SIG_KEY)) return 'same';
        await cloudApplyLocal(cloud);
        return 'changed';
      }
      return 'same';   /* still logging: pull next time */
    } catch (err) {
      if (err instanceof CloudAuthError) return 'signed-out';
      return 'offline';
    } finally {
      _syncing = null;
      cloudNotify();
    }
  })();
  return _syncing;
}

function cloudLastSynced() {
  const ts = localStorage.getItem(CLOUD_SYNCED_AT);
  return ts ? new Date(ts) : null;
}

/* Settings shows sync status; it registers here to be told of changes */
let cloudOnChange = null;
function cloudNotify() { if (typeof cloudOnChange === 'function') cloudOnChange(); }

/* ----------------------------------------------------------
   First sync on this device
   If the device already has data: snapshot it (kept on the
   device, never deleted), then offer to upload anything the
   cloud doesn't have yet.
   ---------------------------------------------------------- */
const SNAPSHOT_DB = 'training-tracker-presync';

async function cloudSnapshotLocal(entries, state) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(SNAPSHOT_DB, 1);
    req.onupgradeneeded = e => e.target.result.createObjectStore('snapshots', { keyPath: 'taken' });
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = e => reject(e.target.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['snapshots'], 'readwrite');
    tx.objectStore('snapshots').put({ taken: new Date().toISOString(), entries, state });
    tx.oncomplete = resolve;
    tx.onerror    = e => reject(e.target.error);
  });
  db.close();
}

function cloudParse(raw, fallback) {
  try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}

/* What this device has that the cloud doesn't */
function cloudLocalExtras(localEntries, localState, cloud) {
  const cloudIds = new Set(cloud.entries.map(e => e.id));
  const entries  = localEntries.filter(e => !cloudIds.has(e.id));

  const lm = cloudParse(localState.tt_monsters, {});
  const cm = cloudParse(cloud.state.tt_monsters, {});
  const cloudCans = new Set((cm.cans || []).map(c => c.id));
  const cans = (lm.cans || []).filter(c => !cloudCans.has(c.id));
  const targets = Object.fromEntries(Object.entries(lm.targets || {}).filter(([k]) => !(k in (cm.targets || {}))));

  const lw = cloudParse(localState.tt_weeks, {});
  const cw = cloudParse(cloud.state.tt_weeks, {});
  const weeks = {};
  Object.entries(lw).forEach(([mon, rec]) => {
    const extra = Object.fromEntries(Object.entries(rec).filter(([f]) => !(f in (cw[mon] || {}))));
    if (Object.keys(extra).length) weeks[mon] = extra;
  });

  const lg = cloudParse(localState.tt_goals, []);
  const cg = cloudParse(cloud.state.tt_goals, null);
  const cloudGoalIds = new Set((cg || []).map(g => g.id));
  const goals = cg === null ? lg : lg.filter(g => !cloudGoalIds.has(g.id));

  const state = {};   /* flags and settings the cloud has never had */
  ['tt_config', 'tt_cfg_match_v2', 'tt_match_entries_v2', 'tt_last_backup'].forEach(k => {
    if (localState[k] != null && !(k in cloud.state)) state[k] = localState[k];
  });

  const count = entries.length + cans.length + Object.keys(targets).length
    + Object.keys(weeks).length + goals.length + Object.keys(state).length;
  return { entries, cans, targets, weeks, goals, state, count };
}

/* Merge the extras into the (already pulled) local copy and queue them */
async function cloudApplyExtras(x) {
  if (x.entries.length) {
    await saveEntriesLocal(x.entries);
    cloudQueueEntries(x.entries);
  }
  if (x.cans.length || Object.keys(x.targets).length) {
    const m = loadMonsters();
    saveMonsters({ ...m, cans: [...m.cans, ...x.cans], targets: { ...m.targets, ...x.targets } });
  }
  if (Object.keys(x.weeks).length) {
    const w = { ...loadWeeks() };
    Object.entries(x.weeks).forEach(([mon, rec]) => { w[mon] = { ...(w[mon] || {}), ...rec }; });
    saveWeeks(w);
  }
  if (x.goals.length) {
    const g = cloudParse(localStorage.getItem('tt_goals'), []);
    saveGoals([...g, ...x.goals]);
  }
  Object.entries(x.state).forEach(([k, v]) => localStorage.setItem(k, v));
  CONFIG = loadConfig();
}

function cloudExtrasSummary(x) {
  const parts = [];
  const n = (v, one, many) => v ? parts.push(`<li><b>${v}</b> ${v === 1 ? one : many}</li>`) : null;
  n(x.entries.length, 'entry', 'entries');
  n(x.cans.length, 'Monster can', 'Monster cans');
  n(Object.keys(x.targets).length, 'Monster weekly target', 'Monster weekly targets');
  n(Object.keys(x.weeks).length, 'week record (phase or weekly checks)', 'week records (phases or weekly checks)');
  n(x.goals.length, 'goal', 'goals');
  n(Object.keys(x.state).length, 'saved setting or flag', 'saved settings or flags');
  const dates = x.entries.map(e => e.date).sort();
  const range = dates.length ? `<p style="font-size:13px;color:var(--text-secondary);margin:8px 0;">Entries dated ${fmtDate(dates[0])} to ${fmtDate(dates[dates.length - 1])}.</p>` : '';
  return `<ul style="font-size:14px;margin:0 0 4px 18px;">${parts.join('')}</ul>${range}`;
}

/* Ask whether to upload this device's extras. Resolves when answered. */
function cloudOfferExtras(x) {
  return new Promise(resolve => {
    const c = document.createElement('div');
    c.innerHTML = `
      <p style="font-size:14px;margin-bottom:8px;">This device has data that isn't in the cloud yet:</p>
      ${cloudExtrasSummary(x)}
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px;">
        A copy of everything that was on this device has been kept on it either way.
        Add these to the cloud so every device has them?</p>
      <div class="btn-group">
        <button class="btn btn-secondary btn-full" id="cx-skip">Don't add</button>
        <button class="btn btn-primary btn-full" id="cx-add">Add to cloud</button>
      </div>`;
    openModal({ title: 'Data on this device', content: c, onClose: () => resolve(false) });
    c.querySelector('#cx-skip').addEventListener('click', () => { closeModal(); });
    c.querySelector('#cx-add').addEventListener('click', () => {
      const m = _activeModal; if (m) m.onClose = null;
      closeModal();
      resolve(true);
    });
  });
}

async function cloudFirstSync() {
  const localEntries = await getAllEntries();
  const localState = {};
  Object.keys(CLOUD_STATE_KEYS).forEach(k => {
    const v = localStorage.getItem(k);
    if (v !== null) localState[k] = v;
  });
  const hadLocal = localEntries.length > 0 || !!localState.tt_monsters || !!localState.tt_weeks;
  if (hadLocal) await cloudSnapshotLocal(localEntries, localState);

  /* Entries are only ever queued after signing in, so queued entries (or an
     import) mean you already acted on this device during an earlier first
     sync that didn't finish: send them now, no question needed. Settings
     queued while the app loaded before sign-in are just noise: drop those
     and let the extras check below decide. */
  const pending = cloudLoadOutbox();
  if (pending.replaceAll || Object.keys(pending.entries).length) {
    if (!(await cloudFlush())) throw new CloudOfflineError('Upload incomplete');
  } else {
    cloudSaveOutbox({ entries: {}, state: {}, replaceAll: false });
  }

  const cloud = await cloudFetchAll();
  await cloudApplyLocal(cloud);
  _lsSet.call(localStorage, CLOUD_SYNCED_AT, new Date().toISOString());

  if (hadLocal) {
    const extras = cloudLocalExtras(localEntries, localState, cloud);
    if (extras.count && await cloudOfferExtras(extras)) {
      await cloudApplyExtras(extras);
      await cloudFlush().catch(() => {});
      showToast('Added to the cloud.', 'success');
    }
  }
  _lsSet.call(localStorage, CLOUD_ADOPTED_KEY, cloudLoadSession()?.user_id || '1');
}

/* ----------------------------------------------------------
   Login screen
   ---------------------------------------------------------- */
function cloudShowLogin() {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'login-screen';
    wrap.innerHTML = `
      <form class="card login-card" autocomplete="on">
        <div class="card-title-large" style="margin-bottom:4px;">Sign in</div>
        <p class="text-secondary" style="font-size:13px;margin-bottom:16px;">Your data is stored in your own Supabase account.</p>
        <label class="form-label" for="login-email">Email</label>
        <input class="input-field" id="login-email" type="email" name="email"
          autocomplete="username" inputmode="email" autocapitalize="off" required>
        <label class="form-label" for="login-password" style="margin-top:12px;">Password</label>
        <input class="input-field" id="login-password" type="password" name="password"
          autocomplete="current-password" required>
        <div class="login-error" id="login-error"></div>
        <button class="btn btn-primary btn-full" type="submit" id="login-submit" style="margin-top:16px;">Sign in</button>
      </form>`;
    document.body.appendChild(wrap);

    const form = wrap.querySelector('form');
    const err  = wrap.querySelector('#login-error');
    const btn  = wrap.querySelector('#login-submit');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true; btn.textContent = 'Signing in...';
      try {
        await cloudSignIn(form.email.value.trim(), form.password.value);
        wrap.remove();
        resolve();
      } catch (ex) {
        err.textContent = ex instanceof CloudOfflineError
          ? 'No connection. Connect to the internet to sign in.' : ex.message;
        btn.disabled = false; btn.textContent = 'Sign in';
      }
    });
  });
}

/* Settings the app rewrote while loading (one-time fixes run on this
   device's possibly out-of-date copy) must not overwrite newer settings
   in the cloud. Drop them before the first sync; they re-run on the fresh
   copy afterwards. Changes left from an earlier session are kept. */
const _outboxStateAtLoad = new Set(Object.keys(cloudLoadOutbox().state));
function cloudDropLoadNoise() {
  const o = cloudLoadOutbox();
  Object.keys(o.state).forEach(k => { if (!_outboxStateAtLoad.has(k)) delete o.state[k]; });
  cloudSaveOutbox(o);
}

/* ----------------------------------------------------------
   Start-up: called by app.js before the first screen shows
   ---------------------------------------------------------- */
async function cloudStart() {
  if (!cloudSignedIn()) await cloudShowLogin();
  cloudDropLoadNoise();

  const adopted = localStorage.getItem(CLOUD_ADOPTED_KEY);
  if (!adopted) {
    try { await cloudFirstSync(); }
    catch (err) {
      if (err instanceof CloudAuthError) return cloudStart();
      showToast('Could not reach the cloud. Showing data on this device.', 'error');
    }
  } else {
    const r = await cloudSync();
    if (r === 'signed-out') return cloudStart();
    if (r === 'offline') showToast('Offline. Changes will sync when you reconnect.');
  }

  /* Keep in step: send when back online, sync when the app comes back */
  window.addEventListener('online', () => cloudSync().then(cloudRefreshScreen));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') cloudSync().then(cloudRefreshScreen);
  });
}

/* Re-render the open screen after a pull, unless you're mid-edit */
function cloudRefreshScreen(result) {
  if (result !== 'changed') return;
  if (_activeModal) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')) return;
  const open = document.querySelector('.screen:not(.hidden)')?.dataset.screen;
  if (open) showScreen(open);
}

/* ----------------------------------------------------------
   Sign out: removes this device's copy (the cloud keeps it)
   ---------------------------------------------------------- */
async function cloudSignOut() {
  const token = cloudLoadSession()?.access_token;
  if (token) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
  cloudSaveSession(null);
  await openDB();
  await promisify(_db.transaction([STORE], 'readwrite').objectStore(STORE).clear());
  cloudMutedWrite(() => Object.keys(CLOUD_STATE_KEYS).forEach(k => localStorage.removeItem(k)));
  [CLOUD_OUTBOX_KEY, CLOUD_ADOPTED_KEY, CLOUD_SIG_KEY, CLOUD_SYNCED_AT].forEach(k => _lsRemove.call(localStorage, k));
  location.reload();
}
