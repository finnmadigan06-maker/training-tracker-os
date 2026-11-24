/* ============================================================
   MONSTER TRACKER
   Cans live in localStorage ("tt_monsters"), apart from the
   entries store, so they never count as a logged day and the
   Week Score is never touched.
     cans    : [{ id, date: "YYYY-MM-DD", time: "HH:MM" }]
     targets : { <monday>: n }  weekly target from that week on
   Baseline per day and price per can are in CONFIG.monsters.
   ============================================================ */

const MONSTERS_KEY = 'tt_monsters';
const MONSTER_DEFAULT_TARGET = 14;
const MONSTER_LATE = '14:00';          /* a can after this counts as late caffeine */
const MONSTER_INSIGHT_DAYS = 10;       /* days of tracking before the sleep insight shows */
const MONSTER_COL = '#65A30D';

let _monsters = null;
let _monsterOpen = true;               /* Progress section, expanded by default */

function loadMonsters() {
  if (_monsters) return _monsters;
  try { _monsters = JSON.parse(localStorage.getItem(MONSTERS_KEY)) || {}; }
  catch { _monsters = {}; }
  _monsters.cans    = Array.isArray(_monsters.cans) ? _monsters.cans : [];
  _monsters.targets = _monsters.targets && typeof _monsters.targets === 'object' ? _monsters.targets : {};
  return _monsters;
}

function saveMonsters(m) {
  _monsters = null;
  localStorage.setItem(MONSTERS_KEY, JSON.stringify(m));
}

/* ----------------------------------------------------------
   Cans
   ---------------------------------------------------------- */
function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function cansOn(date) {
  return loadMonsters().cans.filter(c => c.date === date)
    .sort((a, b) => a.time.localeCompare(b.time));
}

function monsterCount(from, to) {
  return loadMonsters().cans.filter(c => c.date >= from && c.date <= to).length;
}

function addCan(date, time = nowHHMM()) {
  const m = loadMonsters();
  m.cans.push({ id: newId(), date, time });
  saveMonsters(m);
}

function updateCan(id, patch) {
  const m = loadMonsters();
  const c = m.cans.find(x => x.id === id);
  if (c) Object.assign(c, patch);
  saveMonsters(m);
}

function deleteCan(id) {
  const m = loadMonsters();
  m.cans = m.cans.filter(x => x.id !== id);
  saveMonsters(m);
}

/* Date of the first can logged, or null */
function monsterStart() {
  const dates = loadMonsters().cans.map(c => c.date);
  return dates.length ? dates.reduce(minDate) : null;
}

/* ----------------------------------------------------------
   Weekly target: the latest change made on or before this week
   ---------------------------------------------------------- */
function monsterTargetFor(monday) {
  const t = loadMonsters().targets;
  const key = Object.keys(t).filter(k => k <= monday).sort().pop();
  return key ? t[key] : MONSTER_DEFAULT_TARGET;
}

/* Applies from the current week on; earlier weeks keep theirs */
function setMonsterTarget(n) {
  const m   = loadMonsters();
  const cur = weekStartStr(todayStr());
  Object.keys(m.targets).forEach(k => { if (k >= cur) delete m.targets[k]; });
  m.targets[cur] = Math.max(0, n);
  saveMonsters(m);
}

/* ----------------------------------------------------------
   Pace this week (always as of the real today)
   status: on | tight | pace | over
   ---------------------------------------------------------- */
function monsterPace(today = todayStr()) {
  const mon = weekStartStr(today), sun = weekSundayStr(mon);
  const target = monsterTargetFor(mon);
  const cans   = monsterCount(mon, sun);
  const left   = target - cans;
  /* Today counts as a day left until a can is logged today */
  const daysLeft = daysDiff(today, sun) + (cansOn(today).length ? 0 : 1);
  const perDayTarget = target / 7;
  const perDay = daysLeft > 0 ? left / daysLeft : null;
  let status;
  if (cans > target)                     status = 'over';
  else if (perDay === null)              status = 'on';
  else if (perDay >= perDayTarget)       status = 'on';
  else if (perDay >= perDayTarget - 0.5) status = 'tight';
  else                                   status = 'pace';
  return { mon, target, cans, left, daysLeft, perDay, perDayTarget, status };
}

const MONSTER_STATUS = {
  on:    ['good', 'On track'],
  tight: ['warn', 'Tight'],
  pace:  ['bad',  'Over pace'],
  over:  ['bad',  'Over target'],
};

/* ----------------------------------------------------------
   Money saved
   A week's saving = max(0, baseline x days elapsed - cans) x price.
   Days elapsed run to today (7 once the week is over) and start
   no earlier than the first can logged.
   ---------------------------------------------------------- */
function monsterDaysElapsed(monday, today = todayStr()) {
  const start = monsterStart();
  if (!start) return 0;
  const from = maxDate(monday, start);
  const to   = minDate(weekSundayStr(monday), today);
  return to < from ? 0 : daysDiff(from, to) + 1;
}

function monsterWeekSaved(monday, today = todayStr()) {
  const c = CONFIG.monsters;
  const days  = monsterDaysElapsed(monday, today);
  const cans  = monsterCount(monday, minDate(weekSundayStr(monday), today));
  const allowance = c.baselinePerDay * days;
  return { days, cans, tracked: days > 0,
    euros: Math.max(0, allowance - cans) * c.pricePerCan,
    over:  Math.max(0, round1(cans - allowance)) };
}

function monsterTotalSaved(today = todayStr()) {
  const start = monsterStart();
  if (!start) return 0;
  let sum = 0;
  for (let m = weekStartStr(start); m <= today; m = addWeeks(m, 1)) sum += monsterWeekSaved(m, today).euros;
  return sum;
}

function fmtEuro(v) { return `€${v.toFixed(2)}`; }
function fmtCans(n) { return `${fmt1(n)} can${n === 1 ? '' : 's'}`; }

function savedText(s) {
  if (!s.tracked) return 'Not tracked yet';
  return s.over > 0 ? `€0 saved, ${fmtCans(s.over)} over your old normal` : fmtEuro(s.euros);
}

/* ----------------------------------------------------------
   Streak: finished weeks in a row at or under their target
   ---------------------------------------------------------- */
function monsterStreak(today = todayStr()) {
  const start = monsterStart();
  if (!start) return 0;
  const first = weekStartStr(start);
  let n = 0;
  for (let m = addWeeks(weekStartStr(today), -1); m >= first; m = addWeeks(m, -1)) {
    if (monsterCount(m, weekSundayStr(m)) > monsterTargetFor(m)) break;
    n++;
  }
  return n;
}

/* ----------------------------------------------------------
   Late caffeine vs sleep. A day is matched to the next
   morning's sleep entry (sleep is dated by the wake day).
   ---------------------------------------------------------- */
function lateCaffeineInsight(entries, today = todayStr()) {
  const start = monsterStart();
  const days  = start ? daysDiff(start, today) + 1 : 0;
  if (days < MONSTER_INSIGHT_DAYS) return { ready: false, days };

  const sleepBy = {};
  entries.filter(e => e.type === 'sleep').forEach(e => { sleepBy[e.date] = e; });
  const groups = { late: [], none: [] };
  for (let d = start; d < today; d = addDays(d, 1)) {
    const s = sleepBy[addDays(d, 1)];
    if (!s) continue;
    const late = cansOn(d).some(c => c.time > MONSTER_LATE);
    groups[late ? 'late' : 'none'].push(s);
  }
  const sum = list => ({
    n:    list.length,
    wake: avgOrNull(list.filter(s => s.wakeFeeling > 0).map(s => s.wakeFeeling)),
    bed:  avgOrNull(list.filter(s => s.hoursInBed > 0).map(s => s.hoursInBed)),
  });
  return { ready: true, days, late: sum(groups.late), none: sum(groups.none) };
}

/* ----------------------------------------------------------
   Today card
   ---------------------------------------------------------- */
function buildMonsterTodayCard(date) {
  const cans = cansOn(date);
  const mon  = weekStartStr(date);
  const left = monsterTargetFor(mon) - monsterCount(mon, weekSundayStr(mon));
  const times = cans.map(c =>
    `<button class="pill mon-time" data-can-id="${c.id}" aria-label="Edit can at ${c.time}">${c.time}</button>`).join('');

  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `
    <div class="card-title">Monsters</div>
    <div class="form-row" style="padding:0;border:none;">
      <div>
        <div class="mon-count mono">${cans.length}</div>
        <div class="form-sublabel" style="${left < 0 ? 'color:var(--red);font-weight:700;' : ''}">
          ${left < 0 ? `${-left} over this week's target` : `${left} left this week`}</div>
      </div>
      <div class="counter-control">
        <button class="counter-btn" id="monster-minus" aria-label="Remove a can">${SVG_MINUS}</button>
        <button class="counter-btn" id="monster-plus" aria-label="Add a can">${SVG_PLUS}</button>
      </div>
    </div>
    ${times ? `<div class="pill-group" style="margin-top:10px;">${times}</div>
      <div class="form-sublabel" style="margin-top:6px;">Tap a time to change it</div>` : ''}`;  return div;
}

function attachMonsterTodayHandlers(root, date, rerender) {
  root.querySelector('#monster-plus')?.addEventListener('click', () => openCanModal(null, rerender, date));
  root.querySelector('#monster-minus')?.addEventListener('click', () => {
    const cans = cansOn(date);
    if (!cans.length) return;
    deleteCan(cans[cans.length - 1].id);
    rerender();
  });
  root.querySelectorAll('[data-can-id]').forEach(b =>
    b.addEventListener('click', () => openCanModal(b.dataset.canId, rerender)));
}

/* Add (id null: date = the day shown, time = now) or edit a can.
   Both start filled in and can be changed before saving. */
function openCanModal(id, rerender, date) {
  const can = id ? loadMonsters().cans.find(c => c.id === id) : { date, time: nowHHMM() };
  if (!can) return;
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="form-row">
      <span class="form-label">Day</span>
      <input type="date" class="input-field input-field-sm mono" id="can-date" value="${can.date}"
        max="${todayStr()}" style="width:150px;">
    </div>
    <div class="form-row">
      <span class="form-label">Time you drank it</span>
      <input type="time" class="input-field input-field-sm mono" id="can-time" value="${can.time}" style="width:120px;">
    </div>
    <button class="btn btn-primary btn-full mt-12" id="can-save">${id ? 'Save' : 'Log can'}</button>
    ${id ? `<button class="btn btn-ghost btn-full" id="can-delete" style="color:var(--red);margin-top:6px;">Delete can</button>` : ''}`;
  openModal({ title: id ? 'Edit Monster' : 'Log a Monster', content: c });
  c.querySelector('#can-save').addEventListener('click', () => {
    const d    = c.querySelector('#can-date').value;
    const time = c.querySelector('#can-time').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return showToast('Pick a day.', 'error');
    if (d > todayStr())                  return showToast('That day has not happened yet.', 'error');
    if (!/^\d{2}:\d{2}$/.test(time))     return showToast('Enter a time.', 'error');
    if (id) updateCan(id, { date: d, time }); else addCan(d, time);
    closeModal();
    showToast(id ? 'Can updated.' : `Can logged at ${time}${d !== todayStr() ? ` on ${fmtDate(d)}` : ''}.`);
    rerender();
  });
  c.querySelector('#can-delete')?.addEventListener('click', () => {
    deleteCan(id);
    closeModal(); showToast('Can deleted.'); rerender();
  });
}

/* ----------------------------------------------------------
   Progress section (collapsible, expanded by default)
   ---------------------------------------------------------- */
function buildMonsterSection(entries) {
  const today = todayStr();
  const p     = monsterPace(today);
  const [cls, label] = MONSTER_STATUS[p.status];
  const thisW = monsterWeekSaved(p.mon, today);
  const lastW = monsterWeekSaved(addWeeks(p.mon, -1), today);
  const lateThisWeek = loadMonsters().cans
    .filter(c => c.date >= p.mon && c.date <= weekSundayStr(p.mon) && c.time > MONSTER_LATE).length;

  const leftLine = p.left < 0
    ? `${fmtCans(-p.left)} over the target of ${p.target}`
    : p.daysLeft === 0
      ? `${fmtCans(p.left)} left, week ends today`
      : `${fmtCans(p.left)} left for ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left (${p.perDay.toFixed(1)} per day)`;

  const streak = monsterStreak(today);
  const div = document.createElement('div');
  div.className = 'card how-scores';
  div.innerHTML = `
    <details ${_monsterOpen ? 'open' : ''} id="monster-details">
      <summary>Monster tracker</summary>
      <div class="how-body mon-body">
        <div class="form-row" style="padding:0 0 10px;">
          <div>
            <div class="form-label">Weekly target</div>
            <div class="form-sublabel">Changes apply from this week on</div>
          </div>
          <div class="counter-control">
            <button class="counter-btn" data-mon-target="-1" aria-label="Lower target">${SVG_MINUS}</button>
            <span class="counter-value mono">${p.target}</span>
            <button class="counter-btn" data-mon-target="1" aria-label="Raise target">${SVG_PLUS}</button>
          </div>
        </div>

        <div class="goal-head" style="margin-top:12px;">
          <div class="goal-name">This week: <span class="mono">${p.cans} / ${p.target}</span></div>
          <span class="chip chip-${cls}">${label}</span>
        </div>
        <div class="goal-bar"><div class="goal-fill fill-${cls}"
          style="width:${p.target > 0 ? Math.min(100, Math.round(p.cans / p.target * 100)) : (p.cans ? 100 : 0)}%;"></div></div>
        <div class="goal-line">${leftLine}</div>
        <div class="goal-note">Target pace ${p.perDayTarget.toFixed(1)} a day · ${lateThisWeek} after 2pm this week</div>

        <h4>Money saved</h4>
        <div class="mon-money">
          <div><span>Saved this week</span><b class="mono">${savedText(thisW)}</b></div>
          <div><span>Saved last week</span><b class="mono">${savedText(lastW)}</b></div>
          <div><span>Total saved since start</span><b class="mono">${fmtEuro(monsterTotalSaved(today))}</b></div>
        </div>
        <div class="goal-note">Old normal ${fmt1(CONFIG.monsters.baselinePerDay)} a day at ${fmtEuro(CONFIG.monsters.pricePerCan)} a can. Change these in Settings.</div>

        <h4>Last 8 weeks</h4>
        ${monsterChartSvg(today)}
        <div class="wchart-legend">
          <span><i class="lg-dash"></i>Target</span>
          <span>Target hit <b>${streak}</b> week${streak === 1 ? '' : 's'} in a row</span>
        </div>

        <h4>Late caffeine and sleep</h4>
        ${lateInsightHtml(lateCaffeineInsight(entries, today))}
      </div>
    </details>`;
  return div;
}

function lateInsightHtml(ins) {
  if (!ins.ready) {
    return `<p>Shows once you have ${MONSTER_INSIGHT_DAYS} days of data (${ins.days} so far).</p>`;
  }
  const f = g => `${g.wake === null ? '--' : g.wake.toFixed(1)} / ${g.bed === null ? '--' : fmtHours(g.bed)}`;
  return `<p>Days with a can after 2pm: avg wake feeling ${f(ins.late)}.
    Days without: ${f(ins.none)}.</p>
    <p class="goal-note" style="margin:0;">Wake feeling / time in bed the next morning.
      ${ins.late.n} night${ins.late.n === 1 ? '' : 's'} with, ${ins.none.n} without.</p>`;
}

/* Bars = cans per week (green at or under target, red over), dashed = target */
function monsterChartSvg(today) {
  const W = 340, H = 150, L = 24, R = 6, T = 14, B = 22;
  const cur = weekStartStr(today);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const m = addWeeks(cur, i - 7);
    return { m, cans: monsterCount(m, weekSundayStr(m)), target: monsterTargetFor(m) };
  });
  const hi = Math.max(1, ...weeks.map(w => Math.max(w.cans, w.target)));
  const slot = (W - L - R) / weeks.length;
  const y = v => T + (hi - v) / hi * (H - T - B);

  const step = Math.max(1, Math.ceil(hi / 4));
  const grid = [];
  for (let v = 0; v <= hi; v += step) {
    grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="wc-grid"/>
      <text x="${L - 6}" y="${y(v) + 3}" class="wc-ylab">${v}</text>`);
  }
  const cols = weeks.map((w, i) => {
    const x0 = L + i * slot, bw = slot * 0.56, bx = x0 + (slot - bw) / 2;
    const live = w.m === cur;
    const col  = w.cans > w.target ? 'var(--dash-bad)' : 'var(--dash-good)';
    return `
      ${w.cans ? `<rect x="${bx.toFixed(1)}" y="${y(w.cans).toFixed(1)}" width="${bw.toFixed(1)}"
        height="${(y(0) - y(w.cans)).toFixed(1)}" rx="3" fill="${col}" opacity="${live ? 0.5 : 1}">
        <title>Week of ${fmtDay(w.m)}: ${w.cans} (target ${w.target})</title></rect>
      <text x="${(bx + bw / 2).toFixed(1)}" y="${(y(w.cans) - 3).toFixed(1)}" text-anchor="middle" class="wc-xlab">${w.cans}</text>` : ''}
      <line x1="${(x0 + 2).toFixed(1)}" x2="${(x0 + slot - 2).toFixed(1)}" y1="${y(w.target)}" y2="${y(w.target)}" class="wc-goal"/>
      <text x="${(x0 + slot / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="wc-xlab">${
        i === 0 || w.m.slice(5, 7) !== weeks[i - 1].m.slice(5, 7) ? fmtDay(w.m) : strToDate(w.m).getDate()}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="wchart" role="img" aria-label="Monsters per week">
    ${grid.join('')}${cols}</svg>`;
}

function attachMonsterSectionHandlers(root, rerender) {
  root.querySelector('#monster-details')?.addEventListener('toggle', e => { _monsterOpen = e.target.open; });
  root.querySelectorAll('[data-mon-target]').forEach(b => b.addEventListener('click', () => {
    const next = monsterTargetFor(weekStartStr(todayStr())) + parseInt(b.dataset.monTarget);
    if (next < 0) return;
    setMonsterTarget(next);
    rerender();
  }));
}

/* ----------------------------------------------------------
   Week dashboard tile. While Live, compared to last week at
   the same weekday; a finished week to last week in full.
   ---------------------------------------------------------- */
function monsterTileHtml(mondayStr) {
  const today = todayStr();
  const live  = today <= weekSundayStr(mondayStr);
  const asOf  = live ? today : weekSundayStr(mondayStr);
  const prevMon = addWeeks(mondayStr, -1);
  const start   = monsterStart();
  const cans    = monsterCount(mondayStr, asOf);
  const prev    = monsterCount(prevMon, live ? addWeeks(asOf, -1) : weekSundayStr(prevMon));
  const target  = monsterTargetFor(mondayStr);
  const saved   = monsterWeekSaved(mondayStr, today);
  const tracked = start && start <= asOf;

  let status = 'none', chip;
  if (!start || start > weekSundayStr(prevMon)) {
    chip = `<span class="chip chip-none">No last week</span>`;
  } else if (cans === prev) {
    chip = `<span class="chip chip-none">${STATUS_ARROW.same} No change</span>`;
  } else {
    status = cans < prev ? 'good' : 'bad';
    chip = `<span class="chip chip-${status}">${STATUS_ARROW[cans > prev ? 'up' : 'down']} ${Math.abs(cans - prev)}</span>`;
  }
  if (live && status !== 'none') chip += `<div class="mtile-cap">vs same point last week</div>`;

  return `
    <div class="mtile mtile-${status}" style="--cat:${MONSTER_COL};">
      <div class="mtile-label">Monsters</div>
      <div class="mtile-value mono">${tracked ? `${cans}<span class="mtile-unit">/ ${target}</span>` : '<span class="mtile-empty">--</span>'}</div>
      <div class="mtile-sub">${!tracked ? 'Not tracked yet' : saved.over > 0 ? savedText(saved) : `Saved ${fmtEuro(saved.euros)}`}</div>
      <div class="mtile-chip">${chip}</div>
    </div>`;
}
