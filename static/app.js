/* Lazaro - shared behaviour: theme, dropdowns, mobile menu, password toggle, confirm dialogs */
(function () {
  'use strict';
  var root = document.documentElement;

  /* ---- theme (saved in localStorage, applied before paint by the inline head script) ---- */
  function isDark() { return root.getAttribute('data-theme') === 'dark'; }
  function setTheme(dark) {
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    try { localStorage.setItem('lazaro-theme', dark ? 'dark' : 'light'); } catch (e) {}
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(dark));
      b.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    });
    document.dispatchEvent(new CustomEvent('lazaro:theme', { detail: { dark: dark } }));
  }
  document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(isDark()));
    b.title = isDark() ? 'Switch to light mode' : 'Switch to dark mode';
    b.addEventListener('click', function () { setTheme(!isDark()); });
  });

  /* ---- dropdowns (bell + profile): hidden by default, open on click ---- */
  var dropdowns = Array.prototype.slice.call(document.querySelectorAll('[data-dropdown]'));
  function closeAll(except) {
    dropdowns.forEach(function (d) {
      if (d === except) return;
      var m = d.querySelector('.menu'), t = d.querySelector('[data-dropdown-toggle]');
      if (m) m.classList.remove('open'); if (t) t.setAttribute('aria-expanded', 'false');
    });
  }
  dropdowns.forEach(function (d) {
    var t = d.querySelector('[data-dropdown-toggle]'), m = d.querySelector('.menu');
    if (!t || !m) return;
    t.addEventListener('click', function (e) {
      e.stopPropagation(); closeAll(d);
      var open = m.classList.toggle('open'); t.setAttribute('aria-expanded', String(open));
    });
    m.addEventListener('click', function (e) { e.stopPropagation(); });
  });
  document.addEventListener('click', function () { closeAll(null); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeAll(null); closeSidebar(); }
  });

  /* ---- sidebar: logo toggles; dashboards stay visible; no arrow button ---- */
  var sidebar = document.getElementById('sidebar'), scrim = document.getElementById('scrim'), burger = document.getElementById('sidebarToggle');
  function isMobile() { return window.innerWidth <= 960; }
  function syncSidebar() {
    var open = root.classList.contains('sb-open');
    if (!burger) return;
    burger.setAttribute('aria-expanded', String(open));
    var tip = open ? 'Hide dashboards' : 'Show dashboards';
    burger.setAttribute('data-tip', tip); burger.setAttribute('aria-label', tip); burger.removeAttribute('title');
  }
  function setSidebar(open, remember) {
    root.classList.toggle('sb-open', open);
    if (remember !== false && !isMobile()) { try { localStorage.setItem('lazaro-sidebar', open ? 'open' : 'closed'); } catch (e) {} }
    syncSidebar();
  }
  function closeSidebar() { if (isMobile() && root.classList.contains('sb-open')) setSidebar(false, false); }
  if (burger && sidebar) {
    syncSidebar();
    burger.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); setSidebar(!root.classList.contains('sb-open')); });
    window.addEventListener('resize', function () { if (isMobile() && root.classList.contains('sb-open')) setSidebar(false, false); });
  }
  if (scrim) scrim.addEventListener('click', function () { setSidebar(false, false); });
  sidebar && sidebar.querySelectorAll('a.nav-item').forEach(function (a) { a.addEventListener('click', function () { setSidebar(false, !isMobile()); }); });

  /* ---- show / hide password ---- */
  document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
    var input = document.getElementById(btn.getAttribute('data-toggle-password'));
    if (!input) return;
    /* Password stays hidden while typing; only reveal when eye is pressed. */
    input.type = 'password';
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', 'Show password');
    var iShow = btn.querySelector('.i-show'); if (iShow) iShow.classList.remove('hidden');
    var iHide = btn.querySelector('.i-hide'); if (iHide) iHide.classList.add('hidden');
    btn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      btn.setAttribute('aria-pressed', String(show));
      btn.querySelector('.i-show').classList.toggle('hidden', show);
      btn.querySelector('.i-hide').classList.toggle('hidden', !show);
    });
  });

  /* ---- selects that apply immediately (filters) ---- */
  document.querySelectorAll('select[data-autosubmit]').forEach(function (sel) {
    sel.addEventListener('change', function () { if (sel.form) sel.form.submit(); });
  });


  /* ---- dialogs opened by links/buttons (e.g. guest Contact) ---- */
  /* Stamp modal opens so the same click that opens a dialog cannot be mistaken
     for a backdrop click by the capture-phase handler below. */
  if (window.HTMLDialogElement && HTMLDialogElement.prototype.showModal) {
    var nativeShowModal = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      this.dataset.openedAt = String(Date.now());
      return nativeShowModal.apply(this, arguments);
    };
  }
  document.addEventListener('click', function (e) {
    var o = e.target.closest && e.target.closest('[data-open-dialog]');
    if (o) { var d = document.getElementById(o.getAttribute('data-open-dialog')); if (d && d.showModal) { e.preventDefault(); e.stopImmediatePropagation(); d.showModal(); return; } }
    var c = e.target.closest && e.target.closest('[data-close-dialog]');
    if (c) { var m = c.closest('dialog'); if (m) m.close(); return; }
    if (e.target.tagName === 'DIALOG' && e.target.classList.contains('modal') && e.target.id !== 'identityDialog') {
      var opened = Number(e.target.dataset.openedAt || 0);
      if (!opened || Date.now() - opened > 300) e.target.close();
    }
  }, true);

  /* ---- themed date picker: replaces the plain browser calendar, keeps the real <input type="date"> for values ---- */
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var CAL_IC = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
  function iso(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function parse(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function nice(v) { var d = parse(v); return d ? MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate() + ', ' + d.getFullYear() : ''; }
  var pop = null, popFor = null;
  function closePop() { if (pop) { pop.remove(); pop = null; popFor = null; } }
  function openPop(input, btn) {
    closePop(); popFor = input;
    var cur = parse(input.value), view = cur || parse(input.min) || new Date(), todayIso = iso(new Date());
    view = new Date(view.getFullYear(), view.getMonth(), 1);
    pop = document.createElement('div'); pop.className = 'dp-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Choose a date');
    function draw() {
      var min = input.min || '', max = input.max || '', first = new Date(view.getFullYear(), view.getMonth(), 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
      var h = '<div class="dp-head"><button type="button" class="dp-nav" data-n="-1" aria-label="Previous month">&#8249;</button><b>' + MONTHS[view.getMonth()] + ' ' + view.getFullYear() + '</b><button type="button" class="dp-nav" data-n="1" aria-label="Next month">&#8250;</button></div>';
      h += '<div class="dp-dow">' + ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(function (x) { return '<span>' + x + '</span>'; }).join('') + '</div><div class="dp-grid">';
      // Only render the weeks the month actually spans; without this the
      // calendar always adds a full extra row of next-month dates.
      var offset = (first.getDay() + 6) % 7;
      var cells = Math.ceil((offset + new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate()) / 7) * 7;
      for (var i = 0; i < cells; i++) {
        var d = new Date(start); d.setDate(start.getDate() + i); var v = iso(d), off = (min && v < min) || (max && v > max);
        h += '<button type="button" class="dp-day' + (d.getMonth() !== view.getMonth() ? ' out' : '') + (v === todayIso ? ' today' : '') + (v === input.value ? ' sel' : '') + '" data-v="' + v + '"' + (off ? ' disabled' : '') + '>' + d.getDate() + '</button>';
      }
      h += '</div><div class="dp-foot"><button type="button" data-act="clear">Clear</button><button type="button" data-act="today">Today</button></div>';
      pop.innerHTML = h;
    }
    function pick(v) { input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); closePop(); btn.focus(); }
    pop.addEventListener('click', function (e) {
      e.stopPropagation();
      var n = e.target.closest('[data-n]'), dv = e.target.closest('[data-v]'), a = e.target.closest('[data-act]');
      if (n) { view.setMonth(view.getMonth() + (+n.getAttribute('data-n'))); draw(); }
      else if (dv && !dv.disabled) pick(dv.getAttribute('data-v'));
      else if (a) { if (a.getAttribute('data-act') === 'clear') pick(''); else { var t = iso(new Date()); if ((!input.min || t >= input.min) && (!input.max || t <= input.max)) pick(t); } }
    });
    draw(); document.body.appendChild(pop);
    // Owner/Staff fields sit inside bordered filter boxes: the calendar should
    // grow straight out of that border instead of floating 8px below it.
    var gap = document.body.classList.contains('admin') ? 0 : 8;
    var r = btn.getBoundingClientRect(), w = pop.offsetWidth, hgt = pop.offsetHeight;
    var vw = document.documentElement.clientWidth, minLeft = window.scrollX + 8;
    var left = r.left + window.scrollX;
    // Right-hand fields cannot fit a 316px calendar to their right, so line its
    // right border up with theirs instead of pushing it far left.
    if (left + w > window.scrollX + vw - 8) left = r.right + window.scrollX - w;
    left = Math.min(Math.max(minLeft, left), window.scrollX + vw - w - 8);
    var top = r.bottom + window.scrollY + gap; if (r.bottom + hgt + gap + 4 > window.innerHeight && r.top > hgt + 12) top = r.top + window.scrollY - hgt - gap;
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function enhanceDate(input) {
    if (input.dataset.dp) return; input.dataset.dp = '1';
    var wrap = document.createElement('div'); wrap.className = 'dp-wrap';
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'input dp-btn'; btn.innerHTML = CAL_IC + '<span class="dp-txt"></span>';
    if (input.id) { var lab = document.querySelector('label[for="' + input.id + '"]'); if (lab) { btn.setAttribute('aria-labelledby', 'dpl-' + input.id); lab.id = 'dpl-' + input.id; } }
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(btn); wrap.appendChild(input);
    input.classList.add('dp-native'); input.tabIndex = -1; input.setAttribute('aria-hidden', 'true');
    var txt = btn.querySelector('.dp-txt');
    function sync() { var t = nice(input.value); txt.textContent = t || 'mm/dd/yyyy'; txt.classList.toggle('ph', !t); btn.disabled = input.disabled; }
    var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(input, 'value', { get: function () { return desc.get.call(this); }, set: function (v) { desc.set.call(this, v); sync(); }, configurable: true });
    var dd = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled');
    Object.defineProperty(input, 'disabled', { get: function () { return dd.get.call(this); }, set: function (v) { dd.set.call(this, v); sync(); }, configurable: true });
    input.addEventListener('change', sync); if (input.form) input.form.addEventListener('reset', function () { setTimeout(sync, 0); });
    btn.addEventListener('click', function (e) { e.stopPropagation(); if (popFor === input) closePop(); else openPop(input, btn); });
    sync();
  }
  document.querySelectorAll('input[type="date"]').forEach(enhanceDate);
  document.addEventListener('click', function (e) { if (pop && !pop.contains(e.target)) closePop(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePop(); });
  window.addEventListener('resize', closePop);
  window.LZ = window.LZ || {}; window.LZ.enhanceDate = enhanceDate;

  /* ---- flash close ---- */
  document.querySelectorAll('.alert .x').forEach(function (b) {
    b.addEventListener('click', function () { b.closest('.alert').remove(); });
  });

  /* ---- confirm / reason dialog for forms with data-confirm or data-reason ---- */
  var dlg = document.getElementById('confirmDialog');
  function ask(opts) {
    return new Promise(function (resolve) {
      if (!dlg || !dlg.showModal) {
        resolve(window.confirm(opts.message) ? '' : null); return;
      }
      dlg.querySelector('[data-d-title]').textContent = opts.title;
      dlg.querySelector('[data-d-msg]').textContent = opts.message;
      var wrap = dlg.querySelector('[data-d-reason-wrap]'), ta = dlg.querySelector('[data-d-reason]'), ok = dlg.querySelector('[data-d-ok]');
      wrap.classList.toggle('hidden', !opts.reason); ta.value = '';
      ok.textContent = opts.okLabel; ok.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
      var done = false;
      function finish(v) { if (done) return; done = true; dlg.close(); cleanup(); resolve(v); }
      function onOk() { finish(opts.reason ? ta.value.trim() : ''); }
      function onCancel() { finish(null); }
      function onClose() { finish(null); }
      // A click on the backdrop targets the dialog itself. Treat it as Cancel,
      // never as Confirm - especially for destructive actions such as Delete.
      function onBackdrop(e) { if (e.target === dlg) onCancel(); }
      function cleanup() { ok.removeEventListener('click', onOk); dlg.querySelector('[data-d-cancel]').removeEventListener('click', onCancel); dlg.removeEventListener('cancel', onClose); dlg.removeEventListener('click', onBackdrop); }
      ok.addEventListener('click', onOk);
      dlg.querySelector('[data-d-cancel]').addEventListener('click', onCancel);
      dlg.addEventListener('cancel', onClose);
      dlg.addEventListener('click', onBackdrop);
      dlg.showModal(); if (opts.reason) ta.focus(); else ok.focus();
    });
  }
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!(f instanceof HTMLFormElement) || f.dataset.confirmed) return;
    var msg = f.dataset.confirm, reason = f.dataset.reason;
    if (!msg && !reason) return;
    e.preventDefault();
    ask({ title: f.dataset.title || 'Please confirm', message: msg || reason, reason: !!reason, okLabel: f.dataset.ok || 'Confirm', danger: f.hasAttribute('data-danger') })
      .then(function (val) {
        if (val === null) return;
        if (reason) {
          var inp = f.querySelector('input[name="reason"]');
          if (!inp) { inp = document.createElement('input'); inp.type = 'hidden'; inp.name = 'reason'; f.appendChild(inp); }
          inp.value = val;
        }
        f.dataset.confirmed = '1'; f.submit();
      });
  }, true);
})();

// Amount suggestions: show only after the linked money field is typed in.
// They behave like a search: filter as you type, order by how often an amount
// was picked, then by most recent, and never block typing a custom value.
(function () {
  var KEY = 'lazaro_quickpick_history';
  var FALLBACK = ['100', '500', '1000', '2000', '5000', '8000'];

  function history() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function store(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }
  function remember(value, picked) {
    if (!/^\d+(\.\d+)?$/.test(value)) return;
    var data = history(), row = data[value] || { likes: 0, at: 0 };
    row.likes = (row.likes || 0) + (picked ? 1 : 0);
    row.at = Date.now();
    data[value] = row;
    store(data);
  }
  function suggestions(wrap) {
    var data = history();
    var list = (wrap.getAttribute('data-amt-values') || '').split(',').filter(Boolean);
    if (!list.length) list = FALLBACK.slice();
    Object.keys(data).forEach(function (v) { if (list.indexOf(v) === -1) list.push(v); });
    return list.map(function (v) {
      var row = data[v] || { likes: 0, at: 0 };
      return { value: v, likes: row.likes || 0, at: row.at || 0 };
    }).sort(function (a, b) {
      return b.likes - a.likes || b.at - a.at || Number(a.value) - Number(b.value);
    });
  }
  function render(wrap, input) {
    var list = wrap.querySelector('.amt-presets-list');
    if (!list) return;
    var typed = input.value.replace(/[^0-9]/g, '');
    list.innerHTML = '';
    suggestions(wrap).forEach(function (item) {
      if (typed && item.value.indexOf(typed) === -1) return;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('role', 'option');
      chip.setAttribute('data-amt', item.value);
      chip.textContent = '₱' + Number(item.value).toLocaleString('en-PH');
      if (item.likes) chip.title = 'Picked ' + item.likes + ' time' + (item.likes === 1 ? '' : 's');
      list.appendChild(chip);
    });
    wrap.hidden = !list.children.length;
  }
  document.querySelectorAll('[data-amt-target]').forEach(function (wrap) {
    var input = document.getElementById(wrap.getAttribute('data-amt-target'));
    if (!input) return;
    var picked = false;
    wrap.hidden = true;
    input.addEventListener('input', function () { render(wrap, input); });
    input.addEventListener('change', function () {
      if (picked) { picked = false; return; }
      if (input.value.trim()) { remember(input.value.trim(), false); render(wrap, input); }
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') wrap.hidden = true;
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { wrap.hidden = true; }, 140);
    });
    wrap.addEventListener('mousedown', function (e) {
      if (e.target.closest('[data-amt]')) e.preventDefault();
    });
    wrap.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-amt]');
      if (!chip) return;
      var value = chip.getAttribute('data-amt');
      input.value = value;
      remember(value, true);
      picked = true;
      render(wrap, input);
      ['input', 'change'].forEach(function (type) {
        if (typeof Event === 'function') input.dispatchEvent(new Event(type, { bubbles: true }));
      });
      input.focus();
    });
  });
})();

// The same search-like treatment for every other quick-pick: maintenance
// searches, rates, description starters, amenities and guest group sizes.
(function () {
  var KEY = 'lazaro_quickpick_history';

  function history() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function store(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }
  function remember(value, picked) {
    if (!value) return;
    var data = history(), row = data[value] || { likes: 0, at: 0 };
    row.likes = (row.likes || 0) + (picked ? 1 : 0);
    row.at = Date.now();
    data[value] = row;
    store(data);
  }
  function items(wrap) {
    var values = (wrap.getAttribute('data-suggest-values') || '').split('|').filter(Boolean);
    var labels = (wrap.getAttribute('data-suggest-labels') || '').split('|');
    var data = history();
    return values.map(function (v, i) {
      var row = data[v] || { likes: 0, at: 0 };
      return { value: v, label: labels[i] || v, likes: row.likes || 0, at: row.at || 0 };
    }).sort(function (a, b) {
      return b.likes - a.likes || b.at - a.at || a.label.localeCompare(b.label);
    });
  }
  function render(wrap, input) {
    var list = wrap.querySelector('.amt-presets-list');
    if (!list) return;
    var mode = wrap.getAttribute('data-suggest-apply') || 'set';
    var typed = input.value.trim().toLowerCase();
    var chosen = mode === 'toggle'
      ? input.value.split(',').map(function (s) { return s.trim().toLowerCase(); }) : [];
    list.innerHTML = '';
    items(wrap).forEach(function (item) {
      if (typed && item.label.toLowerCase().indexOf(typed) === -1 &&
          item.value.toLowerCase().indexOf(typed) === -1) return;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip-btn';
      chip.setAttribute('role', 'option');
      chip.setAttribute('data-suggest-value', item.value);
      chip.textContent = item.label;
      if (item.likes) chip.title = 'Picked ' + item.likes + ' time' + (item.likes === 1 ? '' : 's');
      if (mode === 'toggle') chip.setAttribute('aria-pressed',
        chosen.indexOf(item.value.toLowerCase()) >= 0 ? 'true' : 'false');
      if (mode === 'size' && input.max && Number(item.value) > Number(input.max)) {
        chip.disabled = true;
        chip.setAttribute('aria-disabled', 'true');
      }
      list.appendChild(chip);
    });
    wrap.hidden = !list.children.length;
  }
  function apply(wrap, input, value) {
    var mode = wrap.getAttribute('data-suggest-apply') || 'set';
    if (mode === 'submit') {
      input.value = value;
      var form = input.closest('form');
      if (form) form.submit();
      return;
    }
    if (mode === 'append') {
      var current = input.value.trim();
      input.value = current ? current + (/\.$/.test(current) ? ' ' : ', ') + value : value;
    } else if (mode === 'toggle') {
      var list = input.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      var at = -1;
      list.forEach(function (x, i) { if (x.toLowerCase() === value.toLowerCase()) at = i; });
      if (at >= 0) list.splice(at, 1); else list.push(value);
      input.value = list.join(', ');
    } else {
      input.value = value;
    }
    ['input', 'change'].forEach(function (type) {
      if (typeof Event === 'function') input.dispatchEvent(new Event(type, { bubbles: true }));
    });
    input.focus();
  }
  document.querySelectorAll('[data-suggest-target]').forEach(function (wrap) {
    var input = document.getElementById(wrap.getAttribute('data-suggest-target'));
    if (!input) return;
    var mode = wrap.getAttribute('data-suggest-apply') || 'set';
    var picked = false;
    wrap.hidden = true;
    input.addEventListener('input', function () { render(wrap, input); });
    input.addEventListener('change', function () {
      if (picked) { picked = false; return; }
      if (mode === 'toggle') return;
      if (input.value.trim()) { remember(input.value.trim(), false); render(wrap, input); }
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Escape') wrap.hidden = true; });
    input.addEventListener('blur', function () {
      setTimeout(function () { wrap.hidden = true; }, 140);
    });
    wrap.addEventListener('mousedown', function (e) {
      if (e.target.closest('[data-suggest-value]')) e.preventDefault();
    });
    wrap.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-suggest-value]');
      if (!chip || chip.disabled) return;
      var value = chip.getAttribute('data-suggest-value');
      remember(value, true);
      picked = true;
      apply(wrap, input, value);
      render(wrap, input);
    });
  });
})();

// Password-reset helpers: a quiet countdown for the emailed code and a small
// chooser for people who already have a code but want to use their phone.
(function () {
  document.querySelectorAll('[data-auth-timer]').forEach(function (el) {
    var total = parseInt(el.getAttribute('data-auth-timer'), 10);
    var left = total;
    var clock = el.querySelector('.auth-timer-clock');
    if (!clock || !isFinite(left) || left < 0) return;
    var timer = null;
    var waiting = el.hasAttribute('data-auth-timer-wait-start') || el.getAttribute('data-auth-timer-wait-start') === '1';
    function schedule() { if (timer) clearTimeout(timer); timer = setTimeout(paint, 1000); }
    function paint() {
      clock.textContent = Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2);
      el.classList.toggle('is-done', left === 0);
      if (!waiting && left > 0) { left -= 1; schedule(); }
    }
    function start() {
      if (!waiting) return;
      waiting = false;
      left = total;
      paint();
    }
    paint();
    if (waiting) {
      var form = el.closest('form');
      if (form) form.addEventListener('submit', start);
    }
  });

  // Six-digit reset codes and 11-digit phone numbers accept digits only.
  document.querySelectorAll('.code-input').forEach(function (input) {
    function digitsOnly() {
      var clean = input.value.replace(/\D/g, '').slice(0, 6);
      if (input.value !== clean) input.value = clean;
    }
    input.addEventListener('keydown', function (e) {
      if (e.key && e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault();
    });
    input.addEventListener('input', digitsOnly);
    input.addEventListener('paste', function () { setTimeout(digitsOnly, 0); });
  });

  var phone = document.getElementById('reset-phone');
  if (phone) {
    phone.addEventListener('keydown', function (e) {
      if (e.key && e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault();
    });
    phone.addEventListener('input', function () {
      var clean = phone.value.replace(/\D/g, '').slice(0, 11);
      if (phone.value !== clean) phone.value = clean;
    });
    phone.addEventListener('paste', function () { setTimeout(function () {
      var clean = phone.value.replace(/\D/g, '').slice(0, 11);
      if (phone.value !== clean) phone.value = clean;
    }, 0); });
  }

  // Strict visible 60-second resend cooldown; backend also enforces it.
  document.querySelectorAll('[data-resend-form]').forEach(function (form) {
    var btn = form.querySelector('[data-resend-button]');
    if (!btn) return;
    var seconds = parseInt(form.getAttribute('data-resend-seconds'), 10) || 60;
    var label = btn.textContent || 'Resend Code';
    btn.disabled = true; btn.textContent = 'Resend code in ' + seconds + 's...';
    var tick = setInterval(function () {
      seconds -= 1;
      if (seconds > 0) { btn.textContent = 'Resend code in ' + seconds + 's...'; return; }
      clearInterval(tick); btn.disabled = false; btn.textContent = 'Resend Code';
    }, 1000);
  });

  var chooser = document.getElementById('codeChoiceDialog');
  var opener = document.querySelector('[data-code-choice]');
  if (!chooser || !opener || !chooser.showModal) return;
  opener.addEventListener('click', function (e) {
    e.preventDefault();
    chooser.showModal();
  });
  chooser.addEventListener('click', function (e) {
    if (e.target === chooser) chooser.close();
  });
})();

/* Copy-to-clipboard fallback for contact links (tel:/mailto:/Facebook).
   Primary click still runs the native action; Right-click or Ctrl/Cmd-click
   copies the value. Shows a small toast/tooltip. */
(function () {
  function flash(msg) {
    var t = document.getElementById('lzCopyToast');
    if (!t) { t = document.createElement('div'); t.id = 'lzCopyToast'; t.className = 'lz-copy-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._timer); t._timer = setTimeout(function () { t.classList.remove('on'); }, 1400);
  }
  function copy(text) {
    text = (text || '').trim();
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { flash('Copied'); }).catch(function () { legacyCopy(text); });
    } else { legacyCopy(text); }
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); flash('Copied'); } catch (e) { flash(text); }
    ta.remove();
  }
  document.addEventListener('contextmenu', function (e) {
    var a = e.target.closest && e.target.closest('a[data-copy]');
    if (!a) return;
    e.preventDefault(); copy(a.getAttribute('data-copy') || a.textContent.trim());
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-copy]');
    if (!a) return;
    /* Ctrl/Cmd-click copies instead of opening */
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); copy(a.getAttribute('data-copy') || a.textContent.trim()); }
  });

  /* ---- Guest menu: glassmorphism for ALL buttons; skip already-glassmorphic. ---- */
  function applyGuestGlassButtons() {
    if (!document.body || !document.body.classList.contains('guest')) return;
    var sel = 'button, .btn, a.btn, .icon-btn, .g-link, .cal-btn, .home-action, .home-action-primary, .nav-btn, .stay-actions a, .track-btn, .contact-btn, [data-track], [data-contact], .btn-primary, .btn-ghost, .btn-block';
    document.querySelectorAll(sel).forEach(function (btn) {
      if (btn.classList.contains('guest-glass-btn')) return;
      if (/glass/i.test(btn.className)) return; /* already glassmorphic: don't touch */
      var cs;
      try { cs = getComputedStyle(btn); } catch (e) { cs = null; }
      var back = '';
      if (cs) {
        back = cs.backdropFilter || cs.webkitBackdropFilter || cs.getPropertyValue('-webkit-backdrop-filter') || '';
        if (cs.backdropFilter === 'none' && (cs.webkitBackdropFilter === 'none' || !cs.webkitBackdropFilter)) back = '';
      }
      if (back && back !== 'none') return; /* already glassmorphic: don't touch */
      btn.classList.add('guest-glass-btn');
    });
  }
  applyGuestGlassButtons();
})();

/* Maintenance report rows: an edit icon next to the badges toggles the
   "update this report" panel inside the same report. */
(function () {
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-maint-edit]') : null;
    if (!btn) return;
    var id = btn.getAttribute('aria-controls');
    var panel = id ? document.getElementById(id) : null;
    if (!panel) return;
    var open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('is-active', open);
  });
})();

// Amount suggestions: show only after the linked money field is typed in.
// They behave like a search: filter as you type, order by how often an amount
// was picked, then by most recent, and never block typing a custom value.
(function () {
  var KEY = 'lazaro_quickpick_history';

  function history() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function store(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }
  function remember(value, picked) {
    if (!value) return;
    var data = history(), row = data[value] || { likes: 0, at: 0 };
    row.likes = (row.likes || 0) + (picked ? 1 : 0);
    row.at = Date.now();
    data[value] = row;
    store(data);
  }
  (function () {
  var FALLBACK = ['100', '500', '1000', '2000', '5000', '8000'];
  function rememberAmount(value, picked) {
    if (/^\d+(\.\d+)?$/.test(value)) remember(value, picked);
  }
  function suggestions(wrap) {
    var data = history();
    var list = (wrap.getAttribute('data-amt-values') || '').split(',').filter(Boolean);
    if (!list.length) list = FALLBACK.slice();
    Object.keys(data).forEach(function (v) { if (list.indexOf(v) === -1) list.push(v); });
    return list.map(function (v) {
      var row = data[v] || { likes: 0, at: 0 };
      return { value: v, likes: row.likes || 0, at: row.at || 0 };
    }).sort(function (a, b) {
      return b.likes - a.likes || b.at - a.at || Number(a.value) - Number(b.value);
    });
  }
  function render(wrap, input) {
    var list = wrap.querySelector('.amt-presets-list');
    if (!list) return;
    var typed = input.value.replace(/[^0-9]/g, '');
    list.innerHTML = '';
    suggestions(wrap).forEach(function (item) {
      if (typed && item.value.indexOf(typed) === -1) return;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('role', 'option');
      chip.setAttribute('data-amt', item.value);
      chip.textContent = '₱' + Number(item.value).toLocaleString('en-PH');
      if (item.likes) chip.title = 'Picked ' + item.likes + ' time' + (item.likes === 1 ? '' : 's');
      list.appendChild(chip);
    });
    wrap.hidden = !list.children.length;
  }
  document.querySelectorAll('[data-amt-target]').forEach(function (wrap) {
    var input = document.getElementById(wrap.getAttribute('data-amt-target'));
    if (!input) return;
    var picked = false;
    wrap.hidden = true;
    input.addEventListener('input', function () { render(wrap, input); });
    input.addEventListener('change', function () {
      if (picked) { picked = false; return; }
      if (input.value.trim()) { rememberAmount(input.value.trim(), false); render(wrap, input); }
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') wrap.hidden = true;
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { wrap.hidden = true; }, 140);
    });
    wrap.addEventListener('mousedown', function (e) {
      if (e.target.closest('[data-amt]')) e.preventDefault();
    });
    wrap.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-amt]');
      if (!chip) return;
      var value = chip.getAttribute('data-amt');
      input.value = value;
      rememberAmount(value, true);
      picked = true;
      render(wrap, input);
      ['input', 'change'].forEach(function (type) {
        if (typeof Event === 'function') input.dispatchEvent(new Event(type, { bubbles: true }));
      });
      input.focus();
    });
  });
})();

// The same search-like treatment for every other quick-pick: maintenance
// searches, rates, description starters, amenities and guest group sizes.
(function () {
  function items(wrap) {
    var values = (wrap.getAttribute('data-suggest-values') || '').split('|').filter(Boolean);
    var labels = (wrap.getAttribute('data-suggest-labels') || '').split('|');
    var data = history();
    return values.map(function (v, i) {
      var row = data[v] || { likes: 0, at: 0 };
      return { value: v, label: labels[i] || v, likes: row.likes || 0, at: row.at || 0 };
    }).sort(function (a, b) {
      return b.likes - a.likes || b.at - a.at || a.label.localeCompare(b.label);
    });
  }
  function render(wrap, input) {
    var list = wrap.querySelector('.amt-presets-list');
    if (!list) return;
    var mode = wrap.getAttribute('data-suggest-apply') || 'set';
    var typed = input.value.trim().toLowerCase();
    var chosen = mode === 'toggle'
      ? input.value.split(',').map(function (s) { return s.trim().toLowerCase(); }) : [];
    list.innerHTML = '';
    items(wrap).forEach(function (item) {
      if (typed && item.label.toLowerCase().indexOf(typed) === -1 &&
          item.value.toLowerCase().indexOf(typed) === -1) return;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip-btn';
      chip.setAttribute('role', 'option');
      chip.setAttribute('data-suggest-value', item.value);
      chip.textContent = item.label;
      if (item.likes) chip.title = 'Picked ' + item.likes + ' time' + (item.likes === 1 ? '' : 's');
      if (mode === 'toggle') chip.setAttribute('aria-pressed',
        chosen.indexOf(item.value.toLowerCase()) >= 0 ? 'true' : 'false');
      if (mode === 'size' && input.max && Number(item.value) > Number(input.max)) {
        chip.disabled = true;
        chip.setAttribute('aria-disabled', 'true');
      }
      list.appendChild(chip);
    });
    wrap.hidden = !list.children.length;
  }
  function apply(wrap, input, value) {
    var mode = wrap.getAttribute('data-suggest-apply') || 'set';
    if (mode === 'submit') {
      input.value = value;
      var form = input.closest('form');
      if (form) form.submit();
      return;
    }
    if (mode === 'append') {
      var current = input.value.trim();
      input.value = current ? current + (/\.$/.test(current) ? ' ' : ', ') + value : value;
    } else if (mode === 'toggle') {
      var list = input.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      var at = -1;
      list.forEach(function (x, i) { if (x.toLowerCase() === value.toLowerCase()) at = i; });
      if (at >= 0) list.splice(at, 1); else list.push(value);
      input.value = list.join(', ');
    } else {
      input.value = value;
    }
    ['input', 'change'].forEach(function (type) {
      if (typeof Event === 'function') input.dispatchEvent(new Event(type, { bubbles: true }));
    });
    input.focus();
  }
  document.querySelectorAll('[data-suggest-target]').forEach(function (wrap) {
    var input = document.getElementById(wrap.getAttribute('data-suggest-target'));
    if (!input) return;
    var mode = wrap.getAttribute('data-suggest-apply') || 'set';
    var picked = false;
    wrap.hidden = true;
    input.addEventListener('input', function () { render(wrap, input); });
    input.addEventListener('change', function () {
      if (picked) { picked = false; return; }
      if (mode === 'toggle') return;
      if (input.value.trim()) { remember(input.value.trim(), false); render(wrap, input); }
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Escape') wrap.hidden = true; });
    input.addEventListener('blur', function () {
      setTimeout(function () { wrap.hidden = true; }, 140);
    });
    wrap.addEventListener('mousedown', function (e) {
      if (e.target.closest('[data-suggest-value]')) e.preventDefault();
    });
    wrap.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-suggest-value]');
      if (!chip || chip.disabled) return;
      var value = chip.getAttribute('data-suggest-value');
      remember(value, true);
      picked = true;
      apply(wrap, input, value);
      render(wrap, input);
    });
  });
})();
})();

// Password-reset helpers: a quiet countdown for the emailed code and a small
// chooser for people who already have a code but want to use their phone.
(function () {
  document.querySelectorAll('[data-auth-timer]').forEach(function (el) {
    var total = parseInt(el.getAttribute('data-auth-timer'), 10);
    var left = total;
    var clock = el.querySelector('.auth-timer-clock');
    if (!clock || !isFinite(left) || left < 0) return;
    var timer = null;
    var waiting = el.hasAttribute('data-auth-timer-wait-start') || el.getAttribute('data-auth-timer-wait-start') === '1';
    function schedule() { if (timer) clearTimeout(timer); timer = setTimeout(paint, 1000); }
    function paint() {
      clock.textContent = Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2);
      el.classList.toggle('is-done', left === 0);
      if (!waiting && left > 0) { left -= 1; schedule(); }
    }
    function start() {
      if (!waiting) return;
      waiting = false;
      left = total;
      paint();
    }
    paint();
    if (waiting) {
      var form = el.closest('form');
      if (form) form.addEventListener('submit', start);
    }
  });

  // Six-digit reset codes and 11-digit phone numbers accept digits only.
  document.querySelectorAll('.code-input').forEach(function (input) {
    function digitsOnly() {
      var clean = input.value.replace(/\D/g, '').slice(0, 6);
      if (input.value !== clean) input.value = clean;
    }
    input.addEventListener('keydown', function (e) {
      if (e.key && e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault();
    });
    input.addEventListener('input', digitsOnly);
    input.addEventListener('paste', function () { setTimeout(digitsOnly, 0); });
  });

  var phone = document.getElementById('reset-phone');
  if (phone) {
    phone.addEventListener('keydown', function (e) {
      if (e.key && e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault();
    });
    phone.addEventListener('input', function () {
      var clean = phone.value.replace(/\D/g, '').slice(0, 11);
      if (phone.value !== clean) phone.value = clean;
    });
    phone.addEventListener('paste', function () { setTimeout(function () {
      var clean = phone.value.replace(/\D/g, '').slice(0, 11);
      if (phone.value !== clean) phone.value = clean;
    }, 0); });
  }

  // Strict visible 60-second resend cooldown; backend also enforces it.
  document.querySelectorAll('[data-resend-form]').forEach(function (form) {
    var btn = form.querySelector('[data-resend-button]');
    if (!btn) return;
    var seconds = parseInt(form.getAttribute('data-resend-seconds'), 10) || 60;
    var label = btn.textContent || 'Resend Code';
    btn.disabled = true; btn.textContent = 'Resend code in ' + seconds + 's...';
    var tick = setInterval(function () {
      seconds -= 1;
      if (seconds > 0) { btn.textContent = 'Resend code in ' + seconds + 's...'; return; }
      clearInterval(tick); btn.disabled = false; btn.textContent = 'Resend Code';
    }, 1000);
  });

  var chooser = document.getElementById('codeChoiceDialog');
  var opener = document.querySelector('[data-code-choice]');
  if (!chooser || !opener || !chooser.showModal) return;
  opener.addEventListener('click', function (e) {
    e.preventDefault();
    chooser.showModal();
  });
  chooser.addEventListener('click', function (e) {
    if (e.target === chooser) chooser.close();
  });
})();

/* Copy-to-clipboard fallback for contact links (tel:/mailto:/Facebook).
   Primary click still runs the native action; Right-click or Ctrl/Cmd-click
   copies the value. Shows a small toast/tooltip. */
(function () {
  function flash(msg) {
    var t = document.getElementById('lzCopyToast');
    if (!t) { t = document.createElement('div'); t.id = 'lzCopyToast'; t.className = 'lz-copy-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._timer); t._timer = setTimeout(function () { t.classList.remove('on'); }, 1400);
  }
  function copy(text) {
    text = (text || '').trim();
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { flash('Copied'); }).catch(function () { legacyCopy(text); });
    } else { legacyCopy(text); }
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); flash('Copied'); } catch (e) { flash(text); }
    ta.remove();
  }
  document.addEventListener('contextmenu', function (e) {
    var a = e.target.closest && e.target.closest('a[data-copy]');
    if (!a) return;
    e.preventDefault(); copy(a.getAttribute('data-copy') || a.textContent.trim());
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-copy]');
    if (!a) return;
    /* Ctrl/Cmd-click copies instead of opening */
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); copy(a.getAttribute('data-copy') || a.textContent.trim()); }
  });
})();

/* "Show All" on the Maintenance Reports panel opens a popup listing every
   maintenance report. Close via the button, backdrop, or Escape. */
(function () {
  document.addEventListener('click', function (e) {
    var openBtn = e.target && e.target.closest ? e.target.closest('[data-maint-showall]') : null;
    if (openBtn) {
      var id = openBtn.getAttribute('aria-controls');
      var dlg = id ? document.getElementById(id) : null;
      if (dlg) { if (dlg.showModal) { dlg.showModal(); } else { dlg.hidden = false; dlg.setAttribute('open', ''); } }
      return;
    }
    var closeBtn = e.target && e.target.closest ? e.target.closest('[data-maint-showall-close]') : null;
    if (closeBtn) {
      var c = closeBtn.closest('dialog');
      if (c) { if (c.close) { c.close(); } else { c.hidden = true; c.removeAttribute('open'); } }
      return;
    }
  });
  document.addEventListener('click', function (e) {
    var d = e.target;
    if (d && d.tagName === 'DIALOG' && d.classList && d.classList.contains('maint-showall-dialog')) {
      if (d.close) { d.close(); } else { d.hidden = true; d.removeAttribute('open'); }
    }
  });
})();
