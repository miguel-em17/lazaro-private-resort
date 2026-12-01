/* Guest booking form: live availability, price summary, group-size chips */
(function () {
  'use strict';
  var form = document.getElementById('bookingForm');
  if (!form) return;
  var f = form.elements, acc = f.accommodation_id, ci = f.checkin, co = f.checkout, type = f.booking_type, guests = f.guests, msg = f.message;
  var coWrap = document.getElementById('checkoutWrap'), box = document.getElementById('availMsg');
  var hint = document.getElementById('guestLimitHint');
  var hardMax = parseInt(guests.getAttribute('max'), 10) || 500;
  var chips = Array.prototype.slice.call(document.querySelectorAll('[data-size]'));
  var q = { space: document.getElementById('qSpace'), dates: document.getElementById('qDates'), rate: document.getElementById('qRate'), guests: document.getElementById('qGuests'), total: document.getElementById('qTotal'), note: document.getElementById('qNote') };
  var timer, ctl;
  function pretty(iso) { if (!iso) return ''; var d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }); }
  function setMsg(cls, text) { box.className = 'avail-msg ' + cls; box.textContent = text; box.classList.toggle('hidden', !text); }
  function syncType() {
    var day = type.value === 'Day-use';
    coWrap.classList.toggle('hidden', day); co.required = !day; if (day) co.value = '';
  }
  function syncMin() {
    if (ci.value) { var d = new Date(ci.value + 'T00:00:00'); d.setDate(d.getDate() + 1); co.min = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  }
  function roomCap() {
    var opt = acc.selectedOptions && acc.selectedOptions[0];
    var cap = opt ? parseInt(opt.getAttribute('data-capacity'), 10) : 0;
    return cap > 0 ? cap : null;
  }
  function limit() {
    var cap = roomCap();
    return cap && cap < hardMax ? cap : hardMax;
  }
  function syncGuestsLimit(quiet) {
    var cap = roomCap(), lim = limit(), n = parseInt(guests.value, 10);
    guests.max = String(lim);
    guests.setAttribute('aria-describedby', 'guestLimitHint');
    if (hint) hint.textContent = cap
      ? 'This accommodation allows up to ' + cap + ' guests.'
      : 'Maximum ' + hardMax + ' guests per request. Contact the resort for larger groups.';
    chips.forEach(function (b) {
      var tooBig = parseInt(b.getAttribute('data-size'), 10) > lim;
      b.disabled = tooBig;
      b.setAttribute('aria-disabled', tooBig ? 'true' : 'false');
      b.classList.toggle('on', !tooBig && parseInt(guests.value, 10) === parseInt(b.getAttribute('data-size'), 10));
    });
    if (isFinite(n) && n > lim) {
      n = lim;
      guests.value = String(lim);
      if (!quiet) setMsg('warn', cap ? ((acc.selectedOptions[0] && acc.selectedOptions[0].dataset.name || 'This room') + ' fits up to ' + cap + ' guests.') : ('Please enter ' + hardMax + ' guests or fewer.'));
    }
    q.guests.textContent = isFinite(n) && n >= 1 ? String(n) : '\u2014';
    return n;
  }
  function summarize(r) {
    var opt = acc.selectedOptions[0], has = !!acc.value;
    q.space.textContent = has ? opt.dataset.name : 'Select an accommodation';
    var day = type.value === 'Day-use';
    q.dates.textContent = ci.value ? (day ? pretty(ci.value) + ' (day-use)' : pretty(ci.value) + (co.value ? ' \u2192 ' + pretty(co.value) : ' \u2192 choose check-out')) : 'Choose your dates';
    q.rate.textContent = has ? (r && r.rate ? r.rate : '') + ' ' + (opt.dataset.unit || '') : '\u2014';
    q.guests.textContent = guests.value || '\u2014';
    q.total.textContent = r && r.total ? r.total : '\u2014';
    q.note.textContent = r && r.breakdown && r.total ? r.breakdown : 'Estimated total. Final amount is confirmed by the resort.';
  }
  function check() {
    clearTimeout(timer); summarize(null);
    if (!acc.value) { setMsg('', ''); return; }
    timer = setTimeout(function () {
      if (ctl) ctl.abort();
      ctl = window.AbortController ? new AbortController() : null;
      var qs = new URLSearchParams({ accommodation_id: acc.value, checkin: ci.value, checkout: co.value, booking_type: type.value, guests: guests.value || 1 });
      fetch('/api/availability?' + qs, { signal: ctl ? ctl.signal : undefined, headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (r) {
          summarize(r);
          if (!r.ok) return setMsg('', '');
          var cls = r.state === 'open' ? 'ok' : r.state === 'pending' ? 'warn' : r.state === 'nodate' ? '' : 'bad';
          setMsg(cls, r.message);
        }).catch(function (err) {
          if (err && err.name === 'AbortError') return;
          setMsg('bad', 'Could not check availability right now. Please try again.');
        });
    }, 220);
  }
  ['change', 'input'].forEach(function (ev) {
    [acc, ci, co, type, guests].forEach(function (el) {
      el.addEventListener(ev, function () {
        if (el === type) syncType();
        if (el === ci) syncMin();
        if (el === acc || el === guests) syncGuestsLimit(el === acc);
        check();
      });
    });
  });
  chips.forEach(function (b) { b.addEventListener('click', function () { if (b.disabled) return; guests.value = b.getAttribute('data-size'); syncGuestsLimit(true); check(); }); });
  form.addEventListener('submit', function (e) {
    var n = syncGuestsLimit(false);
    if (!acc.value) return;  // server shows the "select an accommodation" error
    if (!isFinite(n) || n < 1 || n > limit()) {
      e.preventDefault();
      setMsg('bad', 'Please enter a valid number of guests (1 to ' + limit() + ').');
      guests.focus();
    }
  });
  var cc = document.getElementById('charCount');
  if (msg && cc) { var upd = function () { cc.textContent = msg.value.length; }; msg.addEventListener('input', upd); upd(); }
  syncType(); syncMin(); syncGuestsLimit(true); check();
})();
