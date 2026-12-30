/* ============================================================
   MONEY PAGE (opened from Home)
     1. Emergency fund   2. Side income   3. Net worth

   Entries (synced to Supabase, in the backup):
     { type: 'fund',     date, amount (minus = taken out), note? }
     { type: 'income',   date, amount, source, hours? }
     { type: 'networth', id 'networth-YYYY-MM', date,
       balances: { wallet, current, savings, investing }, assets: [{ id, name, value }] }
   Older weekly numbers (week records: fundSaved, sideIncome) still
   count, dated to their Monday.

   Settings: CONFIG.money.sources [{ id, name, gone? }] (gone = deleted,
   kept so old entries still show its name).
   ============================================================ */

const WHAT_IF_EXTRA = 50;      /* "what if +50 a week" */
const FUND_PACE_WEEKS = 8;     /* pace = average of up to this many weeks */
const WORTH_ACCOUNTS = [
  { id: 'wallet',    group: 'Cash',        label: 'Cash in wallet' },
  { id: 'current',   group: 'Cash',        label: 'Current account' },
  { id: 'savings',   group: 'Savings',     label: 'Savings jars, all together', hint: "Leave out the emergency fund: it's added for you" },
  { id: 'investing', group: 'Investments', label: 'Investment portfolio' },
];

let _incomePeriod = 'month';   /* 'month' | 'season' | 'all' */
let _worthRange = '1y';
const _moneyOpen = {};

const cents = v => Math.round(v * 100) / 100;
function eur(v) {
  const a = Math.abs(cents(v));
  return `${v < 0 ? '−' : ''}€${a.toLocaleString('en-IE', { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/* "1,200", "1200.50" or "1200,50" -> number; null if not an amount */
function parseEuro(raw) {
  let t = String(raw).replace(/[€\s]/g, '');
  t = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? cents(parseFloat(t)) : null;
}

/* ----------------------------------------------------------
   Numbers
   ---------------------------------------------------------- */
/* 'fund' or 'income' rows, oldest first, old weekly numbers included */
function moneyRows(type, entries) {
  const field = type === 'fund' ? 'fundSaved' : 'sideIncome';
  const weeks = loadWeeks();
  const old = Object.keys(weeks).filter(m => weeks[m][field]).map(m => (
    { id: `week-${m}`, monday: m, date: m, legacy: true, type, amount: weeks[m][field], source: 'other' }));
  return [...old, ...entries.filter(e => e.type === type)].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
}

function moneySum(type, entries, from = '0000', to = '9999') {
  return cents(moneyRows(type, entries).filter(r => r.date >= from && r.date <= to).reduce((s, r) => s + r.amount, 0));
}

/* Average put in per week (withdrawals count against it) over the last
   weeks since the first entry. This week only joins once money is in. */
function fundPace(entries, today = todayStr()) {
  const rows = moneyRows('fund', entries);
  if (!rows.length) return null;
  const monday = weekStartStr(today);
  const last = moneySum('fund', entries, monday, today) > 0 ? monday : addWeeks(monday, -1);
  const firstWeek = weekStartStr(rows[0].date);
  if (last < firstWeek) return null;
  const from = maxDate(firstWeek, addWeeks(last, -(FUND_PACE_WEEKS - 1)));
  const n = daysDiff(from, last) / 7 + 1;
  return { rate: moneySum('fund', entries, from, addDays(last, 6)) / n, weeks: n };
}

const fundDate = (toGo, rate, today) => rate > 0 ? addDays(today, Math.ceil(toGo / rate * 7)) : null;

/* Side income against the weekly target over a longer period, so a €0
   week can be made up by a big one */
function incomePace(entries, from, to, today = todayStr()) {
  const target = CONFIG.targets.sideIncomeWeekly;
  const total = moneySum('income', entries, from, minDate(today, to));
  if (!(target > 0) || today < from) return { total, target: null };
  const perDay = target / 7, days = daysDiff(from, to) + 1, gone = daysDiff(from, minDate(today, to)) + 1;
  const expected = perDay * gone, full = perDay * days, left = days - gone;
  return { total, target: full, expected, ahead: total - expected, ok: total >= expected - 0.5,
    needPerWeek: left > 0 ? Math.max(0, full - total) / (left / 7) : null };
}

/* Totals for one net worth snapshot; the fund is worked out as of that day */
function worthOf(snap, entries) {
  const b = snap.balances || {}, sum = g => cents(WORTH_ACCOUNTS.filter(a => a.group === g).reduce((s, a) => s + (b[a.id] || 0), 0));
  const parts = [
    { label: 'Cash', value: sum('Cash'), sub: `Wallet ${eur(b.wallet || 0)} · Current ${eur(b.current || 0)}` },
    { label: 'Savings', value: sum('Savings') },
    { label: 'Emergency fund', value: moneySum('fund', entries, '0000', snap.date) },
    { label: 'Investments', value: sum('Investments') },
    ...(snap.assets || []).map(a => ({ label: a.name, value: a.value, sub: 'Asset' })),
  ];
  return { parts, total: cents(parts.reduce((s, p) => s + p.value, 0)) };
}

/* ----------------------------------------------------------
   Side income sources
   ---------------------------------------------------------- */
const activeSources = () => CONFIG.money.sources.filter(s => !s.gone);
const sourceName = id => CONFIG.money.sources.find(s => s.id === id)?.name || 'Other';

/* Adds a source, or brings back a deleted one with the same name. Returns its id */
function addSource(name) {
  const same = CONFIG.money.sources.find(s => s.name.toLowerCase() === name.toLowerCase());
  if (same) delete same.gone;
  else CONFIG.money.sources.push({ id: `src-${Date.now().toString(36)}`, name });
  saveConfig();
  return (same || CONFIG.money.sources[CONFIG.money.sources.length - 1]).id;
}

/* ----------------------------------------------------------
   Popups
   ---------------------------------------------------------- */
function rerenderOpenScreen() {
  const open = document.querySelector('.screen:not(.hidden)')?.dataset.screen;
  if (SCREEN_RENDERERS[open]) SCREEN_RENDERERS[open]();
}

const moneyField = (id, label, val = '', ph = '') => `
  <label class="goal-field"><span>${label}</span>
    <input type="text" inputmode="decimal" autocomplete="off" class="input-field mono" id="${id}" value="${val}" placeholder="${ph}" style="width:100%;"></label>`;
const moneyDate = v => `
  <label class="goal-field"><span>Date</span><input type="date" id="mo-date" class="input-field" max="${todayStr()}" value="${v || todayStr()}"></label>`;

function validMoneyDate(c) {
  const d = c.querySelector('#mo-date').value;
  if (d && d <= todayStr()) return d;
  showToast('Pick a date, today or earlier.', 'error');
  return null;
}

/* out = taking money out */
async function openFundModal(out = false, existing = null) {
  if (existing) out = existing.amount < 0;
  const others = moneySum('fund', await getEntriesByType('fund')) - (existing?.amount || 0);
  const c = document.createElement('div');
  c.innerHTML = `<div class="goal-form">
    ${moneyField('mo-amount', 'Amount (€)', existing ? Math.abs(existing.amount) : '', String(CONFIG.targets.fundWeekly))}
    ${out ? `<label class="goal-field"><span>What for? (optional)</span><input type="text" id="mo-note" class="input-field" maxlength="60" value="${escapeHtml(existing?.note || '')}"></label>` : ''}
    ${moneyDate(existing?.date)}
    <button class="btn btn-primary btn-full" id="mo-save">${out ? 'Take out' : 'Save'}</button>
    ${existing ? '<button class="btn btn-ghost btn-full" id="mo-delete" style="color:var(--red);">Delete</button>' : ''}</div>`;
  openModal({ title: out ? 'Take from emergency fund' : 'Add to emergency fund', content: c });
  if (!existing) setTimeout(() => c.querySelector('#mo-amount').focus(), 50);
  c.querySelector('#mo-save').addEventListener('click', async () => {
    const v = parseEuro(c.querySelector('#mo-amount').value), date = validMoneyDate(c);
    if (!date) return;
    if (!(v > 0) || v > 1000000) return showToast('Enter an amount in euro.', 'error');
    if (out && v > others) return showToast(`There's only ${eur(others)} in the fund.`, 'error');
    const e = { id: existing?.id || newId(), date, type: 'fund', amount: out ? -v : v };
    const note = c.querySelector('#mo-note')?.value.trim();
    if (note) e.note = note;
    await putEntry(e);
    closeModal(); showToast(out ? `${eur(v)} taken out.` : `${eur(v)} added to the fund.`, 'success'); rerenderOpenScreen();
  });
  c.querySelector('#mo-delete')?.addEventListener('click', () => confirmDeleteMoney(existing));
}

function openIncomeModal(existing = null) {
  const src = activeSources();
  if (existing && !src.some(s => s.id === existing.source)) src.push({ id: existing.source, name: sourceName(existing.source) });
  const c = document.createElement('div');
  c.innerHTML = `<div class="goal-form">
    ${moneyField('mo-amount', 'Amount (€)', existing?.amount ?? '')}
    <label class="goal-field"><span>Source</span><select id="mo-source" class="input-field">
      ${src.map(s => `<option value="${s.id}"${existing?.source === s.id ? ' selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
      <option value="__new">+ Add new source</option></select></label>
    <label class="goal-field hidden" id="mo-new-wrap"><span>New source</span>
      <input type="text" id="mo-new" class="input-field" maxlength="40" placeholder="Name"></label>
    ${moneyField('mo-hours', 'Hours (optional)', existing?.hours ?? '')}
    ${moneyDate(existing?.date)}
    <button class="btn btn-primary btn-full" id="mo-save">Save</button>
    ${existing ? '<button class="btn btn-ghost btn-full" id="mo-delete" style="color:var(--red);">Delete</button>' : ''}</div>`;
  openModal({ title: 'Side income', content: c });
  const $ = s => c.querySelector(s);
  if (!existing) setTimeout(() => $('#mo-amount').focus(), 50);
  const syncNew = () => $('#mo-new-wrap').classList.toggle('hidden', $('#mo-source').value !== '__new');
  $('#mo-source').addEventListener('change', () => { syncNew(); if ($('#mo-source').value === '__new') $('#mo-new').focus(); });
  syncNew();
  $('#mo-save').addEventListener('click', async () => {
    const v = parseEuro($('#mo-amount').value), date = validMoneyDate(c);
    if (!date) return;
    if (!(v > 0) || v > 1000000) return showToast('Enter an amount in euro.', 'error');
    const rawH = $('#mo-hours').value.trim(), hours = rawH ? parseEuro(rawH) : null;
    if (rawH && !(hours > 0 && hours <= 200)) return showToast('Enter hours as a number, e.g. 2.5.', 'error');
    let source = $('#mo-source').value;
    if (source === '__new') {
      const name = $('#mo-new').value.trim();
      if (!name) return showToast('Name the new source.', 'error');
      source = addSource(name);
    }
    const e = { id: existing?.id || newId(), date, type: 'income', amount: v, source };
    if (hours) e.hours = hours;
    await putEntry(e);
    closeModal(); showToast(`${eur(v)} from ${sourceName(source)} saved.`, 'success'); rerenderOpenScreen();
  });
  $('#mo-delete')?.addEventListener('click', () => confirmDeleteMoney(existing));
}

function confirmDeleteMoney(r) {
  const what = r.type === 'fund' ? 'emergency fund entry' : 'side income entry';
  confirmAction(`Delete the ${eur(r.amount)} ${what} (${r.legacy ? 'week of ' : ''}${fmtDate(r.date)})?`, async () => {
    if (r.legacy) setWeekRec(r.monday, { [r.type === 'fund' ? 'fundSaved' : 'sideIncome']: null });
    else await deleteEntry(r.id);
    showToast('Deleted.'); rerenderOpenScreen();
  });
}

/* One snapshot a month. New ones start from the last snapshot's numbers */
/* forDate: the day a new snapshot is for (the monthly review uses the month's last day) */
async function openWorthModal(existing = null, addAsset = false, forDate = todayStr()) {
  const snaps = (await getEntriesByType('networth')).sort((a, b) => a.date < b.date ? -1 : 1);
  const funds = await getEntriesByType('fund');
  existing = existing || snaps.find(s => s.date.slice(0, 7) === forDate.slice(0, 7)) || null;
  const base = existing || snaps[snaps.length - 1] || {};
  const c = document.createElement('div');
  c.innerHTML = `<div class="goal-form">
    ${WORTH_ACCOUNTS.map(a => `${moneyField(`mo-${a.id}`, `${a.label} (€)`, base.balances?.[a.id] ?? '', '0')}${a.hint ? `<div class="form-sublabel" style="margin-top:-8px;">${a.hint}</div>` : ''}`).join('')}
    <div class="nw-fund"><span>Emergency fund</span><b class="mono" id="mo-fund"></b></div>
    <div class="goal-field"><span>Assets (anything you own worth counting)</span>
      <div id="mo-assets"></div>
      <button class="btn btn-secondary btn-sm" id="mo-asset-add" style="align-self:flex-start;">+ Add asset</button></div>
    ${moneyDate(existing?.date || forDate)}
    <div class="goal-note goal-warn hidden" id="mo-warn"></div>
    <button class="btn btn-primary btn-full" id="mo-save">Save snapshot</button>
    ${existing ? '<button class="btn btn-ghost btn-full" id="mo-delete" style="color:var(--red);">Delete snapshot</button>' : ''}</div>`;
  openModal({ title: `${existing ? 'Update' : 'New'} net worth snapshot`, content: c });
  const $ = s => c.querySelector(s);
  const addRow = (a = {}) => {
    const row = document.createElement('div');
    row.className = 'nw-asset';
    row.dataset.id = a.id || newId();
    row.innerHTML = `<input type="text" class="input-field" maxlength="40" placeholder="e.g. Car" aria-label="Asset name" value="${escapeHtml(a.name || '')}">
      <input type="text" inputmode="decimal" class="input-field mono" placeholder="€" aria-label="Asset value" value="${a.value ?? ''}">
      <button class="icon-btn entry-del" aria-label="Remove asset">×</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    $('#mo-assets').appendChild(row);
    return row;
  };
  (base.assets || []).forEach(addRow);
  $('#mo-asset-add').addEventListener('click', () => addRow().querySelector('input').focus());
  if (addAsset) setTimeout(() => $('#mo-asset-add').click(), 50);

  let confirmed = null;
  const onDate = () => {
    confirmed = null; $('#mo-warn').classList.add('hidden'); $('#mo-save').textContent = 'Save snapshot';
    $('#mo-fund').textContent = eur(moneySum('fund', funds, '0000', $('#mo-date').value || todayStr()));
  };
  $('#mo-date').addEventListener('change', onDate); onDate();

  $('#mo-save').addEventListener('click', async () => {
    const date = validMoneyDate(c);
    if (!date) return;
    const balances = {};
    for (const a of WORTH_ACCOUNTS) {
      const raw = $(`#mo-${a.id}`).value.trim(), v = raw ? parseEuro(raw) : 0;
      if (v === null) return showToast(`Check the amount for ${a.label.toLowerCase()}.`, 'error');
      balances[a.id] = v;
    }
    const assets = [];
    for (const row of c.querySelectorAll('.nw-asset')) {
      const [n, v] = [...row.querySelectorAll('input')].map(i => i.value.trim());
      if (!n && !v) continue;
      const value = parseEuro(v);
      if (!n || value === null) return showToast('Give each asset a name and a value.', 'error');
      assets.push({ id: row.dataset.id, name: n, value });
    }
    const month = date.slice(0, 7), id = `networth-${month}`;
    const clash = snaps.find(s => s.id === id && s.id !== existing?.id);
    if (clash && confirmed !== month) {
      confirmed = month;
      $('#mo-warn').textContent = `${MONTH_FULL[Number(month.slice(5)) - 1]} already has a snapshot. Saving replaces it.`;
      $('#mo-warn').classList.remove('hidden'); $('#mo-save').textContent = 'Replace it';
      return;
    }
    await putEntry({ id, date, type: 'networth', balances, assets });
    if (existing && existing.id !== id) await deleteEntry(existing.id);
    closeModal(); showToast('Snapshot saved.', 'success'); rerenderOpenScreen();
  });
  $('#mo-delete')?.addEventListener('click', () => confirmAction(`Delete the snapshot from ${fmtDate(existing.date)}?`, async () => {
    await deleteEntry(existing.id); showToast('Snapshot deleted.'); rerenderOpenScreen();
  }));
}

/* ----------------------------------------------------------
   The page
   ---------------------------------------------------------- */
function moneyListHtml(key, title, rows) {
  return rows.length ? `<details class="metric-list" data-money-list="${key}"${_moneyOpen[key] ? ' open' : ''}><summary>${title} (${rows.length})</summary>${rows.join('')}</details>` : '';
}

function moneyRowBtn(r, main) {
  return `<button class="entry-row entry-btn" style="width:100%;" data-money-edit="${r.id}" data-money-type="${r.type}">
    <span>${r.legacy ? `w/c ${fmtDay(r.date)}` : fmtDate(r.date)}</span><span class="entry-main">${main}</span><b class="mono">${eur(r.amount)}</b></button>`;
}

function fundCardHtml(entries, today) {
  const goal = CONFIG.targets.fundGoal, weekly = CONFIG.targets.fundWeekly;
  const total = moneySum('fund', entries), toGo = cents(Math.max(0, goal - total));
  const p = fundPace(entries, today);
  const rate = p ? p.rate : weekly;
  const at = fundDate(toGo, rate, today), faster = fundDate(toGo, Math.max(0, rate) + WHAT_IF_EXTRA, today);
  const line = toGo === 0 ? '✓ Fund full.'
    : at ? `${p ? `At your pace (${eur(Math.round(rate))} a week)` : `At the planned ${eur(weekly)} a week`}: full by <b>${fmtDate(at)} ${at.slice(0, 4)}</b>.`
    : "It isn't growing at the moment, so there's no finish date.";
  const saved = at && faster ? Math.round(daysDiff(faster, at) / 7) : 0;
  const rows = moneyRows('fund', entries).reverse().map(r => moneyRowBtn(r, r.amount < 0 ? escapeHtml(r.note || 'Taken out') : ''));
  return `<div class="card">
    <div class="card-title">Emergency fund</div>
    <div class="big-stats">
      ${bigStat(eur(total), 'In the fund')}${bigStat(eur(goal), 'Goal')}${bigStat(toGo ? eur(toGo) : 'Done', 'To go')}
    </div>
    <div class="goal-bar"><div class="goal-fill fill-good" style="width:${goal ? Math.round(clamp01(total / goal) * 100) : 0}%;"></div></div>
    <div class="goal-line">${line}</div>
    ${toGo && faster ? `<div class="goal-note">What if +${eur(WHAT_IF_EXTRA)} a week: <b>${fmtDate(faster)} ${faster.slice(0, 4)}</b>${saved > 0 ? `, ${saved} week${saved === 1 ? '' : 's'} sooner` : ''}.</div>` : ''}
    <div class="money-btns"><button class="btn btn-secondary" data-fund-out aria-label="Take money out">− Take out</button>
      <button class="btn btn-primary" data-fund-in>+ Add</button></div>
    ${moneyListHtml('fund', 'All entries', rows)}</div>`;
}

function incomePeriods(today) {
  const month = periodBounds('monthly', today), season = currentSeason(today);
  return { month, season };
}

function paceLineHtml(label, p, endLabel) {
  if (!p.target) return '';
  const diff = eur(Math.round(Math.abs(p.ahead)));
  return `<div class="pace-box"><span class="pace-chip ${p.ok ? 'pace-on' : 'pace-off'}">${p.ok ? '✓ On pace' : '▲ Behind'}</span>
    <span><b>${label}:</b> ${eur(p.total)} of ${eur(Math.round(p.expected))} expected by now, ${p.ok ? (Math.round(p.ahead) > 0 ? `${diff} ahead` : 'right on it') : `${diff} behind`}.
    ${p.total >= p.target ? 'Full target already hit.' : !p.ok && p.needPerWeek !== null ? `${eur(Math.ceil(p.needPerWeek))} a week from here gets you there by ${endLabel}.` : ''}</span></div>`;
}

function incomeCardHtml(entries, today) {
  const target = CONFIG.targets.sideIncomeWeekly, monday = weekStartStr(today);
  const { month, season } = incomePeriods(today);
  const week = moneySum('income', entries, monday, today);
  const mp = incomePace(entries, month.from, month.to, today);
  const started = season && season.start <= today;
  const sp = started ? incomePace(entries, season.start, season.end, today) : null;

  const range = _incomePeriod === 'month' ? [month.from, today] : _incomePeriod === 'season' ? (started ? [season.start, today] : null) : ['0000', today];
  const all = moneyRows('income', entries);
  const rows = range ? all.filter(r => r.date >= range[0] && r.date <= range[1]) : [];
  const by = {};
  rows.forEach(r => {
    const s = by[r.source] = by[r.source] || { sum: 0, hSum: 0, h: 0 };
    s.sum += r.amount;
    if (r.hours) { s.hSum += r.amount; s.h += r.hours; }
  });
  const list = Object.entries(by).sort((a, b) => b[1].sum - a[1].sum);
  const max = list.length ? list[0][1].sum : 1;
  const bars = list.map(([id, s]) => `
    <div class="src-row"><div class="src-top"><span>${escapeHtml(sourceName(id))}</span><b class="mono">${eur(s.sum)}</b></div>
      <div class="src-bar"><i style="width:${Math.max(1, s.sum / max * 100)}%;"></i></div>
      <div class="src-sub">${s.h ? `${eur(s.hSum / s.h)} an hour (${fmt1(round1(s.h))}h logged)` : 'No hours logged'}</div></div>`).join('');
  const sum = cents(rows.reduce((a, r) => a + r.amount, 0));

  return `<div class="card">
    <div class="card-title-row"><div class="card-title" style="margin:0;">Side income</div>
      <button class="btn btn-primary btn-sm" data-income-add>+ Add</button></div>
    <div class="big-stats">
      ${bigStat(eur(week), 'This week', target > 0 ? `target ${eur(target)}` : 'no target set')}
      ${bigStat(eur(mp.total), 'This month', mp.target ? `target ${eur(Math.round(mp.target))}` : '')}
      ${bigStat(sp ? eur(sp.total) : '--', 'This season', sp ? (sp.target ? `target ${eur(Math.round(sp.target))}` : '') : season ? `starts ${fmtDay(season.start)}` : 'no season set')}
    </div>
    ${target > 0 ? paceLineHtml('Month', mp, fmtDay(month.to)) + (sp ? paceLineHtml('Season', sp, fmtDay(season.end)) : '')
      : '<div class="goal-note">Set a weekly target in Settings → Targets to see if you\'re on pace for the month and season.</div>'}
    <div class="money-sub">By source</div>
    <div class="pill-group range-pills">${[['month', 'This month'], ['season', 'This season'], ['all', 'All time']].map(([k, l]) =>
      `<button class="pill${_incomePeriod === k ? ' selected' : ''}" data-income-period="${k}">${l}</button>`).join('')}</div>
    ${bars || `<p class="text-secondary" style="font-size:13px;">${range ? 'Nothing logged in this period.' : season ? `${escapeHtml(season.name)} starts ${fmtDay(season.start)}.` : 'No season set. Add one on Progress → Goals.'}</p>`}
    ${list.length > 1 ? `<div class="src-total"><span>Total</span><b class="mono">${eur(sum)}</b></div>` : ''}
    ${moneyListHtml('income', 'All entries', all.slice().reverse().map(r => moneyRowBtn(r, `${escapeHtml(sourceName(r.source))}${r.hours ? ` · ${fmt1(r.hours)}h` : ''}`)))}</div>`;
}

function worthCardHtml(entries, today) {
  const snaps = entries.filter(e => e.type === 'networth').sort((a, b) => a.date < b.date ? -1 : 1);
  const last = snaps[snaps.length - 1], prev = snaps[snaps.length - 2];
  const has = last && last.date.slice(0, 7) === today.slice(0, 7);
  const monthName = MONTH_FULL[Number(today.slice(5, 7)) - 1];
  const w = last && worthOf(last, entries), d = prev ? cents(w.total - worthOf(prev, entries).total) : null;
  const rows = snaps.slice().reverse().map(s => `<button class="entry-row entry-btn" style="width:100%;" data-worth-edit="${s.id}">
    <span>${fmtDate(s.date)}</span><span class="entry-main"></span><b class="mono">${eur(worthOf(s, entries).total)}</b></button>`);
  return `<div class="card">
    <div class="card-title">Net worth</div>
    ${last ? `<div class="big-stats" style="grid-template-columns:repeat(2,1fr);">
        ${bigStat(eur(w.total), 'Total', `on ${fmtDate(last.date)}`)}
        ${bigStat(d === null ? '--' : `${d > 0 ? '+' : ''}${eur(d)}`, 'Change', prev ? `since ${fmtDate(prev.date)}` : 'needs 2 snapshots')}</div>
      <div style="margin-top:8px;">${w.parts.map(p => `<div class="nw-part"><span>${escapeHtml(p.label)}${p.sub ? `<i>${p.sub}</i>` : ''}</span><b class="mono">${eur(p.value)}</b></div>`).join('')}</div>`
      : '<p class="text-secondary" style="font-size:13px;">Once a month, type in what you have. Your emergency fund is added for you.</p>'}
    <div class="money-btns"><button class="btn btn-secondary" data-worth-asset>+ Add asset</button>
      <button class="btn ${has ? 'btn-secondary' : 'btn-primary'}" data-worth-new>${has ? 'Update' : '+'} ${monthName}${has ? '' : ' snapshot'}</button></div>
    ${snaps.length ? `<div class="metric-chart">${rangePills(_worthRange, 'worth-range')}<div id="worth-chart"></div></div>` : ''}
    ${moneyListHtml('worth', 'All snapshots', rows)}</div>`;
}

async function renderMoney() {
  const body = document.getElementById('money-body'), top = body.scrollTop, today = todayStr();
  const entries = (await Promise.all(['fund', 'income', 'networth'].map(getEntriesByType))).flat();
  body.innerHTML = fundCardHtml(entries, today) + incomeCardHtml(entries, today) + worthCardHtml(entries, today);
  body.scrollTop = top;

  const holder = body.querySelector('#worth-chart');
  if (holder) {
    const snaps = entries.filter(e => e.type === 'networth').sort((a, b) => a.date < b.date ? -1 : 1);
    const from = rangeStart(_worthRange, snaps[0].date);
    const pts = snaps.filter(s => s.date >= from).map(s => { const t = worthOf(s, entries).total; return { x: s.date, y: t, tip: `<b>${fmtDate(s.date)}</b><br>${eur(t)}` }; });
    const max = Math.max(...pts.map(p => p.y), 1);
    const chart = metricChart({ series: [{ label: 'Net worth', color: CHART_BLUE, points: pts }], goal: null, from, to: today, pad: max * 0.05,
      fmt: v => v >= 1000 ? `€${+(v / 1000).toFixed(2)}k` : `€${Math.round(v)}`, aria: 'Net worth over time' });
    if (chart) holder.appendChild(chart); else holder.innerHTML = '<p class="text-secondary" style="font-size:13px;">No snapshots in this range.</p>';
  }

  const on = (sel, fn) => body.querySelectorAll(sel).forEach(el => el.addEventListener('click', () => fn(el)));
  on('[data-fund-in]',  () => openFundModal(false));
  on('[data-fund-out]', () => openFundModal(true));
  on('[data-income-add]', () => openIncomeModal());
  on('[data-income-period]', el => { _incomePeriod = el.dataset.incomePeriod; renderMoney(); });
  on('[data-worth-new]', () => openWorthModal());
  on('[data-worth-asset]', () => openWorthModal(null, true));
  on('[data-worth-edit]', el => openWorthModal(entries.find(e => e.id === el.dataset.worthEdit)));
  on('[data-worth-range]', el => { _worthRange = el.dataset.worthRange; renderMoney(); });
  on('[data-money-edit]', el => {
    const r = moneyRows(el.dataset.moneyType, entries).find(x => x.id === el.dataset.moneyEdit);
    if (r.legacy) return confirmDeleteMoney(r);
    r.type === 'fund' ? openFundModal(false, r) : openIncomeModal(r);
  });
  body.querySelectorAll('[data-money-list]').forEach(x => x.addEventListener('toggle', () => { _moneyOpen[x.dataset.moneyList] = x.open; }));
}

SCREEN_RENDERERS.money = renderMoney;

/* ----------------------------------------------------------
   Week tab: this week's money, filled in after the card is drawn
   ---------------------------------------------------------- */
async function fillWeekMoney(root, monday) {
  const box = root.querySelector('#wc-money');
  if (!box) return;
  const entries = [...await getEntriesByType('fund'), ...await getEntriesByType('income')];
  const to = addDays(monday, 6), t = CONFIG.targets;
  const fund = moneySum('fund', entries, monday, to), inc = moneySum('income', entries, monday, to);
  const chip = (v, target) => target > 0 ? `<span class="chip chip-${v >= target ? 'good' : 'warn'}">● ${eur(v)} / ${eur(target)}</span>` : `<span class="chip chip-none">${eur(v)}</span>`;
  box.innerHTML = `
    <div class="wc-head"><div class="form-label">Emergency fund<div class="form-sublabel">Total ${eur(moneySum('fund', entries))} of ${eur(t.fundGoal)}</div></div>
      <div class="wc-inputs">${chip(fund, 0)}<button class="btn btn-secondary btn-sm" data-wm="fund">+ Add</button></div></div>
    <div class="wc-head" style="margin-top:8px;"><div class="form-label">Side income</div>
      <div class="wc-inputs">${sideIncomeOk(entries, monday, to) && t.sideIncomeWeekly > 0 ? `<span class="chip chip-good">● ${eur(inc)} / ${eur(t.sideIncomeWeekly)}</span>` : chip(inc, t.sideIncomeWeekly)}<button class="btn btn-secondary btn-sm" data-wm="income">+ Add</button></div></div>
    <button class="btn btn-ghost btn-sm" data-wm="page" style="padding-left:0;margin-top:6px;">Open Money ›</button>`;
  box.querySelectorAll('[data-wm]').forEach(b => b.addEventListener('click', () =>
    ({ fund: () => openFundModal(false), income: () => openIncomeModal(), page: () => showScreen('money') })[b.dataset.wm]()));
}

/* ----------------------------------------------------------
   Settings: side income sources
   ---------------------------------------------------------- */
function buildSourcesCard() {
  return card('Side income sources', `
    ${activeSources().map(s => `<div class="nw-asset src-edit"><input type="text" class="input-field" maxlength="40" data-src-name="${s.id}" value="${escapeHtml(s.name)}" aria-label="Source name">
      <button class="icon-btn entry-del" data-src-del="${s.id}" aria-label="Delete ${escapeHtml(s.name)}">×</button></div>`).join('')}
    <div class="nw-asset src-edit"><input type="text" class="input-field" maxlength="40" id="src-new" placeholder="New source" aria-label="New source">
      <button class="btn btn-secondary btn-sm" id="src-add">Add</button></div>
    <div class="form-sublabel">Deleting a source keeps its past entries.</div>`);
}

function attachSourcesHandlers(body) {
  const taken = (name, id) => activeSources().some(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase());
  body.querySelectorAll('[data-src-name]').forEach(inp => inp.addEventListener('change', () => {
    const s = CONFIG.money.sources.find(x => x.id === inp.dataset.srcName), name = inp.value.trim();
    if (!name || taken(name, s.id)) { inp.value = s.name; return showToast(name ? 'You already have a source with that name.' : 'A source needs a name.', 'error'); }
    s.name = name; saveConfig(); showToast('Source renamed.');
  }));
  body.querySelectorAll('[data-src-del]').forEach(b => b.addEventListener('click', () => {
    if (activeSources().length < 2) return showToast('Keep at least one source.', 'error');
    const s = CONFIG.money.sources.find(x => x.id === b.dataset.srcDel);
    confirmAction(`Delete the source "${escapeHtml(s.name)}"? Its past entries stay.`, () => { s.gone = true; saveConfig(); renderSettings(); });
  }));
  body.querySelector('#src-add')?.addEventListener('click', () => {
    const name = body.querySelector('#src-new').value.trim();
    if (!name) return showToast('Name the new source.', 'error');
    if (taken(name)) return showToast('You already have a source with that name.', 'error');
    addSource(name); showToast('Source added.'); renderSettings();
  });
}
