/* ============================================================
   YEAR  --  the whole year on one page
   Seasons: CONFIG.seasons (synced settings), tinted behind the days.
   Events:  entries { type: 'event', date (start), end?, kind, title, notes? }
   Everything else comes from YEAR_SOURCES, see addYearSource().
   ============================================================ */

/* In order of importance: the first one on a day is its highlight */
const YEAR_TYPES = {
  match:     { label: 'Match' },
  misogi:    { label: 'Misogi',       event: true },
  event:     { label: 'Big event',    event: true },
  adventure: { label: 'Adventure',    event: true },
  key:       { label: 'Key date',     event: true },
  trip:      { label: 'Trip/holiday', event: true },
  goal:      { label: 'Goal deadline' },
};
const YEAR_RANK = Object.keys(YEAR_TYPES);
const ADVENTURES_A_YEAR = 6;
const SEASON_COLORS = ['#E4E7EC', '#DCE6FA', '#DDF0E3', '#FBEFD0', '#EAE1F5', '#FADFE0', '#D8F0EF', '#F0E6DA'];

/* ----------------------------------------------------------
   Sources: each returns the items to show between two dates.
     fn({ from, to, entries }) -> [{ type, date, end?, title,
         short?   text on the day (a match: its score, "0-04"),
         detail?  HTML for the day card, or a function returning it }]
   The Matches page only needs:
     addYearSource(({ from, to, entries }) => matches.map(m =>
       ({ type: 'match', date, title: 'v Ballyboden', short: '0-04', detail: matchCardHtml(m) })));
   ---------------------------------------------------------- */
const YEAR_SOURCES = [];
function addYearSource(fn) { YEAR_SOURCES.push(fn); }

addYearSource(({ from, to, entries }) => entries
  .filter(e => e.type === 'event' && e.date <= to && (e.end || e.date) >= from)
  .map(e => ({ type: YEAR_TYPES[e.kind]?.event ? e.kind : 'event', date: e.date, end: e.end || e.date, title: e.title, notes: e.notes, eventId: e.id })));

addYearSource(({ from, to, entries }) => loadGoals()
  .filter(g => g.kind === 'deadline' && g.end >= from && g.end <= to)
  .map(g => ({ g, ev: evaluateGoal(g, entries) }))
  /* given up before its date: no flag */
  .filter(({ g, ev }) => !(g.archived && g.archivedOn && g.archivedOn < g.end && ev.status !== 'done'))
  .map(({ g, ev }) => ({ type: 'goal', date: g.end, title: g.name,
    detail: `<div class="yi-sub">${goalChip(ev.status)} ${escapeHtml(ev.current?.line || '')}</div>` })));

/* ----------------------------------------------------------
   State + navigation
   ---------------------------------------------------------- */
let _year = null, _yearDay = null, _yearScrollTo = null, _yearItems = [], _yearRun = 0;

/* Open on today's month, or on a given day with its card showing */
function openYear(date = null) {
  const at = date || todayStr();
  _year = Number(at.slice(0, 4));
  _yearDay = date;
  _yearScrollTo = Number(at.slice(5, 7));
  showScreen('year');
}

const seasonOn = date => (CONFIG.seasons || []).find(s => s.start <= date && s.end >= date) || null;
const seasonColor = s => /^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color
  : SEASON_COLORS[Math.max(0, (CONFIG.seasons || []).indexOf(s)) % SEASON_COLORS.length];
const weekCol = date => (strToDate(date).getDay() + 6) % 7;   /* Monday = 0 */
const isBar = i => i.type === 'trip' || (i.end && i.end > i.date);
const covers = (i, date) => i.date <= date && (i.end || i.date) >= date;

async function renderYear() {
  const body = document.getElementById('year-body');
  const run = ++_yearRun;
  try {
    if (!_year) { _year = Number(todayStr().slice(0, 4)); _yearScrollTo = Number(todayStr().slice(5, 7)); }
    const entries = await getAllEntries();
    if (run !== _yearRun) return;   /* a newer render has started */
    const from = `${_year}-01-01`, to = `${_year}-12-31`;
    _yearItems = YEAR_SOURCES.flatMap(fn => {
      try { return fn({ from, to, entries }) || []; } catch (e) { console.warn('Year source skipped:', e); return []; }
    }).sort((a, b) => YEAR_RANK.indexOf(a.type) - YEAR_RANK.indexOf(b.type) || (a.date < b.date ? -1 : 1));
    assignLanes(_yearItems.filter(isBar));

    const adventures = _yearItems.filter(i => i.type === 'adventure' && i.date >= from).length;
    const legend = YEAR_RANK.filter(k => k !== 'match' || _yearItems.some(i => i.type === 'match'));
    const scroll = body.querySelector('.year-scroll')?.scrollTop || 0;
    body.innerHTML = `
      <div class="year-bar">
        <div class="year-switch"><button class="icon-btn" data-year-step="-1" aria-label="Previous year">‹</button>
          <b class="mono" id="year-now">${_year}</b><button class="icon-btn" data-year-step="1" aria-label="Next year">›</button></div>
        <span class="year-adv"><i class="mk mk-adventure"></i>Adventures <b class="mono">${adventures}/${ADVENTURES_A_YEAR}</b></span>
        <button class="btn btn-primary btn-sm" id="year-add">+ Add event</button>
      </div>
      <div class="year-legend">${legend.map(k => `<span><i class="mk mk-${k}"></i>${YEAR_TYPES[k].label}</span>`).join('')}</div>
      <div id="year-detail"></div>
      <div class="year-scroll">${[0, 1, 2, 3].map(q => `
        <section class="year-q">${[1, 2, 3].map(n => monthHtml(q * 3 + n)).join('')}${habitStripHtml(q, entries)}</section>`).join('')}
      </div>`;

    body.querySelector('#year-add').addEventListener('click', () => openEventEditor(null, _yearDay));
    body.querySelectorAll('[data-year-step]').forEach(b => b.addEventListener('click', () => {
      _year += Number(b.dataset.yearStep); _yearDay = null; _yearScrollTo = 1; renderYear();
    }));
    body.querySelector('.year-scroll').addEventListener('click', e => {
      const day = e.target.closest('[data-day]')?.dataset.day;
      if (day) selectYearDay(day);
    });
    selectYearDay(_yearDay);
    const box = body.querySelector('.year-scroll');
    const month = _yearScrollTo && box.querySelector(`[data-month="${_yearScrollTo}"]`);
    box.scrollTop = month ? month.offsetTop - box.offsetTop : scroll;
    _yearScrollTo = null;
  } catch (err) {
    body.innerHTML = `<div class="card"><p class="text-secondary">Error: ${escapeHtml(err.message)}</p></div>`;
  }
}

/* Overlapping bars go on separate lines (two at most are drawn) */
function assignLanes(bars) {
  const ends = [];
  bars.sort((a, b) => a.date < b.date ? -1 : 1).forEach(b => {
    let lane = ends.findIndex(end => end < b.date);
    if (lane < 0) lane = ends.length;
    ends[lane] = b.end || b.date;
    b.lane = lane;
  });
}

/* ----------------------------------------------------------
   One month
   ---------------------------------------------------------- */
function monthHtml(m) {
  const first = `${_year}-${String(m).padStart(2, '0')}-01`, last = endOfMonth(first), today = todayStr();
  const names = seasonNameSpots();
  let days = '';
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const season = seasonOn(d), items = _yearItems.filter(i => covers(i, d));
    const points = items.filter(i => !isBar(i)), bars = items.filter(isBar);
    const top = points[0], same = points.filter(i => i.type === 'goal').length;
    const label = !top ? '' : top.type === 'goal' && same > 1 ? `${same} goals` : top.short || top.title;
    const kinds = [...new Set(items.map(i => i.type))];
    /* cells left in this row of this month, for text that runs across days */
    const room = rowRoom(d);
    const barHtml = bars.filter(b => b.lane < 2).map(b => {
      const newRow = d === b.date || d === first || weekCol(d) === 0;
      const span = Math.min(room, daysDiff(d, b.end || b.date) + 1);
      return `<span class="yb mk-${b.type}${d === b.date ? ' yb-start' : ''}${d === (b.end || b.date) ? ' yb-end' : ''}" style="--lane:${b.lane};">${
        newRow ? `<em style="width:${span * 100}%;">${escapeHtml(b.title)}</em>` : ''}</span>`;
    }).join('');
    const name = names.get(d);
    days += `<button class="yd${d === today ? ' yd-today' : ''}" data-day="${d}" style="${season ? `background:${seasonColor(season)};` : ''}${d === first ? `grid-column-start:${weekCol(d) + 1};` : ''}"
      aria-label="${escapeHtml([fmtDate(d), ...items.map(i => i.title)].join(', '))}">
      ${name ? `<span class="yseason" style="width:${name.span * 100}%;">${escapeHtml(name.name)}</span>` : ''}
      <span class="yn mono">${Number(d.slice(8))}</span>
      <span class="ym">${kinds.map(k => `<i class="mk mk-${k}${bars.some(b => b.type === k) && !points.some(p => p.type === k) ? ' mk-bar' : ''}"></i>`).join('')}</span>
      ${label ? `<span class="yl${top.type === 'match' ? ' yl-match mono' : ''}" style="width:calc(${labelSpan(d) * 100}% - 8px);">${escapeHtml(label)}</span>` : ''}${barHtml}</button>`;
  }
  return `<div class="year-m" data-month="${m}"><h2>${MONTH_FULL[m - 1]}</h2>
    <div class="year-dow">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<span>${x}</span>`).join('')}</div>
    <div class="year-days">${days}</div></div>`;
}

/* Cells left in d's row of its month */
const rowRoom = d => Math.min(7 - weekCol(d), daysDiff(d, endOfMonth(d)) + 1);

/* A day's label may run over the next days while they are empty (3 cells at most) */
function labelSpan(d) {
  let n = 1;
  while (n < Math.min(3, rowRoom(d)) && !_yearItems.some(i => covers(i, addDays(d, n)))) n++;
  return n;
}

/* Where each season's name is written: its first week, after anything
   already written there, or the next week if there's no room */
function seasonNameSpots() {
  const spots = new Map();
  (CONFIG.seasons || []).forEach(s => {
    const start = maxDate(s.start, `${_year}-01-01`), end = minDate(s.end, `${_year}-12-31`);
    if (start > end) return;
    const room = d => d > end ? 0 : Math.min(rowRoom(d), daysDiff(d, end) + 1);
    /* first free day in the row that starts at d */
    const free = d => {
      const stop = addDays(d, room(d));
      while (d < stop && _yearItems.some(i => covers(i, d))) d = addDays(d, labelSpan(d));
      return d < stop ? d : null;
    };
    const spot = [start, addDays(start, 7 - weekCol(start))].map(free).filter(Boolean)
      .map(at => ({ at, span: room(at) })).sort((a, b) => (b.span >= 3) - (a.span >= 3))[0];
    if (spot) spots.set(spot.at, { name: s.name, span: spot.span });
  });
  return spots;
}

/* ----------------------------------------------------------
   Quarterly habit: a cell a day under each quarter
   ---------------------------------------------------------- */
function habitStripHtml(q, entries) {
  const from = `${_year}-${String(q * 3 + 1).padStart(2, '0')}-01`;
  const to = endOfMonth(`${_year}-${String(q * 3 + 3).padStart(2, '0')}-01`), today = todayStr();
  const overlap = (g, a, b) => Math.max(0, daysDiff(maxDate(g.start, a), minDate(g.end, b)) + 1);
  const habits = loadGoals().filter(g => g.kind === 'habit' && overlap(g, from, to));
  const done = new Set(habits.flatMap(g => g.days || []));
  /* 90 days rarely line up with the quarter: the text is about the habit that
     spends most of its days here, not one spilling over from next door */
  const main = habits.filter(g => overlap(g, from, to) * 2 >= HABIT_DAYS).sort((a, b) => a.start < b.start ? 1 : -1)[0];
  const ev = main && evaluateGoal(main, entries);
  let cells = '';
  for (let d = from; d <= to; d = addDays(d, 1)) cells += `<i class="${done.has(d) ? 'on' : d > today ? 'later' : ''}"></i>`;
  return `<div class="year-habit"><div class="yh-top"><span>${main ? escapeHtml(main.name) : `Q${q + 1} habit: none set`}</span>
    ${ev ? `<b class="mono">${ev.finished ? `best ${ev.best}` : `🔥 ${ev.streak}`}</b><b class="mono">${ev.current.value} / ${HABIT_DAYS} days</b>` : ''}</div>
    <div class="yh-cells" role="img" aria-label="Habit days ticked">${cells}</div></div>`;
}

/* ----------------------------------------------------------
   Day card
   ---------------------------------------------------------- */
function selectYearDay(date) {
  _yearDay = date;
  const box = document.getElementById('year-detail');
  if (!box) return;
  document.querySelectorAll('.yd-sel').forEach(b => b.classList.remove('yd-sel'));
  if (!date) { box.innerHTML = ''; return; }
  document.querySelector(`[data-day="${date}"]`)?.classList.add('yd-sel');

  const d = strToDate(date), today = todayStr(), away = daysDiff(today, date), season = seasonOn(date);
  const when = away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : away === -1 ? 'Yesterday' : away > 0 ? `In ${away} days` : `${-away} days ago`;
  const items = _yearItems.filter(i => covers(i, date));
  const habits = loadGoals().filter(g => g.kind === 'habit' && (g.days || []).includes(date));
  box.innerHTML = `<div class="card year-card">
    <button class="icon-btn year-close" aria-label="Close">✕</button>
    <div class="yc-date">${DAY_FULL[d.getDay()]} ${d.getDate()} ${MONTH_FULL[d.getMonth()]}</div>
    <div class="yc-sub">${when}${season ? ` · <span class="yc-season" style="background:${seasonColor(season)};">${escapeHtml(season.name)}</span>` : ''}</div>
    ${items.map(i => {
      const len = daysDiff(i.date, i.end || i.date) + 1;
      const detail = typeof i.detail === 'function' ? i.detail() : i.detail || '';
      return `<div class="yi"><i class="mk mk-${i.type}"></i><div class="yi-main">
        <div class="yi-type">${YEAR_TYPES[i.type].label}</div>
        <div class="yi-title">${escapeHtml(i.title)}${i.short && i.short !== i.title ? ` <span class="mono">${escapeHtml(i.short)}</span>` : ''}</div>
        ${len > 1 ? `<div class="yi-sub">${fmtDate(i.date)} to ${fmtDate(i.end)} · day ${daysDiff(i.date, date) + 1} of ${len}</div>` : ''}
        ${i.notes ? `<div class="yi-notes">${escapeHtml(i.notes)}</div>` : ''}${detail}
        ${i.eventId ? `<div class="yi-btns"><button class="btn btn-secondary btn-sm" data-ev-edit="${escapeHtml(i.eventId)}">Edit</button>
          <button class="btn btn-ghost btn-sm" data-ev-del="${escapeHtml(i.eventId)}" style="color:var(--red);">Delete</button></div>` : ''}
      </div></div>`;
    }).join('')}
    ${habits.map(h => `<div class="yi-sub yc-habit">✓ ${escapeHtml(h.name)}</div>`).join('')}
    ${items.length || habits.length ? '' : '<div class="yi-sub yc-habit">Nothing on this day.</div>'}
  </div>`;
  box.querySelector('.year-close').addEventListener('click', () => selectYearDay(null));
  box.querySelectorAll('[data-ev-edit]').forEach(b => b.addEventListener('click', async () => openEventEditor(await getEntry(b.dataset.evEdit))));
  box.querySelectorAll('[data-ev-del]').forEach(b => b.addEventListener('click', async () => {
    const e = await getEntry(b.dataset.evDel);
    if (e) confirmDeleteEvent(e);
  }));
}

function confirmDeleteEvent(e) {
  confirmAction(`Delete "${escapeHtml(e.title)}"? This cannot be undone.`, async () => {
    await deleteEntry(e.id);
    showToast('Event deleted.'); renderYear();
  });
}

/* ----------------------------------------------------------
   Add / edit an event
   ---------------------------------------------------------- */
function openEventEditor(e, date) {
  const inYear = todayStr().startsWith(String(_year)) ? todayStr() : `${_year}-01-01`;
  let kind = e?.kind || 'event';
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="goal-form">
      <label class="goal-field"><span>Title</span><input type="text" id="ev-title" class="input-field" maxlength="60" value="${escapeHtml(e?.title || '')}" placeholder="e.g. Sixes Cup"></label>
      <div class="goal-field"><span>Type</span><div class="pill-group" style="flex-wrap:wrap;">${['trip', 'event', 'misogi', 'adventure', 'key'].map(k =>
        `<button type="button" class="pill${k === kind ? ' selected' : ''}" data-ev-kind="${k}"><i class="mk mk-${k}"></i>${YEAR_TYPES[k].label}</button>`).join('')}</div></div>
      <label class="goal-field"><span>Date</span><input type="date" id="ev-start" class="input-field" value="${e?.date || date || inYear}"></label>
      <label class="goal-field"><span>Last day (optional)</span><input type="date" id="ev-end" class="input-field" value="${e?.end || ''}"></label>
      <label class="goal-field"><span>Notes (optional)</span><textarea id="ev-notes" class="input-field" rows="3" maxlength="2000">${escapeHtml(e?.notes || '')}</textarea></label>
      <button class="btn btn-primary btn-full" id="ev-save">Save</button>
    </div>`;
  openModal({ title: e ? 'Edit event' : 'Add event', content: c });
  const val = id => c.querySelector(`#ev-${id}`).value.trim();
  c.querySelectorAll('[data-ev-kind]').forEach(b => b.addEventListener('click', () => {
    kind = b.dataset.evKind;
    c.querySelectorAll('[data-ev-kind]').forEach(x => x.classList.toggle('selected', x === b));
  }));
  c.querySelector('#ev-save').addEventListener('click', async () => {
    const title = val('title'), start = val('start'), end = val('end'), notes = val('notes');
    if (!title) return showToast('Give it a title.', 'error');
    if (!start) return showToast('Pick a date.', 'error');
    if (end && end < start) return showToast('The last day is before the first.', 'error');
    if (kind === 'misogi') {
      const other = (await getEntriesByType('event')).find(x => x.kind === 'misogi' && x.id !== e?.id && x.date.slice(0, 4) === start.slice(0, 4));
      if (other) return showToast(`One misogi a year: ${start.slice(0, 4)} has "${other.title}".`, 'error');
    }
    const next = { id: e?.id || newId(), date: start, type: 'event', kind, title };
    if (end > start) next.end = end;
    if (notes) next.notes = notes;
    await putEntry(next);
    closeModal(); showToast('Event saved.');
    openYear(start);
  });
}

/* ----------------------------------------------------------
   One-time: the 2027 seasons and first events. The flag lives in the
   (synced) settings, so anything deleted later stays deleted.
   ---------------------------------------------------------- */
async function ensureYearSeed() {
  CONFIG.migrations = CONFIG.migrations || {};
  if (CONFIG.migrations.yearPage) return;
  const events = [
    { id: 'event-placement-start', date: '2027-01-04', kind: 'key',  title: 'Placement starts' },
    { id: 'event-london-2027',     date: '2027-02-12', end: '2027-02-14', kind: 'trip', title: 'London' },
    { id: 'event-placement-end',   date: '2027-07-27', kind: 'key',  title: 'Placement ends' },
  ];
  for (const e of events) if (!await getEntry(e.id)) await putEntry({ ...e, type: 'event' });

  const seasons = deepClone(CONFIG.seasons || []);
  const build = seasons.find(s => s.id === 's1');
  if (build?.name === 'Season 1: The Build') build.name = 'The Build';
  if (build && !build.color) build.color = SEASON_COLORS[1];
  [
    /* noGoals: a break, so Goals and Money go straight to the next season */
    { id: 's-xmas-2026',   name: 'Christmas hold',        start: '2027-01-01', end: '2027-01-03', color: SEASON_COLORS[0], noGoals: true },
    { id: 's1',            name: 'The Build',             start: '2027-01-04', end: '2027-03-14', color: SEASON_COLORS[1] },
    { id: 's-league-2027', name: 'League & Championship', start: '2027-03-15', end: '2027-07-31', color: SEASON_COLORS[2] },
    { id: 's-august-2027', name: 'August Cash Month',     start: '2027-08-01', end: '2027-08-31', color: SEASON_COLORS[3] },
    { id: 's-final-2027',  name: 'Final Year',            start: '2027-09-01', end: '2027-12-31', color: SEASON_COLORS[4] },
  ].forEach(n => { if (!seasons.some(s => s.id === n.id || (n.start <= s.end && n.end >= s.start))) seasons.push(n); });
  CONFIG.seasons = seasons.sort((a, b) => a.start < b.start ? -1 : 1);
  CONFIG.migrations.yearPage = true;
  saveConfig();
}

SCREEN_RENDERERS.year = renderYear;
