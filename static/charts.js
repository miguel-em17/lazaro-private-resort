/* Lazaro Analytics - dependency-free animated SVG charts, compact tile graphs and
   Chart.js-powered detail views. Every figure comes from #chartData (real DB rows). */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', uid = 0;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n); return n;
  }
  function peso(v) { return '₱' + Number(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function niceMax(v) {
    var raw = Math.max(v, 4) / 4, step;
    if (raw <= 10) step = Math.ceil(raw);
    else { var p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p; step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
    return step * 4;
  }
  function tipFor(box) {
    var t = box.querySelector('.chart-tip');
    if (!t) { t = document.createElement('div'); t.className = 'chart-tip'; box.appendChild(t); }
    return t;
  }
  function showTip(box, tip, html, x, y) {
    tip.innerHTML = html; tip.style.opacity = 1;
    var w = tip.offsetWidth, left = Math.min(Math.max(x - w / 2, 4), box.clientWidth - w - 4);
    tip.style.left = left + 'px'; tip.style.top = Math.max(y - 56, 0) + 'px';
  }
  function count(node, to, ms, fmt) {
    if (reduce) { node.textContent = fmt(to); return; }
    var t0 = null;
    (function step(t) {
      if (t0 === null) t0 = t;
      var k = Math.min((t - t0) / ms, 1), e = 1 - Math.pow(1 - k, 3);
      node.textContent = fmt(to * e);
      if (k < 1) requestAnimationFrame(step);
    })(performance.now());
  }

  /* ---------- animated line graph (months on x, values on y) ---------- */
  function lineChart(box, labels, values, o) {
    o = o || {};
    box.querySelectorAll('svg').forEach(function (s) { s.remove(); });
    var color = css(o.color || '--primary'), id = 'lnGrad' + (++uid);
    var W = Math.max(box.clientWidth, 280), H = 300, m = { l: o.money ? 62 : 40, r: 18, t: 16, b: 42 };
    var iw = W - m.l - m.r, ih = H - m.t - m.b, n = values.length;
    var max = niceMax(Math.max.apply(null, values.concat([1])));
    var x = function (i) { return m.l + (n === 1 ? iw / 2 : i * iw / (n - 1)); };
    var y = function (v) { return m.t + ih - (v / max) * ih; };
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.aria || 'Line graph' }, box);
    var defs = el('defs', {}, svg), g = el('linearGradient', { id: id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': .38 }, g);
    el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }, g);
    var text = css('--muted'), grid = css('--line');
    for (var t = 0; t <= 4; t++) {
      var v = max * t / 4, yy = y(v);
      el('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, stroke: grid, 'stroke-dasharray': t ? '3 6' : '' }, svg);
      var lab = el('text', { x: m.l - 10, y: yy + 4, 'text-anchor': 'end', 'font-size': 11, fill: text }, svg);
      lab.textContent = o.money ? (v >= 1000 ? '₱' + Math.round(v / 1000) + 'k' : '₱' + Math.round(v)) : (Math.round(v) + (o.suffix || ''));
    }
    var step = Math.ceil(n / Math.max(Math.floor(iw / 66), 1));
    labels.forEach(function (l, i) {
      if (i % step && i !== n - 1) return;
      var tx = el('text', { x: x(i), y: H - 14, 'text-anchor': 'middle', 'font-size': 11, fill: text }, svg); tx.textContent = l;
    });
    var pts = values.map(function (v, i) { return [x(i), y(v)]; }), d = '';
    pts.forEach(function (p, i) {
      if (!i) { d = 'M' + p[0] + ',' + p[1]; return; }
      var p0 = pts[i - 2] || pts[i - 1], p1 = pts[i - 1], p3 = pts[i + 1] || p;
      var c1y = Math.min(Math.max(p1[1] + (p[1] - p0[1]) / 6, m.t), m.t + ih), c2y = Math.min(Math.max(p[1] - (p3[1] - p1[1]) / 6, m.t), m.t + ih);
      d += ' C' + (p1[0] + (p[0] - p0[0]) / 6) + ',' + c1y + ' ' + (p[0] - (p3[0] - p1[0]) / 6) + ',' + c2y + ' ' + p[0] + ',' + p[1];
    });
    if (n > 1) {
      if (!o.noFill) el('path', { d: d + ' L' + pts[n - 1][0] + ',' + (m.t + ih) + ' L' + pts[0][0] + ',' + (m.t + ih) + ' Z', fill: 'url(#' + id + ')', 'class': 'ln-area' }, svg);
      el('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round', pathLength: 1, 'class': 'ln-line', style: 'filter:drop-shadow(0 0 6px ' + color + ')' }, svg);
    }
    var dotColor = o.point || color;
    var tip = tipFor(box), cross = el('line', { y1: m.t, y2: m.t + ih, stroke: color, 'stroke-opacity': 0, 'stroke-dasharray': '3 4' }, svg);
    pts.forEach(function (p, i) {
      var c = el('circle', { cx: p[0], cy: p[1], r: 4.5, fill: dotColor, stroke: color, 'stroke-width': 2.5, 'class': 'ln-dot', style: 'animation-delay:' + (0.5 + i * 0.045) + 's' }, svg);
      var hit = el('rect', { x: p[0] - Math.max(iw / (n * 2), 12), y: m.t, width: Math.max(iw / n, 24), height: ih, fill: 'transparent' }, svg);
      hit.addEventListener('mouseenter', function () {
        c.setAttribute('r', 7); cross.setAttribute('x1', p[0]); cross.setAttribute('x2', p[0]); cross.setAttribute('stroke-opacity', .5);
        var reading = o.money ? peso(values[i]) : (o.suffix ? values[i] + o.suffix : values[i] + ' reservation' + (values[i] === 1 ? '' : 's'));
        showTip(box, tip, '<b>' + labels[i] + '</b><br>' + reading, p[0], p[1]);
      });
      hit.addEventListener('mouseleave', function () { c.setAttribute('r', 4.5); cross.setAttribute('stroke-opacity', 0); tip.style.opacity = 0; });
    });
  }

  /* ---------- animated doughnut with the total in the centre ---------- */
  var STATUS_COLOR = {
    'Pending': '--c-pending', 'Confirmed': '--c-confirmed',
    'Rejected': '--c-declined', 'Declined': '--c-declined',
    'Cancelled': '--c-cancelled', 'Checked-in': '--c-checked-in',
    'Completed': '--c-checked-out', 'Checked-out': '--c-checked-out'
  };
  var STATUS_SLUG = {
    'Pending': 'pending', 'Confirmed': 'confirmed', 'Rejected': 'rejected',
    'Cancelled': 'cancelled', 'Checked-in': 'checked-in', 'Completed': 'completed'
  };
  var PALETTE = ['--gold', '--primary', '--c-pending', '--c-checked-out', '--c-declined', '--c-cancelled'];

  function legendRow(it, i, color, total, o, onHover, onLeave) {
    var row = document.createElement('div');
    var live = it.value > 0;
    var slug = STATUS_SLUG[it.label] || 'other';
    row.className = 'neu-legend-row neu-' + slug + (live ? ' is-live' : ' is-empty');
    row.style.animationDelay = (i * 60) + 'ms';
    row.style.setProperty('--c', color);
    var shown = o.money ? peso(it.value) : String(it.value);
    row.innerHTML = '<span class="neu-label">' + it.label + '</span>' +
      '<b class="neu-count">' + shown + '</b>';
    row.addEventListener('mouseenter', onHover);
    row.addEventListener('mouseleave', onLeave);
    if (o.onPick) {
      row.classList.add('is-pickable');
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-label', it.label + ' (' + shown + ') - view reservations');
      row.addEventListener('click', function () { o.onPick(it.label); });
      row.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.onPick(it.label); }
      });
    }
    return row;
  }

  /* ---------- status popup: who booked, when and for how much ---------- */
  function statusDialog(d, label) {
    var dlg = document.getElementById('statusDialog');
    if (!dlg) return;
    var rows = (d.bookings || []).filter(function (b) { return b.label === label; });
    var title = document.getElementById('statusDialogTitle'), sub = document.getElementById('statusDialogSub'), body = document.getElementById('statusDialogBody');
    if (title) title.textContent = label;
    if (sub) sub.textContent = rows.length
      ? rows.length + ' reservation' + (rows.length === 1 ? '' : 's') + ' with this status'
      : 'No reservations with this status in the selected period.';
    if (body) {
      body.innerHTML = rows.length ? rows.map(function (b) {
        return '<div class="an-status-row">' +
          '<span class="an-status-who"><b>' + esc(b.guest) + '</b><small>' + esc(b.phone || b.email || '—') + '</small></span>' +
          '<span class="an-status-meta"><b>' + esc(b.reference) + '</b><small>' + esc(b.accommodation) + ' · ' + esc(b.dates) + '</small></span>' +
          '<span class="an-status-amt"><b>' + esc(b.amount_label) + '</b><small>' + esc(b.status) + '</small></span>' +
        '</div>';
      }).join('') : '<p class="an-empty">Nothing to show for this status.</p>';
    }
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
    else dlg.setAttribute('open', '');
  }

  function centerTarget(total, o) {
    var node = o.centerTarget;
    if (!node) return false;
    var value = node.querySelector('b'), label = node.querySelector('small');
    var fmt = function (v) { return o.money ? peso(v).replace(/\.\d+$/, '') : String(Math.round(v)); };
    if (value) count(value, total, 900, fmt);
    if (label) label.textContent = total ? (o.center || 'reservations') : 'No data yet';
    return true;
  }
  function donut(box, legend, items, o) {
    o = o || {};
    box.querySelectorAll('svg').forEach(function (s) { s.remove(); });
    var total = items.reduce(function (a, b) { return a + b.value; }, 0), R = 70, C = 2 * Math.PI * R;
    var animate = !reduce && o.animate !== false;
    if (o.centerTarget) box.classList.add('neu-donut-canvas');
    var colorOf = function (it, i) { return css(STATUS_COLOR[it.label] || PALETTE[i % PALETTE.length]); };
    var svg = el('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': o.aria || 'Doughnut chart', style: 'max-width:100%;height:100%;margin:auto' }, box);
    el('circle', { cx: 100, cy: 100, r: R, fill: 'none', stroke: css('--line'), 'stroke-opacity': .35, 'stroke-width': 26 }, svg);
    var gr = el('g', { transform: 'rotate(-90 100 100)' }, svg), tip = tipFor(box), off = 0, segs = [], live = items.filter(function (a) { return a.value; }).length;
    items.forEach(function (it, i) {
      if (!it.value) return;
      var len = it.value / total * C;
      // Rounded caps extend by half the stroke on each side; reserve that much
      // plus ~6px of visible breathing room between neighbouring segments.
      var gap = live > 1 ? Math.min(30, C / live * .35) : 0;
      var final = Math.max(len - gap, .5);
      var c = el('circle', { cx: 100, cy: 100, r: R, fill: 'none', stroke: colorOf(it, i), 'stroke-width': 26, 'stroke-linecap': 'round',
        'stroke-dasharray': (animate ? 0 : final) + ' ' + C, 'stroke-dashoffset': -off, 'class': 'donut-seg' }, gr);
      if (animate) {
        var t0 = performance.now() + i * 110;
        (function grow(t) {
          var k = Math.min(Math.max((t - t0) / 800, 0), 1), e = 1 - Math.pow(1 - k, 3);
          c.setAttribute('stroke-dasharray', (final * e) + ' ' + C);
          if (k < 1) requestAnimationFrame(grow);
        })(performance.now());
      }
      segs[i] = c; off += len;
      c.addEventListener('mouseenter', function () { c.setAttribute('stroke-width', 31); showTip(box, tip, '<b>' + it.label + '</b><br>' + (o.money ? peso(it.value) : it.value), box.clientWidth / 2, 70); hl(i, true); });
      c.addEventListener('mouseleave', function () { c.setAttribute('stroke-width', 26); tip.style.opacity = 0; hl(i, false); });
    });
    if (!centerTarget(total, o)) {
      var big = el('text', { x: 100, y: o.money ? 100 : 102, 'text-anchor': 'middle', 'font-size': o.money ? 17 : 30, 'font-weight': 700, fill: css('--text') }, svg);
      count(big, total, 900, function (v) { return o.money ? peso(v).replace(/\.\d+$/, '') : Math.round(v); });
      var sm = el('text', { x: 100, y: o.money ? 120 : 122, 'text-anchor': 'middle', 'font-size': 11, fill: css('--muted') }, svg);
      sm.textContent = total ? (o.center || 'reservations') : 'No data yet';
    }
    function hl(i, on) { var r = legend && legend.children[i]; if (r) r.classList.toggle('hl', on); }
    if (legend) {
      legend.innerHTML = '';
      items.forEach(function (it, i) {
        var color = colorOf(it, i);
        var row = legendRow(it, i, color, total, o,
          function () { if (segs[i]) segs[i].setAttribute('stroke-width', 31); },
          function () { if (segs[i]) segs[i].setAttribute('stroke-width', 26); });
        legend.appendChild(row);
      });
      if (!items.length) legend.innerHTML = '<div class="muted">No payments recorded in this period.</div>';
    }
  }

  /* ---------- compact tile graphs (always SVG, independent of Chart.js) ---------- */
  function clearGraph(box) { if (box) { box.innerHTML = ''; box.classList.remove('cj-box'); } }
  function miniEmpty(box) { if (box) box.innerHTML = '<span class="mini-empty">No data yet</span>'; }
  function miniLine(box, values, o) {
    if (!box) return;
    o = o || {};
    clearGraph(box);
    var list = (values || []).map(Number);
    if (!list.length) { miniEmpty(box); return; }
    var W = 160, H = 44, p = 4, color = css(o.color || '--primary'), id = 'miniGrad' + (++uid);
    var hasData = list.some(function (v) { return v > 0; });
    var max = Math.max.apply(null, list) || 1, n = list.length;
    var pts = list.map(function (v, i) {
      return [n === 1 ? W / 2 : p + i * (W - 2 * p) / (n - 1), H - p - (v / max) * (H - 2 * p)];
    });
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, box);
    var defs = el('defs', {}, svg), g = el('linearGradient', { id: id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': .35 }, g);
    el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }, g);
    var line = pts.map(function (q, i) { return (i ? 'L' : 'M') + q[0] + ',' + q[1]; }).join(' ');
    el('path', { d: line + ' L' + pts[n - 1][0] + ',' + H + ' L' + pts[0][0] + ',' + H + ' Z', fill: 'url(#' + id + ')' }, svg);
    el('polyline', { points: pts.map(function (q) { return q[0] + ',' + q[1]; }).join(' '), fill: 'none', stroke: color,
      'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke',
      opacity: hasData ? 1 : .45 }, svg);
  }
  function miniBars(box, values, o) {
    if (!box) return;
    o = o || {};
    clearGraph(box);
    var list = (values || []).slice(0, 8).map(Number);
    if (!list.length) { miniEmpty(box); return; }
    var W = 160, H = 44, gap = 4, color = css(o.color || '--primary');
    var hasData = list.some(function (v) { return v > 0; });
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, box);
    if (!hasData) {
      // Nothing recorded yet: a quiet dashed baseline instead of empty bars.
      [8, 62, 116].forEach(function (x) {
        el('line', { x1: x, x2: x + 34, y1: H / 2, y2: H / 2, stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-dasharray': '7 7', opacity: .7 }, svg);
      });
      return;
    }
    var max = Math.max.apply(null, list) || 1, bw = (W - gap * (list.length - 1)) / list.length;
    list.forEach(function (v, i) {
      var h = hasData ? Math.max((v / max) * (H - 4), 2) : 2;
      el('rect', { x: i * (bw + gap), y: H - h, width: Math.max(bw, 2), height: h, rx: 3, fill: color, opacity: .88 }, svg);
    });
  }
  function drawMinis(d) {
    d = d || {};
    var methods = (d.methods || []).map(function (m) { return m.value; });
    var perf = (d.perf || []).map(function (p) { return p.count; });
    miniBars(document.getElementById('miniOcc'), d.occupancy || [0], { color: '--an-occ' });
    miniBars(document.getElementById('miniPay'), d.payments || [0], { color: '--an-pay' });
    miniBars(document.getElementById('miniMeth'), methods.length ? methods : [0], { color: '--an-meth' });
    miniBars(document.getElementById('miniPerf'), perf.length ? perf : [0], { color: '--an-perf' });
  }

  /* ---------- Chart.js layer. Falls back to the SVG charts above if it cannot load. ---------- */
  var cj = {};
  function cjKill() { for (var k in cj) { try { cj[k].destroy(); } catch (e) {} } cj = {}; }
  /* Only rebuild the charts we are about to repaint: wiping every chart would
     also blank the trend graph and the status dial while a detail view opens. */
  function cjKillBoxes(boxes) {
    Object.keys(boxes || {}).forEach(function (k) {
      var box = boxes[k];
      if (box && box.id && cj[box.id]) { try { cj[box.id].destroy(); } catch (e) {} delete cj[box.id]; }
    });
  }
  function cjCanvas(box) { box.innerHTML = ''; box.classList.add('cj-box'); var c = document.createElement('canvas'); box.appendChild(c); return c; }
  function grad(ctx, color, a) {
    var g = ctx.createLinearGradient(0, 0, 0, 300); g.addColorStop(0, color + a); g.addColorStop(1, color + '00'); return g;
  }
  function hex(v) { return css(v); }
  function cjBase(money, suffix) {
    var text = css('--muted'), grid = css('--line');
    return {
      responsive: true, maintainAspectRatio: false,
      animation: (reduce || document.hidden) ? false : { duration: 1400, easing: 'easeOutQuart' },
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false },
        tooltip: { backgroundColor: 'rgba(8,26,16,.94)', borderColor: 'rgba(212,175,55,.55)', borderWidth: 1, titleColor: '#f3d98a', bodyColor: '#f4f7f1', padding: 12, cornerRadius: 12, displayColors: false,
          callbacks: { label: function (c) { var v = c.parsed.y; return money ? peso(v) : (suffix ? v + suffix : v + ' reservation' + (v === 1 ? '' : 's')); } } } },
      scales: { x: { grid: { display: false }, ticks: { color: text, maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, grid: { color: grid, borderDash: [3, 6] }, ticks: { color: text, precision: 0, callback: function (v) { return money ? (v >= 1000 ? '₱' + Math.round(v / 1000) + 'k' : '₱' + v) : (suffix ? v + suffix : v); } } } }
    };
  }
  function cjLine(box, labels, values, color, o) {
    o = o || {}; var cv = cjCanvas(box), ctx = cv.getContext('2d'), opt = cjBase(o.money, o.suffix);
    if (o.suffix) opt.scales.y.suggestedMax = 100;
    cj[box.id] = new Chart(ctx, { type: 'line', data: { labels: labels, datasets: [{ data: values, borderColor: color, backgroundColor: o.noFill ? 'transparent' : grad(ctx, color, '66'), fill: !o.noFill, tension: .42, borderWidth: 3,
      pointRadius: 4.5, pointHoverRadius: 8, pointBackgroundColor: o.point || css('--glass-strong') || '#0b1f14', pointBorderColor: color, pointBorderWidth: 2.5 }] }, options: opt });
  }
  function cjBar(box, labels, values, color, o) {
    o = o || {}; var cv = cjCanvas(box), ctx = cv.getContext('2d'), opt = cjBase(o.money);
    cj[box.id] = new Chart(ctx, { type: 'bar', data: { labels: labels, datasets: [{ data: values, backgroundColor: grad(ctx, color, 'ee'), borderColor: color, borderWidth: 1.5, borderRadius: 10, borderSkipped: false, maxBarThickness: 46 }] }, options: opt });
  }
  var cjCenter = { id: 'cjCenter', afterDraw: function (ch, a, o) {
    if (!o || o.text == null) return;
    if (o.centerTarget) {
      var value = o.centerTarget.querySelector('b'), label = o.centerTarget.querySelector('small');
      if (value && value.textContent !== o.text) value.textContent = o.text;
      if (label && label.textContent !== o.sub) label.textContent = o.sub;
      return;
    }
    var c = ch.ctx, ar = ch.chartArea, cx = (ar.left + ar.right) / 2, cy = (ar.top + ar.bottom) / 2;
    c.save(); c.textAlign = 'center'; c.fillStyle = css('--text'); c.font = '700 ' + (o.money ? 22 : 30) + 'px Fraunces, serif'; c.fillText(o.text, cx, cy + (o.money ? 2 : 6));
    c.fillStyle = css('--muted'); c.font = '12px Figtree, "DM Sans", sans-serif'; c.fillText(o.sub, cx, cy + 24); c.restore(); } };
  function cjDonut(box, legend, items, o) {
    o = o || {}; var total = items.reduce(function (a, b) { return a + b.value; }, 0), cv = cjCanvas(box);
    var colors = items.map(function (it, i) { return css(STATUS_COLOR[it.label] || PALETTE[i % PALETTE.length]); });
    var animate = !reduce && !document.hidden && o.animate !== false;
    if (o.centerTarget) box.classList.add('neu-donut-canvas');
    cj[box.id] = new Chart(cv.getContext('2d'), { type: 'doughnut', plugins: [cjCenter],
      data: { labels: items.map(function (i) { return i.label; }), datasets: [{ data: items.map(function (i) { return i.value; }), backgroundColor: colors,
        borderColor: 'rgba(0,0,0,0)', borderWidth: 0, borderRadius: 12, spacing: 6, hoverOffset: 8 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: o.cutout || '68%', animation: animate ? { animateRotate: true, animateScale: true, duration: 1400, easing: 'easeOutQuart' } : false,
        onClick: function (evt, els) { if (o.onPick && els && els.length) o.onPick(items[els[0].index].label); },
        plugins: { legend: { display: false }, cjCenter: { text: o.money ? peso(total).replace(/\.\d+$/, '') : String(total), sub: total ? (o.center || 'reservations') : 'No data yet', money: o.money, centerTarget: o.centerTarget || null },
          tooltip: { backgroundColor: 'rgba(8,26,16,.94)', borderColor: 'rgba(212,175,55,.55)', borderWidth: 1, titleColor: '#f3d98a', bodyColor: '#f4f7f1', padding: 12, cornerRadius: 12,
            callbacks: { label: function (c) { var v = c.parsed; return ' ' + (o.money ? peso(v) : v); } } } } } });
    box.style.minHeight = '220px';
    if (legend) {
      legend.innerHTML = '';
      items.forEach(function (it, i) {
        var row = legendRow(it, i, colors[i], total, o,
          function () { var ch = cj[box.id]; if (ch) { ch.setActiveElements([{ datasetIndex: 0, index: i }]); ch.update(); } },
          function () { var ch = cj[box.id]; if (ch) { ch.setActiveElements([]); ch.update(); } });
        legend.appendChild(row);
      });
      if (!items.length) legend.innerHTML = '<div class="muted">No payments recorded in this period.</div>';
    }
  }
  function markStatic(boxes, drawn) {
    ['line', 'donut', 'occ', 'pay', 'meth'].forEach(function (k) { if (boxes[k]) boxes[k].classList.toggle('static', !!drawn); });
  }
  function paintTop(d, boxes, animate) {
    var statusOpts = {
      aria: 'Reservation status doughnut chart',
      animate: animate,
      centerTarget: document.getElementById('donutTotal'),
      onPick: function (label) { statusDialog(d, label); }
    };
    if (window.Chart) {
      try {
        cjKillBoxes(boxes);
        if (boxes.line) cjLine(boxes.line, d.months, d.counts, hex('--an-line') || hex('--blue-soft'), { point: hex('--an-dot'), noFill: true });
        if (boxes.donut) cjDonut(boxes.donut, boxes.legend, d.status, statusOpts);
        return true;
      } catch (err) { if (window.console) console.warn('Chart.js failed, using built-in charts', err); cjKillBoxes(boxes); }
    }
    [boxes.line, boxes.donut].forEach(clearGraph);
    if (boxes.line) lineChart(boxes.line, d.months, d.counts, { color: '--an-line', point: css('--an-dot'), noFill: true, aria: 'Monthly reservations line graph' });
    if (boxes.donut) donut(boxes.donut, boxes.legend, d.status, statusOpts);
    return false;
  }
  function paintDetail(d, boxes) {
    if (window.Chart) {
      try {
        cjKillBoxes(boxes);
        if (boxes.occ && d.occupancy) cjLine(boxes.occ, d.months, d.occupancy, hex('--an-occ'), { suffix: '%' });
        if (boxes.pay && d.payments) cjBar(boxes.pay, d.months, d.payments, hex('--gold'), { money: true });
        if (boxes.meth && d.methods) cjDonut(boxes.meth, boxes.methLegend, d.methods, { money: true, center: 'collected', cutout: '76%' });
        return true;
      } catch (err) { if (window.console) console.warn('Chart.js failed, using built-in detail charts', err); cjKillBoxes(boxes); }
    }
    [boxes.occ, boxes.pay, boxes.meth].forEach(clearGraph);
    if (boxes.occ && d.occupancy) lineChart(boxes.occ, d.months, d.occupancy, { color: '--an-occ', aria: 'Monthly occupancy line graph' });
    if (boxes.pay && d.payments) lineChart(boxes.pay, d.months, d.payments, { money: true, color: '--gold', aria: 'Monthly verified collections line graph' });
    if (boxes.meth && d.methods) donut(boxes.meth, boxes.methLegend, d.methods, { money: true, center: 'collected', aria: 'Payment method doughnut chart' });
    return false;
  }

  /* ---------- progress bars + count-up numbers ---------- */
  function bars() {
    document.querySelectorAll('.perf-bar i[data-w]').forEach(function (b) {
      var w = parseFloat(b.getAttribute('data-w')) || 0;
      requestAnimationFrame(function () { requestAnimationFrame(function () { b.style.width = Math.max(w, w ? 2 : 0) + '%'; }); });
    });
  }
  function animatePerf() {
    document.querySelectorAll('.perf-bar i[data-w]').forEach(function (b) { b.style.width = '0%'; });
    bars(); counters();
  }
  function counters() {
    document.querySelectorAll('[data-count]').forEach(function (n) {
      var to = parseFloat(n.getAttribute('data-count')) || 0, dec = parseInt(n.getAttribute('data-dec') || '0', 10),
        pre = n.getAttribute('data-prefix') || '', suf = n.getAttribute('data-suffix') || '';
      count(n, to, 1000, function (v) { return pre + Number(v).toLocaleString('en-PH', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf; });
    });
  }

  function init() {
    var data = document.getElementById('chartData');
    if (!data) { drawMinis({}); counters(); return; }
    var d;
    try { d = JSON.parse(data.textContent); }
    catch (err) { if (window.console) console.error('Analytics chart data is invalid', err); return; }

    var lineBox = document.getElementById('lineChart'), donutBox = document.getElementById('donutChart'), legend = document.getElementById('donutLegend'),
      occBox = document.getElementById('occChart'), payBox = document.getElementById('payChart'),
      methBox = document.getElementById('methChart'), methLegend = document.getElementById('methLegend'),
      dialog = document.getElementById('analyticsDetailDialog');
    var topDrawn = false, detailDrawn = {}, activeView = null;
    var lastW = lineBox ? lineBox.clientWidth : 0;

    function topBoxes() { return { line: lineBox, donut: donutBox, legend: legend }; }
    function detailBoxes(view) {
      var b = {};
      if (view === 'occ') b.occ = occBox;
      if (view === 'pay') b.pay = payBox;
      if (view === 'meth') { b.meth = methBox; b.methLegend = methLegend; }
      return b;
    }
    function redrawTop() {
      var first = !topDrawn, boxes = topBoxes();
      markStatic(boxes, topDrawn); paintTop(d, boxes, first); topDrawn = true;
      lastW = lineBox ? lineBox.clientWidth : 0;
    }
    function redrawDetail() {
      if (!activeView) return;
      var boxes = detailBoxes(activeView); markStatic(boxes, detailDrawn[activeView]); paintDetail(d, boxes); detailDrawn[activeView] = true;
      if (activeView === 'perf') animatePerf();
    }
    function redrawAll() { redrawTop(); drawMinis(d); redrawDetail(); }

    redrawTop(); drawMinis(d); bars(); counters();

    var titles = { occ: 'Occupancy', pay: 'Revenue & Payment', meth: 'Payment Method', perf: 'Accommodation' };
    function closeDetail() {
      if (!dialog) return;
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
      activeView = null;
    }
    function openDetail(view) {
      if (!dialog) return;
      var panel = dialog.querySelector('[data-analytics-panel="' + view + '"]');
      if (!panel) return;
      activeView = view;
      dialog.querySelectorAll('[data-analytics-panel]').forEach(function (p) { p.hidden = p !== panel; });
      var title = document.getElementById('analyticsDetailTitle');
      if (title) title.textContent = titles[view] || 'Details';
      if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
      else dialog.setAttribute('open', '');
      redrawDetail();
    }
    document.querySelectorAll('[data-analytics-view]').forEach(function (tile) {
      tile.addEventListener('click', function () { openDetail(tile.getAttribute('data-analytics-view')); });
    });
    if (dialog) {
      var closeBtn = dialog.querySelector('[data-analytics-close]');
      if (closeBtn) closeBtn.addEventListener('click', closeDetail);
      dialog.addEventListener('close', function () { activeView = null; cjKillBoxes({ occ: occBox, pay: payBox, meth: methBox }); });
    }
    var statusDlg = document.getElementById('statusDialog');
    if (statusDlg) {
      var statusClose = statusDlg.querySelector('[data-status-close]');
      if (statusClose) statusClose.addEventListener('click', function () {
        if (typeof statusDlg.close === 'function') statusDlg.close();
        else statusDlg.removeAttribute('open');
      });
    }

    var t;
    window.addEventListener('resize', function () {
      clearTimeout(t);
      t = setTimeout(function () { if (!lineBox || Math.abs(lineBox.clientWidth - lastW) > 8) redrawAll(); }, 150);
    });
    document.addEventListener('lazaro:theme', redrawAll);

    /* dynamic date filter: presets reload immediately; custom reveals the date pickers */
    var form = document.getElementById('rangeForm'), preset = document.getElementById('rangeSelect'), custom = document.getElementById('customDates');
    if (preset && custom) {
      var sync = function () { custom.classList.toggle('hidden', preset.value !== 'custom'); };
      preset.addEventListener('change', function () { sync(); if (preset.value !== 'custom' && form) form.submit(); }); sync();
      ['from', 'to'].forEach(function (id) {
        var i = document.getElementById(id);
        if (i) i.addEventListener('change', function () {
          if (preset.value === 'custom' && form && document.getElementById('from').value && document.getElementById('to').value) form.submit();
        });
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
