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
async function renderBody() {
  const body = document.getElementById('body-body');
  const today = todayStr(), t = CONFIG.targets;
  const weighs = (await getEntriesByType('bodyweight')).filter(e => e.kg > 0).sort((a, b) => a.date < b.date ? -1 : 1);
  const from = rangeStart(_bodyRange, weighs[0]?.date);
  const inRange = weighs.filter(e => e.date >= from);

  /* Weekly averages (by Monday) */
  const byWeek = {};
  weighs.forEach(e => { (byWeek[weekStartStr(e.date)] = byWeek[weekStartStr(e.date)] || []).push(e.kg); });
  const weekly = Object.keys(byWeek).sort().map(m => ({ x: m, y: byWeek[m].reduce((a, b) => a + b, 0) / byWeek[m].length }));
  const thisW = weekly.find(w => w.x === weekStartStr(today));
  const lastW = weekly.find(w => w.x === addWeeks(weekStartStr(today), -1));
  const current = thisW?.y ?? weighs[weighs.length - 1]?.kg ?? null;
  const toGo = current !== null ? Math.round((current - t.weightKg) * 10) / 10 : null;
  const days = daysDiff(today, t.weightBy);

  /* Waist, phase */
  const weeks = loadWeeks();
  const waists = Object.keys(weeks).filter(m => typeof weeks[m].waist === 'number').sort();
  const phase = weekPhaseInfo ? weekPhaseInfo(weekStartStr(today)) : null;

  const chart = weightChart({
    daily: inRange.map(e => ({ x: e.date, y: e.kg })),
    weekly: weekly.filter(w => w.x >= weekStartStr(from)),
    goal: { y: t.weightKg, label: `${t.weightKg} kg goal` }, from, to: today,
  });

  /* Entry list: newest first, grouped by week with the average */
  const listWeeks = Object.keys(byWeek).filter(m => m >= weekStartStr(from)).sort().reverse();
  const list = listWeeks.map(m => {
    const avgKg = weekly.find(w => w.x === m).y;
    const rows = weighs.filter(e => weekStartStr(e.date) === m).sort((a, b) => a.date < b.date ? 1 : -1).map(e => `
      <div class="entry-row"><span>${fmtDate(e.date)}</span><b class="mono">${e.kg} kg</b>
        <button class="icon-btn entry-del" data-del-weigh="${e.id}" aria-label="Delete">×</button></div>`).join('');
    return `<div class="entry-week"><div class="entry-week-head"><span>Week of ${fmtDate(m)}</span><span class="mono">avg ${avgKg.toFixed(1)} kg</span></div>${rows}</div>`;
  }).join('');

  body.innerHTML = `
    <div class="card">
      <div class="big-stats">
        ${bigStat(current !== null ? current.toFixed(1) : '--', thisW ? 'This week avg (kg)' : 'Latest (kg)',
          lastW && thisW ? `${(thisW.y - lastW.y) > 0 ? '+' : ''}${(thisW.y - lastW.y).toFixed(2)} vs last week` : '')}
        ${bigStat(`${fmt1(t.weightKg)}`, 'Goal (kg)', `by ${fmtDate(t.weightBy)}`)}
        ${bigStat(toGo === null ? '--' : toGo <= 0 ? 'Done' : fmt1(toGo), 'To go (kg)', days >= 0 ? `${days} days left` : '')}
      </div>
      <div class="body-meta">
        ${phase ? `<span>Phase: <b>${PHASES[phase.phase] || phase.phase}</b></span>` : ''}
        ${waists.length ? `<span>Waist: <b>${weeks[waists[waists.length - 1]].waist} cm</b>${waists.length > 1 ? ` (${(weeks[waists[waists.length - 1]].waist - weeks[waists[0]].waist).toFixed(1)} since ${fmtDate(waists[0])})` : ''}</span>` : ''}
        ${t.photosUrl ? `<a href="${escapeHtml(t.photosUrl)}" target="_blank" rel="noopener">Progress photos ›</a>` : '<span class="text-secondary">Add a progress photos link in Settings → Targets</span>'}
      </div>
    </div>
    <div class="card">
      <div class="card-title-row"><div class="card-title" style="margin:0;">Weight</div></div>
      ${rangePills(_bodyRange, 'body-range')}
      <div id="body-chart"></div>
    </div>
    <div class="card">
      <div class="card-title">Weigh-ins</div>
      ${list || '<p class="text-secondary" style="font-size:13px;">No weigh-ins in this range.</p>'}
    </div>`;

  const holder = body.querySelector('#body-chart');
  if (chart) holder.appendChild(chart); else holder.innerHTML = '<p class="text-secondary" style="font-size:13px;">No weigh-ins in this range.</p>';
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
  const weeks = loadWeeks(), wc = CONFIG.weeklyChecks;
  const best = f => { const v = Object.values(weeks).map(w => w[f]).filter(x => typeof x === 'number'); return v.length ? Math.max(...v) : null; };
  const bench = best('benchKg'), squat = best('squatKg');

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
        ${bigStat(bench ? fmt1(bench) : '--', 'Bench (kg)', `goal ${fmt1(wc.bench.goal)}`)}
        ${bigStat(squat ? fmt1(squat) : '--', 'Squat (kg)', wc.squat.goal > 0 ? `goal ${fmt1(wc.squat.goal)}` : 'no goal set')}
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
