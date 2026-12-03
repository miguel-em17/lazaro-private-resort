/* --------------------------------------------------------------------------
   Resort Tour: the hero copy glides left while a single full-bleed photo
   frame slides in on the right. The Explore button toggles the split-screen
   state; arrows, dots, swipe and drag move between the raw photos.
   -------------------------------------------------------------------------- */
(function () {
  'use strict';
  var hero = document.getElementById('hero');
  var tour = document.getElementById('resortTour');
  var toggle = document.querySelector('[data-resort-tour]');
  if (!hero || !tour || !toggle) return;
  var track = document.getElementById('tourTrack');
  var slides = track ? Array.prototype.slice.call(track.querySelectorAll('[data-tour-slide]')) : [];
  var dots = Array.prototype.slice.call(tour.querySelectorAll('[data-tour-go]'));
  var counter = tour.querySelector('[data-tour-count]');
  var kicker = tour.querySelector('[data-tour-kicker]');
  var title = tour.querySelector('[data-tour-title]');
  var desc = tour.querySelector('[data-tour-desc]');
  var staysLink = document.querySelector('[data-tour-stays-link]');
  var index = 0;
  var lastFocus = null;

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function syncMeta() {
    slides.forEach(function (s, k) { s.classList.toggle('is-active', k === index); });
    dots.forEach(function (d, k) {
      d.classList.toggle('on', k === index);
      d.setAttribute('aria-selected', k === index ? 'true' : 'false');
    });
    if (counter) counter.textContent = pad(index + 1);
    var slide = slides[index];
    if (slide) {
      if (kicker) kicker.textContent = slide.getAttribute('data-kicker') || '';
      if (title) title.textContent = slide.getAttribute('data-title') || '';
      if (desc) desc.textContent = slide.getAttribute('data-desc') || '';
    }
  }

  function goTo(n, smooth) {
    if (!slides.length) return;
    index = Math.max(0, Math.min(slides.length - 1, n));
    syncMeta();
    if (track && smooth) {
      var slide = slides[index];
      track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: 'smooth' });
    }
  }

  function isOpen() { return hero.classList.contains('tour-open'); }

  function openTour() {
    if (isOpen()) return;
    lastFocus = document.activeElement;
    hero.classList.add('tour-open');
    tour.setAttribute('aria-hidden', 'false');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.classList.add('is-active');
    if (staysLink) {
      staysLink.setAttribute('aria-hidden', 'false');
      staysLink.tabIndex = 0;
    }
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { goTo(index, false); });
    });
  }

  function closeTour() {
    if (!isOpen()) return;
    hero.classList.remove('tour-open');
    tour.setAttribute('aria-hidden', 'true');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.classList.remove('is-active');
    if (staysLink) {
      staysLink.setAttribute('aria-hidden', 'true');
      staysLink.tabIndex = -1;
    }
    if (lastFocus && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* old browser */ }
    }
  }

  toggle.addEventListener('click', function (e) {
    e.preventDefault();
    if (isOpen()) closeTour(); else openTour();
  });

  tour.addEventListener('click', function (e) {
    var arrow = e.target.closest ? e.target.closest('[data-tour-dir]') : null;
    if (arrow) { goTo(index + (parseInt(arrow.getAttribute('data-tour-dir'), 10) || 1), true); return; }
    var dot = e.target.closest ? e.target.closest('[data-tour-go]') : null;
    if (dot) goTo(parseInt(dot.getAttribute('data-tour-go'), 10) || 0, true);
  });

  document.addEventListener('keydown', function (e) {
    if (!isOpen()) return;
    if (e.key === 'Escape') { closeTour(); return; }
    var tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.key === 'ArrowRight') { e.preventDefault(); goTo(index + 1, true); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(index - 1, true); }
  });

  if (track) {
    /* Keep the active dot/counter/overlay text in step with swipes and drag. */
    var raf = 0;
    track.addEventListener('scroll', function () {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        var best = 0, bestDist = Infinity;
        slides.forEach(function (s, k) {
          var d = Math.abs(s.offsetLeft - track.offsetLeft - track.scrollLeft);
          if (d < bestDist) { bestDist = d; best = k; }
        });
        if (best !== index) { index = best; syncMeta(); }
      });
    }, { passive: true });

    /* Pointer drag on desktop, native swipe on touch. */
    var down = false, startX = 0, startLeft = 0;
    track.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down = true; startX = e.clientX; startLeft = track.scrollLeft;
      track.classList.add('is-dragging');
    });
    track.addEventListener('pointermove', function (e) {
      if (!down) return;
      track.scrollLeft = startLeft - (e.clientX - startX);
    });
    function endDrag() { down = false; track.classList.remove('is-dragging'); }
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);
    track.addEventListener('pointerleave', endDrag);
  }
})();
