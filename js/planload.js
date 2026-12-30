/* ============================================================
   ADD PLAN FROM FILE  (Settings > Data)
   Merges a plan file into your data: settings, default week, goals
   and Year page events. It only adds: a goal or event already here is
   never touched, unless the file marks an event update: true.
   The file holds personal details, so it never goes in the repo.
     { lifeOsPlan: 1, name, settings: { targets }, template, goals, events }
   ============================================================ */

function parsePlanFile(text) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error('That file could not be read.'); }
  if (f?.lifeOsPlan !== 1) throw new Error('That is not a plan file. To restore a backup, use Import backup.');
  const day = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  if ((f.events || []).some(e => !e.id || !day(e.date) || !e.title || !YEAR_TYPES[e.kind]?.event)) throw new Error('An event in the file is incomplete.');
  if ((f.goals || []).some(g => !g.id || !g.name || !day(g.start) || !day(g.end) || (g.kind !== 'habit' && !GOAL_METRICS[g.metric?.key]))) throw new Error('A goal in the file is incomplete.');
  if (Object.entries(f.template || {}).some(([k, l]) => !DOW_KEYS.includes(k) || !l.every(x => PLAN_TYPES[itemKey(x)]))) throw new Error('The default week in the file has a session this app does not know.');
  if (Object.entries(f.settings?.targets || {}).some(([k, v]) => typeof DEFAULT_CONFIG.targets[k] !== 'number' || !(v >= 0))) throw new Error('A target in the file is not valid.');
  return f;
}

/* What would change: [{ group, text, state: 'add'|'change'|'same', apply? }] */
async function planFileChanges(f) {
  const out = [], T = { steps: 'Steps a day', sideIncomeWeekly: 'Side income a week (€)' };
  Object.entries(f.settings?.targets || {}).forEach(([k, v]) => {
    const old = CONFIG.targets[k];
    out.push({ group: 'Settings', text: old === v ? `${T[k] || k}: ${fmtInt(v)}` : `${T[k] || k}: ${fmtInt(old)} → ${fmtInt(v)}`,
      state: old === v ? 'same' : 'change', apply: () => { CONFIG.targets[k] = v; } });
  });
  if (f.template) DOW_KEYS.forEach(k => {
    const items = f.template[k] || [], same = JSON.stringify(items) === JSON.stringify(planTemplate()[k] || []);
    out.push({ group: 'Default week', text: `${DOW_LABEL[k]}: ${items.map(itemText).join(' · ') || 'Rest'}`, state: same ? 'same' : 'change',
      apply: () => { CONFIG.plan.template[k] = deepClone(items); } });
  });
  const goals = loadGoals(), kind = g => ({ season: 'Season goals', month: 'Month goals', habit: 'Habit' })[g.scope] || 'Goals';
  (f.goals || []).forEach(g => {
    const have = goals.some(x => x.id === g.id), busy = g.scope === 'habit' && !have && activeHabit();
    const L = g.levels, extra = L ? ` (${GOAL_LEVELS.map(([l]) => fmtGoalValue(g, L[l])).join(' / ')})` : g.items ? ` (${g.items.length} on the list)` : '';
    out.push({ group: kind(g), text: `${g.name}${extra}, ${fmtDay(g.start)} to ${fmtDay(g.end)}${g.items ? `: ${g.items.map(i => i.name).join('; ')}` : ''}${busy ? '. Skipped: archive your current habit first' : ''}`,
      state: have || busy ? 'same' : 'add', apply: () => goals.push(deepClone(g)), goals });
  });
  for (const { update, ...e } of f.events || []) {
    const old = await getEntry(e.id), entry = { ...e, type: 'event' };
    const same = old && (!update || Object.keys(entry).every(k => JSON.stringify(old[k]) === JSON.stringify(entry[k])));
    out.push({ group: 'Year page', text: `${fmtDate(e.date)}${e.end ? ` to ${fmtDate(e.end)}` : ''}: ${old && !same ? `${old.title} → ` : ''}${e.title}`,
      state: same ? 'same' : old ? 'change' : 'add', entry: old ? { ...old, ...entry } : entry });
  }
  return out;
}

async function applyPlanFile(changes) {
  const live = changes.filter(c => c.state !== 'same');
  live.forEach(c => c.apply?.());
  if (live.some(c => c.goals)) saveGoals(live.find(c => c.goals).goals);
  if (live.some(c => c.apply && !c.goals)) saveConfig();
  for (const c of live) if (c.entry) await putEntry(c.entry);
}

function planChangesHtml(changes) {
  const mark = { add: '+', change: '↻', same: '✓' }, groups = [...new Set(changes.map(c => c.group))];
  return groups.map(g => `<div class="section-label" style="margin:14px 0 4px;">${g}</div>${changes.filter(c => c.group === g).map(c =>
    `<div class="pf-row pf-${c.state}"><b>${mark[c.state]}</b><span>${escapeHtml(c.text)}${c.state === 'same' ? ' <i>(no change)</i>' : ''}</span></div>`).join('')}`).join('');
}

async function openPlanFile(text) {
  const f = parsePlanFile(text);
  if (cloudSignedIn() && await cloudSync() === 'offline') throw new Error('You are offline. Try again with a connection.');
  const changes = await planFileChanges(f), n = changes.filter(c => c.state !== 'same').length;
  const c = document.createElement('div');
  c.innerHTML = `<p class="text-secondary" style="font-size:13px;">${n ? `${n} thing${n === 1 ? '' : 's'} to add or change. A backup downloads first. Nothing you logged is touched.` : 'Everything in this file is already in your app.'}</p>
    ${planChangesHtml(changes)}
    <div class="btn-group mt-12"><button class="btn btn-secondary btn-full" id="pf-no">${n ? 'Cancel' : 'Close'}</button>${n ? '<button class="btn btn-primary btn-full" id="pf-go">Back up and add</button>' : ''}</div>`;
  openModal({ title: escapeHtml(f.name || 'Plan file'), content: c });
  c.querySelector('#pf-no').addEventListener('click', closeModal);
  c.querySelector('#pf-go')?.addEventListener('click', async e => {
    e.currentTarget.disabled = true;
    try {
      await exportData();
      await applyPlanFile(changes);
      cloudFlush().catch(() => showToast('Saved on this device. It will upload when you reconnect.'));
      closeModal(); renderSettings();
      const done = document.createElement('div');
      done.innerHTML = `<p style="font-size:14px;">All ${n} saved. Your backup is in Downloads.</p>${planChangesHtml(changes.filter(x => x.state !== 'same'))}
        <button class="btn btn-primary btn-full mt-12" id="pf-done">Done</button>`;
      openModal({ title: 'Added', content: done });
      done.querySelector('#pf-done').addEventListener('click', closeModal);
    } catch (err) { closeModal(); showToast(`Not finished: ${err.message}`, 'error'); }
  });
}
