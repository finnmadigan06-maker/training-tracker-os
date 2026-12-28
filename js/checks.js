/* ============================================================
   WEEKLY CHECKS  --  card on the Week screen
   Fasted waist, Bronco and shooting are saved per week in the
   week record (see setWeekRec in data.js). Lifts are sets, see metrics.js.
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
    ${liftRowHtml('bench')}
    ${liftRowHtml('squat')}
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

/* Bench and squat: this week's sets, filled in by fillWeekLifts */
function liftRowHtml(lift) { return `<div class="wc-row" data-wc-lift="${lift}"></div>`; }

async function fillWeekLifts(card, mondayStr) {
  const entries = await getEntriesByType('test');
  const sunday = weekSundayStr(mondayStr), today = todayStr();
  card.querySelectorAll('[data-wc-lift]').forEach(box => {
    const lift = box.dataset.wcLift, bench = lift === 'bench', c = CONFIG.weeklyChecks.bench;
    const sets = liftSets(lift, entries).filter(s => s.date <= sunday && s.est !== null);
    const goal = metricTarget(lift).value;
    const best = bench ? bestSet(sets.filter(s => s.tested), 'kg')?.kg ?? null : bestSet(sets)?.est ?? null;
    /* This week's sets, then the best set of each of the last 3 weeks with one */
    const now = sets.filter(s => s.date >= mondayStr).reverse();
    const weeks = [...new Set(sets.filter(s => s.date < mondayStr).map(s => weekStartStr(s.date)))].slice(-3).reverse();
    const before = weeks.map(m => bestSet(sets.filter(s => weekStartStr(s.date) === m)));
    const row = (s, label) => {
      const band = bench ? benchBand(s.est) : null;
      return `<div class="wc-list-row"><span class="wc-list-date">${label}</span><span class="mono">${setText(s)}</span>
        <span class="wc-e1rm wc-est mono${band ? ` band-${band}` : ''}">${band ? `<i class="wc-dot dot-${band}"></i>` : ''}${estText(s)}</span></div>`;
    };
    box.innerHTML = `
      <div class="wc-head">
        <div class="form-label">${LIFTS[lift].label} sets
          <div class="form-sublabel">${bench ? `Est. 1RM: green ${c.green}+, amber ${c.amber}+` : 'kg x reps'}</div></div>
        <button class="btn btn-secondary btn-sm" data-wc-log="${lift}">+ Log set</button>
      </div>
      ${now.length || before.length ? `<div class="wc-list">${now.map(s => row(s, s.weekOnly ? 'This week' : fmtDate(s.date))).join('')}${
        before.map(s => row(s, `w/c ${fmtWeekOf(weekStartStr(s.date))}`)).join('')}</div>` : ''}
      <div class="goal-stats wc-stats">
        <div><b class="mono">${best !== null ? `${fmt1(best)} kg` : '--'}</b><span>${bench ? 'Tested 1RM' : 'Best est. 1RM'}</span></div>
        <div><b class="mono">${goal ? `${fmt1(goal)} kg` : '--'}</b><span>${goal ? 'Goal' : 'No goal set'}</span></div>
        <div><b class="mono">${!goal || best === null ? '--' : best >= goal ? 'Done' : `${fmt1(round1(goal - best))} kg`}</b><span>${goal && best !== null && best >= goal ? 'Goal hit' : 'To go'}</span></div>
      </div>`;
    box.querySelector('[data-wc-log]').addEventListener('click', () =>
      openMetricModal(lift, null, today >= mondayStr && today <= sunday ? today : sunday < today ? sunday : today));
  });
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

/* Money this week: entries live in money.js, filled in by fillWeekMoney */
function moneyRowHtml() {
  return '<div class="wc-row" id="wc-money"></div>';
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
    if (key) announceResult(key, `week-${mondayStr}`, [], msg);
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

  const saveShooting = () => {
    const l = num('#wc-shoot-l'), r = num('#wc-shoot-r'), side = CONFIG.weeklyChecks.shooting.max / 2;
    const bad = v => v !== null && (isNaN(v) || v < 0 || v > side || v % 1);
    if (bad(l) || bad(r)) return showToast(`Enter each side as 0 to ${side}.`, 'error');
    save({ shootingL: l, shootingR: r, shooting: l !== null && r !== null ? l + r : null },
      l === null && r === null ? 'Shooting cleared.' : l !== null && r !== null ? `Shooting ${l + r} / ${side * 2} saved.` : 'Saved. Add the other side for the total.', 'shooting');
  };
  card.querySelector('#wc-shoot-l').addEventListener('change', saveShooting);
  card.querySelector('#wc-shoot-r').addEventListener('change', saveShooting);

  fillWeekMoney(card, mondayStr);
  fillWeekLifts(card, mondayStr);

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
