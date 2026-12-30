/* ============================================================
   SUNDAY REVIEW + PLANNING
   One page: Week Score, the week's numbers against targets,
   three one-liners, and next week's plan. Saved in the week
   record as review = { win, slip, rule, doneAt } (synced).
   Home prompts from Sunday 6pm until it's done (through Monday).
   ============================================================ */

const REVIEW_QUESTIONS = [
  { key: 'win',  q: 'Biggest win this week?',              ph: 'e.g. Hit every 5:30 wake' },
  { key: 'slip', q: 'What slipped, and why? (one root cause)', ph: 'e.g. Late Monster Thursday wrecked sleep' },
  { key: 'rule', q: 'One rule for next week',               ph: 'e.g. No cans after 2pm' },
];

let _reviewMonday = null;

/* Which week Home should prompt for right now, or null */
function reviewPromptWeek(now = new Date()) {
  const today = todayStr();
  const day = now.getDay();
  let monday = null;
  if (day === 0 && now.getHours() >= 18) monday = weekStartStr(today);
  if (day === 1) monday = addWeeks(weekStartStr(today), -1);
  if (!monday || getWeekRec(monday).review?.doneAt) return null;
  return monday;
}

/* The rule you set in last week's review, shown on Home this week */
function currentWeekRule() {
  const prev = addWeeks(weekStartStr(todayStr()), -1);
  return getWeekRec(prev).review?.rule || null;
}

function openSundayReview(monday) {
  _reviewMonday = monday;
  showScreen('sunreview');
}

/* ----------------------------------------------------------
   The week's numbers against targets
   ---------------------------------------------------------- */
async function reviewNumbers(monday, data) {
  const t = CONFIG.targets, sunday = weekSundayStr(monday), today = todayStr();
  const last = sunday < today ? sunday : today;
  const days = weekDays(monday).filter(d => d <= last);
  const es = await getEntriesByDateRange(monday, sunday);
  const rows = [];
  const row = (label, value, target, ok, sub = '') => rows.push({ label, value, target, ok, sub });

  /* Sessions */
  const plan = getPlan(monday);
  if (plan) {
    const p = planProgress(plan, monday, es, sunday < today ? addDays(sunday, 1) : today);
    row('Sessions', `${p.done} / ${p.planned}`, 'all planned', p.planned > 0 && p.done >= p.planned,
      p.missed.length ? `missed: ${p.missed.map(m => m.label || m).join(', ')}` : '');
  } else row('Sessions', 'no plan', '', null);

  /* Wakes (Mon-Fri) */
  const weekdays = weekDays(monday).slice(0, 5).filter(d => d <= last);
  const wakes = weekdays.filter(d => { const s = es.find(e => e.type === 'sleep' && e.date === d); return s?.wakeTime && wakeOk(s.wakeTime); }).length;
  row(`${t.wake} wakes`, `${wakes} / 5`, '5 / 5', weekdays.length ? wakes === weekdays.length : null);

  /* Alarm, once it's being answered */
  if (es.some(e => e.type === 'alarm')) {
    const yes = weekdays.filter(d => alarmOn(es, d)).length;
    row('Alarm not snoozed', `${yes} / 5`, '5 / 5', weekdays.length ? yes === weekdays.length : null);
  }

  /* Sleep */
  if (data.avgHoursInBed !== null) {
    const target = CONFIG.recoveryScore.sleepTarget;
    row('Avg sleep', fmtHours(data.avgHoursInBed), `${fmtHours(target)}`, data.avgHoursInBed >= target,
      data.avgEfficiency !== null ? `${data.avgEfficiency}% efficiency` : '');
  }

  /* Steps */
  const stepDays = days.filter(d => es.some(e => e.type === 'steps' && e.date === d));
  const stepT = avg((stepDays.length ? stepDays : days).map(d => dayTargets(plan, d, 'light').steps));   /* steps don't depend on hard / light */
  if (data.avgSteps) row('Avg steps', fmtInt(data.avgSteps), fmtInt(stepT), data.avgSteps >= stepT);

  /* Calories + protein (days typed in) */
  const nut = es.filter(e => e.type === 'nutrition' && e.calories > 0);
  if (nut.length) {
    let over = 0, kcal = 0, prot = 0, protN = 0, protT = 0;
    for (const n of nut) {
      const target = dayTargets(plan, n.date, await dayTypeFor(n.date));
      if (n.calories > target.calories + 300) over++;
      kcal += n.calories;
      if (n.protein > 0) { prot += n.protein; protT += target.protein; protN++; }
    }
    const on = caloriesOnPlan(plan, monday, es, today).hit;
    row('Calories on plan', `${on} / 7`, `${CAL_DAYS} days within ${CAL_BAND}`, on >= CAL_DAYS,
      `${fmtInt(kcal / nut.length)} avg, ${nut.length} day${nut.length === 1 ? '' : 's'} logged${over ? `, ${over} over by 300+` : ''}`);
    if (protN) row('Protein', `${Math.round(prot / protN)} g avg`, `${Math.round(protT / protN)} g`, prot >= protT);
  }

  /* Weight */
  if (data.avgWeight !== null && data.prevAvgWt !== null) {
    const d = data.avgWeight - data.prevAvgWt;
    const cut = data.phase === 'cut';
    row('Weight', `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toFixed(2)} kg`, cut ? '−0.25 to −0.50' : (PHASES[data.phase] || data.phase),
      cut ? d <= -0.25 && d >= -0.5 : null, `avg ${data.avgWeight.toFixed(1)} kg`);
  }

  /* Monsters */
  const cans = monsterCount(monday, sunday), cansT = monsterTargetFor(monday);
  row('Monsters', `${cans}`, `${cansT} or fewer`, cans <= cansT);

  /* Diet points */
  const ds = CONFIG.dietScore;
  row('Takeaway damage', `${data.takeawayDamage} pts`, `${ds.foodGreenMax} or fewer`, data.takeawayDamage <= ds.foodGreenMax);
  row('Drinks', `${data.drinksPoints} pts`, `${ds.drinksGreenMax} or fewer`, data.drinksPoints <= ds.drinksGreenMax);

  /* Money */
  const cash = await getEntriesByDateRange(monday, sunday);
  const fund = moneySum('fund', cash, monday, sunday), side = moneySum('income', cash, monday, sunday);
  if (t.sideIncomeWeekly > 0) row('Side income', eur(side), `${eur(t.sideIncomeWeekly)} or a paid job`, sideIncomeOk(cash, monday, sunday));
  else if (side) row('Side income', eur(side), '', null);
  /* Lump deposits: the running total, not judged by the week */
  row('Emergency fund', eur(moneySum('fund', await getEntriesByType('fund'), '0000', last)), `${eur(t.fundGoal)} in total`, null,
    fund ? `${eur(fund)} this week` : '');

  /* Recovery light */
  const nights = await loadRecoveryNights(sunday, 60);
  const lights = days.map(d => recoveryLight(nights, d)).filter(l => l.state !== 'nodata' && l.state !== 'building');
  if (lights.length) {
    const amber = lights.filter(l => l.state === 'amber');
    row('Recovery light', `${amber.length} amber`, '0 amber', amber.length === 0,
      amber.length ? amber.map(l => `${DAY_SHORT[strToDate(l.date).getDay()]} (${recoveryTriggerText(l)})`).join(', ') : `${lights.length} mornings`);
  }

  /* Slip days (never-miss-twice triggers) */
  const slips = [];
  for (const d of days) { const r = await slipReasons(d); if (r.length) slips.push(`${DAY_SHORT[strToDate(d).getDay()]}: ${r.join(', ')}`); }
  row('Slip days', `${slips.length}`, '0', slips.length === 0, slips.join(' · '));

  return rows;
}

function reviewRowsHtml(rows) {
  return rows.map(r => `
    <div class="rv-row">
      <span class="rv-mark ${r.ok === true ? 'rv-ok' : r.ok === false ? 'rv-miss' : ''}">${r.ok === true ? '✓' : r.ok === false ? '✗' : '·'}</span>
      <div class="rv-main"><div class="rv-label">${r.label}</div>${r.sub ? `<div class="rv-sub">${escapeHtml(r.sub)}</div>` : ''}</div>
      <div class="rv-val"><b class="mono">${r.value}</b>${r.target ? `<span>target ${r.target}</span>` : ''}</div>
    </div>`).join('');
}

/* ----------------------------------------------------------
   Page
   ---------------------------------------------------------- */
async function renderSundayReview() {
  const body = document.getElementById('sunreview-body');
  const monday = _reviewMonday || reviewPromptWeek() || weekStartStr(todayStr());
  const next = addWeeks(monday, 1);
  body.innerHTML = '<div class="card" style="text-align:center;padding:24px;"><span class="text-secondary">Loading...</span></div>';
  try {
    const data = await computeWeekData(monday);
    const rows = await reviewNumbers(monday, data);
    const rec = getWeekRec(monday).review || {};
    const hits = rows.filter(r => r.ok === true).length, judged = rows.filter(r => r.ok !== null).length;

    const frag = document.createDocumentFragment();
    const head = document.createElement('div');
    head.className = 'card';
    head.innerHTML = `<div class="rv-title">Week of ${fmtDate(monday)}${rec.doneAt ? ' <span class="chip chip-good">Reviewed</span>' : ''}</div>
      <div class="text-secondary" style="font-size:13px;">${data.live ? 'Week still running: numbers are so far.' : 'Final numbers.'}</div>`;
    frag.appendChild(head);
    frag.appendChild(buildHeroCard(data));

    const nums = document.createElement('div');
    nums.className = 'card';
    nums.innerHTML = `<div class="card-title">The numbers <span class="text-secondary" style="text-transform:none;letter-spacing:0;font-weight:600;">· ${hits} of ${judged} on target</span></div>${reviewRowsHtml(rows)}`;
    frag.appendChild(nums);

    const qs = document.createElement('div');
    qs.className = 'card';
    qs.innerHTML = `<div class="card-title">Three one-liners</div>${REVIEW_QUESTIONS.map(q => `
      <label class="rv-q" for="rv-${q.key}">${q.q}</label>
      <input type="text" class="input-field" id="rv-${q.key}" maxlength="160" autocomplete="off"
        placeholder="${q.ph}" value="${escapeHtml(rec[q.key] || '')}" style="width:100%;">`).join('')}`;
    frag.appendChild(qs);

    const canPlan = weekSundayStr(next) >= todayStr();   /* an old review leaves that week's plan alone */
    const pl = document.createElement('div');
    pl.className = 'card';
    pl.innerHTML = `<div class="card-title">Plan next week (w/c ${fmtDate(next)})</div><div id="rv-plan"></div>`;
    if (canPlan) frag.appendChild(pl);

    const fin = document.createElement('div');
    fin.innerHTML = `<button class="btn btn-primary btn-full" id="rv-finish" style="margin:4px 0 24px;">${rec.doneAt ? 'Save changes' : 'Finish review'}</button>`;
    frag.appendChild(fin);

    body.innerHTML = '';
    body.appendChild(frag);
    body.scrollTop = 0;

    const planner = canPlan && mountWeekPlanner(body.querySelector('#rv-plan'), next, { showConfirm: false });
    const answers = () => Object.fromEntries(REVIEW_QUESTIONS.map(q => [q.key, body.querySelector(`#rv-${q.key}`).value.trim()]));
    let t;
    body.querySelectorAll('.rv-q + input').forEach(inp => inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => setWeekRec(monday, { review: { ...(getWeekRec(monday).review || {}), ...answers() } }), 600);
    }));
    body.querySelector('#rv-finish').addEventListener('click', () => {
      clearTimeout(t);
      const a = answers();
      if (!a.win && !a.slip && !a.rule) return showToast('Add at least one line first.', 'error');
      setWeekRec(monday, { review: { ...a, doneAt: new Date().toISOString() } });
      if (planner) planner.confirm();
      showToast(`Review saved${planner ? ', next week planned' : ''}.${a.rule ? ` Rule: ${a.rule}` : ''}`, 'success');
      _reviewMonday = null;
      showScreen('home');
    });
  } catch (err) {
    body.innerHTML = `<div class="card"><p class="text-secondary">Error: ${escapeHtml(err.message)}</p></div>`;
  }
}

SCREEN_RENDERERS.sunreview = renderSundayReview;

/* ----------------------------------------------------------
   Week tab card: the saved review, or a button to do it
   ---------------------------------------------------------- */
function buildWeekReviewCard(monday) {
  const rec = getWeekRec(monday).review;
  const today = todayStr();
  const canReview = weekSundayStr(monday) <= today || rec;
  const div = document.createElement('div');
  div.className = 'card';
  if (rec?.doneAt) {
    div.innerHTML = `<div class="card-title">Sunday review</div>
      ${REVIEW_QUESTIONS.map(q => rec[q.key] ? `<div class="rv-saved"><span>${q.q}</span><b>${escapeHtml(rec[q.key])}</b></div>` : '').join('')}
      <button class="btn btn-secondary btn-full mt-12" data-open-review="${monday}">Open review</button>`;
  } else if (canReview) {
    div.innerHTML = `<div class="card-title">Sunday review</div>
      <p class="text-secondary" style="font-size:13px;margin:0 0 10px;">Three one-liners and next week's plan. About 3 minutes.</p>
      <button class="btn btn-primary btn-full" data-open-review="${monday}">Do the review</button>`;
  } else return null;
  div.querySelector('[data-open-review]').addEventListener('click', () => openSundayReview(monday));
  return div;
}
