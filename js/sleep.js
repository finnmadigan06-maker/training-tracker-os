/* ============================================================
   SLEEP SCREEN
   ============================================================ */

let _sleepDate = todayStr();

SCREEN_RENDERERS['sleep'] = renderSleep;


/* ----------------------------------------------------------
   Main render
   ---------------------------------------------------------- */
async function renderSleep() {
  const body = document.getElementById('sleep-body');
  const scrollTop = body.scrollTop;

  try {
    /* Current date's sleep entry (if exists) */
    const list    = await getEntriesByDateAndType(_sleepDate, 'sleep');
    const current = list[0] || null;

    /* Last 7 nights for the chart (ending at _sleepDate) */
    const d7 = strToDate(_sleepDate);
    d7.setDate(d7.getDate() - 6);
    const chartEntries = await getEntriesByDateRange(dateToStr(d7), _sleepDate);
    const sleepEntries = chartEntries.filter(e => e.type === 'sleep');

    const frag = document.createDocumentFragment();
    frag.appendChild(buildSleepDateBar());
    frag.appendChild(buildSleepForm(current));
    frag.appendChild(buildSleepChart(sleepEntries));
    frag.appendChild(await buildRecoveryTrendCard(_sleepDate));

    body.innerHTML = '';
    body.appendChild(frag);
    body.scrollTop = scrollTop;
    attachSleepHandlers(current);

  } catch (err) {
    body.innerHTML = `<div class="card"><p class="text-secondary">Error: ${err.message}</p></div>`;
  }
}

/* ----------------------------------------------------------
   Date bar
   ---------------------------------------------------------- */
function buildSleepDateBar() {
  const d      = strToDate(_sleepDate);
  const isToday = _sleepDate === todayStr();
  const label  = isToday ? 'This morning' : `Morning of ${DAY_FULL[d.getDay()]}`;
  const sub    = `${d.getDate()} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  const atToday = _sleepDate >= todayStr();

  const div = document.createElement('div');
  div.innerHTML = `
    <div class="card" style="display:flex;align-items:center;gap:4px;padding:10px 12px;">
      <button class="icon-btn" id="sleep-date-prev">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>
      </button>
      <button id="sleep-date-label" style="flex:1;background:none;border:none;cursor:pointer;text-align:center;padding:4px 0;">
        <div style="font-size:15px;font-weight:700;color:var(--text);">${label}</div>
        <div style="font-size:12px;color:var(--text-secondary);">${sub}</div>
      </button>
      <button class="icon-btn" id="sleep-date-next" ${atToday ? 'disabled style="opacity:0.3;"' : ''}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
      <input type="date" id="sleep-date-picker" max="${todayStr()}" value="${_sleepDate}"
        style="position:absolute;opacity:0;pointer-events:none;width:0;height:0;">
    </div>`;
  return div.firstElementChild;
}

/* ----------------------------------------------------------
   Last night (from Fitbit), with a hidden manual fallback
   ---------------------------------------------------------- */
function buildSleepForm(current) {
  const hours = sleepHoursOf(current);
  const low = CONFIG.sleep.lowHoursThreshold;
  const fromFitbit = current?.source === 'fitbit' && !current?.manual;
  const stat = (v, label, color = '') => `<div class="big-stat"><b class="mono"${color ? ` style="color:${color}"` : ''}>${v}</b><span>${label}</span></div>`;
  const temp = typeof current?.skinTempDelta === 'number'
    ? `${current.skinTempDelta > 0 ? '+' : ''}${current.skinTempDelta.toFixed(1)}°` : '--';

  let night;
  if (hours !== null || current?.restingHr || current?.hrv) {
    const times = current.sleepStart && current.wakeTime
      ? `${fmtTime(current.sleepStart)} → ${fmtTime(current.wakeTime)}`
      : current.lightsOff && current.wakeTime ? `${fmtTime(current.lightsOff)} → ${fmtTime(current.wakeTime)} (typed, time in bed)` : '';
    night = `
      <div class="big-stats">
        ${stat(hours !== null ? fmtHours(hours) : '--', 'Asleep', hours !== null && hours < low ? 'var(--orange)' : '')}
        ${stat(current.efficiency ? `${current.efficiency}%` : '--', 'Efficiency')}
        ${stat(current.wakeTime ? fmtTime(current.wakeTime) : '--', 'Woke')}
      </div>
      ${times ? `<div class="sleep-times">${times}</div>` : ''}
      <div class="big-stats" style="margin-top:10px;">
        ${stat(current.restingHr ? current.restingHr : '--', 'Resting HR')}
        ${stat(current.hrv ? Math.round(current.hrv) : '--', 'HRV (ms)')}
        ${stat(temp, 'Skin temp')}
      </div>
      <div class="sleep-src">${fromFitbit ? 'From Fitbit' : current.manual ? 'Entered by hand' : current.source === 'fitbit' ? 'From Fitbit' : 'Typed in before Fitbit'}</div>`;
  } else {
    night = `<p class="text-secondary" style="font-size:13px;margin:4px 0;">${
      typeof fitbitConnected === 'function' && fitbitConnected()
        ? 'No Fitbit data for this night yet. It fills in after the Google Health app syncs.'
        : 'Connect Fitbit in Settings and your sleep fills in by itself.'}</p>`;
  }

  const manualStart = current?.manual ? current.sleepStart || '' : '';
  const manualWake  = current?.manual ? current.wakeTime || '' : '';
  const div = document.createElement('div');
  div.className = 'card';
  div.id = 'sleep-form-card';
  div.innerHTML = `
    <div class="card-title">Night</div>
    ${night}
    <details class="manual-box"${current?.manual ? ' open' : ''}>
      <summary>Fitbit missed this night? Enter it by hand</summary>
      <div class="form-row">
        <div class="form-label">Fell asleep</div>
        <input type="time" id="sleep-start" class="input-field" value="${manualStart}"
          style="width:110px;text-align:center;font-family:var(--font-mono);font-size:16px;font-weight:600;">
      </div>
      <div class="form-row">
        <div class="form-label">Woke</div>
        <input type="time" id="wake-time" class="input-field" value="${manualWake}"
          style="width:110px;text-align:center;font-family:var(--font-mono);font-size:16px;font-weight:600;">
      </div>
      <div class="form-row" style="border-bottom:none;">
        <span class="form-label">Asleep</span>
        <div id="hours-asleep" style="font-size:16px;">${manualStart && manualWake ? fmtHours(hoursBetween(manualStart, manualWake)) : '<span style="color:var(--text-secondary);">Enter both times</span>'}</div>
      </div>
      <button class="btn btn-primary btn-full mt-12" id="sleep-save">Save</button>
      ${current?.manual ? `<button class="btn btn-ghost btn-full" id="sleep-delete"
        style="margin-top:6px;color:var(--text-secondary);">Remove hand entry (Fitbit fills it again)</button>` : ''}
    </details>`;
  return div;
}

/* ----------------------------------------------------------
   7-night bar chart
   ---------------------------------------------------------- */
function buildSleepChart(sleepEntries) {
  const byDate = {};
  sleepEntries.forEach(e => { byDate[e.date] = e; });

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(strToDate(_sleepDate));
    d.setDate(d.getDate() - i);
    days.push(dateToStr(d));
  }

  const maxH  = 10;
  const target = CONFIG.recoveryScore.sleepTarget;
  const low    = CONFIG.sleep.lowHoursThreshold;

  const cols = days.map(date => {
    const h     = sleepHoursOf(byDate[date]) || 0;
    const pct   = Math.min(100, (h / maxH) * 100);
    const dayLbl = DAY_SHORT[strToDate(date).getDay()];
    const color  = h === 0 ? 'var(--card-border)' : h < low ? 'var(--orange)' : 'var(--accent)';
    return `
      <div class="bar-chart-col" style="height:100%;">
        <div style="font-size:9px;color:var(--text-secondary);font-weight:600;margin-bottom:2px;min-height:14px;text-align:center;">${h > 0 ? fmtHours(h) : ''}</div>
        <div style="flex:1;display:flex;align-items:flex-end;width:100%;">
          <div style="width:100%;height:${Math.max(pct, 2)}%;background:${color};border-radius:3px 3px 0 0;min-height:3px;transition:height 0.3s;"></div>
        </div>
        <div style="font-size:10px;color:var(--text-secondary);font-weight:600;margin-top:4px;text-align:center;">${dayLbl}</div>
      </div>`;
  }).join('');

  const targetPct = (target / maxH) * 100;
  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `
    <div class="card-title">Last 7 nights: hours asleep</div>
    <div style="position:relative;height:120px;display:flex;flex-direction:column;">
      <div style="position:absolute;bottom:${targetPct}%;left:0;right:0;border-top:1px dashed var(--card-border);z-index:1;"></div>
      <div style="position:absolute;bottom:calc(${targetPct}% + 2px);right:0;font-size:9px;color:var(--text-secondary);font-weight:600;">${fmtHours(target)}</div>
      <div style="flex:1;display:flex;align-items:stretch;gap:4px;padding-bottom:0;">${cols}</div>
    </div>
    <div style="margin-top:8px;display:flex;gap:12px;">
      <div style="display:flex;align-items:center;gap:4px;">
        <div style="width:10px;height:10px;border-radius:2px;background:var(--accent);"></div>
        <span style="font-size:11px;color:var(--text-secondary);">${fmtHours(low)}+</span>
      </div>
      <div style="display:flex;align-items:center;gap:4px;">
        <div style="width:10px;height:10px;border-radius:2px;background:var(--orange);"></div>
        <span style="font-size:11px;color:var(--text-secondary);">Under ${fmtHours(low)}</span>
      </div>
    </div>`;
  return div;
}

/* ----------------------------------------------------------
   Event handlers
   ---------------------------------------------------------- */
function attachSleepHandlers(current) {
  const body = document.getElementById('sleep-body');

  body.querySelector('#sleep-date-prev')?.addEventListener('click', () => changeSleepDate(-1));
  body.querySelector('#sleep-date-next')?.addEventListener('click', () => changeSleepDate(1));
  body.querySelector('#sleep-date-label')?.addEventListener('click', () => {
    const p = body.querySelector('#sleep-date-picker');
    p.showPicker ? p.showPicker() : p.click();
  });
  body.querySelector('#sleep-date-picker')?.addEventListener('change', e => {
    if (e.target.value) { _sleepDate = e.target.value; renderSleep(); }
  });

  const startInput = body.querySelector('#sleep-start');
  const wakeInput  = body.querySelector('#wake-time');
  const hoursEl    = body.querySelector('#hours-asleep');
  const update = () => {
    if (!startInput.value || !wakeInput.value) { hoursEl.innerHTML = '<span style="color:var(--text-secondary);">Enter both times</span>'; return; }
    hoursEl.textContent = fmtHours(hoursBetween(startInput.value, wakeInput.value));
  };
  startInput?.addEventListener('change', update);
  wakeInput?.addEventListener('change', update);

  body.querySelector('#sleep-save')?.addEventListener('click', async () => {
    const st = startInput.value, wt = wakeInput.value;
    if (!st || !wt) return showToast('Enter when you fell asleep and woke.', 'error');
    const h = Math.round(hoursBetween(st, wt) * 100) / 100;
    const keep = {};   /* keep Fitbit's heart numbers for the night */
    ['restingHr', 'hrv', 'skinTempDelta'].forEach(k => { if (current?.[k] !== undefined) keep[k] = current[k]; });
    await putEntry({ id: `sleep-${_sleepDate}`, date: _sleepDate, type: 'sleep', ...keep,
      sleepStart: st, wakeTime: wt, hoursAsleep: h, minutesAsleep: Math.round(h * 60), manual: true });
    showToast('Sleep saved.');
    renderSleep();
  });

  body.querySelector('#sleep-delete')?.addEventListener('click', () => {
    confirmAction('Remove the hand-entered sleep for this night?', async () => {
      if (current?.id) await deleteEntry(current.id);
      showToast('Removed. Asking Fitbit for this night…');
      renderSleep();
      /* The cloud must lose the typed night first, or the sync still sees it and leaves it alone */
      try { await cloudFlush(); await fitbitSync(true); } catch { /* fills in on the next sync */ }
      renderSleep();
    });
  });
}

function changeSleepDate(delta) {
  const d = strToDate(_sleepDate);
  d.setDate(d.getDate() + delta);
  const s = dateToStr(d);
  if (s <= todayStr()) { _sleepDate = s; renderSleep(); }
}

/* ----------------------------------------------------------
   Format helpers
   ---------------------------------------------------------- */
function fmtHours(h) {
  const hrs  = Math.floor(h);
  const mins = Math.round((h - hrs) * 60);
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}
