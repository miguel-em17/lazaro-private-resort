/* Lazaro motion pack: scroll reveal, ripples, tilt, page transitions, particles, cursor glow */
(function () {
  'use strict';
  var root = document.documentElement, reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;
  root.classList.add('fx-ready');

  /* opening animation: once per browser tab session, click / Esc to skip */
  var intro = document.getElementById('intro'), introMs = 0;
  if (intro && root.classList.contains('has-intro')) {
    introMs = 3150;
    var done = function () { root.classList.remove('has-intro', 'intro-skip'); try { sessionStorage.setItem('lz-intro', '1'); } catch (e) { } };
    var tt = setTimeout(done, introMs);
    var skip = function () { if (root.classList.contains('intro-skip')) return; root.classList.add('intro-skip'); clearTimeout(tt); introMs = 420; setTimeout(done, 420); };
    intro.addEventListener('click', skip); document.addEventListener('keydown', function (e) { if (e.key === 'Escape') skip(); });
  }

  /* stagger helpers (CSS reads --i / --n / --r) */
  document.querySelectorAll('.cal-grid').forEach(function (g) { g.querySelectorAll('.cal-day').forEach(function (c, i) { c.style.setProperty('--i', i); }); });
  document.querySelectorAll('.side-nav .nav-item').forEach(function (a, i) { a.style.setProperty('--n', i); });
  document.querySelectorAll('.table tbody tr').forEach(function (r, i) { r.style.setProperty('--r', Math.min(i, 14)); });

  /* scroll reveal */
  var startReveal = function () {
  var targets = document.querySelectorAll('.page-content > *, .home-stage > *, .section, .stay, .gallery figure, .g-footer, .card.hud');
  var seen = new Set();
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('fx-in'); io.unobserve(e.target); } });
    }, { threshold: .08, rootMargin: '0px 0px -6% 0px' });
    targets.forEach(function (el, i) {
      if (seen.has(el) || el.classList.contains('hero')) return; seen.add(el);
      el.setAttribute('data-fx', ''); el.style.setProperty('--d', ((i % 4) * 70) + 'ms'); io.observe(el);
    });
  } else { targets.forEach(function (el) { el.classList.add('fx-in'); }); }
  };
  setTimeout(startReveal, introMs ? introMs - 500 : 0);

  /* button ripple */
  document.addEventListener('pointerdown', function (e) {
    var b = e.target.closest && e.target.closest('.btn, .cal-btn, .icon-btn');
    if (!b || b.classList.contains('bell-btn')) return; /* bell has a badge that must not be clipped */
    var r = b.getBoundingClientRect(), s = document.createElement('span');
    s.className = 'fx-ripple'; s.style.left = (e.clientX - r.left) + 'px'; s.style.top = (e.clientY - r.top) + 'px';
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    b.style.overflow = 'hidden'; b.appendChild(s); setTimeout(function () { s.remove(); }, 650);
  });

  /* card tilt on desktop pointers */
  if (window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    document.addEventListener('pointermove', function (e) {
      var c = e.target.closest && e.target.closest('.stay');
      document.querySelectorAll('.stay.tilt').forEach(function (x) { if (x !== c) { x.classList.remove('tilt'); x.style.transform = ''; } });
      if (!c || !c.classList.contains('fx-in')) return;
      var r = c.getBoundingClientRect(), px = (e.clientX - r.left) / r.width - .5, py = (e.clientY - r.top) / r.height - .5;
      c.classList.add('tilt'); c.style.transform = 'translateY(-4px)';
    }, { passive: true });
  }

  /* page transition: quick fade-out before following internal links */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || a.target === '_blank' || a.hasAttribute('download')) return;
    if (a.origin !== location.origin || (a.pathname === location.pathname && a.search === location.search)) return;
    e.preventDefault(); document.body.classList.add('fx-leave');
    setTimeout(function () { location.href = a.href; }, 180);
  });
  window.addEventListener('pageshow', function (e) { if (e.persisted) document.body.classList.remove('fx-leave'); });

  /* cursor glow: small, soft turquoise light that eases toward the pointer (sits behind all content) */
  if (window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    var glow = document.createElement('div'); glow.id = 'fxGlow'; document.body.appendChild(glow);
    var gx = -300, gy = -300, tx = gx, ty = gy, seen = false, running = true;
    document.addEventListener('pointermove', function (e) { tx = e.clientX; ty = e.clientY; if (!seen) { seen = true; gx = tx; gy = ty; glow.classList.add('on'); } }, { passive: true });
    document.documentElement.addEventListener('pointerleave', function () { glow.classList.remove('on'); seen = false; });
    document.addEventListener('visibilitychange', function () { running = !document.hidden; if (running) loop(); });
    (function loop() {
      if (!running) return;
      gx += (tx - gx) * .16; gy += (ty - gy) * .16;
      glow.style.transform = 'translate3d(' + gx.toFixed(1) + 'px,' + gy.toFixed(1) + 'px,0)';
      requestAnimationFrame(loop);
    })();
  }
})();
