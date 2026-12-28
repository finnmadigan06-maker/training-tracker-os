/* ============================================================
   MYFITNESSPAL  --  calories + protein by iPhone Shortcut
   MyFitnessPal writes to Apple Health; a Shortcut sends today's
   totals to the Supabase function `nutrition`, which saves them as
   the day's nutrition entry (source: 'mfp'). They arrive here with
   the normal cloud pull. Numbers typed by hand are never replaced.
   ============================================================ */

let _mfp = null;      /* last known status, this session */
let _mfpKey = null;   /* a key just made: shown once */
const MFP_URL = `${SUPABASE_URL}/functions/v1/nutrition`;

/* Typed numbers. Saving the Shortcut's numbers unchanged leaves them automatic */
async function saveTypedNutrition(date, calories, protein) {
  const old = await getEntry(`nutrition-${date}`);
  if (old && old.source === 'mfp' && old.calories === calories && old.protein === protein) return;
  await putEntry({ id: `nutrition-${date}`, date, type: 'nutrition', calories, protein });
}

async function mfpCall(action) {
  const token = await cloudToken();
  let res;
  try {
    res = await fetch(MFP_URL, { method: 'POST', body: JSON.stringify({ action }),
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY, 'Content-Type': 'application/json' } });
  } catch { throw new Error('Offline'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `error ${res.status}`);
  _mfp = json;
  return json;
}

function mfpCardHtml() {
  const p = t => `<div style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">${t}</div>`;
  if (!_mfp) return p('Checking…');
  if (_mfp.error) return p(`Could not check: ${escapeHtml(_mfp.error)}`) + '<button class="btn btn-secondary btn-full" id="mfp-retry">Try again</button>';
  const copy = (label, value, id) => `<div class="goal-field" style="margin-bottom:10px;"><span>${label}</span>
    <div style="display:flex;gap:8px;"><input type="text" readonly class="input-field mono" id="${id}" value="${value}" style="flex:1;min-width:0;font-size:12px;">
    <button class="btn btn-secondary btn-sm" data-mfp-copy="${id}">Copy</button></div></div>`;
  if (!_mfp.connected) {
    return p('Your calories and protein can fill in by themselves from MyFitnessPal, using an iPhone Shortcut. Make a key here first, then paste it into the Shortcut.')
      + '<button class="btn btn-primary btn-full" id="mfp-create">Make a key</button>';
  }
  const when = _mfp.lastReceived ? fitbitWhen(_mfp.lastReceived) : null;
  return `${_mfpKey && !when ? `${copy('Address', MFP_URL, 'mfp-url')}${copy('Key (shown once, copy it now)', _mfpKey, 'mfp-key')}`
      : `<div style="font-size:13px;font-weight:600;color:${when ? 'var(--green)' : 'var(--text-secondary)'};margin-bottom:4px;">${when ? '✓ Working' : 'Key made. Nothing received yet'}</div>`}
    ${when ? `<div style="font-size:12px;color:${_mfp.lastOk === false ? 'var(--orange)' : 'var(--text-secondary)'};margin-bottom:12px;">Last received: ${when}. ${escapeHtml(_mfp.lastMessage || '')}</div>` : ''}
    <div class="btn-group"><button class="btn btn-secondary" id="mfp-retry">Check now</button>
      <button class="btn btn-secondary" id="mfp-create">New key</button>
      <button class="btn btn-secondary" id="mfp-remove">Turn off</button></div>`;
}

function buildMfpCard() {
  const div = card('MyFitnessPal', mfpCardHtml());
  div.id = 'mfp-card';
  return div;
}

function refreshMfpCard() {
  const old = document.getElementById('mfp-card');
  if (!old) return;
  old.replaceWith(buildMfpCard());
  attachMfpHandlers();
}

async function mfpCheck() {
  try { await mfpCall('status'); } catch (e) { _mfp = { error: e.message }; }
  refreshMfpCard();
}

function attachMfpHandlers() {
  const root = document.getElementById('mfp-card');
  if (!root) return;
  const on = (sel, fn) => root.querySelector(sel)?.addEventListener('click', fn);
  const run = async (action, done) => {
    try { const r = await mfpCall(action); done(r); } catch (e) { showToast(`MyFitnessPal: ${e.message}`, 'error'); }
    refreshMfpCard();
  };
  const create = () => run('create', r => { _mfpKey = r.key; });
  on('#mfp-retry', async () => { await mfpCheck(); cloudRefreshScreen(await cloudSync()); });
  on('#mfp-create', () => _mfp.connected
    ? confirmAction('Make a new key? The old one stops working, so the Shortcut needs the new one.', create) : create());
  on('#mfp-remove', () => confirmAction('Turn this off? The Shortcut stops working. Days already saved stay.', () => run('remove', () => { _mfpKey = null; })));
  root.querySelectorAll('[data-mfp-copy]').forEach(b => b.addEventListener('click', async () => {
    const inp = root.querySelector(`#${b.dataset.mfpCopy}`);
    try { await navigator.clipboard.writeText(inp.value); }
    catch { inp.select(); document.execCommand('copy'); }
    showToast('Copied.');
  }));
}
