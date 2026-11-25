/* Room detail: simple left/right photo slider + live booking table. */
(function () {
  'use strict';
  var root = document.getElementById('room'); if (!root) return;
  var $ = function (s, c) { return (c || document).querySelector(s); },
      $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };

  /* ---- gallery: the only controls are the left and right arrows ---- */
  var g = $('[data-gallery]'), imgs = $$('.rd-img', g), cur = 0;
  function show(i) {
    if (!imgs.length) return;
    cur = (i + imgs.length) % imgs.length;
    imgs.forEach(function (im, k) { im.classList.toggle('on', k === cur); });
  }
  $$('.rd-nav[data-dir]', g).forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopPropagation(); show(cur + parseInt(b.getAttribute('data-dir'), 10)); });
  });

  /* ---- booking table ---- */
  var form = $('#rdForm'), ci = $('#rdIn'), co = $('#rdOut'), gu = $('#rdGuests'), type = $('#rdType'),
      wrap = $('#rdOutWrap'), msg = $('#rdMsg'), total = $('#rdTotal'), brk = $('#rdBreak'), btn = $('#rdBook'), ctl, tm;
  var cellType = $('[data-book-type]'), cellIn = $('[data-book-in]'), cellOut = $('[data-book-out]'), cellGuests = $('[data-book-guests]');

  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function setMsg(cls, t) { msg.className = 'avail-msg ' + cls; msg.textContent = t || ''; msg.classList.toggle('hidden', !t); }
  function isDay() { return type && type.value === 'Day-use'; }
  function paintTable() {
    if (cellType) cellType.textContent = isDay() ? 'Day-use' : 'Overnight';
    if (cellIn) cellIn.textContent = ci.value || '\u2014';
    if (cellOut) cellOut.textContent = (isDay() || !co.value) ? '\u2014' : co.value;
    if (cellGuests) cellGuests.textContent = gu.value || '1';
  }
  function syncType() {
    wrap.classList.toggle('hidden', isDay());
    if (isDay()) co.value = '';
    paintTable(); check();
  }
  function check() {
    clearTimeout(tm); paintTable();
    if (!ci.value || (!isDay() && !co.value)) {
      total.textContent = '\u2014'; brk.textContent = 'Choose your dates to see the estimate.'; setMsg('', ''); return;
    }
    tm = setTimeout(function () {
      if (ctl) ctl.abort(); ctl = window.AbortController ? new AbortController() : null;
      var q = 'accommodation_id=' + root.getAttribute('data-acc') + '&booking_type=' + type.value +
              '&checkin=' + ci.value + '&checkout=' + (isDay() ? '' : co.value) + '&guests=' + (gu.value || 1);
      fetch(root.getAttribute('data-api') + '?' + q, { signal: ctl ? ctl.signal : undefined })
        .then(function (r) { return r.json(); }).then(function (r) {
          total.textContent = r.total || '\u2014';
          brk.textContent = r.breakdown || 'Estimated total. Final amount is confirmed by the resort.';
          setMsg(r.state === 'open' ? 'ok' : r.state === 'pending' ? 'warn' : (r.available === false ? 'bad' : ''), r.message);
          if (btn) btn.disabled = (r.available === false);
        }).catch(function () { });
    }, 220);
  }
  if (form) {
    ci.addEventListener('change', function () {
      if (ci.value) {
        var d = new Date(ci.value + 'T00:00:00'); d.setDate(d.getDate() + 1);
        co.min = iso(d); if (co.value && co.value <= ci.value) co.value = '';
      }
      check();
    });
    [co, gu].forEach(function (el) { el.addEventListener('change', check); el.addEventListener('input', check); });
    type.addEventListener('change', syncType);
    form.addEventListener('submit', function (e) {
      if (!ci.value) { e.preventDefault(); setMsg('bad', 'Please choose your check-in date.'); ci.focus(); return; }
      if (!isDay() && !co.value) { e.preventDefault(); setMsg('bad', 'Please choose your check-out date.'); co.focus(); }
    });
    if (isDay()) wrap.classList.add('hidden');
    if (ci.value) ci.dispatchEvent(new Event('change')); else paintTable();
  }
})();
