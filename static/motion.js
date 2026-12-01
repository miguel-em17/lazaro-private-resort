/* Lazaro · motion layer (Part 1)
   Calm GSAP micro-interactions with a CSS fallback. Honours prefers-reduced-motion
   and the user's "Calm Motion" switch (html.calm, persisted in localStorage). */
(function () {
  'use strict';

  var root = document.documentElement;
  var LZ = window.LZ = window.LZ || {};
  var mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  var prefersReduce = !!(mq && mq.matches);

  function calm() { return root.classList.contains('calm'); }
  function allowed() { return !prefersReduce && !calm() && !document.hidden; }
  function g() { return window.gsap || null; }

  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }

  /* ---- Calm Motion switch ------------------------------------------------- */
  function setCalm(on, remember) {
    root.classList.toggle('calm', !!on);
    if (remember !== false) store('lazaro-calm', on ? '1' : '0');
    document.querySelectorAll('[data-lz-calm]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(!!on));
    });
    document.dispatchEvent(new CustomEvent('lazaro:calm', { detail: { calm: !!on } }));
    return !!on;
  }
  function toggleCalm() { return setCalm(!calm()); }
  LZ.motion = { calm: calm, setCalm: setCalm, toggleCalm: toggleCalm, allowed: allowed };

  /* ---- 1. entrance staggers ---------------------------------------------- */
  function reveal(targets) {
    if (!targets.length) return;
    if (!allowed()) return;
    var list = Array.prototype.slice.call(targets, 0, 16);
    list.forEach(function (n) { if (n.dataset.lzAnim === '1') return; n.dataset.lzAnim = '1'; });
    list = list.filter(function (n) { return n.dataset.lzAnim === '1'; });
    if (!list.length) return;

    var gsap = g();
    if (gsap) {
      gsap.from(list, {
        opacity: 0, y: 14, duration: .55, ease: 'power3.out', stagger: .045,
        clearProps: 'opacity,transform,filter', overwrite: 'auto'
      });
      return;
    }
    list.forEach(function (n, i) {
      n.classList.add('lz-reveal');
      n.style.setProperty('--lz-delay', (i * 45) + 'ms');
      requestAnimationFrame(function () { n.classList.add('lz-in'); });
    });
  }

  function entrance() {
    var main = document.getElementById('main');
    var scope = main || document.querySelector('.home-stage') || document.body;
    var targets = scope.querySelectorAll(':scope > *');
    if (!targets.length) targets = scope.querySelectorAll('.card');
    reveal(targets);

    var kpis = document.querySelectorAll('.kpis > *, .summary-grid > *');
    if (kpis.length) reveal(kpis);
  }

  /* ---- 2. tab underline morphing ----------------------------------------- */
  var tabHosts = [];

  function tabHostsCollect() {
    tabHosts = Array.prototype.slice.call(
      document.querySelectorAll('.pills, .g-links, [data-tabs]')
    );
  }

  function tabActive(host) {
    return host.querySelector('[aria-selected="true"], .active, .is-active');
  }

  function tabLine(host) {
    var line = host.querySelector('.lz-tabline');
    if (!line) {
      line = document.createElement('i');
      line.className = 'lz-tabline';
      line.setAttribute('aria-hidden', 'true');
      host.appendChild(line);
    }
    host.classList.add('lz-tabhost');
    return line;
  }

  function tabPlace(host, animate) {
    var active = tabActive(host);
    if (!active) return;
    var line = tabLine(host);
    var hostBox = host.getBoundingClientRect();
    var box = active.getBoundingClientRect();
    if (!box.width) return;
    var left = box.left - hostBox.left + (host.scrollLeft || 0);
    var width = box.width;
    var gsap = g();
    line.style.width = width + 'px';
    if (gsap && animate && allowed()) {
      gsap.to(line, { left: left, duration: .3, ease: 'power2.out', overwrite: true });
    } else {
      line.style.left = left + 'px';
    }
  }

  function tabsInit() {
    tabHostsCollect();
    tabHosts.forEach(function (host) {
      if (!tabActive(host)) return;
      tabPlace(host, false);
      host.addEventListener('click', function (e) {
        var hit = e.target.closest('a, button');
        if (!hit || !host.contains(hit)) return;
        requestAnimationFrame(function () {
          host.querySelectorAll('.active, .is-active').forEach(function (n) {
            if (n !== hit) n.classList.remove('active', 'is-active');
          });
          tabPlace(host, true);
        });
      });
      host.addEventListener('mouseover', function (e) {
        var hit = e.target.closest('a, button');
        if (!hit || !host.contains(hit)) return;
        var line = tabLine(host), hostBox = host.getBoundingClientRect(), box = hit.getBoundingClientRect();
        if (!box.width) return;
        var left = box.left - hostBox.left + (host.scrollLeft || 0);
        var gsap = g();
        if (gsap && allowed()) gsap.to(line, { left: left, width: box.width, duration: .22, ease: 'power2.out', overwrite: true });
        else { line.style.left = left + 'px'; line.style.width = box.width + 'px'; }
      });
      host.addEventListener('mouseleave', function () { tabPlace(host, true); });
    });
    window.addEventListener('resize', function () { tabHosts.forEach(function (h) { tabPlace(h, false); }); }, { passive: true });
  }

  /* ---- 3. number count-up ------------------------------------------------- */
  function countUp(node) {
    if (node.dataset.lzCounted === '1') return;
    var raw = (node.getAttribute('data-count') || node.textContent || '').trim();
    var m = /^([^\d-]*)(-?[\d,]+(?:\.\d+)?)(.*)$/.exec(raw);
    if (!m) return;
    var num = parseFloat(m[2].replace(/,/g, ''));
    if (!isFinite(num)) return;
    node.dataset.lzCounted = '1';
    if (!allowed()) return;

    var prefix = m[1], suffix = m[3];
    var decimals = (m[2].split('.')[1] || '').length;
    var grouped = m[2].indexOf(',') > -1;
    var duration = 880;
    var start = null;

    function format(v) {
      var fixed = v.toFixed(decimals);
      if (!grouped) return fixed;
      var parts = fixed.split('.');
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return parts.join('.');
    }
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      node.textContent = prefix + format(num * eased) + suffix;
      if (p < 1) requestAnimationFrame(step);
      else node.textContent = raw;
    }
    node.textContent = prefix + format(0) + suffix;
    requestAnimationFrame(step);
  }

  function counters() {
    document.querySelectorAll('[data-count], .perf-num b, .summary-card > b').forEach(countUp);
  }

  /* ---- 4. tactile press feedback ----------------------------------------- */
  var PRESS = '.btn, .icon-btn, .cal-btn, .sb-collapse, .lz-toast-undo, .home-action, .chip-btn, .lz-seg button, .lz-finder-item';

  function pressDown(node) {
    if (!node || node.disabled) return;
    var gsap = g();
    if (gsap && allowed()) gsap.to(node, { scale: .965, duration: .12, ease: 'power2.out', overwrite: true });
    else node.classList.add('lz-press');
  }
  function pressUp(node) {
    if (!node) return;
    var gsap = g();
    if (gsap && allowed()) gsap.to(node, { scale: 1, duration: .22, ease: 'power2.out', overwrite: true, clearProps: 'scale' });
    else node.classList.remove('lz-press');
  }

  var pressed = null;
  document.addEventListener('pointerdown', function (e) {
    var node = e.target.closest && e.target.closest(PRESS);
    if (!node) return;
    pressed = node;
    pressDown(node);
  }, { passive: true });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (type) {
    document.addEventListener(type, function () {
      if (!pressed) return;
      pressUp(pressed);
      pressed = null;
    }, { passive: true });
  });

  /* ---- 5. boot ------------------------------------------------------------ */
  function boot() {
    if (root.classList.contains('calm')) setCalm(true, false);
    entrance();
    tabsInit();
    counters();
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function (e) { prefersReduce = e.matches; });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  /* Re-apply after in-page content swaps (drawers, pagers, filters). */
  document.addEventListener('lazaro:content', function () {
    entrance();
    tabsCollectAndPlace();
    counters();
  });
  function tabsCollectAndPlace() {
    tabHostsCollect();
    tabHosts.forEach(function (h) { tabPlace(h, false); });
  }

  document.addEventListener('lazaro:calm', function (e) {
    if (e.detail && !e.detail.calm) return;
    document.querySelectorAll('[data-lz-anim="1"]').forEach(function (n) {
      n.style.opacity = '';
      n.style.transform = '';
    });
  });
})();
