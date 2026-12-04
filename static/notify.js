/* Lazaro - bell badge refresh (no page reload). Polls a tiny JSON endpoint while the tab is visible. */
(function () {
  var tag = document.currentScript, url = tag && tag.getAttribute('data-summary');
  var badge = document.getElementById('unreadBadge'), bell = document.getElementById('notifBell'), sub = document.getElementById('npSub');
  var dot = document.getElementById('calBookingsDot');
  if (!url || !badge || !bell) return;
  var last = parseInt(badge.textContent, 10) || 0;
  function paint(n) {
    badge.hidden = n < 1; badge.textContent = n > 99 ? '99+' : String(n);
    bell.classList.toggle('has-unread', n > 0);
    bell.setAttribute('aria-label', 'Notifications' + (n ? ' (' + n + ' unread)' : ''));
    if (sub) sub.textContent = n ? n + ' unread' : 'All caught up';
    if (n > last) { bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring'); }
    last = n;
  }
  function paintDot(pending) {
    if (!dot) return;
    dot.hidden = !pending || pending < 1;
  }
  function poll() {
    if (document.hidden) return;
    fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d) return;
        if (typeof d.unread === 'number' && d.unread !== last) paint(d.unread);
        if (typeof d.pending === 'number') paintDot(d.pending);
      })
      .catch(function () {});
  }
  setInterval(poll, 45000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
})();
