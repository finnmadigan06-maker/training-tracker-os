/* ============================================================
   RECOVERY LIGHT  --  green / amber each morning from Fitbit
   Two signals:
   - Resting HR: a morning is off if RHR is rhrUpBpm+ above the
     average of the previous 14 mornings with RHR (today excluded).
     Amber after `mornings` off mornings in a row; one off morning
     shows a "watch" note.
   - HRV trend: the 7-day average HRV vs a baseline band. Baseline =
     mean and standard deviation of nightly HRV over the 30 days before
     that 7-day window (starts once there are 14 nights). Amber if the
     7-day average is below mean - hrvSdMult x SD.
   ============================================================ */

const avgOf = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const sdOf = a => {
  if (a.length < 2) return null;
  const m = avgOf(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
};

/* HRV trend on `date`: { hrv7, n7, mean, sd, lo, hi, nBase, ready, off } */
function hrvTrend(nights, date) {
  const c = CONFIG.recoveryLight;
  const inWin = (from, to) => nights.filter(n => n.type === 'sleep' && n.hrv > 0 && n.date >= from && n.date <= to).map(n => n.hrv);
  const week = inWin(addDays(date, -(c.hrvShortDays - 1)), date);
  /* baseline = the 30 days before the 7-day window, so a bad week can't drag its own baseline down */
  const base = inWin(addDays(date, -(c.hrvShortDays + c.hrvBaselineDays - 1)), addDays(date, -c.hrvShortDays));
  const mean = avgOf(base), sd = sdOf(base);
  const hrv7 = week.length >= c.hrvShortMin ? avgOf(week) : null;
  const ready = base.length >= c.hrvMinDays && sd !== null;
  const lo = ready ? mean - c.hrvSdMult * sd : null, hi = ready ? mean + c.hrvSdMult * sd : null;
  return { hrv7, n7: week.length, mean, sd, lo, hi, nBase: base.length, ready, off: ready && hrv7 !== null && hrv7 < lo };
}

/* Resting HR on one morning vs the previous 14 mornings */
function rhrMorning(nights, date) {
  const c = CONFIG.recoveryLight;
  const withRhr = nights.filter(n => n.type === 'sleep' && n.restingHr > 0).sort((a, b) => a.date < b.date ? -1 : 1);
  const today = withRhr.find(n => n.date === date) || null;
  const prior = withRhr.filter(n => n.date < date && n.date >= addDays(date, -c.lookbackDays)).slice(-c.baselineDays);
  const base = avgOf(prior.map(n => n.restingHr));
  const ready = prior.length >= c.baselineDays;
  return { rhr: today?.restingHr || null, base, count: prior.length, ready,
    off: ready && !!today && base !== null && today.restingHr - base >= c.rhrUpBpm };
}

/* state: 'nodata' | 'building' | 'green' | 'watch' | 'amber'; triggers: ['RHR', 'HRV'] */
function recoveryLight(nights, date) {
  const c = CONFIG.recoveryLight;
  const night = nights.find(n => n.type === 'sleep' && n.date === date && (n.restingHr > 0 || n.hrv > 0)) || null;
  const r = rhrMorning(nights, date);
  const h = hrvTrend(nights, date);
  let streak = 0;
  for (let d = date, i = 0; i < 10; d = addDays(d, -1), i++) {
    const x = i === 0 ? r : rhrMorning(nights, d);
    if (!x.off) break;
    streak++;
  }
  const rhrAmber = streak >= c.mornings;
  const triggers = [...(rhrAmber ? ['RHR'] : []), ...(h.off ? ['HRV'] : [])];
  const base = { date, night, rhr: r, hrv: h, streak, triggers, count: r.count };
  if (!night) return { ...base, state: 'nodata' };
  if (!r.ready && !h.ready) return { ...base, state: 'building' };
  if (triggers.length) return { ...base, state: 'amber' };
  return { ...base, state: r.off ? 'watch' : 'green' };
}

async function loadRecoveryNights(date, days) {
  const es = await getEntriesByDateRange(addDays(date, -days), date);
  return es.filter(e => e.type === 'sleep');
}

async function loadRecoveryLight(date = todayStr()) {
  const c = CONFIG.recoveryLight;
  const span = Math.max(c.lookbackDays, c.hrvBaselineDays) + 12;
  return recoveryLight(await loadRecoveryNights(date, span), date);
}

function recoveryTriggerText(l) {
  const t = l.triggers;
  return t.length === 2 ? 'RHR + HRV' : t[0] || '';
}
function rhrWhy(l) { return `resting HR ${l.rhr.rhr} vs normal ${l.rhr.base.toFixed(1)}`; }
function hrvWhy(l) { return `7-day HRV ${l.hrv.hrv7.toFixed(0)} below normal range ${l.hrv.lo.toFixed(0)}–${l.hrv.hi.toFixed(0)}`; }

/* Home pill */
function recoveryPillHtml(l) {
  const c = CONFIG.recoveryLight;
  if (l.state === 'nodata') return '';
  if (l.state === 'building') return `<button class="rec-pill rec-building" data-recovery>◔ Recovery light: building baseline, ${l.count} of ${c.baselineDays} mornings</button>`;
  if (l.state === 'amber') {
    const why = [l.triggers.includes('RHR') ? rhrWhy(l) : '', l.triggers.includes('HRV') ? hrvWhy(l) : ''].filter(Boolean).join(' · ');
    return `<button class="rec-pill rec-amber" data-recovery>▲ Recovery: amber (${recoveryTriggerText(l)}) · ${why}</button>`;
  }
  if (l.state === 'watch') return `<button class="rec-pill rec-green" data-recovery>● Recovery: green · watch: ${rhrWhy(l)}</button>`;
  return `<button class="rec-pill rec-green" data-recovery>● Recovery: green</button>`;
}

function recoveryDetailHtml(l) {
  const c = CONFIG.recoveryLight, r = l.rhr, h = l.hrv;
  const head = {
    building: () => `Building your baseline: ${l.count} of ${c.baselineDays} mornings so far. The light starts once it has ${c.baselineDays}.`,
    green: () => 'Resting HR and the HRV trend are within your normal range.',
    watch: () => `Resting HR is up this morning (${rhrWhy(l)}). It turns amber if it's up again tomorrow.`,
    amber: () => `Amber from ${l.triggers.length === 2 ? 'both resting HR and HRV' : l.triggers[0] === 'RHR' ? 'resting HR' : 'HRV'}. Consider making today light: easier session, extra sleep, less caffeine late.`,
    nodata: () => 'No Fitbit resting HR or HRV for this morning yet.',
  }[l.state]();
  const num = (v, d = 0) => v === null || v === undefined ? '--' : v.toFixed(d);
  return `
    <p style="font-size:14px;margin:0 0 12px;">${head}</p>
    <div class="entry-row"><span>Resting HR</span>
      <span class="mono">${num(r.rhr)} bpm <span class="text-secondary">vs normal ${num(r.base, 1)}</span>
      ${r.off ? `<b style="color:var(--orange);"> +${(r.rhr - r.base).toFixed(1)}${l.streak > 1 ? `, ${l.streak} mornings` : ''}</b>` : ''}</span></div>
    <div class="entry-row"><span>HRV, 7-day avg</span>
      <span class="mono">${num(h.hrv7)} ms <span class="text-secondary">normal ${h.ready ? `${num(h.lo)}–${num(h.hi)}` : `building (${h.nBase}/${c.hrvMinDays})`}</span>
      ${h.off ? '<b style="color:var(--orange);"> below</b>' : ''}</span></div>
    <p class="form-sublabel" style="margin-top:12px;">Resting HR: off if ${c.rhrUpBpm}+ bpm above your average of the previous ${c.baselineDays} mornings; amber after ${c.mornings} in a row.
      HRV: amber if your ${c.hrvShortDays}-day average drops below your average for the ${c.hrvBaselineDays} days before that, minus ${c.hrvSdMult} standard deviation${c.hrvSdMult === 1 ? '' : 's'} (the bottom of the shaded band on the Sleep tab).
      Change these in Settings → Recovery targets.</p>`;
}

function openRecoverySheet(l) {
  const div = document.createElement('div');
  div.innerHTML = recoveryDetailHtml(l);
  openModal({ title: 'Recovery light', content: div });
}

/* ----------------------------------------------------------
   Sleep tab: recovery card with the HRV trend chart
   ---------------------------------------------------------- */
let _hrvRange = 30;

async function buildRecoveryTrendCard(date) {
  const c = CONFIG.recoveryLight;
  const span = _hrvRange + c.hrvBaselineDays + 12;
  const nights = await loadRecoveryNights(date, span);
  const light = recoveryLight(nights, date);
  const from = addDays(date, -(_hrvRange - 1));
  const points = [];
  for (let d = from; d <= date; d = addDays(d, 1)) {
    const n = nights.find(x => x.date === d && x.hrv > 0);
    const t = hrvTrend(nights, d);
    points.push({ x: d, hrv: n ? n.hrv : null, avg7: t.hrv7, lo: t.lo, hi: t.hi });
  }
  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `
    <div class="card-title">Recovery</div>
    ${recoveryDetailHtml(light)}
    <div class="card-title" style="margin-top:14px;">HRV trend</div>
    <div class="pill-group range-pills">${[30, 90].map(n => `<button class="pill${n === _hrvRange ? ' selected' : ''}" data-hrv-range="${n}">${n} days</button>`).join('')}</div>
    <div id="hrv-chart"></div>`;
  const chart = hrvChart({ points, from, to: date });
  const holder = div.querySelector('#hrv-chart');
  if (chart) holder.appendChild(chart);
  else holder.innerHTML = '<p class="text-secondary" style="font-size:13px;">No HRV from Fitbit in this range yet.</p>';
  div.querySelectorAll('[data-hrv-range]').forEach(b => b.addEventListener('click', () => { _hrvRange = +b.dataset.hrvRange; renderSleep(); }));
  return div;
}
