/* Lazaro · UI kit (Part 1)
   Bottom-right toasts with a real 5-second Undo, right-side slide-over drawers,
   the collapsible sidebar rail state, and the live appearance panel.
   Every action still goes through the existing Flask routes. */
(function () {
  'use strict';

  var root = document.documentElement;
  var LZ = window.LZ = window.LZ || {};

  var ICON_CHECK = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
  var ICON_X = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function node(html) {
    var t = document.createElement('template');
    t.innerHTML = String(html).trim();
    return t.content.firstElementChild;
  }

  /* =========================================================================
     1. Toasts with Undo
     ====================================================================== */

  var TOAST_TTL = 5000;
  var PENDING = 'lazaro-pending-toast';
  var host = null;

  function toastHost() {
    if (!host || !document.body.contains(host)) {
      host = node('<div class="lz-toasts" role="status" aria-live="polite" aria-atomic="false"></div>');
      document.body.appendChild(host);
    }
    return host;
  }

  function postForm(payload) {
    var body = new FormData();
    (payload.fields || []).forEach(function (f) { body.append(f[0], f[1]); });
    return fetch(payload.action, {
      method: 'POST',
      body: body,
      credentials: 'same-origin',
      redirect: 'follow',
      headers: { 'X-Requested-With': 'fetch' }
    });
  }

  function dismiss(el) {
    if (!el || el.dataset.lzOut === '1') return;
    el.dataset.lzOut = '1';
    el.classList.add('is-out');
    setTimeout(function () { el.remove(); }, 220);
  }

  /**
   * LZ.toast({ title, text, undo, onUndo, ttl })
   * `undo` may be a serialisable { action, fields } payload (replayed after a
   * reload) or `true` when the caller supplies onUndo.
   */
  LZ.toast = function (options) {
    var opts = options || {};
    var ttl = typeof opts.ttl === 'number' ? opts.ttl : (opts.undo ? TOAST_TTL : 3600);
    var wrap = node(
      '<div class="lz-toast" role="alert">' +
        '<span class="lz-toast-ic" aria-hidden="true">' + (opts.icon || ICON_CHECK) + '</span>' +
        '<div class="lz-toast-txt"><b></b><span></span></div>' +
        (opts.undo ? '<button class="lz-toast-undo" type="button">Undo</button>' : '') +
        '<button class="lz-toast-x" type="button" aria-label="Dismiss notification">' + ICON_X + '</button>' +
        '<i class="lz-toast-bar" aria-hidden="true"></i>' +
      '</div>'
    );
    wrap.querySelector('b').textContent = opts.title || 'Saved';
    var sub = wrap.querySelector('.lz-toast-txt span');
    if (opts.text) sub.textContent = opts.text; else sub.remove();

    var bar = wrap.querySelector('.lz-toast-bar');
    if (bar) {
      bar.style.animation = 'lz-bar ' + ttl + 'ms linear forwards';
    }

    toastHost().appendChild(wrap);

    var timer = null;
    function startTimer() {
      stopTimer();
      timer = setTimeout(function () { dismiss(wrap); }, ttl);
    }
    function stopTimer() { if (timer) { clearTimeout(timer); timer = null; } }

    wrap.addEventListener('mouseenter', function () { stopTimer(); wrap.classList.add('is-paused'); });
    wrap.addEventListener('mouseleave', function () { startTimer(); wrap.classList.remove('is-paused'); });
    wrap.addEventListener('focusin', function () { stopTimer(); });
    wrap.addEventListener('focusout', function () { startTimer(); });

    wrap.querySelector('.lz-toast-x').addEventListener('click', function () { dismiss(wrap); });

    var undoBtn = wrap.querySelector('.lz-toast-undo');
    if (undoBtn) {
      undoBtn.addEventListener('click', function () {
        stopTimer();
        undoBtn.disabled = true;
        undoBtn.textContent = 'Undoing…';
        var done = function () { dismiss(wrap); };
        if (typeof opts.onUndo === 'function') {
          opts.onUndo();
          done();
          return;
        }
        postForm(opts.undo)
          .then(function (r) {
            if (!r.ok) throw new Error('undo failed');
            if (opts.reloadOnUndo !== false) location.reload();
            else done();
          })
          .catch(function () {
            undoBtn.disabled = false;
            undoBtn.textContent = 'Undo';
            wrap.querySelector('b').textContent = 'Could not undo';
            startTimer();
          });
      });
    }

    startTimer();

    /* Keep the stack short: newest first, oldest quietly retired. */
    var all = toastHost().querySelectorAll('.lz-toast');
    if (all.length > 3) dismiss(all[0]);

    return wrap;
  };

  /* A toast that must survive the page reload triggered by a form submit. */
  LZ.queueToast = function (payload) {
    try { sessionStorage.setItem(PENDING, JSON.stringify(payload)); } catch (e) { /* ignore */ }
  };

  LZ.flushToast = function () {
    var raw;
    try { raw = sessionStorage.getItem(PENDING); } catch (e) { raw = null; }
    if (!raw) return;
    try { sessionStorage.removeItem(PENDING); } catch (e) { /* ignore */ }
    var payload;
    try { payload = JSON.parse(raw); } catch (e) { return; }
    if (!payload) return;
    LZ.toast(payload);
  };

  /* =========================================================================
     2. Slide-over drawers
     ====================================================================== */

  var dRoot = null, dBody = null, dTitle = null, dCrumb = null, dLastFocus = null, dOpen = false;

  function drawerHost() {
    if (dRoot) return dRoot;
    dRoot = node(
      '<div class="lz-drawer-root" aria-hidden="true">' +
        '<div class="lz-drawer-scrim" data-lz-drawer-close></div>' +
        '<aside class="lz-drawer" role="dialog" aria-modal="true" aria-labelledby="lzDrawerTitle">' +
          '<header class="lz-drawer-head">' +
            '<div><span class="lz-drawer-eyebrow" data-lz-drawer-crumb></span>' +
            '<h2 class="lz-drawer-title" id="lzDrawerTitle" data-lz-drawer-title></h2></div>' +
            '<button class="lz-drawer-close" type="button" data-lz-drawer-close aria-label="Close panel">' + ICON_X + '</button>' +
          '</header>' +
          '<div class="lz-drawer-body" data-lz-drawer-body></div>' +
        '</aside>' +
      '</div>'
    );
    document.body.appendChild(dRoot);
    dBody = dRoot.querySelector('[data-lz-drawer-body]');
    dTitle = dRoot.querySelector('[data-lz-drawer-title]');
    dCrumb = dRoot.querySelector('[data-lz-drawer-crumb]');
    return dRoot;
  }

  function drawerClose() {
    if (!dRoot || !dOpen) return;
    dOpen = false;
    dRoot.classList.remove('is-open');
    dRoot.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.remove('lz-drawer-lock');
    if (dLastFocus && dLastFocus.focus) {
      setTimeout(function () { dLastFocus.focus({ preventScroll: true }); }, 60);
    }
  }

  function drawerOpen(options) {
    var opts = options || {};
    drawerHost();
    dLastFocus = document.activeElement;
    dOpen = true;
    dRoot.classList.add('is-open');
    dRoot.setAttribute('aria-hidden', 'false');
    document.documentElement.classList.add('lz-drawer-lock');
    dCrumb.textContent = opts.crumb || 'Details';
    dTitle.textContent = opts.title || 'Details';
    while (dBody.firstChild) dBody.removeChild(dBody.firstChild);
    if (opts.node) dBody.appendChild(opts.node);
    else if (opts.html) dBody.innerHTML = opts.html;
    var close = dRoot.querySelector('.lz-drawer-close');
    if (close) close.focus({ preventScroll: true });
    return dBody;
  }

  LZ.drawer = {
    open: drawerOpen,
    close: drawerClose,
    isOpen: function () { return dOpen; }
  };

  function drawerLoading() {
    drawerOpen({
      title: 'Loading…',
      crumb: 'Please wait',
      html: '<div class="lz-drawer-loading"><i></i><span>Loading details…</span></div>'
    });
  }

  function drawerShow(link) {
    var url = link.getAttribute('href');
    var wanted = link.getAttribute('data-drawer-selector');
    var crumb = link.getAttribute('data-drawer-crumb') || 'Details';
    drawerLoading();
    fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var picked = wanted ? doc.querySelector(wanted) : null;
        var source = picked || doc.querySelector('#main') || doc.body;
        var wrap = document.createElement('div');
        wrap.className = 'lz-drawer-content';
        if (picked) {
          wrap.classList.add('lz-drawer-sheet');
          wrap.appendChild(document.importNode(picked, true));
        } else {
          wrap.innerHTML = source.innerHTML;
          wrap.querySelectorAll('.flash-stack, script').forEach(function (n) { n.remove(); });
        }
        var heading = doc.querySelector('#main h1') || doc.querySelector('h1');
        var title = (link.getAttribute('data-drawer') || (heading && heading.textContent) || 'Details').trim();
        drawerOpen({ title: title, crumb: crumb, node: wrap });
        document.dispatchEvent(new CustomEvent('lazaro:content'));
      })
      .catch(function () {
        /* Never trap the user: fall back to the real page. */
        drawerClose();
        location.href = url;
      });
  }

  /* =========================================================================
     3. Sidebar rail state
     ====================================================================== */

  var RAIL_KEY = 'lazaro-sidebar';

  function persistSidebar(mode) { store(RAIL_KEY, mode); }

  function applyRail(on) {
    root.classList.toggle('sb-rail', !!on);
    var btn = document.getElementById('sidebarCollapse');
    if (btn) {
      btn.setAttribute('aria-pressed', String(!!on));
      btn.setAttribute('data-tip', on ? 'Expand sidebar' : 'Collapse to icons');
      btn.setAttribute('aria-label', on ? 'Expand sidebar' : 'Collapse sidebar to icons');
    }
    /* Tooltips only exist in rail mode, so expanded nav never shows them. */
    document.querySelectorAll('.side-nav .nav-item, .sidebar-bottom .logout-btn').forEach(function (a) {
      if (on) {
        var label = a.querySelector('span');
        var tip = a.dataset.lzTip || (label ? label.textContent.trim() : '');
        a.dataset.lzTip = tip;
        if (tip) a.setAttribute('data-tip', tip);
      } else {
        a.removeAttribute('data-tip');
      }
    });
    /* The content column changed width: let the motion layer re-measure. */
    window.dispatchEvent(new Event('resize'));
  }

  function toggleRail() {
    if (!root.classList.contains('sb-open')) {
      root.classList.add('sb-open');
      if (window.innerWidth > 960) applyRail(true);
      persistSidebar(window.innerWidth > 960 ? 'rail' : 'open');
      return;
    }
    var next = !root.classList.contains('sb-rail');
    applyRail(next);
    persistSidebar(next ? 'rail' : 'open');
  }

  function railInit() {
    var toggle = document.getElementById('sidebarCollapse');
    if (toggle) {
      toggle.addEventListener('click', function (e) {
        e.preventDefault();
        toggleRail();
      });
    }
    /* Keep the stored mode in step with the topbar toggle that app.js owns. */
    document.addEventListener('click', function (e) {
      var top = e.target.closest && e.target.closest('#sidebarToggle');
      if (!top) return;
      setTimeout(function () {
        if (!root.classList.contains('sb-open')) {
          root.classList.remove('sb-rail');
          persistSidebar('closed');
        } else {
          persistSidebar(root.classList.contains('sb-rail') ? 'rail' : 'open');
        }
      }, 0);
    }, false);
    applyRail(root.classList.contains('sb-rail'));
  }

  /* =========================================================================
     4. Live appearance controls
     ====================================================================== */

  var ACCENTS = [
    { id: 'glass', label: 'Resort blue', color: '#1877ad' },
    { id: 'jade', label: 'Jungle jade', color: '#12855f' },
    { id: 'amber', label: 'Golden hour', color: '#b4761a' }
  ];

  function setAccent(id) {
    ACCENTS.forEach(function (a) {
      if (a.id === id) root.setAttribute('data-lz-accent', a.id);
    });
    store('lazaro-accent', id);
    document.querySelectorAll('[data-lz-accent-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-lz-accent-pick') === id));
    });
  }

  function setDensity(value) {
    if (value === 'compact') root.setAttribute('data-lz-density', 'compact');
    else root.removeAttribute('data-lz-density');
    store('lazaro-density', value);
    document.querySelectorAll('[data-lz-density-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-lz-density-pick') === value));
    });
  }

  function setTheme(dark) {
    var btn = document.querySelector('[data-theme-toggle]');
    if (btn) { btn.click(); return; }
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    store('lazaro-theme', dark ? 'dark' : 'light');
  }

  var lookPanel = null;

  function lookBuild() {
    if (lookPanel) return lookPanel;
    lookPanel = node(
      '<div class="lz-look" role="dialog" aria-label="Appearance">' +
        '<h4>Appearance</h4>' +
        '<p>Changes apply immediately and are remembered on this device.</p>' +
        '<div class="lz-look-row"><span>Theme</span><div class="lz-seg" data-lz-theme-seg>' +
          '<button type="button" data-lz-theme-pick="light">Light</button>' +
          '<button type="button" data-lz-theme-pick="dark">Dark</button>' +
        '</div></div>' +
        '<div class="lz-look-row"><span>Accent</span><div class="lz-swatch-row" data-lz-accent-seg></div></div>' +
        '<div class="lz-look-row"><span>Density</span><div class="lz-seg">' +
          '<button type="button" data-lz-density-pick="comfortable">Comfortable</button>' +
          '<button type="button" data-lz-density-pick="compact">Compact</button>' +
        '</div></div>' +
        '<div class="lz-look-row"><span>Calm Motion</span><div class="lz-seg">' +
          '<button type="button" data-lz-calm-pick="0">Off</button>' +
          '<button type="button" data-lz-calm-pick="1">On</button>' +
        '</div></div>' +
      '</div>'
    );

    var accentHost = lookPanel.querySelector('[data-lz-accent-seg]');
    ACCENTS.forEach(function (a) {
      var swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'lz-swatch';
      swatch.style.background = a.color;
      swatch.setAttribute('data-lz-accent-pick', a.id);
      swatch.setAttribute('aria-label', a.label);
      swatch.setAttribute('aria-pressed', 'false');
      accentHost.appendChild(swatch);
    });

    document.body.appendChild(lookPanel);

    lookPanel.addEventListener('click', function (e) {
      var theme = e.target.closest('[data-lz-theme-pick]');
      if (theme) { setTheme(theme.getAttribute('data-lz-theme-pick') === 'dark'); return; }
      var accent = e.target.closest('[data-lz-accent-pick]');
      if (accent) { setAccent(accent.getAttribute('data-lz-accent-pick')); return; }
      var density = e.target.closest('[data-lz-density-pick]');
      if (density) { setDensity(density.getAttribute('data-lz-density-pick')); return; }
      var calmBtn = e.target.closest('[data-lz-calm-pick]');
      if (calmBtn) {
        LZ.motion.setCalm(calmBtn.getAttribute('data-lz-calm-pick') === '1');
        lookSync();
      }
    });

    document.addEventListener('click', function (e) {
      if (!lookPanel.classList.contains('is-open')) return;
      if (e.target.closest('.lz-look') || e.target.closest('[data-lz-look]')) return;
      lookClose();
    });
    return lookPanel;
  }

  function lookSync() {
    if (!lookPanel) return;
    var dark = root.getAttribute('data-theme') === 'dark';
    lookPanel.querySelectorAll('[data-lz-theme-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.getAttribute('data-lz-theme-pick') === 'dark') === dark));
    });
    var accent = root.getAttribute('data-lz-accent') || 'glass';
    lookPanel.querySelectorAll('[data-lz-accent-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-lz-accent-pick') === accent));
    });
    var density = root.getAttribute('data-lz-density') === 'compact' ? 'compact' : 'comfortable';
    lookPanel.querySelectorAll('[data-lz-density-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-lz-density-pick') === density));
    });
    var calmOn = root.classList.contains('calm');
    lookPanel.querySelectorAll('[data-lz-calm-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.getAttribute('data-lz-calm-pick') === '1') === calmOn));
    });
  }

  function lookClose() { if (lookPanel) lookPanel.classList.remove('is-open'); }
  function lookToggle() {
    lookBuild();
    lookPanel.classList.toggle('is-open');
    if (lookPanel.classList.contains('is-open')) lookSync();
  }

  document.addEventListener('lazaro:theme', function () { lookSync(); });
  document.addEventListener('lazaro:calm', function () { lookSync(); });

  /* =========================================================================
     5. Shared actions (used by the command palette)
     ====================================================================== */

  LZ.actions = {
    'toggle-theme': {
      label: 'Toggle dark mode',
      hint: 'Switch between light and dark',
      run: function () { setTheme(root.getAttribute('data-theme') !== 'dark'); }
    },
    'toggle-calm': {
      label: 'Toggle Calm Motion',
      hint: 'Turn entrance and press animations on or off',
      run: function () { LZ.motion.toggleCalm(); }
    },
    'toggle-rail': {
      label: 'Collapse sidebar',
      hint: 'Switch the workspace nav between labels and icons',
      run: function () { toggleRail(); }
    },
    'open-look': {
      label: 'Appearance',
      hint: 'Theme, accent, density and Calm Motion',
      run: function () { lookBuild(); if (!lookPanel.classList.contains('is-open')) lookToggle(); lookSync(); }
    }
  };

  /* =========================================================================
     6. Event wiring
     ====================================================================== */

  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('[data-drawer]');
    if (link && !link.hasAttribute('data-lz-no-drawer')) {
      e.preventDefault();
      e.stopPropagation();
      drawerShow(link);
      return;
    }
    if (e.target.closest && e.target.closest('[data-lz-drawer-close]')) {
      e.preventDefault();
      drawerClose();
    }
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (LZ.finder && LZ.finder.isOpen()) return; /* the palette owns Escape while open */
    if (lookPanel && lookPanel.classList.contains('is-open')) { lookClose(); return; }
    drawerClose();
  });

  /* Same-origin links inside a drawer stay inside the drawer. */
  document.addEventListener('click', function (e) {
    if (!dOpen) return;
    var link = e.target.closest && e.target.closest('.lz-drawer-content a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
    if (link.hasAttribute('data-drawer')) return;
    var url = link.getAttribute('href');
    if (!url || url.charAt(0) === '#' || url.indexOf('javascript:') === 0) return;
    if (link.origin !== location.origin) return;
    e.preventDefault();
    drawerShow(link);
  }, true);

  /* Forms that offer a 5-second Undo after they are saved. */
  function snapshot(form) {
    var pairs = [];
    new FormData(form).forEach(function (value, key) { pairs.push([key, value]); });
    return pairs;
  }

  /* The undo payload has to describe the state the page was rendered with,
     which is what the form looked like before the user touched it. */
  function primeUndoForms(scope) {
    (scope || document).querySelectorAll('form[data-undo]').forEach(function (form) {
      if (form.lzInitial) return;
      form.lzInitial = snapshot(form);
    });
  }
  LZ.primeUndoForms = primeUndoForms;
  document.addEventListener('lazaro:content', function () { primeUndoForms(); });

  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-undo')) return;
    if (form.dataset.lzUndo === 'busy') return;
    e.preventDefault();
    e.stopPropagation();

    var fields = form.lzInitial || snapshot(form);
    var action = form.getAttribute('action') || location.href;

    LZ.queueToast({
      title: form.getAttribute('data-undo') || 'Saved',
      text: form.getAttribute('data-undo-detail') || 'Undo within 5 seconds to put it back.',
      undo: { action: action, fields: fields }
    });

    form.dataset.lzUndo = 'busy';
    fetch(action, {
      method: 'POST',
      body: new FormData(form),
      credentials: 'same-origin',
      redirect: 'follow',
      headers: { 'X-Requested-With': 'fetch' }
    })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        location.reload();
      })
      .catch(function () {
        /* Fetch failed (offline, blocked): fall back to a normal submit. */
        try { sessionStorage.removeItem(PENDING); } catch (err) { /* ignore */ }
        form.dataset.lzConfirmed = '1';
        form.dataset.lzUndo = '';
        HTMLFormElement.prototype.submit.call(form);
      });
  }, true);

  /* =========================================================================
     7. Boot
     ====================================================================== */

  function boot() {
    railInit();
    primeUndoForms();
    LZ.flushToast();

    var accent = read('lazaro-accent');
    if (accent) setAccent(accent);
    var density = read('lazaro-density');
    if (density) setDensity(density);
    var calm = read('lazaro-calm');
    if (calm === '1') LZ.motion.setCalm(true, false);

    document.querySelectorAll('[data-lz-look]').forEach(function (btn) {
      btn.addEventListener('click', function (e) { e.preventDefault(); lookToggle(); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
