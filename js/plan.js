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
     { days: { 'YYYY-MM-DD': { s: [type...], rest?: {kind, note}, type?: 'hard'|'light' } },
       confirmed: ISO time | 'auto' }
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
};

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
   Status of one day: each planned session done / missed / todo / excused
   ---------------------------------------------------------- */
function planDay(plan, date, dayEntries, today = todayStr()) {
  const d = planDayRec(plan, date);
  const training = dayEntries.filter(e => e.type === 'training');
  const used = new Set();
  const items = d.s.map((key, idx) => {
    const t = PLAN_TYPES[key] || { label: key, hard: false, counts: false, match: () => false };
    const e = training.find(x => !used.has(x.id) && t.match(x));
    if (e) used.add(e.id);
    const status = e ? 'done' : d.rest ? 'excused' : date < today ? 'missed' : 'todo';
    return { key, idx, label: t.label, hard: t.hard, counts: t.counts, status };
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
      ? pd.items.map(i => `<span class="plan-item st-${i.status}${i.counts ? '' : ' plan-extra'}">${PLAN_ICON[i.status]}${i.label}</span>`).join('')
      : '<span class="plan-item plan-rest">Rest</span>';
    const extra = pd.unplanned.length ? `<span class="plan-item plan-unplanned">+ ${pd.unplanned.length} unplanned</span>` : '';
    const rest = pd.rest ? `<div class="plan-restnote">Rest: ${REST_KINDS[pd.rest.kind] || 'Rest'}${pd.rest.note ? `, ${escapeHtml(pd.rest.note)}` : ''}</div>` : '';
    return `
      <button class="plan-row${date === today ? ' is-today' : ''}${date < today ? ' is-past' : ''}" data-plan-date="${date}">
        <span class="plan-day"><b>${DAY_SHORT[d.getDay()]}</b><span>${d.getDate()}</span></span>
        <span class="plan-items">${sessions}${extra}${rest}</span>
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
    ${empty ? '<button class="btn btn-secondary btn-full mt-12" id="plan-fill">Use default week from today</button>' : ''}
    ${noTemplate ? '<p class="text-secondary" style="font-size:12px;margin-top:8px;">Set your default week in Settings so each week starts filled in.</p>' : ''}
    ${nextBtn}`;
  return div;
}

function attachPlanCardHandlers(root, rerender) {
  root.querySelectorAll('[data-plan-date]').forEach(b =>
    b.addEventListener('click', () => openPlanDaySheet(b.dataset.planDate, rerender)));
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
  const moveDays = weekDays(monday).filter(x => x >= today && x !== date);

  const itemHtml = i => `
    <div class="pd-item">
      <div class="pd-item-head">${PLAN_ICON[i.status]}<b>${i.label}</b>
        <span class="pd-status">${{ done: 'Done', missed: 'Missed', todo: 'To do', excused: 'Excused' }[i.status]}${i.counts ? '' : ', not counted'}</span></div>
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

    <div class="section-label" style="margin-top:14px;">Calorie day</div>
    <div class="pill-group">
      <button class="pill${!pd.override ? ' selected' : ''}" data-type="">Auto (${pd.autoType})</button>
      <button class="pill${pd.override === 'hard' ? ' selected' : ''}" data-type="hard">Hard</button>
      <button class="pill${pd.override === 'light' ? ' selected' : ''}" data-type="light">Light</button>
    </div>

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
  c.querySelector('#pd-close').addEventListener('click', closeModal);
}

/* ----------------------------------------------------------
   Week editor (used for next week's plan and the default week)
   days: [{ id, label, s: [] }]; onChange(days) after every edit
   ---------------------------------------------------------- */
function weekEditorHtml(days) {
  return days.map(d => `
    <div class="we-row" data-we="${d.id}">
      <div class="we-head">
        <span class="we-day">${d.label}</span>
        <span class="we-items">${d.s.length ? d.s.map((k, i) =>
          `<span class="we-chip">${PLAN_TYPES[k]?.label || k}<button class="we-x" data-we-del="${d.id}" data-i="${i}" aria-label="Remove">×</button></span>`).join('')
          : '<span class="text-secondary" style="font-size:13px;">Rest</span>'}</span>
        <button class="btn btn-ghost btn-sm we-add" data-we-open="${d.id}">+ Add</button>
      </div>
      <div class="pill-group we-picker hidden" data-we-picker="${d.id}">
        ${Object.entries(PLAN_TYPES).map(([k, t]) => `<button class="pill" data-we-add="${d.id}" data-k="${k}">${t.label}</button>`).join('')}
      </div>
    </div>`).join('');
}

function bindWeekEditor(root, days, onChange) {
  const draw = () => {
    root.innerHTML = weekEditorHtml(days);
    root.querySelectorAll('[data-we-open]').forEach(b => b.addEventListener('click', () =>
      root.querySelector(`[data-we-picker="${b.dataset.weOpen}"]`).classList.toggle('hidden')));
    root.querySelectorAll('[data-we-add]').forEach(b => b.addEventListener('click', () => {
      days.find(d => d.id === b.dataset.weAdd).s.push(b.dataset.k);
      onChange(days); draw();
    }));
    root.querySelectorAll('[data-we-del]').forEach(b => b.addEventListener('click', () => {
      days.find(d => d.id === b.dataset.weDel).s.splice(+b.dataset.i, 1);
      onChange(days); draw();
    }));
  };
  draw();
}

/* Next week's plan (Sunday): starts from the default week */
/* Week planner body; used in the popup and inline on the Sunday review.
   Returns { confirm() } so a caller can confirm what's on screen. */
function mountWeekPlanner(c, monday, { onConfirmed, showConfirm = true } = {}) {
  const existing = getPlan(monday);
  const base = existing || planFromTemplate(monday);
  const days = weekDays(monday).map(date => {
    const d = strToDate(date);
    return { id: date, label: `${DAY_SHORT[d.getDay()]} ${d.getDate()}`, s: [...planDayRec(base, date).s] };
  });
  const countOf = () => days.reduce((n, d) => n + d.s.filter(k => PLAN_TYPES[k]?.counts).length, 0);

  c.innerHTML = `
    <p class="text-secondary" style="font-size:13px;margin-bottom:10px;">
      ${existing?.confirmed ? 'Confirmed. You can still change it until Monday.' : 'Filled in from your default week. Tweak it, then confirm.'}</p>
    <div class="wp-editor"></div>
    <div style="font-size:13px;margin-top:10px;" class="wp-count"></div>
    <div class="btn-group mt-12">
      <button class="btn btn-secondary btn-full wp-reset">Reset to default</button>
      ${showConfirm ? '<button class="btn btn-primary btn-full wp-confirm">Confirm plan</button>' : ''}
    </div>`;

  const showCount = () => { c.querySelector('.wp-count').innerHTML = `<b class="mono">${countOf()}</b> sessions count towards the week (abs and wall ball not included).`; };
  bindWeekEditor(c.querySelector('.wp-editor'), days, showCount);
  showCount();
  c.querySelector('.wp-reset').addEventListener('click', () => {
    const t = planFromTemplate(monday);
    days.forEach(d => { d.s = [...t.days[d.id].s]; });
    bindWeekEditor(c.querySelector('.wp-editor'), days, showCount);
    showCount();
  });
  const confirm = () => {
    const plan = { days: {}, confirmed: new Date().toISOString() };
    days.forEach(d => { plan.days[d.id] = { ...planDayRec(existing, d.id), s: d.s }; });
    savePlan(monday, plan);
    return plan;
  };
  c.querySelector('.wp-confirm')?.addEventListener('click', () => { confirm(); onConfirmed?.(); });
  return { confirm };
}

function openWeekPlanner(monday, rerender) {
  const c = document.createElement('div');
  openModal({ title: `Plan: week of ${fmtDate(monday)}`, content: c });
  mountWeekPlanner(c, monday, { onConfirmed: () => { closeModal(); showToast('Plan confirmed.', 'success'); rerender(); } });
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
