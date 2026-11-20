/* Lazaro Analytics - dependency-free animated SVG charts (offline, follow the theme).
   Every figure comes from the JSON the server renders into #chartData (real database rows). */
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
      lab.textContent = o.money ? (v >= 1000 ? '₱' + Math.round(v / 1000) + 'k' : '₱' + Math.round(v)) : Math.round(v);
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
      el('path', { d: d + ' L' + pts[n - 1][0] + ',' + (m.t + ih) + ' L' + pts[0][0] + ',' + (m.t + ih) + ' Z', fill: 'url(#' + id + ')', 'class': 'ln-area' }, svg);
      el('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round', pathLength: 1, 'class': 'ln-line', style: 'filter:drop-shadow(0 0 6px ' + color + ')' }, svg);
    }
    var tip = tipFor(box), cross = el('line', { y1: m.t, y2: m.t + ih, stroke: color, 'stroke-opacity': 0, 'stroke-dasharray': '3 4' }, svg);
    pts.forEach(function (p, i) {
      var c = el('circle', { cx: p[0], cy: p[1], r: 4.5, fill: css('--glass-strong') || '#fff', stroke: color, 'stroke-width': 2.5, 'class': 'ln-dot', style: 'animation-delay:' + (0.5 + i * 0.045) + 's' }, svg);
      var hit = el('rect', { x: p[0] - Math.max(iw / (n * 2), 12), y: m.t, width: Math.max(iw / n, 24), height: ih, fill: 'transparent' }, svg);
      hit.addEventListener('mouseenter', function () {
        c.setAttribute('r', 7); cross.setAttribute('x1', p[0]); cross.setAttribute('x2', p[0]); cross.setAttribute('stroke-opacity', .5);
        showTip(box, tip, '<b>' + labels[i] + '</b><br>' + (o.money ? peso(values[i]) : values[i] + ' reservation' + (values[i] === 1 ? '' : 's')), p[0], p[1]);
      });
      hit.addEventListener('mouseleave', function () { c.setAttribute('r', 4.5); cross.setAttribute('stroke-opacity', 0); tip.style.opacity = 0; });
    });
  }

  /* ---------- animated doughnut with the total in the centre ---------- */
  var STATUS_COLOR = { 'Pending': '--c-pending', 'Confirmed': '--c-confirmed', 'Declined': '--c-declined', 'Cancelled': '--c-cancelled', 'Checked-in': '--c-checked-in', 'Checked-out': '--c-checked-out' };
  var PALETTE = ['--gold', '--primary', '--c-pending', '--c-checked-out', '--c-declined', '--c-cancelled'];
  function donut(box, legend, items, o) {
    o = o || {};
    box.querySelectorAll('svg').forEach(function (s) { s.remove(); });
    var total = items.reduce(function (a, b) { return a + b.value; }, 0), R = 70, C = 2 * Math.PI * R;
    var colorOf = function (it, i) { return css(STATUS_COLOR[it.label] || PALETTE[i % PALETTE.length]); };
    var svg = el('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': o.aria || 'Doughnut chart', style: 'max-width:220px;margin:auto' }, box);
    el('circle', { cx: 100, cy: 100, r: R, fill: 'none', stroke: css('--line'), 'stroke-width': 26 }, svg);
    var gr = el('g', { transform: 'rotate(-90 100 100)' }, svg), tip = tipFor(box), off = 0, segs = [], live = items.filter(function (a) { return a.value; }).length;
    items.forEach(function (it, i) {
      if (!it.value) return;
      var len = it.value / total * C, gap = live > 1 ? 2.5 : 0, final = Math.max(len - gap, .5);
      var c = el('circle', { cx: 100, cy: 100, r: R, fill: 'none', stroke: colorOf(it, i), 'stroke-width': 26, 'stroke-linecap': 'butt',
        'stroke-dasharray': (reduce ? final : 0) + ' ' + C, 'stroke-dashoffset': -off, 'class': 'donut-seg' }, gr);
      if (!reduce) {
        var t0 = performance.now() + i * 110;
        (function grow(t) {
          var k = Math.min(Math.max((t - t0) / 800, 0), 1), e = 1 - Math.pow(1 - k, 3);
          c.setAttribute('stroke-dasharray', (final * e) + ' ' + C);
          if (k < 1) requestAnimationFrame(grow);
        })(performance.now());
      }
      segs[i] = c; off += len;
      c.addEventListener('mouseenter', function () { c.setAttribute('stroke-width', 31); showTip(box, tip, '<b>' + it.label + '</b><br>' + (o.money ? peso(it.value) : it.value) + ' (' + Math.round(it.value / total * 100) + '%)', box.clientWidth / 2, 70); hl(i, true); });
      c.addEventListener('mouseleave', function () { c.setAttribute('stroke-width', 26); tip.style.opacity = 0; hl(i, false); });
    });
    var big = el('text', { x: 100, y: o.money ? 100 : 102, 'text-anchor': 'middle', 'font-size': o.money ? 17 : 30, 'font-weight': 700, fill: css('--text') }, svg);
    count(big, total, 900, function (v) { return o.money ? peso(v).replace(/\.\d+$/, '') : Math.round(v); });
    var sm = el('text', { x: 100, y: o.money ? 120 : 122, 'text-anchor': 'middle', 'font-size': 11, fill: css('--muted') }, svg); sm.textContent = total ? (o.center || 'reservations') : 'No data yet';
    function hl(i, on) { var r = legend && legend.children[i]; if (r) r.classList.toggle('hl', on); }
    if (legend) {
      legend.innerHTML = '';
      items.forEach(function (it, i) {
        var row = document.createElement('div');
        row.style.animationDelay = (i * 60) + 'ms';
        row.innerHTML = '<span><i style="background:' + colorOf(it, i) + '"></i>' + it.label + '</span><b>' + (o.money ? peso(it.value) : it.value) + (total ? ' <span class="muted small">(' + Math.round(it.value / total * 100) + '%)</span>' : '') + '</b>';
        row.addEventListener('mouseenter', function () { if (segs[i]) segs[i].setAttribute('stroke-width', 31); });
        row.addEventListener('mouseleave', function () { if (segs[i]) segs[i].setAttribute('stroke-width', 26); });
        legend.appendChild(row);
      });
      if (!items.length) legend.innerHTML = '<div class="muted">No payments recorded in this period.</div>';
    }
  }


  /* ---------- Chart.js layer (animated + interactive). Falls back to the SVG charts above if Chart.js cannot load. ---------- */
  var cj = {};   /* live Chart.js instances, destroyed before every redraw */
  function cjKill() { for (var k in cj) { try { cj[k].destroy(); } catch (e) {} } cj = {}; }
  function cjCanvas(box) { box.innerHTML = ''; box.classList.add('cj-box'); var c = document.createElement('canvas'); box.appendChild(c); return c; }
  function grad(ctx, color, a) {
    var g = ctx.createLinearGradient(0, 0, 0, 300); g.addColorStop(0, color + a); g.addColorStop(1, color + '00'); return g;
  }
  function hex(v) { return css(v); }
  function cjBase(money, suffix) {
    var text = css('--muted'), grid = css('--line');
    return {
      responsive: true, maintainAspectRatio: false,
      animation: reduce ? false : { duration: 1400, easing: 'easeOutQuart' },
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
    cj[box.id] = new Chart(ctx, { type: 'line', data: { labels: labels, datasets: [{ data: values, borderColor: color, backgroundColor: grad(ctx, color, '66'), fill: true, tension: .42, borderWidth: 3,
      pointRadius: 4, pointHoverRadius: 8, pointBackgroundColor: css('--glass-strong') || '#0b1f14', pointBorderColor: color, pointBorderWidth: 2.5 }] }, options: opt });
  }
  function cjBar(box, labels, values, color, o) {
    o = o || {}; var cv = cjCanvas(box), ctx = cv.getContext('2d'), opt = cjBase(o.money);
    cj[box.id] = new Chart(ctx, { type: 'bar', data: { labels: labels, datasets: [{ data: values, backgroundColor: grad(ctx, color, 'ee'), borderColor: color, borderWidth: 1.5, borderRadius: 10, borderSkipped: false, maxBarThickness: 46 }] }, options: opt });
  }
  var cjCenter = { id: 'cjCenter', afterDraw: function (ch, a, o) {
    if (!o || o.text == null) return; var c = ch.ctx, ar = ch.chartArea, cx = (ar.left + ar.right) / 2, cy = (ar.top + ar.bottom) / 2;
    c.save(); c.textAlign = 'center'; c.fillStyle = css('--text'); c.font = '700 ' + (o.money ? 17 : 30) + 'px Montserrat, sans-serif'; c.fillText(o.text, cx, cy + (o.money ? 2 : 6));
    c.fillStyle = css('--muted'); c.font = '12px "DM Sans", sans-serif'; c.fillText(o.sub, cx, cy + 24); c.restore(); } };
  function cjDonut(box, legend, items, o) {
    o = o || {}; var total = items.reduce(function (a, b) { return a + b.value; }, 0), cv = cjCanvas(box);
    var colors = items.map(function (it, i) { return css(STATUS_COLOR[it.label] || PALETTE[i % PALETTE.length]); });
    cj[box.id] = new Chart(cv.getContext('2d'), { type: 'doughnut', plugins: [cjCenter],
      data: { labels: items.map(function (i) { return i.label; }), datasets: [{ data: items.map(function (i) { return i.value; }), backgroundColor: colors, borderColor: 'rgba(8,26,16,.9)', borderWidth: 3, hoverOffset: 12 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '68%', animation: reduce ? false : { animateRotate: true, animateScale: true, duration: 1400, easing: 'easeOutQuart' },
        plugins: { legend: { display: false }, cjCenter: { text: o.money ? peso(total).replace(/\.\d+$/, '') : String(total), sub: total ? (o.center || 'reservations') : 'No data yet', money: o.money },
          tooltip: { backgroundColor: 'rgba(8,26,16,.94)', borderColor: 'rgba(212,175,55,.55)', borderWidth: 1, titleColor: '#f3d98a', bodyColor: '#f4f7f1', padding: 12, cornerRadius: 12,
            callbacks: { label: function (c) { var v = c.parsed; return ' ' + (o.money ? peso(v) : v) + (total ? ' (' + Math.round(v / total * 100) + '%)' : ''); } } } } } });
    box.style.minHeight = '220px';
    if (legend) {
      legend.innerHTML = '';
      items.forEach(function (it, i) {
        var row = document.createElement('div'); row.style.animationDelay = (i * 60) + 'ms';
        row.innerHTML = '<span><i style="background:' + colors[i] + '"></i>' + it.label + '</span><b>' + (o.money ? peso(it.value) : it.value) + (total ? ' <span class="muted small">(' + Math.round(it.value / total * 100) + '%)</span>' : '') + '</b>';
        row.addEventListener('mouseenter', function () { var ch = cj[box.id]; if (ch) { ch.setActiveElements([{ datasetIndex: 0, index: i }]); ch.update(); } });
        row.addEventListener('mouseleave', function () { var ch = cj[box.id]; if (ch) { ch.setActiveElements([]); ch.update(); } });
        legend.appendChild(row);
      });
      if (!items.length) legend.innerHTML = '<div class="muted">No payments recorded in this period.</div>';
    }
  }
  function drawChartJs(d, b) {
    cjKill();
    if (b.line) cjLine(b.line, d.months, d.counts, hex('--blue-soft'));
    if (b.donut) cjDonut(b.donut, b.legend, d.status);
    if (b.occ && d.occupancy) cjLine(b.occ, d.months, d.occupancy, hex('--c-checked-in'), { suffix: '%' });
    if (b.pay && d.payments) cjBar(b.pay, d.months, d.payments, hex('--gold'), { money: true });
    if (b.meth && d.methods) cjDonut(b.meth, b.methLegend, d.methods, { money: true, center: 'collected' });
  }

  /* ---------- progress bars + count-up numbers ---------- */
  function bars() {
    document.querySelectorAll('.perf-bar i[data-w]').forEach(function (b) {
      var w = parseFloat(b.getAttribute('data-w')) || 0;
      requestAnimationFrame(function () { requestAnimationFrame(function () { b.style.width = Math.max(w, w ? 2 : 0) + '%'; }); });
    });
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
    if (!data) { counters(); return; }
    var d = JSON.parse(data.textContent);
    var lineBox = document.getElementById('lineChart'), donutBox = document.getElementById('donutChart'), legend = document.getElementById('donutLegend'),
      payBox = document.getElementById('payChart'), methBox = document.getElementById('methChart'), methLegend = document.getElementById('methLegend');
    var drawn = false, lastW = 0;
    function draw() {
      [lineBox, donutBox, payBox, methBox].forEach(function (b) { if (b) b.classList.toggle('static', drawn); });   /* animate on first paint / filter change only */
      if (window.Chart) {
        try { Chart.defaults.font.family = '"DM Sans", system-ui, sans-serif'; drawChartJs(d, { line: lineBox, donut: donutBox, legend: legend, occ: document.getElementById('occChart'), pay: payBox, meth: methBox, methLegend: methLegend }); drawn = true; lastW = lineBox ? lineBox.clientWidth : 0; return; }
        catch (err) { if (window.console) console.warn('Chart.js failed, using built-in charts', err); cjKill(); }
      }
      var occBox = document.getElementById('occChart'); if (occBox && d.occupancy) lineChart(occBox, d.months, d.occupancy, { color: '--c-checked-in', aria: 'Monthly occupancy line graph' });
      if (lineBox) lineChart(lineBox, d.months, d.counts, { color: '--blue-soft', aria: 'Monthly reservations line graph' });
      if (donutBox) donut(donutBox, legend, d.status, { aria: 'Reservation status doughnut chart' });
      if (payBox && d.payments) lineChart(payBox, d.months, d.payments, { money: true, color: '--gold', aria: 'Monthly verified collections line graph' });
      if (methBox && d.methods) donut(methBox, methLegend, d.methods, { money: true, center: 'collected', aria: 'Payment method doughnut chart' });
      drawn = true; lastW = lineBox ? lineBox.clientWidth : 0;
    }
    draw(); bars(); counters();
    var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(function () { if (!lineBox || Math.abs(lineBox.clientWidth - lastW) > 8) draw(); }, 150); });
    document.addEventListener('lazaro:theme', draw);

    /* period tabs for daily / weekly / monthly summaries */
    document.querySelectorAll('[data-period-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('[data-period-tab]').forEach(function (x) { x.classList.toggle('active', x === b); });
        document.querySelectorAll('[data-period-panel]').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-period-panel') !== b.getAttribute('data-period-tab')); });
      });
    });
    /* dynamic date filter: presets reload the charts immediately; custom shows the date pickers */
    var form = document.getElementById('rangeForm'), preset = document.getElementById('rangeSelect'), custom = document.getElementById('customDates');
    if (preset && custom) {
      var sync = function () { custom.classList.toggle('hidden', preset.value !== 'custom'); };
      preset.addEventListener('change', function () { sync(); if (preset.value !== 'custom' && form) form.submit(); }); sync();
      ['from', 'to'].forEach(function (id) { var i = document.getElementById(id); if (i) i.addEventListener('change', function () { if (preset.value === 'custom' && form && document.getElementById('from').value && document.getElementById('to').value) form.submit(); }); });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
