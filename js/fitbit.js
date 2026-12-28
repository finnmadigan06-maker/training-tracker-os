/* ============================================================
   FITBIT  --  steps, sleep and nightly vitals from the Google
   Health API. The app never sees a Google key or token: it asks
   the Supabase function `fitbit` (signed in as you) to connect,
   sync or disconnect. Synced days land in `entries` and arrive
   through the normal cloud pull.
   ============================================================ */

const FITBIT_KEY = 'tt_fitbit';            /* this device only: last known status */
const FITBIT_MIN_GAP_MS = 10 * 60 * 1000;  /* auto-sync at most every 10 minutes */
let _fitbitBusy = null;

function fitbitState() {
  try { return JSON.parse(localStorage.getItem(FITBIT_KEY)) || {}; } catch { return {}; }
}
function fitbitSaveState(s) {
  localStorage.setItem(FITBIT_KEY, JSON.stringify({ ...fitbitState(), ...s }));
}
function fitbitConnected() { return !!fitbitState().connected; }

async function fitbitCall(action) {
  const token = await cloudToken();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/fitbit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
  } catch {
    throw new Error('Offline');
  }
  const json = await res.json().catch(() => ({}));
  if ('connected' in json) {
    fitbitSaveState({ connected: json.connected, lastSync: json.lastSync ?? null, lastError: json.lastError ?? null,
      connectedAt: json.connectedAt ?? fitbitState().connectedAt ?? null });
  }
  if (!res.ok) throw new Error(json.error || `Fitbit function error ${res.status}`);
  return json;
}

/* Pull from Fitbit, then pull the new rows into this device */
function fitbitSync(force = false) {
  if (_fitbitBusy) return _fitbitBusy;
  const s = fitbitState();
  if (!cloudSignedIn() || !s.connected) return Promise.resolve(null);
  if (!force && s.tried && Date.now() - s.tried < FITBIT_MIN_GAP_MS) return Promise.resolve(null);
  fitbitSaveState({ tried: Date.now() });
  _fitbitBusy = (async () => {
    try {
      const r = await fitbitCall('sync');
      if (r.written > 0) cloudRefreshScreen(await cloudSync());
      return r;
    } catch (e) {
      if (force) throw e;
      console.warn('Fitbit sync skipped:', e.message);
      return null;
    } finally {
      _fitbitBusy = null;
      if (typeof refreshFitbitCard === 'function') refreshFitbitCard();
    }
  })();
  return _fitbitBusy;
}

async function fitbitConnect() {
  const { url } = await fitbitCall('connect');
  location.href = url;   /* Google's consent page, then back to the app */
}

/* Coming back from Google: ?fitbit=connected (or a reason it didn't) */
function fitbitHandleReturn() {
  const p = new URLSearchParams(location.search);
  const r = p.get('fitbit');
  if (!r) return;
  history.replaceState(null, '', location.pathname);
  const msgs = {
    connected: ['Fitbit connected. Pulling your data…', 'success'],
    denied:    ['Fitbit not connected: access was not allowed.', 'error'],
    scopes:    ['Fitbit not connected: tick all the boxes on Google’s page (sleep, activity, health metrics).', 'error'],
    expired:   ['That link expired. Tap Connect Fitbit again.', 'error'],
    norefresh: ['Google didn’t give a lasting connection. Tap Connect Fitbit again.', 'error'],
    error:     ['Fitbit connection failed. Try again.', 'error'],
  };
  const [msg, kind] = msgs[r] || msgs.error;
  setTimeout(() => showToast(msg, kind), 300);
  if (r === 'connected') {
    fitbitSaveState({ connected: true, tried: 0 });
    fitbitSync(true).catch(e => showToast(`Fitbit sync: ${e.message}`, 'error'));
  }
}

/* Called once the app has signed in and synced */
async function fitbitStart() {
  fitbitHandleReturn();
  if (!cloudSignedIn()) return;
  await fitbitCheckStatus();
  fitbitSync();
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    await fitbitCheckStatus();
    fitbitSync();
  });
}

/* While not connected, ask the server now and then: on iPhone, Google's
   page can finish in a separate browser sheet, so the app only finds out
   it's connected when you come back to it. */
async function fitbitCheckStatus() {
  const s = fitbitState();
  if (s.connected) return;
  if (s.checked && Date.now() - s.checked < 60 * 1000) return;
  fitbitSaveState({ checked: Date.now() });
  await fitbitCall('status').then(r => { if (r.connected) refreshFitbitCard(); }).catch(() => {});
}

/* Opened straight from Google's redirect in a browser that isn't signed in */
function fitbitReturnWithoutSession() {
  const r = new URLSearchParams(location.search).get('fitbit');
  if (!r || cloudSignedIn()) return false;
  const ok = r === 'connected';
  document.body.innerHTML = `
    <div style="font-family:-apple-system,system-ui,sans-serif;max-width:360px;margin:80px auto;padding:0 16px;text-align:center;">
      <div style="font-size:44px;">${ok ? '✅' : '⚠️'}</div>
      <h2 style="margin:12px 0 8px;">${ok ? 'Fitbit connected' : 'Fitbit not connected'}</h2>
      <p style="color:#5A6270;font-size:15px;line-height:1.4;">${ok
        ? 'Close this page (tap Done) and go back to the app. Your data will start filling in.'
        : 'Close this page (tap Done), go back to the app and tap Connect Fitbit in Settings again.'}</p>
    </div>`;
  return true;
}

/* ----------------------------------------------------------
   Settings card
   ---------------------------------------------------------- */
function fitbitWhen(iso) {
  if (!iso) return 'Not yet';
  const d = new Date(iso);
  return `${fmtDate(dateToStr(d))}, ${fmtTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)}`;
}

function buildFitbitCard() {
  const s = fitbitState();
  const body = s.connected ? `
    <div style="font-size:13px;font-weight:600;color:var(--green);margin-bottom:4px;">✓ Connected${s.connectedAt ? ` since ${fmtDate(dateToStr(new Date(s.connectedAt)))}` : ''}</div>
    <div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px;">Last pulled: ${fitbitWhen(s.lastSync)}</div>
    ${s.lastError ? `<div style="font-size:12px;color:var(--orange);margin-bottom:4px;">Problem: ${escapeHtml(s.lastError)}</div>` : ''}
    <div style="font-size:12px;color:var(--text-secondary);margin:8px 0 12px;">Steps, sleep, resting HR, HRV and skin temperature fill in by themselves each time you open the app. Open the Google Health app first if today's numbers look behind.</div>
    <div class="btn-group">
      <button class="btn btn-secondary" id="fb-sync">Pull now</button>
      <button class="btn btn-secondary" id="fb-disconnect">Disconnect</button>
    </div>
    <button class="btn btn-ghost btn-full" id="fb-check" style="margin-top:6px;">Check sleep</button>` : `
    <div style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Connect once and your steps, sleep, resting HR, HRV and skin temperature fill in automatically. You'll approve it on Google's page.</div>
    <button class="btn btn-primary btn-full" id="fb-connect">Connect Fitbit</button>`;
  const div = card('Fitbit', body);
  div.id = 'fitbit-card';
  return div;
}

function attachFitbitHandlers(root) {
  root.querySelector('#fb-connect')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Opening Google…';
    try { await fitbitConnect(); }
    catch (err) { showToast(`Could not start: ${err.message}`, 'error'); refreshFitbitCard(); }
  });
  root.querySelector('#fb-sync')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Pulling…';
    try {
      const r = await fitbitSync(true);
      showToast(r ? (r.written ? `Fitbit: ${r.written} day${r.written > 1 ? 's' : ''} updated.` : 'Fitbit: already up to date.') : 'Fitbit is not connected.');
    } catch (err) { showToast(`Fitbit: ${err.message}`, 'error'); }
    refreshFitbitCard();
  });
  root.querySelector('#fb-check')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Asking Google…';
    try { showSleepCheck((await fitbitCall('sleepcheck')).report); }
    catch (err) { showToast(`Sleep check: ${err.message}`, 'error'); }
    refreshFitbitCard();
  });
  root.querySelector('#fb-disconnect')?.addEventListener('click', () => {
    confirmAction('Disconnect Fitbit? Days already pulled stay. New days won’t fill in until you connect again.', async () => {
      try { await fitbitCall('disconnect'); showToast('Fitbit disconnected.'); }
      catch (err) { showToast(`Could not disconnect: ${err.message}`, 'error'); }
      refreshFitbitCard();
    });
  });
}

/* What Google returned for recent sleep: short version on top, all of it to copy */
function showSleepCheck(r) {
  const c = document.createElement('div');
  const kept = r.appKeeps?.error ? 'error' : Object.keys(r.appKeeps || {}).length;
  c.innerHTML = `
    <div class="entry-row"><span>Sleep permission</span><b>${r.sleepAllowed ? 'yes' : 'no'}</b></div>
    <div class="entry-row"><span>Nights with HRV</span><b class="mono">${r.hrvNights.length}</b></div>
    ${r.queries.map(q => `<div class="entry-row"><span>${escapeHtml(q.name)}</span><b class="mono">${q.error ? 'error' : `${q.count} found`}</b></div>`).join('')}
    <div class="entry-row"><span>Nights the app keeps</span><b class="mono">${kept}</b></div>
    <button class="btn btn-primary btn-full mt-12" id="sc-copy">Copy full report</button>
    <pre class="sleep-report">${escapeHtml(JSON.stringify(r, null, 1))}</pre>`;
  openModal({ title: 'Sleep check', content: c });
  c.querySelector('#sc-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(r)); showToast('Copied.'); }
    catch { showToast('Could not copy. Take a screenshot instead.', 'error'); }
  });
}

function refreshFitbitCard() {
  const old = document.getElementById('fitbit-card');
  if (!old) return;
  const fresh = buildFitbitCard();
  old.replaceWith(fresh);
  attachFitbitHandlers(fresh);
}
