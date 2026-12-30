/* ============================================================
   HOME  --  one phone screen, no scrolling (Life OS brief section 5)
     1. Never-miss-twice flag (only when yesterday slipped)
     2. Today: planned session, steps / calories / protein against that
        day's plan, Monsters today, alarm and habit check-ins
     3. This week: alarm, calories on plan, steps, side income, sessions
     4. Strip: Bronco, bench 1RM, squat, emergency fund
     5. Countdown to the next goal
     6. Quick-log row
   ============================================================ */

/* ----------------------------------------------------------
   Never miss twice
   A day slipped if it had: calories 300+ over target, a planned
   session missed, or an unplanned drinks night. The flag shows
   today when yesterday slipped, so one clean day clears it.
   ---------------------------------------------------------- */
async function slipReasons(date) {
  const es  = await getEntriesByDate(date);
  const pd  = planDay(getPlan(weekStartStr(date)), date, es, todayStr());
  const out = [];
  const n = es.find(e => e.type === 'nutrition');
  const target = dayTargets(getPlan(weekStartStr(date)), date, pd.dayType).calories;
  if (n && n.calories > target + 300) out.push(`${n.calories - target} kcal over`);
  const missed = pd.items.filter(i => i.status === 'missed');
  if (missed.length) out.push(`missed ${missed.map(i => i.label).join(', ')}`);
  if (es.some(e => e.type === 'drink' && e.planned === false)) out.push('unplanned drinks night');
  return out;
}

async function neverMissTwice(today = todayStr()) {
  const yesterday = addDays(today, -1);
  const reasons = await slipReasons(yesterday);
  if (!reasons.length) return null;
  const twice = (await slipReasons(addDays(today, -2))).length > 0;
  return { reasons, twice };
}

/* ----------------------------------------------------------
   Numbers for the screen
   ---------------------------------------------------------- */
function wakeOk(time) {
  const t = CONFIG.targets;
  const [h, m] = t.wake.split(':').map(Number);
  const limit = h * 60 + m + (t.wakeGraceMin || 0);
  const [wh, wm] = time.split(':').map(Number);
  return wh * 60 + wm <= limit;
}

function avgKg(list) {
  const kg = list.filter(e => e.type === 'bodyweight' && e.kg > 0).map(e => e.kg);
  return kg.length ? kg.reduce((a, b) => a + b, 0) / kg.length : null;
}

/* Best value of a week-record field over the weeks starting in this month */
function monthBest(field, monthKey, pick = Math.max) {
  const weeks = loadWeeks();
  const vals = Object.keys(weeks).filter(m => m.slice(0, 7) === monthKey && typeof weeks[m][field] === 'number')
    .map(m => weeks[m][field]);
  return vals.length ? pick(...vals) : null;
}

function nextCountdown(today, fixtures = []) {
  const items = nextFixtures(fixtures, today);
  loadGoals().filter(g => g.kind === 'deadline' && g.scope !== 'month' && !g.archived && g.end >= today)
    .forEach(g => items.push({ label: g.name, date: g.end }));
  const t = weightTarget();
  if (!t.goal && t.weightBy >= today) items.push({ label: `${t.weightKg} kg`, date: t.weightBy });
  const season = CONFIG.phases.schedule.filter(p => p.phase === 'season' && p.start >= today)
    .sort((a, b) => a.start < b.start ? -1 : 1)[0];
  if (season) items.push({ label: 'League starts', date: season.start });
  items.sort((a, b) => a.date < b.date ? -1 : 1);
  return items[0] || null;
}

/* ----------------------------------------------------------
   Render
   ---------------------------------------------------------- */
const fmtInt = n => Math.round(n).toLocaleString('en-IE');
const clamp01 = v => Math.max(0, Math.min(1, v));

function kpiRow({ label, value, frac, tone, note, go }) {
  return `
    <div class="kpi${go ? ' kpi-link' : ''}"${go ? ` data-go="${go}" role="button" tabindex="0"` : ''}>
      <div class="kpi-top"><span class="kpi-label">${label}${go ? ' <span class="kpi-chev">›</span>' : ''}</span><span class="kpi-val mono">${value}</span></div>
      <div class="kpi-bar"><div class="kpi-fill tone-${tone}" style="width:${Math.round(clamp01(frac) * 100)}%;"></div></div>
      ${note ? `<div class="kpi-note">${note}</div>` : ''}
    </div>`;
}

function miniBar(label, cur, target, unit, goodWhenOver = true) {
  const frac = target ? cur / target : 0;
  const tone = cur === null ? 'none' : goodWhenOver ? (frac >= 1 ? 'good' : 'warn') : (frac <= 1 ? 'good' : 'bad');
  return `
    <div class="mini">
      <div class="mini-label">${label}</div>
      <div class="mini-val mono">${cur === null ? '--' : fmtInt(cur)}<span>/${fmtInt(target)}${unit}</span></div>
      <div class="kpi-bar"><div class="kpi-fill tone-${tone}" style="width:${Math.round(clamp01(frac || 0) * 100)}%;"></div></div>
    </div>`;
}

let _homeRecLight = null;
async function renderHome() {
  const body = document.getElementById('home-body');
  try {
    const today  = todayStr();
    const monday = weekStartStr(today);
    const last   = addWeeks(monday, -1);
    const t      = CONFIG.targets;
    const all    = await getEntriesByDateRange(last, weekSundayStr(monday));
    const week   = all.filter(e => e.date >= monday);
    const todayE = all.filter(e => e.date === today);
    const plan   = ensurePlan(monday);
    const pd     = planDay(plan, today, todayE, today);
    const flag   = await neverMissTwice(today);

    /* Today */
    const steps = todayE.find(e => e.type === 'steps' && typeof e.steps === 'number')?.steps ?? null;
    const nut   = todayE.find(e => e.type === 'nutrition');
    const dayT  = dayTargets(plan, today, pd.dayType);
    const cans  = cansOn(today), lateCan = cans.some(c => c.time > MONSTER_LATE);
    const night = todayE.find(e => e.type === 'sleep');
    const recLight = _homeRecLight = await loadRecoveryLight(today);
    const reviewWeek = reviewPromptWeek(), reviewMonth = await monthPromptKey(today);
    const rule = currentWeekRule();
    const nightH = sleepHoursOf(night);
    const sleepLine = night && (nightH !== null || night.restingHr || night.hrv) ? `
        <div class="home-sleep">😴 ${[
          nightH !== null ? `<b>${fmtHours(nightH)}</b> asleep` : '',
          night.wakeTime ? `up ${fmtTime(night.wakeTime)}` : '',
          night.efficiency ? `${night.efficiency}%` : '',
          night.restingHr ? `RHR ${night.restingHr}` : '',
          night.hrv ? `HRV ${Math.round(night.hrv)}` : '',
        ].filter(Boolean).join(' · ')}</div>` : '';
    const sessions = pd.items.length
      ? planItemsHtml(pd.items)
      : `<span class="plan-item plan-rest">${plan ? 'Rest day' : 'No plan yet'}</span>`;

    /* This week */
    const prog = plan ? planProgress(plan, monday, week, today) : { planned: 0, done: 0, missed: [] };
    const alarms = weekDays(monday).slice(0, 5).map(d => alarmOn(week, d));
    const alarmYes = alarms.filter(v => v === true).length;
    const cal = caloriesOnPlan(plan, monday, week, today);
    const stepAvg = weekStepsAvg(week, monday, today);
    const side = moneySum('income', all, monday, weekSundayStr(monday)), sideT = t.sideIncomeWeekly;
    const jobs = paidJobs(all, monday, weekSundayStr(monday)), sideOk = sideT > 0 && sideIncomeOk(all, monday, weekSundayStr(monday));

    /* This month */
    const monthKey = today.slice(0, 7);
    const bronco = monthBest('broncoSec', monthKey, Math.min);
    const tests  = await getEntriesByType('test');
    const bench  = testedBest('bench', tests);   /* all time, tested singles only: never an estimate */
    const squat  = bestSet(liftSets('squat', tests).filter(s => s.date.slice(0, 7) === monthKey))?.est;
    const fund   = moneySum('fund', await getEntriesByType('fund'));   /* running total */
    const target = { bronco: metricTarget('bronco'), bench: metricTarget('bench').value, squat: metricTarget('squat').value };
    const habit = activeHabit(today);
    const habitOn = habit && habit.start <= today ? evalHabit(habit, today) : null;

    const cd = nextCountdown(today, await getEntriesByType('fixture'));
    const d = strToDate(today);

    body.innerHTML = `
      ${flag ? `
        <div class="nmt-flag">
          <b>Yesterday slipped.</b> Today is a normal reset day: train, meal prep only, lights out on time.
          <div class="nmt-why">${flag.reasons.join(' · ')}${flag.twice ? ' · <b>2 days in a row</b>' : ''}</div>
        </div>` : ''}

      ${reviewWeek && reviewMonth ? '<div class="rv-both">' : ''}${reviewWeek ? `
        <button class="card rv-prompt" data-open-review="${reviewWeek}">
          <span class="rv-prompt-ico">📝</span>
          <span><b>Sunday review</b><br><span class="text-secondary">3 one-liners + plan next week</span></span>
          <span class="rv-prompt-go">›</span>
        </button>` : ''}
      ${reviewMonth ? `
        <button class="card rv-prompt" data-open-month="${reviewMonth}">
          <span class="rv-prompt-ico">🗓️</span>
          <span><b>${monthName(reviewMonth)} review</b><br><span class="text-secondary">The month's numbers + ${monthName(shiftMonth(reviewMonth, 1))} goals</span></span>
          <span class="rv-prompt-go">›</span>
        </button>` : ''}${reviewWeek && reviewMonth ? '</div>' : ''}
      ${rule ? `<div class="rv-rule">📌 <b>This week's rule:</b> ${escapeHtml(rule)}</div>` : ''}

      <div class="card home-card">
        <div class="home-head">
          <span class="home-title">Today</span>
          <span class="plan-type type-${pd.dayType}">${pd.dayType === 'hard' ? 'H' : 'L'}</span>
        </div>
        <div class="home-sessions">${sessions}</div>
        ${sleepLine}
        ${recoveryPillHtml(recLight)}
        <div class="mini-row">
          ${miniBar('Steps', steps, dayT.steps, '')}
          ${miniBar('Calories', nut ? nut.calories : null, dayT.calories, '', false)}
          ${miniBar('Protein', nut ? nut.protein : null, dayT.protein, 'g')}
        </div>
        <div class="tick-row">
          <button class="tick tick-cans${lateCan ? ' late' : ''}" data-cans>🥤 <b class="mono">${cans.length}</b> Monster${cans.length === 1 ? '' : 's'}${lateCan ? '<span class="cans-late">⚠ after 2pm</span>' : ''}</button>
          ${alarmTickHtml(week, today)}
          ${habitOn && !habit.deadline ? `<button class="tick tick-habit${habitOn.current.days.has(today) ? ' on' : ''}" data-tick="habit"><span>${habitOn.current.days.has(today) ? '✓' : '+'} ${escapeHtml(habit.name)}</span>${habitOn.streak ? `<b class="mono">${habitOn.streak}</b>` : ''}</button>` : ''}
        </div>
        ${habitOn && habit.deadline ? habitNightHtml(habit, today, habitOn.streak) : ''}
      </div>

      <div class="card home-card">
        <div class="home-title">This week</div>
        <div class="kpis">
          ${kpiRow({ go: 'alarm', label: 'Alarm not snoozed', value: `${alarmYes} / 5`, frac: alarmYes / 5, tone: alarms.includes(false) ? 'warn' : alarmYes ? 'good' : 'none' })}
          ${kpiRow({ label: `Calories on plan (${CAL_DAYS}+)`, value: `${cal.hit} / 7`, frac: cal.hit / CAL_DAYS, tone: cal.hit >= CAL_DAYS ? 'good' : cal.missed > 7 - CAL_DAYS ? 'bad' : cal.missed ? 'warn' : cal.hit ? 'good' : 'none' })}
          ${kpiRow({ label: 'Steps average', value: `${stepAvg === null ? '--' : fmtInt(stepAvg)} / ${fmtInt(t.steps)}`, frac: (stepAvg || 0) / t.steps, tone: stepAvg === null ? 'none' : stepAvg >= t.steps ? 'good' : 'warn' })}
          ${kpiRow({ go: 'money', label: `Side income${jobs ? ` · ${jobs} job${jobs === 1 ? '' : 's'}` : ''}`, value: `${eur(side)}${sideT > 0 ? ` / €${fmtInt(sideT)}` : ''}`, frac: sideOk ? 1 : sideT > 0 ? side / sideT : 0, tone: sideOk ? 'good' : side > 0 ? 'warn' : 'none' })}
          ${kpiRow({ go: 'training', label: 'Planned sessions', value: plan ? `${prog.done} / ${prog.planned}` : 'no plan',
            frac: prog.planned ? prog.done / prog.planned : 0, tone: prog.missed.length ? 'bad' : prog.done ? 'good' : 'none' })}
        </div>
      </div>

      <div class="card home-card month-strip" data-go="metrics" role="button" tabindex="0">
        <div><span>Bronco</span><b class="mono">${bronco ? fmtMmss(bronco) : '--'}</b><i>${target.bronco.goal ? 'goal' : 'beat'} ${fmtMmss(target.bronco.value)}</i></div>
        <div data-strip="bench"><span>Bench 1RM</span><b class="mono">${bench ? fmt1(bench.kg) : '--'}<small>/${fmt1(target.bench)}</small></b><i>${bench ? fmtDay(bench.date) : 'no single yet'}</i></div>
        <div><span>Squat</span><b class="mono">${squat ? fmt1(squat) : '--'}</b><i>${target.squat ? `est. / ${fmt1(target.squat)} kg` : squat ? 'est. 1RM' : 'no goal'}</i></div>
        <div data-go="money" role="button" tabindex="0"><span>Emerg. fund</span><b class="mono">${eur(Math.round(fund))}</b><i>/ €${fmtInt(t.fundGoal)}</i></div>
      </div>

      ${cd ? `<div class="countdown" data-countdown role="button" tabindex="0"><span>${escapeHtml(cd.label)} · ${fmtDate(cd.date)}</span><b class="mono">${daysDiff(today, cd.date)}</b><span>days</span></div>` : ''}

      <div class="quick-row">
        <button class="quick" data-quick="weight"><span>⚖️</span>Weight</button>
        <button class="quick" data-quick="monster"><span>🥤</span>Monster</button>
        <button class="quick" data-quick="session"><span>🏋️</span>Session</button>
        <button class="quick" data-quick="diet"><span>🍺</span>Drink/food</button>
        <button class="quick" data-quick="kcal"><span>🍽️</span>Calories</button>
      </div>`;

    document.getElementById('home-date').textContent = `${DAY_FULL[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
    attachHomeHandlers(body);
  } catch (err) {
    body.innerHTML = `<div class="card"><p class="text-secondary">Error: ${escapeHtml(err.message)}</p></div>`;
  }
}

/* Logging from another screen's popup lands back here */
function refreshHomeIfVisible() {
  const open = document.querySelector('.screen:not(.hidden)')?.dataset.screen;
  if (open === 'home') renderHome();
  else if (open === 'training') renderTraining();
  else if (open === 'body') renderBody();
}

/* ----------------------------------------------------------
   Quick log (2 taps or fewer where possible)
   ---------------------------------------------------------- */
function attachHomeHandlers(body) {
  const today = todayStr();

  body.querySelectorAll('[data-go]').forEach(el => el.addEventListener('click', e => {
    e.stopPropagation();   /* Money sits inside the Metrics strip */
    if (el.dataset.go === 'alarm') return openAlarmSheet();
    if (el.dataset.go === 'metrics') { _progView = 'metrics'; return showScreen('progress'); }
    showScreen(el.dataset.go);
  }));

  body.querySelector('[data-tick=habit]')?.addEventListener('click', () => { toggleHabitDay(activeHabit(today).id, today); renderHome(); });
  attachCheckins(body, activeHabit(today), renderHome);
  body.querySelector('[data-cans]').addEventListener('click', () => { _progView = 'monsters'; showScreen('progress'); });
  body.querySelector('[data-open-review]')?.addEventListener('click', e => openSundayReview(e.currentTarget.dataset.openReview));
  body.querySelector('[data-open-month]')?.addEventListener('click', e => openMonthlyReview(e.currentTarget.dataset.openMonth));
  body.querySelector('[data-countdown]')?.addEventListener('click', () => openYear());
  body.querySelector('[data-recovery]')?.addEventListener('click', () => openRecoverySheet(_homeRecLight));
  body.querySelectorAll('[data-quick]').forEach(b => b.addEventListener('click', () => {
    _selectedDate = today;   /* quick log is always for today */
    ({ weight: quickWeight, monster: quickMonster, session: quickSession, diet: quickDiet, kcal: quickKcal })[b.dataset.quick]();
  }));
}

function quickNumberModal({ title, fields, onSave }) {
  const c = document.createElement('div');
  c.innerHTML = fields.map(f => `
    <label class="form-label" style="display:block;margin-top:8px;">${f.label}</label>
    <input type="text" inputmode="${f.mode || 'decimal'}" autocomplete="off" class="input-field mono" id="q-${f.id}"
      placeholder="${f.placeholder || ''}" value="${f.value ?? ''}" style="width:100%;">`).join('') +
    '<button class="btn btn-primary btn-full mt-12" id="q-save">Save</button>';
  openModal({ title, content: c });
  const first = c.querySelector('input'); setTimeout(() => first?.focus(), 50);
  const go = () => onSave(Object.fromEntries(fields.map(f => [f.id, c.querySelector(`#q-${f.id}`).value.trim()])));
  c.querySelector('#q-save').addEventListener('click', go);
  c.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') go(); }));
}

function quickWeight() {
  quickNumberModal({ title: 'Morning weight', fields: [{ id: 'kg', label: 'kg', placeholder: '73.9' }],
    onSave: async v => {
      const kg = parseFloat(v.kg.replace(',', '.'));
      if (!kg || kg < 20 || kg > 300) return showToast('Enter a valid weight.', 'error');
      await addEntry({ date: todayStr(), type: 'bodyweight', kg: Math.round(kg * 10) / 10 });
      closeModal(); showToast(`${kg} kg saved.`); refreshHomeIfVisible();
    } });
}

function quickMonster() {
  const time = nowHHMM();
  addCan(todayStr(), time);
  const p = monsterPace();
  showToast(`Can logged at ${fmtTime(time)} (${time > MONSTER_LATE ? 'after' : 'before'} 2pm). ${p.cans} / ${p.target} this week.`);
  renderHome();
}

/* Today's planned sessions first, then everything else */
function quickSession() {
  const today = todayStr();
  const planned = [...new Set(planDayRec(getPlan(weekStartStr(today)), today).s.map(itemKey))];
  /* Planned sessions that can be done in more than one way */
  const either = { clubOrCond: ['footballTraining', 'hurlingTraining', 'conditioning'], aerobic: ['cardioEasy', 'run'] };
  const open = key => {
    closeModal();
    if (either[key]) {
      const p = document.createElement('div');
      p.innerHTML = `<div class="pill-group">${either[key].map(k => btn(k)).join('')}</div>`;
      openModal({ title: PLAN_TYPES[key].label, content: p });
      return p.querySelectorAll('[data-qs]').forEach(b => b.addEventListener('click', () => open(b.dataset.qs)));
    }
    if (key === 'mobility') return quickMobility();
    if (['fullBody', 'accessory', 'abs'].includes(key)) return openGymModal(key);
    if (key === 'cardioEasy' || key === 'cardioHard') return openActivityModal('gymCardio');
    if (key === 'padelLight' || key === 'padelHeavy') return openActivityModal('padel');
    openActivityModal(key);
  };
  const btn = (k, star) => `<button class="pill" data-qs="${k}">${star ? '★ ' : ''}${PLAN_TYPES[k].label}</button>`;
  const others = Object.keys(PLAN_TYPES).filter(k => !planned.includes(k) && !either[k]);
  const c = document.createElement('div');
  c.innerHTML = `
    ${planned.length ? `<div class="section-label">Planned today</div><div class="pill-group" style="margin-bottom:12px;">${planned.map(k => btn(k, true)).join('')}</div>` : ''}
    <div class="section-label">Other</div><div class="pill-group">${others.map(k => btn(k)).join('')}</div>`;
  openModal({ title: 'Log a session', content: c });
  c.querySelectorAll('[data-qs]').forEach(b => b.addEventListener('click', () => open(b.dataset.qs)));
}

/* Adds to today's stretch minutes on the Log tab */
function quickMobility() {
  quickNumberModal({ title: 'Mobility', fields: [{ id: 'min', label: 'Minutes', mode: 'numeric', value: '15' }],
    onSave: async v => {
      const min = parseInt(v.min), today = todayStr();
      if (!(min > 0 && min <= 180)) return showToast('Enter the minutes.', 'error');
      const rec = (await getEntriesByDate(today)).find(e => e.type === 'recovery');
      if (rec) await putEntry({ ...rec, stretchMin: (rec.stretchMin || 0) + min });
      else await addEntry({ date: today, type: 'recovery', saunaMin: 0, coldSessions: 0, stretchMin: min });
      closeModal(); showToast(`${min} min mobility logged.`); refreshHomeIfVisible();
    } });
}

function quickDiet() {
  let planned = false;
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="pill-group" style="margin-bottom:12px;">
      <button class="pill" data-qp="1">Planned</button><button class="pill selected" data-qp="0">Unplanned</button>
    </div>
    <div class="section-label">Drinks</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">${['light', 'medium', 'heavy'].map(l => {
      const cfg = CONFIG.drinks.levels[l];
      return `<button class="tile" data-qd="${l}" style="text-align:center;align-items:center;"><div class="tile-label">${cfg.label}</div><div class="tile-sub">${cfg.points} pts</div></button>`; }).join('')}</div>
    <div class="section-label">Takeaway</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">${['heavy', 'medium', 'light'].map(tr => {
      const cfg = CONFIG.takeaway.tiers[tr];
      return `<button class="tile" data-qt="${tr}" style="text-align:center;align-items:center;"><div class="tile-label">${cfg.label}</div><div class="tile-sub">${cfg.points} pt${cfg.points > 1 ? 's' : ''}</div></button>`; }).join('')}</div>
    <p class="form-sublabel" style="margin-top:10px;">Named takeaways and desserts are on the Log tab.</p>`;
  openModal({ title: 'Drinks or takeaway', content: c });
  c.querySelectorAll('[data-qp]').forEach(b => b.addEventListener('click', () => {
    planned = b.dataset.qp === '1';
    c.querySelectorAll('[data-qp]').forEach(x => x.classList.toggle('selected', x === b));
  }));
  c.querySelectorAll('[data-qd]').forEach(b => b.addEventListener('click', async () => {
    _dietPlanned = planned;
    await setDrinkEntry(todayStr(), b.dataset.qd);
    closeModal(); showToast(`Drinks (${b.dataset.qd}, ${planned ? 'planned' : 'unplanned'}) logged.`); renderHome();
  }));
  c.querySelectorAll('[data-qt]').forEach(b => b.addEventListener('click', async () => {
    const tier = b.dataset.qt;
    await addEntry({ date: todayStr(), type: 'takeaway', name: `Takeaway (${tier})`, tier,
      points: CONFIG.takeaway.tiers[tier].points, planned });
    closeModal(); showToast(`Takeaway (${tier}, ${planned ? 'planned' : 'unplanned'}) logged.`); renderHome();
  }));
}

async function quickKcal() {
  const today = todayStr();
  const n = (await getEntriesByDateAndType(today, 'nutrition'))[0];
  quickNumberModal({ title: "Tonight's calories + protein", fields: [
      { id: 'cal', label: 'Calories (kcal)', mode: 'numeric', placeholder: '2400', value: n?.calories },
      { id: 'pro', label: 'Protein (g)', mode: 'numeric', placeholder: '160', value: n?.protein }],
    onSave: async v => {
      const cal = parseSteps(v.cal), pro = parseSteps(v.pro);
      if (cal === null || cal < 300 || cal > 10000) return showToast('Enter calories (kcal).', 'error');
      if (pro === null || pro > 600) return showToast('Enter protein in grams.', 'error');
      await saveTypedNutrition(today, cal, pro);
      closeModal(); showToast(`${cal.toLocaleString('en-IE')} kcal, ${pro} g saved.`); renderHome();
    } });
}

SCREEN_RENDERERS.home = renderHome;
