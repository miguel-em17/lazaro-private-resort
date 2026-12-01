/* Room detail: simple left/right photo slider + amenities show/hide. */
(function () {
  'use strict';
  var root = document.getElementById('room'); if (!root) return;
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };

  /* ---- gallery: the only controls are the left and right arrows ---- */
  var g = root.querySelector('[data-gallery]');
  if (g) {
    var imgs = $$('.rd-img', g), cur = 0;
    var show = function (i) {
      if (!imgs.length) return;
      cur = (i + imgs.length) % imgs.length;
      imgs.forEach(function (im, k) { im.classList.toggle('on', k === cur); });
    };
    $$('.rd-nav[data-dir]', g).forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); show(cur + parseInt(b.getAttribute('data-dir'), 10)); });
    });
  }

  /* ---- amenities: keep the first three, reveal the rest on demand ---- */
  var toggle = root.querySelector('[data-amen-toggle]');
  var more = $$('.rd-amen-more', root);
  if (toggle && more.length) {
    var expanded = false;
    var label = function () {
      return expanded ? 'Show fewer amenities' : 'Show all ' + (more.length + 3) + ' amenities';
    };
    toggle.addEventListener('click', function () {
      expanded = !expanded;
      more.forEach(function (li) { li.hidden = !expanded; });
      toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      toggle.textContent = label();
    });
  }
})();
