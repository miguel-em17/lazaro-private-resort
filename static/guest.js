/* Guest home: pick a date on the calendar -> list of available rooms; "Check Availability" opens it directly */
(function () {
  'use strict';
  var box = document.getElementById('dayResults'), section = document.getElementById('availability');
  if (!box || !section) return;
  var api = box.getAttribute('data-api'), acc = box.getAttribute('data-acc'), seq = 0;
  var cells = Array.prototype.slice.call(section.querySelectorAll('button.cal-day[data-date]'));
  /* hero picture slideshow (pictures are managed by the Owner) */
  (function () {
    var hero = document.getElementById('hero'); if (!hero) return;
    var slides = Array.prototype.slice.call(hero.querySelectorAll('.hero-slide')), dots = Array.prototype.slice.call(hero.querySelectorAll('.hero-dot')), i = 0, t;
    if (slides.length < 2) return;
    function go(n) { i = (n + slides.length) % slides.length; slides.forEach(function (s, k) { s.classList.toggle('on', k === i); }); dots.forEach(function (d, k) { d.classList.toggle('on', k === i); }); }
    function run() { clearInterval(t); t = setInterval(function () { if (!document.hidden) go(i + 1); }, 6000); }
    dots.forEach(function (d) { d.addEventListener('click', function () { go(parseInt(d.getAttribute('data-slide'), 10)); run(); }); });
    run();
  })();
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pretty(iso) { return new Date(iso + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
  function render(d, r) {
    if (!r.ok) { box.innerHTML = '<p class="muted small">' + esc(r.message) + '</p>'; return; }
    var html = '<h4>' + esc(pretty(d)) + '</h4>';
    var open = r.items.filter(function (i) { return i.state === 'open' || i.state === 'pending'; });
    html += '<p class="muted small" style="margin:-4px 0 10px">' + (open.length ? open.length + ' available to request on this date.' : 'Nothing is open on this date. Try another day.') + '</p><div class="day-list">';
    r.items.forEach(function (i, k) {
      var ok = i.state === 'open' || i.state === 'pending';
      html += '<div class="day-opt' + (ok ? '' : ' off') + '" style="--k:' + k + '"><span class="thumb">' + (i.image ? '<img src="' + esc(i.image) + '" alt="">' : '\uD83C\uDF34') + '</span>' +
        '<span class="info"><b>' + esc(i.name) + '</b><small>' + esc(i.kind) + ' \u00b7 ' + esc(i.rate) + ' ' + esc(i.unit) + ' \u00b7 up to ' + esc(i.capacity) + ' guests' + (i.state === 'pending' ? ' \u00b7 pending request' : '') + (!ok && i.note ? ' \u00b7 ' + esc(i.note) : '') + '</small></span>' +
        '<a class="btn ' + (ok ? 'btn-primary ' : '') + 'btn-sm" href="' + esc(i.detail_url) + '?checkin=' + encodeURIComponent(d) + '">View Room</a>' + '</div>';
    });
    box.innerHTML = html + '</div>';
  }
  function pick(cell, scroll) {
    cells.forEach(function (c) { c.classList.remove('selected'); c.setAttribute('aria-pressed', 'false'); });
    cell.classList.add('selected'); cell.setAttribute('aria-pressed', 'true');
    var d = cell.getAttribute('data-date'), me = ++seq;
    box.innerHTML = '<span class="day-loading"><i></i><i></i><i></i> Checking availability\u2026</span>';
    fetch(api + '?date=' + encodeURIComponent(d) + (acc ? '&acc=' + encodeURIComponent(acc) : ''), { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (r) { if (me === seq) render(d, r); })
      .catch(function () { if (me === seq) box.innerHTML = '<p class="muted small">Could not check availability right now. Please try again.</p>'; });
    if (scroll) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  cells.forEach(function (c) { c.addEventListener('click', function () { pick(c, true); }); });
  function startCheck() {
    var first = section.querySelector('button.cal-day.today') || cells[0];
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    section.classList.remove('flash'); void section.offsetWidth; section.classList.add('flash');
    if (first) pick(first, false); else box.innerHTML = '<p class="muted small">No open dates this month. Use the arrows to check another month.</p>';
  }
  document.querySelectorAll('[data-check-availability], .g-links a[href$="#availability"]').forEach(function (a) {
    a.addEventListener('click', function (e) { if (a.pathname === location.pathname || a.hasAttribute('data-check-availability')) { e.preventDefault(); history.replaceState(null, '', '#availability'); startCheck(); } });
  });
  if (location.hash === '#availability') setTimeout(startCheck, 250);
})();
