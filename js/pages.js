/* ============================================================
   BODY and TRAINING pages (opened from Home)
   Each: current vs goal in big numbers, a chart with a
   12 weeks / 1 year / all time toggle, and the full entry list.
   ============================================================ */

const RANGES = { '12w': '12 weeks', '1y': '1 year', all: 'All time' };
let _bodyRange = '12w';
let _trainRange = '12w';

function rangeStart(range, firstDate) {
  const today = todayStr();
  if (range === '12w') return addWeeks(weekStartStr(today), -11);
  if (range === '1y') return addDays(today, -364);
  return firstDate || today;
}

function rangePills(current, attr) {
  return `<div class="pill-group range-pills">${Object.entries(RANGES).map(([k, l]) =>
    `<button class="pill${k === current ? ' selected' : ''}" data-${attr}="${k}">${l}</button>`).join('')}</div>`;
}

function bigStat(value, label, sub = '') {
  return `<div class="big-stat"><b class="mono">${value}</b><span>${label}</span>${sub ? `<i>${sub}</i>` : ''}</div>`;
}

/* ----------------------------------------------------------
   Body
   ---------------------------------------------------------- */

/* Trend of the last 4 weekly averages: kg per week (least squares). null if < 3 weeks */
function weeklyTrend(weekly) {
  const pts = weekly.slice(-4);
  if (pts.length < 3) return null;
  const xs = pts.map(p => daysDiff(pts[0].x, p.x) / 7), ys = pts.map(p => p.y);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  return sxx ? xs.reduce((s, x, k) => s + (x - mx) * (ys[k] - my), 0) / sxx : null;
}

/* Where the weight goes at the current pace, vs the goal and its date */
function weightPace(weekly, t, today) {
  const rate = weeklyTrend(weekly);
  const last = weekly[weekly.length - 1];
  if (rate === null || !last) return null;
  const weeksLeft = daysDiff(today, t.weightBy) / 7;
  const toGo = last.y - t.weightKg;
  const atDate = last.y + rate * (daysDiff(last.x, t.weightBy) / 7);
  const reachDate = toGo <= 0 ? today : rate < 0 ? addDays(last.x, Math.ceil(toGo / -rate * 7)) : null;
  return { rate, last, weeksLeft, atDate, reachDate,
    need: weeksLeft > 0 ? toGo / weeksLeft : null,
    onPace: toGo <= 0 || (reachDate !== null && reachDate <= t.weightBy) };
}

/* Phase now, and the next change */
function phaseTimeline(today) {
  const sched = (CONFIG.phases.schedule || []).slice().sort((a, b) => a.start < b.start ? -1 : 1);
  const name = (p, k) => {
    const same = sched.filter(x => x.phase === p.phase);
    const n = same.indexOf(p) + 1;
    return `${PHASES[p.phase] || p.phase}${same.length > 1 && p.phase === 'cut' ? ` ${n}` : ''}`;
  };
  const cur = sched.filter(p => p.start <= today).pop() || null;
  const next = sched.find(p => p.start > today) || null;
  return { cur: cur && name(cur), next: next && { name: name(next), start: next.start, days: daysDiff(today, next.start) } };
}

const signed = (v, d = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;

async function renderBody() {
  const body = document.getElementById('body-body');
  const today = todayStr(), t = { ...CONFIG.targets, ...weightTarget() }, monday = weekStartStr(today);
  const weighs = (await getEntriesByType('bodyweight')).filter(e => e.kg > 0).sort((a, b) => a.date < b.date ? -1 : 1);
  const from = rangeStart(_bodyRange, weighs[0]?.date);
  const inRange = weighs.filter(e => e.date >= from);

  /* Weekly averages (by Monday) */
  const byWeek = {};
  weighs.forEach(e => { (byWeek[weekStartStr(e.date)] = byWeek[weekStartStr(e.date)] || []).push(e.kg); });
  const weekly = Object.keys(byWeek).sort().map(m => ({ x: m, y: byWeek[m].reduce((a, b) => a + b, 0) / byWeek[m].length }));
  const thisW = weekly.find(w => w.x === monday);
  const lastW = weekly.find(w => w.x === addWeeks(monday, -1));
  const current = thisW?.y ?? weighs[weighs.length - 1]?.kg ?? null;
  const toGo = current !== null ? Math.round((current - t.weightKg) * 10) / 10 : null;
  const days = daysDiff(today, t.weightBy);
  const dW = thisW && lastW ? thisW.y - lastW.y : null;
  const dWok = dW !== null && dW <= -0.25 && dW >= -0.5;

  const pace = weightPace(weekly, t, today);
  const ph = phaseTimeline(today);

  /* Waist (weekly checks) */
  const weeks = loadWeeks();
  const waists = Object.keys(weeks).filter(m => typeof weeks[m].waist === 'number').sort();

  /* Chart runs to the goal date while it's ahead, so the pace line shows */
  const chartTo = pace && days > 0 ? t.weightBy : today;
  const chart = weightChart({
    daily: inRange.map(e => ({ x: e.date, y: e.kg })),
    weekly: weekly.filter(w => w.x >= weekStartStr(from)),
    goal: { y: t.weightKg, label: `${t.weightKg} kg goal` }, from, to: chartTo,
    projection: pace && days > 0 ? { from: { x: pace.last.x, y: pace.last.y }, to: { x: t.weightBy, y: pace.atDate } } : null,
  });

  const paceHtml = pace ? `
    <div class="pace-box">
      <span class="pace-chip ${pace.onPace ? 'pace-on' : 'pace-off'}">${pace.onPace ? '✓ On pace' : '▲ Behind'}</span>
      <span>Trend ${signed(pace.rate)} kg/week (last 4 weeks).
      ${toGo <= 0 ? 'Goal reached.' : pace.reachDate
        ? `At this rate: ${fmt1(t.weightKg)} kg by <b>${fmtDate(pace.reachDate)}</b>.`
        : `At this rate: <b>${pace.atDate.toFixed(1)} kg</b> on ${fmtDate(t.weightBy)}.`}
      ${pace.need !== null && toGo > 0 ? ` Needed: ${signed(-pace.need)} kg/week.` : ''}</span>
    </div>` : '<div class="pace-box"><span class="text-secondary">Pace shows after 3 weeks of weigh-ins.</span></div>';

  /* Entry list: newest first, grouped by week with the average and the change */
  const listWeeks = Object.keys(byWeek).filter(m => m >= weekStartStr(from)).sort().reverse();
  const list = listWeeks.map(m => {
    const avgKg = weekly.find(w => w.x === m).y;
    const prev = weekly.find(w => w.x === addWeeks(m, -1));
    const rows = weighs.filter(e => weekStartStr(e.date) === m).sort((a, b) => a.date < b.date ? 1 : -1).map(e => `
      <div class="entry-row"><span>${fmtDate(e.date)}</span><b class="mono">${e.kg} kg</b>
        <button class="icon-btn entry-del" data-del-weigh="${e.id}" aria-label="Delete">×</button></div>`).join('');
    return `<div class="entry-week"><div class="entry-week-head"><span>Week of ${fmtDate(m)}</span><span class="mono">avg ${avgKg.toFixed(1)} kg${prev ? ` · ${signed(avgKg - prev.y)}` : ''}</span></div>${rows}</div>`;
  }).join('');

  const waistList = waists.slice().reverse().map((m, k, arr) => {
    const prev = arr[k + 1];
    return `<div class="entry-row"><span>w/c ${fmtWeekOf(m)}</span><b class="mono">${weeks[m].waist} cm${prev ? ` <span class="text-secondary" style="font-weight:500;">${signed(weeks[m].waist - weeks[prev].waist, 1)}</span>` : ''}</b></div>`;
  }).join('');
  const waistChart = waists.length >= 3 ? weightChart({
    daily: waists.map(m => ({ x: m, y: weeks[m].waist })), weekly: waists.map(m => ({ x: m, y: weeks[m].waist })), goal: null,
    from: addDays(waists[0], -4), to: addDays(waists[waists.length - 1], 4), labels: { daily: 'Fasted waist', weekly: '' }, unit: 'cm', aria: 'Waist over time',
  }) : null;

  body.innerHTML = `
    <div class="card">
      <div class="big-stats">
        ${bigStat(current !== null ? current.toFixed(1) : '--', thisW ? 'This week avg (kg)' : 'Latest (kg)')}
        ${bigStat(`${fmt1(t.weightKg)}`, 'Goal (kg)', `by ${fmtDate(t.weightBy)}`)}
        ${bigStat(toGo === null ? '--' : toGo <= 0 ? 'Done' : fmt1(toGo), 'To go (kg)', days >= 0 ? `${days} days left` : '')}
      </div>
      <div class="body-week">
        <span>This week vs last: <b class="mono" style="color:${dW === null ? 'inherit' : dWok ? 'var(--green)' : 'var(--orange)'}">${dW === null ? '--' : `${signed(dW)} kg`}</b></span>
        <span class="text-secondary">target −0.25 to −0.50</span>
      </div>
      ${paceHtml}
      <button class="btn btn-secondary btn-full" id="body-add" style="margin-top:12px;">+ Weigh-in</button>
    </div>
    <div class="card">
      <div class="card-title-row"><div class="card-title" style="margin:0;">Weight</div></div>
      ${rangePills(_bodyRange, 'body-range')}
      <div id="body-chart"></div>
    </div>
    <div class="card">
      <div class="card-title">Phase</div>
      <div class="body-meta">
        <span>Now: <b>${ph.cur || '--'}</b></span>
        ${ph.next ? `<span>Next: <b>${ph.next.name}</b> from ${fmtDate(ph.next.start)} (${ph.next.days} day${ph.next.days === 1 ? '' : 's'})</span>` : ''}
        ${t.photosUrl ? `<a href="${escapeHtml(t.photosUrl)}" target="_blank" rel="noopener">Progress photos ›</a>` : '<span class="text-secondary">Add a progress photos link in Settings → Targets</span>'}
      </div>
    </div>
    <div class="card">
      <div class="card-title">Waist</div>
      ${waists.length ? `
        <div class="big-stats">
          ${bigStat(`${weeks[waists[waists.length - 1]].waist}`, 'Latest (cm)', `w/c ${fmtWeekOf(waists[waists.length - 1])}`)}
          ${bigStat(waists.length > 1 ? signed(weeks[waists[waists.length - 1]].waist - weeks[waists[0]].waist, 1) : '--', 'Change (cm)', `since ${fmtWeekOf(waists[0])}`)}
          ${bigStat(`${waists.length}`, 'Measurements', 'Week tab')}
        </div>
        <div id="waist-chart"></div>${waistList}`
      : '<p class="text-secondary" style="font-size:13px;">Log fasted waist on the Week tab (weekly checks).</p>'}
    </div>
    <div class="card">
      <div class="card-title">Weigh-ins</div>
      ${list || '<p class="text-secondary" style="font-size:13px;">No weigh-ins in this range.</p>'}
    </div>`;

  const holder = body.querySelector('#body-chart');
  if (chart) holder.appendChild(chart); else holder.innerHTML = '<p class="text-secondary" style="font-size:13px;">No weigh-ins in this range.</p>';
  if (waistChart) body.querySelector('#waist-chart').appendChild(waistChart);
  body.querySelector('#body-add').addEventListener('click', () => quickWeight());
  body.querySelectorAll('[data-body-range]').forEach(b => b.addEventListener('click', () => { _bodyRange = b.dataset.bodyRange; renderBody(); }));
  body.querySelectorAll('[data-del-weigh]').forEach(b => b.addEventListener('click', () => {
    const e = weighs.find(x => x.id === b.dataset.delWeigh);
    confirmAction(`Delete the ${e.kg} kg weigh-in on ${fmtDate(e.date)}?`, async () => {
      await deleteEntry(e.id); showToast('Weigh-in deleted.'); renderBody();
    });
  }));
}

/* ----------------------------------------------------------
   Training
   ---------------------------------------------------------- */
async function renderTraining() {
  const body = document.getElementById('training-body');
  const today = todayStr(), monday = weekStartStr(today);
  const sessions = (await getEntriesByType('training')).sort((a, b) => a.date < b.date ? 1 : -1);
  const first = sessions[sessions.length - 1]?.date;
  const from = rangeStart(_trainRange, first);
  const fromMon = weekStartStr(from);
  const inRange = sessions.filter(e => e.date >= fromMon);

  /* Weekly totals, every week in range (empty weeks included) */
  const mondays = [];
  for (let m = fromMon; m <= monday; m = addWeeks(m, 1)) mondays.push(m);
  const totals = mondays.map(m => {
    const es = inRange.filter(e => weekStartStr(e.date) === m);
    return { m, n: es.length, min: es.reduce((s, e) => s + (e.minutes || 0), 0), load: round1(es.reduce((s, e) => s + entryLoad(e), 0)) };
  });

  const plan = ensurePlan(monday);
  const prog = plan ? planProgress(plan, monday, sessions.filter(e => e.date >= monday), today) : null;
  const thisLoad = totals[totals.length - 1]?.load ?? 0;
  const weeks = loadWeeks();
  const best = f => { const v = Object.values(weeks).map(w => w[f]).filter(x => typeof x === 'number'); return v.length ? Math.max(...v) : null; };
  const bench = best('benchKg'), squat = best('squatKg');
  const benchT = metricTarget('bench').value, squatT = metricTarget('squat').value;

  const chart = weeklyColumns({ unit: 'load', bars: totals.map(t => ({ x: t.m, y: t.load,
    tip: `<b>Week of ${fmtDate(t.m)}</b><br>${fmt1(t.load)} load<br>${t.n} session${t.n === 1 ? '' : 's'}, ${fmtMinutes(t.min)}` })) });

  const topSets = Object.keys(weeks).filter(m => m >= fromMon && (weeks[m].benchKg || weeks[m].squatKg)).sort().reverse().map(m => `
    <div class="entry-row"><span>w/c ${strToDate(m).getDate()} ${MONTH_SHORT[strToDate(m).getMonth()]}</span>
      <span class="mono">${weeks[m].benchKg ? `Bench ${fmt1(weeks[m].benchKg)}x${weeks[m].benchReps ?? '?'}` : ''}${weeks[m].benchKg && weeks[m].squatKg ? ' · ' : ''}${weeks[m].squatKg ? `Squat ${fmt1(weeks[m].squatKg)}x${weeks[m].squatReps ?? '?'}` : ''}</span></div>`).join('');

  const totalRows = totals.slice().reverse().map(t => `
    <tr><td>${fmtDate(t.m)}</td><td class="mono">${t.n}</td><td class="mono">${fmtMinutes(t.min)}</td><td class="mono">${fmt1(t.load)}</td></tr>`).join('');

  const list = inRange.map(e => `
    <button class="entry-row entry-btn" data-edit-session="${e.id}">
      <span>${fmtDate(e.date)}</span>
      <span class="entry-main">${escapeHtml(e.label || e.subtype)}</span>
      <span class="mono entry-num">${e.minutes}m · RPE ${e.rpe} · <b>${fmt1(entryLoad(e))}</b></span>
    </button>`).join('');

  body.innerHTML = `
    <div class="card">
      <div class="big-stats four">
        ${bigStat(prog ? `${prog.done}/${prog.planned}` : '--', 'Sessions', 'planned, this week')}
        ${bigStat(fmt1(thisLoad), 'Load', 'this week')}
        ${bigStat(bench ? fmt1(bench) : '--', 'Bench (kg)', `goal ${fmt1(benchT)}`)}
        ${bigStat(squat ? fmt1(squat) : '--', 'Squat (kg)', squatT ? `goal ${fmt1(squatT)}` : 'no goal set')}
      </div>
    </div>
    <div class="card">
      <div class="card-title">Weekly training load</div>
      ${rangePills(_trainRange, 'train-range')}
      <div id="train-chart"></div>
    </div>
    <div class="card">
      <div class="card-title">Weekly totals</div>
      <table class="mig-table totals-table"><thead><tr><th>Week of</th><th>Sessions</th><th>Time</th><th>Load</th></tr></thead><tbody>${totalRows}</tbody></table>
    </div>
    ${topSets ? `<div class="card"><div class="card-title">Top sets</div>${topSets}</div>` : ''}
    <div class="card">
      <div class="card-title">Sessions</div>
      <p class="form-sublabel" style="margin-bottom:6px;">Load = minutes x RPE / 10. Tap a session to edit it.</p>
      ${list || '<p class="text-secondary" style="font-size:13px;">No sessions in this range.</p>'}
    </div>`;

  const holder = body.querySelector('#train-chart');
  if (chart) holder.appendChild(chart);
  body.querySelectorAll('[data-train-range]').forEach(b => b.addEventListener('click', () => { _trainRange = b.dataset.trainRange; renderTraining(); }));
  body.querySelectorAll('[data-edit-session]').forEach(b => b.addEventListener('click', () => {
    const e = sessions.find(x => x.id === b.dataset.editSession);
    e.subtype === 'gym' ? openGymModal(e.gymType, e) : openActivityModal(e.subtype, e);
  }));
}

SCREEN_RENDERERS.body = renderBody;
SCREEN_RENDERERS.training = renderTraining;
