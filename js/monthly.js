/* ============================================================
   MONTHLY REVIEW  (prompted on Home from the 1st, or opened from
   History > Review for any month)
     1. The month's numbers   2. Three questions   3. Next month's goals
     4. Net worth snapshot    5. Tests done that month
   Saved as one entry a month (synced, in the backup):
     { id: 'review-YYYY-MM', type: 'monthreview', date: first of the month,
       best, held, change, doneAt, summary: [{ title, rows }] }
   The summary is kept as it was when you saved, so changing a target
   later doesn't rewrite an old month. Goals, net worth and tests are
   their own records and are always read live.

   Weeks here are the ones whose Sunday falls in the month, so they are
   all finished by the 1st.
   ============================================================ */

const MONTH_QUESTIONS = [
  { key: 'best',   q: 'Best thing this month?' },
  { key: 'held',   q: 'What held me back?' },
  { key: 'change', q: 'One change for next month?' },
];
const MONTH_PROMPT_DAYS = 7;   /* Home keeps asking until the 7th */
const MONTH_GOALS_MIN = 3;

let _mrMonth = null;
const _mrDraft = {};   /* month -> answers typed but not stored yet */

const reviewId = key => `review-${key}`;
const monthEnd = key => endOfMonth(`${key}-01`);
const monthName = key => MONTH_FULL[Number(key.slice(5)) - 1];

/* Saved after the month was over. One saved early gets asked for again */
const reviewFinal = r => !!r?.doneAt && dateToStr(new Date(r.doneAt)) > monthEnd(r.id.slice(7));

async function monthPromptKey(today = todayStr()) {
  if (Number(today.slice(8)) > MONTH_PROMPT_DAYS) return null;
  const key = shiftMonth(today.slice(0, 7), -1);
  return reviewFinal(await getEntry(reviewId(key))) ? null : key;
}

function openMonthlyReview(key) {
  _mrMonth = key;
  showScreen('monthreview');
  document.getElementById('monthreview-body').scrollTop = 0;
}

/* ----------------------------------------------------------
   1. The month's numbers
   ---------------------------------------------------------- */
function finishedWeeksIn(key, today) {
  const out = [], end = monthEnd(key);
  for (let m = weekStartStr(`${key}-01`); addDays(m, 6) <= end && addDays(m, 6) < today; m = addDays(m, 7)) out.push(m);
  return out;
}

/* Hit rate for each of Home's weekly bars. A week from before you first
   logged that thing is left out; after that, a week with nothing is a miss */
function monthKpis(mondays, all) {
  const T = CONFIG.targets, first = list => list.length ? weekStartStr(list.map(e => e.date).reduce(minDate)) : '9999';
  const since = type => first(all.filter(e => e.type === type));
  const week = m => entriesBetween(all, m, addDays(m, 6));
  const row = (label, weeks, judge, note) => {
    if (!weeks.length) return { label, value: 'n/a', ok: null, sub: 'Nothing to judge this month' };
    const res = weeks.map(judge), hit = res.filter(r => r.hit).length;
    return { label, value: `${Math.round(hit / weeks.length * 100)}%`, ok: hit === weeks.length ? true : hit ? null : false,
      sub: `Hit ${hit} of ${weeks.length} week${weeks.length === 1 ? '' : 's'}${note ? ` · ${note(res, weeks)}` : ''}` };
  };
  const from = d => mondays.filter(m => m >= d), sum = (res, k) => sumBy(res, r => r[k]);
  return [
    row('Alarm not snoozed', from(since('alarm')), m => { const es = week(m), n = weekDays(m).slice(0, 5).filter(d => alarmOn(es, d)).length; return { hit: n === 5, n }; },
      (res, w) => `${sum(res, 'n')} of ${w.length * 5} mornings`),
    row('Calories on plan', from(since('nutrition')), m => { const n = caloriesOnPlan(getPlan(m), m, week(m), addDays(m, 7)).hit; return { hit: n >= CAL_DAYS, n }; },
      (res, w) => `${sum(res, 'n')} of ${w.length * 7} days within ${CAL_BAND}`),
    row('Steps average', from(since('steps')), m => { const a = weekStepsAvg(week(m), m, addDays(m, 7)); return { hit: a !== null && a >= T.steps }; },
      (res, w) => { const v = Object.values(stepsByDate(w.flatMap(week))); return v.length ? `${fmtInt(avg(v))} a day` : 'no steps logged'; }),
    ...(T.sideIncomeWeekly > 0 ? [row('Side income', from(first(moneyRows('income', all))), m => ({ hit: sideIncomeOk(all, m, addDays(m, 6)) }),
      () => `${eur(T.sideIncomeWeekly)} or a paid job`)] : []),
    row('Planned sessions', mondays.filter(m => getPlan(m) && planProgress(getPlan(m), m, week(m), addDays(m, 7)).planned),
      m => { const p = planProgress(getPlan(m), m, week(m), addDays(m, 7)); return { hit: p.done >= p.planned, ...p }; },
      res => `${sum(res, 'done')} of ${sum(res, 'planned')} done`),
  ];
}

function monthNumbers(key, all, today = todayStr()) {
  const start = `${key}-01`, end = monthEnd(key), to = minDate(end, today), goals = loadGoals();
  const mondays = finishedWeeksIn(key, today), es = entriesBetween(all, start, to), groups = [];
  const inMonth = g => g.start <= to && g.end >= start && !(g.archived && g.archivedOn < start);

  groups.push({ title: 'Weekly targets', note: mondays.length ? `Weeks ending ${fmtDay(addDays(mondays[0], 6))} to ${fmtDay(addDays(mondays[mondays.length - 1], 6))}` : 'No week has finished yet',
    rows: mondays.length ? monthKpis(mondays, all) : [] });

  /* Weight */
  const signed = d => `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toFixed(1)} kg`;
  const wts = mondays.length ? weeklyWeightAverages(entriesBetween(all, mondays[0], addDays(mondays[mondays.length - 1], 6))) : [];
  const wRows = wts.map((w, i) => ({ label: `Week of ${fmtDay(w.monday)}`, value: `${w.avg.toFixed(1)} kg`, ok: null,
    sub: i ? `${signed(round1(round1(w.avg) - round1(wts[i - 1].avg)))} on the week before` : '' }));
  if (wts.length > 1) wRows.push({ label: 'Change over the month', value: signed(round1(round1(wts[wts.length - 1].avg) - round1(wts[0].avg))), ok: null, sub: 'First weekly average to last' });
  groups.push({ title: 'Weight, weekly averages', rows: wRows, empty: 'No weigh-ins in these weeks.' });

  /* Side income: the month's own goal if there is one, else the weekly target over the month */
  const rows = [], got = moneySum('income', all, start, to);
  const ig = goals.find(g => g.scope === 'month' && g.month === key && !g.archived && g.metric.key === 'total:income');
  const target = ig ? ig.target : CONFIG.targets.sideIncomeWeekly > 0 ? Math.round(CONFIG.targets.sideIncomeWeekly / 7 * (daysDiff(start, end) + 1)) : 0;
  rows.push({ label: 'Side income', value: eur(got), target: target ? eur(target) : '', ok: !target ? null : got >= target ? true : today > end ? false : null,
    sub: ig ? 'Against your goal for the month' : target ? `Against ${eur(CONFIG.targets.sideIncomeWeekly)} a week` : '' });

  /* Sessions: everything logged, by calendar month */
  const training = es.filter(e => e.type === 'training'), small = training.filter(e => (e.subtype === 'gym' && e.gymType === 'abs') || e.subtype === 'wallBall').length;
  rows.push({ label: 'Sessions done', value: String(training.length - small), ok: null, sub: small ? `Plus ${small} abs or wall ball` : '' });

  /* Habit and checklists */
  goals.filter(g => g.kind === 'habit' && inMonth(g)).forEach(g => {
    const ev = evalHabit(g, to), a = maxDate(g.start, start), b = minDate(g.end, to), n = [...ev.current.days].filter(d => d >= a && d <= b).length;
    rows.push({ label: g.name, value: `${ev.streak} day${ev.streak === 1 ? '' : 's'}`, ok: null, sub: `Streak at the end. Done ${n} of ${daysDiff(a, b) + 1} this month, best streak ${ev.best}` });
  });
  goals.filter(g => g.metric?.key === 'checklist' && inMonth(g)).forEach(g => {
    const met = goalValue(g, all, g.start, to), now = checklistMet(g.items, start, to);
    const booked = (g.items || []).filter(i => i.booked && (i.bookedOn || i.booked) <= to && !(i.met && i.met <= to)).length;
    rows.push({ label: g.name, value: `${met} / ${g.target}`, ok: met >= g.target ? true : null, sub: `${now} met this month${booked ? `, ${booked} more booked` : ''}` });
  });
  groups.push({ title: 'The month', rows });

  /* The month's goals */
  const mine = goals.filter(g => g.scope === 'month' && g.month === key).map(g => {
    const ev = evaluateGoal(g, all, today), hit = ev.status === 'done';
    return { label: g.name, value: hit ? 'Hit' : g.archived ? 'Archived' : ev.current.ended ? 'Missed' : 'In progress', ok: hit ? true : ev.current.ended ? false : null, sub: ev.current.line };
  });
  groups.push({ title: `${monthName(key)} goals`, rows: mine, empty: 'No goals were set for this month.' });
  return groups;
}

const monthGroupsHtml = groups => groups.map(g => `<div class="mr-group"><div class="section-label">${escapeHtml(g.title)}${g.note ? ` <span class="mr-note">${escapeHtml(g.note)}</span>` : ''}</div>
  ${g.rows.length ? reviewRowsHtml(g.rows.map(r => ({ ...r, label: escapeHtml(r.label), value: escapeHtml(r.value) }))) : g.empty ? `<p class="mr-empty">${escapeHtml(g.empty)}</p>` : ''}</div>`).join('');

/* ----------------------------------------------------------
   3 to 5: goals, net worth, tests (always live)
   ---------------------------------------------------------- */
const monthGoalsFor = key => loadGoals().filter(g => g.scope === 'month' && g.month === key && !g.archived);

/* The season goal a month goal feeds: chosen, or the one tracking the same thing */
function goalParent(g) {
  const season = loadGoals().filter(x => x.scope === 'season');
  return season.find(x => x.id === (g.parent || g.metric.goal))
    || season.find(x => x.metric.key === g.metric.key && x.start <= g.end && x.end >= g.start && x.metric.key !== 'sessions' && x.metric.key !== 'manual') || null;
}

function monthWorth(key, all) {
  const snaps = all.filter(e => e.type === 'networth').sort((a, b) => a.date < b.date ? -1 : 1);
  const i = snaps.findIndex(s => s.date.slice(0, 7) === key);
  if (i < 0) return null;
  const total = worthOf(snaps[i], all).total;
  return { snap: snaps[i], total, change: i ? cents(total - worthOf(snaps[i - 1], all).total) : null, prev: snaps[i - 1] };
}

/* Bronco runs and tested bench singles dated in the month */
function monthTests(key, all) {
  const inMonth = r => r.date.slice(0, 7) === key;
  return [
    { key: 'bronco', label: 'Bronco', list: metricResults('bronco', all).filter(inMonth).map(r => ({ date: metricDateLabel(r), text: metricResultText('bronco', r) })) },
    { key: 'bench', label: 'Bench 1RM', list: liftSets('bench', all).filter(s => s.tested && inMonth(s)).map(s => ({ date: metricDateLabel(s), text: `${fmt1(s.kg)} kg` })) },
  ];
}

const worthLine = w => `<div class="mr-line"><span>Net worth<i>on ${fmtDate(w.snap.date)}</i></span><b class="mono">${eur(w.total)}</b>${w.change === null ? '' : `<em>${w.change > 0 ? '+' : ''}${eur(w.change)} since ${fmtDate(w.prev.date)}</em>`}</div>`;

/* ----------------------------------------------------------
   The page
   ---------------------------------------------------------- */
async function renderMonthlyReview() {
  const body = document.getElementById('monthreview-body'), today = todayStr(), top = body.scrollTop;
  const key = _mrMonth = _mrMonth || await monthPromptKey(today) || today.slice(0, 7);
  try {
    const all = await getAllEntries(), saved = all.find(e => e.id === reviewId(key)) || {};
    const rec = { ...saved, ..._mrDraft[key] }, end = monthEnd(key), over = today > end, next = shiftMonth(key, 1);
    const frozen = reviewFinal(saved) && saved.summary, groups = frozen || monthNumbers(key, all, today);
    const canPlan = monthEnd(next) >= today;   /* an old review leaves that month's goals alone */
    const goals = monthGoalsFor(next), worth = monthWorth(key, all), tests = monthTests(key, all);
    const card = (title, html, note = '') => `<div class="card"><div class="card-title">${title}${note ? ` <span class="mr-note">${note}</span>` : ''}</div>${html}</div>`;

    body.innerHTML = `
      <div class="card"><div class="rv-title">${monthName(key)} ${key.slice(0, 4)}${saved.doneAt ? ' <span class="chip chip-good">Reviewed</span>' : ''}</div>
        <div class="text-secondary" style="font-size:13px;">${frozen ? `Numbers as you saved them on ${fmtDate(dateToStr(new Date(saved.doneAt)))}.`
          : over ? 'Final numbers.' : `The month is still running: numbers are so far. You'll be asked again on ${fmtDay(addDays(end, 1))}.`}</div></div>
      ${card('1. The numbers', monthGroupsHtml(groups) + (frozen ? '<button class="btn btn-ghost btn-sm" id="mr-fresh">Work the numbers out again</button>' : ''))}
      ${card('2. Three questions', MONTH_QUESTIONS.map(q => `<label class="rv-q" for="mr-${q.key}">${q.q}</label>
        <textarea class="input-field mr-text" id="mr-${q.key}" maxlength="400" rows="2">${escapeHtml(rec[q.key] || '')}</textarea>`).join(''))}
      ${canPlan ? card(`3. ${monthName(next)} goals`, `
        ${goals.map(g => { const p = goalParent(g); return `<button class="ck-row" data-mr-goal="${g.id}"><b>○</b><span>${escapeHtml(g.name)}<i>${p ? `For: ${escapeHtml(p.name)}` : 'Not tied to a season goal yet'}</i></span><em>Edit</em></button>`; }).join('')}
        ${goals.length < MONTH_GOALS_MAX ? '<button class="btn btn-secondary btn-full mt-12" id="mr-goal-new">+ Add a goal</button>' : ''}`, `${goals.length} set, aim for ${MONTH_GOALS_MIN} to ${MONTH_GOALS_MAX}`) : ''}
      ${card(`${canPlan ? 4 : 3}. Net worth`, `${worth ? worthLine(worth) : '<p class="mr-empty">Type in what you have. Your emergency fund is added for you.</p>'}
        <button class="btn btn-secondary btn-full mt-12" id="mr-worth">${worth ? 'Update' : `+ ${monthName(key)} snapshot`}</button>`)}
      ${card(`${canPlan ? 5 : 4}. Tests`, `<p class="mr-empty">Did you test either of these in ${monthName(key)}?</p>${tests.map(t => `
        <div class="mr-line"><span>${t.label}<i>${t.list.length ? t.list.map(r => `${r.date}: ${r.text}`).join(' · ') : 'Nothing logged this month'}</i></span>
          <button class="btn btn-secondary btn-sm" data-mr-test="${t.key}">+ Log</button></div>`).join('')}`)}
      <button class="btn btn-primary btn-full" id="mr-finish" style="margin:4px 0 24px;">${saved.doneAt ? 'Save changes' : 'Finish review'}</button>`;
    body.scrollTop = top;

    const $ = s => body.querySelector(s);
    const answers = () => Object.fromEntries(MONTH_QUESTIONS.map(q => [q.key, $(`#mr-${q.key}`).value.trim()]));
    /* Only your words are drafted: the review isn't done until you finish it */
    const store = async patch => {
      const old = await getEntry(reviewId(key)) || {};
      await putEntry({ ...old, id: reviewId(key), type: 'monthreview', date: `${key}-01`, ...patch });
    };
    let t;
    body.querySelectorAll('.mr-text').forEach(x => x.addEventListener('input', () => {
      const a = _mrDraft[key] = answers();
      clearTimeout(t);
      t = setTimeout(async () => { await store(a); if (_mrDraft[key] === a) delete _mrDraft[key]; }, 600);
    }));
    $('#mr-fresh')?.addEventListener('click', async () => {
      await store({ doneAt: new Date().toISOString(), summary: monthNumbers(key, await getAllEntries()) }); showToast('Numbers updated.'); renderMonthlyReview();
    });
    body.querySelectorAll('[data-mr-goal]').forEach(b => b.addEventListener('click', () => openGoalEditor(loadGoals().find(g => g.id === b.dataset.mrGoal))));
    $('#mr-goal-new')?.addEventListener('click', () => openMonthGoal(next));
    $('#mr-worth').addEventListener('click', () => openWorthModal(worth?.snap || null, false, minDate(end, today)));
    body.querySelectorAll('[data-mr-test]').forEach(b => b.addEventListener('click', () => openMetricModal(b.dataset.mrTest, null, minDate(end, today))));

    $('#mr-finish').addEventListener('click', () => {
      const a = answers();
      if (!a.best && !a.held && !a.change) return showToast('Answer at least one question first.', 'error');
      const finish = async () => {
        clearTimeout(t);
        delete _mrDraft[key];
        await store({ ...a, doneAt: frozen ? saved.doneAt : new Date().toISOString(), summary: frozen || monthNumbers(key, await getAllEntries()) });
        showToast(`${monthName(key)} review saved.`, 'success');
        _reviewMonth = key; _histView = 'review'; _mrMonth = null;
        showScreen('history');
        document.getElementById('history-body').scrollTop = 0;
      };
      const n = monthGoalsFor(next).length;
      if (canPlan && !frozen && n < MONTH_GOALS_MIN) return confirmAction(`${n ? `Only ${n}` : 'No'} goal${n === 1 ? '' : 's'} set for ${monthName(next)}. Finish the review anyway?`, finish);
      finish();
    });
  } catch (err) {
    body.innerHTML = `<div class="card"><p class="text-secondary">Error: ${escapeHtml(err.message)}</p></div>`;
  }
}

SCREEN_RENDERERS.monthreview = renderMonthlyReview;

/* ----------------------------------------------------------
   History > Review: the month's saved review, or a button to do it
   ---------------------------------------------------------- */
function buildSavedReviewCard(key, all) {
  const r = all.find(e => e.id === reviewId(key)), div = document.createElement('div');
  const others = all.filter(e => e.type === 'monthreview' && e.doneAt).map(e => e.id.slice(7)).sort().reverse();
  div.className = 'card';
  const list = others.length > 1 || (others.length && others[0] !== key) ? `<div class="section-label mt-12">Saved reviews</div><div class="pill-group">${others.map(k =>
    `<button class="pill${k === key ? ' selected' : ''}" data-mr-month="${k}">${monthName(k).slice(0, 3)} ${k.slice(0, 4)}</button>`).join('')}</div>` : '';
  if (r?.doneAt) {
    const next = shiftMonth(key, 1), goals = monthGoalsFor(next), worth = monthWorth(key, all), tests = monthTests(key, all).filter(t => t.list.length);
    div.innerHTML = `<div class="card-title">Your ${monthName(key)} review</div>
      ${MONTH_QUESTIONS.map(q => r[q.key] ? `<div class="rv-saved"><span>${q.q}</span><b>${escapeHtml(r[q.key])}</b></div>` : '').join('')}
      ${monthGroupsHtml(r.summary || [])}
      ${goals.length ? `<div class="mr-group"><div class="section-label">Goals for ${monthName(next)}</div>${goals.map(g => `<div class="mr-line"><span>${escapeHtml(g.name)}</span></div>`).join('')}</div>` : ''}
      ${worth || tests.length ? `<div class="mr-group"><div class="section-label">Net worth and tests</div>${worth ? worthLine(worth) : ''}${tests.map(t =>
        `<div class="mr-line"><span>${t.label}</span><b class="mono">${t.list.map(x => x.text).join(' · ')}</b></div>`).join('')}</div>` : ''}
      <button class="btn btn-secondary btn-full mt-12" data-mr-open="${key}">Open review</button>${list}`;
  } else {
    div.innerHTML = `<div class="card-title">Monthly review</div>
      <p class="mr-empty">The month's numbers, three questions, next month's goals, net worth and tests.</p>
      <button class="btn btn-primary btn-full mt-12" data-mr-open="${key}">${r ? 'Carry on with' : 'Do'} the ${monthName(key)} review</button>${list}`;
  }
  return div;
}
