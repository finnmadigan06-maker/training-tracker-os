/* ============================================================
   METRICS  --  tests, lifts and skill scores (Progress > Metrics)

   Where results live:
     Bronco, bench, squat, fatigued shooting: the week records
       (same numbers as the Week tab's weekly checks). The day it was
       done is kept in rec.testDates[key] when known.
     Everything else: entries { type: 'test', metric, date, value,
       reps?, L?, R?, at }

   PBs are never stored: a result is a PB when it beat every result
   before it, so fixing or deleting a result always flows through.
   ============================================================ */

const _whole = v => String(Math.round(v));
const METRICS = {
  bronco:    { label: 'Bronco', group: 'Tests', unit: '', input: 'time', lower: true, min: 120, max: 900, pad: 5, whole: true,
               week: { value: 'broncoSec' }, fmt: v => fmtMmss(v), hint: 'm:ss, e.g. 4:56 or 456',
               prior: () => CONFIG.weeklyChecks.bronco.priorBest, delta: d => `${Math.round(d)}s` },
  sprint20:  { label: '20 m sprint', group: 'Tests', unit: 's', input: 'num', lower: true, min: 2, max: 8, pad: 0.1,
               fmt: v => v.toFixed(2), hint: 'seconds, e.g. 3.05', dp: 2 },
  jump:      { label: 'Single-leg broad jump', group: 'Tests', unit: 'cm', input: 'sides', min: 30, max: 400, pad: 10, whole: true,
               fmt: v => fmt1(v), hint: 'cm, each leg', dp: 1, note: 'Goals count your weaker leg.' },
  bench:     { label: 'Bench top set', group: 'Lifts', unit: 'kg', input: 'lift', min: 1, max: 400, pad: 2.5,
               week: { value: 'benchKg', reps: 'benchReps' }, fmt: v => fmt1(v), hint: 'kg x reps', dp: 1 },
  squat:     { label: 'Squat top set', group: 'Lifts', unit: 'kg', input: 'lift', min: 1, max: 500, pad: 2.5,
               week: { value: 'squatKg', reps: 'squatReps' }, fmt: v => fmt1(v), hint: 'kg x reps', dp: 1 },
  rdl:       { label: 'RDL top set', group: 'Lifts', unit: 'kg', input: 'lift', min: 1, max: 500, pad: 2.5,
               fmt: v => fmt1(v), hint: 'kg x reps', dp: 1 },
  winCurl:   { label: 'Win-curl-shoot', group: 'Skills', unit: '/ 10', input: 'num', min: 0, max: 10, pad: 1, whole: true,
               fmt: _whole, hint: 'score out of 10' },
  easyPts:   { label: '15 easy points', group: 'Skills', unit: '/ 15', input: 'num', min: 0, max: 15, pad: 1, whole: true,
               fmt: _whole, hint: 'score out of 15' },
  badSide:   { label: 'Bad-side wall ball', group: 'Skills', unit: 'catches', input: 'num', min: 0, max: 200, pad: 2, whole: true,
               fmt: _whole, hint: 'clean catches in 30 seconds', sub: 'Clean catches in 30 seconds' },
  shooting:  { label: 'Fatigued shooting', group: 'Skills', get unit() { return `/ ${CONFIG.weeklyChecks.shooting.max}`; },
               input: 'sides', sum: true, min: 0, get max() { return CONFIG.weeklyChecks.shooting.max; }, pad: 1, whole: true,
               week: { value: 'shooting', L: 'shootingL', R: 'shootingR' }, fmt: _whole, hint: "Saturday's test, each side" },
};

/* ----------------------------------------------------------
   Results, oldest first, with pb / first flags
   ---------------------------------------------------------- */
function metricResults(key, entries) {
  const m = METRICS[key];
  let list;
  if (m.week) {
    const weeks = loadWeeks();
    list = Object.keys(weeks).filter(w => typeof weeks[w][m.week.value] === 'number').map(w => {
      const rec = weeks[w], on = rec.testDates?.[key];
      const known = on && weekStartStr(on) === w;
      return { id: `week-${w}`, monday: w, date: known ? on : w, weekOnly: !known, value: rec[m.week.value],
        reps: m.week.reps ? rec[m.week.reps] : undefined, L: m.week.L ? rec[m.week.L] : undefined, R: m.week.R ? rec[m.week.R] : undefined };
    });
  } else {
    list = entries.filter(e => e.type === 'test' && e.metric === key && typeof e.value === 'number').map(e => ({ ...e }));
  }
  list.sort((a, b) => a.date !== b.date ? (a.date < b.date ? -1 : 1) : ((a.at || '') < (b.at || '') ? -1 : 1));

  const beats = (a, b) => m.lower ? a < b : a > b;
  const legs = m.input === 'sides' && !m.sum;   /* each leg has its own best */
  let best = m.prior ? { value: m.prior() } : null, bestL = null, bestR = null;
  list.forEach(r => {
    r.first = !best;
    if (legs) {
      const l = bestL !== null && r.L > bestL, rt = bestR !== null && r.R > bestR;
      r.pb = l || rt;
      if (r.pb) r.pbNote = l && rt ? 'both legs' : l ? 'left' : 'right';
      bestL = Math.max(bestL ?? -Infinity, r.L); bestR = Math.max(bestR ?? -Infinity, r.R);
    } else {
      r.pb = !!best && (beats(r.value, best.value)
        || (m.input === 'lift' && r.value === best.value && r.reps > best.reps));
    }
    if (!best || r.pb || beats(r.value, best.value)) best = r;
  });
  return list;
}

const metricDateLabel = r => r.weekOnly ? `w/c ${fmtDay(r.date)}` : fmtDate(r.date);

function metricResultText(key, r) {
  const m = METRICS[key];
  if (m.input === 'lift') return `${m.fmt(r.value)} x ${r.reps ?? '?'}`;
  if (m.input === 'sides' && typeof r.L === 'number') {
    return m.sum ? `${r.value} (L ${r.L}, R ${r.R})` : `L ${m.fmt(r.L)} · R ${m.fmt(r.R)}`;
  }
  return `${m.fmt(r.value)}${m.unit ? ` ${m.unit}` : ''}`;
}

/* Best ever, including the best from before the app */
function metricBest(key, results) {
  const m = METRICS[key];
  const vals = results.map(r => r.value);
  if (m.prior) vals.push(m.prior());
  return vals.length ? (m.lower ? Math.min(...vals) : Math.max(...vals)) : null;
}

/* The result nearest to this day a year ago, within 6 weeks. null if none */
function metricLastYear(results, today = todayStr()) {
  const d = strToDate(today);
  const then = dateToStr(new Date(d.getFullYear() - 1, d.getMonth(), d.getDate()));
  const near = results.map(r => ({ r, gap: Math.abs(daysDiff(then, r.date)) })).filter(x => x.gap <= 42);
  return near.length ? near.reduce((a, b) => b.gap < a.gap ? b : a).r : null;
}

/* ----------------------------------------------------------
   Targets: a season goal wins over the number in Settings, so
   every screen shows the same one.
   ---------------------------------------------------------- */
function seasonGoalFor(metricKey, today = todayStr()) {
  return loadGoals().filter(g => g.scope === 'season' && !g.archived && g.metric?.key === metricKey && g.end >= today)
    .sort((a, b) => a.end < b.end ? -1 : 1)[0] || null;
}

function metricTarget(key) {
  const g = seasonGoalFor(`test:${key}`);
  if (g) return { value: g.target, goal: g };
  const c = CONFIG.weeklyChecks;
  const v = { bronco: c.bronco.seasonTarget, bench: c.bench.goal, squat: c.squat.goal, shooting: c.shooting.target }[key];
  return { value: v > 0 ? v : null, goal: null };
}

function weightTarget() {
  const g = seasonGoalFor('weight');
  return g && g.metric.direction !== 'up' ? { weightKg: g.target, weightBy: g.end, goal: g }
    : { weightKg: CONFIG.targets.weightKg, weightBy: CONFIG.targets.weightBy, goal: null };
}

/* ----------------------------------------------------------
   Saving
   ---------------------------------------------------------- */
function testDatesWith(monday, key, date) {
  const td = { ...(getWeekRec(monday).testDates || {}) };
  if (date) td[key] = date; else delete td[key];
  return Object.keys(td).length ? td : null;
}

function clearWeekResult(key, monday) {
  const f = METRICS[key].week;
  setWeekRec(monday, { ...Object.fromEntries(Object.values(f).map(x => [x, null])), testDates: testDatesWith(monday, key, null) });
}

async function saveMetricResult(key, v, date, existing) {
  const m = METRICS[key];
  if (m.week) {
    const monday = weekStartStr(date);
    if (existing && existing.monday !== monday) clearWeekResult(key, existing.monday);
    setWeekRec(monday, { ...Object.fromEntries(Object.entries(m.week).map(([k, f]) => [f, v[k] ?? null])),
      testDates: testDatesWith(monday, key, existing?.weekOnly && existing.date === date ? null : date) });
    return `week-${monday}`;
  }
  const e = { id: existing?.id || newId(), date, type: 'test', metric: key, at: existing?.at || new Date().toISOString(), ...v };
  await putEntry(e);
  return e.id;
}

/* Toast for a saved result: says so when it is a PB */
function announceResult(key, id, entries, fallback) {
  const r = metricResults(key, entries).find(x => x.id === id);
  if (r?.pb) showToast(`🏆 New PB: ${METRICS[key].label} ${metricResultText(key, r)}`, 'success');
  else showToast(fallback, 'success');
}

function openMetricModal(key, existing = null) {
  const m = METRICS[key];
  const f = (id, label, val, ph = '') => `
    <label class="goal-field" style="flex:1;min-width:0;"><span>${label}</span>
      <input type="text" inputmode="decimal" autocomplete="off" class="input-field mono" id="mt-${id}" value="${val ?? ''}" placeholder="${ph}" style="width:100%;"></label>`;
  const side = m.sum ? m.max / 2 : null;
  const fields = m.input === 'lift' ? f('value', 'kg', existing?.value) + f('reps', 'Reps', existing?.reps)
    : m.input === 'sides' ? f('L', side ? `Left /${side}` : 'Left (cm)', existing?.L) + f('R', side ? `Right /${side}` : 'Right (cm)', existing?.R)
    : f('value', m.hint, existing ? m.fmt(existing.value) : null);
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="goal-form">
      <div style="display:flex;gap:10px;">${fields}</div>
      <label class="goal-field"><span>Date</span>
        <input type="date" id="mt-date" class="input-field" max="${todayStr()}" value="${existing ? existing.date : todayStr()}"></label>
      <div class="goal-note goal-warn hidden" id="mt-warn"></div>
      <button class="btn btn-primary btn-full" id="mt-save">Save</button>
      ${existing ? '<button class="btn btn-ghost btn-full" id="mt-delete" style="color:var(--red);">Delete result</button>' : ''}
    </div>`;
  openModal({ title: m.label, content: c });
  const $ = s => c.querySelector(s);
  if (!existing) setTimeout(() => c.querySelector('input')?.focus(), 50);

  const num = id => { const s = $(`#mt-${id}`).value.trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? parseFloat(s) : null; };
  const dp = v => { const p = 10 ** (m.dp || 0); return Math.round(v * p) / p; };
  const ok = (v, max = m.max) => v !== null && v >= m.min && v <= max && (m.dp || v % 1 === 0);
  let confirmed = null;   /* week whose existing result you agreed to replace */

  $('#mt-date').addEventListener('change', () => { confirmed = null; $('#mt-warn').classList.add('hidden'); $('#mt-save').textContent = 'Save'; });
  $('#mt-save').addEventListener('click', async () => {
    let v;
    if (m.input === 'time') {
      const s = parseMmss($('#mt-value').value);
      if (!ok(s)) return showToast('Enter the time as m:ss, e.g. 4:56 or 456.', 'error');
      v = { value: s };
    } else if (m.input === 'lift') {
      const kg = num('value'), reps = num('reps');
      if (!ok(kg)) return showToast('Enter the weight in kg.', 'error');
      if (reps === null || reps < 1 || reps > 30 || reps % 1) return showToast('Enter reps as a whole number.', 'error');
      v = { value: dp(kg), reps };
    } else if (m.input === 'sides') {
      const L = num('L'), R = num('R'), max = side || m.max;
      if (!ok(L, max) || !ok(R, max)) return showToast(side ? `Enter each side as 0 to ${side}.` : 'Enter both legs in cm.', 'error');
      v = { L: dp(L), R: dp(R), value: m.sum ? L + R : dp(Math.min(L, R)) };
    } else {
      const x = num('value');
      if (!ok(x)) return showToast(`Enter ${m.hint}.`, 'error');
      v = { value: dp(x) };
    }
    const date = $('#mt-date').value;
    if (!date || date > todayStr()) return showToast('Pick a date, today or earlier.', 'error');

    /* One result a week for the weekly checks: ask before replacing */
    const monday = weekStartStr(date);
    if (m.week && existing?.monday !== monday && confirmed !== monday) {
      const there = metricResults(key, []).find(r => r.monday === monday);
      if (there) {
        confirmed = monday;
        $('#mt-warn').textContent = `The week of ${fmtDay(monday)} already has ${metricResultText(key, there)}. Saving replaces it.`;
        $('#mt-warn').classList.remove('hidden');
        $('#mt-save').textContent = 'Replace it';
        return;
      }
    }
    const id = await saveMetricResult(key, v, date, existing);
    closeModal();
    announceResult(key, id, m.week ? [] : await getEntriesByType('test'), `${m.label} saved.`);
    renderProgress();
  });
  $('#mt-delete')?.addEventListener('click', () =>
    confirmAction(`Delete ${m.label} ${metricResultText(key, existing)} (${metricDateLabel(existing)})?`, async () => {
      if (m.week) clearWeekResult(key, existing.monday); else await deleteEntry(existing.id);
      showToast('Result deleted.'); renderProgress();
    }));
}

/* ----------------------------------------------------------
   The page
   ---------------------------------------------------------- */
const _metricRange = {};   /* metric key -> '12w' | '1y' | 'all' */
const _metricOpen  = {};   /* metric key -> result list open */

function buildMetricsView(entries, evals) {
  const out = [];
  let group = '';
  Object.keys(METRICS).forEach(key => {
    if (METRICS[key].group !== group) {
      group = METRICS[key].group;
      const h = document.createElement('div');
      h.className = 'section-label goals-head';
      h.textContent = group;
      out.push(h);
    }
    out.push(metricCard(key, entries, evals));
  });
  return out;
}

function metricCard(key, entries, evals) {
  const m = METRICS[key], today = todayStr();
  const results = metricResults(key, entries);
  const last = results[results.length - 1] || null;
  const best = metricBest(key, results);
  const legs = m.input === 'sides' && !m.sum;
  const tgt = metricTarget(key);
  const goals = evals.filter(ev => ev.goal.metric?.key === `test:${key}` && !isGoalArchived(ev));
  const u = m.unit && !m.unit.startsWith('/') ? ` (${m.unit})` : '';

  const beatsGoal = tgt.value !== null && best !== null && (m.lower ? (tgt.goal ? best <= tgt.value : best < tgt.value) : best >= tgt.value);
  const bestTxt = best === null ? '--' : m.fmt(best);
  const lastTxt = !last ? '--' : legs ? m.fmt(Math.min(last.L, last.R)) : m.fmt(last.value);

  const ly = metricLastYear(results, today);
  let lyHtml = '';
  if (ly && last && ly.id !== last.id) {
    const d = last.value - ly.value, up = m.lower ? d < 0 : d > 0;
    const amt = m.delta ? m.delta(Math.abs(d)) : `${+Math.abs(d).toFixed(2)}${m.unit && !m.unit.startsWith('/') ? ` ${m.unit}` : ''}`;
    lyHtml = `<div class="metric-ly">This time last year: <b class="mono">${metricResultText(key, ly)}</b> (${metricDateLabel(ly)})
      · ${d === 0 ? 'same now' : `${amt} ${up ? 'better' : 'worse'} now`}</div>`;
  }

  const goalHtml = goals.map(ev => `
    <div class="metric-goal"><div class="goal-head"><div class="goal-name" style="font-size:13px;">${escapeHtml(ev.goal.name)}</div>${goalChipFor(ev)}</div>
      ${ev.goal.levels ? goalLevelsHtml(ev) : ''}<div class="goal-line">${ev.current?.line || ''}</div></div>`).join('');

  const range = _metricRange[key] || '12w';
  const list = results.slice().reverse().map(r => `
    <button class="entry-row entry-btn" style="width:100%;" data-metric-edit="${key}" data-result="${r.id}">
      <span>${metricDateLabel(r)}</span>
      <span class="entry-main">${r.pb ? `<span class="pb-badge">🏆 PB${r.pbNote ? ` ${r.pbNote}` : ''}</span>` : ''}</span>
      <b class="mono">${metricResultText(key, r)}</b>
    </button>`).join('');

  const div = document.createElement('div');
  div.className = 'card metric-card';
  div.dataset.metric = key;
  div.innerHTML = `
    <div class="card-title-row">
      <div style="min-width:0;"><div class="goal-name">${m.label}</div>${m.sub || m.note ? `<div class="goal-sub">${m.sub || m.note}</div>` : ''}</div>
      <button class="btn btn-secondary btn-sm" data-metric-add="${key}">+ Log</button>
    </div>
    <div class="big-stats">
      ${bigStat(lastTxt, `Latest${u}`, last ? metricDateLabel(last) : 'Nothing logged')}
      ${bigStat(bestTxt, `Best${u}`, last && last.pb ? '🏆 Latest is a PB' : '')}
      ${bigStat(tgt.value === null ? '--' : m.fmt(tgt.value), `Goal${u}`,
        tgt.value === null ? 'not set' : tgt.goal ? `by ${fmtDate(tgt.goal.end)}` : beatsGoal ? '✓ Hit' : 'from Settings')}
    </div>
    ${last && m.input !== 'num' && m.input !== 'time' ? `<div class="metric-ly">Latest: <b class="mono">${metricResultText(key, last)}</b></div>` : ''}
    ${lyHtml}
    ${goalHtml}
    ${tgt.goal ? '' : `<button class="btn btn-ghost btn-sm" data-metric-goal="${key}" style="padding-left:0;margin-top:6px;">+ Set a season goal</button>`}
    ${results.length ? `
      <div class="metric-chart">
        <div class="pill-group range-pills">${Object.entries(RANGES).map(([k, l]) =>
          `<button class="pill${k === range ? ' selected' : ''}" data-metric-range="${k}" data-key="${key}">${l}</button>`).join('')}</div>
        <div data-chart></div>
      </div>
      <details class="metric-list" data-key="${key}"${_metricOpen[key] ? ' open' : ''}><summary>All results (${results.length})</summary>${list}</details>` : ''}`;

  if (results.length) {
    const from = rangeStart(range, results[0].date);
    const pts = results.filter(r => r.date >= from);
    const holder = div.querySelector('[data-chart]');
    const tip = r => `<b>${metricDateLabel(r)}</b><br>${metricResultText(key, r)}${r.pb ? '<br>🏆 PB' : ''}`;
    const series = legs
      ? [{ label: 'Left', color: CHART_BLUE, points: pts.map(r => ({ x: r.date, y: r.L, tip: tip(r) })) },
         { label: 'Right', color: CHART_TEAL, points: pts.map(r => ({ x: r.date, y: r.R, tip: tip(r) })) }]
      : [{ label: m.label, color: CHART_BLUE, points: pts.map(r => ({ x: r.date, y: r.value, tip: tip(r) })) }];
    const chart = pts.length ? metricChart({ series, from, to: today, fmt: m.fmt, pad: m.pad, whole: m.whole,
      goal: tgt.value === null ? null : { y: tgt.value, label: `Goal ${m.fmt(tgt.value)}` }, aria: `${m.label} over time` }) : null;
    if (chart) holder.appendChild(chart);
    else holder.innerHTML = '<p class="text-secondary" style="font-size:13px;">No results in this range.</p>';
  }
  return div;
}

function attachMetricsHandlers(body, entries) {
  const on = (sel, fn) => body.querySelectorAll(sel).forEach(el => el.addEventListener('click', () => fn(el)));
  on('[data-metric-add]', el => openMetricModal(el.dataset.metricAdd));
  on('[data-metric-edit]', el => {
    const r = metricResults(el.dataset.metricEdit, entries).find(x => x.id === el.dataset.result);
    if (r) openMetricModal(el.dataset.metricEdit, r);
  });
  on('[data-metric-range]', el => { _metricRange[el.dataset.key] = el.dataset.metricRange; renderProgress(); });
  on('[data-metric-goal]', el => openSeasonGoal(`test:${el.dataset.metricGoal}`));
  body.querySelectorAll('.metric-list').forEach(d => d.addEventListener('toggle', () => { _metricOpen[d.dataset.key] = d.open; }));
}

/* PBs set in a month, for the monthly review */
function buildMonthPbs(monthKey, all) {
  const rows = Object.keys(METRICS).flatMap(key => metricResults(key, all)
    .filter(r => r.pb && r.date.slice(0, 7) === monthKey).map(r => ({ key, r })))
    .sort((a, b) => a.r.date < b.r.date ? -1 : 1);
  if (!rows.length) return null;
  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `<div class="card-title">PBs this month</div>${rows.map(({ key, r }) => `
    <div class="entry-row"><span>${metricDateLabel(r)}</span><span class="entry-main">🏆 ${METRICS[key].label}</span><b class="mono">${metricResultText(key, r)}</b></div>`).join('')}`;
  return div;
}
