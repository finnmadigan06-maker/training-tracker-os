/* ============================================================
   WEEKLY CHECKS  --  card on the Week screen
   Fasted waist, bench top set (e1RM) and Bronco time, saved
   per week in the week record (see setWeekRec in data.js).
   Not part of the Week Score.
   ============================================================ */

/* Weeks (Mondays, oldest first) whose record has a value for field */
function weeksWith(field) {
  const weeks = loadWeeks();
  return Object.keys(weeks).filter(m => typeof weeks[m][field] === 'number').sort();
}

function fmtWeekOf(mondayStr) {
  const d = strToDate(mondayStr);
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

/* Grey change chip with arrow, e.g. "▼ 0.8 cm vs last week" */
function checkChangeChip(diff, unit, vs) {
  if (Math.abs(diff) < 0.05) return `<span class="chip chip-none">${STATUS_ARROW.same} No change ${vs}</span>`;
  return `<span class="chip chip-none">${STATUS_ARROW[diff > 0 ? 'up' : 'down']} ${Math.abs(diff).toFixed(1)} ${unit} ${vs}</span>`;
}

/* ----------------------------------------------------------
   Card
   ---------------------------------------------------------- */
function buildWeeklyChecksCard(mondayStr) {
  const div = document.createElement('div');
  div.className = 'card';
  div.id = 'weekly-checks';
  div.innerHTML = `
    <div class="card-title">Weekly checks</div>
    ${waistRowHtml(mondayStr)}
    ${benchRowHtml(mondayStr)}
    ${squatRowHtml(mondayStr)}
    ${broncoRowHtml(mondayStr)}
    ${shootingRowHtml(mondayStr)}
    ${moneyRowHtml(mondayStr)}`;
  return div;
}

function waistRowHtml(mondayStr) {
  const rec  = getWeekRec(mondayStr);
  const all  = weeksWith('waist');
  const weeks = loadWeeks();
  let chips = '';
  if (typeof rec.waist === 'number') {
    const before = all.filter(m => m < mondayStr);
    const prev   = before[before.length - 1];
    const first  = all[0];
    if (!prev) {
      chips = `<span class="wc-note">First waist logged</span>`;
    } else {
      /* vs the previous logged waist (named by week if not last week), and vs the first */
      const vs = prev === addWeeks(mondayStr, -1) ? 'vs last week' : `vs w/c ${fmtWeekOf(prev)}`;
      chips += checkChangeChip(rec.waist - weeks[prev].waist, 'cm', vs);
      chips += checkChangeChip(rec.waist - weeks[first].waist, 'cm', `vs first (${fmtWeekOf(first)})`);
    }
  }
  return `
    <div class="wc-row">
      <div class="wc-head">
        <div class="form-label">Fasted waist
          <div class="form-sublabel">cm, morning before food</div></div>
        <div class="wc-inputs">
          <input type="number" step="0.1" min="40" max="200" inputmode="decimal"
            class="input-field input-field-sm" id="wc-waist" placeholder="cm"
            value="${rec.waist ?? ''}" style="width:80px;">
        </div>
      </div>
      ${chips ? `<div class="wc-chips">${chips}</div>` : ''}
    </div>`;
}

function benchRowHtml(mondayStr) {
  const rec   = getWeekRec(mondayStr);
  const weeks = loadWeeks();
  const has   = typeof rec.benchKg === 'number' && typeof rec.benchReps === 'number';

  let chip = '';
  if (has) {
    const e = estimated1RM(rec.benchKg, rec.benchReps);
    chip = `<span class="chip chip-${benchBand(e)}">● e1RM ${e.toFixed(1)} kg</span>`;
  }

  /* Last 4 weeks with a full top set, up to this week, newest first */
  const recent = weeksWith('benchKg')
    .filter(m => m <= mondayStr && typeof weeks[m].benchReps === 'number')
    .slice(-4).reverse();
  const list = recent.length ? `
    <div class="wc-list">
      ${recent.map(m => {
        const w = weeks[m], e = estimated1RM(w.benchKg, w.benchReps);
        return `
          <div class="wc-list-row">
            <span class="wc-list-date">${m === mondayStr ? 'This week' : `w/c ${fmtWeekOf(m)}`}</span>
            <span class="mono">${fmt1(w.benchKg)} x ${w.benchReps}</span>
            <span class="wc-e1rm mono band-${benchBand(e)}"><i class="wc-dot dot-${benchBand(e)}"></i>${e.toFixed(1)}</span>
          </div>`;
      }).join('')}
    </div>` : '';

  const c = { ...CONFIG.weeklyChecks.bench, goal: metricTarget('bench').value };
  const kgs = weeksWith('benchKg').filter(m => m <= mondayStr).map(m => weeks[m].benchKg);
  const bestKg = kgs.length ? Math.max(...kgs) : null;
  return `
    <div class="wc-row">
      <div class="wc-head">
        <div class="form-label">Bench top set
          <div class="form-sublabel">Green ${c.green}+, amber ${c.amber}+</div></div>
        <div class="wc-inputs">
          <input type="number" step="0.5" min="1" max="400" inputmode="decimal"
            class="input-field input-field-sm" id="wc-bench-kg" placeholder="kg"
            value="${rec.benchKg ?? ''}" style="width:72px;">
          <span class="wc-x">x</span>
          <input type="number" step="1" min="1" max="30" inputmode="numeric"
            class="input-field input-field-sm" id="wc-bench-reps" placeholder="reps"
            value="${rec.benchReps ?? ''}" style="width:60px;">
        </div>
      </div>
      ${chip ? `<div class="wc-chips">${chip}</div>` : ''}
      <div class="goal-stats wc-stats">
        <div><b class="mono">${bestKg !== null ? `${fmt1(bestKg)} kg` : '--'}</b><span>Best top set</span></div>
        <div><b class="mono">${fmt1(c.goal)} kg</b><span>Goal</span></div>
        <div><b class="mono">${bestKg === null ? '--' : bestKg >= c.goal ? 'Done' : `${fmt1(round1(c.goal - bestKg))} kg`}</b><span>${bestKg !== null && bestKg >= c.goal ? 'Goal hit' : 'To go'}</span></div>
      </div>
      ${list}
    </div>`;
}

function broncoRowHtml(mondayStr) {
  const rec   = getWeekRec(mondayStr);
  const weeks = loadWeeks();
  const mt    = metricTarget('bronco');   /* season goal, else the Settings time to beat */
  const c     = { ...CONFIG.weeklyChecks.bronco, seasonTarget: mt.value };
  const logged = weeksWith('broncoSec');

  const loggedBest = logged.length ? Math.min(...logged.map(m => weeks[m].broncoSec)) : null;
  const best   = loggedBest !== null && loggedBest < c.priorBest ? loggedBest : c.priorBest;
  const toGo   = best - c.goal;
  /* Season 1 counts only times logged since the season started */
  const seasonStart = mt.goal ? mt.goal.start : '2027-01-04';
  const seasonBeaten = logged.some(m => m >= weekStartStr(seasonStart) && (mt.goal ? weeks[m].broncoSec <= c.seasonTarget : weeks[m].broncoSec < c.seasonTarget));

  let chip = '';
  if (typeof rec.broncoSec === 'number') {
    const s = rec.broncoSec;
    chip = `<span class="chip chip-${broncoBand(s)}">● ${fmtMmss(s)}</span>`;
    if (s === best && loggedBest === s) chip += `<span class="wc-note wc-pb">Best time</span>`;
  } else {
    const before = logged.filter(m => m < mondayStr);
    const last   = before[before.length - 1];
    if (last) {
      const ago = Math.round(daysDiff(last, mondayStr) / 7);
      chip = `<span class="wc-note">Last ${fmtMmss(weeks[last].broncoSec)}, w/c ${fmtWeekOf(last)}
        (${ago} week${ago === 1 ? '' : 's'} ago)</span>${ago >= 4 ? '<span class="badge badge-blue">Due</span>' : ''}`;
    }
  }

  return `
    <div class="wc-row">
      <div class="wc-head">
        <div class="form-label">Bronco
          <div class="form-sublabel">Optional, about every 4 weeks</div></div>
        <div class="wc-inputs">
          <input type="text" inputmode="numeric" autocomplete="off"
            class="input-field input-field-sm" id="wc-bronco" placeholder="m:ss"
            value="${typeof rec.broncoSec === 'number' ? fmtMmss(rec.broncoSec) : ''}" style="width:80px;">
        </div>
      </div>
      ${chip ? `<div class="wc-chips">${chip}</div>` : ''}
      <div class="goal-stats wc-stats">
        <div><b class="mono">${fmtMmss(best)}</b><span>Best</span></div>
        <div><b class="mono">${seasonBeaten ? '✓' : `&lt; ${fmtMmss(c.seasonTarget)}`}</b><span>${seasonBeaten ? `Season 1 done (beat ${fmtMmss(c.seasonTarget)})` : 'Season 1 target'}</span></div>
        <div><b class="mono">${fmtMmss(c.goal)}</b><span>${toGo > 0 ? `Goal, ${toGo}s to go` : 'Goal hit'}</span></div>
      </div>
    </div>`;
}

/* Squat top set: kg x reps, best and goal (no colour bands) */
function squatRowHtml(mondayStr) {
  const rec = getWeekRec(mondayStr), weeks = loadWeeks(), c = { goal: metricTarget('squat').value || 0 };
  const kgs = weeksWith('squatKg').filter(m => m <= mondayStr).map(m => weeks[m].squatKg);
  const best = kgs.length ? Math.max(...kgs) : null;
  const stats = c.goal > 0 ? `
      <div class="goal-stats wc-stats">
        <div><b class="mono">${best !== null ? `${fmt1(best)} kg` : '--'}</b><span>Best top set</span></div>
        <div><b class="mono">${fmt1(c.goal)} kg</b><span>Goal</span></div>
        <div><b class="mono">${best === null ? '--' : best >= c.goal ? 'Done' : `${fmt1(round1(c.goal - best))} kg`}</b><span>${best !== null && best >= c.goal ? 'Goal hit' : 'To go'}</span></div>
      </div>` : best !== null ? `<div class="wc-chips"><span class="wc-note">Best top set ${fmt1(best)} kg. Set a goal in Settings.</span></div>` : '';
  return `
    <div class="wc-row">
      <div class="wc-head">
        <div class="form-label">Squat top set
          <div class="form-sublabel">kg x reps</div></div>
        <div class="wc-inputs">
          <input type="number" step="0.5" min="1" max="500" inputmode="decimal"
            class="input-field input-field-sm" id="wc-squat-kg" placeholder="kg"
            value="${rec.squatKg ?? ''}" style="width:72px;">
          <span class="wc-x">x</span>
          <input type="number" step="1" min="1" max="30" inputmode="numeric"
            class="input-field input-field-sm" id="wc-squat-reps" placeholder="reps"
            value="${rec.squatReps ?? ''}" style="width:60px;">
        </div>
      </div>
      ${stats}
    </div>`;
}

/* Fatigued shooting test (Saturday): left side + right side of the
   goal, each out of half the max (7 + 7 = 14 by default) */
function shootingRowHtml(mondayStr) {
  const rec = getWeekRec(mondayStr), weeks = loadWeeks(), c = { ...CONFIG.weeklyChecks.shooting, target: metricTarget('shooting').value || 0 };
  const side = c.max / 2;
  const before = weeksWith('shooting').filter(m => m < mondayStr);
  const prev = before[before.length - 1];
  let chips = '';
  if (typeof rec.shooting === 'number') {
    chips += `<span class="chip chip-${c.target > 0 ? (rec.shooting >= c.target ? 'good' : 'warn') : 'none'}">● ${rec.shooting} / ${c.max}</span>`;
    if (prev) {
      const diff = rec.shooting - weeks[prev].shooting;
      chips += `<span class="chip chip-${diff > 0 ? 'good' : diff < 0 ? 'bad' : 'none'}">${diff > 0 ? '▲' : diff < 0 ? '▼' : '='} ${Math.abs(diff)} vs w/c ${fmtWeekOf(prev)}</span>`;
    }
    if (typeof rec.shootingL === 'number' && typeof rec.shootingR === 'number' && rec.shootingL !== rec.shootingR) {
      chips += `<span class="wc-note">Weaker side: ${rec.shootingL < rec.shootingR ? 'left' : 'right'}</span>`;
    }
  }
  return `
    <div class="wc-row">
      <div class="wc-head">
        <div class="form-label">Fatigued shooting
          <div class="form-sublabel">Saturday's test, left + right side, out of ${c.max}${c.target > 0 ? `. Target ${c.target}` : ''}</div></div>
        <div class="wc-inputs">
          <span class="wc-x">L</span>
          <input type="number" step="1" min="0" max="${side}" inputmode="numeric"
            class="input-field input-field-sm" id="wc-shoot-l" placeholder="L /${side}"
            value="${rec.shootingL ?? ''}" style="width:64px;">
          <span class="wc-x">R</span>
          <input type="number" step="1" min="0" max="${side}" inputmode="numeric"
            class="input-field input-field-sm" id="wc-shoot-r" placeholder="R /${side}"
            value="${rec.shootingR ?? ''}" style="width:64px;">
        </div>
      </div>
      ${chips ? `<div class="wc-chips">${chips}</div>` : ''}
    </div>`;
}

/* Money this week: emergency fund (target in Settings) and side income */
function moneyRowHtml(mondayStr) {
  const rec = getWeekRec(mondayStr), weeks = loadWeeks(), t = CONFIG.targets.fundWeekly;
  const total = Object.values(weeks).reduce((s, w) => s + (w.fundSaved || 0), 0);
  const hit = typeof rec.fundSaved === 'number' && rec.fundSaved >= t;
  return `
    <div class="wc-row">
      <div class="wc-head">
        <div class="form-label">Emergency fund
          <div class="form-sublabel">€ saved this week. Target €${t}</div></div>
        <div class="wc-inputs">
          <input type="number" step="1" min="0" max="100000" inputmode="decimal"
            class="input-field input-field-sm" id="wc-fund" placeholder="€"
            value="${rec.fundSaved ?? ''}" style="width:80px;">
        </div>
      </div>
      <div class="wc-head" style="margin-top:8px;">
        <div class="form-label">Side income
          <div class="form-sublabel">€ earned this week</div></div>
        <div class="wc-inputs">
          <input type="number" step="1" min="0" max="100000" inputmode="decimal"
            class="input-field input-field-sm" id="wc-income" placeholder="€"
            value="${rec.sideIncome ?? ''}" style="width:80px;">
        </div>
      </div>
      <div class="wc-chips">
        ${typeof rec.fundSaved === 'number' ? `<span class="chip chip-${hit ? 'good' : 'warn'}">● €${fmt1(rec.fundSaved)} / €${t}</span>` : ''}
        <span class="wc-note">Fund total €${fmt1(total)}</span>
      </div>
    </div>`;
}

/* ----------------------------------------------------------
   Handlers: each field saves on change (blur or Enter).
   Only this card is redrawn, so the field you move to keeps focus.
   ---------------------------------------------------------- */
function attachWeeklyChecksHandlers(root, mondayStr) {
  const card = root.querySelector('#weekly-checks');
  if (!card) return;

  const num = id => {
    const raw = card.querySelector(id).value.trim();
    return raw === '' ? null : parseFloat(raw);
  };

  /* key = the metric being saved: keeps the day it was done and spots a PB */
  const save = (patch, msg, key = null) => {
    if (key) {
      const inWeek = todayStr() >= mondayStr && todayStr() <= weekSundayStr(mondayStr);
      const has = typeof patch[METRICS[key].week.value] === 'number';
      const kept = getWeekRec(mondayStr).testDates?.[key];
      patch.testDates = testDatesWith(mondayStr, key, has ? kept || (inWeek ? todayStr() : null) : null);
    }
    setWeekRec(mondayStr, patch);
    if (key && (METRICS[key].input !== 'lift' || patch[METRICS[key].week.reps])) announceResult(key, `week-${mondayStr}`, [], msg);
    else showToast(msg, 'success');
    /* Redraw after focus has moved to the next field */
    setTimeout(() => {
      const focusId = document.activeElement?.id;
      const fresh = buildWeeklyChecksCard(mondayStr);
      card.replaceWith(fresh);
      attachWeeklyChecksHandlers(root, mondayStr);
      if (focusId && fresh.querySelector('#' + focusId)) fresh.querySelector('#' + focusId).focus();
    }, 0);
  };

  card.querySelector('#wc-waist').addEventListener('change', () => {
    const v = num('#wc-waist');
    if (v !== null && (isNaN(v) || v < 40 || v > 200)) return showToast('Enter a waist in cm.', 'error');
    save({ waist: v === null ? null : round1(v) }, v === null ? 'Waist cleared.' : 'Waist saved.');
  });

  const saveBench = () => {
    const kg = num('#wc-bench-kg'), reps = num('#wc-bench-reps');
    if (kg !== null && (isNaN(kg) || kg <= 0 || kg > 400)) return showToast('Enter the bench weight in kg.', 'error');
    if (reps !== null && (isNaN(reps) || reps < 1 || reps > 30 || reps % 1)) return showToast('Enter reps as a whole number.', 'error');
    save({ benchKg: kg, benchReps: reps },
      kg === null && reps === null ? 'Bench cleared.' : 'Bench saved.', 'bench');
  };
  card.querySelector('#wc-bench-kg').addEventListener('change', saveBench);
  card.querySelector('#wc-bench-reps').addEventListener('change', saveBench);

  const saveSquat = () => {
    const kg = num('#wc-squat-kg'), reps = num('#wc-squat-reps');
    if (kg !== null && (isNaN(kg) || kg <= 0 || kg > 500)) return showToast('Enter the squat weight in kg.', 'error');
    if (reps !== null && (isNaN(reps) || reps < 1 || reps > 30 || reps % 1)) return showToast('Enter reps as a whole number.', 'error');
    save({ squatKg: kg, squatReps: reps }, kg === null && reps === null ? 'Squat cleared.' : 'Squat saved.', 'squat');
  };
  card.querySelector('#wc-squat-kg').addEventListener('change', saveSquat);
  card.querySelector('#wc-squat-reps').addEventListener('change', saveSquat);

  const saveShooting = () => {
    const l = num('#wc-shoot-l'), r = num('#wc-shoot-r'), side = CONFIG.weeklyChecks.shooting.max / 2;
    const bad = v => v !== null && (isNaN(v) || v < 0 || v > side || v % 1);
    if (bad(l) || bad(r)) return showToast(`Enter each side as 0 to ${side}.`, 'error');
    save({ shootingL: l, shootingR: r, shooting: l !== null && r !== null ? l + r : null },
      l === null && r === null ? 'Shooting cleared.' : l !== null && r !== null ? `Shooting ${l + r} / ${side * 2} saved.` : 'Saved. Add the other side for the total.', 'shooting');
  };
  card.querySelector('#wc-shoot-l').addEventListener('change', saveShooting);
  card.querySelector('#wc-shoot-r').addEventListener('change', saveShooting);

  const money = (id, field, label) => card.querySelector(id).addEventListener('change', () => {
    const v = num(id);
    if (v !== null && (isNaN(v) || v < 0)) return showToast('Enter an amount in euro.', 'error');
    save({ [field]: v === null ? null : Math.round(v * 100) / 100 }, v === null ? `${label} cleared.` : `${label} saved.`);
  });
  money('#wc-fund', 'fundSaved', 'Emergency fund');
  money('#wc-income', 'sideIncome', 'Side income');

  card.querySelector('#wc-bronco').addEventListener('change', e => {
    const raw = e.target.value.trim();
    if (raw === '') return save({ broncoSec: null }, 'Bronco cleared.', 'bronco');
    const sec = parseMmss(raw);
    if (!sec || sec < 120 || sec > 900) return showToast('Enter the time as m:ss, e.g. 4:56 or 456.', 'error');
    save({ broncoSec: sec }, `Bronco ${fmtMmss(sec)} saved.`, 'bronco');
  });

  card.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') inp.blur();
  }));
}
