/* ============================================================
   WEEKLY PLAN
   - Settings holds your default week (Mon to Sun, sessions per day).
   - On Sunday you confirm or tweak next week's plan from it. If you
     don't, the default week is used from Monday.
   - During the week you can move a session to another day (today or
     later), add sessions, or mark a day "Rest: injury / illness" with
     a reason. None of those flag.
   - A planned session is missed when its day passes and it wasn't
     done, moved or excused.
   - Sessions KPI = completed planned / planned (abs and wall ball are
     tracked but don't count).
   - Hard / light day (for calorie targets): worked out from the plan,
     a hard session logged that day, or your override.

   Stored in the week record (synced): weeks[monday].plan =
     { days: { 'YYYY-MM-DD': { s: [session...], out?: true, rest?: {kind, note}, type?: 'hard'|'light',
                               t?: { calories?, protein?, steps? } } },
       confirmed: ISO time | 'auto' }
   A session is its type, or { k: type, at?: 'am'|'pm', n?: note }.
   out: a planned night out (see the night habit in checkins.js).
   t holds only the targets you changed for that day. The rest follow
   Settings, so moving a session still moves its hard-day calories.
   ============================================================ */

const DOW_KEYS  = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DOW_LABEL = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

const _gymIs = t => e => e.subtype === 'gym' && e.gymType === t;
const _subIs = (...s) => e => s.includes(e.subtype);

/* hard: makes the day a hard (calorie) day. counts: towards completed / planned */
const PLAN_TYPES = {
  fullBody:         { label: 'Full body',         hard: true,  counts: true,  match: _gymIs('fullBody') },
  accessory:        { label: 'Accessory',         hard: false, counts: true,  match: _gymIs('accessory') },
  abs:              { label: 'Abs',               hard: false, counts: false, match: _gymIs('abs') },
  footballTraining: { label: 'Football training', hard: true,  counts: true,  match: _subIs('footballTraining') },
  hurlingTraining:  { label: 'Hurling training',  hard: true,  counts: true,  match: _subIs('hurlingTraining') },
  footballMatch:    { label: 'Football match',    hard: true,  counts: true,  match: _subIs('footballMatch') },
  hurlingMatch:     { label: 'Hurling match',     hard: true,  counts: true,  match: _subIs('hurlingMatch') },
  run:              { label: 'Run',               hard: true,  counts: true,  match: _subIs('run') },
  conditioning:     { label: 'Conditioning',      hard: true,  counts: true,  match: _subIs('conditioning') },
  cardioEasy:       { label: 'Easy cardio',       hard: false, counts: true,  match: _subIs('gymCardio') },
  cardioHard:       { label: 'Hard cardio',       hard: true,  counts: true,  match: _subIs('gymCardio') },
  padelLight:       { label: 'Padel (light)',     hard: false, counts: true,  match: _subIs('padel') },
  padelHeavy:       { label: 'Padel (heavy)',     hard: true,  counts: true,  match: _subIs('padel') },
  golf:             { label: 'Golf',              hard: false, counts: true,  match: _subIs('golf') },
  wallBall:         { label: 'Wall ball',         hard: false, counts: false, match: _subIs('wallBall') },
  mobility:         { label: 'Mobility',          hard: false, counts: false, match: e => e.type === 'recovery' && e.stretchMin > 0 },
  aerobic:          { label: 'Easy aerobic',      hard: false, counts: true,  match: _subIs('gymCardio', 'run') },
  clubOrCond:       { label: 'Club training / conditioning', hard: true, counts: true, match: _subIs('footballTraining', 'hurlingTraining', 'conditioning') },
};

/* A planned session: its type on its own, or with a time of day and a note */
const PLAN_SLOTS = { am: 'AM', pm: 'PM' };
const itemKey = x => typeof x === 'string' ? x : x.k;
const itemLabel = x => PLAN_TYPES[itemKey(x)]?.label || itemKey(x);
const makeItem = (k, at, n) => at || n ? { k, ...(at ? { at } : {}), ...(n ? { n } : {}) } : k;
const itemText = x => `${PLAN_SLOTS[x.at] ? `${PLAN_SLOTS[x.at]} ` : ''}${itemLabel(x)}${x.n ? ` (${x.n})` : ''}`;

/* The day's sessions, morning first, each part of the day named once */
function planItemsHtml(items) {
  const rank = i => i.at === 'am' ? 0 : i.at === 'pm' ? 1 : 2;
  const list = [...items].sort((a, b) => rank(a) - rank(b) || a.idx - b.idx);
  return [0, 1, 2].map(r => list.filter(i => rank(i) === r)).filter(g => g.length).map(g => {
    const html = g.map(planItemHtml).join('');
    return g[0].at ? `<span class="plan-group"><span class="plan-slot">${PLAN_SLOTS[g[0].at]}</span><span class="plan-group-items">${html}</span></span>` : html;
  }).join('');
}
function planItemHtml(i) {
  return `<span class="plan-item st-${i.status}${i.counts ? '' : ' plan-extra'}">${PLAN_ICON[i.status]}${i.label}${i.note ? ` <i class="plan-note">${escapeHtml(i.note)}</i>` : ''}</span>`;
}

const REST_KINDS = { injury: 'Injury', illness: 'Illness' };

/* A logged session that makes the day hard, planned or not */
function entryIsHard(e) {
  if (e.type !== 'training') return false;
  if (e.subtype === 'gym') return e.gymType === 'fullBody';
  if (['footballTraining', 'hurlingTraining', 'footballMatch', 'hurlingMatch', 'run', 'conditioning'].includes(e.subtype)) return true;
  if (e.subtype === 'gymCardio') return e.intensity === 'hard';
  if (e.subtype === 'padel') return e.intensity === 'heavy';
  return false;
}

/* ----------------------------------------------------------
   Plans: read, create, save
   ---------------------------------------------------------- */
function planTemplate() { return CONFIG.plan.template; }

function planFromTemplate(monday) {
  const days = {};
  weekDays(monday).forEach((date, i) => { days[date] = { s: [...(planTemplate()[DOW_KEYS[i]] || [])] }; });
  return { days };
}

function getPlan(monday) { return getWeekRec(monday).plan || null; }

function savePlan(monday, plan) { setWeekRec(monday, { plan }); }

/* This week and earlier weeks (from the first plan week) get the default
   week automatically when nothing was confirmed on Sunday */
function ensurePlan(monday) {
  const existing = getPlan(monday);
  if (existing) return existing;
  if (monday < CONFIG.plan.firstWeek || monday > weekStartStr(todayStr())) return null;
  const p = { ...planFromTemplate(monday), confirmed: 'auto' };
  savePlan(monday, p);
  return p;
}

function planDayRec(plan, date) { return plan?.days?.[date] || { s: [] }; }

/* ----------------------------------------------------------
   Targets for one day: what you planned, else the Settings default
   ---------------------------------------------------------- */
const DAY_TARGETS = [
  { key: 'calories', head: 'kcal',    label: 'Calories', min: 1000, max: 6000 },
  { key: 'protein',  head: 'Protein', label: 'Protein (g)', min: 20, max: 400 },
  { key: 'steps',    head: 'Steps',   label: 'Steps', min: 1000, max: 50000 },
];

const defaultTargets = dayType => ({ calories: calorieTarget(dayType), protein: CONFIG.targets.protein, steps: CONFIG.targets.steps });
function dayTargets(plan, date, dayType) { return { ...defaultTargets(dayType), ...planDayRec(plan, date).t }; }

/* Saves one typed target into rec.t. Empty or equal to the default = follow Settings.
   Returns false when the number makes no sense */
function setDayTarget(rec, key, raw, dayType) {
  const f = DAY_TARGETS.find(x => x.key === key), t = { ...rec.t };
  if (String(raw).trim() === '') delete t[key];
  else {
    const v = parseSteps(raw);
    if (v === null || v < f.min || v > f.max) { showToast(`${f.label}: enter ${fmtInt(f.min)} to ${fmtInt(f.max)}.`, 'error'); return false; }
    if (v === defaultTargets(dayType)[key]) delete t[key]; else t[key] = v;
  }
  if (Object.keys(t).length) rec.t = t; else delete rec.t;
  return true;
}

/* ----------------------------------------------------------
   Status of one day: each planned session done / missed / todo / excused
   ---------------------------------------------------------- */
function planDay(plan, date, dayEntries, today = todayStr()) {
  const d = planDayRec(plan, date);
  const training = dayEntries.filter(e => e.type === 'training');
  const used = new Set();
  const items = d.s.map((x, idx) => {
    const key = itemKey(x), t = PLAN_TYPES[key] || { label: key, hard: false, counts: false, match: () => false };
    const e = dayEntries.find(y => (y.type === 'training' || y.type === 'recovery') && !used.has(y.id) && t.match(y));
    if (e) used.add(e.id);
    const status = e ? 'done' : d.rest ? 'excused' : date < today ? 'missed' : 'todo';
    return { key, idx, at: x.at || null, note: x.n || '', label: t.label, hard: t.hard, counts: t.counts, status };
  });
  const auto = !d.rest && items.some(i => i.hard) ? 'hard'
    : training.some(entryIsHard) ? 'hard' : 'light';
  return {
    date, items, rest: d.rest || null,
    unplanned: training.filter(e => !used.has(e.id)),
    dayType: d.type || auto, autoType: auto, override: d.type || null,
  };
}

/* Completed planned / planned for a week (abs and wall ball excluded,
   excused days excluded unless the session was done anyway) */
function planProgress(plan, monday, entries, today = todayStr()) {
  let planned = 0, done = 0;
  const missed = [];
  weekDays(monday).forEach(date => {
    planDay(plan, date, entries.filter(e => e.date === date), today).items.forEach(i => {
      if (!i.counts || i.status === 'excused') return;
      planned++;
      if (i.status === 'done') done++;
      if (i.status === 'missed') missed.push({ date, label: i.label });
    });
  });
  return { planned, done, missed };
}

/* Hard / light for any date (used for calorie targets later) */
async function dayTypeFor(date) {
  const plan = getPlan(weekStartStr(date));
  return planDay(plan, date, await getEntriesByDate(date)).dayType;
}

/* ----------------------------------------------------------
   Today screen: this week's plan card
   ---------------------------------------------------------- */
const PLAN_ICON = {
  done:    '<span class="plan-ico ico-done" aria-label="done">✓</span>',
  missed:  '<span class="plan-ico ico-missed" aria-label="missed">✗</span>',
  todo:    '<span class="plan-ico ico-todo" aria-label="to do">○</span>',
  excused: '<span class="plan-ico ico-excused" aria-label="excused">–</span>',
};

async function buildPlanCard() {
  const today  = todayStr();
  const monday = weekStartStr(today);
  const next   = addWeeks(monday, 1);
  const plan   = ensurePlan(monday);
  const nextPlan = getPlan(next);
  const div = document.createElement('div');
  div.className = 'card plan-card';

  const isSunday = strToDate(today).getDay() === 0;
  const nextBtn = `
    <button class="btn ${isSunday && !nextPlan?.confirmed ? 'btn-primary' : 'btn-secondary'} btn-full mt-12" id="plan-next">
      ${nextPlan?.confirmed ? `✓ Next week planned. Edit` : isSunday ? 'Plan next week' : 'Plan next week'}</button>`;
  const noTemplate = DOW_KEYS.every(k => !(planTemplate()[k] || []).length);

  if (!plan) {
    div.innerHTML = `
      <div class="card-title">This week's plan</div>
      <p class="text-secondary" style="font-size:13px;">Weekly plans start the week of ${fmtDate(CONFIG.plan.firstWeek)}.
        ${noTemplate ? 'First set your default week in Settings.' : ''}</p>
      ${noTemplate ? '<button class="btn btn-secondary btn-full mt-12" id="plan-settings">Set default week</button>' : ''}
      ${nextBtn}`;
    return div;
  }

  const entries = await getEntriesByDateRange(monday, weekSundayStr(monday));
  const prog = planProgress(plan, monday, entries, today);
  const rows = weekDays(monday).map(date => {
    const pd = planDay(plan, date, entries.filter(e => e.date === date), today);
    const d = strToDate(date);
    const sessions = pd.items.length
      ? planItemsHtml(pd.items)
      : '<span class="plan-item plan-rest">Rest</span>';
    const extra = pd.unplanned.length ? `<span class="plan-item plan-unplanned">+ ${pd.unplanned.length} unplanned</span>` : '';
    const rest = pd.rest ? `<div class="plan-restnote">Rest: ${REST_KINDS[pd.rest.kind] || 'Rest'}${pd.rest.note ? `, ${escapeHtml(pd.rest.note)}` : ''}</div>` : '';
    return `
      <button class="plan-row${date === today ? ' is-today' : ''}${date < today ? ' is-past' : ''}" data-plan-date="${date}">
        <span class="plan-day"><b>${DAY_SHORT[d.getDay()]}</b><span>${d.getDate()}</span></span>
        <span class="plan-items">${sessions}${extra}${planDayRec(plan, date).out ? '<span class="plan-item">🌙 Night out</span>' : ''}${rest}</span>
        <span class="plan-type type-${pd.dayType}" title="${pd.dayType} day">${pd.dayType === 'hard' ? 'H' : 'L'}</span>
      </button>`;
  }).join('');

  const empty = prog.planned === 0 && !noTemplate;
  div.innerHTML = `
    <div class="card-title-row">
      <div class="card-title" style="margin:0;">This week's plan</div>
      <div class="plan-kpi"><b class="mono">${prog.done} / ${prog.planned}</b> done</div>
    </div>
    <div class="plan-rows">${rows}</div>
    <button class="btn btn-secondary btn-full mt-12" id="plan-this">Edit this week and daily targets</button>
    ${empty ? '<button class="btn btn-secondary btn-full mt-12" id="plan-fill">Use default week from today</button>' : ''}
    ${noTemplate ? '<p class="text-secondary" style="font-size:12px;margin-top:8px;">Set your default week in Settings so each week starts filled in.</p>' : ''}
    ${nextBtn}`;
  return div;
}

function attachPlanCardHandlers(root, rerender) {
  root.querySelectorAll('[data-plan-date]').forEach(b =>
    b.addEventListener('click', () => openPlanDaySheet(b.dataset.planDate, rerender)));
  root.querySelector('#plan-this')?.addEventListener('click', () => openWeekPlanner(weekStartStr(todayStr()), rerender));
  root.querySelector('#plan-next')?.addEventListener('click', () => openWeekPlanner(addWeeks(weekStartStr(todayStr()), 1), rerender));
  root.querySelector('#plan-settings')?.addEventListener('click', () => showScreen('settings'));
  root.querySelector('#plan-fill')?.addEventListener('click', () => {
    const today = todayStr(), monday = weekStartStr(today);
    const plan = ensurePlan(monday), fresh = planFromTemplate(monday);
    Object.keys(fresh.days).forEach(date => {
      if (date >= today && !planDayRec(plan, date).s.length) plan.days[date] = { ...planDayRec(plan, date), s: fresh.days[date].s };
    });
    savePlan(monday, plan);
    showToast('Default week added from today.');
    rerender();
  });
}

/* ----------------------------------------------------------
   Day sheet: move, add, rest (injury / illness), hard / light
   ---------------------------------------------------------- */
async function openPlanDaySheet(date, rerender) {
  const today  = todayStr();
  const monday = weekStartStr(date);
  const plan   = ensurePlan(monday) || { days: {} };
  const pd     = planDay(plan, date, await getEntriesByDate(date), today);
  const future = date >= today;
  const d = strToDate(date);
  const tNow = dayTargets(plan, date, pd.dayType);
  const moveDays = weekDays(monday).filter(x => x >= today && x !== date);

  const itemHtml = i => `
    <div class="pd-item">
      <div class="pd-item-head">${PLAN_ICON[i.status]}<b>${i.at ? `${PLAN_SLOTS[i.at]} ` : ''}${i.label}</b>
        <span class="pd-status">${{ done: 'Done', missed: 'Missed', todo: 'To do', excused: 'Excused' }[i.status]}${i.counts ? '' : ', not counted'}</span></div>${i.note ? `<div class="text-secondary" style="font-size:12px;">${escapeHtml(i.note)}</div>` : ''}
      ${future && i.status === 'todo' && moveDays.length ? `
        <div class="pd-move"><span class="form-sublabel">Move to</span>
          <div class="pill-group">${moveDays.map(x => `<button class="pill" data-move="${i.idx}" data-to="${x}">${fmtDate(x).split(' ').slice(0, 2).join(' ')}</button>`).join('')}</div>
        </div>` : ''}
    </div>`;

  const c = document.createElement('div');
  c.innerHTML = `
    ${pd.items.length ? pd.items.map(itemHtml).join('') : '<p class="text-secondary" style="font-size:13px;margin-bottom:8px;">Rest day. Nothing planned.</p>'}
    ${pd.unplanned.length ? `<p class="text-secondary" style="font-size:12px;margin:4px 0 8px;">Also logged (not planned): ${pd.unplanned.map(e => escapeHtml(e.label || e.subtype)).join(', ')}</p>` : ''}

    ${future ? `
      <div class="section-label" style="margin-top:12px;">Add a session</div>
      <div class="pill-group">${Object.entries(PLAN_TYPES).map(([k, t]) => `<button class="pill" data-add="${k}">${t.label}</button>`).join('')}</div>` : ''}

    ${future ? `<button class="btn btn-secondary btn-full mt-12" id="pd-out">${planDayRec(plan, date).out ? '🌙 Planned night out. Tap to remove' : '🌙 Mark a planned night out'}</button>` : ''}

    <div class="section-label" style="margin-top:14px;">Calorie day</div>
    <div class="pill-group">
      <button class="pill${!pd.override ? ' selected' : ''}" data-type="">Auto (${pd.autoType})</button>
      <button class="pill${pd.override === 'hard' ? ' selected' : ''}" data-type="hard">Hard</button>
      <button class="pill${pd.override === 'light' ? ' selected' : ''}" data-type="light">Light</button>
    </div>

    ${future ? `<div class="section-label" style="margin-top:14px;">Targets this day</div>
      <div class="pd-targets">${DAY_TARGETS.map(f => `<label><span>${f.label}</span>
        <input type="text" inputmode="numeric" autocomplete="off" class="input-field mono" data-pd-t="${f.key}" value="${tNow[f.key]}"></label>`).join('')}</div>` : ''}

    <div class="section-label" style="margin-top:14px;">Rest: injury or illness</div>
    ${pd.rest ? `
      <p style="font-size:13px;margin-bottom:8px;">${REST_KINDS[pd.rest.kind]}${pd.rest.note ? `: ${escapeHtml(pd.rest.note)}` : ''}. Sessions this day don't count as missed.</p>
      <button class="btn btn-secondary btn-full" id="pd-unrest">Undo rest day</button>` : `
      <div class="pill-group" id="pd-kind">${Object.entries(REST_KINDS).map(([k, l]) => `<button class="pill" data-kind="${k}">${l}</button>`).join('')}</div>
      <input type="text" class="input-field mt-8" id="pd-note" maxlength="80" placeholder="Reason (e.g. tight hamstring)">
      <button class="btn btn-secondary btn-full mt-8" id="pd-rest">Mark as rest day</button>`}
    <button class="btn btn-primary btn-full mt-12" id="pd-close">Done</button>`;
  openModal({ title: `${DAY_FULL[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]} · ${pd.dayType === 'hard' ? 'Hard' : 'Light'} day`, content: c });

  const update = (fn, msg) => {
    const p = ensurePlan(monday) || { days: {}, confirmed: 'auto' };
    p.days = p.days || {};
    /* Targets you typed are saved with whatever else you tapped */
    for (const inp of c.querySelectorAll('[data-pd-t]')) {
      if (inp.value.trim() !== String(tNow[inp.dataset.pdT]) && !setDayTarget(dayOf(p, date), inp.dataset.pdT, inp.value, pd.dayType)) return;
    }
    fn(p);
    savePlan(monday, p);
    if (msg) showToast(msg);
    closeModal(); rerender();
  };
  const dayOf = (p, x) => (p.days[x] = { ...planDayRec(p, x), s: [...planDayRec(p, x).s] });

  c.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', () => update(p => {
    const from = dayOf(p, date), to = dayOf(p, b.dataset.to);
    const [key] = from.s.splice(+b.dataset.move, 1);
    to.s.push(key);
  }, `Moved to ${fmtDate(b.dataset.to)}.`)));
  c.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => update(p => {
    dayOf(p, date).s.push(b.dataset.add);
  }, `${PLAN_TYPES[b.dataset.add].label} added.`)));
  c.querySelector('#pd-out')?.addEventListener('click', () => update(p => {
    const day = dayOf(p, date);
    if (day.out) delete day.out; else day.out = true;
  }));
  c.querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => update(p => {
    const day = dayOf(p, date);
    if (b.dataset.type) day.type = b.dataset.type; else delete day.type;
  })));
  let kind = null;
  c.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => {
    kind = b.dataset.kind;
    c.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('selected', x === b));
  }));
  c.querySelector('#pd-rest')?.addEventListener('click', () => {
    if (!kind) return showToast('Pick injury or illness.', 'error');
    const note = c.querySelector('#pd-note').value.trim();
    if (!note) return showToast('Add a short reason.', 'error');
    update(p => { dayOf(p, date).rest = { kind, note }; }, 'Marked as a rest day.');
  });
  c.querySelector('#pd-unrest')?.addEventListener('click', () => update(p => { delete dayOf(p, date).rest; }, 'Rest day removed.'));
  c.querySelector('#pd-close').addEventListener('click', () =>
    [...c.querySelectorAll('[data-pd-t]')].some(i => i.value.trim() !== String(tNow[i.dataset.pdT])) ? update(() => {}, 'Targets saved.') : closeModal());
}

/* ----------------------------------------------------------
   Week editor (used for the default week in Settings)
   days: [{ id, label, s: [] }]; onChange(days) after every edit
   ---------------------------------------------------------- */
/* Tap a session for its time of day and note. Shared with the planning grid */
function weChipHtml(x, id, i, locked) {
  const text = `${x.at ? `<b class="we-slot">${PLAN_SLOTS[x.at]}</b> ` : ''}${itemLabel(x)}${x.n ? ' ✎' : ''}`;
  return `<span class="we-chip">${locked ? text : `<button class="we-name" data-we-edit="${id}" data-i="${i}">${text}</button><button class="we-x" data-we-del="${id}" data-i="${i}" aria-label="Remove ${itemLabel(x)}">×</button>`}</span>`;
}
function weItemEditHtml(days, open) {
  const x = open && days.find(d => d.id === open.id)?.s[open.i];
  if (!x) return '';
  return `<div class="we-edit"><b>${itemLabel(x)}</b><div class="pill-group">${[['', 'Any time'], ['am', 'AM'], ['pm', 'PM']].map(([v, l]) =>
    `<button class="pill${(x.at || '') === v ? ' selected' : ''}" data-we-at="${v}">${l}</button>`).join('')}</div>
    <input type="text" class="input-field" data-we-note maxlength="80" value="${escapeHtml(x.n || '')}" placeholder="Note, e.g. with a friend, 7pm" aria-label="Note"></div>`;
}
/* open: { cur } remembers which session is being edited between redraws */
function bindWeItems(root, days, open, draw) {
  const day = id => days.find(d => d.id === id);
  root.querySelectorAll('[data-we-edit]').forEach(b => b.addEventListener('click', () => {
    const { weEdit: id, i } = b.dataset;
    open.cur = open.cur && open.cur.id === id && open.cur.i === +i ? null : { id, i: +i };
    draw();
  }));
  const set = patch => { const l = day(open.cur.id).s, x = l[open.cur.i], v = { at: x.at, n: x.n, ...patch }; l[open.cur.i] = makeItem(itemKey(x), v.at, v.n); draw(); };
  root.querySelectorAll('[data-we-at]').forEach(b => b.addEventListener('click', () => set({ n: root.querySelector('[data-we-note]').value.trim(), at: b.dataset.weAt || undefined })));
  root.querySelector('[data-we-note]')?.addEventListener('change', e => set({ n: e.target.value.trim() }));
}

function weekEditorHtml(days, open) {
  return days.map(d => `
    <div class="we-row" data-we="${d.id}">
      <div class="we-head">
        <span class="we-day">${d.label}</span>
        <span class="we-items">${d.s.length ? d.s.map((x, i) => weChipHtml(x, d.id, i)).join('')
          : '<span class="text-secondary" style="font-size:13px;">Rest</span>'}</span>
        <button class="btn btn-ghost btn-sm we-add" data-we-open="${d.id}">+ Add</button>
      </div>
      <div class="pill-group we-picker hidden" data-we-picker="${d.id}">
        ${Object.entries(PLAN_TYPES).map(([k, t]) => `<button class="pill" data-we-add="${d.id}" data-k="${k}">${t.label}</button>`).join('')}
      </div>
      ${open?.id === d.id ? weItemEditHtml(days, open) : ''}
    </div>`).join('');
}

function bindWeekEditor(root, days, onChange) {
  const open = { cur: null };
  const draw = () => {
    root.innerHTML = weekEditorHtml(days, open.cur);
    bindWeItems(root, days, open, () => { onChange(days); draw(); });
    root.querySelectorAll('[data-we-open]').forEach(b => b.addEventListener('click', () =>
      root.querySelector(`[data-we-picker="${b.dataset.weOpen}"]`).classList.toggle('hidden')));
    root.querySelectorAll('[data-we-add]').forEach(b => b.addEventListener('click', () => {
      days.find(d => d.id === b.dataset.weAdd).s.push(b.dataset.k);
      onChange(days); draw();
    }));
    root.querySelectorAll('[data-we-del]').forEach(b => b.addEventListener('click', () => {
      days.find(d => d.id === b.dataset.weDel).s.splice(+b.dataset.i, 1);
      open.cur = null; onChange(days); draw();
    }));
  };
  draw();
}

/* ----------------------------------------------------------
   Planning grid: Mon to Sun, sessions + calorie, protein and step
   targets. Past days of the current week are shown but locked.
   days: [{ id, s, t?, type?, rest? }]
   ---------------------------------------------------------- */
const gridDayType = d => planDay({ days: { [d.id]: d } }, d.id, []).dayType;

function planGridHtml(days, today, open) {
  return `
    <div class="pg-row pg-head"><span></span><span>Sessions</span>${DAY_TARGETS.map(f => `<span>${f.head}</span>`).join('')}</div>
    ${days.map(d => {
      const type = gridDayType(d), t = dayTargets({ days: { [d.id]: d } }, d.id, type), locked = d.id < today, dt = strToDate(d.id);
      return `<div class="pg-row${locked ? ' pg-locked' : ''}" data-pg="${d.id}">
        <span class="pg-day"><b>${DAY_SHORT[dt.getDay()]}</b><i>${dt.getDate()}</i></span>
        <span class="pg-s">${d.s.map((x, i) => weChipHtml(x, d.id, i, locked)).join('')
          || '<span class="pg-rest">Rest</span>'}${locked ? '' : `<button class="pg-add" data-we-open="${d.id}" aria-label="Add a session">+</button>`}
          <button class="pg-out${d.out ? ' on' : ''}" data-we-out="${d.id}" aria-pressed="${!!d.out}" aria-label="Planned night out"${locked ? ' disabled' : ''}>🌙</button></span>
        ${DAY_TARGETS.map(f => `<input type="text" inputmode="numeric" autocomplete="off" class="input-field mono pg-in${d.t?.[f.key] !== undefined ? ' pg-own' : ''}"
          data-pg-t="${f.key}" value="${t[f.key]}" aria-label="${DAY_FULL[dt.getDay()]} ${f.label}"${locked ? ' disabled' : ''}>`).join('')}
        <div class="pill-group we-picker hidden" data-we-picker="${d.id}">
          ${locked ? '' : Object.entries(PLAN_TYPES).map(([k, p]) => `<button class="pill" data-we-add="${d.id}" data-k="${k}">${p.label}</button>`).join('')}</div>
        ${open?.id === d.id && !locked ? weItemEditHtml(days, open) : ''}
      </div>`;
    }).join('')}`;
}

function bindPlanGrid(root, days, onChange) {
  const today = todayStr(), day = id => days.find(d => d.id === id);
  const open = { cur: null };
  const draw = () => {
    root.innerHTML = planGridHtml(days, today, open.cur);
    bindWeItems(root, days, open, draw);
    const on = (sel, ev, fn) => root.querySelectorAll(sel).forEach(el => el.addEventListener(ev, () => fn(el)));
    on('[data-we-open]', 'click', b => root.querySelector(`[data-we-picker="${b.dataset.weOpen}"]`).classList.toggle('hidden'));
    on('[data-we-add]', 'click', b => { day(b.dataset.weAdd).s.push(b.dataset.k); draw(); });
    on('[data-we-del]', 'click', b => { day(b.dataset.weDel).s.splice(+b.dataset.i, 1); open.cur = null; draw(); });
    on('[data-we-out]', 'click', b => { const d = day(b.dataset.weOut); if (d.out) delete d.out; else d.out = true; draw(); });
    /* Only the box itself changes, so moving to the next one keeps the keyboard up */
    on('[data-pg-t]', 'change', inp => {
      const d = day(inp.closest('[data-pg]').dataset.pg), key = inp.dataset.pgT, type = gridDayType(d);
      setDayTarget(d, key, inp.value, type);
      inp.value = dayTargets({ days: { [d.id]: d } }, d.id, type)[key];
      inp.classList.toggle('pg-own', d.t?.[key] !== undefined);
    });
    onChange();
  };
  draw();
}

/* Week planner body; used in the popup and inline on the Sunday review.
   Starts from the default week. Returns { confirm() } so a caller can
   confirm what's on screen. */
function mountWeekPlanner(c, monday, { onConfirmed, showConfirm = true } = {}) {
  const existing = getPlan(monday), today = todayStr();
  const base = existing || planFromTemplate(monday);
  const copyRec = r => ({ ...r, s: [...r.s], ...(r.t ? { t: { ...r.t } } : {}) });
  const days = weekDays(monday).map(date => ({ ...copyRec(planDayRec(base, date)), id: date }));
  const lastWeek = getPlan(addWeeks(monday, -1));
  const isNow = monday === weekStartStr(today);

  c.innerHTML = `
    <p class="text-secondary" style="font-size:13px;margin-bottom:10px;">
      ${isNow ? 'This week. Days gone by are locked.' : existing?.confirmed ? 'Confirmed. You can still change it.' : 'Filled in from your default week. Tweak it, then confirm.'}
      Targets come from Settings (calories follow hard and light days). A number you change shows in blue. Clear it to go back. Tap a session for AM / PM and a note, and 🌙 for a planned night out.</p>
    <div class="wp-editor pg"></div>
    <div style="font-size:13px;margin-top:10px;" class="wp-count"></div>
    <div class="btn-group mt-12">
      <button class="btn btn-secondary btn-full wp-copy">Copy last week</button>
      <button class="btn btn-secondary btn-full wp-reset">Reset to default</button>
    </div>
    ${showConfirm ? `<button class="btn btn-primary btn-full mt-8 wp-confirm">${isNow ? 'Save this week' : 'Confirm plan'}</button>` : ''}`;

  const showCount = () => {
    const n = days.reduce((a, d) => a + d.s.filter(x => PLAN_TYPES[itemKey(x)]?.counts).length, 0);
    c.querySelector('.wp-count').innerHTML = `<b class="mono">${n}</b> session${n === 1 ? ' counts' : 's count'} towards the week (abs, wall ball and mobility not included).`;
  };
  const draw = () => bindPlanGrid(c.querySelector('.wp-editor'), days, showCount);
  draw();

  /* Sessions, targets and any hard / light choice; an injury or illness day isn't copied */
  const fill = recOf => {
    days.forEach((d, i) => {
      if (d.id < today) return;
      const { s = [], t, type } = recOf(i);
      d.s = [...s];
      if (t) d.t = { ...t }; else delete d.t;
      if (type) d.type = type; else delete d.type;
    });
    draw();
  };
  c.querySelector('.wp-copy').addEventListener('click', () => {
    if (!lastWeek) return showToast('No plan saved for the week before.', 'error');
    const from = weekDays(addWeeks(monday, -1));
    fill(i => planDayRec(lastWeek, from[i]));
    showToast('Copied last week. Check it, then save.');
  });
  c.querySelector('.wp-reset').addEventListener('click', () => fill(i => ({ s: planTemplate()[DOW_KEYS[i]] || [] })));

  const confirm = () => {
    const plan = { days: {}, confirmed: new Date().toISOString() };
    days.forEach(({ id, ...rec }) => { plan.days[id] = rec; });
    savePlan(monday, plan);
    return plan;
  };
  c.querySelector('.wp-confirm')?.addEventListener('click', () => { confirm(); onConfirmed?.(); });
  return { confirm };
}

function openWeekPlanner(monday, rerender) {
  const c = document.createElement('div');
  openModal({ title: `Plan: week of ${fmtDate(monday)}`, content: c });
  mountWeekPlanner(c, monday, { onConfirmed: () => { closeModal(); showToast('Plan saved.', 'success'); rerender(); } });
}

/* ----------------------------------------------------------
   Settings: default week
   ---------------------------------------------------------- */
function buildDefaultWeekCard() {
  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `
    <div class="card-title">Default week</div>
    <p class="text-secondary" style="font-size:12px;margin-bottom:8px;">Your optimal week. Each Sunday, next week's plan starts from this.</p>
    <div id="dw-editor"></div>`;
  const days = DOW_KEYS.map(k => ({ id: k, label: DOW_LABEL[k].slice(0, 3), s: [...(planTemplate()[k] || [])] }));
  bindWeekEditor(div.querySelector('#dw-editor'), days, ds => {
    ds.forEach(d => { CONFIG.plan.template[d.id] = [...d.s]; });
    saveConfig();
  });
  return div;
}
