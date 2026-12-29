/* ============================================================
   MATCHES  --  Progress > Matches

   A match is the normal training session (footballMatch / hurlingMatch),
   so load, scores and the weekly plan work as before. Its details sit on
   the same entry:
     match: { team, opp, venue?, comp?, gf?, pf?, ga?, pa?   (score: us, them)
              g?, p?, two?, shots?                (mine; two = football 2-pointers)
              work?, decisions?                   (1 to 10)
              kcal?, carbs?, fat?                 (day before; kcal only when
                                                   nothing came from MyFitnessPal)
              note? }
   A game still to come is its own entry until the result is in:
     { type: 'fixture', date, team, opp, venue?, comp? }
   Teams and opponents: CONFIG.matches (gone: true = deleted, old games
   keep the name). Ratings are worked out every time, never stored.
   ============================================================ */

const MATCH_SUBS = ['footballMatch', 'hurlingMatch'];
const MATCH_VENUES = { home: 'Home', away: 'Away', neutral: 'Neutral' };
const MATCH_COMPS  = { league: 'League', championship: 'Championship', challenge: 'Challenge' };
const COMPARE_MIN = 8;   /* rated games before "best games vs the rest" shows */

/* Shooting out of 10: 60% accuracy, 40% how much you scored.
   Goals weigh 3, 2-pointers 2, points 1, a miss 1. Every 4 points'
   worth you score forgives one miss, and 6 points' worth is a full haul. */
const SHOOT = { accuracy: 0.6, output: 0.4, forgive: 4, haul: 6 };

let _matchTeam = 'all', _matchRange = '1y', _matchListOpen = true;

const isMatch = e => e.type === 'training' && MATCH_SUBS.includes(e.subtype);
const matchCfg   = () => CONFIG.matches;
const matchTeam  = id => matchCfg().teams.find(t => t.id === id) || null;
const allOpps    = () => Object.values(matchCfg().lists).flatMap(l => l.opponents);
const oppName    = id => allOpps().find(o => o.id === id)?.name || 'Unknown';
const sportOf    = e => e.type === 'fixture' ? matchTeam(e.team)?.sport : e.subtype === 'hurlingMatch' ? 'hurling' : 'football';
const gaa        = (g, p) => `${g || 0}-${String(p || 0).padStart(2, '0')}`;
const pct        = v => `${Math.round(v * 100)}%`;

/* ----------------------------------------------------------
   Numbers
   ---------------------------------------------------------- */
function shootingOf(m) {
  if (!m || typeof m.shots !== 'number') return null;
  const g = m.g || 0, p = m.p || 0, two = m.two || 0;
  const scores = g + p + two, value = g * 3 + two * 2 + p;
  const r = { g, points: p + two * 2, scores, value, shots: m.shots, misses: Math.max(0, m.shots - scores), accuracy: null, rating: null };
  if (!m.shots) return r;
  r.accuracy = scores / m.shots;
  const misses = Math.max(0, r.misses - value / SHOOT.forgive);
  r.rating = value ? 10 * (SHOOT.accuracy * value / (value + misses) + SHOOT.output * Math.min(1, value / SHOOT.haul)) : 0;
  return r;
}

/* Average of work rate, decisions and shooting. No shots taken: just the
   first two, so a day marking someone isn't held against you */
function matchRating(m) {
  if (!m?.work || !m?.decisions) return null;
  const s = shootingOf(m)?.rating;
  const parts = [m.work, m.decisions, ...(typeof s === 'number' ? [s] : [])];
  return Math.round(avg(parts) * 10) / 10;
}

function matchResult(m) {
  if (!m || ![m.gf, m.pf, m.ga, m.pa].every(v => typeof v === 'number')) return null;
  const d = m.gf * 3 + m.pf - m.ga * 3 - m.pa;
  return { text: `${gaa(m.gf, m.pf)} to ${gaa(m.ga, m.pa)}`, code: d > 0 ? 'W' : d < 0 ? 'L' : 'D', diff: d };
}

/* What went in before the game: last night's sleep, yesterday's food */
function matchInputs(e, entries, m = e.match || {}) {
  const night = entries.find(x => x.type === 'sleep' && x.date === e.date);
  const nut = entries.find(x => x.type === 'nutrition' && x.date === addDays(e.date, -1) && x.calories > 0);
  const kg = entries.filter(x => x.type === 'bodyweight' && x.kg > 0 && x.date <= e.date).sort((a, b) => a.date < b.date ? 1 : -1)[0]?.kg;
  const kcal = nut?.calories ?? m.kcal ?? null, carbs = m.carbs ?? null, fat = m.fat ?? null;
  return { sleep: sleepHoursOf(night), hrv: night?.hrv ?? null, rhr: night?.restingHr ?? null,
    kcal, synced: !!nut, carbs, fat, carbShare: kcal && carbs !== null ? carbs * 4 / kcal : null, fatShare: kcal && fat !== null ? fat * 9 / kcal : null,
    perKg: kg && carbs !== null ? carbs / kg : null };
}

/* Was it a real carb load, or just a lot of food? */
function carbVerdict(i) {
  if (i.carbs === null) return null;
  if (i.kcal && i.carbs * 4 + (i.fat || 0) * 9 > i.kcal * 1.1) return { tone: 'warn', text: "Carbs and fat add up to more than the calories. Check the numbers." };
  if (i.fatShare !== null && i.fatShare >= 0.35) return { tone: 'bad', text: 'Heavy on fat: more junk than carb load' };
  if (i.carbShare === null) return null;
  if (i.carbShare >= 0.55) return i.perKg === null || i.perKg >= 6 ? { tone: 'good', text: 'Proper carb load' } : { tone: 'warn', text: 'Mostly carbs, but not a lot of them' };
  return { tone: 'warn', text: 'Not much of a carb load' };
}
function carbLine(i) {
  return [i.carbShare !== null ? `${pct(i.carbShare)} carbs` : '', i.fatShare !== null ? `${pct(i.fatShare)} fat` : '',
    i.perKg !== null ? `${i.perKg.toFixed(1)} g carbs per kg` : ''].filter(Boolean).join(' · ');
}
const carbHtml = i => {
  const v = carbVerdict(i), line = carbLine(i);
  return `${line ? `<div class="mt-sub">${line}</div>` : ''}${v ? `<span class="chip chip-${v.tone}">● ${v.text}</span>` : ''}`;
};

/* ----------------------------------------------------------
   One match, in words
   ---------------------------------------------------------- */
function matchTitle(e) {
  const m = e.type === 'fixture' ? e : e.match;
  return m?.opp ? `v ${oppName(m.opp)}` : m?.team ? matchTeam(m.team)?.name || e.label : e.label;
}
const matchMeta = (m, team = true) => [team && m.team ? matchTeam(m.team)?.name : '', MATCH_COMPS[m.comp], MATCH_VENUES[m.venue]].filter(Boolean).join(' · ');

function matchCardHtml(e, entries) {
  const m = e.match;
  if (!m) return `<div class="yi-sub">${escapeHtml(e.label)}, ${e.minutes} min</div><button class="btn btn-secondary btn-sm mt-8" data-match-edit="${e.id}">Add match details</button>`;
  const res = matchResult(m), s = shootingOf(m), i = matchInputs(e, entries), r = matchRating(m);
  const line = (l, v) => v ? `<div class="mt-line"><span>${l}</span><b>${v}</b></div>` : '';
  return `<div class="yi-sub">${escapeHtml(matchMeta(m))}</div>
    ${line('Result', res && `${{ W: 'Won', L: 'Lost', D: 'Drew' }[res.code]} ${res.text}`)}
    ${line('My score', s && `${gaa(s.g, s.points)}${s.shots ? ` from ${s.shots} shot${s.shots === 1 ? '' : 's'} (${pct(s.accuracy)})` : ', no shots'}`)}
    ${line('Rating', r !== null && `${r.toFixed(1)} / 10`)}
    ${line('Breakdown', [m.work && `work ${m.work}`, m.decisions && `decisions ${m.decisions}`, s && s.rating !== null && `shooting ${s.rating.toFixed(1)}`].filter(Boolean).join(' · '))}
    ${line('Played', `${e.option === 'cameOn' ? 'Came on, ' : ''}${e.minutes} min`)}
    ${line('Night before', [i.sleep !== null && fmtHours(i.sleep), i.hrv && `HRV ${Math.round(i.hrv)}`, i.rhr && `RHR ${i.rhr}`].filter(Boolean).join(' · '))}
    ${line('Day before', [i.kcal && `${fmtInt(i.kcal)} kcal`, i.carbs !== null && `${i.carbs} g carbs`, i.fat !== null && `${i.fat} g fat`].filter(Boolean).join(' · '))}
    ${carbHtml(i)}
    ${m.note ? `<div class="yi-notes">${escapeHtml(m.note)}</div>` : ''}
    <button class="btn btn-secondary btn-sm mt-8" data-match-edit="${e.id}">Edit</button>`;
}

/* ----------------------------------------------------------
   Year page + Home countdown
   ---------------------------------------------------------- */
addYearSource(({ from, to, entries }) => entries.filter(e => (isMatch(e) || e.type === 'fixture') && e.date >= from && e.date <= to).map(e => {
  if (e.type === 'fixture') return { type: 'match', date: e.date, title: matchTitle(e),
    detail: `<div class="yi-sub">${escapeHtml(matchMeta(e))}</div>${fixtureBtns(e)}` };
  const s = shootingOf(e.match);
  return { type: 'match', date: e.date, title: matchTitle(e), ...(s ? { short: gaa(s.g, s.points) } : {}), detail: () => matchCardHtml(e, entries) };
}));

const fixtureBtns = f => `<div class="btn-group mt-8">${f.date <= todayStr() ? `<button class="btn btn-primary btn-sm" data-fixture-result="${f.id}">Add result</button>` : ''}
  <button class="btn btn-secondary btn-sm" data-fixture-edit="${f.id}">Edit fixture</button></div>`;

function nextFixtures(fixtures, today) {
  return fixtures.filter(f => f.date >= today).map(f => ({ label: `${matchTeam(f.team)?.name || 'Match'} v ${oppName(f.opp)}`, date: f.date }));
}

/* These buttons show up on several screens */
document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-match-edit], [data-fixture-result], [data-fixture-edit]');
  if (!b) return;
  const d = b.dataset;
  const e = await getEntry(d.matchEdit || d.fixtureResult || d.fixtureEdit);
  if (!e) return showToast('That match is gone.', 'error');
  if (d.matchEdit) openMatchForm({ entry: e });
  else openMatchForm({ fixture: e, mode: d.fixtureEdit ? 'fixture' : 'match' });
});

/* ----------------------------------------------------------
   The form. mode 'fixture' asks only who, where and when.
     entry   : a logged match (adds or edits its details)
     fixture : a planned one (to edit, or to turn into a result)
   ---------------------------------------------------------- */
async function openMatchForm({ entry = null, fixture = null, mode = 'match', sport = null } = {}) {
  const today = todayStr(), entries = await getAllEntries(), isFix = mode === 'fixture';
  /* Logged from the Log tab on a day with a fixture: start from it */
  if (entry && !entry.match && !fixture) {
    const same = entries.filter(e => e.type === 'fixture' && e.date === entry.date && sportOf(e) === sportOf(entry));
    if (same.length === 1) fixture = same[0];
  }
  /* The result of a fixture whose session is already logged: add to it, don't log it twice */
  if (fixture && !entry && !isFix) {
    const same = entries.filter(e => isMatch(e) && !e.match && e.date === fixture.date && sportOf(e) === sportOf(fixture));
    if (same.length === 1) entry = same[0];
  }
  const m = { ...(entry?.match || fixture || {}) };
  const onlySport = entry ? sportOf(entry) : sport;
  const sel = { venue: m.venue || null, comp: m.comp || null, work: m.work || null, decisions: m.decisions || null,
    option: entry?.option || null };
  const teams = matchCfg().teams.filter(t => (!t.gone || t.id === m.team) && (!onlySport || t.sport === onlySport));

  const pills = (key, opts) => `<div class="pill-group">${Object.entries(opts).map(([k, l]) => `<button class="pill" data-mp="${key}" data-v="${k}">${l}</button>`).join('')}</div>`;
  const num = (id, label, v, ph = '') => `<label class="mt-num"><span>${label}</span><input type="text" inputmode="numeric" autocomplete="off" class="input-field mono" id="mf-${id}" value="${v ?? ''}" placeholder="${ph}"></label>`;
  const scale = key => `<div class="mt-scale">${Array.from({ length: 10 }, (_, i) => `<button data-mp="${key}" data-v="${i + 1}" aria-label="${i + 1} out of 10">${i + 1}</button>`).join('')}</div>`;
  const head = t => `<div class="section-label mt-head">${t}</div>`;

  const c = document.createElement('div');
  c.innerHTML = `<div class="goal-form">
    <label class="goal-field"><span>Date</span><input type="date" id="mf-date" class="input-field" ${isFix ? '' : `max="${today}"`} value="${entry?.date || fixture?.date || (isFix ? '' : today)}"></label>
    <label class="goal-field"><span>Team</span><select id="mf-team" class="input-field"><option value="">Pick a team</option>
      ${teams.map(t => `<option value="${t.id}"${t.id === m.team ? ' selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}<option value="__new">+ Add new team</option></select></label>
    <div class="goal-form hidden" id="mf-newteam">
      <label class="goal-field"><span>New team</span><input type="text" id="mf-tname" class="input-field" maxlength="40" placeholder="e.g. Intermediate Football"></label>
      <label class="goal-field"><span>Sport</span><select id="mf-tsport" class="input-field">${['hurling', 'football'].filter(s => !onlySport || s === onlySport).map(s => `<option value="${s}">${capFirst(s)}</option>`).join('')}</select></label>
      <label class="goal-field"><span>Opponents list</span><select id="mf-tlist" class="input-field">${matchListOptions()}</select></label></div>
    <label class="goal-field"><span>Opponent</span><select id="mf-opp" class="input-field"></select></label>
    <label class="goal-field hidden" id="mf-newopp"><span>New opponent</span><input type="text" id="mf-oname" class="input-field" maxlength="40" placeholder="Club name"></label>
    <div class="goal-field"><span>Competition</span>${pills('comp', MATCH_COMPS)}</div>
    <div class="goal-field"><span>Where</span>${pills('venue', MATCH_VENUES)}</div>
    ${isFix ? '' : `
      ${head('Final score')}
      <div class="mt-nums">${num('gf', 'Us: goals', m.gf)}${num('pf', 'points', m.pf)}${num('ga', 'Them: goals', m.ga)}${num('pa', 'points', m.pa)}</div>
      ${entry ? '' : `${head('You played')}
        ${pills('option', { cameOn: 'Came on', fullGame: 'Full game' })}
        <div class="mt-nums two">${num('min', 'Minutes', null)}${num('rpe', 'Effort (RPE 1 to 10)', null)}</div>`}
      ${head('Your shooting')}
      <div class="mt-nums">${num('g', 'Goals', m.g)}${num('p', 'Points', m.p)}<div id="mf-twowrap">${num('two', '2-pointers', m.two)}</div>${num('shots', 'Total shots', m.shots)}</div>
      <div class="mt-sub" id="mf-shoot"></div>
      ${head('Work rate')}${scale('work')}
      ${head('Decisions')}${scale('decisions')}
      <div class="mt-overall" id="mf-overall"></div>
      ${head('Food the day before')}
      <div class="mt-nums three" id="mf-food"></div>
      <div id="mf-carb"></div>
      <label class="goal-field"><span>Note (optional)</span><input type="text" id="mf-note" class="input-field" maxlength="200" value="${escapeHtml(m.note || '')}"></label>`}
    <button class="btn btn-primary btn-full" id="mf-save">${isFix ? 'Save fixture' : 'Save match'}</button>
    ${isFix && fixture ? '<button class="btn btn-ghost btn-full" id="mf-del" style="color:var(--red);">Delete fixture</button>' : ''}
    ${entry?.match ? '<button class="btn btn-ghost btn-full" id="mf-clear" style="color:var(--red);">Remove match details</button>' : ''}
    ${entry && !entry.match ? '<button class="btn btn-ghost btn-full" id="mf-skip">Skip for now</button>' : ''}</div>`;
  openModal({ title: isFix ? (fixture ? 'Edit fixture' : 'Add fixture') : entry?.match ? 'Edit match' : 'Match details', content: c });

  const $ = s => c.querySelector(s);
  /* '' -> null, a whole number -> number, anything else -> NaN */
  const val = id => { const t = $(`#mf-${id}`)?.value.trim().replace(',', ''); return !t ? null : /^\d+$/.test(t) ? +t : NaN; };
  const teamNow = () => $('#mf-team').value === '__new' ? { sport: $('#mf-tsport').value, list: $('#mf-tlist').value } : matchTeam($('#mf-team').value);

  function drawOpps(keep) {
    const list = matchCfg().lists[teamNow()?.list];
    const opps = list ? list.opponents.filter(o => !o.gone || o.id === keep) : [];
    if (keep && !opps.some(o => o.id === keep) && !teamNow()) opps.push({ id: keep, name: oppName(keep) });
    $('#mf-opp').innerHTML = `<option value="">${teamNow() ? 'Pick an opponent' : 'Pick your team first'}</option>${opps.map(o =>
      `<option value="${o.id}"${o.id === keep ? ' selected' : ''}>${escapeHtml(o.name)}</option>`).join('')}${teamNow() ? '<option value="__new">+ Add new opponent</option>' : ''}`;
    $('#mf-newopp').classList.add('hidden');
  }
  function onTeam(keep) {
    $('#mf-newteam').classList.toggle('hidden', $('#mf-team').value !== '__new');
    drawOpps(keep);
    if (!isFix) { $('#mf-twowrap').classList.toggle('hidden', (teamNow()?.sport || onlySport) !== 'football'); presetPlay(); live(); }
  }
  function presetPlay() {
    if (entry || !sel.option) return;
    const act = CONFIG.activities[`${teamNow()?.sport || onlySport || 'football'}Match`];
    $('#mf-min').value = act.minutes[sel.option]; $('#mf-rpe').value = act.rpe[sel.option];
  }
  /* The numbers as typed; NaN and empty ones left out */
  function typed() {
    const out = {};
    ['gf', 'pf', 'ga', 'pa', 'g', 'p', 'two', 'shots', 'kcal', 'carbs', 'fat'].forEach(k => { const v = val(k); if (Number.isInteger(v)) out[k] = v; });
    if ((teamNow()?.sport || onlySport) !== 'football') delete out.two;
    if (sel.work) out.work = +sel.work;
    if (sel.decisions) out.decisions = +sel.decisions;
    return out;
  }
  function live() {
    const t = typed(), s = shootingOf(t), r = matchRating(t);
    $('#mf-shoot').textContent = !s ? '' : s.scores > s.shots ? 'More scores than shots. Check the numbers.'
      : s.shots ? `${s.scores} from ${s.shots}, ${pct(s.accuracy)}. Shooting rating ${s.rating.toFixed(1)}` : 'No shots: your overall is work rate and decisions only.';
    $('#mf-overall').innerHTML = r === null ? '<span>Overall</span><i>Tap work rate and decisions</i>' : `<span>Overall</span><b class="mono">${r.toFixed(1)}</b><i>/ 10</i>`;
    $('#mf-carb').innerHTML = carbHtml(matchInputs({ date: $('#mf-date').value || today }, entries, t));
  }
  /* Calories come from MyFitnessPal when that day has them */
  function drawFood() {
    const was = k => $(`#mf-${k}`) ? $(`#mf-${k}`).value : m[k];
    const keep = { kcal: was('kcal'), carbs: was('carbs'), fat: was('fat') };
    const i = matchInputs({ date: $('#mf-date').value || today }, entries, {});
    $('#mf-food').innerHTML = `${i.synced ? `<div class="mt-num"><span>Calories</span><b class="mono mt-fixed">${fmtInt(i.kcal)}</b></div>` : num('kcal', 'Calories', keep.kcal)}
      ${num('carbs', 'Carbs (g)', keep.carbs)}${num('fat', 'Fat (g)', keep.fat)}`;
    $('#mf-food').querySelectorAll('input').forEach(x => x.addEventListener('input', live));
  }
  const mark = () => c.querySelectorAll('[data-mp]').forEach(b => b.classList.toggle('selected', String(sel[b.dataset.mp]) === b.dataset.v));

  c.querySelectorAll('[data-mp]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.mp;
    sel[k] = String(sel[k]) === b.dataset.v && k !== 'option' ? null : b.dataset.v;
    mark();
    if (k === 'option') presetPlay();
    if (!isFix) live();
  }));
  $('#mf-team').addEventListener('change', () => { onTeam(); if ($('#mf-team').value === '__new') $('#mf-tname').focus(); });
  $('#mf-tsport').addEventListener('change', () => onTeam());
  $('#mf-tlist').addEventListener('change', () => drawOpps());
  $('#mf-opp').addEventListener('change', () => {
    const isNew = $('#mf-opp').value === '__new';
    $('#mf-newopp').classList.toggle('hidden', !isNew); if (isNew) $('#mf-oname').focus();
  });
  if (!isFix) {
    drawFood();
    $('#mf-date').addEventListener('change', () => { drawFood(); live(); });
    c.querySelectorAll('.mt-nums input').forEach(x => x.addEventListener('input', live));
  }
  mark(); onTeam(m.opp);

  $('#mf-skip')?.addEventListener('click', closeModal);
  $('#mf-del')?.addEventListener('click', () => confirmAction(`Delete the fixture ${escapeHtml(matchTitle(fixture))} on ${fmtDate(fixture.date)}?`, async () => {
    await deleteEntry(fixture.id); showToast('Fixture deleted.'); rerenderOpenScreen();
  }));
  $('#mf-clear')?.addEventListener('click', () => confirmAction('Remove the match details? The session itself stays in your log.', async () => {
    const { match, ...rest } = entry;
    await putEntry(rest); showToast('Details removed.'); rerenderOpenScreen();
  }));

  let saving = false;
  $('#mf-save').addEventListener('click', async () => {
    const err = t => showToast(t, 'error');
    const date = $('#mf-date').value;
    if (!date) return err('Pick a date.');
    if (!isFix && date > today) return err('That date is still to come. Add it as a fixture.');
    if (!$('#mf-team').value) return err('Pick a team.');
    if ($('#mf-team').value === '__new' && !$('#mf-tname').value.trim()) return err('Name the new team.');
    if (!$('#mf-opp').value) return err('Pick an opponent.');
    if ($('#mf-opp').value === '__new' && !$('#mf-oname').value.trim()) return err('Name the new opponent.');
    let details = {}, play = null;
    if (!isFix) {
      if (['gf', 'pf', 'ga', 'pa', 'g', 'p', 'two', 'shots', 'kcal', 'carbs', 'fat'].some(k => Number.isNaN(val(k)))) return err('Use whole numbers only.');
      details = typed();
      const parts = ['gf', 'pf', 'ga', 'pa'].filter(k => k in details).length;
      if (parts && parts < 4) return err('Fill in all four score boxes, 0 for none.');
      const scores = (details.g || 0) + (details.p || 0) + (details.two || 0);
      if (scores && !('shots' in details)) return err('Add how many shots you took.');
      if ('shots' in details && scores > details.shots) return err('You have more scores than shots.');
      if (details.shots > 60 || details.carbs > 1500 || details.fat > 600 || details.kcal > 10000) return err('One of those numbers looks too big.');
      if (!entry) {
        const min = val('min'), rpe = val('rpe');
        if (!sel.option) return err('Pick came on or full game.');
        if (!(min >= 1 && min <= 200)) return err('Enter your minutes.');
        if (!(rpe >= 1 && rpe <= 10)) return err('Effort is 1 to 10.');
        play = { min, rpe };
      }
    }
    if (saving) return;
    saving = true;
    const team = $('#mf-team').value === '__new' ? addMatchTeam($('#mf-tname').value.trim(), $('#mf-tsport').value, $('#mf-tlist').value) : $('#mf-team').value;
    const opp = $('#mf-opp').value === '__new' ? addOpponent(matchTeam(team).list, $('#mf-oname').value.trim()) : $('#mf-opp').value;
    const who = { team, opp, ...(sel.venue ? { venue: sel.venue } : {}), ...(sel.comp ? { comp: sel.comp } : {}) };

    if (isFix) {
      await putEntry({ id: fixture?.id || newId(), date, type: 'fixture', ...who });
      closeModal(); showToast(`Fixture saved: v ${oppName(opp)}, ${fmtDate(date)}.`, 'success'); return rerenderOpenScreen();
    }
    const note = $('#mf-note').value.trim();
    const match = { ...who, ...details, ...(note ? { note } : {}) };
    let e = entry && { ...entry, date, match };
    if (!e) {
      const key = `${matchTeam(team).sport}Match`, act = CONFIG.activities[key], o = sel.option;
      e = { id: newId(), date, type: 'training', subtype: key, label: act.label + (o === 'cameOn' ? ' (sub)' : ''), option: o, category: matchTeam(team).sport,
        minutes: play.min, rpe: play.rpe, load: calcLoad(play.min, play.rpe), manual: play.min !== act.minutes[o] || play.rpe !== act.rpe[o], match };
    }
    await putEntry(e);
    if (fixture) await deleteEntry(fixture.id);
    const r = matchRating(match);
    closeModal(); showToast(`Match saved${r !== null ? `: ${r.toFixed(1)} / 10` : ''}.`, 'success'); rerenderOpenScreen();
  });
}

/* ----------------------------------------------------------
   Teams and opponents
   ---------------------------------------------------------- */
const matchListOptions = (cur = '') => Object.entries(matchCfg().lists).map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${escapeHtml(l.name)}</option>`).join('');
const sameName = (a, b) => a.name.trim().toLowerCase() === b.trim().toLowerCase();

/* Both add a new one, or bring back a deleted one with that name. Return its id */
function addMatchTeam(name, sport, list) {
  let t = matchCfg().teams.find(x => sameName(x, name) && x.sport === sport);
  if (t) delete t.gone; else matchCfg().teams.push(t = { id: newId(), name, sport, list });
  saveConfig();
  return t.id;
}
function addOpponent(list, name) {
  const l = matchCfg().lists[list].opponents;
  let o = l.find(x => sameName(x, name));
  if (o) delete o.gone; else l.push(o = { id: newId(), name });
  saveConfig();
  return o.id;
}

function buildMatchSettingsCard() {
  const cfg = matchCfg(), live = l => l.filter(x => !x.gone);
  return card('Teams and opponents', `
    <div class="form-sublabel">Deleting one keeps its past games.</div>
    ${live(cfg.teams).map(t => `<div class="nw-asset src-edit"><input type="text" class="input-field" maxlength="40" data-mt-name="${t.id}" value="${escapeHtml(t.name)}" aria-label="Team name">
      <button class="icon-btn entry-del" data-mt-del="${t.id}" aria-label="Delete ${escapeHtml(t.name)}">×</button></div>`).join('')}
    <div class="form-sublabel">Add a team when you log a match or fixture.</div>
    ${Object.entries(cfg.lists).map(([k, l]) => `<div class="section-label" style="margin:14px 0 6px;">${escapeHtml(l.name)} opponents</div>
      <div class="mt-opps">${live(l.opponents).map(o => `<span class="we-chip">${escapeHtml(o.name)}<button class="we-x" data-mo-del="${o.id}" data-list="${k}" aria-label="Remove ${escapeHtml(o.name)}">×</button></span>`).join('')}</div>
      <div class="nw-asset src-edit mt-8"><input type="text" class="input-field" maxlength="40" data-mo-new="${k}" placeholder="New opponent" aria-label="New ${escapeHtml(l.name)} opponent">
        <button class="btn btn-secondary btn-sm" data-mo-add="${k}">Add</button></div>`).join('')}`);
}

function attachMatchSettingsHandlers(body) {
  const cfg = matchCfg();
  body.querySelectorAll('[data-mt-name]').forEach(inp => inp.addEventListener('change', () => {
    const t = matchTeam(inp.dataset.mtName), name = inp.value.trim();
    if (!name || cfg.teams.some(x => x !== t && !x.gone && sameName(x, name))) { inp.value = t.name; return showToast(name ? 'You already have a team with that name.' : 'A team needs a name.', 'error'); }
    t.name = name; saveConfig(); showToast('Team renamed.');
  }));
  body.querySelectorAll('[data-mt-del]').forEach(b => b.addEventListener('click', () => {
    const t = matchTeam(b.dataset.mtDel);
    confirmAction(`Delete the team "${escapeHtml(t.name)}"? Its past games stay.`, () => { t.gone = true; saveConfig(); renderSettings(); });
  }));
  body.querySelectorAll('[data-mo-del]').forEach(b => b.addEventListener('click', () => {
    cfg.lists[b.dataset.list].opponents.find(o => o.id === b.dataset.moDel).gone = true;
    saveConfig(); showToast('Opponent removed. Past games keep the name.'); renderSettings();
  }));
  body.querySelectorAll('[data-mo-add]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.moAdd, name = body.querySelector(`[data-mo-new="${k}"]`).value.trim();
    if (!name) return showToast('Type the club name.', 'error');
    addOpponent(k, name); showToast(`${name} added.`); renderSettings();
  }));
}

/* ----------------------------------------------------------
   The page
   ---------------------------------------------------------- */
function matchTotals(list) {
  const res = list.map(e => matchResult(e.match)).filter(Boolean), n = c => res.filter(r => r.code === c).length;
  const shots = list.map(e => shootingOf(e.match)).filter(Boolean), sum = f => shots.reduce((a, s) => a + f(s), 0);
  const ratings = list.map(e => matchRating(e.match)).filter(r => r !== null);
  return { played: list.length, scored: res.length, w: n('W'), d: n('D'), l: n('L'), games: shots.length,
    g: sum(s => s.g), p: sum(s => s.points), value: sum(s => s.value), scores: sum(s => s.scores), shots: sum(s => s.shots),
    rating: ratings.length ? avg(ratings) : null, min: list.length ? avg(list.map(e => e.minutes || 0)) : null };
}

function teamCardHtml(team, list) {
  const t = matchTotals(list);
  const comps = Object.keys(MATCH_COMPS).map(k => [k, matchTotals(list.filter(e => e.match.comp === k))]).filter(([, x]) => x.scored);
  return `<div class="card"><div class="card-title-row"><div class="goal-name">${escapeHtml(team.name)}</div><span class="mt-sub">${t.played} played</span></div>
    <div class="big-stats">
      ${bigStat(t.scored ? `${t.w}-${t.d}-${t.l}` : '--', 'W-D-L')}
      ${bigStat(t.games ? gaa(t.g, t.p) : '--', 'My total', t.games ? `${fmt1(round1(t.value / t.games))} a game` : '')}
      ${bigStat(t.rating !== null ? t.rating.toFixed(1) : '--', 'Avg rating', `${Math.round(t.min)} min a game`)}
    </div>
    ${t.shots ? `<div class="metric-ly">Shooting: <b class="mono">${t.scores} from ${t.shots}</b> (${pct(t.scores / t.shots)})</div>` : ''}
    ${comps.length ? `<div class="metric-ly">${comps.map(([k, x]) => `${MATCH_COMPS[k]} <b class="mono">${x.w}-${x.d}-${x.l}</b>`).join(' · ')}</div>` : ''}</div>`;
}

/* Top third of rated games against the others. Only rows with 2+ games on each side */
function compareHtml(list, entries) {
  const rated = list.map(e => ({ r: matchRating(e.match), i: matchInputs(e, entries) })).filter(x => x.r !== null).sort((a, b) => b.r - a.r);
  if (rated.length < COMPARE_MIN) return `<div class="card"><div class="card-title">Best games vs the rest</div>
    <p class="text-secondary" style="font-size:13px;">Shows what your best games had in common once ${COMPARE_MIN} are rated. ${rated.length} so far.</p></div>`;
  const n = Math.ceil(rated.length / 3), best = rated.slice(0, n), rest = rated.slice(n);
  const rows = [['Rating', x => x.r, v => v.toFixed(1)], ['Sleep', x => x.i.sleep, fmtHours], ['HRV', x => x.i.hrv, _whole], ['Calories', x => x.i.kcal, fmtInt],
    ['Carbs (g)', x => x.i.carbs, _whole], ['Carbs, % of food', x => x.i.carbShare, pct], ['Fat (g)', x => x.i.fat, _whole], ['Fat, % of food', x => x.i.fatShare, pct]]
    .map(([label, f, fmt]) => { const a = best.map(f).filter(v => v !== null), b = rest.map(f).filter(v => v !== null);
      return a.length > 1 && b.length > 1 ? `<tr><td>${label}</td><td class="mono"><b>${fmt(avg(a))}</b></td><td class="mono">${fmt(avg(b))}</td></tr>` : ''; }).join('');
  return `<div class="card"><div class="card-title">Best games vs the rest</div>
    <table class="mig-table totals-table"><thead><tr><th>Average</th><th>Best ${n}</th><th>Other ${rest.length}</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="form-sublabel" style="margin-top:8px;">Sleep and HRV are the night before, food is the day before. A few games can mislead, so treat it as a hint.</p></div>`;
}

function buildMatchesView(entries) {
  const today = todayStr(), cfg = matchCfg();
  const every = entries.filter(isMatch).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const fixtures = entries.filter(e => e.type === 'fixture').sort((a, b) => a.date < b.date ? -1 : 1);
  const used = new Set(every.map(e => e.match?.team));
  const teams = cfg.teams.filter(t => !t.gone || used.has(t.id));
  if (_matchTeam !== 'all' && !teams.some(t => t.id === _matchTeam)) _matchTeam = 'all';
  const pick = e => _matchTeam === 'all' || (e.match || e).team === _matchTeam;
  const from = rangeStart(_matchRange, every[every.length - 1]?.date);
  const list = every.filter(e => pick(e) && e.date >= from), done = list.filter(e => e.match);
  const due = fixtures.filter(f => f.date <= today), coming = fixtures.filter(f => f.date > today && pick(f));

  const fxRow = f => `<div class="entry-row mt-fx"><span>${fmtDate(f.date)}</span><span class="entry-main"><b>${escapeHtml(matchTitle(f))}</b><i class="mt-meta">${escapeHtml(matchMeta(f))}</i></span>
    ${f.date <= today ? `<button class="btn btn-primary btn-sm" data-fixture-result="${f.id}">Add result</button>` : ''}
    <button class="btn btn-secondary btn-sm" data-fixture-edit="${f.id}">Edit</button></div>`;
  const row = e => {
    const res = matchResult(e.match), s = shootingOf(e.match), r = matchRating(e.match);
    return `<button class="entry-row entry-btn" style="width:100%;" data-match-open="${e.id}"><span>${fmtDate(e.date)}</span>
      <span class="entry-main"><b>${escapeHtml(matchTitle(e))}</b><i class="mt-meta">${e.match ? [res && `${res.code} ${res.text}`, escapeHtml(matchMeta(e.match, _matchTeam === 'all'))].filter(Boolean).join(' · ') : 'No details yet. Tap to add'}</i></span>
      <span class="mt-end"><b class="mono">${s ? gaa(s.g, s.points) : ''}</b>${r !== null ? `<i class="mono">${r.toFixed(1)}</i>` : ''}</span></button>`;
  };

  const div = document.createElement('div');
  div.id = 'matches-view';
  div.innerHTML = `
    <div class="btn-group" style="margin-bottom:12px;"><button class="btn btn-secondary btn-full" data-match-new="fixture">+ Fixture</button>
      <button class="btn btn-primary btn-full" data-match-new="match">+ Log match</button></div>
    ${due.length ? `<div class="card"><div class="card-title">Result needed</div>${due.map(fxRow).join('')}</div>` : ''}
    <div class="pill-group" style="margin-bottom:10px;">${[{ id: 'all', name: 'All' }, ...teams].map(t => `<button class="pill${_matchTeam === t.id ? ' selected' : ''}" data-match-team="${t.id}">${escapeHtml(t.name)}</button>`).join('')}</div>
    ${rangePills(_matchRange, 'match-range')}
    ${coming.length ? `<div class="card"><div class="card-title">Coming up</div>${coming.map(fxRow).join('')}</div>` : ''}
    ${teams.map(t => [t, done.filter(e => e.match.team === t.id)]).filter(([, l]) => l.length).map(([t, l]) => teamCardHtml(t, l)).join('')}
    <div class="card" data-rating-card><div class="card-title">My rating</div><div data-chart></div></div>
    ${compareHtml(done, entries)}
    <div class="card"><details class="metric-list" id="match-list" style="margin-top:0;"${_matchListOpen ? ' open' : ''}><summary>Matches (${list.length})</summary>
      ${list.map(row).join('') || '<p class="text-secondary" style="font-size:13px;">No matches here yet.</p>'}</details></div>
    <details class="card mt-how"><summary>How the rating works</summary>
      <p>Overall is the average of work rate, decisions and shooting. With no shots, it's just the first two.</p>
      <p>Shooting is 60% accuracy and 40% how much you scored. A goal counts 3, a football 2-pointer 2, a point 1. Every ${SHOOT.forgive} points' worth you score forgives one miss, and ${SHOOT.haul} points' worth earns the full 40%.</p></details>`;

  const pts = done.map(e => ({ e, r: matchRating(e.match) })).filter(x => x.r !== null).reverse();
  const chart = pts.length ? metricChart({ from, to: today, goal: null, fmt: v => fmt1(v), pad: 1, aria: 'Match rating over time',
    series: [{ label: 'Rating', color: CHART_BLUE, points: pts.map(({ e, r }) => ({ x: e.date, y: r, tip: `<b>${fmtDate(e.date)}</b><br>${escapeHtml(matchTitle(e))}<br>${r.toFixed(1)} / 10` })) }] }) : null;
  if (chart) div.querySelector('[data-chart]').appendChild(chart); else div.querySelector('[data-rating-card]').remove();

  const on = (sel, fn) => div.querySelectorAll(sel).forEach(el => el.addEventListener('click', () => fn(el.dataset)));
  on('[data-match-new]',   d => openMatchForm({ mode: d.matchNew }));
  on('[data-match-team]',  d => { _matchTeam = d.matchTeam; renderProgress(); });
  on('[data-match-range]', d => { _matchRange = d.matchRange; renderProgress(); });
  on('[data-match-open]',  d => {
    const e = every.find(x => x.id === d.matchOpen);
    if (!e.match) return openMatchForm({ entry: e });
    openModal({ title: `${escapeHtml(matchTitle(e))} · ${fmtDate(e.date)}`, content: matchCardHtml(e, entries) });
  });
  div.querySelector('#match-list').addEventListener('toggle', ev => { _matchListOpen = ev.target.open; });
  return [div];
}
