/* Calendar & Bookings: selecting a date shows its reservations */
(function () {
  'use strict';
  var dataEl = document.getElementById('calData'), panel = document.getElementById('dayPanel');
  if (!dataEl || !panel) return;
  var data = JSON.parse(dataEl.textContent), base = panel.getAttribute('data-url');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pretty(iso) { var d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
  function show(date) {
    var items = data[date] || [];
    var html = '<div class="row between wrap"><b>' + esc(pretty(date)) + '</b><span class="muted small">' + items.length + ' reservation' + (items.length === 1 ? '' : 's') + '</span></div>';
    if (!items.length) html += '<p class="muted small mt-1 mb-0">No bookings on this date. All accommodations are open unless marked unavailable.</p>';
    items.forEach(function (r) {
      var out = r.checkout ? ' to ' + r.checkout : ' (day-use)';
      html += '<div class="day-item"><div><b>' + esc(r.guest_name) + '</b> <span class="badge badge-' + esc(r.status.toLowerCase()) + '">' + esc(r.status) + '</span>' +
        '<small class="sub">' + esc(r.reference) + ' &middot; ' + esc(r.accommodation) + ' &middot; ' + esc(r.guests_count) + ' guest(s)</small>' +
        '<small class="sub">' + esc(r.checkin) + esc(out) + (r.guest_phone ? ' &middot; ' + esc(r.guest_phone) : '') + '</small></div>' +
        '<a class="btn btn-sm" href="' + base + r.id + '">View Details</a></div>';
    });
    panel.innerHTML = html;
  }
  var cells = document.querySelectorAll('.cal-day[data-date]');
  cells.forEach(function (c) {
    c.addEventListener('click', function () {
      cells.forEach(function (x) { x.classList.remove('selected'); x.setAttribute('aria-pressed', 'false'); });
      c.classList.add('selected'); c.setAttribute('aria-pressed', 'true'); show(c.getAttribute('data-date'));
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  });
  var start = document.querySelector('.cal-day.today:not(.out)') || document.querySelector('.cal-day.has:not(.out)');
  if (start) { start.classList.add('selected'); show(start.getAttribute('data-date')); }
})();
