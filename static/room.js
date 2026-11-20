/* Room detail: photo gallery + lightbox, calendar date picking, live price/availability */
(function () {
  'use strict';
  var root = document.getElementById('room'); if (!root) return;
  var $ = function (s, c) { return (c || document).querySelector(s); }, $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };

  /* ---- gallery ---- */
  var g = $('[data-gallery]'), imgs = $$('.rd-img', g), thumbs = $$('.rd-thumb', g), cur = 0, cnt = $('[data-cur]', g);
  function show(i) {
    if (!imgs.length) return; cur = (i + imgs.length) % imgs.length;
    imgs.forEach(function (im, k) { im.classList.toggle('on', k === cur); });
    thumbs.forEach(function (t, k) { t.classList.toggle('on', k === cur); });
    if (cnt) cnt.textContent = cur + 1;
    var lb = $('#lightbox'); if (lb && lb.open) $('img', lb).src = imgs[cur].src;
  }
  $$('.rd-nav[data-dir]', g).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); show(cur + parseInt(b.getAttribute('data-dir'), 10)); }); });
  thumbs.forEach(function (t) { t.addEventListener('click', function () { show(parseInt(t.getAttribute('data-i'), 10)); }); });
  var timer; function auto() { clearInterval(timer); if (imgs.length > 1) timer = setInterval(function () { if (!document.hidden && !(g.matches(':hover'))) show(cur + 1); }, 5200); } auto();

  var lb = $('#lightbox');
  function openLb() { if (!lb || !imgs.length) return; $('img', lb).src = imgs[cur].src; if (lb.showModal) lb.showModal(); else lb.setAttribute('open', ''); }
  $$('[data-zoom]').forEach(function (b) { b.addEventListener('click', openLb); });
  var stage = $('.rd-stage', g); if (stage && imgs.length) stage.addEventListener('click', function (e) { if (!e.target.closest('button')) openLb(); });
  if (lb) {
    $$('[data-lb]', lb).forEach(function (b) { b.addEventListener('click', function () { show(cur + parseInt(b.getAttribute('data-lb'), 10)); }); });
    $('[data-lb-close]', lb).addEventListener('click', function () { lb.close ? lb.close() : lb.removeAttribute('open'); });
    lb.addEventListener('click', function (e) { if (e.target === lb) lb.close(); });
    document.addEventListener('keydown', function (e) { if (!lb.open) return; if (e.key === 'ArrowLeft') show(cur - 1); if (e.key === 'ArrowRight') show(cur + 1); });
  }

  /* ---- booking card ---- */
  var form = $('#rdForm'), ci = $('#rdIn'), co = $('#rdOut'), gu = $('#rdGuests'), day = $('#rdDay'), type = $('#rdType'), wrap = $('#rdOutWrap'),
      msg = $('#rdMsg'), total = $('#rdTotal'), brk = $('#rdBreak'), btn = $('#rdBook'), ctl, tm;
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function setMsg(cls, t) { msg.className = 'avail-msg ' + cls; msg.textContent = t || ''; msg.classList.toggle('hidden', !t); }
  function syncType() { var d = day.checked; type.value = d ? 'Day-use' : 'Overnight'; wrap.classList.toggle('hidden', d); if (d) co.value = ''; paint(); }
  function paint() {
    var cells = $$('button.cal-day[data-date]');
    cells.forEach(function (c) {
      var v = c.getAttribute('data-date'), a = ci.value, b = co.value;
      c.classList.toggle('selected', v === a || (!!b && v === b));
      c.classList.toggle('inrange', !!(a && b && v > a && v < b));
    });
  }
  function check() {
    clearTimeout(tm); paint();
    if (!ci.value || (!day.checked && !co.value)) { total.textContent = '\u2014'; brk.textContent = 'Choose your dates to see the estimate.'; setMsg('', ''); return; }
    tm = setTimeout(function () {
      if (ctl) ctl.abort(); ctl = window.AbortController ? new AbortController() : null;
      var q = 'accommodation_id=' + root.getAttribute('data-acc') + '&booking_type=' + type.value + '&checkin=' + ci.value + '&checkout=' + (day.checked ? '' : co.value) + '&guests=' + (gu.value || 1);
      fetch(root.getAttribute('data-api') + '?' + q, { signal: ctl ? ctl.signal : undefined }).then(function (r) { return r.json(); }).then(function (r) {
        total.textContent = r.total || '\u2014'; brk.textContent = r.breakdown || 'Estimated total. Final amount is confirmed by the resort.';
        setMsg(r.state === 'open' ? 'ok' : r.state === 'pending' ? 'warn' : (r.available === false ? 'bad' : ''), r.message);
        if (btn) btn.disabled = (r.available === false);
      }).catch(function () { });
    }, 220);
  }
  if (form) {
    ci.addEventListener('change', function () { if (ci.value) { var d = new Date(ci.value + 'T00:00:00'); d.setDate(d.getDate() + 1); co.min = iso(d); if (co.value && co.value <= ci.value) co.value = ''; } check(); });
    [co, gu].forEach(function (el) { el.addEventListener('change', check); el.addEventListener('input', check); });
    day.addEventListener('change', syncType);
    form.addEventListener('submit', function (e) {
      if (!ci.value) { e.preventDefault(); setMsg('bad', 'Please choose your check-in date.'); ci.focus(); return; }
      if (!day.checked && !co.value) { e.preventDefault(); setMsg('bad', 'Please choose your check-out date.'); co.focus(); }
    });
    /* calendar: 1st click = check-in, 2nd later date = check-out */
    $$('button.cal-day[data-date]').forEach(function (c) {
      c.addEventListener('click', function () {
        var v = c.getAttribute('data-date');
        if (day.checked || !ci.value || (ci.value && co.value) || v <= ci.value) { ci.value = v; co.value = ''; if (!day.checked) { var d = new Date(v + 'T00:00:00'); d.setDate(d.getDate() + 1); co.min = iso(d); } }
        else { co.value = v; }
        check(); form.scrollIntoView && window.innerWidth < 1000 && form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    if (ci.value) ci.dispatchEvent(new Event('change')); else paint();
  }
})();
