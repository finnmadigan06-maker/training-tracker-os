/* ============================================================
   GOALS ENGINE
   Goal definitions live in localStorage ("tt_goals"). Progress
   is never stored: it is worked out from raw logs every time,
   so editing or deleting an entry always flows through.

   Goal shape:
     { id, name, kind: 'weekly'|'monthly'|'yearly'|'deadline',
       metric: { key, sessionTypes?, hours?, direction? },
       target, start, end?, archived?, archivedOn?, manualLog?: [{date, delta}],
       scope?: 'season'|'month'|'habit' (none = your other goals) }

   scope 'season': kind 'deadline' + seasonId, levels {floor, target, stretch}
     (target is also goal.target) and obstacle {when, then}
   scope 'month':  kind 'deadline' over one calendar month, + month 'YYYY-MM'
   scope 'habit':  kind 'habit', 90 days from start, days: ['YYYY-MM-DD'] ticked,
     or with deadline {week, weekend}: log {date: answer}, see checkins.js

   metric 'checklist': items [{ id, name, sub?, booked?, bookedOn?, met? }] on the goal
   metric 'linked':    another goal's checklist, { goal: id, met: 3, booked: 2 }
   metric 'done':      a yes / no goal, doneOn on the goal
   scope 'month' also has parent: the season goal it feeds (see goalParent)
   levelNotes {floor, target, stretch}, bonus: extra words shown on the card
   ============================================================ */

const GOAL_KINDS = {
  weekly:   { label: 'Weekly',   unit: 'week'  },
  monthly:  { label: 'Monthly',  unit: 'month' },
  yearly:   { label: 'Yearly',   unit: 'year'  },
  deadline: { label: 'Deadline', unit: null    },
};

/* Session types: count(e) = how many sessions this entry adds */
const isSub = (...subs) => e => e.type === 'training' && subs.includes(e.subtype) ? 1 : 0;
const isGym = t => e => e.type === 'training' && e.subtype === 'gym' && e.gymType === t ? 1 : 0;
const SESSION_TYPES = {
  fullBody:      { label: 'Full body',  count: isGym('fullBody') },
  accessory:     { label: 'Accessory',  count: isGym('accessory') },
  abs:           { label: 'Abs',        count: isGym('abs') },
  pitchTraining: { label: 'Football/Hurling training', count: isSub('footballTraining', 'hurlingTraining') },
  matches:       { label: 'Matches',    count: isSub('footballMatch', 'hurlingMatch') },
  run:           { label: 'Run',        count: isSub('run') },
  conditioning:  { label: 'Conditioning', count: isSub('conditioning') },
  gymCardio:     { label: 'Gym cardio', count: isSub('gymCardio') },
  padel:         { label: 'Padel/Tennis', count: isSub('padel') },
  golf:          { label: 'Golf',       count: isSub('golf') },
  wallBall:      { label: 'Wall ball',  count: isSub('wallBall') },
  sauna:         { label: 'Sauna',      count: e => e.type === 'recovery' && e.saunaMin > 0 ? 1 : 0 },
  cold:          { label: 'Cold water', count: e => e.type === 'recovery' ? (e.coldSessions || 0) : 0 },
  stretch:       { label: 'Stretching', count: e => e.type === 'recovery' && e.stretchMin > 0 ? 1 : 0 },
};

/* mode: count = cumulative, more is better; limit = at most X;
         level = an average or weight compared to the target */
const sumBy = (es, f) => es.reduce((s, e) => s + f(e), 0);
const avgOrNull = arr => arr.length ? avg(arr) : null;
const GOAL_METRICS = {
  'weight':           { group: 'Weight', label: 'Weight (weekly average)', unit: 'kg', mode: 'level' },
  'sessions':         { group: 'Sessions', label: 'Session count', unit: 'sessions', mode: 'count', whole: true },
  'total:cardioMin':  { group: 'Totals', label: 'Cardio minutes', unit: 'min', mode: 'count',
                        value: es => weekCardioMinutes(es) },
  'total:kmRun':      { group: 'Totals', label: 'Km run', unit: 'km', mode: 'count',
                        value: es => round1(sumBy(es, e => e.subtype === 'run' ? (e.km || 0) : 0)) },
  'total:load':       { group: 'Totals', label: 'Total load', unit: 'load', mode: 'count',
                        value: es => weekTotalLoad(es) },
  'total:saunaMin':   { group: 'Totals', label: 'Sauna minutes', unit: 'min', mode: 'count',
                        value: es => sumBy(es, e => e.type === 'recovery' ? (e.saunaMin || 0) : 0) },
  'total:stretchMin': { group: 'Totals', label: 'Stretch minutes', unit: 'min', mode: 'count',
                        value: es => sumBy(es, e => e.type === 'recovery' ? (e.stretchMin || 0) : 0) },
  'total:steps':      { group: 'Totals', label: 'Steps', unit: 'steps', mode: 'count', whole: true,
                        value: es => sumBy(Object.values(stepsByDate(es)), s => s) },
  'total:income':     { group: 'Money', label: 'Side income', unit: '', mode: 'count' },
  'total:fund':       { group: 'Money', label: 'Saved to emergency fund', unit: '', mode: 'count' },
  'avg:steps':        { group: 'Averages', label: 'Avg daily steps', unit: 'steps', mode: 'level', whole: true,
                        value: es => { const v = avgOrNull(Object.values(stepsByDate(es))); return v === null ? null : Math.round(v); } },
  'avg:bedHours':     { group: 'Averages', label: 'Avg hours asleep', unit: 'h', mode: 'level',
                        value: es => avgOrNull(es.map(sleepHoursOf).filter(h => h !== null)) },
  'avg:efficiency':   { group: 'Averages', label: 'Avg sleep efficiency', unit: '%', mode: 'level',
                        value: es => avgOrNull(es.filter(e => e.type === 'sleep' && e.efficiency > 0).map(e => e.efficiency)) },
  'avg:wake':         { group: 'Averages', label: 'Avg wake feeling (before Fitbit)', unit: '/ 5', mode: 'level',
                        value: es => avgOrNull(es.filter(e => e.type === 'sleep' && e.wakeFeeling > 0).map(e => e.wakeFeeling)) },
  'nights':           { group: 'Sleep', label: 'Nights asleep at least X hours', unit: 'nights', mode: 'count', whole: true },
  'limit:takeaway':   { group: 'Limits', label: 'Takeaway Damage (at most)', unit: 'pts', mode: 'limit', whole: true,
                        value: es => weekTakeawayDamage(es) },
  'limit:drinks':     { group: 'Limits', label: 'Drinks points (at most)', unit: 'pts', mode: 'limit', whole: true,
                        value: es => weekDrinksPoints(es) },
  'limit:monsters':   { group: 'Limits', label: 'Monsters per week (at most)', unit: 'cans', mode: 'limit', whole: true },
  ...Object.fromEntries(Object.entries(METRICS).map(([k, m]) => [`test:${k}`,
    { group: 'Tests, lifts and skills', label: m.label, get unit() { return m.unit; }, mode: 'test', lower: !!m.lower }])),
  'checklist':        { group: 'Checklists', label: 'Checklist (tick off with a date)', unit: 'met', mode: 'count', whole: true },
  'linked':           { group: 'Checklists', label: 'Part of another checklist', unit: '', mode: 'count', whole: true },
  'done':             { group: 'Checklists', label: 'Yes / no (tick when done)', unit: '', mode: 'count', whole: true },
  'manual':           { group: 'Manual', label: 'Manual count (+1 / -1)', unit: '', mode: 'count', whole: true },
};

/* ----------------------------------------------------------
   Date helpers
   ---------------------------------------------------------- */
function addDays(dateStr, n) {
  const d = strToDate(dateStr);
  d.setDate(d.getDate() + n);
  return dateToStr(d);
}
const minDate = (a, b) => a < b ? a : b;
const maxDate = (a, b) => a > b ? a : b;
function fmtDay(dateStr) {
  const d = strToDate(dateStr);
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}
function endOfMonth(dateStr) {
  const d = strToDate(dateStr);
  return dateToStr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/* The weekly / monthly / yearly period containing dateStr */
function periodBounds(kind, dateStr) {
  const d = strToDate(dateStr);
  if (kind === 'weekly') {
    const from = weekStartStr(dateStr);
    return { from, to: addDays(from, 6), label: fmtDay(from) };
  }
  if (kind === 'monthly') {
    const from = dateToStr(new Date(d.getFullYear(), d.getMonth(), 1));
    return { from, to: endOfMonth(from), label: `${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}` };
  }
  return { from: `${d.getFullYear()}-01-01`, to: `${d.getFullYear()}-12-31`, label: String(d.getFullYear()) };
}

/* ----------------------------------------------------------
   Formatting
   ---------------------------------------------------------- */
function goalMetric(goal) { return GOAL_METRICS[goal.metric.key]; }

function fmtGoalValue(goal, v) {
  if (v === null || v === undefined) return '--';
  const k = goal.metric.key;
  if (k.startsWith('test:')) return METRICS[k.slice(5)].fmt(v);
  if (k === 'total:income' || k === 'total:fund') return eur(v);
  if (k === 'avg:bedHours') return fmtHours(v);
  if (k === 'avg:steps' || k === 'total:steps') return Math.round(v).toLocaleString('en-IE');
  if (k === 'weight') return v.toFixed(1);
  return v % 1 === 0 ? String(v) : v.toFixed(1);
}

function fmtPace(v) {
  if (Math.abs(v) >= 100) return Math.round(v).toLocaleString('en-IE');
  return v % 1 === 0 ? String(v) : v.toFixed(1);
}

/* A pace, with its euro sign for money goals */
const goalPace = (goal, v) => ['total:income', 'total:fund'].includes(goal.metric.key) ? eur(Math.round(v)) : fmtPace(round1(v));

function goalUnit(goal) {
  const u = goalMetric(goal).unit;
  return u ? ` ${u}` : '';
}

/* One-line description: what is tracked and how */
function describeGoal(goal) {
  if (goal.kind === 'habit') return `Daily habit · ${fmtDay(goal.start)} to ${fmtDay(goal.end)} ${strToDate(goal.end).getFullYear()}`;
  const m = goalMetric(goal);
  let what = m.label;
  if (goal.metric.key === 'sessions') {
    what = (goal.metric.sessionTypes || []).map(t => SESSION_TYPES[t]?.label).filter(Boolean).join(' + ');
  } else if (goal.metric.key === 'nights') {
    what = `Nights with ${goal.metric.hours}h+ in bed`;
  } else if (goal.metric.key === 'weight') {
    what = `Weight ${goal.metric.direction === 'up' ? 'up' : 'down'} to ${goal.target} kg`;
  }
  const when = goal.kind === 'deadline'
    ? `${fmtDay(goal.start)} to ${fmtDay(goal.end)} ${strToDate(goal.end).getFullYear()}`
    : GOAL_KINDS[goal.kind].label;
  return `${what} · ${when}`;
}

/* ----------------------------------------------------------
   Raw value of a goal's metric over [from, to]
   ---------------------------------------------------------- */
function goalValue(goal, entries, from, to) {
  const k  = goal.metric.key;
  if (k === 'manual') {
    return sumBy((goal.manualLog || []).filter(l => l.date >= from && l.date <= to), l => l.delta);
  }
  if (k === 'checklist') return checklistMet(goal.items, from, to);
  if (k === 'linked') { const l = linkedCounts(goal, from, to); return l.met + l.booked; }
  if (k === 'done') return goal.doneOn && goal.doneOn <= to ? 1 : 0;
  if (k === 'limit:monsters') return monsterCount(from, to);   /* kept outside the entries store */
  if (k === 'total:income' || k === 'total:fund') return moneySum(k.slice(6), entries, from, to);
  const es = entriesBetween(entries, from, to);
  if (k === 'weight') {
    return avgOrNull(es.filter(e => e.type === 'bodyweight').map(e => e.kg));
  }
  if (k === 'sessions') {
    const types = (goal.metric.sessionTypes || []).map(t => SESSION_TYPES[t]).filter(Boolean);
    return sumBy(es, e => sumBy(types, t => t.count(e)));
  }
  if (k === 'nights') {
    return es.filter(e => e.type === 'sleep' && (sleepHoursOf(e) ?? 0) >= goal.metric.hours).length;
  }
  return GOAL_METRICS[k].value(es);
}

const checklistMet = (items, from, to) => (items || []).filter(i => i.met && i.met >= from && i.met <= to).length;

/* "3 met, plus 2 more booked": extra people met count as booked too */
function linkedCounts(goal, from, to) {
  const need = goal.metric, items = loadGoals().find(g => g.id === need.goal)?.items || [];
  const met = checklistMet(items, from, to);
  const booked = items.filter(i => i.booked && (i.bookedOn || i.booked) <= to && !(i.met && i.met <= to)).length;
  return { met: Math.min(need.met, met), booked: Math.min(need.booked, booked + Math.max(0, met - need.met)), needMet: need.met, needBooked: need.booked };
}

/* Weekly weight averages, oldest first: [{ monday, avg, count }] */
function weeklyWeightAverages(entries) {
  const byWeek = {};
  entries.filter(e => e.type === 'bodyweight' && typeof e.kg === 'number').forEach(e => {
    const m = weekStartStr(e.date);
    (byWeek[m] = byWeek[m] || []).push(e.kg);
  });
  return Object.keys(byWeek).sort().map(m => ({ monday: m, avg: round2(avg(byWeek[m])), count: byWeek[m].length }));
}

/* ----------------------------------------------------------
   Evaluate a goal over one window [from, to] as of today.
   Status: done | on | slight | behind | missed | pending
   "slight" = within 10% of straight-line pace.
   ---------------------------------------------------------- */
const SLIGHT = 0.9;

function evalWindow(goal, entries, from, to, today, opts = {}) {
  const m        = goalMetric(goal);
  const T        = goal.target;
  const asOf     = minDate(today, to);
  const total    = daysDiff(from, to) + 1;
  const elapsed  = today < from ? 0 : Math.min(total, daysDiff(from, asOf) + 1);
  const frac     = elapsed / total;
  const ended    = today > to;
  const daysLeft = ended ? 0 : daysDiff(maxDate(today, from), to) + 1;
  const weeksLeft = Math.max(daysLeft, 1) / 7;
  const weeksIn   = Math.max(elapsed, 1) / 7;
  const unit = goalUnit(goal);
  const fv   = v => fmtGoalValue(goal, v);
  const base = { from, to, ended, daysLeft, total, elapsed, frac };

  if (goal.metric.key === 'done') {   /* yes / no: no pace to judge */
    const v = goalValue(goal, entries, from, asOf), r = { ...base, value: v, text: v ? 'Done' : 'Not done yet', bar: v, milestoneGoal: true };
    return v ? { ...r, status: 'done', line: `Done on ${fmtDay(goal.doneOn)}` } : ended ? { ...r, status: 'missed', line: 'Missed' }
      : elapsed === 0 ? { ...r, status: 'pending', line: `Starts ${fmtDay(from)}` } : { ...r, status: 'open', line: `By ${fmtDay(to)}` };
  }
  if (m.mode === 'test') return evalTest(goal, entries, base, today);

  /* Weight with a deadline: progress from the start weight to the target */
  if (goal.metric.key === 'weight' && opts.progress) {
    return evalWeightProgress(goal, entries, base, today);
  }

  if (m.mode === 'count') {
    const v = goalValue(goal, entries, from, asOf);
    const text = `${fv(v)} / ${fv(T)}${unit}`;
    const r = { ...base, value: v, text, bar: Math.min(1, Math.max(0, v / T)) };
    const remaining = T - v;
    r.needPerWeek   = remaining / weeksLeft;
    r.actualPerWeek = v / weeksIn;
    if (v >= T)            return { ...r, status: 'done',    line: `${text}. Done` };
    if (ended)             return { ...r, status: 'missed',  line: `Finished ${text}. Missed` };
    if (elapsed === 0)     return { ...r, status: 'pending', line: `${text}. Starts ${fmtDay(from)}` };
    const ratio = v / (T * frac);
    const status = ratio >= 1 ? 'on' : ratio >= SLIGHT ? 'slight' : 'behind';
    const need = daysLeft <= 7
      ? `${fv(round1(remaining))} more by ${fmtDay(to)}`
      : `${goalPace(goal, r.needPerWeek)} a week from now`;
    const line = status === 'on'
      ? `${text}. You need ${daysLeft <= 7 ? need : `${goalPace(goal, r.needPerWeek)} this week`}. On track so far`
      : status === 'slight'
        ? `${text}. You need ${need}. Slightly behind`
        : `${text}. Behind: you need ${need} to make it`;
    return { ...r, status, line };
  }

  if (m.mode === 'limit') {
    const v = goalValue(goal, entries, from, asOf);
    const text = `${fv(v)} / ${fv(T)}${unit} max`;
    const r = { ...base, value: v, text, bar: Math.min(1, v / T), limit: true };
    r.needPerWeek   = Math.max(0, T - v) / weeksLeft;   /* allowed from now */
    r.actualPerWeek = v / weeksIn;
    if (v > T)         return { ...r, status: ended ? 'missed' : 'behind', line: `${text}. Over the limit` };
    if (ended)         return { ...r, status: 'done',    line: `${text}. Kept under` };
    if (elapsed === 0) return { ...r, status: 'pending', line: `${text}. Starts ${fmtDay(from)}` };
    const allowed = T * frac;
    const status = v <= allowed ? 'on' : v <= allowed / SLIGHT ? 'slight' : 'behind';
    const keep = daysLeft <= 7
      ? `no more than ${fv(T - v)} by ${fmtDay(to)}`
      : `${fmtPace(round1(r.needPerWeek))} a week from now`;
    const tail = { on: 'On track so far', slight: 'Slightly behind', behind: 'Behind' }[status];
    return { ...r, status, line: `${text}. Keep to ${keep}. ${tail}` };
  }

  /* level: an average (or weight) compared to the target */
  const v = goalValue(goal, entries, from, asOf);
  const lower = goal.metric.key === 'weight' && goal.metric.direction !== 'up';
  const text = `${fv(v)}${unit} (target ${fv(T)})`;
  const r = { ...base, value: v, text, level: true };
  if (v === null) {
    return { ...r, text: `-- (target ${fv(T)}${unit})`, bar: 0,
      status: ended ? 'missed' : 'pending', line: ended ? 'No data logged. Missed' : 'No data yet' };
  }
  r.bar = Math.min(1, lower ? T / v : v / T);
  const meets = lower ? v <= T : v >= T;
  if (ended) return { ...r, status: meets ? 'done' : 'missed', line: `${text}. ${meets ? 'Done' : 'Missed'}` };
  /* Weight: within 0.5 kg counts as slightly behind; other levels within 10% */
  const close = goal.metric.key === 'weight' ? Math.abs(v - T) <= 0.5 : (lower ? v <= T / SLIGHT : v >= T * SLIGHT);
  const status = meets ? 'on' : close ? 'slight' : 'behind';
  return { ...r, status,
    line: `So far ${text}. ${{ on: 'On track', slight: 'Slightly behind', behind: 'Behind' }[status]}` };
}

/* Start weight: weekly average of the start week, else the latest before
   it, else the first after. Current: the latest weekly average. */
function evalWeightProgress(goal, entries, base, today) {
  const T     = goal.target;
  const down  = goal.metric.direction !== 'up';
  const weeks = weeklyWeightAverages(entries.filter(e => e.date <= minDate(today, base.to)));
  const startMon = weekStartStr(base.from);
  const startWk  = weeks.find(w => w.monday === startMon)
    || [...weeks].reverse().find(w => w.monday < startMon)
    || weeks.find(w => w.monday > startMon);
  const cur = weeks[weeks.length - 1];
  const r = { ...base, weight: true };
  if (!startWk || !cur) {
    return { ...r, value: null, bar: 0, text: `-- (target ${T.toFixed(1)} kg)`,
      status: base.ended ? 'missed' : 'pending', line: 'No weigh-ins yet' };
  }
  const s = startWk.avg, c = cur.avg, dir = down ? -1 : 1;
  const goalAmt = (T - s) * dir;
  const doneAmt = (c - s) * dir;
  const text = `${c.toFixed(1)} kg now (start ${s.toFixed(1)}, target ${T.toFixed(1)})`;
  Object.assign(r, { value: c, start: s, text,
    bar: goalAmt > 0 ? Math.min(1, Math.max(0, doneAmt / goalAmt)) : 1,
    needPerWeek:   (T - c) / (Math.max(base.daysLeft, 1) / 7),
    actualPerWeek: (c - s) / (Math.max(base.elapsed, 1) / 7) });
  const reached = down ? c <= T : c >= T;
  if (reached)          return { ...r, status: 'done',   line: `${text}. Done` };
  if (base.ended)       return { ...r, status: 'missed', line: `Finished at ${c.toFixed(1)} kg. Missed` };
  if (base.elapsed === 0) return { ...r, status: 'pending', line: `${text}. Starts ${fmtDay(base.from)}` };
  const expected = goalAmt * base.frac;
  const ratio = expected > 0 ? doneAmt / expected : 1;
  const status = ratio >= 1 ? 'on' : ratio >= SLIGHT ? 'slight' : 'behind';
  const need = `${r.needPerWeek > 0 ? '+' : ''}${r.needPerWeek.toFixed(2)} kg a week`;
  r.line = status === 'on' ? `${text}. You need ${need}. On track so far`
    : status === 'slight' ? `${text}. You need ${need}. Slightly behind`
    : `${text}. Behind: you need ${need} from now to make it`;
  r.status = status;
  /* Too-fast warning (same limit as the Cut Body slice) */
  if (down && -r.needPerWeek > CONFIG.bodyScore.cut.lossMax) {
    r.warning = 'Pace too fast, risk of losing strength. Consider a later date.';
  }
  return r;
}

/* Tests, lifts and skills: the best result inside the window counts.
   Start = the last result before the window (or the first one in it).
   Pace is judged on the day of the latest test, not today, so a gap
   between tests doesn't count against you. */
function evalTest(goal, entries, base, today) {
  const key = goal.metric.key.slice(5), m = METRICS[key], T = goal.target;
  const f = m.fmt, dir = m.lower ? -1 : 1;
  const u = m.unit ? ` ${m.unit}` : '';
  const asOf = minDate(today, base.to);
  const res  = metricResults(key, entries).filter(r => r.date <= asOf);
  const isIn = r => (r.weekOnly ? addDays(r.date, 6) : r.date) >= base.from;
  const inWin = res.filter(isIn), before = res.filter(r => !isIn(r));
  const r = { ...base, test: true, value: null, bar: 0 };
  const prior = before.length ? before[before.length - 1].value : m.prior ? m.prior() : null;

  if (!inWin.length) {
    r.text = `-- (target ${f(T)}${u})`;
    const was = prior !== null ? `Starting from ${f(prior)}${u}, target ${f(T)}. ` : `Target ${f(T)}${u}. `;
    if (base.ended)         return { ...r, status: 'missed',   line: 'No result logged. Missed' };
    if (base.elapsed === 0) return { ...r, status: 'pending',  line: `${was}Starts ${fmtDay(base.from)}` };
    return { ...r, status: 'noresult', line: `${was}Log one to see your pace` };
  }

  const best  = inWin.reduce((b, x) => (x.value - b) * dir > 0 ? x.value : b, inWin[0].value);
  const start = prior ?? inWin[0].value;
  const startDate = prior !== null ? base.from : maxDate(inWin[0].date, base.from);
  const last  = maxDate(inWin[inWin.length - 1].date, startDate);
  const goalAmt = (T - start) * dir, doneAmt = (best - start) * dir;
  const text = `Best ${f(best)}${u} (start ${f(start)}, target ${f(T)})`;
  Object.assign(r, { value: best, start, text, bar: goalAmt > 0 ? Math.min(1, Math.max(0, doneAmt / goalAmt)) : 0 });

  if ((best - T) * dir >= 0) return { ...r, bar: 1, status: 'done', line: `${text}. Done` };
  if (base.ended)            return { ...r, status: 'missed', line: `${text}. Missed` };
  if (prior === null && inWin.length === 1) {
    return { ...r, status: 'baseline', line: `First result ${f(best)}${u}, target ${f(T)}. Pace shows after the next one` };
  }

  const span  = Math.max(1, daysDiff(startDate, base.to));
  const spent = Math.max(1, daysDiff(startDate, last));
  const ratio = goalAmt > 0 ? doneAmt / (goalAmt * Math.min(1, spent / span)) : 0;
  const status = ratio >= 1 ? 'on' : ratio >= SLIGHT ? 'slight' : 'behind';
  let proj = '';
  if (spent >= 14 && doneAmt > 0) {
    const p = Math.max(0, Math.min(m.max, start + (best - start) * span / spent));
    proj = `. At this rate: ${f(p)}${u} by ${fmtDay(base.to)}`;
  }
  return { ...r, status, line: `${text}${proj}. ${{ on: 'On track', slight: 'Slightly behind', behind: 'Behind' }[status]}` };
}

/* ----------------------------------------------------------
   Season goals: floor / target / stretch
   ---------------------------------------------------------- */
const GOAL_LEVELS = [['floor', 'Floor'], ['target', 'Target'], ['stretch', 'Stretch']];

/* true when a smaller number is better for this metric */
function goalLower(metric) {
  const m = GOAL_METRICS[metric.key];
  return m.mode === 'limit' || !!m.lower || (metric.key === 'weight' && metric.direction !== 'up');
}

function levelMet(ev, level) {
  const v = ev.current?.value;
  if (v === null || v === undefined || ev.current.elapsed === 0) return false;
  const L = ev.goal.levels[level];
  return goalLower(ev.goal.metric) ? v <= L : v >= L;
}

/* Averages and limits can still slip back, so they only count at the end */
function levelIsFinal(ev) {
  const mode = goalMetric(ev.goal).mode;
  return ev.current.ended || ev.current.weight || mode === 'count' || mode === 'test';
}

function goalChipFor(ev) {
  if (ev.goal.levels && ev.current && levelIsFinal(ev)) {
    if (levelMet(ev, 'stretch')) return '<span class="chip chip-good">✓ Stretch hit</span>';
    if (levelMet(ev, 'target'))  return '<span class="chip chip-good">✓ Target hit</span>';
    if (levelMet(ev, 'floor') && ev.current.ended) return '<span class="chip chip-warn">Floor hit</span>';
  }
  return goalChip(ev.status);
}

function goalLevelsHtml(ev) {
  return `<div class="goal-stats goal-levels">${GOAL_LEVELS.map(([k, label]) => {
    const met = levelMet(ev, k);
    return `<div class="${met ? 'met' : ''}"><b class="mono">${fmtGoalValue(ev.goal, ev.goal.levels[k])}</b><span>${met ? '✓ ' : ''}${label}</span>${ev.goal.levelNotes?.[k] ? `<span class="level-note">${escapeHtml(ev.goal.levelNotes[k])}</span>` : ''}</div>`;
  }).join('')}</div>`;
}

/* ----------------------------------------------------------
   Seasons (CONFIG.seasons: [{ id, name, start, end, color, noGoals? }])
   ---------------------------------------------------------- */
function seasonById(id) { return (CONFIG.seasons || []).find(s => s.id === id) || null; }

/* The season running today, else the next one, else null */
function currentSeason(today = todayStr()) {
  return (CONFIG.seasons || []).filter(s => s.end >= today && !s.noGoals).sort((a, b) => a.start < b.start ? -1 : 1)[0] || null;
}

/* ----------------------------------------------------------
   90-day habit: a tick a day. The streak runs up to today, or to
   yesterday while today is still open.
   ---------------------------------------------------------- */
const HABIT_DAYS = 90;

function evalHabit(goal, today) {
  const asOf = minDate(today, goal.end);
  const days = new Set([...habitDone(goal)].filter(d => d >= goal.start && d <= asOf));
  const elapsed = today < goal.start ? 0 : daysDiff(goal.start, asOf) + 1;
  const ended = today > goal.end;
  let streak = 0, best = 0, run = 0;
  for (let d = goal.start; d <= asOf; d = addDays(d, 1)) { run = days.has(d) ? run + 1 : 0; best = Math.max(best, run); }
  /* Not answered yet doesn't break the streak: tonight, or last night until tomorrow */
  let last = asOf;
  if (!days.has(last) && !ended && !goal.log?.[last]) last = addDays(last, -1);
  if (goal.deadline && last < asOf && !goal.log?.[last]) last = addDays(last, -1);
  for (let d = last; days.has(d); d = addDays(d, -1)) streak++;
  const status = ended ? 'ended' : elapsed === 0 ? 'pending' : streak > 0 || elapsed === 1 ? 'on' : 'behind';
  const line = elapsed === 0 ? `Starts ${fmtDay(goal.start)}`
    : `${ended ? 'Finished' : `Day ${elapsed} of ${HABIT_DAYS}`}: done ${days.size} of ${elapsed} days. Best streak ${best}`;
  const current = { from: goal.start, to: goal.end, ended, elapsed, total: HABIT_DAYS, daysLeft: ended ? 0 : daysDiff(maxDate(today, goal.start), goal.end) + 1,
    habit: true, value: days.size, text: `${days.size} / ${HABIT_DAYS}`, bar: elapsed / HABIT_DAYS, status, line, days };
  return { goal, current, status, streak, best, finished: ended, result: line };
}

/* The habit you are on (or about to start) */
function activeHabit(today = todayStr()) {
  return loadGoals().find(g => g.scope === 'habit' && !g.archived && g.end >= today) || null;
}

function toggleHabitDay(id, date) {
  updateGoal(id, g => {
    const days = new Set(g.days || []);
    days.has(date) ? days.delete(date) : days.add(date);
    g.days = [...days].sort();
  });
}

/* ----------------------------------------------------------
   Full evaluation for a goal card
   ---------------------------------------------------------- */
function evaluateGoal(goal, entries, today = todayStr()) {
  const stopAt = goal.archived && goal.archivedOn ? minDate(today, goal.archivedOn) : today;

  if (goal.kind === 'habit') return evalHabit(goal, stopAt);

  if (goal.kind === 'deadline') {
    const cur = evalWindow(goal, entries, goal.start, goal.end, stopAt, { progress: true });
    /* Monthly milestone for goals over 6 weeks, on a straight line */
    if (cur.total > 42 && !cur.ended && cur.status !== 'done' && cur.elapsed > 0) {
      const eom = endOfMonth(stopAt);
      if (eom < goal.end) {
        const f = (daysDiff(goal.start, eom) + 1) / cur.total;
        let x;
        if (cur.weight) x = `${(cur.start + (goal.target - cur.start) * f).toFixed(1)} kg`;
        else if (goalMetric(goal).mode === 'count') {
          const raw = goal.target * f;
          x = `${goalMetric(goal).whole ? Math.ceil(raw) : goalPace(goal, raw)}${goalUnit(goal)}`;
        }
        if (x) cur.milestone = `This month: reach ${x} by ${fmtDay(eom)} to stay on track`;
      }
    }
    const finished = cur.ended || cur.status === 'done';
    return { goal, current: cur, status: cur.status, finished,
      result: finished ? cur.line : null };
  }

  /* Recurring: every period from the start date's period to now */
  const periods = [];
  let p = periodBounds(goal.kind, goal.start);
  while (p.from <= stopAt) {
    periods.push({ ...p, ...evalWindow(goal, entries, p.from, p.to, stopAt) });
    p = periodBounds(goal.kind, addDays(p.to, 1));
  }
  const current = periods[periods.length - 1];
  const past    = periods.filter(x => x.ended);
  const hits    = past.filter(x => x.status === 'done').length;

  let streak = 0;
  for (let i = past.length - 1; i >= 0 && past[i].status === 'done'; i--) streak++;
  if (current && !current.ended && current.status === 'done') streak++;
  let best = 0, run = 0;
  periods.forEach(x => { run = x.status === 'done' ? run + 1 : 0; best = Math.max(best, run); });

  const unit = GOAL_KINDS[goal.kind].unit;
  const plural = n => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return { goal, current, status: current ? current.status : 'pending', periods, past, hits, streak, best,
    finished: false,
    result: `Hit ${hits} of ${plural(past.length)}${best ? `, best streak ${plural(best)}` : ''}` };
}

/* Archive = archived by hand, or a deadline goal that is done or past its date.
   Season, month and habit goals stay put until their period is over (there may
   still be a stretch to go for). */
function isGoalArchived(ev, today = todayStr()) {
  const g = ev.goal;
  if (g.scope === 'season') return !!g.archived || today > maxDate(seasonById(g.seasonId)?.end || g.end, g.end);
  if (g.scope) return !!g.archived || today > g.end;
  return !!ev.goal.archived || ev.finished;
}

/* Earliest date any goal needs entries from */
function goalsEarliestStart(goals) {
  if (goals.some(g => g.metric?.key.startsWith('test:'))) return '2000-01-01';   /* the start result can be any age */
  const starts = goals.map(g => g.kind === 'deadline' || g.kind === 'habit' ? g.start : periodBounds(g.kind, g.start).from);
  /* Weight progress may look back for a start weight */
  return starts.length ? addDays(starts.reduce(minDate), -56) : todayStr();
}

const STATUS_CHIP = {
  done:    ['chip-good', '✓ Done'],
  on:      ['chip-good', 'On track'],
  slight:  ['chip-warn', 'Slightly behind'],
  behind:  ['chip-bad',  'Behind'],
  missed:  ['chip-bad',  'Missed'],
  pending: ['chip-none', 'Not started'],
  open:    ['chip-none', 'To do'],
  noresult: ['chip-none', 'No result yet'],
  baseline: ['chip-none', 'Baseline set'],
  ended:   ['chip-none', 'Finished'],
};
function goalChip(status) {
  const [cls, label] = STATUS_CHIP[status] || STATUS_CHIP.pending;
  return `<span class="chip ${cls}">${label}</span>`;
}
