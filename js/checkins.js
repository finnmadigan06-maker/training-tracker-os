/* ============================================================
   DAILY CHECK-INS
   Alarm not snoozed: a yes / no each Mon to Fri, one entry a day
     { id: 'alarm-YYYY-MM-DD', type: 'alarm', date, ok }
   Night habit: a 90-day habit with a deadline that depends on the
     night. Answers sit on the habit goal: log { date: 'yes'|'no'|'out' }.
     'out' (planned night out, phone away on arriving home) is only
     green when that night is marked as a planned night out in the plan.
   ============================================================ */

/* ---------- Alarm ---------- */
const isWeekday = date => { const d = strToDate(date).getDay(); return d >= 1 && d <= 5; };
const alarmOn = (entries, date) => { const e = entries.find(x => x.type === 'alarm' && x.date === date); return e ? e.ok : null; };

/* Tapping the same answer again clears it */
async function setAlarm(date, ok) {
  const id = `alarm-${date}`, old = await getEntry(id);
  if (old && old.ok === ok) await deleteEntry(id); else await putEntry({ id, date, type: 'alarm', ok });
}

async function openAlarmSheet() {
  const today = todayStr(), monday = weekStartStr(today);
  const entries = await getEntriesByDateRange(monday, weekSundayStr(monday));
  const c = document.createElement('div');
  c.innerHTML = `<p class="text-secondary" style="font-size:13px;margin-bottom:8px;">Up on the first alarm, no snooze.</p>${weekDays(monday).slice(0, 5).map(d => {
    const v = alarmOn(entries, d);
    return `<div class="ci-row"><span>${fmtDate(d)}</span>${d > today ? '<i class="text-secondary">Not yet</i>' : ynHtml('alarm', d, v === null ? null : v ? 'yes' : 'no')}</div>`;
  }).join('')}`;
  openModal({ title: 'Alarm not snoozed', content: c });
  c.querySelectorAll('[data-ci=alarm]').forEach(b => b.addEventListener('click', async () => {
    await setAlarm(b.dataset.date, b.dataset.v === 'yes'); closeModal(); await openAlarmSheet(); refreshHomeIfVisible();
  }));
}

/* Yes / No buttons (and a third for a planned night out) */
function ynHtml(kind, date, cur, out = false) {
  return `<span class="ci-yn">${[['yes', 'Yes'], ['no', 'No'], ...(out ? [['out', '🌙 Night out']] : [])].map(([v, l]) =>
    `<button class="ci-btn${cur === v ? ` on ci-${v}` : ''}" data-ci="${kind}" data-date="${date}" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</span>`;
}

/* ---------- Night habit ---------- */
const nightOutPlanned = date => !!planDayRec(getPlan(weekStartStr(date)), date).out;

/* Sun to Thu one time, Fri and Sat another */
function habitDeadline(goal, date) {
  const d = strToDate(date).getDay();
  return fmtTime(d === 5 || d === 6 ? goal.deadline.weekend : goal.deadline.week);
}

/* The green days of any habit */
function habitDone(goal) {
  if (!goal.deadline) return new Set(goal.days || []);
  return new Set(Object.entries(goal.log || {}).filter(([d, v]) => v === 'yes' || (v === 'out' && nightOutPlanned(d))).map(([d]) => d));
}

function setHabitAnswer(id, date, v) {
  updateGoal(id, g => {
    g.log = { ...g.log };
    if (g.log[date] === v) delete g.log[date]; else g.log[date] = v;
  });
}

function openHabitNight(goal, date, after) {
  const cur = goal.log?.[date] || null, planned = nightOutPlanned(date), c = document.createElement('div');
  const opt = (v, label, sub, off) => `<button class="btn btn-secondary btn-full ci-opt${cur === v ? ` on ci-${v}` : ''}" data-v="${v}"${off ? ' disabled' : ''}><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</button>`;
  c.innerHTML = opt('yes', `Yes, by ${habitDeadline(goal, date)}`) + opt('no', 'No')
    + opt('out', 'Planned night out, phone away on arriving home', planned ? '' : 'Only for a night marked 🌙 in your weekly plan', !planned)
    + (cur ? '<button class="btn btn-ghost btn-full" data-v="">Clear answer</button>' : '');
  openModal({ title: `${escapeHtml(goal.name)} · ${fmtDate(date)}`, content: c });
  c.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => {
    setHabitAnswer(goal.id, date, b.dataset.v || cur);
    closeModal(); after();
  }));
}

/* ---------- Home ---------- */
/* Half a row, next to the Monsters. Weekdays only */
function alarmTickHtml(entries, today) {
  if (!isWeekday(today)) return '';
  const v = alarmOn(entries, today);
  return `<div class="tick ci-tick"><span>⏰ No snooze?</span>${ynHtml('alarm', today, v === null ? null : v ? 'yes' : 'no')}</div>`;
}

/* Last night first if it was never answered, else tonight */
function habitNightHtml(habit, today, streak) {
  const last = addDays(today, -1);
  const date = last >= habit.start && !habit.log?.[last] ? last : today;
  return `<div class="tick-row"><div class="tick ci-tick ci-habit"><button class="ci-name" data-habit-night="${date}">📵 ${date === today ? '' : '<b>Last night:</b> '}${escapeHtml(habit.name)} by ${habitDeadline(habit, date)}${streak ? ` <b class="mono">🔥${streak}</b>` : ''}</button>
    ${ynHtml('habit', date, habit.log?.[date] || null, nightOutPlanned(date))}</div></div>`;
}

function attachCheckins(body, habit, rerender) {
  body.querySelectorAll('[data-ci]').forEach(b => b.addEventListener('click', async () => {
    const { ci, date, v } = b.dataset;
    if (ci === 'alarm') await setAlarm(date, v === 'yes'); else setHabitAnswer(habit.id, date, v);
    rerender();
  }));
  body.querySelector('[data-habit-night]')?.addEventListener('click', e => openHabitNight(habit, e.currentTarget.dataset.habitNight, rerender));
}

/* ---------- The week's bars ---------- */
const CAL_BAND = 150, CAL_DAYS = 6;

/* Days within 150 kcal of that day's planned target. A past day outside it, or not logged, is a miss */
function caloriesOnPlan(plan, monday, week, today) {
  let hit = 0, missed = 0;
  weekDays(monday).filter(d => d <= today).forEach(d => {
    const es = week.filter(e => e.date === d), n = es.find(e => e.type === 'nutrition' && e.calories > 0);
    const target = dayTargets(plan, d, planDay(plan, d, es, today).dayType).calories;
    if (n && Math.abs(n.calories - target) <= CAL_BAND) hit++; else if (d < today) missed++;
  });
  return { hit, missed };
}

/* Finished days only (today would drag it down all day), except on a Monday */
function weekStepsAvg(week, monday, today) {
  const by = stepsByDate(week), past = Object.keys(by).filter(d => d < today);
  const days = past.length ? past : Object.keys(by).filter(d => d === today);
  return days.length ? Math.round(avg(days.map(d => by[d]))) : null;
}

/* Side income is on target with the full amount or at least one paid job */
const paidJobs = (entries, from, to) => entries.filter(e => e.type === 'income' && e.amount > 0 && e.date >= from && e.date <= to).length;
const sideIncomeOk = (entries, from, to) => moneySum('income', entries, from, to) >= CONFIG.targets.sideIncomeWeekly || paidJobs(entries, from, to) > 0;
