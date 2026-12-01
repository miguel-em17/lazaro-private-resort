/* Lazaro · quick finder (Part 1)
   Cmd+K / Ctrl+K spotlight for the guest site and the owner/staff workspace:
   jump to any module, open a booking or receipt, search rooms on this page,
   or fire a quick action. Data comes from #lzFinderData in the layout. */
(function () {
  'use strict';

  var LZ = window.LZ = window.LZ || {};
  var dataEl = document.getElementById('lzFinderData');
  if (!dataEl) return;

  var items = [];
  try { items = JSON.parse(dataEl.textContent || '[]') || []; } catch (e) { items = []; }
  if (!Array.isArray(items) || !items.length) return;

  var ICON_SEARCH = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';

  var root = null, input = null, list = null, isOpen = false, results = [], cursor = 0, lastFocus = null;

  function node(html) {
    var t = document.createElement('template');
    t.innerHTML = String(html).trim();
    return t.content.firstElementChild;
  }

  function build() {
    if (root) return root;
    root = node(
      '<div class="lz-finder" aria-hidden="true">' +
        '<div class="lz-finder-scrim" data-lz-finder-close></div>' +
        '<div class="lz-finder-panel" role="dialog" aria-modal="true" aria-label="Quick finder">' +
          '<div class="lz-finder-bar">' + ICON_SEARCH +
            '<input class="lz-finder-input" type="text" role="combobox" aria-expanded="true"' +
            ' aria-controls="lzFinderList" aria-autocomplete="list" autocomplete="off" spellcheck="false"' +
            ' placeholder="Search modules, bookings, rooms or actions…">' +
            '<span class="lz-kbd">Esc</span>' +
          '</div>' +
          '<div class="lz-finder-list" id="lzFinderList" role="listbox" aria-label="Results"></div>' +
          '<div class="lz-finder-foot">' +
            '<span><span class="lz-kbd">↑</span><span class="lz-kbd">↓</span> move</span>' +
            '<span><span class="lz-kbd">↵</span> open</span>' +
            '<span class="lz-spacer"></span>' +
            '<span><span class="lz-kbd">⌘</span><span class="lz-kbd">K</span> anywhere</span>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
    document.body.appendChild(root);
    input = root.querySelector('.lz-finder-input');
    list = root.querySelector('.lz-finder-list');

    root.addEventListener('click', function (e) {
      if (e.target.closest('[data-lz-finder-close]')) { close(); return; }
      var item = e.target.closest('[data-lz-index]');
      if (item) activate(Number(item.getAttribute('data-lz-index')));
    });
    root.addEventListener('mousemove', function (e) {
      var item = e.target.closest('[data-lz-index]');
      if (!item) return;
      var idx = Number(item.getAttribute('data-lz-index'));
      if (idx !== cursor) select(idx, false);
    });
    input.addEventListener('input', function () { render(input.value); });
    input.addEventListener('keydown', onKey);
    return root;
  }

  /* ---- matching ---------------------------------------------------------- */

  function normalise(value) { return String(value || '').toLowerCase(); }

  function score(query, text) {
    if (!query) return 0;
    var q = normalise(query), t = normalise(text);
    if (!q) return 0;
    var direct = t.indexOf(q);
    if (direct > -1) return 1000 - direct * 2 - (t.length - q.length);
    /* subsequence: every query character in order */
    var qi = 0, hits = 0, streak = 0, best = 0;
    for (var i = 0; i < t.length && qi < q.length; i++) {
      if (t.charAt(i) === q.charAt(qi)) {
        qi++; hits++;
        streak++;
        if (streak > best) best = streak;
        if (i === 0 || t.charAt(i - 1) === ' ') hits += 3;
      } else {
        streak = 0;
      }
    }
    if (qi < q.length) return -1;
    return 200 + hits * 4 + best * 6 - (t.length - q.length);
  }

  function pageItems() {
    var main = document.getElementById('main') || document.querySelector('main');
    if (!main) return [];
    var out = [], seen = {};
    main.querySelectorAll('a[href]').forEach(function (a) {
      var label = (a.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label || label.length > 70) return;
      if (a.getAttribute('href').charAt(0) === '#') return;
      var key = a.getAttribute('href') + '|' + label;
      if (seen[key]) return;
      seen[key] = 1;
      out.push({
        label: label,
        hint: a.getAttribute('title') || 'On this page',
        group: 'On this page',
        href: a.getAttribute('href')
      });
    });
    return out.slice(0, 14);
  }

  function candidates() {
    var all = items.slice();
    if (!input || !input.value.trim()) return all;
    return all.concat(pageItems());
  }

  function search(query) {
    var pool = candidates();
    var scored = [];
    pool.forEach(function (item, i) {
      var hay = [item.label, item.hint, item.keys].filter(Boolean).join(' ');
      var s = score(query, hay);
      if (s < 0) return;
      if (!query) s = 1000 - i;
      scored.push({ item: item, score: s });
    });
    scored.sort(function (a, b) { return b.score - a.score; });

    var groups = [];
    var byName = {};
    scored.slice(0, 24).forEach(function (row) {
      var name = row.item.group || 'Results';
      if (!byName[name]) { byName[name] = { name: name, rows: [], best: row.score }; groups.push(byName[name]); }
      if (row.score > byName[name].best) byName[name].best = row.score;
      byName[name].rows.push(row.item);
    });
    return groups;
  }

  /* ---- rendering --------------------------------------------------------- */

  var GROUP_ORDER = ['Quick actions', 'Go to', 'On this page', 'Results'];

  function render(query) {
    var groups = search(query);
    /* Merge split groups back together so a module never appears twice. */
    var merged = [], index = {};
    groups.forEach(function (group) {
      if (!index[group.name]) {
        index[group.name] = { name: group.name, rows: [], best: group.best };
        merged.push(index[group.name]);
      }
      index[group.name].rows = index[group.name].rows.concat(group.rows);
      if (group.best > index[group.name].best) index[group.name].best = group.best;
    });
    merged.sort(function (a, b) {
      /* While typing, the best match wins outright; the empty state keeps the
         familiar Quick actions → Go to → On this page order. */
      if (query) return (b.best || 0) - (a.best || 0);
      var ai = GROUP_ORDER.indexOf(a.name), bi = GROUP_ORDER.indexOf(b.name);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

    results = [];
    while (list.firstChild) list.removeChild(list.firstChild);

    if (!merged.length) {
      list.appendChild(node('<div class="lz-finder-empty">Nothing matches “' + escapeHtml(query) + '”. Try a module name, a guest, or a room.</div>'));
      input.setAttribute('aria-activedescendant', '');
      return;
    }

    merged.forEach(function (group) {
      var head = node('<div class="lz-finder-group"></div>');
      head.textContent = group.name;
      list.appendChild(head);
      group.rows.forEach(function (item) {
        var idx = results.length;
        results.push(item);
        var initials = (item.label.match(/\b\w/g) || ['•']).slice(0, 2).join('').toUpperCase();
        var row = node(
          '<button type="button" class="lz-finder-item" role="option" aria-selected="false" data-lz-index="' + idx + '" id="lzFinderOpt' + idx + '">' +
            '<span class="lz-finder-dot" aria-hidden="true">' + escapeHtml(initials) + '</span>' +
            '<span class="lz-finder-txt"><span class="lz-finder-title"></span><span class="lz-finder-hint"></span></span>' +
            '<span class="lz-finder-go" aria-hidden="true">↵</span>' +
          '</button>'
        );
        row.querySelector('.lz-finder-title').textContent = item.label;
        row.querySelector('.lz-finder-hint').textContent = item.hint || (item.action ? 'Quick action' : '');
        list.appendChild(row);
      });
    });

    cursor = 0;
    select(0, false);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function select(idx, scroll) {
    var rows = list.querySelectorAll('.lz-finder-item');
    if (!rows.length) return;
    cursor = Math.max(0, Math.min(idx, rows.length - 1));
    rows.forEach(function (row, i) {
      row.setAttribute('aria-selected', String(i === cursor));
    });
    var active = rows[cursor];
    input.setAttribute('aria-activedescendant', active.id);
    if (scroll !== false) {
      var top = active.offsetTop, bottom = top + active.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top - 6;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 6;
    }
  }

  function activate(idx) {
    var item = results[idx];
    if (!item) return;
    if (item.action) {
      close();
      var action = LZ.actions && LZ.actions[item.action];
      if (action && typeof action.run === 'function') action.run();
      return;
    }
    if (item.dialog) {
      close();
      var dialog = document.getElementById(item.dialog);
      if (dialog && dialog.showModal) dialog.showModal();
      return;
    }
    if (item.href) {
      close();
      location.assign(item.href);
    }
  }

  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); select(cursor + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(cursor - 1); }
    else if (e.key === 'Home') { e.preventDefault(); select(0); }
    else if (e.key === 'End') { e.preventDefault(); select(results.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); activate(cursor); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') {
      /* Keep focus inside the palette while it is open. */
      var focusables = root.querySelectorAll('input, button');
      if (!focusables.length) return;
      e.preventDefault();
      input.focus();
    }
  }

  /* ---- open / close ------------------------------------------------------ */

  function open(prefill) {
    build();
    lastFocus = document.activeElement;
    isOpen = true;
    root.classList.add('is-open');
    root.setAttribute('aria-hidden', 'false');
    input.value = typeof prefill === 'string' ? prefill : '';
    render(input.value);
    setTimeout(function () { input.focus({ preventScroll: true }); input.select(); }, 10);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    root.classList.remove('is-open');
    root.setAttribute('aria-hidden', 'true');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  function toggle() { if (isOpen) close(); else open(); }

  LZ.finder = { open: open, close: close, toggle: toggle, isOpen: function () { return isOpen; } };

  document.addEventListener('keydown', function (e) {
    if (!isOpen) return;
    /* Escape closes the palette wherever focus happens to be. */
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }, true);

  document.addEventListener('keydown', function (e) {
    var key = (e.key || '').toLowerCase();
    if (key === 'k' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    }
  }, true);

  document.addEventListener('click', function (e) {
    var trigger = e.target.closest && e.target.closest('[data-lz-finder]');
    if (!trigger) return;
    e.preventDefault();
    open(trigger.getAttribute('data-lz-finder') || '');
  }, true);

  /* Placeholder text adapts to the shell. */
  document.addEventListener('DOMContentLoaded', function () {
    if (document.body.classList.contains('guest')) {
      build();
      input.setAttribute('placeholder', 'Search stays, pages or actions…');
    }
  }, { once: true });
})();
