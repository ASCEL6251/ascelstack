// @ts-nocheck
// Small SVG chart kit in the AscelStack One style. Every chart has a hover tooltip.
const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
export const lakh = (n) => n >= 1e5 ? '₹' + (n / 1e5).toFixed(n >= 1e6 ? 1 : 2).replace(/\.?0+$/, '') + ' L' : inr(n);

const tip = document.createElement('div'); tip.className = 'o-tip'; tip.setAttribute('role', 'tooltip');
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => document.body.append(tip)); else document.body.append(tip);
export function showTip(e, title, rows) {
  tip.innerHTML = `<b>${esc(title)}</b>` + rows.map(([k, l, v]) => `<div><i style="--k:${k}"></i>${esc(l)}<em>${esc(v)}</em></div>`).join('');
  tip.classList.add('on');
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y + h > innerHeight - 8) y = e.clientY - h - 14;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
export const hideTip = () => tip.classList.remove('on');

const svg = (w, h) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', `0 0 ${w} ${h}`); return s; };
const el = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const nice = (max) => { const p = 10 ** Math.floor(Math.log10(max || 1)); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
const css = (v) => getComputedStyle(document.querySelector('.one') || document.documentElement).getPropertyValue(v).trim();

/** Line / area chart over a shared x axis. series: [{ name, color, values, area?, dashed? }] */
export function lineChart(host, { labels, series, height = 220, fmt = (v) => v, every = 5 }) {
  const W = 640, H = height, L = 34, R = 8, T = 10, B = 24;
  const max = nice(Math.max(1, ...series.flatMap((s) => s.values)) * 1.1);
  const x = (i) => L + (i * (W - L - R)) / (labels.length - 1), y = (v) => T + (H - T - B) * (1 - v / max);
  const s = svg(W, H);
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    s.append(el('line', { class: 'o-grid-l', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    const t = el('text', { class: 'o-axis-t', x: L - 6, y: y(v) + 3, 'text-anchor': 'end' }); t.textContent = fmt(v); s.append(t);
  }
  labels.forEach((l, i) => {
    if ((labels.length - 1 - i) % every) return;
    const t = el('text', { class: 'o-axis-t', x: x(i), y: H - 6, 'text-anchor': 'middle' }); t.textContent = l; s.append(t);
  });
  const defs = el('defs'); s.append(defs);
  series.forEach((se, n) => {
    const pts = se.values.map((v, i) => [x(i), y(v)]);
    const d = pts.map(([a, b], i) => (i ? 'L' : 'M') + a.toFixed(1) + ' ' + b.toFixed(1)).join('');
    if (se.area) {
      const id = 'g' + Math.random().toString(36).slice(2);
      const g = el('linearGradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 });
      g.append(el('stop', { offset: '0', 'stop-color': se.color, 'stop-opacity': '.18' }), el('stop', { offset: '1', 'stop-color': se.color, 'stop-opacity': '0' }));
      defs.append(g);
      s.append(el('path', { d: d + `L${x(labels.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`, fill: `url(#${id})` }));
    }
    s.append(el('path', { d, fill: 'none', stroke: se.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': se.dashed ? '5 4' : 'none' }));
  });
  const xh = el('line', { class: 'o-xhair', y1: T, y2: H - B, opacity: 0 }); s.append(xh);
  const dots = series.map((se) => { const c = el('circle', { r: 4, fill: se.color, stroke: css('--surface'), 'stroke-width': 2, opacity: 0 }); s.append(c); return c; });
  const hit = el('rect', { x: L, y: 0, width: W - L - R, height: H, fill: 'transparent' }); s.append(hit);
  hit.addEventListener('pointermove', (e) => {
    const r = s.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(labels.length - 1, Math.round(((px - L) / (W - L - R)) * (labels.length - 1))));
    xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('opacity', 1);
    dots.forEach((c, n) => { c.setAttribute('cx', x(i)); c.setAttribute('cy', y(series[n].values[i])); c.setAttribute('opacity', 1); });
    showTip(e, labels[i], series.map((se) => [se.color, se.name, fmt(se.values[i])]));
  });
  hit.addEventListener('pointerleave', () => { xh.setAttribute('opacity', 0); dots.forEach((c) => c.setAttribute('opacity', 0)); hideTip(); });
  host.replaceChildren(s);
}

/** Stacked columns. series: [{ name, color, values }] */
export function stackedBars(host, { labels, series, height = 200, every = 5 }) {
  const W = 640, H = height, L = 26, R = 4, T = 8, B = 22;
  const totals = labels.map((_, i) => series.reduce((a, se) => a + se.values[i], 0));
  const max = Math.max(4, Math.ceil(nice(Math.max(1, ...totals) * 1.1) / 4) * 4); // counts: whole-number ticks
  const bw = (W - L - R) / labels.length, y = (v) => T + (H - T - B) * (1 - v / max);
  const s = svg(W, H);
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    s.append(el('line', { class: 'o-grid-l', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    const t = el('text', { class: 'o-axis-t', x: L - 6, y: y(v) + 3, 'text-anchor': 'end' }); t.textContent = Math.round(v); s.append(t);
  }
  labels.forEach((l, i) => {
    let base = 0; const g = el('g');
    series.forEach((se) => {
      const v = se.values[i]; if (!v) return;
      const y0 = y(base), y1 = y(base + v);
      g.append(el('rect', { x: L + i * bw + bw * 0.18, width: bw * 0.64, y: y1 + 1, height: Math.max(1, y0 - y1 - 2), rx: 2, fill: se.color }));
      base += v;
    });
    const hit = el('rect', { x: L + i * bw, width: bw, y: T, height: H - T - B, fill: 'transparent' });
    hit.addEventListener('pointermove', (e) => showTip(e, l, [...series.map((se) => [se.color, se.name, se.values[i]]), ['transparent', 'Total', totals[i]]]));
    hit.addEventListener('pointerleave', hideTip);
    g.append(hit); s.append(g);
    if (!((labels.length - 1 - i) % every)) { const t = el('text', { class: 'o-axis-t', x: L + i * bw + bw / 2, y: H - 6, 'text-anchor': 'middle' }); t.textContent = l; s.append(t); }
  });
  host.replaceChildren(s);
}

/** Donut. items: [{ label, value, color }] */
export function donut(host, { items, center, sub, fmt = (v) => v }) {
  const S = 150, r = 60, w = 16, C = 2 * Math.PI * r;
  const total = items.reduce((a, b) => a + b.value, 0) || 1;
  const s = svg(S, S); let off = 0;
  s.append(el('circle', { cx: S / 2, cy: S / 2, r, fill: 'none', stroke: css('--neutral-soft'), 'stroke-width': w }));
  items.forEach((it) => {
    const len = (it.value / total) * C; if (!len) return;
    const c = el('circle', { cx: S / 2, cy: S / 2, r, fill: 'none', stroke: it.color, 'stroke-width': w,
      'stroke-dasharray': `${Math.max(0, len - 2)} ${C}`, 'stroke-dashoffset': -off, transform: `rotate(-90 ${S / 2} ${S / 2})`, style: 'cursor:default' });
    c.addEventListener('pointermove', (e) => showTip(e, it.label, [[it.color, 'Count', fmt(it.value)], ['transparent', 'Share', Math.round((it.value / total) * 100) + '%']]));
    c.addEventListener('pointerleave', hideTip);
    s.append(c); off += len;
  });
  const t1 = el('text', { x: S / 2, y: S / 2 + 2, 'text-anchor': 'middle', fill: css('--text'), 'font-size': 20, 'font-weight': 650, 'font-family': css('--font') }); t1.textContent = center;
  const t2 = el('text', { x: S / 2, y: S / 2 + 19, 'text-anchor': 'middle', fill: css('--text-faint'), 'font-size': 10.5, 'font-family': css('--font') }); t2.textContent = sub;
  s.append(t1, t2);
  host.replaceChildren(s);
}

/** Tiny sparkline for KPI cells. */
export function spark(values, color) {
  const W = 72, H = 28, max = Math.max(1, ...values), min = Math.min(...values);
  const p = values.map((v, i) => `${(i * W) / (values.length - 1)},${H - 3 - ((v - min) / (max - min || 1)) * (H - 6)}`).join(' ');
  return `<svg class="o-spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${p}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** Conversion funnel: stages [{ label, value }], horizontal tapered bars with step conversion. */
export function funnel(host, { stages, color }) {
  const W = 360, LW = 70, RW = 78, rowH = 34, H = stages.length * rowH, max = stages[0].value || 1, area = W - LW - RW;
  const s = svg(W, H);
  stages.forEach((st, i) => {
    const w = Math.max(6, (st.value / max) * area), x0 = LW + (area - w) / 2, y0 = i * rowH + 4, mid = y0 + (rowH - 8) / 2 + 4;
    const r = el('rect', { x: x0, y: y0, width: w, height: rowH - 8, rx: 4, fill: color, 'fill-opacity': 1 - i * 0.14 });
    r.addEventListener('pointermove', (e) => showTip(e, st.label, [[color, 'Requests', st.value], ['transparent', 'Of all received', Math.round((st.value / max) * 100) + '%']]));
    r.addEventListener('pointerleave', hideTip);
    const l = el('text', { x: 0, y: mid, 'font-size': 11.5, fill: css('--text-muted'), 'font-family': css('--font') }); l.textContent = st.label;
    const v = el('text', { x: W - RW + 8, y: mid, 'font-size': 12.5, 'font-weight': 640, fill: css('--text'), 'font-family': css('--font') }); v.textContent = st.value;
    s.append(r, l, v);
    if (i) { const c = el('text', { class: 'o-axis-t', x: W, y: mid, 'text-anchor': 'end' }); c.textContent = Math.round((st.value / (stages[i - 1].value || 1)) * 100) + '%'; s.append(c); }
  });
  host.replaceChildren(s);
}

/** Weekday × hour heatmap (sequential, one hue). grid[day][hour] */
export function heatmap(host, { grid, days, hours, color }) {
  const cw = 22, ch = 18, L = 34, T = 16, W = L + hours.length * cw, H = T + days.length * ch;
  const max = Math.max(1, ...grid.flat());
  const s = svg(W, H);
  hours.forEach((h, j) => { if (j % 2) return; const t = el('text', { class: 'o-axis-t', x: L + j * cw + cw / 2, y: 10, 'text-anchor': 'middle' }); t.textContent = h; s.append(t); });
  days.forEach((d, i) => {
    const t = el('text', { class: 'o-axis-t', x: L - 6, y: T + i * ch + ch / 2 + 3, 'text-anchor': 'end' }); t.textContent = d; s.append(t);
    hours.forEach((h, j) => {
      const v = grid[i][j];
      const r = el('rect', { x: L + j * cw + 1, y: T + i * ch + 1, width: cw - 2, height: ch - 2, rx: 3,
        fill: v ? color : css('--neutral-soft'), 'fill-opacity': v ? 0.15 + 0.85 * (v / max) : 1 });
      r.addEventListener('pointermove', (e) => showTip(e, `${d} · ${h}:00`, [[color, 'New requests & enquiries', v]]));
      r.addEventListener('pointerleave', hideTip);
      s.append(r);
    });
  });
  host.replaceChildren(s);
}
