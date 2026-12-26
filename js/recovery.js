/* ============================================================
   RECOVERY LIGHT  --  green / amber each morning from Fitbit
   Baseline: average resting HR and HRV over the previous 14
   mornings that have Fitbit data (looking back up to 30 days);
   today is never part of its own baseline.
   A morning is "off" if resting HR is rhrUpBpm+ above baseline or
   HRV is hrvDownPct+ % below it. Amber after `mornings` off
   mornings in a row; one off morning shows green with a note.
   ============================================================ */

const avgOf = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;

/* nights: sleep entries (any dates). Returns the verdict for `date`. */
function recoveryMorning(nights, date) {
  const c = CONFIG.recoveryLight;
  const withVitals = nights.filter(n => n.type === 'sleep' && (n.restingHr > 0 || n.hrv > 0))
    .sort((a, b) => a.date < b.date ? -1 : 1);
  const today = withVitals.find(n => n.date === date) || null;
  const prior = withVitals.filter(n => n.date < date && n.date >= addDays(date, -c.lookbackDays)).slice(-c.baselineDays);
  const baseRhr = avgOf(prior.filter(n => n.restingHr > 0).map(n => n.restingHr));
  const baseHrv = avgOf(prior.filter(n => n.hrv > 0).map(n => n.hrv));
  const r = { date, today, count: prior.length, ready: prior.length >= c.baselineDays, baseRhr, baseHrv,
    rhr: today?.restingHr || null, hrv: today?.hrv || null, rhrOff: false, hrvOff: false };
  if (r.ready && today) {
    r.rhrOff = r.rhr !== null && baseRhr !== null && r.rhr - baseRhr >= c.rhrUpBpm;
    r.hrvOff = r.hrv !== null && baseHrv !== null && (baseHrv - r.hrv) / baseHrv * 100 >= c.hrvDownPct;
  }
  r.off = r.rhrOff || r.hrvOff;
  return r;
}

/* state: 'nodata' | 'building' | 'green' | 'watch' | 'amber' */
function recoveryLight(nights, date) {
  const c = CONFIG.recoveryLight;
  const m = recoveryMorning(nights, date);
  if (!m.today) return { ...m, state: 'nodata', streak: 0 };
  if (!m.ready) return { ...m, state: 'building', streak: 0 };
  let streak = 0;
  for (let d = date, i = 0; i < 10; d = addDays(d, -1), i++) {
    const x = i === 0 ? m : recoveryMorning(nights, d);
    if (!x.today || !x.ready || !x.off) break;
    streak++;
  }
  return { ...m, streak, state: streak >= c.mornings ? 'amber' : m.off ? 'watch' : 'green' };
}

async function loadRecoveryLight(date = todayStr()) {
  const c = CONFIG.recoveryLight;
  const es = await getEntriesByDateRange(addDays(date, -(c.lookbackDays + 12)), date);
  return recoveryLight(es.filter(e => e.type === 'sleep'), date);
}

function recoveryWhy(r) {
  const bits = [];
  if (r.rhrOff) bits.push(`resting HR ${r.rhr} vs normal ${r.baseRhr.toFixed(1)}`);
  if (r.hrvOff) bits.push(`HRV ${Math.round(r.hrv)} vs normal ${Math.round(r.baseHrv)}`);
  return bits.join(', ');
}

/* Home pill */
function recoveryPillHtml(r) {
  const c = CONFIG.recoveryLight;
  if (r.state === 'nodata') return '';
  if (r.state === 'building') return `<button class="rec-pill rec-building" data-recovery>◔ Recovery light: building baseline, ${r.count} of ${c.baselineDays} mornings</button>`;
  if (r.state === 'amber') return `<button class="rec-pill rec-amber" data-recovery>▲ Recovery: amber, ${r.streak} mornings off · ${recoveryWhy(r)}</button>`;
  if (r.state === 'watch') return `<button class="rec-pill rec-green" data-recovery>● Recovery: green · watch: ${recoveryWhy(r)}</button>`;
  return `<button class="rec-pill rec-green" data-recovery>● Recovery: green</button>`;
}

function openRecoverySheet(r) {
  const c = CONFIG.recoveryLight;
  const row = (label, v, base, unit, off, worse) => `
    <div class="entry-row"><span>${label}</span>
      <span class="mono">${v === null ? '--' : Math.round(v)}${unit} <span class="text-secondary">vs normal ${base === null ? '--' : base.toFixed(1)}${unit}</span>
      ${off ? `<b style="color:var(--orange);"> ${worse}</b>` : ''}</span></div>`;
  const head = {
    building: `Building your baseline: ${r.count} of ${c.baselineDays} mornings so far. The light starts once it has ${c.baselineDays}.`,
    green: 'Resting HR and HRV are within your normal range.',
    watch: `This morning is off (${recoveryWhy(r)}). It turns amber if tomorrow is off too.`,
    amber: `${r.streak} mornings in a row off. Consider making today light: easier session, extra sleep, less caffeine late.`,
  }[r.state] || '';
  const div = document.createElement('div');
  div.innerHTML = `
    <p style="font-size:14px;margin:0 0 12px;">${head}</p>
    ${row('Resting HR', r.rhr, r.baseRhr, ' bpm', r.rhrOff, `+${r.rhr && r.baseRhr ? (r.rhr - r.baseRhr).toFixed(1) : ''}`)}
    ${row('HRV', r.hrv, r.baseHrv, ' ms', r.hrvOff, r.hrv && r.baseHrv ? `−${Math.round((r.baseHrv - r.hrv) / r.baseHrv * 100)}%` : '')}
    <p class="form-sublabel" style="margin-top:12px;">Normal = your average over the previous ${c.baselineDays} mornings with Fitbit data.
      Off = resting HR ${c.rhrUpBpm}+ bpm above normal, or HRV ${c.hrvDownPct}%+ below. Amber after ${c.mornings} off mornings in a row.
      Change these in Settings → Recovery targets.</p>`;
  openModal({ title: 'Recovery light', content: div });
}
