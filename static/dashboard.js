/* Calendar & Bookings: selecting a date opens a compact centred details modal.
   Also works with the previous inline #dayPanel markup, so a stale cached
   template can never leave date clicks doing nothing. */
(function () {
  'use strict';
  var dataEl = document.getElementById('calData');
  if (!dataEl) return;

  var modal = document.getElementById('dayModal'),
      body = document.getElementById('dayModalBody'),
      title = document.getElementById('dayModalTitle'),
      legacy = document.getElementById('dayPanel'),
      usingModal = !!(modal && body && title),
      host = usingModal ? modal : legacy;

  if (!host) return;

  var data = {}, dataError = false;
  try {
    data = JSON.parse(dataEl.textContent) || {};
  } catch (err) {
    dataError = true;
    console.error('Calendar details could not be parsed:', err);
  }
  var base = host.getAttribute('data-url') || '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pretty(iso) {
    var d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  function render(date, html) {
    if (usingModal) {
      title.textContent = pretty(date);
      body.innerHTML = html;
      return;
    }
    legacy.innerHTML = '<div class="row between wrap"><b>' + esc(pretty(date)) + '</b></div>' + html;
    if (typeof legacy.scrollIntoView === 'function') {
      legacy.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
  function show(date) {
    if (dataError) {
      render(date, '<p class="muted small mb-0">Calendar details could not be loaded. Refresh the page; if it repeats, ask the resort administrator to check the server log.</p>');
      return;
    }
    var items = data[date] || [];
    var html = '<p class="muted small mb-1">' + items.length + ' reservation' + (items.length === 1 ? '' : 's') + ' on this date</p>';
    if (!items.length) {
      html += '<p class="muted small mb-0">No bookings on this date. All accommodations are open unless marked unavailable.</p>';
    }
    items.forEach(function (r) {
      var out = r.checkout ? ' to ' + r.checkout : ' (day-use)';
      html += '<div class="day-item"><div><b>' + esc(r.guest_name) + '</b> <span class="badge badge-' + esc(String(r.status).toLowerCase()) + '">' + esc(r.status) + '</span>' +
        '<small class="sub">' + esc(r.reference) + ' &middot; ' + esc(r.accommodation) + ' &middot; ' + esc(r.guests_count) + ' guest(s)</small>' +
        '<small class="sub">' + esc(r.checkin) + esc(out) + (r.guest_phone ? ' &middot; ' + esc(r.guest_phone) : '') + '</small></div>' +
        '<a class="btn btn-sm" href="' + esc(base + r.id) + '">View Details</a></div>';
    });
    render(date, html);
  }

  function openModal() {
    if (!usingModal) return;
    if (typeof modal.showModal === 'function') {
      if (!modal.open) modal.showModal();
    } else {
      modal.setAttribute('open', '');
      modal.classList.add('fallback-open');
    }
  }
  function closeModal() {
    if (!usingModal) return;
    if (typeof modal.close === 'function' && modal.open) modal.close();
    else { modal.removeAttribute('open'); modal.classList.remove('fallback-open'); }
  }

  var cells = document.querySelectorAll('.cal-day[data-date]');
  cells.forEach(function (c) {
    c.addEventListener('click', function () {
      cells.forEach(function (x) { x.classList.remove('selected'); x.setAttribute('aria-pressed', 'false'); });
      c.classList.add('selected');
      c.setAttribute('aria-pressed', 'true');
      show(c.getAttribute('data-date'));
      openModal();
    });
  });

  if (usingModal) {
    modal.querySelectorAll('[data-close-day-modal]').forEach(function (b) {
      b.addEventListener('click', closeModal);
    });
    // Clicking the dimmed backdrop closes the dialog; clicks inside do not.
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    // Native <dialog> handles Escape; this covers the fallback path.
    modal.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
  }

  // Preselect today (or the next booking day) without popping a modal on load.
  var start = document.querySelector('.cal-day.today:not(.out)') || document.querySelector('.cal-day.has:not(.out)');
  if (start) {
    start.classList.add('selected');
    start.setAttribute('aria-pressed', 'true');
    show(start.getAttribute('data-date'));
  }
})();
