/* Guest home: a full-width resort hero.
   v21: Check Availability opens a clean calendar-only popup; clicking an
   available date opens a separate centered modal listing the view-only
   accommodations open on that date. */
(function () {
  'use strict';
  var section = document.getElementById('availability'),
      dialog = document.getElementById('availabilityDialog'),
      dayDialog = document.getElementById('dayDialog');
  if (!section) return;
  var dayBody = dayDialog ? dayDialog.querySelector('[data-day-body]') : null,
      dayTitle = dayDialog ? dayDialog.querySelector('[data-day-title]') : null;
  var api = section.getAttribute('data-api'), acc = section.getAttribute('data-acc'), seq = 0;
  var cells = Array.prototype.slice.call(section.querySelectorAll('button.cal-day[data-date]'));

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pretty(iso) { return new Date(iso + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
  function isOpen(i) { return i.state === 'open' || i.state === 'pending'; }

  function openDialog() {
    if (dialog && !dialog.open && dialog.showModal) dialog.showModal();
  }

  function openDayDialog() {
    if (dayDialog && !dayDialog.open && dayDialog.showModal) dayDialog.showModal();
  }

  function closeDayDialog() {
    if (dayDialog && dayDialog.open) dayDialog.close();
  }

  /* Month and accommodation changes reload the page; remember to reopen the
     compact calendar popup afterwards. */
  function rememberOpen() {
    try { sessionStorage.setItem('lz-availability-open', '1'); } catch (e) { /* storage disabled */ }
  }
  var accPick = document.getElementById('gacc');
  if (accPick && accPick.form) {
    accPick.addEventListener('change', function () { rememberOpen(); accPick.form.submit(); });
  }
  section.querySelectorAll('.cal-nav a').forEach(function (a) {
    a.addEventListener('click', rememberOpen);
  });

  /* One view-only luxury card per available accommodation. */
  function dayCard(i, k) {
    var meta = esc(i.kind) + ' · ' + esc(i.capacity_label || ('up to ' + i.capacity + ' guests'));
    return '<article class="day-card" style="--k:' + k + '">' +
      '<span class="day-card-thumb">' + (i.image ? '<img src="' + esc(i.image) + '" alt="" loading="lazy">' : '🏴') + '</span>' +
      '<span class="day-card-info"><b class="day-card-title">' + esc(i.name) + '</b><small class="day-card-meta">' + meta + '</small></span>' +
      '<a class="day-card-action" href="' + esc(i.detail_url) + '"><span class="day-card-action-label">View Accommodation</span><span class="day-card-action-arrow" aria-hidden="true">&rarr;</span></a>' +
      '</article>';
  }

  function render(d, r) {
    openDayDialog();
    if (dayTitle) dayTitle.innerHTML = 'Available Accommodations <span class="day-paren">(</span>' + esc(pretty(d)) + '<span class="day-paren">)</span>';
    if (!dayBody) return;
    if (!r.ok) { dayBody.innerHTML = '<p class="day-empty muted small">' + esc(r.message || 'Could not check availability right now. Please try again.') + '</p>'; return; }
    var open = (r.items || []).filter(isOpen).filter(function (i) { return i.name !== 'Whole Resort'; });
    dayBody.innerHTML = open.length
      ? '<div class="day-cards day-list available-only">' + open.map(function (i, k) { return dayCard(i, k); }).join('') + '</div>'
      : '<p class="day-empty">Nothing is open on this date. Try another day.</p>';
  }

  function pick(cell) {
    cells.forEach(function (c) { c.classList.remove('selected'); c.setAttribute('aria-pressed', 'false'); });
    cell.classList.add('selected'); cell.setAttribute('aria-pressed', 'true');
    var d = cell.getAttribute('data-date'), me = ++seq;
    openDayDialog();
    if (dayTitle) dayTitle.innerHTML = 'Available Accommodations <span class="day-paren">(</span>' + esc(pretty(d)) + '<span class="day-paren">)</span>';
    if (dayBody) dayBody.innerHTML = '<span class="day-loading"><i></i><i></i><i></i> Checking availability…</span>';
    fetch(api + '?date=' + encodeURIComponent(d) + (acc ? '&acc=' + encodeURIComponent(acc) : ''), { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (r) { if (me === seq) render(d, r); })
      .catch(function () { if (me === seq) { openDayDialog(); if (dayBody) dayBody.innerHTML = '<p class="day-empty muted small">Could not check availability right now. Please try again.</p>'; } });
  }

  cells.forEach(function (c) {
    c.addEventListener('click', function (e) {
      if (e && e.cancelable) e.preventDefault();
      pick(c);
    });
  });

  function startCheck() {
    openDialog();
    closeDayDialog(); /* calendar only; results open in their own popup */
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
  try {
    if (sessionStorage.getItem('lz-availability-open') === '1') {
      sessionStorage.removeItem('lz-availability-open');
      openDialog();
    }
  } catch (e) { /* storage disabled */ }
})();

/* hero picture slideshow (pictures are managed by the Owner) */
(function () {
  'use strict';
  var hero = document.getElementById('hero'); if (!hero) return;
  var slides = Array.prototype.slice.call(hero.querySelectorAll('.hero-slide')), dots = Array.prototype.slice.call(hero.querySelectorAll('.hero-dot')), i = 0, t;
  if (slides.length < 2) return;
  function go(n) { i = (n + slides.length) % slides.length; slides.forEach(function (s, k) { s.classList.toggle('on', k === i); }); dots.forEach(function (d, k) { d.classList.toggle('on', k === i); }); }
  function run() { clearInterval(t); t = setInterval(function () { if (!document.hidden) go(i + 1); }, 6000); }
  dots.forEach(function (d) { d.addEventListener('click', function () { go(parseInt(d.getAttribute('data-slide'), 10)); run(); }); });
  run();
})();

/* Guest home quick plan: typed dates, stay-type filter and a guest stepper.
   The stepper stops at 100; typing above 100 suggests the whole resort but
   never blocks the search. */
(function () {
  'use strict';
  var form = document.getElementById('quickPlan');
  if (!form) return;
  var checkin = document.getElementById('qpIn'),
      checkout = document.getElementById('qpOut'),
      guests = document.getElementById('qpGuests'),
      suggest = document.getElementById('wholeSuggest'),
      wholeLink = document.getElementById('wholeLink'),
      steppers = Array.prototype.slice.call(form.querySelectorAll('[data-guest-stepper]')),
      max = 100;

  function num(value, fallback) {
    var n = parseInt(value, 10);
    return isFinite(n) ? n : fallback;
  }
  function clamp(n) { return Math.min(max, Math.max(1, n)); }
  function nextDay(iso) {
    var d = new Date(iso + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    d.setDate(d.getDate() + 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function link() {
    var base = wholeLink.getAttribute('data-base'), parts = [];
    if (checkin.value) parts.push('checkin=' + encodeURIComponent(checkin.value));
    if (checkout.value) parts.push('checkout=' + encodeURIComponent(checkout.value));
    parts.push('guests=' + encodeURIComponent(num(guests.value, 1)));
    return base + (base.indexOf('?') < 0 ? '?' : '&') + parts.join('&');
  }
  function sync() {
    var n = num(guests.value, 1);
    if (suggest) suggest.hidden = n <= max;
    if (wholeLink) wholeLink.href = link();
    steppers.forEach(function (s) {
      s.querySelectorAll('[data-guest-step]').forEach(function (b) {
        var step = num(b.getAttribute('data-guest-step'), 0);
        b.disabled = step < 0 ? n <= 1 : n >= max;
      });
    });
  }

  steppers.forEach(function (s) {
    var limit = num(s.getAttribute('data-max'), max);
    if (limit > 0) max = limit;
    s.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-guest-step]') : null;
      if (!b || b.disabled) return;
      e.preventDefault();
      guests.value = clamp(num(guests.value, 1) + num(b.getAttribute('data-guest-step'), 0));
      sync();
    });
  });
  guests.addEventListener('input', sync);
  guests.addEventListener('change', sync);
  checkin.addEventListener('input', function () {
    if (checkin.value) {
      checkout.min = checkin.value;
      if (checkout.value && checkout.value <= checkin.value) checkout.value = nextDay(checkin.value);
    }
    sync();
  });
  checkin.addEventListener('change', function () {
    if (checkin.value) {
      checkout.min = checkin.value;
      if (checkout.value && checkout.value <= checkin.value) checkout.value = nextDay(checkin.value);
    }
    sync();
  });
  checkout.addEventListener('input', sync);
  checkout.addEventListener('change', sync);
  sync();
})();
