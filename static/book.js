/* Guest booking form: live availability, price summary, group-size chips */
(function () {
  'use strict';
  var form = document.getElementById('bookingForm');
  if (!form) return;
  var f = form.elements, acc = f.accommodation_id, ci = f.checkin, co = f.checkout, type = f.booking_type, guests = f.guests, msg = f.message;
  var coWrap = document.getElementById('checkoutWrap'), box = document.getElementById('availMsg');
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
        }).catch(function () {});
    }, 220);
  }
  ['change', 'input'].forEach(function (ev) {
    [acc, ci, co, type, guests].forEach(function (el) { el.addEventListener(ev, function () { if (el === type) syncType(); if (el === ci) syncMin(); check(); }); });
  });
  document.querySelectorAll('[data-size]').forEach(function (b) { b.addEventListener('click', function () { guests.value = b.getAttribute('data-size'); check(); }); });
  var cc = document.getElementById('charCount');
  if (msg && cc) { var upd = function () { cc.textContent = msg.value.length; }; msg.addEventListener('input', upd); upd(); }
  syncType(); syncMin(); check();
})();
