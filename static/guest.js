/* Guest home: half-and-half hero + calendar on one screen.
   v20: Check Availability and calendar days open a popup with the rooms that
   can be requested on that date; the page itself never moves. */
(function () {
  'use strict';
  var box = document.getElementById('dayResults'),
      section = document.getElementById('availability'),
      dialog = document.getElementById('availabilityDialog');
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
  function isOpen(i) { return i.state === 'open' || i.state === 'pending'; }

  function openDialog() {
    if (dialog && !dialog.open && dialog.showModal) dialog.showModal();
  }

  function render(d, r, showAll) {
    openDialog();
    if (!r.ok) { box.innerHTML = '<p class="muted small">' + esc(r.message) + '</p>'; return; }
    var all = r.items || [], open = all.filter(isOpen), list = showAll ? all : open;
    var html = '<div class="day-head"><h4>' + esc(pretty(d)) + '</h4><p class="muted small">' +
      (open.length ? open.length + ' available to request on this date.' : 'Nothing is open on this date. Try another day.') + '</p></div>';
    if (list.length) {
      html += '<div class="day-list' + (showAll ? ' show-all' : ' available-only') + '">';
      list.forEach(function (i, k) {
        var ok = isOpen(i);
        html += '<div class="day-opt' + (ok ? '' : ' off') + '" style="--k:' + k + '"><span class="thumb">' + (i.image ? '<img src="' + esc(i.image) + '" alt="">' : '🏴') + '</span>' +
          '<span class="info"><b>' + esc(i.name) + '</b><small>' + esc(i.kind) + ' · ' + esc(i.rate) + ' ' + esc(i.unit) + ' · ' + esc(i.capacity_label || ('up to ' + i.capacity + ' guests')) + (i.state === 'pending' ? ' · pending request' : '') + (!ok && i.note ? ' · ' + esc(i.note) : '') + '</small></span>' +
          '<a class="btn ' + (ok ? 'btn-primary ' : '') + 'btn-sm" href="' + esc(i.detail_url) + '?checkin=' + encodeURIComponent(d) + '">' + (ok ? 'Book this room' : 'View details') + '</a></div>';
      });
      html += '</div>';
    }
    if (all.length > open.length) {
      html += '<button type="button" class="btn btn-sm btn-ghost day-toggle" data-day-toggle="' + (showAll ? 'less' : 'all') + '">' +
        (showAll ? 'Show available only' : 'Show all ' + all.length + ' accommodations') + '</button>';
    }
    box.dataset.date = d;
    box.dataset.all = JSON.stringify(all);
    box.innerHTML = html;
  }

  box.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-day-toggle]') : null;
    if (!b) return;
    var items = [];
    try { items = JSON.parse(box.dataset.all || '[]'); } catch (err) { items = []; }
    render(box.dataset.date, { ok: true, items: items }, b.getAttribute('data-day-toggle') === 'all');
  });

  function pick(cell) {
    cells.forEach(function (c) { c.classList.remove('selected'); c.setAttribute('aria-pressed', 'false'); });
    cell.classList.add('selected'); cell.setAttribute('aria-pressed', 'true');
    var d = cell.getAttribute('data-date'), me = ++seq;
    openDialog();
    box.innerHTML = '<span class="day-loading"><i></i><i></i><i></i> Checking availability…</span>';
    fetch(api + '?date=' + encodeURIComponent(d) + (acc ? '&acc=' + encodeURIComponent(acc) : ''), { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (r) { if (me === seq) render(d, r, false); })
      .catch(function () { if (me === seq) { openDialog(); box.innerHTML = '<p class="muted small">Could not check availability right now. Please try again.</p>'; } });
  }

  cells.forEach(function (c) {
    c.addEventListener('click', function (e) {
      if (e && e.cancelable) e.preventDefault();
      pick(c);
    });
  });

  function startCheck() {
    var first = section.querySelector('button.cal-day.today') || cells[0];
    openDialog();
    if (first) pick(first);
    else box.innerHTML = '<p class="muted small">No open dates this month. Use the arrows to check another month.</p>';
  }

  document.querySelectorAll('[data-check-availability], .g-links a[href$="#availability"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      if (a.pathname === location.pathname || a.hasAttribute('data-check-availability')) {
        e.preventDefault();
        if (window.history && window.history.replaceState) window.history.replaceState(null, '', location.pathname + location.search);
        startCheck();
      }
    });
  });
  if (location.hash === '#availability') {
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', location.pathname + location.search);
    }
    setTimeout(startCheck, 250);
  }
})();
