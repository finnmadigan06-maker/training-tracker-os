/* ============================================================
   CHARTS  --  small inline-SVG charts for the Body and Training pages
   Specs: 2px lines, >=8px dots with a 2px surface ring, columns
   <=24px with a 4px rounded top, hairline solid grid, tap / hover
   tooltip. Colours validated (dataviz validator, light surface):
   blue #1F4FD1 + teal #0891B2 pass all checks.
   ============================================================ */

const CHART_BLUE = '#1F4FD1';
const CHART_TEAL = '#0891B2';
const CHART_GRID = '#E3E6EB';
const CHART_INK  = '#5A6270';

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const raw = (max - min) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

/* Wrap an svg with a tooltip layer; hits: [{x, html}] in svg x units */
function chartShell(svg, width, hits, legendHtml = '') {
  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';
  wrap.innerHTML = `${legendHtml}<div class="chart-box">${svg}<div class="chart-tip hidden"></div></div>`;
  const box = wrap.querySelector('.chart-box'), tip = wrap.querySelector('.chart-tip');
  const cross = wrap.querySelector('.chart-cross');
  const show = ev => {
    if (!hits.length) return;
    const r = box.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width * width;
    const h = hits.reduce((b, c) => Math.abs(c.x - x) < Math.abs(b.x - x) ? c : b);
    tip.innerHTML = h.html;
    tip.classList.remove('hidden');
    const px = h.x / width * r.width;
    tip.style.left = `${Math.min(Math.max(px, 60), r.width - 60)}px`;
    if (cross) { cross.setAttribute('x1', h.x); cross.setAttribute('x2', h.x); cross.style.opacity = 1; }
  };
  box.addEventListener('pointermove', show);
  box.addEventListener('pointerdown', show);
  box.addEventListener('pointerleave', () => { tip.classList.add('hidden'); if (cross) cross.style.opacity = 0; });
  return wrap;
}

/* Weight: daily dots (teal) + weekly average line (blue) + goal reference */
function weightChart({ daily, weekly, goal, from, to, projection = null,
  labels = { daily: 'Daily', weekly: 'Weekly avg' }, unit = 'kg', aria = 'Weight over time' }) {
  const W = 340, H = 180, L = 34, R = 8, T = 10, B = 22;
  const all = [...daily.map(p => p.y), ...weekly.map(p => p.y), ...(goal ? [goal.y] : []),
    ...(projection ? [projection.from.y, projection.to.y] : [])];
  if (!daily.length) return null;
  const ticks = niceTicks(Math.min(...all) - 0.3, Math.max(...all) + 0.3);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const t0 = strToDate(from).getTime(), t1 = Math.max(strToDate(to).getTime(), t0 + 86400000);
  const X = d => L + (strToDate(d).getTime() - t0) / (t1 - t0) * (W - L - R);
  const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${CHART_GRID}" stroke-width="1"/>
    <text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="${CHART_INK}">${fmt1(v)}</text>`).join('');
  const months = [];
  for (let d = strToDate(from); d <= strToDate(to); d.setDate(d.getDate() + 1)) if (d.getDate() === 1) months.push(dateToStr(d));
  const step = Math.ceil(months.length / 6) || 1;
  const xl = months.filter((_, i) => i % step === 0).map(m => `<text x="${X(m)}" y="${H - 6}" text-anchor="${X(m) > W - R - 14 ? 'end' : 'middle'}" font-size="10" fill="${CHART_INK}">${MONTH_SHORT[strToDate(m).getMonth()]}</text>`).join('');
  const goalLine = goal && goal.y >= y0 && goal.y <= y1 ? `<line x1="${L}" x2="${W - R}" y1="${Y(goal.y)}" y2="${Y(goal.y)}" stroke="${CHART_INK}" stroke-width="1"/>
    <text x="${W - R}" y="${Y(goal.y) - 4}" text-anchor="end" font-size="10" fill="${CHART_INK}">${goal.label}</text>` : '';
  const line = weekly.length > 1 ? `<polyline points="${weekly.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="${CHART_BLUE}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  const dots = daily.map(p => `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4" fill="${CHART_TEAL}" stroke="#fff" stroke-width="2"/>`).join('');
  const lastW = weekly[weekly.length - 1];
  const endLabel = lastW ? `<circle cx="${X(lastW.x)}" cy="${Y(lastW.y)}" r="4" fill="${CHART_BLUE}" stroke="#fff" stroke-width="2"/>` : '';
  const proj = projection ? `<line x1="${X(projection.from.x)}" y1="${Y(projection.from.y)}" x2="${X(projection.to.x)}" y2="${Y(projection.to.y)}"
      stroke="${CHART_BLUE}" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round"/>
    <circle cx="${X(projection.to.x)}" cy="${Y(projection.to.y)}" r="4" fill="#fff" stroke="${CHART_BLUE}" stroke-width="2"/>` : '';
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="${aria}">
    ${grid}${xl}${goalLine}
    <line class="chart-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="${CHART_INK}" stroke-width="1" style="opacity:0"/>
    ${proj}${dots}${line}${endLabel}</svg>`;
  const hits = daily.map(p => {
    const wk = weekly.find(w => w.x === weekStartStr(p.x));
    return { x: X(p.x), html: `<b>${fmtDate(p.x)}</b><br>${p.y} ${unit}${wk ? `<br>Week avg ${wk.y.toFixed(1)}` : ''}` };
  });
  if (projection) hits.push({ x: X(projection.to.x), html: `<b>${fmtDate(projection.to.x)}</b><br>At current pace: ${projection.to.y.toFixed(1)} ${unit}` });
  const legend = `<div class="chart-legend"><span><i style="background:${CHART_TEAL};border-radius:50%;"></i>${labels.daily}</span>${weekly.length > 1 && labels.weekly ? `<span><i style="background:${CHART_BLUE};height:2px;"></i>${labels.weekly}</span>` : ''}${projection ? `<span><i style="background:repeating-linear-gradient(90deg,${CHART_BLUE} 0 5px,transparent 5px 9px);height:2px;"></i>Pace</span>` : ''}</div>`;
  return chartShell(svg, W, hits, legend);
}

/* Weekly columns, one series (blue). bars: [{x: monday, y, tip}] */
function weeklyColumns({ bars, unit }) {
  if (!bars.length) return null;
  const W = 340, H = 170, L = 34, R = 8, T = 14, B = 22;
  const ticks = niceTicks(0, Math.max(...bars.map(b => b.y), 1));
  const y1 = ticks[ticks.length - 1];
  const slot = (W - L - R) / bars.length;
  const bw = Math.max(2, Math.min(24, slot - 2));
  const Y = v => T + (1 - v / y1) * (H - T - B);
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${CHART_GRID}" stroke-width="1"/>
    <text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="${CHART_INK}">${v >= 10000 ? `${v / 1000}K` : fmtInt(v)}</text>`).join('');
  const r = Math.min(4, bw / 2);
  const cols = bars.map((b, i) => {
    const x = L + i * slot + (slot - bw) / 2, y = Y(b.y), h = H - B - y;
    if (h <= 0) return '';
    const rr = Math.min(r, h);
    return `<path d="M${x},${H - B} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + bw - rr} Q${x + bw},${y} ${x + bw},${y + rr} V${H - B} Z" fill="${CHART_BLUE}"/>`;
  }).join('');
  const step = Math.ceil(bars.length / 6);
  const lastTick = Math.floor((bars.length - 1) / step) * step;   /* drop the end label if it would collide */
  const xl = bars.map((b, i) => i % step === 0 || (i === bars.length - 1 && i - lastTick >= Math.ceil(step * 0.75))
    ? `<text x="${L + i * slot + slot / 2}" y="${H - 6}" text-anchor="middle" font-size="10" fill="${CHART_INK}">${strToDate(b.x).getDate()} ${MONTH_SHORT[strToDate(b.x).getMonth()]}</text>` : '').join('');
  const last = bars[bars.length - 1];
  const endLabel = `<text x="${L + (bars.length - 1) * slot + slot / 2}" y="${Y(last.y) - 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#15181E">${fmt1(last.y)}</text>`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Weekly ${unit}">
    ${grid}${cols}${xl}${endLabel}
    <line class="chart-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="${CHART_INK}" stroke-width="1" style="opacity:0"/></svg>`;
  const hits = bars.map((b, i) => ({ x: L + i * slot + slot / 2, html: b.tip }));
  return chartShell(svg, W, hits);
}

/* HRV trend: nightly dots (teal), 7-day average line (blue), shaded
   normal band (baseline mean +/- SD). points: [{x, hrv, avg7, lo, hi}] */
function hrvChart({ points, from, to }) {
  if (!points.some(p => p.hrv !== null)) return null;
  const W = 340, H = 180, L = 34, R = 8, T = 10, B = 22;
  const vals = points.flatMap(p => [p.hrv, p.avg7, p.lo, p.hi]).filter(v => v !== null && v !== undefined);
  const ticks = niceTicks(Math.min(...vals) - 2, Math.max(...vals) + 2);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const t0 = strToDate(from).getTime(), t1 = Math.max(strToDate(to).getTime(), t0 + 86400000);
  const X = d => L + (strToDate(d).getTime() - t0) / (t1 - t0) * (W - L - R);
  const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${CHART_GRID}" stroke-width="1"/>
    <text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="${CHART_INK}">${fmtInt(v)}</text>`).join('');
  /* contiguous runs where a value exists */
  const runs = key => points.reduce((acc, p) => {
    const ok = typeof (key === 'band' ? p.lo : p[key]) === 'number';
    if (ok) { if (!acc.open) { acc.list.push([]); acc.open = true; } acc.list[acc.list.length - 1].push(p); } else acc.open = false;
    return acc;
  }, { list: [], open: false }).list;
  const band = runs('band').map(run => `<polygon points="${[...run.map(p => `${X(p.x)},${Y(p.hi)}`), ...run.slice().reverse().map(p => `${X(p.x)},${Y(p.lo)}`)].join(' ')}" fill="${CHART_BLUE}" fill-opacity="0.10"/>`).join('');
  const line = runs('avg7').map(run => run.length > 1
    ? `<polyline points="${run.map(p => `${X(p.x)},${Y(p.avg7)}`).join(' ')}" fill="none" stroke="${CHART_BLUE}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '').join('');
  const dots = points.filter(p => p.hrv !== null).map(p => `<circle cx="${X(p.x)}" cy="${Y(p.hrv)}" r="4" fill="${CHART_TEAL}" stroke="#fff" stroke-width="2"/>`).join('');
  const n = points.length, every = n > 45 ? 21 : 7;
  const xl = points.filter((_, i) => (n - 1 - i) % every === 0).map(p => `<text x="${X(p.x)}" y="${H - 6}" text-anchor="${X(p.x) > W - R - 18 ? 'end' : 'middle'}" font-size="10" fill="${CHART_INK}">${strToDate(p.x).getDate()} ${MONTH_SHORT[strToDate(p.x).getMonth()]}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="HRV trend">
    ${grid}${band}${xl}
    <line class="chart-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="${CHART_INK}" stroke-width="1" style="opacity:0"/>
    ${line}${dots}</svg>`;
  const hits = points.map(p => ({ x: X(p.x), html: `<b>${fmtDate(p.x)}</b><br>HRV ${p.hrv !== null ? Math.round(p.hrv) : '--'} ms<br>7-day avg ${typeof p.avg7 === 'number' ? Math.round(p.avg7) : '--'}${typeof p.lo === 'number' ? `<br>Normal ${Math.round(p.lo)}–${Math.round(p.hi)}` : ''}` }));
  const legend = `<div class="chart-legend"><span><i style="background:${CHART_TEAL};border-radius:50%;"></i>Nightly HRV</span><span><i style="background:${CHART_BLUE};height:2px;"></i>7-day average</span><span><i style="background:${CHART_BLUE};opacity:.18;"></i>Normal range</span></div>`;
  return chartShell(svg, W, hits, legend);
}

/* Test results: one line + dots per series, optional goal reference.
   series: [{ label, color, points: [{x, y, tip}], dots? }]  dots = no line between them */
function metricChart({ series, goal, from, to, fmt, pad = 1, whole = false, aria }) {
  const pts = series.flatMap(s => s.points);
  if (!pts.length) return null;
  const W = 340, H = 170, L = 38, R = 10, T = 14, B = 22;
  const ys = [...pts.map(p => p.y), ...(goal ? [goal.y] : [])];
  let ticks = niceTicks(Math.max(0, Math.min(...ys) - pad), Math.max(...ys) + pad);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  if (whole) ticks = ticks.filter(v => v % 1 === 0);
  const t0 = strToDate(from).getTime(), t1 = Math.max(strToDate(to).getTime(), t0 + 86400000);
  const X = d => L + (strToDate(d).getTime() - t0) / (t1 - t0) * (W - L - R);
  const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${CHART_GRID}" stroke-width="1"/>
    <text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="${CHART_INK}">${fmt(v)}</text>`).join('');
  const months = [];
  for (let d = strToDate(from); d <= strToDate(to); d.setDate(d.getDate() + 1)) if (d.getDate() === 1) months.push(dateToStr(d));
  const step = Math.ceil(months.length / 6) || 1;
  const xl = months.length >= 2
    ? months.filter((_, i) => i % step === 0).map(d => `<text x="${X(d)}" y="${H - 6}" text-anchor="${X(d) > W - R - 14 ? 'end' : 'middle'}" font-size="10" fill="${CHART_INK}">${MONTH_SHORT[strToDate(d).getMonth()]}</text>`).join('')
    : `<text x="${L}" y="${H - 6}" font-size="10" fill="${CHART_INK}">${fmtDay(from)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end" font-size="10" fill="${CHART_INK}">${fmtDay(to)}</text>`;
  const goalLine = goal ? `<line x1="${L}" x2="${W - R}" y1="${Y(goal.y)}" y2="${Y(goal.y)}" stroke="${CHART_INK}" stroke-width="1"/>
    <text x="${L + 4}" y="${Y(goal.y) - 4}" font-size="10" fill="${CHART_INK}">${goal.label}</text>` : '';
  const marks = series.map(s => `
    ${s.points.length > 1 && !s.dots ? `<polyline points="${s.points.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
    ${s.points.map(p => `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"/>`).join('')}`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="${aria}">
    ${grid}${xl}${goalLine}
    <line class="chart-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="${CHART_INK}" stroke-width="1" style="opacity:0"/>${marks}</svg>`;
  const legend = series.length > 1 ? `<div class="chart-legend">${series.map(s => `<span><i style="background:${s.color};${s.dots ? 'border-radius:50%;' : 'height:2px;'}"></i>${s.label}</span>`).join('')}</div>` : '';
  return chartShell(svg, W, series[0].points.map(p => ({ x: X(p.x), html: p.tip })), legend);
}
