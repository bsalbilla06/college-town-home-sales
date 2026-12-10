/* Small SVG chart toolkit shared by the analysis page and the explorer.
   No dependencies: each chart takes a container, data and options, and
   draws theme-aware SVG with a tooltip per mark. */

'use strict';

const SVG_NS = 'http://www.w3.org/2000/svg';

const Charts = (() => {
  const state = { theme: 'light', registry: [] };

  /* ---------------------------- helpers ---------------------------- */

  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      node.setAttribute(k, v);
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function text(parent, x, y, str, attrs = {}) {
    const t = el('text', { x, y, ...attrs }, parent);
    t.textContent = str;
    return t;
  }

  /** Width of a string in the page's sans font, measured once per string.
      Falls back to an estimate where no DOM is available (the Node check). */
  const widthCache = new Map();
  let measureCtx = null;
  function textWidth(str, size = 12) {
    const key = `${size}|${str}`;
    if (widthCache.has(key)) return widthCache.get(key);
    if (!measureCtx && typeof document !== 'undefined' && document.createElement) {
      measureCtx = document.createElement('canvas').getContext('2d');
    }
    let w;
    if (measureCtx) {
      measureCtx.font = `700 ${size}px "DM Sans", ui-sans-serif, system-ui, -apple-system, sans-serif`;
      w = measureCtx.measureText(String(str)).width;
    }
    if (!Number.isFinite(w)) w = String(str).length * size * 0.62;
    w += size * 0.35;
    widthCache.set(key, w);
    return w;
  }

  function niceMax(value, steps = 5) {
    if (!(value > 0)) return 1;
    const raw = value / steps;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    return step * Math.ceil(value / step);
  }

  function ticks(max, count = 5) {
    const step = niceMax(max, count) / count;
    const out = [];
    for (let v = 0; v <= max + step / 2; v += step) out.push(v);
    return out;
  }

  /* ---------------------------- tooltip ---------------------------- */

  let tip = null;
  function tooltipNode() {
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'tooltip';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    return tip;
  }

  function showTip(evt, html) {
    const t = tooltipNode();
    t.innerHTML = html;
    t.classList.add('is-visible');
    moveTip(evt);
  }

  function moveTip(evt) {
    const t = tooltipNode();
    const pad = 14;
    const w = t.offsetWidth || 160;
    const h = t.offsetHeight || 60;
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    if (x + w > window.innerWidth - 8) x = evt.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = evt.clientY - h - pad;
    t.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  }

  function hideTip() {
    if (tip) tip.classList.remove('is-visible');
  }

  function tipHTML(title, rows) {
    const parts = [`<div class="tooltip-title">${title}</div>`];
    for (const [k, v] of rows) {
      parts.push(`<div class="tooltip-row"><span>${k}</span><span>${v}</span></div>`);
    }
    return parts.join('');
  }

  /** Attach hover/focus behaviour to a mark: bindTip(node, html) or
      bindTip(html, node), so call sites can pass either order. */
  function bindTip(a, b) {
    const node = a && a.addEventListener ? a : b;
    const html = a && a.addEventListener ? b : a;
    node.addEventListener('mouseenter', (e) => showTip(e, html));
    node.addEventListener('mousemove', moveTip);
    node.addEventListener('mouseleave', hideTip);
    node.addEventListener('focus', () => {
      const r = node.getBoundingClientRect();
      showTip({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }, html);
    });
    node.addEventListener('blur', hideTip);
    if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  }

  /* ----------------------------- frame ----------------------------- */

  function frame(container, { height, padLeft, padRight = 16, padTop = 10, padBottom = 38 }) {
    container.innerHTML = '';
    const rect = container.getBoundingClientRect();
    const W = Math.max(260, Math.floor(rect.width));
    const H = Math.max(160, Math.floor(rect.height || height));
    const safeLeft = Math.min(padLeft, Math.floor(W * 0.45));
    const safeRight = Math.min(padRight, Math.floor(W * 0.35));
    const svg = el('svg', {
      viewBox: `0 0 ${W} ${H}`,
      width: W,
      height: H,
      preserveAspectRatio: 'xMidYMid meet',
      role: 'group',
    }, container);
    svg.style.height = `${H}px`;
    return {
      svg, W, H,
      plotW: Math.max(60, W - safeLeft - safeRight),
      plotH: Math.max(60, H - padTop - padBottom),
      padLeft: safeLeft,
      padTop,
      padBottom,
      padRight: safeRight,
    };
  }

  function empty(container, message) {
    container.innerHTML = `<div class="chart-empty"><p>${message}</p></div>`;
  }

  /* -------------------------- horizontal bar ----------------------- */

  function valuePlacement(barLeft, barW, textW, plotRight, widestLabel) {
    const lane = widestLabel + 12;
    const fitsOutside = barLeft + barW + 8 + textW <= plotRight;
    if (barW < lane && fitsOutside) {
      return { x: barLeft + barW + 8, anchor: 'start', inside: false };
    }
    if (barW > textW + 18) {
      return { x: barLeft + barW - 8, anchor: 'end', inside: true };
    }
    if (fitsOutside) {
      return { x: barLeft + barW + 8, anchor: 'start', inside: false };
    }
    return { x: plotRight - 2, anchor: 'end', inside: false };
  }

  function hbar(container, opts) {
    const data = opts.data.filter((d) => Number.isFinite(d.value));
    if (!data.length) return empty(container, opts.emptyText || 'No sales match these settings.');

    const labelW = opts.labelWidth || Math.max(64, Math.ceil(Math.max(...data.map((d) => textWidth(d.label, 12)))) + 12);
    const fmt = opts.format || ((v) => String(v));
    const max = Math.max(...data.map((d) => Math.abs(d.value)));
    const axisMax = niceMax(max, 4);
    const longestValue = Math.ceil(Math.max(...data.map((d) => textWidth(fmt(d.value), 11))));
    const valueRoom = Math.max(longestValue + 14, Math.ceil(textWidth(fmt(axisMax), 10.5) / 2) + 10);
    const f = frame(container, { height: container.clientHeight, padLeft: labelW, padBottom: 42, padTop: 8, padRight: valueRoom });
    const { svg, plotW, plotH, padTop, padLeft } = f;
    const gx = (v) => (v / axisMax) * plotW;
    const rowH = Math.max(14, plotH / data.length);
    const colTop = Math.max(0, (plotH - rowH * data.length) / 2);
    const barH = Math.max(7, Math.min(20, rowH * 0.64));

    for (const t of ticks(axisMax, 4)) {
      const x = padLeft + gx(t);
      el('line', { x1: x, y1: padTop, x2: x, y2: padTop + plotH, class: 'grid-line' }, svg);
      text(svg, x, padTop + plotH + 16, fmt(t), { class: 'tick-label', 'text-anchor': 'middle' });
    }

    data.forEach((d, i) => {
      const cy = padTop + colTop + rowH * (i + 0.5);
      const w = Math.max(2, gx(Math.abs(d.value)));
      const answer = !!d.highlight;
      const g = el('g', {}, svg);

      if (answer) {
        el('rect', {
          x: 0, y: padTop + colTop + rowH * i, width: f.W, height: rowH, rx: 4,
          class: 'answer-row', 'pointer-events': 'none',
        }, g);
      }

      const bar = el('rect', {
        x: padLeft, y: cy - barH / 2, width: w, height: barH, rx: 4,
        class: `bar${answer ? ' is-answer' : ''}`,
      }, g);

      text(g, padLeft - 10, cy + 4, d.label, {
        class: `cat-label${answer ? ' is-answer' : ''}`,
        'text-anchor': 'end',
      });

      const place = valuePlacement(padLeft, w, textWidth(fmt(d.value), 11), f.W - 6, longestValue);
      text(g, place.x, cy + 4, fmt(d.value), {
        class: `value-label${place.inside ? ' is-inside' : ''}`,
        'text-anchor': place.anchor,
      });

      bindTip(bar, d.tipHTML || tipHTML(d.label, [[opts.valueLabel || 'Value', fmt(d.value)]]));
    });

    el('line', { x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH, class: 'axis-line' }, svg);
    if (opts.axisTitle) {
      text(svg, padLeft + plotW / 2, f.H - 6, opts.axisTitle, { class: 'axis-label', 'text-anchor': 'middle' });
    }
  }

  /* --------------------------- diverging bar ----------------------- */

  /** Bars for positive and negative percent values with a zero line. */
  function divergingBar(container, opts) {
    const data = opts.data.filter((d) => Number.isFinite(d.value));
    if (!data.length) return empty(container, opts.emptyText || 'Nothing to show for these settings.');

    const fmt = opts.format || ((v) => `${v.toFixed(1)}%`);
    const labelW = opts.labelWidth || Math.max(64, Math.ceil(Math.max(...data.map((d) => textWidth(d.label, 12)))) + 12);
    const minVal = Math.min(0, ...data.map((d) => d.value));
    const maxVal = Math.max(0, ...data.map((d) => d.value));
    const negLabelRoom = minVal < 0 ? Math.ceil(Math.max(...data.filter((d) => d.value < 0).map((d) => textWidth(fmt(d.value), 11)))) + 12 : 0;
    const posLabelRoom = Math.ceil(Math.max(...data.map((d) => textWidth(fmt(d.value), 11)))) + 16;

    const f = frame(container, {
      height: container.clientHeight,
      padLeft: labelW + negLabelRoom,
      padRight: posLabelRoom,
      padTop: 10,
      padBottom: 42,
    });
    const { svg, plotW, plotH, padTop, padLeft } = f;
    const span = maxVal - minVal || 1;
    const gx = (v) => padLeft + ((v - minVal) / span) * plotW;
    const zero = gx(0);
    const rowH = plotH / data.length;
    const barH = Math.min(22, Math.max(8, rowH * 0.62));

    const stepCount = 4;
    const step = niceMax(Math.max(Math.abs(minVal), Math.abs(maxVal)), stepCount) / stepCount;
    for (let v = Math.ceil(minVal / step) * step; v <= maxVal + step / 2; v += step) {
      const x = gx(v);
      if (x < padLeft - 4 || x > padLeft + plotW + 4) continue;
      el('line', { x1: x, y1: padTop, x2: x, y2: padTop + plotH, class: 'grid-line' }, svg);
      text(svg, x, padTop + plotH + 16, fmt(v), { class: 'tick-label', 'text-anchor': 'middle' });
    }

    data.forEach((d, i) => {
      const cy = padTop + rowH * (i + 0.5);
      const answer = !!d.highlight;
      const negative = d.value < 0;
      const x0 = negative ? gx(d.value) : zero;
      const w = Math.max(2, Math.abs(gx(d.value) - zero));
      const g = el('g', {}, svg);

      if (answer) {
        el('rect', {
          x: 0, y: padTop + rowH * i, width: f.W, height: rowH, rx: 4,
          class: 'answer-row', 'pointer-events': 'none',
        }, g);
      }

      const bar = el('rect', {
        x: x0, y: cy - barH / 2, width: w, height: barH, rx: 4,
        class: `bar${negative ? ' is-negative' : ''}${answer ? ' is-answer' : ''}`,
      }, g);

      text(g, labelW - 10, cy + 4, d.label, { class: `cat-label${answer ? ' is-answer' : ''}`, 'text-anchor': 'end' });

      const lx = negative ? x0 - 6 : x0 + w + 6;
      text(g, lx, cy + 4, fmt(d.value), {
        class: 'value-label',
        'text-anchor': negative ? 'end' : 'start',
      });

      bindTip(bar, d.tipHTML || tipHTML(d.label, [[opts.valueLabel || 'Value', fmt(d.value)]]));
    });

    el('line', { x1: zero, y1: padTop, x2: zero, y2: padTop + plotH, class: 'zero-line' }, svg);
    el('line', { x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH, class: 'axis-line' }, svg);
    if (opts.axisTitle) text(svg, padLeft + plotW / 2, f.H - 6, opts.axisTitle, { class: 'axis-label', 'text-anchor': 'middle' });
  }

  /* --------------------------- vertical column --------------------- */

  /** Monthly columns. opts.data: [{label, value, highlight}] */
  function columns(container, opts) {
    const data = opts.data;
    const fmt = opts.format || ((v) => String(v));
    const max = Math.max(1, ...data.map((d) => d.value));
    const axisMax = niceMax(max, 4);
    const yLabelW = Math.max(44, Math.ceil(textWidth(fmt(axisMax), 10.5)) + 14);
    const f = frame(container, { height: container.clientHeight, padLeft: yLabelW, padRight: 14, padTop: 24, padBottom: 46 });
    const { svg, plotW, plotH, padLeft, padTop } = f;

    for (const t of ticks(axisMax, 4)) {
      const y = padTop + plotH - (t / axisMax) * plotH;
      el('line', { x1: padLeft, y1: y, x2: padLeft + plotW, y2: y, class: 'grid-line' }, svg);
      text(svg, padLeft - 8, y + 4, fmt(t), { class: 'tick-label', 'text-anchor': 'end' });
    }

    const slot = plotW / data.length;
    const barW = Math.min(46, Math.max(6, slot * 0.66));

    data.forEach((d, i) => {
      const cx = padLeft + slot * (i + 0.5);
      const h = (d.value / axisMax) * plotH;
      const yTop = padTop + plotH - h;
      const g = el('g', {}, svg);
      const col = el('rect', {
        x: cx - barW / 2, y: yTop, width: barW, height: Math.max(h, d.value > 0 ? 1.5 : 0),
        rx: Math.min(5, barW / 3),
        class: `col${d.highlight ? ' is-answer' : ''}`,
      }, g);
      if (d.highlight) text(g, cx, yTop - 6, fmt(d.value), { class: 'value-label', 'text-anchor': 'middle' });
      text(g, cx, padTop + plotH + 18, d.label, { class: `tick-label${d.highlight ? ' cat-label is-answer' : ''}`, 'text-anchor': 'middle' });
      bindTip(col, d.tipHTML || tipHTML(d.fullLabel || d.label, [[opts.valueLabel || 'Sales', fmt(d.value)]]));
    });

    el('line', { x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH, class: 'axis-line' }, svg);
    if (opts.axisTitle) text(svg, padLeft + plotW / 2, f.H - 6, opts.axisTitle, { class: 'axis-label', 'text-anchor': 'middle' });
  }

  /* ------------------------------ dot plot ------------------------- */

  /** Dot plot with optional quartile ranges per category. */
  function dotPlot(container, opts) {
    const data = opts.data.filter((d) => Number.isFinite(d.value));
    if (!data.length) return empty(container, opts.emptyText || 'No sales match these settings.');

    const labelW = opts.labelWidth || Math.max(64, Math.ceil(Math.max(...data.map((d) => textWidth(d.label, 12)))) + 12);
    const fmt = opts.format || ((v) => String(v));
    const rightRoom = Math.ceil(Math.max(...data.map((d) => textWidth(fmt(d.value), 11))) + 24);
    const f = frame(container, { height: container.clientHeight, padLeft: labelW, padRight: rightRoom, padTop: 8, padBottom: 42 });
    const { svg, plotW, plotH, padLeft, padTop } = f;
    const vals = data.flatMap((d) => [d.value, d.q1 ?? d.value, d.q3 ?? d.value]);
    const axisMax = niceMax(Math.max(...vals), 4);
    const gx = (v) => padLeft + (v / axisMax) * plotW;
    const rowH = plotH / data.length;

    for (const t of ticks(axisMax, 4)) {
      const x = gx(t);
      el('line', { x1: x, y1: padTop, x2: x, y2: padTop + plotH, class: 'grid-line' }, svg);
      text(svg, x, padTop + plotH + 16, fmt(t), { class: 'tick-label', 'text-anchor': 'middle' });
    }

    data.forEach((d, i) => {
      const cy = padTop + rowH * (i + 0.5);
      const g = el('g', {}, svg);
      const answer = !!d.highlight;

      if (answer) {
        el('rect', {
          x: 0, y: padTop + rowH * i, width: f.W, height: rowH, rx: 4,
          class: 'answer-row', 'pointer-events': 'none',
        }, g);
      }

      if (Number.isFinite(d.q1) && Number.isFinite(d.q3)) {
        el('line', { x1: gx(d.q1), y1: cy, x2: gx(d.q3), y2: cy, class: 'range-line' }, g);
        el('line', { x1: gx(d.q1), y1: cy - 5, x2: gx(d.q1), y2: cy + 5, class: 'range-cap' }, g);
        el('line', { x1: gx(d.q3), y1: cy - 5, x2: gx(d.q3), y2: cy + 5, class: 'range-cap' }, g);
      }

      const dot = el('circle', {
        cx: gx(d.value), cy, r: answer ? 6.5 : 5,
        class: 'dot', ...(answer ? {} : { style: 'fill:var(--ink-3)' }),
      }, g);

      text(g, padLeft - 10, cy + 4, d.label, { class: `cat-label${answer ? ' is-answer' : ''}`, 'text-anchor': 'end' });
      const labelX = Number.isFinite(d.q3) ? Math.max(gx(d.value), gx(d.q3)) + 9 : gx(d.value) + (answer ? 11 : 9);
      text(g, Math.min(f.W - 6, labelX), cy + 4, fmt(d.value), {
        class: 'value-label',
        'text-anchor': labelX > f.W - 32 ? 'end' : 'start',
      });

      bindTip(dot, d.tipHTML || tipHTML(d.label, [[opts.valueLabel || 'Median', fmt(d.value)]]));
    });

    el('line', { x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH, class: 'axis-line' }, svg);
    if (opts.axisTitle) text(svg, padLeft + plotW / 2, f.H - 6, opts.axisTitle, { class: 'axis-label', 'text-anchor': 'middle' });
  }

  /* ------------------------------ slope ---------------------------- */

  /** Two-column slope chart. data: [{label, left, right, highlight, tipHTML}] */
  function slope(container, opts) {
    const data = opts.data;
    const leftText = (d) => `${d.label}  #${d.left}`;
    const rightText = (d) => {
      const delta = d.left - d.right;
      const move = delta === 0 ? '' : ` (${delta > 0 ? '+' : ''}${delta})`;
      return `#${d.right}  ${d.label}${move}`;
    };
    const maxLeftW = Math.ceil(Math.max(...data.map((d) => textWidth(leftText(d), 12)))) + 16;
    const maxRightW = Math.ceil(Math.max(...data.map((d) => textWidth(rightText(d), 12)))) + 16;
    const f = frame(container, { height: container.clientHeight, padLeft: maxLeftW, padRight: maxRightW, padTop: 38, padBottom: 18 });
    const { svg, plotW, plotH, padLeft, padTop } = f;
    const xL = padLeft;
    const xR = padLeft + plotW;

    if (opts.showHeadings !== false) {
      text(svg, xL, padTop - 16, opts.leftTitle || 'Before', { class: 'axis-label', 'text-anchor': 'start' });
      text(svg, xR, padTop - 16, opts.rightTitle || 'After', { class: 'axis-label', 'text-anchor': 'end' });
    }

    const yFor = (rank) => padTop + ((rank - 1) / Math.max(1, data.length - 1)) * plotH;

    for (const d of data) {
      const y1 = yFor(d.left);
      const y2 = yFor(d.right);
      const g = el('g', {}, svg);
      const answer = !!d.highlight;
      const moved = d.left !== d.right;
      const dropped = d.right > d.left;

      const line = el('path', {
        d: `M ${xL} ${y1} C ${xL + plotW * 0.42} ${y1}, ${xR - plotW * 0.42} ${y2}, ${xR} ${y2}`,
        class: `slope-line${answer ? ' is-answer' : ''}`,
        fill: 'none',
        style: dropped ? 'stroke:var(--neg)' : (answer || moved ? '' : 'opacity:0.32'),
      }, g);

      const dotStyle = dropped ? 'stroke:var(--neg);fill:var(--neg)' : '';
      el('circle', { cx: xL, cy: y1, r: answer ? 4.5 : 3, class: `slope-dot${answer ? ' is-answer' : ''}`, ...(dotStyle ? { style: dotStyle } : {}) }, g);
      el('circle', { cx: xR, cy: y2, r: answer ? 4.5 : 3, class: `slope-dot${answer ? ' is-answer' : ''}`, ...(dotStyle ? { style: dotStyle } : {}) }, g);

      const lblStyle = dropped ? 'fill:var(--neg);font-weight:700' : '';
      text(g, xL - 10, y1 + 4, leftText(d), {
        class: `cat-label${answer ? ' is-answer' : ''}`,
        'text-anchor': 'end',
        ...(lblStyle ? { style: lblStyle } : {}),
      });
      text(g, xR + 10, y2 + 4, rightText(d), {
        class: `cat-label${answer ? ' is-answer' : ''}`,
        'text-anchor': 'start',
        ...(lblStyle ? { style: lblStyle } : {}),
      });

      bindTip(line, d.tipHTML || tipHTML(d.label, [
        [opts.leftTitle || 'Before', `rank ${d.left}`],
        [opts.rightTitle || 'After', `rank ${d.right}`],
      ]));
    }
  }

  /* ---------------------------- histogram -------------------------- */

  /** opts.data: [{x0, x1, count, highlight}], opts.marker: value */
  function histogram(container, opts) {
    const data = opts.data;
    const fmt = opts.format || ((v) => String(v));
    const tickFmt = opts.tickFormat || ((v) => (Number.isInteger(v) ? fmt(v) : String(v)));
    const max = Math.max(1, ...data.map((d) => d.count));
    const axisMax = niceMax(max, 4);
    const yLabelW = Math.max(48, Math.ceil(textWidth(tickFmt(axisMax), 10.5)) + 14);
    const f = frame(container, { height: container.clientHeight, padLeft: yLabelW, padRight: 22, padTop: 26, padBottom: 46 });
    const { svg, plotW, plotH, padLeft, padTop } = f;
    const xMax = Math.max(...data.map((d) => d.x1));
    const gx = (v) => padLeft + (v / xMax) * plotW;

    for (const t of ticks(axisMax, 4)) {
      const y = padTop + plotH - (t / axisMax) * plotH;
      el('line', { x1: padLeft, y1: y, x2: padLeft + plotW, y2: y, class: 'grid-line' }, svg);
      text(svg, padLeft - 8, y + 4, tickFmt(t), { class: 'tick-label', 'text-anchor': 'end' });
    }

    for (const d of data) {
      const x = gx(d.x0);
      const w = Math.max(1, gx(d.x1) - gx(d.x0) - 1);
      const h = (d.count / axisMax) * plotH;
      const g = el('g', {}, svg);
      const rect = el('rect', {
        x, y: padTop + plotH - h, width: w, height: Math.max(h, d.count > 0 ? 1.5 : 0),
        rx: 2,
        class: `hist${d.highlight ? ' is-answer' : ''}`,
      }, g);
      bindTip(rect, tipHTML(`${opts.binLabel || 'Range'} ${d.x0.toFixed(1)}–${d.x1.toFixed(1)}`, [
        [opts.valueLabel || 'Sales', fmt(d.count)],
      ]));
    }

    const stepCount = Math.min(6, Math.max(3, Math.floor(plotW / 110)));
    const xFmt = opts.xTickFormat || ((v) => (Number.isInteger(v) ? String(v) : Number(v.toFixed(1)).toString()));
    const xStep = xMax <= 20 ? Math.max(1, Math.ceil(xMax / stepCount)) : xMax / stepCount;
    for (let v = 0; v <= xMax + 1e-6; v += xStep) {
      text(svg, gx(v), padTop + plotH + 16, xFmt(v), { class: 'tick-label', 'text-anchor': 'middle' });
    }

    if (Number.isFinite(opts.marker)) {
      const mx = gx(Math.min(opts.marker, xMax));
      el('line', { x1: mx, y1: padTop, x2: mx, y2: padTop + plotH, class: 'median-line' }, svg);
      const nearRight = mx > padLeft + plotW - 100;
      text(svg, mx + (nearRight ? -6 : 6), padTop - 6, opts.markerLabel || `median ${opts.marker.toFixed(1)}`, {
        class: 'value-label', 'text-anchor': nearRight ? 'end' : 'start',
      });
    }

    el('line', { x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH, class: 'axis-line' }, svg);
    if (opts.axisTitle) text(svg, padLeft + plotW / 2, f.H - 6, opts.axisTitle, { class: 'axis-label', 'text-anchor': 'middle' });
  }

  /* ------------------------- grouped columns ----------------------- */

  /** opts.groups: [{label, a, b, highlight}], opts.series: [{name, cls}] */
  function grouped(container, opts) {
    const { groups, series } = opts;
    const fmt = opts.format || ((v) => String(v));
    const axisMax = niceMax(Math.max(1, ...groups.flatMap((g) => series.map((s) => g[s.key]))), 4);
    const yLabelW = Math.max(46, Math.ceil(textWidth(fmt(axisMax), 10.5)) + 14);
    const f = frame(container, { height: container.clientHeight, padLeft: yLabelW, padRight: 14, padTop: 28, padBottom: 46 });
    const { svg, plotW, plotH, padLeft, padTop } = f;

    for (const t of ticks(axisMax, 4)) {
      const y = padTop + plotH - (t / axisMax) * plotH;
      el('line', { x1: padLeft, y1: y, x2: padLeft + plotW, y2: y, class: 'grid-line' }, svg);
      text(svg, padLeft - 8, y + 4, fmt(t), { class: 'tick-label', 'text-anchor': 'end' });
    }

    // Series legend at top-right inside padTop
    let legX = padLeft;
    series.forEach((s) => {
      el('rect', { x: legX, y: 6, width: 10, height: 10, rx: 2, class: `col${s.cls ? ` ${s.cls}` : ''}` }, svg);
      text(svg, legX + 15, 15, s.name, { class: 'tick-label', 'text-anchor': 'start' });
      legX += Math.ceil(textWidth(s.name, 10.5)) + 32;
    });

    const slot = plotW / groups.length;
    const barW = Math.min(28, (slot * 0.68) / series.length);

    groups.forEach((g, i) => {
      const cx = padLeft + slot * (i + 0.5);
      const grp = el('g', {}, svg);
      series.forEach((s, si) => {
        const v = g[s.key];
        const h = (v / axisMax) * plotH;
        const x = cx - (barW * series.length) / 2 + si * barW;
        const rect = el('rect', {
          x, y: padTop + plotH - h, width: Math.max(2, barW - 2), height: Math.max(h, v > 0 ? 1.5 : 0),
          rx: 4, class: `col${s.cls ? ` ${s.cls}` : ''}`,
        }, grp);
        bindTip(rect, tipHTML(g.label, [[s.name, fmt(v)]]));
      });
      text(grp, cx, padTop + plotH + 18, g.label, {
        class: `tick-label${g.highlight ? ' cat-label is-answer' : ''}`,
        'text-anchor': 'middle',
      });
    });

    el('line', { x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH, class: 'axis-line' }, svg);
    if (opts.axisTitle) text(svg, padLeft + plotW / 2, f.H - 6, opts.axisTitle, { class: 'axis-label', 'text-anchor': 'middle' });
  }

  /* ---------------------------- registry --------------------------- */

  function register(draw) {
    state.registry.push(draw);
  }

  function redrawAll() {
    for (const d of state.registry) {
      try { d(); } catch (err) { console.error(err); }
    }
  }

  function redraw(draw) {
    draw();
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      hideTip();
      redrawAll();
    }, 120);
  });

  return {
    el, text, hbar, divergingBar, columns, dotPlot, slope, histogram, grouped,
    empty, tipHTML, bindTip, register, redrawAll, redraw, hideTip, textWidth, niceMax, ticks,
  };
})();
