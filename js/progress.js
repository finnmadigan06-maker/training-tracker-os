/* ============================================================
   PROGRESS SCREEN
   Five views: Goals | Metrics | Matches | Weight | Monsters
   (Metrics lives in metrics.js, Matches in matches.js, Monsters in monsters.js)
   ============================================================ */

let _progView    = 'goals';
let _weightRange = '8';      /* '4' | '8' | '12' | 'all' (weeks) */
let _goalFilter  = 'all';    /* 'all' | weekly | monthly | yearly | deadline */
let _goalMonth   = 'this';   /* 'this' | 'next' */
let _pastBy      = 'month';  /* past goals grouped by 'month' | 'season' */
let _pastOpen    = false;

SCREEN_RENDERERS['progress'] = renderProgress;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ----------------------------------------------------------
   Main render
   ---------------------------------------------------------- */
async function renderProgress() {
  const body = document.getElementById('progress-body');
  const scrollTop = body.scrollTop;

  try {
    const entries = await getAllEntries();
    const today   = todayStr();
    const evals   = loadGoals().map(g => evaluateGoal(g, entries, today));

    const frag = document.createDocumentFragment();
    frag.appendChild(buildProgTabs());
    if (_progView === 'monsters') frag.appendChild(buildMonsterSection(entries));
    else ({ weight: () => buildWeightView(entries, evals), metrics: () => buildMetricsView(entries, evals),
      matches: () => buildMatchesView(entries), goals: () => buildGoalsView(evals) })[_progView]().forEach(el => frag.appendChild(el));

    body.innerHTML = '';
    body.appendChild(frag);
    body.scrollTop = scrollTop;
    attachProgressHandlers(entries, evals);
  } catch (err) {
    body.innerHTML = `<div class="card"><p class="text-secondary">Error: ${err.message}</p></div>`;
  }
}

function buildProgTabs() {
  const div = document.createElement('div');
  div.innerHTML = `
    <div class="prog-tabs">
      ${[['goals', 'Goals'], ['metrics', 'Metrics'], ['matches', 'Matches'], ['weight', 'Weight'], ['monsters', 'Monsters']].map(([v, l]) => `
        <button class="pill${_progView === v ? ' selected' : ''}" data-prog-view="${v}"
          style="flex:1 0 auto;justify-content:center;padding-left:6px;padding-right:6px;">${l}</button>`).join('')}
    </div>`;
  return div.firstElementChild;
}

/* ============================================================
   WEIGHT
   ============================================================ */
function buildWeightView(entries, evals) {
  const weighIns = entries.filter(e => e.type === 'bodyweight' && typeof e.kg === 'number')
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!weighIns.length) {
    return [emptyCard('No weigh-ins yet. Log your morning weight on Today to see it here.')];
  }

  const today = todayStr();
  const from  = _weightRange === 'all'
    ? weighIns[0].date
    : addWeeks(weekStartStr(today), -(parseInt(_weightRange) - 1));
  const points  = weighIns.filter(e => e.date >= from);
  const weeks   = weeklyWeightAverages(points);
  const targets = evals.filter(ev => ev.goal.metric?.key === 'weight' && !isGoalArchived(ev))
    .map(ev => ({ name: ev.goal.name, kg: ev.goal.target }));

  const ranges = [['4', '4w'], ['8', '8w'], ['12', '12w'], ['all', 'All']].map(([v, l]) =>
    `<button class="pill${_weightRange === v ? ' selected' : ''}" data-weight-range="${v}">${l}</button>`).join('');

  const chart = document.createElement('div');
  chart.className = 'card';
  chart.innerHTML = `
    <div class="flex-between" style="margin-bottom:10px;">
      <div class="card-title" style="margin:0;">Weight</div>
      <div class="pill-group">${ranges}</div>
    </div>
    ${points.length ? weightChartSvg(points, weeks, targets, from, today)
      : '<p class="text-secondary" style="font-size:13px;">No weigh-ins in this range.</p>'}
    <div class="wchart-legend">
      <span><i class="lg-dot"></i>Weigh-in (tap to edit)</span>
      <span><i class="lg-line"></i>Weekly average</span>
      ${targets.length ? '<span><i class="lg-dash"></i>Goal</span>' : ''}
    </div>`;

  return [chart, buildWeightTiles(weeks)];
}

/* Dots for every weigh-in, a weekly average line, dashed goal targets */
function weightChartSvg(points, weeks, targets, from, today) {
  const W = 340, H = 190, L = 36, R = 10, T = 10, B = 24;
  const t0 = strToDate(minDate(from, points[0].date)).getTime();
  const t1 = Math.max(strToDate(today).getTime(), t0 + 86400000);
  const kgs = [...points.map(p => p.kg), ...weeks.map(w => w.avg), ...targets.map(t => t.kg)];
  let lo = Math.floor(Math.min(...kgs) - 0.5), hi = Math.ceil(Math.max(...kgs) + 0.5);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const x = d => L + (strToDate(d).getTime() - t0) / (t1 - t0) * (W - L - R);
  const y = kg => T + (hi - kg) / (hi - lo) * (H - T - B);

  const step = Math.max(1, Math.round((hi - lo) / 4));
  const grid = [];
  for (let v = lo; v <= hi; v += step) {
    grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="wc-grid"/>
      <text x="${L - 6}" y="${y(v) + 3}" class="wc-ylab">${v}</text>`);
  }
  const fromStr = dateToStr(new Date(t0));
  const midStr  = dateToStr(new Date((t0 + t1) / 2));
  const xlabs = [[fromStr, 'start'], [midStr, 'middle'], [today, 'end']].map(([d, a]) =>
    `<text x="${x(d)}" y="${H - 6}" text-anchor="${a}" class="wc-xlab">${fmtDay(d)}</text>`).join('');

  /* Weekly average plotted mid-week (Thursday), kept inside the chart */
  const avgPts = weeks.map(w => {
    const d = maxDate(minDate(addDays(w.monday, 3), today), dateToStr(new Date(t0)));
    return `${x(d).toFixed(1)},${y(w.avg).toFixed(1)}`;
  }).join(' ');

  const goalLines = targets.map(t => `
    <line x1="${L}" x2="${W - R}" y1="${y(t.kg)}" y2="${y(t.kg)}" class="wc-goal"/>
    <text x="${W - R}" y="${y(t.kg) - 4}" text-anchor="end" class="wc-goal-lab">Goal ${t.kg} kg</text>`).join('');

  const dots = points.map(p => `
    <circle cx="${x(p.date).toFixed(1)}" cy="${y(p.kg).toFixed(1)}" r="3.5" class="wc-dot"/>
    <circle cx="${x(p.date).toFixed(1)}" cy="${y(p.kg).toFixed(1)}" r="12" class="wc-hit" data-weigh-id="${p.id}">
      <title>${fmtDay(p.date)}: ${p.kg} kg</title></circle>`).join('');

  return `<svg viewBox="0 0 ${W} ${H}" class="wchart" role="img" aria-label="Weight chart">
    ${grid.join('')}${xlabs}${goalLines}
    ${weeks.length > 1 ? `<polyline points="${avgPts}" class="wc-avg"/>` : ''}
    ${dots}
  </svg>`;
}

function buildWeightTiles(weeks) {
  const div = document.createElement('div');
  div.className = 'mtile-grid';
  if (!weeks.length) return div;

  const first = weeks[0], last = weeks[weeks.length - 1];
  const change  = round2(last.avg - first.avg);
  const spanWks = daysDiff(first.monday, last.monday) / 7;
  const perWeek = spanWks > 0 ? round2(change / spanWks) : null;
  const lowest  = weeks.reduce((m, w) => w.avg < m.avg ? w : m);
  /* Down = green, up = red */
  const cls  = v => v === null || v === 0 ? 'none' : v < 0 ? 'good' : 'bad';
  const sign = v => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;

  const tiles = [
    { label: 'Start weight', v: first.avg.toFixed(1), unit: 'kg', sub: `Week of ${fmtDay(first.monday)}` },
    { label: 'Current', v: last.avg.toFixed(1), unit: 'kg', sub: `Weekly avg, ${fmtDay(last.monday)}` },
    { label: 'Total change', v: sign(change), unit: 'kg', status: cls(change) },
    { label: 'Avg change per week', v: perWeek === null ? '--' : sign(perWeek), unit: perWeek === null ? '' : 'kg',
      status: cls(perWeek), sub: perWeek === null ? 'Needs 2 weeks' : '' },
    { label: 'Lowest weekly avg', v: lowest.avg.toFixed(1), unit: 'kg', sub: `Week of ${fmtDay(lowest.monday)}` },
  ];
  div.innerHTML = tiles.map(t => `
    <div class="mtile mtile-${t.status || 'none'}" style="--cat:${DASH_CAT.body};">
      <div class="mtile-label">${t.label}</div>
      <div class="mtile-value mono">${t.v}${t.unit ? `<span class="mtile-unit">${t.unit}</span>` : ''}</div>
      ${t.sub ? `<div class="mtile-sub">${t.sub}</div>` : ''}
    </div>`).join('');
  return div;
}

function openWeighInModal(entry) {
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="form-row">
      <span class="form-label">${fmtDate(entry.date)}</span>
      <div style="display:flex;align-items:center;gap:8px;">
        <input type="number" step="0.1" min="30" max="250" class="input-field input-field-sm"
          id="wi-kg" value="${entry.kg}" style="width:84px;">
        <span class="text-secondary">kg</span>
      </div>
    </div>
    <button class="btn btn-primary btn-full mt-12" id="wi-save">Save</button>
    <button class="btn btn-ghost btn-full" id="wi-delete" style="color:var(--red);margin-top:6px;">Delete weigh-in</button>`;
  openModal({ title: 'Weigh-in', content: c });
  c.querySelector('#wi-save').addEventListener('click', async () => {
    const kg = parseFloat(c.querySelector('#wi-kg').value);
    if (!kg || kg < 20 || kg > 300) return showToast('Enter a valid weight.', 'error');
    await putEntry({ ...entry, kg });
    closeModal(); showToast('Weigh-in updated.'); renderProgress();
  });
  c.querySelector('#wi-delete').addEventListener('click', () =>
    confirmAction(`Delete the ${entry.kg} kg weigh-in on ${fmtDate(entry.date)}?`, async () => {
      await deleteEntry(entry.id);
      showToast('Weigh-in deleted.'); renderProgress();
    }));
}

/* ============================================================
   GOALS
   ============================================================ */
function buildGoalsView(evals) {
  const today = todayStr();
  const live  = evals.filter(ev => !isGoalArchived(ev));
  const past  = evals.filter(ev => isGoalArchived(ev));
  const out   = [];
  const html  = h => { const d = document.createElement('div'); d.innerHTML = h; out.push(d); return d; };
  const none  = t => { const d = emptyCard(t); out.push(d); };

  if (CONFIG.theme) html(`<div class="year-theme">${escapeHtml(CONFIG.theme)}</div>`);

  /* 1. Season goals */
  const season = currentSeason(today);
  if (season) {
    const len = daysDiff(season.start, season.end) + 1;
    const when = today < season.start ? `starts in ${daysDiff(today, season.start)} day${daysDiff(today, season.start) === 1 ? '' : 's'}`
      : `day ${daysDiff(season.start, today) + 1} of ${len}`;
    html(`<div class="goals-head"><div><div class="goals-title">${escapeHtml(season.name)}</div>
        <div class="goal-sub">${fmtDay(season.start)} to ${fmtDay(season.end)} · ${when}</div></div>
      <button class="btn btn-ghost btn-sm" id="season-edit">Edit dates</button></div>`);
    const mine = live.filter(ev => ev.goal.scope === 'season');
    if (!mine.length) none(today < season.start ? `No season goals yet. Add them before ${fmtDay(season.start)}.` : 'No season goals yet.');
    mine.forEach(ev => out.push(goalCard(ev)));
    html('<button class="btn btn-primary btn-full" data-new-goal="season">+ Season goal</button>');
  } else {
    html('<div class="goals-head"><div class="goals-title">Season goals</div></div>');
    none('No season set up. Add the next one to plan its goals.');
    html('<button class="btn btn-primary btn-full" id="season-new">+ New season</button>');
  }

  /* 2. The month's goals */
  const mk = goalMonthKey(), month = live.filter(ev => ev.goal.scope === 'month' && ev.goal.month === mk);
  const monthName = k => MONTH_FULL[Number(k.slice(5)) - 1];
  html(`<div class="goals-head"><div><div class="goals-title">${monthName(mk)} goals</div>
      <div class="goal-sub">${month.length} of ${MONTH_GOALS_MAX}</div></div>
    <div class="pill-group">${['this', 'next'].map(k => `<button class="pill${_goalMonth === k ? ' selected' : ''}" data-goal-month="${k}">${monthName(goalMonthKey(k)).slice(0, 3)}</button>`).join('')}</div></div>`);
  if (!month.length) none(`No goals for ${monthName(mk)} yet. Pick up to ${MONTH_GOALS_MAX}.`);
  month.forEach(ev => out.push(goalCard(ev)));
  if (month.length < MONTH_GOALS_MAX) html('<button class="btn btn-secondary btn-full" data-new-goal="month">+ Month goal</button>');

  /* 3. The 90-day habit */
  html('<div class="goals-head"><div><div class="goals-title">90-day habit</div><div class="goal-sub">One at a time</div></div></div>');
  const habits = live.filter(ev => ev.goal.scope === 'habit');
  habits.forEach(ev => out.push(habitCard(ev)));
  if (!habits.length) html('<button class="btn btn-secondary btn-full" id="habit-new">+ Choose a habit</button>');

  /* 4. Every other goal */
  const other = live.filter(ev => !ev.goal.scope && (_goalFilter === 'all' || ev.goal.kind === _goalFilter));
  html(`<div class="goals-head"><div class="goals-title">Other goals</div></div>
    <div class="pill-group" style="margin-bottom:8px;">
      ${[['all', 'All'], ...Object.entries(GOAL_KINDS).map(([k, v]) => [k, v.label])].map(([v, l]) =>
        `<button class="pill${_goalFilter === v ? ' selected' : ''}" data-goal-filter="${v}">${l}</button>`).join('')}
    </div>
    <button class="btn btn-secondary btn-full" id="goal-new">+ New goal</button>`);
  if (!other.length) none(_goalFilter === 'all' ? 'No other active goals.' : 'No active goals of this kind.');
  other.forEach(ev => out.push(goalCard(ev)));

  out.push(buildPastGoals(past));
  return out;
}

const MONTH_GOALS_MAX = 4;

/* 'YYYY-MM' of this or next month */
function goalMonthKey(which = _goalMonth) {
  const d = strToDate(todayStr());
  return dateToStr(new Date(d.getFullYear(), d.getMonth() + (which === 'next' ? 1 : 0), 1)).slice(0, 7);
}

/* Past goals: kept for good, grouped by the month or season they ended in */
function buildPastGoals(past) {
  const today = todayStr();
  const endOf = g => [g.end, g.archivedOn, today].filter(Boolean).reduce(minDate);
  const seasonOf = g => (g.scope === 'season' && seasonById(g.seasonId))
    || (CONFIG.seasons || []).find(s => s.start <= endOf(g) && s.end >= endOf(g)) || null;
  const groups = new Map();
  past.slice().sort((a, b) => endOf(a.goal) < endOf(b.goal) ? 1 : -1).forEach(ev => {
    const d = strToDate(endOf(ev.goal)), se = seasonOf(ev.goal);
    const label = _pastBy === 'month' ? `${MONTH_FULL[d.getMonth()]} ${d.getFullYear()}` : se ? se.name : 'Outside a season';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(ev);
  });
  const div = document.createElement('div');
  div.className = 'card how-scores';
  div.style.marginTop = '20px';
  div.innerHTML = `
    <details id="past-goals"${_pastOpen ? ' open' : ''}>
      <summary>Past goals (${past.length})</summary>
      <div class="how-body">
        <div class="pill-group" style="margin-bottom:10px;">${[['month', 'By month'], ['season', 'By season']].map(([v, l]) =>
          `<button class="pill${_pastBy === v ? ' selected' : ''}" data-past-by="${v}">${l}</button>`).join('')}</div>
        ${past.length ? [...groups].map(([label, list]) => `
          <div class="past-group"><div class="section-label">${escapeHtml(label)}</div>${list.map(archivedRow).join('')}</div>`).join('')
          : '<p>Finished and archived goals are kept here for good.</p>'}
      </div>
    </details>`;
  return div;
}

/* 90-day habit: tick any of the last 7 days */
function habitCard(ev) {
  const g = ev.goal, cur = ev.current, today = todayStr();
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map(d => {
    const inside = d >= g.start && d <= g.end, on = cur.days.has(d);
    return `<button class="habit-day${on ? ' on' : ''}" data-habit-day="${d}" ${inside ? '' : 'disabled'} aria-pressed="${on}" aria-label="${fmtDate(d)}">
      <span>${d === today ? 'Today' : DAY_FULL[strToDate(d).getDay()].slice(0, 3)}</span><b>${on ? g.log?.[d] === 'out' ? '🌙' : '✓' : g.log?.[d] ? '✗' : strToDate(d).getDate()}</b></button>`;
  }).join('');
  const grid = Array.from({ length: HABIT_DAYS }, (_, i) => {
    const d = addDays(g.start, i);
    return `<i class="${cur.days.has(d) ? 'on' : d < today ? 'off' : ''}"></i>`;
  }).join('');
  const div = document.createElement('div');
  div.className = 'card goal-card';
  div.innerHTML = `
    <div class="goal-head"><div style="min-width:0;"><div class="goal-name">${escapeHtml(g.name)}</div>
      <div class="goal-sub">${escapeHtml(describeGoal(g))}</div></div>
      <div class="habit-streak"><b class="mono">${ev.streak}</b><span>day streak</span></div></div>
    <div class="habit-week">${week}</div>
    <div class="habit-grid" aria-hidden="true">${grid}</div>
    <div class="goal-line">${cur.line}</div>
    <div class="goal-actions"><span style="flex:1;"></span>
      <button class="btn btn-ghost btn-sm" data-habit-edit="${g.id}">Edit</button>
      <button class="btn btn-ghost btn-sm" data-goal-archive="${g.id}">Archive</button></div>`;
  return div;
}

function obstacleHtml(g) {
  const o = g.obstacle;
  return o && (o.when || o.then) ? `<div class="goal-obstacle">When <b>${escapeHtml(o.when)}</b>, I'll <b>${escapeHtml(o.then)}</b></div>` : '';
}

function statusClass(status) {
  return { done: 'good', on: 'good', slight: 'warn', behind: 'bad', missed: 'bad' }[status] || 'none';
}

function goalCard(ev) {
  const g = ev.goal, cur = ev.current, parent = g.scope === 'month' ? goalParent(g) : null;
  const div = document.createElement('div');
  div.className = 'card goal-card';
  if (!cur) { div.innerHTML = `<div class="goal-name">${escapeHtml(g.name)}</div>`; return div; }

  let extra = '';
  if (g.kind === 'deadline') {
    if (g.metric.key === 'checklist') extra += checklistHtml(g);
    if (g.metric.key === 'linked') { const l = linkedCounts(g, cur.from, minDate(todayStr(), cur.to)); extra += `<div class="goal-note">Met <b>${l.met} of ${l.needMet}</b> · Booked <b>${l.booked} of ${l.needBooked}</b></div>`; }
    if (g.bonus) extra += `<div class="goal-note">Bonus: ${escapeHtml(g.bonus)}</div>`;
    if (cur.needPerWeek !== undefined && cur.status !== 'done' && cur.elapsed > 0) {
      const u = cur.weight ? ' kg' : '';
      const f = v => cur.weight ? `${v > 0 ? '+' : ''}${v.toFixed(2)}` : goalPace(g, v);
      extra += `
        <div class="goal-stats">
          <div><b class="mono">${cur.daysLeft}</b><span>day${cur.daysLeft === 1 ? '' : 's'} left</span></div>
          <div><b class="mono">${f(cur.needPerWeek)}${u}</b><span>${cur.limit ? 'allowed' : 'needed'} / week</span></div>
          <div><b class="mono">${f(cur.actualPerWeek)}${u}</b><span>so far / week</span></div>
        </div>`;
    }
    if (cur.milestone) extra += `<div class="goal-note">${cur.milestone}</div>`;
    if (cur.warning)   extra += `<div class="goal-note goal-warn">⚠ ${cur.warning}</div>`;
  } else {
    const unit = GOAL_KINDS[g.kind].unit;
    const dots = ev.past.slice(-12).map(p =>
      `<span class="goal-dot ${p.status === 'done' ? 'hit' : 'miss'}" title="${p.label}: ${p.status === 'done' ? 'hit' : 'missed'}"></span>`).join('');
    extra += `
      <div class="goal-hist">
        ${dots ? `<div class="goal-dots">${dots}</div>` : `<span class="text-secondary">No past ${unit}s yet</span>`}
        <span class="goal-streak">Streak <b>${ev.streak}</b> · Hit ${ev.hits} of ${ev.past.length}</span>
      </div>`;
  }

  const manual = g.metric.key === 'manual' && cur.elapsed > 0 ? `
    <div class="counter-control">
      <button class="counter-btn" data-goal-inc="-1" data-goal-id="${g.id}" aria-label="Minus one">${SVG_MINUS}</button>
      <button class="counter-btn" data-goal-inc="1" data-goal-id="${g.id}" aria-label="Plus one">${SVG_PLUS}</button>
    </div>` : g.metric.key === 'done' ? `<button class="btn ${g.doneOn ? 'btn-secondary' : 'btn-primary'} btn-sm" data-goal-done="${g.id}">${g.doneOn ? 'Undo' : '✓ Mark done'}</button>` : '';

  div.innerHTML = `
    <div class="goal-head">
      <div style="min-width:0;">
        <div class="goal-name">${escapeHtml(g.name)}</div>
        <div class="goal-sub">${escapeHtml(describeGoal(g))}</div>
        ${parent ? `<div class="goal-sub">For: ${escapeHtml(parent.name)}</div>` : ''}
      </div>
      ${goalChipFor(ev)}
    </div>
    ${g.kind !== 'deadline' ? `<div class="goal-period">This ${GOAL_KINDS[g.kind].unit} (${cur.label})</div>` : ''}
    <div class="goal-bar"><div class="goal-fill fill-${statusClass(cur.status)}" style="width:${Math.round(cur.bar * 100)}%;"></div></div>
    <div class="goal-line">${cur.line}</div>
    ${g.levels ? goalLevelsHtml(ev) : ''}
    ${extra}
    ${obstacleHtml(g)}
    <div class="goal-actions">
      ${manual}
      <span style="flex:1;"></span>
      <button class="btn btn-ghost btn-sm" data-goal-edit="${g.id}">Edit</button>
      <button class="btn btn-ghost btn-sm" data-goal-archive="${g.id}">Archive</button>
    </div>`;
  return div;
}

/* Checklist goals: tap someone to book them or tick them off */
function checklistHtml(g) {
  return `<div class="ck-list">${(g.items || []).map(i => `<button class="ck-row${i.met ? ' ck-met' : ''}" data-ck="${g.id}" data-item="${i.id}">
    <b>${i.met ? '✓' : i.booked ? '📅' : '○'}</b><span>${escapeHtml(i.name)}${i.sub ? `<i>${escapeHtml(i.sub)}</i>` : ''}</span>
    <em>${i.met ? `Met ${fmtDay(i.met)}` : i.booked ? `Booked ${fmtDay(i.booked)}` : ''}</em></button>`).join('')}
    <button class="btn btn-ghost btn-sm" data-ck="${g.id}">+ Add to the list</button></div>`;
}

function openChecklistItem(goalId, itemId) {
  const g = loadGoals().find(x => x.id === goalId), i = (g?.items || []).find(x => x.id === itemId) || null;
  if (!g) return;
  const c = document.createElement('div');
  c.innerHTML = `<div class="goal-form">
    <label class="goal-field"><span>Name</span><input type="text" id="ck-name" class="input-field" maxlength="60" value="${escapeHtml(i?.name || '')}"></label>
    <label class="goal-field"><span>Who's in it (optional)</span><input type="text" id="ck-sub" class="input-field" maxlength="120" value="${escapeHtml(i?.sub || '')}"></label>
    ${i ? `<label class="goal-field"><span>Booked for</span><div style="display:flex;gap:8px;"><input type="date" id="ck-booked" class="input-field" value="${i.booked || ''}"><button class="btn btn-secondary" data-ck-set="booked">📅 Booked</button></div></label>
      <label class="goal-field"><span>Met on</span><div style="display:flex;gap:8px;"><input type="date" id="ck-met" class="input-field" max="${todayStr()}" value="${i.met || todayStr()}"><button class="btn btn-primary" data-ck-set="met">✓ Met</button></div></label>` : ''}
    <button class="btn ${i ? 'btn-secondary' : 'btn-primary'} btn-full" id="ck-save">${i ? 'Save name' : 'Add'}</button>
    ${i?.met || i?.booked ? '<button class="btn btn-ghost btn-full" id="ck-clear">Clear the dates</button>' : ''}
    ${i ? '<button class="btn btn-ghost btn-full" id="ck-del" style="color:var(--red);">Remove from the list</button>' : ''}</div>`;
  openModal({ title: i ? escapeHtml(i.name) : 'Add to the list', content: c });
  const save = (patch, msg) => {
    const name = c.querySelector('#ck-name').value.trim(), sub = c.querySelector('#ck-sub').value.trim();
    if (!name) return showToast('Add a name.', 'error');
    updateGoal(goalId, x => {
      x.items = x.items || [];
      const n = { ...(i || { id: newId() }), name, sub, ...patch };
      ['sub', 'booked', 'bookedOn', 'met'].forEach(k => { if (!n[k]) delete n[k]; });
      const at = x.items.findIndex(y => y.id === n.id);
      if (at >= 0) x.items[at] = n; else x.items.push(n);
    });
    closeModal(); showToast(msg); renderProgress();
  };
  c.querySelector('#ck-save').addEventListener('click', () => save({}, i ? 'Saved.' : 'Added.'));
  c.querySelectorAll('[data-ck-set]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.ckSet, d = c.querySelector(`#ck-${k}`).value;
    if (!d) return showToast('Pick a date.', 'error');
    if (k === 'met' && d > todayStr()) return showToast('That date is still to come. Use Booked.', 'error');
    save(k === 'met' ? { met: d } : { booked: d, bookedOn: i.bookedOn || todayStr() }, k === 'met' ? 'Ticked off.' : `Booked for ${fmtDay(d)}.`);
  }));
  c.querySelector('#ck-clear')?.addEventListener('click', () => save({ booked: null, bookedOn: null, met: null }, 'Dates cleared.'));
  c.querySelector('#ck-del')?.addEventListener('click', () => confirmAction(`Remove ${escapeHtml(i.name)} from the list?`, () => {
    updateGoal(goalId, x => { x.items = x.items.filter(y => y.id !== i.id); }); showToast('Removed.'); renderProgress();
  }));
}

function archivedRow(ev) {
  const g = ev.goal;
  const why = g.archived ? 'Archived' : g.scope ? 'Finished' : ev.status === 'done' ? 'Completed' : 'Expired';
  return `
    <div class="goal-arch">
      <div class="goal-head">
        <div style="min-width:0;">
          <div class="goal-name">${escapeHtml(g.name)}</div>
          <div class="goal-sub">${escapeHtml(describeGoal(g))} · ${why}</div>
        </div>
        ${g.kind === 'deadline' ? goalChipFor(ev) : ''}
      </div>
      <div class="goal-line">${ev.result || ev.current?.line || ''}</div>
      ${g.levels ? goalLevelsHtml(ev) : ''}
      ${obstacleHtml(g)}
      <div class="goal-actions">
        <span style="flex:1;"></span>
        ${g.scope ? '' : `<button class="btn btn-ghost btn-sm" data-goal-edit="${g.id}" data-past="1">Edit</button>`}
        ${g.archived && (g.end || '9999') >= todayStr() ? `<button class="btn btn-ghost btn-sm" data-goal-restore="${g.id}">Restore</button>` : ''}
      </div>
    </div>`;
}

/* ----------------------------------------------------------
   Goal editor (create and edit). Rendered once: taps only
   toggle selections, so typed values are never wiped.
   preset: starting values for a season or month goal.
   past: a finished goal (kept for good, so no Delete).
   ---------------------------------------------------------- */
function goalInputText(key, v) {
  return typeof v !== 'number' ? '' : key === 'test:bronco' ? fmtMmss(v) : String(v);
}
function parseGoalInput(key, raw) {
  let t = String(raw).trim();
  t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');   /* 10,000 vs 3,05 */
  if (key === 'test:bronco') return parseMmss(t);
  return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : null;
}

function openSeasonGoal(metricKey) {
  const s = currentSeason();
  if (!s) return openSeasonEditor(null);
  openGoalEditor(null, { scope: 'season', seasonId: s.id, kind: 'deadline', target: '', start: s.start, end: s.end,
    metric: { key: metricKey || 'sessions', sessionTypes: [] } });
}

function openMonthGoal(month = goalMonthKey()) {
  const start = `${month}-01`;
  openGoalEditor(null, { scope: 'month', month, kind: 'deadline', target: '', start, end: endOfMonth(start),
    metric: { key: 'sessions', sessionTypes: [] } });
}

function openGoalEditor(existing, preset = null, past = false) {
  const g = existing || preset ? JSON.parse(JSON.stringify(existing || preset)) : {
    kind: 'weekly', target: '', start: todayStr(), end: '',
    metric: { key: 'sessions', sessionTypes: [] },
  };
  const isSeason = g.scope === 'season', isMonth = g.scope === 'month';
  const season = isSeason ? seasonById(g.seasonId) : null;
  /* Season goals a month goal can feed */
  const parents = isMonth ? loadGoals().filter(x => x.scope === 'season' && !x.archived && x.start <= g.end && x.end >= g.start) : [];
  let parent = (isMonth && g.name && goalParent(g)?.id) || '';
  const checklistId = () => parents.find(x => x.id === parent && x.metric.key === 'checklist')?.id || g.metric.goal || null;
  const L = g.levels || {};
  const numField = (id, v) => `<input type="text" inputmode="decimal" autocomplete="off" id="${id}" class="input-field input-field-sm mono" value="${goalInputText(g.metric.key, v)}"`;
  g.metric.sessionTypes = g.metric.sessionTypes || [];
  let kind = g.kind, dir = g.metric.direction || 'down';
  const types = new Set(g.metric.sessionTypes);

  const groups = {};
  Object.entries(GOAL_METRICS).filter(([k]) => k !== 'linked' || g.metric.key === k || parents.some(x => x.metric.key === 'checklist')).forEach(([k, m]) => (groups[m.group] = groups[m.group] || []).push([k, m]));
  const metricOpts = Object.entries(groups).map(([grp, list]) => `
    <optgroup label="${grp}">${list.map(([k, m]) =>
      `<option value="${k}"${g.metric.key === k ? ' selected' : ''}>${m.label}</option>`).join('')}</optgroup>`).join('');

  const c = document.createElement('div');
  c.innerHTML = `
    <div class="goal-form">
      <label class="goal-field"><span>Name</span>
        <input type="text" id="g-name" class="input-field" maxlength="60" value="${escapeHtml(g.name || '')}"
          placeholder="e.g. 10k avg daily steps"></label>
      <div class="goal-field"${g.scope ? ' style="display:none;"' : ''}><span>Kind</span>
        <div class="pill-group">${Object.entries(GOAL_KINDS).map(([k, v]) =>
          `<button class="pill" data-g-kind="${k}">${v.label}</button>`).join('')}</div></div>
      ${parents.length ? `<label class="goal-field"><span>For which season goal?</span>
        <select id="g-parent" class="input-field"><option value="">${existing ? 'None' : 'Choose one'}</option>${parents.map(x =>
          `<option value="${x.id}"${x.id === parent ? ' selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}</select></label>` : ''}
      <label class="goal-field"><span>Tracks</span>
        <select id="g-metric" class="input-field">${metricOpts}</select></label>
      <div class="goal-field" id="g-types-wrap"><span>Session types (tick any)</span>
        <div class="pill-group">${Object.entries(SESSION_TYPES).map(([k, t]) =>
          `<button class="pill" data-g-type="${k}">${t.label}</button>`).join('')}</div></div>
      <label class="goal-field" id="g-hours-wrap"><span>Hours in bed, at least</span>
        <input type="number" id="g-hours" class="input-field input-field-sm" step="0.25" min="1" max="14"
          value="${g.metric.hours ?? 8}"></label>
      <div class="goal-field" id="g-dir-wrap"><span>Direction</span>
        <div class="pill-group">
          <button class="pill" data-g-dir="down">Down</button>
          <button class="pill" data-g-dir="up">Up</button>
        </div></div>
      ${isMonth ? `<div class="level-inputs" id="g-link-wrap" style="grid-template-columns:1fr 1fr;">${[['met', 'Met'], ['booked', 'Booked as well']].map(([k, l]) =>
        `<label class="goal-field"><span>${l}</span><input type="text" inputmode="numeric" autocomplete="off" id="g-link-${k}" class="input-field input-field-sm mono" value="${g.metric[k] ?? ''}" placeholder="0" style="width:100%;"></label>`).join('')}</div>` : ''}
      <label class="goal-field"><span id="g-target-label">Target</span>
        <div style="display:flex;align-items:center;gap:8px;">
          ${isSeason ? '' : `${numField('g-target', g.target)} style="width:110px;">`}
          <span id="g-unit" class="text-secondary"></span>
        </div></label>
      ${isSeason ? `<div class="level-inputs">${[['floor', 'Floor', 'worst I accept'], ['target', 'Target', 'the goal'], ['stretch', 'Stretch', 'best case']].map(([k, l, sub]) =>
        `<label class="goal-field"><span>${l}</span>${numField(`g-${k}`, L[k])} style="width:100%;"><i>${sub}</i></label>`).join('')}</div>` : ''}
      <label class="goal-field"${g.scope ? ' style="display:none;"' : ''}><span id="g-start-label">Start date</span>
        <input type="date" id="g-start" class="input-field" value="${g.start}"></label>
      <label class="goal-field" id="g-end-wrap"${isMonth ? ' hidden' : ''}><span>${isSeason ? 'By' : 'End date'}</span>
        <input type="date" id="g-end" class="input-field" value="${g.end || ''}"></label>
      ${isSeason ? `<div class="goal-field"><span>Obstacle plan (optional)</span>
        <input type="text" id="g-when" class="input-field" maxlength="120" value="${escapeHtml(g.obstacle?.when || '')}" placeholder="When X happens..." aria-label="When this happens">
        <input type="text" id="g-then" class="input-field" maxlength="120" value="${escapeHtml(g.obstacle?.then || '')}" placeholder="...I'll do Y" aria-label="I will do this"></div>` : ''}
      <button class="btn btn-primary btn-full mt-12" id="g-save">${existing ? 'Save goal' : 'Create goal'}</button>
      ${existing && !past ? `<button class="btn btn-ghost btn-full" id="g-delete" style="color:var(--red);margin-top:6px;">Delete goal</button>` : ''}
    </div>`;
  openModal({ title: `${existing ? 'Edit' : 'New'} ${isSeason ? 'season goal' : isMonth ? `${MONTH_FULL[Number(g.month.slice(5)) - 1]} goal` : 'goal'}`, content: c });

  const $ = s => c.querySelector(s);
  function sync() {
    const key = $('#g-metric').value, m = GOAL_METRICS[key];
    $('#g-types-wrap').style.display = key === 'sessions' ? '' : 'none';
    $('#g-hours-wrap').style.display = key === 'nights'   ? '' : 'none';
    $('#g-dir-wrap').style.display   = key === 'weight'   ? '' : 'none';
    $('#g-end-wrap').style.display   = kind === 'deadline' && !isMonth ? '' : 'none';
    $('#g-start-label').textContent  = kind === 'deadline' ? 'Start date' : 'Track from';
    $('#g-target-label').textContent = m.mode === 'limit' ? 'At most'
      : key === 'weight' ? 'Target weight'
      : key === 'test:bronco' ? 'Target time (m:ss)'
      : m.mode === 'test' ? 'Target result'
      : m.mode === 'level' ? `Target average${kind === 'deadline' ? '' : ` per ${GOAL_KINDS[kind].unit}`}`
      : kind === 'deadline' ? 'Target' : `Target per ${GOAL_KINDS[kind].unit}`;
    $('#g-unit').textContent = m.unit;
    if (!isSeason) $('#g-target').closest('.goal-field').style.display = key === 'done' || (isMonth && key === 'linked') ? 'none' : '';
    if (isMonth) $('#g-link-wrap').style.display = key === 'linked' ? '' : 'none';
    c.querySelectorAll('[data-g-kind]').forEach(b => b.classList.toggle('selected', b.dataset.gKind === kind));
    c.querySelectorAll('[data-g-type]').forEach(b => b.classList.toggle('selected', types.has(b.dataset.gType)));
    c.querySelectorAll('[data-g-dir]').forEach(b => b.classList.toggle('selected', b.dataset.gDir === dir));
  }
  sync();

  $('#g-metric').addEventListener('change', sync);
  $('#g-parent')?.addEventListener('change', e => {   /* track the same thing as the season goal */
    parent = e.target.value;
    const p = parents.find(x => x.id === parent);
    if (p && !existing) {
      $('#g-metric').value = p.metric.key === 'checklist' ? 'linked' : p.metric.key;
      if (p.metric.direction) dir = p.metric.direction;
      if (p.metric.sessionTypes) { types.clear(); p.metric.sessionTypes.forEach(t => types.add(t)); }
      if (p.metric.hours) $('#g-hours').value = p.metric.hours;
    }
    sync();
  });
  c.querySelectorAll('[data-g-kind]').forEach(b => b.addEventListener('click', () => { kind = b.dataset.gKind; sync(); }));
  c.querySelectorAll('[data-g-dir]').forEach(b => b.addEventListener('click', () => { dir = b.dataset.gDir; sync(); }));
  c.querySelectorAll('[data-g-type]').forEach(b => b.addEventListener('click', () => {
    types.has(b.dataset.gType) ? types.delete(b.dataset.gType) : types.add(b.dataset.gType);
    sync();
  }));

  $('#g-save').addEventListener('click', () => {
    const key    = $('#g-metric').value;
    let   name   = $('#g-name').value.trim();
    const link = isMonth && key === 'linked' ? ['met', 'booked'].map(k => Number($(`#g-link-${k}`).value.trim() || 0)) : null;
    const target = link ? link[0] + link[1] : key === 'done' && !isSeason ? 1 : parseGoalInput(key, $('#g-target').value);
    if (parents.length && !existing && !parent) return showToast('Choose the season goal this is for.', 'error');
    if (link && !checklistId()) return showToast('Choose the season goal with the checklist.', 'error');
    if (link && (link.some(n => !Number.isInteger(n) || n < 0) || !target)) return showToast('Enter how many met, booked or both.', 'error');
    const start  = $('#g-start').value;
    const end    = $('#g-end').value;
    if (!name && key.startsWith('test:') && target > 0) {   /* e.g. "Bronco 4:50" */
      const m = METRICS[key.slice(5)];
      name = `${m.label} ${m.fmt(target)}${m.unit ? ` ${m.unit}` : ''}`;
    }
    if (!name)                       return showToast('Give the goal a name.', 'error');
    if (key === 'test:bronco' && !(target > 0)) return showToast('Enter times as m:ss, e.g. 4:50 or 450.', 'error');
    if (!(target > 0))               return showToast('Enter a target above 0.', 'error');
    if (!start)                      return showToast('Pick a start date.', 'error');
    if (key === 'sessions' && !types.size) return showToast('Tick at least one session type.', 'error');
    if (kind === 'deadline' && !end) return showToast('Pick an end date.', 'error');
    if (kind === 'deadline' && end <= start) return showToast('End date must be after the start date.', 'error');

    const metric = link ? { key, goal: checklistId(), met: link[0], booked: link[1] } : { key };
    delete metric.sessionTypes;
    if (key === 'sessions') metric.sessionTypes = [...types];
    if (key === 'nights')   metric.hours = parseFloat($('#g-hours').value) || 8;
    if (key === 'weight')   metric.direction = dir;

    let levels = null;
    if (isSeason) {
      levels = { floor: parseGoalInput(key, $('#g-floor').value), target, stretch: parseGoalInput(key, $('#g-stretch').value) };
      if (levels.floor === null || levels.stretch === null) return showToast('Fill in the floor, target and stretch.', 'error');
      const dir = goalLower(metric) ? -1 : 1;
      if ((target - levels.floor) * dir < 0 || (levels.stretch - target) * dir < 0) {
        return showToast(dir < 0 ? 'Lower is better here: floor is the highest number, stretch the lowest.' : 'Floor should be the lowest number and stretch the highest.', 'error');
      }
      if (season && end > season.end) return showToast(`Pick a date by the end of the season (${fmtDay(season.end)}).`, 'error');
    }

    const goal = { ...g, id: g.id || `goal-${Date.now().toString(36)}`, name, kind, metric, target, start };
    if (kind === 'deadline') goal.end = end; else delete goal.end;
    if (key !== 'manual') delete goal.manualLog;
    if (parents.length) { if (parent) goal.parent = parent; else delete goal.parent; }
    if (isSeason) {
      goal.levels = levels;
      const when = $('#g-when').value.trim(), then = $('#g-then').value.trim();
      if (when || then) goal.obstacle = { when, then }; else delete goal.obstacle;
      if (!!when !== !!then) return showToast('Fill in both halves of the obstacle plan, or neither.', 'error');
    }

    const goals = loadGoals();
    const i = goals.findIndex(x => x.id === goal.id);
    if (i >= 0) goals[i] = goal; else goals.push(goal);
    saveGoals(goals);
    closeModal(); showToast(existing ? 'Goal saved.' : 'Goal created.'); goalsChanged();
  });

  $('#g-delete')?.addEventListener('click', () => confirmDeleteGoal(g.id, g.name));
}

/* Season name and dates. Goals that ended with the season move with it. */
function openSeasonEditor(season) {
  const lastEnd = (CONFIG.seasons || []).map(s => s.end).sort().pop();
  const start = season ? season.start : lastEnd && lastEnd >= todayStr() ? addDays(lastEnd, 1) : todayStr();
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="goal-form">
      <label class="goal-field"><span>Name</span><input type="text" id="s-name" class="input-field" maxlength="40"
        value="${escapeHtml(season?.name || '')}" placeholder="e.g. Season 2: League"></label>
      <label class="goal-field"><span>Starts</span><input type="date" id="s-start" class="input-field" value="${start}"></label>
      <label class="goal-field"><span>Ends</span><input type="date" id="s-end" class="input-field" value="${season?.end || ''}"></label>
      <div class="goal-field"><span>Colour on the Year page</span><div class="season-swatches">${SEASON_COLORS.map((x, i) =>
        `<button type="button" data-color="${x}" aria-label="Colour ${i + 1}" style="background:${x};"></button>`).join('')}</div></div>
      <button class="btn btn-primary btn-full" id="s-save">Save</button>
      ${season ? '<button class="btn btn-ghost btn-full" id="s-delete" style="color:var(--red);">Delete season</button>' : ''}
    </div>`;
  openModal({ title: season ? 'Edit season' : 'New season', content: c });
  let color = season ? seasonColor(season) : SEASON_COLORS[(CONFIG.seasons || []).length % SEASON_COLORS.length];
  const paint = () => c.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('selected', b.dataset.color === color));
  c.querySelectorAll('[data-color]').forEach(b => b.addEventListener('click', () => { color = b.dataset.color; paint(); }));
  paint();
  const done = msg => { closeModal(); showToast(msg); document.getElementById('seasons-card')?.isConnected
    && !document.getElementById('screen-settings').classList.contains('hidden') ? refreshSeasonsCard() : renderProgress(); };
  c.querySelector('#s-delete')?.addEventListener('click', () => {
    if (loadGoals().some(g => g.scope === 'season' && g.seasonId === season.id)) return showToast('This season has goals. Change its name or dates instead.', 'error');
    confirmAction(`Delete ${escapeHtml(season.name)}? Nothing you logged is affected.`, () => {
      CONFIG.seasons = CONFIG.seasons.filter(s => s.id !== season.id);
      saveConfig(); done('Season deleted.');
    });
  });
  c.querySelector('#s-save').addEventListener('click', () => {
    const [name, from, to] = ['name', 'start', 'end'].map(k => c.querySelector(`#s-${k}`).value.trim());
    if (!name) return showToast('Give the season a name.', 'error');
    if (!from || !to || to <= from) return showToast('The end date must be after the start date.', 'error');
    const others = (CONFIG.seasons || []).filter(s => s.id !== season?.id);
    const clash = others.find(s => from <= s.end && to >= s.start);
    if (clash) return showToast(`Those dates overlap ${clash.name}.`, 'error');
    const next = { ...season, id: season?.id || `s-${Date.now().toString(36)}`, name, start: from, end: to, color };
    if (season) {
      const goals = loadGoals();
      goals.filter(g => g.scope === 'season' && g.seasonId === season.id).forEach(g => {
        g.start = from;
        if (g.end === season.end || g.end > to || g.end <= from) g.end = to;
      });
      saveGoals(goals);
    }
    CONFIG.seasons = [...others, next].sort((a, b) => a.start < b.start ? -1 : 1);
    saveConfig();
    done('Season saved.');
  });
}

function openHabitEditor(existing) {
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="goal-form">
      <label class="goal-field"><span>Habit</span><input type="text" id="h-name" class="input-field" maxlength="40"
        value="${escapeHtml(existing?.name || '')}" placeholder="e.g. Phone away at 10pm"></label>
      <label class="goal-field"><span>Start date (runs ${HABIT_DAYS} days)</span>
        <input type="date" id="h-start" class="input-field" value="${existing?.start || todayStr()}"></label>
      ${existing?.deadline ? `<label class="goal-field"><span>By, Sunday to Thursday</span><input type="time" id="h-week" class="input-field" value="${existing.deadline.week}"></label>
        <label class="goal-field"><span>By, Friday and Saturday</span><input type="time" id="h-weekend" class="input-field" value="${existing.deadline.weekend}"></label>` : ''}
      <button class="btn btn-primary btn-full" id="h-save">Save habit</button>
      ${existing ? '<button class="btn btn-ghost btn-full" id="h-delete" style="color:var(--red);">Delete habit</button>' : ''}
    </div>`;
  openModal({ title: existing ? 'Edit habit' : '90-day habit', content: c });
  c.querySelector('#h-save').addEventListener('click', () => {
    const name = c.querySelector('#h-name').value.trim(), start = c.querySelector('#h-start').value;
    if (!name) return showToast('Name the habit.', 'error');
    if (!start) return showToast('Pick a start date.', 'error');
    const end = addDays(start, HABIT_DAYS - 1);
    if (end < todayStr()) return showToast('Those 90 days are already over.', 'error');
    const by = existing?.deadline && { week: c.querySelector('#h-week').value, weekend: c.querySelector('#h-weekend').value };
    if (by && (!by.week || !by.weekend)) return showToast('Pick both times.', 'error');
    if (existing) updateGoal(existing.id, g => Object.assign(g, { name, start, end }, by ? { deadline: by } : {}));
    else saveGoals([...loadGoals(), { id: `habit-${Date.now().toString(36)}`, name, scope: 'habit', kind: 'habit', start, end, days: [] }]);
    closeModal(); showToast('Habit saved.'); renderProgress();
  });
  c.querySelector('#h-delete')?.addEventListener('click', () => confirmDeleteGoal(existing.id, existing.name));
}

function confirmDeleteGoal(id, name) {
  confirmAction(`Delete "${escapeHtml(name)}"? This cannot be undone.`, () => {
    saveGoals(loadGoals().filter(x => x.id !== id));
    showToast('Goal deleted.'); goalsChanged();
  });
}

/* Goals can also be edited from the monthly review */
function goalsChanged() {
  renderProgress();
  if (!document.getElementById('screen-monthreview').classList.contains('hidden')) renderMonthlyReview();
}

function updateGoal(id, fn) {
  const goals = loadGoals();
  const g = goals.find(x => x.id === id);
  if (!g) return;
  fn(g);
  saveGoals(goals);
}

/* ----------------------------------------------------------
   Event handlers
   ---------------------------------------------------------- */
function attachProgressHandlers(entries, evals) {
  const body = document.getElementById('progress-body');
  const on = (sel, fn) => body.querySelectorAll(sel).forEach(el => el.addEventListener('click', () => fn(el)));

  if (_progView === 'monsters') attachMonsterSectionHandlers(body, renderProgress);
  if (_progView === 'metrics')  attachMetricsHandlers(body, entries);
  on('[data-new-goal]',  el => el.dataset.newGoal === 'season' ? openSeasonGoal() : openMonthGoal());
  on('[data-goal-month]', el => { _goalMonth = el.dataset.goalMonth; renderProgress(); });
  on('[data-past-by]',   el => { _pastBy = el.dataset.pastBy; renderProgress(); });
  on('#season-edit',     () => openSeasonEditor(currentSeason()));
  on('#season-new',      () => openSeasonEditor(null));
  on('#habit-new',       () => openHabitEditor(null));
  on('[data-habit-edit]', el => openHabitEditor(loadGoals().find(g => g.id === el.dataset.habitEdit)));
  on('[data-habit-day]', el => { const h = activeHabit(); if (h?.deadline) return openHabitNight(h, el.dataset.habitDay, renderProgress); if (h) toggleHabitDay(h.id, el.dataset.habitDay); renderProgress(); });
  body.querySelector('#past-goals')?.addEventListener('toggle', e => { _pastOpen = e.target.open; });
  on('[data-prog-view]',    el => { _progView = el.dataset.progView; renderProgress(); });
  on('[data-weight-range]', el => { _weightRange = el.dataset.weightRange; renderProgress(); });
  on('[data-goal-filter]',  el => { _goalFilter = el.dataset.goalFilter; renderProgress(); });
  on('[data-weigh-id]', el => {
    const entry = entries.find(e => e.id === el.getAttribute('data-weigh-id'));
    if (entry) openWeighInModal(entry);
  });

  body.querySelector('#goal-new')?.addEventListener('click', () => openGoalEditor());
  const goalById = id => loadGoals().find(g => g.id === id);
  on('[data-goal-edit]', el => { const g = goalById(el.dataset.goalEdit); if (g) openGoalEditor(g, null, !!el.dataset.past); });
  on('[data-ck]', el => openChecklistItem(el.dataset.ck, el.dataset.item));
  on('[data-goal-done]', el => { updateGoal(el.dataset.goalDone, g => { if (g.doneOn) delete g.doneOn; else g.doneOn = todayStr(); }); renderProgress(); });
  on('[data-goal-archive]', el => {
    updateGoal(el.dataset.goalArchive, g => { g.archived = true; g.archivedOn = todayStr(); });
    showToast('Goal archived.'); renderProgress();
  });
  on('[data-goal-restore]', el => {
    const g = goalById(el.dataset.goalRestore);
    if (g?.scope === 'habit' && activeHabit()) return showToast('One habit at a time. Archive the current one first.', 'error');
    if (g?.scope === 'month' && loadGoals().filter(x => x.scope === 'month' && x.month === g.month && !x.archived).length >= MONTH_GOALS_MAX) {
      return showToast(`That month already has ${MONTH_GOALS_MAX} goals.`, 'error');
    }
    updateGoal(el.dataset.goalRestore, g => { delete g.archived; delete g.archivedOn; });
    showToast('Goal restored.'); renderProgress();
  });

  /* Manual goals: +1 / -1 logged on today's date; never below 0 this period */
  on('[data-goal-inc]', el => {
    const delta = parseInt(el.dataset.goalInc);
    const ev = evals.find(x => x.goal.id === el.dataset.goalId);
    if (delta < 0 && !(ev?.current?.value > 0)) return;
    updateGoal(el.dataset.goalId, g => (g.manualLog = g.manualLog || []).push({ date: todayStr(), delta }));
    renderProgress();
  });
}

/* ----------------------------------------------------------
   Compact strip of active goals for the Today screen
   ---------------------------------------------------------- */
function goalShortText(ev) {
  const g = ev.goal, cur = ev.current;
  if (!cur) return '';
  if (cur.habit) return `${ev.streak} day streak`;
  if (cur.milestoneGoal) return '';
  const fv = v => fmtGoalValue(g, v);
  if (cur.test)   return `${fv(cur.value)} → ${fv(g.target)}`;
  if (cur.weight) return cur.value === null ? '--' : `${cur.value.toFixed(1)} → ${g.target} kg`;
  if (cur.level)  return `${fv(cur.value)} / ${fv(g.target)}${goalUnit(g)}`;
  return `${fv(cur.value)} / ${fv(g.target)}${cur.limit ? ' max' : ''}`;
}

function buildGoalsStrip(evals) {
  /* Season, month and habit goals join the strip once they have started */
  const active = evals.filter(ev => !isGoalArchived(ev) && !(ev.goal.scope && ev.goal.start > todayStr()));
  const div = document.createElement('div');
  div.className = 'card goal-strip';
  div.setAttribute('role', 'button');
  div.id = 'goals-strip';
  div.innerHTML = `
    <div class="card-title">Goals</div>
    ${active.map(ev => `
      <div class="goal-strip-row">
        <span class="goal-strip-name">${escapeHtml(ev.goal.name)}</span>
        <span class="goal-strip-val mono">${goalShortText(ev)}</span>
        ${goalChipFor(ev)}
      </div>`).join('')}`;
  return active.length ? div : null;
}
