/* ============================================================
   MIGRATION CHECK  --  compare a backup file with the cloud
   Settings > Data > "Check against a backup file".
   Reads the cloud fresh (not this device's copy), so it proves
   what is actually stored in Supabase.
   ============================================================ */

/* Same content regardless of key order */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function countByType(entries) {
  const c = {};
  entries.forEach(e => { c[e.type] = (c[e.type] || 0) + 1; });
  return c;
}

/* Every setting in the file, and whether the cloud holds the same value */
function settingDiffs(want, got, at = '') {
  if (want && typeof want === 'object' && !Array.isArray(want)) {
    return Object.keys(want).flatMap(k => settingDiffs(want[k], got?.[k], at ? `${at}.${k}` : k));
  }
  return canonical(want) === canonical(got) ? [] : [at];
}

async function verifyBackupAgainstCloud(fileText) {
  const file  = JSON.parse(fileText);
  const cloud = await cloudFetchAll();
  const cs    = k => cloudParse(cloud.state[k], null);
  const cSettings = cs('tt_config') || {};
  const cGoals    = cs('tt_goals') || [];
  const cWeeks    = cs('tt_weeks') || {};
  const cMon      = cs('tt_monsters') || {};

  /* Entries: counts per type, then entry-by-entry */
  const fc = countByType(file.entries), cc = countByType(cloud.entries);
  const types = [...new Set([...Object.keys(fc), ...Object.keys(cc)])].sort();
  const byId = new Map(cloud.entries.map(e => [e.id, e]));
  let same = 0; const missing = [], changed = [];
  file.entries.forEach(e => {
    const c = byId.get(e.id);
    if (!c) missing.push(e);
    else if (canonical(c) === canonical(e)) same++;
    else changed.push(e);
  });
  const fileIds = new Set(file.entries.map(e => e.id));
  const extra = cloud.entries.filter(e => !fileIds.has(e.id));

  /* Other data */
  const fCans = file.monsters?.cans || [], cCans = cMon.cans || [];
  const cCanIds = new Set(cCans.map(c => c.id));
  const rows = [
    ...types.map(t => ({ label: `Entries: ${t}`, f: fc[t] || 0, c: cc[t] || 0 })),
    { label: 'Entries: total', f: file.entries.length, c: cloud.entries.length, bold: true },
    { label: 'Goals', f: (file.goals || []).length, c: cGoals.length },
    { label: 'Week records', f: Object.keys(file.weeks || {}).length, c: Object.keys(cWeeks).length },
    { label: 'Monster cans', f: fCans.length, c: cCans.length },
    { label: 'Monster weekly targets', f: Object.keys(file.monsters?.targets || {}).length, c: Object.keys(cMon.targets || {}).length },
  ];

  /* Spot checks */
  const latestWeigh = list => list.filter(e => e.type === 'bodyweight')
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0)[0];
  const fw = latestWeigh(file.entries), cw = latestWeigh(cloud.entries);
  const benchWeek = weeks => Object.entries(weeks || {}).find(([, w]) => w.benchKg === 107.5);
  const fb = benchWeek(file.weeks), cb = benchWeek(cWeeks);
  const canSpan = cans => {
    const s = [...cans].sort((a, b) => (a.date + a.time) < (b.date + b.time) ? -1 : 1);
    return s.length ? `${s.length} cans, ${fmtDate(s[0].date)} ${s[0].time} to ${fmtDate(s[s.length - 1].date)} ${s[s.length - 1].time}` : 'none';
  };
  const spots = [
    { label: 'Latest weigh-in',
      f: fw ? `${fw.kg} kg on ${fmtDate(fw.date)}` : 'none',
      c: cw ? `${cw.kg} kg on ${fmtDate(cw.date)}` : 'none',
      ok: !!fw && !!cw && canonical(fw) === canonical(cw) },
    { label: 'Bench 107.5 week',
      f: fb ? `Week of ${fmtDate(fb[0])}: ${fb[1].benchKg} kg x ${fb[1].benchReps}` : 'not found',
      c: cb ? `Week of ${fmtDate(cb[0])}: ${cb[1].benchKg} kg x ${cb[1].benchReps}` : 'not found',
      ok: !!fb && !!cb && fb[0] === cb[0] && canonical(fb[1]) === canonical(cb[1]) },
    { label: 'Monster cans',
      f: canSpan(fCans), c: canSpan(cCans),
      ok: fCans.length > 0 && fCans.every(c => cCanIds.has(c.id) && canonical(c) === canonical(cCans.find(x => x.id === c.id))) },
  ];

  return {
    rows, spots, same, missing, changed, extra,
    settingsDiff: settingDiffs(file.settings || {}, cSettings),
    goalsSame:  canonical(file.goals || []) === canonical(cGoals),
    weeksSame:  Object.entries(file.weeks || {}).every(([m, w]) => Object.entries(w).every(([k, v]) => canonical(cWeeks[m]?.[k]) === canonical(v))),
    fileDate:   file.exported,
  };
}

function verifyReportHtml(r) {
  const tick = ok => ok ? '<span style="color:var(--green);font-weight:700;">✓</span>'
                        : '<span style="color:var(--red);font-weight:700;">✗</span>';
  const allCountsOk = r.rows.every(x => x.f === x.c);
  const entriesOk = !r.missing.length && !r.changed.length;
  const spotsOk = r.spots.every(s => s.ok);
  const everythingOk = allCountsOk && entriesOk && spotsOk && !r.settingsDiff.length && r.goalsSame && r.weeksSame;
  const listIds = list => list.slice(0, 5).map(e => `${fmtDate(e.date)} ${e.type}`).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');

  return `
    <div style="font-size:15px;font-weight:700;margin-bottom:10px;color:${everythingOk ? 'var(--green)' : 'var(--red)'};">
      ${everythingOk ? '✓ Everything in the file is in the cloud, unchanged.' : '✗ Some things differ. See below.'}</div>
    <table class="mig-table">
      <thead><tr><th></th><th>File</th><th>Cloud</th><th></th></tr></thead>
      <tbody>${r.rows.map(x => `<tr${x.bold ? ' style="font-weight:700;"' : ''}><td>${x.label}</td>
        <td class="mono">${x.f}</td><td class="mono">${x.c}</td><td>${tick(x.f === x.c)}</td></tr>`).join('')}</tbody>
    </table>
    <div class="section-label" style="margin-top:14px;">Entry by entry</div>
    <div style="font-size:13px;margin-bottom:4px;">${tick(entriesOk)} ${r.same} of ${r.same + r.missing.length + r.changed.length} identical</div>
    ${r.missing.length ? `<div style="font-size:12px;color:var(--red);">Missing from cloud: ${listIds(r.missing)}</div>` : ''}
    ${r.changed.length ? `<div style="font-size:12px;color:var(--orange);">Different in cloud: ${listIds(r.changed)}</div>` : ''}
    ${r.extra.length ? `<div style="font-size:12px;color:var(--text-secondary);">In the cloud but not the file (logged since): ${listIds(r.extra)}</div>` : ''}
    <div style="font-size:13px;margin-top:6px;">${tick(!r.settingsDiff.length)} Settings ${r.settingsDiff.length ? `differ: ${r.settingsDiff.slice(0, 6).join(', ')}` : 'match'}</div>
    <div style="font-size:13px;">${tick(r.goalsSame)} Goals ${r.goalsSame ? 'match' : 'differ'}</div>
    <div style="font-size:13px;">${tick(r.weeksSame)} Phases and weekly checks ${r.weeksSame ? 'match' : 'differ'}</div>
    <div class="section-label" style="margin-top:14px;">Spot checks</div>
    ${r.spots.map(s => `
      <div style="font-size:13px;margin-bottom:8px;">
        <div>${tick(s.ok)} <b>${s.label}</b></div>
        <div style="color:var(--text-secondary);">File: ${s.f}</div>
        <div style="color:var(--text-secondary);">Cloud: ${s.c}</div>
      </div>`).join('')}`;
}

async function runVerify(fileText) {
  try {
    const r = await verifyBackupAgainstCloud(fileText);
    const c = document.createElement('div');
    c.innerHTML = verifyReportHtml(r) +
      '<button class="btn btn-secondary btn-full" id="v-close" style="margin-top:8px;">Close</button>';
    openModal({ title: 'Backup vs cloud', content: c });
    c.querySelector('#v-close').addEventListener('click', closeModal);
  } catch (err) {
    showToast(err instanceof CloudOfflineError ? 'Connect to the internet to check the cloud.' : 'Check failed: ' + err.message, 'error');
  }
}
