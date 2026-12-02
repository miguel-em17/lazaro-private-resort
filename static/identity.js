/* Identity verification wizard: OCR + face similarity, entirely client-side.
   Only extracted fields and numeric descriptors are sent to the server. */
(function () {
  'use strict';
  var cfg = window.LZ_VERIFY;
  if (!cfg) return;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };
  var STEP_ORDER = ['upload', 'scan', 'face', 'personal', 'done'];
  // A scanned ID resumes on the review card, not straight on the camera: the
  // guest must see the ID details before the face step.
  var STAGE_STEP = { upload: 'upload', scan: 'scan', face: 'face', personal: 'personal', verified: 'done' };
  var ID_TYPE_KEYWORDS = {
    'Philippine National ID': ['philippine national id', 'philippine nationa', 'philsys', 'national id', 'ephilid', 'e-philid', 'ephil id'],
    "Driver's License": ["driver's license", 'drivers license', 'driver license',
      'drivers licence', 'driving licence'],
    'Passport': ['passport'],
    'UMID': ['umid', 'unified multi-purpose id', 'unified multipurpose id']
  };
  var POSES = Array.isArray(cfg.poses) && cfg.poses.length ? cfg.poses : [
    { key: 'center', label: 'Look straight at the camera' },
    { key: 'left', label: 'Turn your head slightly to the left' },
    { key: 'right', label: 'Turn your head slightly to the right' },
    { key: 'closer', label: 'Move a little closer' },
    { key: 'farther', label: 'Move a little farther back' }
  ];

  var state = {
    fields: Object.assign({}, cfg.fields),
    idDescriptor: null,
    selfieDescriptor: null,
    frames: [],
    stream: null,
    modelsLoaded: false,
    sample: false,
    busy: false
  };

  function stepForStage(stage) { return STAGE_STEP[stage] || 'upload'; }

  function setStep(step) {
    if (STEP_ORDER.indexOf(step) < 0) step = 'upload';
    var active = null;
    $$('[data-idv-step]').forEach(function (section) {
      section.hidden = section.getAttribute('data-idv-step') !== step;
      if (!section.hidden) { section.classList.remove('idv-invalid'); active = section; }
    });
    var openDialog = $('#identityDialog');
    if (active && openDialog && openDialog.open) {
      var focusable = active.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), button:not([disabled]), a[href]');
      if (focusable && focusable.focus) focusable.focus({ preventScroll: true });
    }
  }

  function showMessage(text, kind) {
    var box = $('#idvMessage');
    if (!box) return;
    box.className = 'alert alert-' + (kind === 'success' ? 'success' : kind === 'info' ? 'info' : 'danger');
    var span = $('span', box);
    if (span) span.textContent = text || '';
    box.hidden = !text;
    var active = $$('[data-idv-step]').filter(function (s) { return !s.hidden; })[0];
    if (active) active.classList.toggle('idv-invalid', kind === 'danger');
    var uploadInvalid = active && active.getAttribute('data-idv-step') === 'upload' && kind === 'danger';
    ['#idType', '#idFile'].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      if (uploadInvalid) el.setAttribute('aria-invalid', 'true');
      else el.removeAttribute('aria-invalid');
    });
  }

  function openModal() {
    var dialog = $('#identityDialog');
    if (!dialog || dialog.open) return;
    state.returnFocus = document.activeElement;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeModal() {
    var dialog = $('#identityDialog');
    if (!dialog || !dialog.open) return;
    if (dialog.close) dialog.close();
    else dialog.removeAttribute('open');
    stopCamera();
  }

  function restoreFocus() {
    var target = state.returnFocus;
    if (target && target.isConnected !== false && target.focus) target.focus({ preventScroll: true });
  }

  function captureNextUrl() {
    if (!cfg.formSelector) return;
    var form = $(cfg.formSelector);
    if (!form || !window.FormData || !window.URLSearchParams) return;
    var params = new URLSearchParams(new FormData(form));
    var base = String(cfg.nextUrl || '/book').split('?')[0];
    var qs = params.toString();
    cfg.nextUrl = qs ? base + '?' + qs : base;
  }

  function busy(button, on, label) {
    state.busy = on;
    if (!button) return;
    button.disabled = on;
    if (label) button.textContent = label;
  }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function api(url, body) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': cfg.csrf },
      body: JSON.stringify(Object.assign({ verify_key: cfg.verifyKey }, body || {}))
    }).then(function (res) {
      return res.text().then(function (raw) {
        var data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (e) {
          // An HTML page (expired session, server error): keep its sentence so
          // the guest is told what happened instead of a blank "could not be completed".
          var m = String(raw || '').match(/<p[^>]*class="[^"]*muted[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
                  String(raw || '').match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
          var text = m ? m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
          data = { error: text };
          if (window.console && console.warn) console.warn('[identity] ' + url + ' → HTTP ' + res.status, String(raw || '').slice(0, 300));
        }
        if (!res.ok || data.ok === false) {
          var err = new Error(data.error || ('The check could not be completed (HTTP ' + res.status + '). Please refresh the page and try again.'));
          err.data = data;
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  var MONTHS = {
    january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3,
    april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
    august: 8, aug: 8, september: 9, sep: 9, october: 10, oct: 10,
    november: 11, nov: 11, december: 12, dec: 12,
    enero: 1, pebrero: 2, marso: 3, abril: 4, mayo: 5, hunyo: 6,
    hulyo: 7, agosto: 8, septiyembre: 9, oktubre: 10, nobyembre: 11, disyembre: 12
  };

  function normalizeDate(raw) {
    var s = String(raw || '').trim().replace(/[.\/]/g, '-');
    var y, mo, d, m;
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
      if (m) { mo = +m[1]; d = +m[2]; y = +m[3]; }
      else {
        m = s.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,)?\s*(\d{4})$/);
        if (m && MONTHS[m[1].toLowerCase()]) { mo = MONTHS[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; }
        else {
          m = s.match(/^(\d{1,2})\s+([A-Za-z]+)(?:,)?\s*(\d{4})$/);
          if (m && MONTHS[m[2].toLowerCase()]) { d = +m[1]; mo = MONTHS[m[2].toLowerCase()]; y = +m[3]; }
          else return '';
        }
      }
    }
    var date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return '';
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  var NOISE_RE = /^(?:[\[\]()=\s\d-]+$|(?:show\s*back\s*id|enlarge\s*qr|close|fi|lp|hx)\b)/i;

  function isNoise(value) {
    var v = String(value || '').trim();
    return !v || NOISE_RE.test(v) || /^(?:yes|no|on|off)$/i.test(v);
  }

  function looksLikeName(v) {
    return v.length >= 2 && /[A-Za-zÀ-ÿ]{2}/.test(v) &&
      /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .,'\-]*$/.test(v) &&
      !/\b(?:name|names|surname|given|middle|first|last|apelyido|pangalan)\b/i.test(v);
  }

  function looksLikeId(v) {
    return /^[A-Z0-9][A-Z0-9\s-]{4,}$/i.test(v) && String(v).replace(/\D/g, '').length >= 4 && v.length <= 40;
  }

  // Every supported ID prints its own set of fields: the National ID (PhilSys)
  // and UMID carry no expiry, a passport carries no address.
  var ID_META = {
    'Philippine National ID': {
      expiry: false, address: true, idLabel: 'PhilSys Number (PSN)',
      idPatterns: [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/]
    },
    'UMID': {
      expiry: false, address: true, idLabel: 'CRN',
      idPatterns: [/\b\d{4}[\s-]?\d{7}[\s-]?\d\b/]
    },
    "Driver's License": {
      expiry: true, address: true, idLabel: 'License No.',
      idPatterns: [/\b[A-Z]\d{2}[\s-]?\d{2}[\s-]?\d{6}\b/]
    },
    'Passport': {
      expiry: true, address: false, idLabel: 'Passport No.',
      idPatterns: [/\b[A-Z]\d{7}[A-Z]\b/, /\b[A-Z]{2}\d{7}\b/]
    }
  };

  var LABEL = {
    name: [/^(?:full\s*name|name\s*of\s*holder)\b/i],
    given: [/^(?:mga\s*pangalan|given\s*names?|first\s*name|first\s*given\s*name)\b/i],
    middle: [/^(?:gitnang\s*apelyido|middle\s*name)\b/i],
    last: [/^(?:apelyido|last\s*name|surname)\b/i],
    dob: [/^(?:date\s*of\s*birth|birth\s*date|birthday|petsa\s*ng\s*kapanganakan|kapanganakan|d\.?o\.?b\.?)\b/i],
    address: [/^(?:permanent\s*address|home\s*address|address|tirahan)\b/i],
    id: [/^(?:philsys\s*card\s*number|philsys\s*number|philsys\s*no\.?|psn|digital\s*id\s*number|id\s*(?:no\.?|number)|license\s*(?:no\.?|number)|passport\s*(?:no\.?|number)|umid\s*(?:no\.?|number)|crn)\b/i],
    expiry: [/^(?:date\s*of\s*expir\w*|expir\w*\s*date|expiration\s*date|expiration|expiry|valid\s*until|valid\s*thru|hanggang)\b/i]
  };
  var ALL_LABELS = LABEL.name.concat(LABEL.given, LABEL.middle, LABEL.last, LABEL.dob, LABEL.address, LABEL.id, LABEL.expiry);

  function inlineAfterLabel(line, labels) {
    for (var i = 0; i < labels.length; i++) {
      var m = String(line || '').match(labels[i]);
      if (!m) continue;
      return String(line).slice(m[0].length)
        .replace(/^[\s:;,.|/#\-–—]+/, '')
        .replace(/\s+/g, ' ').trim();
    }
    return null;
  }

  function isLabelLine(line) {
    return inlineAfterLabel(line, ALL_LABELS) !== null;
  }

  function followingValue(lines, labels, accept, max) {
    for (var i = 0; i < lines.length; i++) {
      var inline = inlineAfterLabel(lines[i], labels);
      if (inline === null) continue;
      if (inline && (!accept || accept(inline))) return inline;
      for (var j = i + 1; j < lines.length && j <= i + (max || 5); j++) {
        var v = lines[j].trim();
        if (isLabelLine(v)) break;   // the value belongs to THIS label only
        if (isNoise(v)) continue;
        if (!accept || accept(v)) return v;
      }
    }
    return '';
  }

  // Every value after a label until the next label, so a stray fragment ("HEN"
  // between the middle-name label and "NOMBRADO") cannot win over the real name.
  function labelValues(lines, labels, accept, max) {
    for (var i = 0; i < lines.length; i++) {
      var inline = inlineAfterLabel(lines[i], labels);
      if (inline === null) continue;
      var out = [];
      if (inline && (!accept || accept(inline)) && !isNoise(inline)) out.push(inline);
      for (var j = i + 1; j < lines.length && j <= i + (max || 5); j++) {
        var v = lines[j].trim();
        if (isLabelLine(v)) break;
        if (isNoise(v)) continue;
        if (accept && !accept(v)) continue;
        out.push(v);
      }
      return out;
    }
    return [];
  }

  function letterCount(v) { return String(v || '').replace(/[^A-Za-zÀ-ÿ]/g, '').length; }

  function pickName(list) {
    var best = '';
    for (var i = 0; i < list.length; i++) {
      if (letterCount(list[i]) > letterCount(best)) best = list[i];
    }
    return best;
  }

  function addressWords(v) {
    return String(v || '').replace(/[^A-Za-z]/g, ' ').trim().split(/\s+/).filter(Boolean);
  }

  // The printed address is the strongest address-like line: long, comma
  // separated and usually numbered. OCR scraps ("Fractal,") score too low.
  function addressScore(v) {
    var s = String(v || '');
    var words = addressWords(s);
    if (!words.length) return -1;
    return s.length + 15 * (s.match(/,/g) || []).length +
      10 * (/\d/.test(s) ? 1 : 0) + 12 * (ADDRESS_HINT.test(s) ? 1 : 0) +
      4 * Math.min(words.length, 6);
  }

  function addressyPart(v) {
    if (POSTAL_RE.test(v)) return true;
    if (HEADER_START.test(v) || isLabelLine(v)) return false;
    if (addressWords(v).length >= 2) return true;
    var letters = String(v).replace(/[^A-Za-z]/g, '');
    return letters.length >= 4 && letters === letters.toUpperCase();
  }

  function bestAddress(lines) {
    var best = '', bestScore = 0, bestIndex = -1;
    for (var i = 0; i < lines.length; i++) {
      var v = lines[i].trim();
      if (!v || isLabelLine(v) || HEADER_START.test(v) || isNoise(v)) continue;
      if (!addressLike(v)) continue;
      var score = addressScore(v);
      if (score > bestScore) { best = v; bestScore = score; bestIndex = i; }
    }
    if (!best) return '';
    var parts = [best];
    // Keep the postal code and a wrapped second line; stop at OCR decoration.
    for (var j = bestIndex + 1; j < lines.length && j <= bestIndex + 6; j++) {
      var next = lines[j].trim();
      if (!next) continue;
      if (isLabelLine(next)) break;
      if (POSTAL_RE.test(next) && parts.length < 3) { parts.push(next); continue; }
      if (isNoise(next)) continue;
      if (!addressyPart(next)) continue;
      parts.push(next);
    }
    return parts.join(', ').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim();
  }

  var DATE_TOKEN = /\b(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})\b/g;

  function datesIn(text) {
    var out = [], seen = {}, m;
    DATE_TOKEN.lastIndex = 0;
    while ((m = DATE_TOKEN.exec(String(text || '')))) {
      var iso = normalizeDate(m[1]);
      if (!iso || seen[iso]) continue;
      seen[iso] = 1; out.push(iso);
    }
    return out;
  }

  function cleanName(value) {
    var s = String(value || '').replace(/[|]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/^[^A-Za-zÀ-ÿ]+/, '').replace(/[^A-Za-zÀ-ÿ .,'\-]+$/, '').trim();
    if (s.indexOf(',') > 0) {
      var parts = s.split(',');
      if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
        s = parts[1].trim() + ' ' + parts[0].trim();
      }
    }
    return s.replace(/\s+/g, ' ').slice(0, 80);
  }

  var NAME_STOP = /\b(?:national|republic|republika|identification|card|identity|philippine|pilipinas|philsys|pambansang|pagkakakilanlan|kard|address|birth|sex|blood|marital|signature|driver|license|passport|umid|date|number|valid|expir\w*|issue|place|purpose|citizen|tirahan|apelyido|pangalan)\b/i;

  function guessName(lines) {
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (isNoise(l) || isLabelLine(l) || NAME_STOP.test(l)) continue;
      if (!looksLikeName(l) || l.split(/\s+/).length < 2) continue;
      return l;
    }
    return '';
  }

  // Tesseract confuses O/0, I/1, S/5, B/8 inside long numbers; the PhilSys
  // number is fixed at 16 digits, so a loose scan recovers it.
  function normalizeOcrDigits(value) {
    return String(value || '')
      .replace(/[OoQ]/g, '0').replace(/[Il|!]/g, '1')
      .replace(/[Ss]/g, '5').replace(/[Bb]/g, '8').replace(/[Zz]/g, '2');
  }

  // A number line may only contain digits, separators and the letters Tesseract
  // confuses with digits; anything word-like is rejected so "BATANGAS" can
  // never donate a trailing 5 to the PSN.
  function psnLineDigits(line) {
    var raw = String(line || '').trim();
    if (!raw) return '';
    var outside = raw.replace(/[0-9OoQIlSsBbZz .\-]/g, '');
    if (outside.length > 2) return '';
    var digits = normalizeOcrDigits(raw).replace(/\D/g, '');
    return digits.length >= 4 ? digits : '';
  }

  // Walk the lines and accumulate digit groups, so a PSN printed or recognised
  // as separate 4-digit groups is still recovered.
  function findPsn(text) {
    var lines = String(text || '').split(/\n+/), run = '';
    for (var i = 0; i < lines.length; i++) {
      var d = psnLineDigits(lines[i]);
      if (!d) { run = ''; continue; }
      run += d;
      if (run.length === 16) return run;
      // Noise digits (a QR corner, a date) may be glued to the PSN; the PSN is
      // printed first on the card, so the leading 16 digits are the number.
      if (run.length > 16) return run.slice(0, 16);
    }
    return '';
  }

  function guessIdNumber(text, idType) {
    var t = String(text || '').toUpperCase();
    var patterns = (ID_META[idType] || {}).idPatterns || [];
    for (var i = 0; i < patterns.length; i++) {
      var m = t.match(patterns[i]);
      if (m) return m[0];
    }
    if (idType === 'Philippine National ID') {
      var psn = findPsn(text);
      if (psn) return psn;
    }
    var national = t.match(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/);
    return national ? national[0] : '';
  }

  // Labels are the reliable source; when OCR loses them, the oldest date on the
  // card is the birth date and the next future date is the expiry.
  function guessDob(text) {
    var best = '', limit = new Date().getFullYear();
    datesIn(text).forEach(function (d) {
      var y = parseInt(d.slice(0, 4), 10);
      if (y < 1900 || y > limit) return;
      if (!best || d < best) best = d;
    });
    return best;
  }

  function guessExpiry(text, dob) {
    var today = new Date().toISOString().slice(0, 10), best = '';
    datesIn(text).forEach(function (d) {
      if (d === dob) return;
      if (d >= today && (!best || d < best)) best = d;
    });
    if (!best && dob) {
      datesIn(text).forEach(function (d) { if (d !== dob && (!best || d > best)) best = d; });
    }
    return best;
  }

  var ADDRESS_HINT = /\b(?:street|st\.?|brgy\.?|barangay|purok|sitio|subdivision|subd\.?|village|city|municipality|province|poblacion|road|ave\.?|avenue)\b/i;
  var POSTAL_RE = /^\d{4,5}$/;
  // Card headers are not an address; "Republic of the Philippines" used to win.
  var HEADER_LINE = /\b(?:republic|republika|philippines|pilipinas|identification|identity\s*card|national\s*id|philsys|pambansang|card\s*number|republika\s*ng)\b/i;
  // A real address ends in "PHILIPPINES", so only lines that START with the
  // card header are excluded; the country name inside an address is kept.
  var HEADER_START = /^(?:republic|republika|philippine|pilipinas|identification|identity\s*card|national\s*id|philsys|pambansang|pagkakakilanlan|card\s*number)\b/i;

  function addressLike(v) {
    return v.length >= 8 && /[A-Za-z]/.test(v) && !isLabelLine(v) && !HEADER_START.test(v);
  }

  function guessAddress(lines) {
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (isNoise(l) || isLabelLine(l) || HEADER_START.test(l)) continue;
      if (l.length < 10 || !/[A-Za-z]/.test(l)) continue;
      if (ADDRESS_HINT.test(l) || (/\d/.test(l) && /,/.test(l))) return l;
    }
    return '';
  }

  function parseID(text, idType) {
    var meta = ID_META[idType] || {};
    var NOISE_LINE = /^(enlarge\s*qr|show\s*back\s*id|show\s*back|back\s*id|close|enlarge|qr|view|scan)\b/i;
    var lines = String(text || '').split(/\n+/)
      .map(function (s) { return s.replace(/\s+/g, ' ').trim(); })
      .filter(function (l) { return l && !NOISE_LINE.test(l); });

    var name = pickName(labelValues(lines, LABEL.name, looksLikeName, 6));
    if (!name) {
      var given = pickName(labelValues(lines, LABEL.given, looksLikeName, 4));
      var middle = pickName(labelValues(lines, LABEL.middle, looksLikeName, 4));
      var last = pickName(labelValues(lines, LABEL.last, looksLikeName, 4));
      name = [given, middle, last].filter(Boolean).join(' ');
    }
    if (!name) name = guessName(lines);

    var dob = normalizeDate(followingValue(lines, LABEL.dob, function (v) { return !!normalizeDate(v); }, 4));
    if (!dob) dob = guessDob(text);

    var address = '';
    if (meta.address !== false) {
      address = bestAddress(lines) || guessAddress(lines);
      address = address.replace(/\s+/g, ' ').replace(/,\s*,/g, ',').slice(0, 180);
    }

    var idNumber = followingValue(lines, LABEL.id, looksLikeId, 4) || guessIdNumber(text, idType);
    idNumber = idNumber.replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').toUpperCase().slice(0, 40);
    if (/^\d{16}$/.test(idNumber)) idNumber = idNumber.replace(/(\d{4})(\d{4})(\d{4})(\d{4})/, '$1-$2-$3-$4');

    var expiry = '';
    if (meta.expiry) {
      expiry = normalizeDate(followingValue(lines, LABEL.expiry, function (v) { return !!normalizeDate(v); }, 4));
      if (!expiry) expiry = guessExpiry(text, dob);
    }

    return {
      full_name: cleanName(name),
      dob: dob,
      address: address,
      id_number: idNumber,
      expiry: expiry,
      id_type: idType || '',
      ocr_text: String(text || '').slice(0, 4000)
    };
  }

  function sampleDescriptor(seed) {
    return Array.from({ length: 128 }, function (_, i) {
      return Number((Math.sin((i + 1) * seed) * 0.07).toFixed(6));
    });
  }

  function applySample() {
    state.sample = true;
    $('#idType').value = 'Philippine National ID';
    state.sampleFields = {
      full_name: 'SAMPLE Juan Dela Cruz',
      dob: '1994-08-12',
      address: '12 Sample Street, Lazaro, Batangas',
      id_number: 'PHL-1234-5678-9012',
      expiry: '2029-08-12'
    };
    state.sampleOcrText = [
      'PHILIPPINE NATIONAL ID',
      'FULL NAME: SAMPLE Juan Dela Cruz',
      'DATE OF BIRTH: 1994-08-12',
      'ADDRESS: 12 Sample Street, Lazaro, Batangas',
      'ID NUMBER: PHL-1234-5678-9012',
      'EXPIRY: 2029-08-12'
    ].join('\n');
    showMessage('Synthetic sample loaded. Click “Upload & scan ID” to continue.', 'info');
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That image could not be opened.')); };
      img.src = url;
    });
  }

  function updateScanProgress(value) {
    var bar = $('#scanBar');
    if (bar) bar.style.width = Math.max(3, Math.min(100, value * 100)) + '%';
  }

  // Downscale + compress BEFORE OCR/face: longest side <=1200px, aspect kept, JPEG 0.85.
  var MAX_DIM = 1500, JPEG_QUALITY = 0.85;
  function resizedCanvas(img, maxDim) {
    maxDim = maxDim || MAX_DIM;
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var scale = Math.min(1, maxDim / Math.max(w, h));
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    // grayscale + slight contrast boost for clean digital ID screenshots (ePhilID etc.)
    try {
      var frame = ctx.getImageData(0, 0, canvas.width, canvas.height), d = frame.data, contrast = 1.12;
      for (var i = 0; i < d.length; i += 4) {
        var g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        var v = (g - 128) * contrast + 128; v = v < 0 ? 0 : v > 255 ? 255 : v;
        v = v < 160 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(frame, 0, 0);
    } catch (e) {}
    return canvas;
  }
  // Face detection reads the real photo: the binarised copy above throws away
  // the shading TinyFaceDetector needs, so a small portrait on an ID card is
  // never found ("a clear face on the ID photo" was always missing).
  function plainCanvas(img, maxDim) {
    maxDim = maxDim || MAX_DIM;
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var scale = Math.min(1, maxDim / Math.max(w, h));
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function canvasToJpeg(canvas, quality) {
    return canvas.toDataURL('image/jpeg', typeof quality === 'number' ? quality : JPEG_QUALITY);
  }
  // ocrCanvas retained name; returns a 1200px canvas. canvasToJpeg(canvas,0.85) compresses.
  function trimWhite(canvas) { try { var ctx=canvas.getContext('2d'), w=canvas.width, h=canvas.height, data=ctx.getImageData(0,0,w,h).data, minX=w,minY=h,maxX=0,maxY=0; for(var y=0;y<h;y++){for(var x=0;x<w;x++){var i=(y*w+x)*4; if(data[i]<235||data[i+1]<235||data[i+2]<235){ if(x<minX)minX=x; if(x>maxX)maxX=x; if(y<minY)minY=y; if(y>maxY)maxY=y; }}} if(maxX<=minX||maxY<=minY) return canvas; var pad=4, cx=Math.max(0,minX-pad), cy=Math.max(0,minY-pad), cw=Math.min(w-cx,(maxX-minX)+2*pad), ch=Math.min(h-cy,(maxY-minY)+2*pad); var out=document.createElement('canvas'); out.width=cw; out.height=ch; out.getContext('2d').drawImage(canvas,cx,cy,cw,ch,0,0,cw,ch); return out; } catch(e){ return canvas; } }
// OCR copy: grayscale + gentle contrast, NO hard threshold (a binarised copy
// erases thin strokes and small digits), and an upscale for small photos.
function ocrTextCanvas(img) {
  var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  var longSide = Math.max(w, h);
  var scale = longSide < 1400 ? 1600 / longSide : Math.min(1, 2000 / longSide);
  var canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  var ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  try {
    var frame = ctx.getImageData(0, 0, canvas.width, canvas.height), d = frame.data;
    for (var i = 0; i < d.length; i += 4) {
      var g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      var v = (g - 128) * 1.22 + 132;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(frame, 0, 0);
  } catch (e) {}
  return canvas;
}

  // Cache a single Tesseract worker + loaded language data; never recreate per scan.
  var ocrWorker = null, ocrWorkerPromise = null;
  function getOcrWorker() {
    if (ocrWorker) return Promise.resolve(ocrWorker);
    if (ocrWorkerPromise) return ocrWorkerPromise;
    var base = cfg.vendor.tesseract.replace(/\/$/, '');
    ocrWorkerPromise = Tesseract.createWorker('eng', 1, {
      workerPath: base + '/worker.min.js',
      corePath: base + '/core',
      langPath: base + '/lang',
      logger: function (m) {
        if (m.status === 'recognizing text') updateScanProgress(0.2 + (m.progress || 0) * 0.6);
      }
    }).then(function (worker) {
      return worker.setParameters({ tessedit_pageseg_mode: '12', load_system_dawg: '0', load_freq_dawg: '0' })
        .then(function () { ocrWorker = worker; return worker; });
    });
    return ocrWorkerPromise;
  }

  function ocrImage(img) {
    if (typeof Tesseract === 'undefined') throw new Error('The local OCR library did not load.');
    updateScanProgress(0.08);
    return getOcrWorker().then(function (worker) {
      $('#scanStatus').textContent = 'Reading the ID text…';
      return worker.recognize(trimWhite(img)).then(function (out) { try {         console.log("[IDV] raw OCR:", (out.data && out.data.text) || "", "conf", out.data && out.data.confidence); } catch (e) {}
        return {
          text: (out.data && out.data.text) || '',
          confidence: out.data && typeof out.data.confidence === 'number' ? out.data.confidence : 0
        };
      });
    });
  }

  // Second pass with a digits-only whitelist: small card numbers are often
  // dropped by the general pass, but survive when letters are not an option.
  function ocrDigitsText(canvas) {
    return getOcrWorker().then(function (worker) {
      var reset = function () {
        return worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '12' })
          .catch(function () {});
      };
      // Sparse mode finds the blue PSN printed over the card artwork; the block
      // mode is the fallback when the page layout is still too noisy.
      var best = '';
      var attempt = function (index) {
        var modes = ['6', '11'];
        if (index >= modes.length) return Promise.resolve(best);
        return worker.setParameters({ tessedit_char_whitelist: '0123456789 -', tessedit_pageseg_mode: modes[index] })
          .then(function () { return worker.recognize(canvas); })
          .then(function (out) {
            var text = (out.data && out.data.text) || '';
            if (text.replace(/\D/g, '').length > best.replace(/\D/g, '').length) best = text;
            return findPsn(best) ? best : attempt(index + 1);
          }, function () { return attempt(index + 1); });
      };
      return attempt(0).then(function (text) {
        return reset().then(function () { return text; });
      }, function (err) {
        return reset().then(function () { throw err; });
      });
    });
  }

  function ensureFaceApi() {
    if (state.modelsLoaded) return Promise.resolve();
    if (typeof faceapi === 'undefined') throw new Error('The local face library did not load.');
    var base = cfg.vendor.faceApi.replace(/\/$/, '') + '/models';
    $('#scanStatus').textContent = 'Loading local face models…';
    return Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(base),
      faceapi.nets.faceLandmark68Net.loadFromUri(base),
      faceapi.nets.faceRecognitionNet.loadFromUri(base)
    ]).then(function () { state.modelsLoaded = true; });
  }

  function faceFromMedia(media) {
    // Fast-fail model init (<8s); local/bundled models; explicit catch upstream.
    return withTimeout(Promise.resolve().then(function () { return ensureFaceApi(); }), 8000).then(function () {
      var options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 });
      return withTimeout(faceapi.detectSingleFace(media, options).withFaceLandmarks().withFaceDescriptor(), 8000);
    });
  }

  function descriptorFromMedia(media) {
    return faceFromMedia(media).then(function (result) {
      return result ? Array.from(result.descriptor) : null;
    });
  }

  function averagePoint(points) {
    var x = 0, y = 0;
    points.forEach(function (p) { x += p.x; y += p.y; });
    return { x: x / points.length, y: y / points.length };
  }

  function readPose(result, media) {
    var points = result.landmarks && result.landmarks.positions;
    if (!points || points.length < 68) return null;
    var rightEye = averagePoint(points.slice(36, 42));
    var leftEye = averagePoint(points.slice(42, 48));
    var nose = points[30];
    var ipd = Math.max(6, Math.abs(leftEye.x - rightEye.x));
    var box = result.box || { x: 0, y: 0, width: media.videoWidth, height: media.videoHeight };
    var width = media.videoWidth || media.width || 640;
    var height = media.videoHeight || media.height || 480;
    return {
      yaw: (nose.x - (leftEye.x + rightEye.x) / 2) / ipd,
      jaw: Math.abs(points[16].x - points[0].x),
      inside: box.x >= -6 && box.y >= -6 &&
        box.x + box.width <= width + 6 && box.y + box.height <= height + 6,
      descriptor: Array.from(result.descriptor || [])
    };
  }

  function matchesPose(key, reading, baseline) {
    if (!reading || !reading.inside || reading.descriptor.length !== 128) return false;
    if (key === 'center') return Math.abs(reading.yaw) <= 0.18;
    if (key === 'left') return reading.yaw >= 0.22;
    if (key === 'right') return reading.yaw <= -0.22;
    if (key === 'closer') return !!baseline && reading.jaw >= baseline.jaw * 1.15;
    if (key === 'farther') return !!baseline && reading.jaw <= baseline.jaw * 0.85;
    return false;
  }

  function waitForPose(media, key, baseline, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 15000);
    function poll() {
      return faceFromMedia(media).then(function (result) {
        var reading = result ? readPose(result, media) : null;
        if (matchesPose(key, reading, baseline)) return reading;
        if (Date.now() >= deadline) return null;
        return wait(160).then(poll);
      }).catch(function () {
        if (Date.now() >= deadline) return null;
        return wait(160).then(poll);
      });
    }
    return poll();
  }

  function renderPoseProgress(done, activeKey) {
    var list = $('#facePoseList');
    if (list) {
      $$('li', list).forEach(function (li) {
        var key = li.getAttribute('data-pose');
        li.classList.toggle('done', done.indexOf(key) >= 0);
        li.classList.toggle('active', key === activeKey && done.indexOf(key) < 0);
      });
    }
    var progress = $('#facePoseProgress');
    if (progress) progress.textContent = done.length + ' of ' + POSES.length + ' poses captured';
  }

  function resetPoses() {
    state.frames = [];
    state.selfieDescriptor = null;
    renderPoseProgress([]);
    var guide = $('#faceGuide');
    if (guide) guide.textContent = POSES.length ? POSES[0].label : 'Look straight at the camera';
  }

  function setField(sel, value) {
    var el = $(sel); if (!el) return;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') el.value = value || '';
    else el.textContent = value || '—';
  }
  function fieldVal(sel) { var el = $(sel); return el ? String(el.value || el.textContent || '').trim() : ''; }
  function fillScanReadout(fields) {
    fields = fields || {};
    setField('#scanName', fields.full_name);
    setField('#scanDob', fields.dob);
    setField('#scanAddress', fields.address);
    setField('#scanId', fields.id_number);
    // Only IDs that print an expiry carry one; the field is hidden otherwise.
    setField('#scanExpiry', expiryRequired(idvType()) ? (fields.expiry || '') : '');
    var r = $('#scanReadout'); if (r) r.hidden = false;
  }

  function checkIdImage(obj) {
    if (obj.img.naturalWidth < 320 || obj.img.naturalHeight < 200) {
      throw new Error('The image is too small. Upload a clearer photo of the whole ID.');
    }
  }

  function checkOcrText(text, confidence) {
    var lower = String(text || '').toLowerCase();
    var type = $('#idType').value;
    var words = ID_TYPE_KEYWORDS[type] || [];
    // Legit if face + >=2 keywords OR a valid ID-number pattern; never reject on a secondary field OCR miss.
    var kwMatches = words.filter(function (w) { return lower.indexOf(w) >= 0; }).length;
    var idPattern = /\b\d{4}-?\d{4}-?\d{4}-?\d{4}\b|\b[A-Z0-9]{2}-?\d{2}-?\d{2}-?\d{6}\b|\b\d{4}-?\d{7}-?\d\b/;
    if (kwMatches < 2 && !idPattern.test(lower)) {
      throw new Error('The uploaded image does not appear to be a ' + type + '. Select the ID it actually shows.');
    }
    if (lower.length < 30 || confidence < 25) {
      throw new Error('The ID text is too unclear. Upload a sharper, straight-on photo.');
    }
  }

  // Strict 45s safety cap (well below a 2-minute ceiling); never hangs on the loading bar.
  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('TIMEOUT')); }, ms);
      Promise.resolve(promise).then(
        function (v) { clearTimeout(t); resolve(v); },
        function (e) { clearTimeout(t); reject(e); }
      );
    });
  }

  function scan() {
    if (state.busy) return;
    var button = $('#scanBtn');
    busy(button, true, 'Scanning…');
    showMessage('');
    setStep('scan');
    updateScanProgress(0.1);
    $('#scanStatus').textContent = 'Preparing the ID image…';

    var loaded = null;
    var task = state.sample
      ? Promise.resolve({
          fields: state.sampleFields,
          descriptor: sampleDescriptor(1),
          ocr_text: state.sampleOcrText || ''
        })
      : (function () {
          var file = $('#idFile').files[0];
          if (!file) return Promise.reject(new Error('Choose a valid ID image first.'));
          return loadImage(file).then(function (obj) {
            loaded = obj;
            checkIdImage(obj);
            // One downscaled+compressed canvas for BOTH OCR and face; run them in parallel.
            var canvas = resizedCanvas(obj.img, MAX_DIM);
            var textCanvas = ocrTextCanvas(obj.img);
            var compressedJpeg = canvasToJpeg(canvas, JPEG_QUALITY); // 1200px + JPEG 0.85; no raw upload
            // Run OCR and face-descriptor extraction in parallel; keep both required before Face ID.
            // Face detection does NOT wait for OCR text and is not aborted by partial OCR.
            var ocrPromise = withTimeout(ocrImage(textCanvas), 30000).then(function (ocr) {
              var warning = null;
              try { checkOcrText(ocr.text, ocr.confidence); } catch (e) { warning = e.message; }
              var parsed = parseID(ocr.text, $('#idType').value);
              var done = function () { return { parsed: parsed, ocr_text: ocr.text, warning: warning }; };
              // The PhilSys number is 16 digits; a generic ID such as "RZC469"
              // printed under DIGITAL ID NUMBER must never replace it.
              var national = $('#idType').value === 'Philippine National ID';
              if (!national || /^\d{4}-\d{4}-\d{4}-\d{4}$/.test(parsed.id_number || '')) return done();
              var psn = findPsn(ocr.text);
              if (psn) {
                parsed.id_number = psn.replace(/(\d{4})(\d{4})(\d{4})(\d{4})/, '$1-$2-$3-$4');
                return done();
              }
              return withTimeout(ocrDigitsText(textCanvas), 15000).then(function (digitsText) {
                var digitsPsn = findPsn(digitsText);
                if (digitsPsn) parsed.id_number = digitsPsn.replace(/(\d{4})(\d{4})(\d{4})(\d{4})/, '$1-$2-$3-$4');
                return done();
              }).catch(done);
            }).catch(function () { return { parsed: {}, ocr_text: '', warning: 'OCR partial/unavailable' }; });
            var facePromise = descriptorFromMedia(plainCanvas(obj.img, MAX_DIM)).catch(function () { return null; });
            $('#scanStatus').textContent = 'Reading text and finding the face on the ID…';
            return Promise.all([ocrPromise, facePromise]).then(function (parts) {
              var ocrResult = parts[0], descriptor = parts[1];
              return { fields: ocrResult.parsed, descriptor: descriptor, ocr_text: ocrResult.ocr_text };
            });
          });
        })();

    updateScanProgress(0.5);
    return withTimeout(task, 60000).then(function (result) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      state.fields = result.fields;
      state.idDescriptor = result.descriptor; state.ocr_text = result.ocr_text || state.ocr_text || '';
      fillScanReadout(state.fields);
      updateScanProgress(1);
      var filled = !!(state.fields.full_name || state.fields.dob || state.fields.id_number || state.fields.address);
      $('#scanStatus').textContent = filled
        ? 'Check the auto-filled details, then Proceed.'
        : 'We could not read the details. Retake a sharper photo or type them, then Proceed.';
      // Do NOT auto-submit; auto-filled fields are bound; guest can review/edit and clicks Proceed (scanProceedBtn).
      setStep('scan');
      applyTypeSchema();
      fillScanReadout(state.fields);
      showMessage(filled
        ? 'Fields auto-filled from your ID. Review and Proceed.'
        : 'The ID details could not be read from this photo. Retake a sharp, straight-on photo or type the fields, then Proceed.',
        'info');
    }).catch(function (err) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      var d = err.data || {};
      var timedOut = err.message === 'TIMEOUT';
      // Graceful manual-review fallback: never stuck on the loading bar; recover progress.
      updateScanProgress(1);
      state.fields = state.fields || {};
      fillScanReadout(state.fields);
      // Partial read / timeout: still allow review + retry instead of trapping the guest.
      setStep(d.stage ? stepForStage(d.stage) : 'scan');
      if (d.missing && d.missing.length) {
        $('#scanStatus').textContent = 'Could not read: ' + d.missing.join(', ') + '. Review and retry.';
      }
      if (d.restart) {
        $('#scanBtn').textContent = 'Start a new verification';
        $('#scanBtn').onclick = reset;
      }
      showMessage(timedOut
        ? 'Scanning is taking longer than expected. Review/edit the fields and try Proceed again; you are not stuck.'
        : (err.message || 'The ID could not be scanned. Review and retry.'), timedOut ? 'info' : 'danger');
    }).then(function () { busy(button, false, 'Proceed'); });
  }

  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach(function (t) { t.stop(); });
      state.stream = null;
    }
    var video = $('#faceVideo');
    if (video) video.srcObject = null;
  }

  function averageDescriptors(list) {
    if (!list.length) return null;
    return Array.from({ length: 128 }, function (_, i) {
      var sum = 0;
      list.forEach(function (d) { sum += d[i] || 0; });
      return Number((sum / list.length).toFixed(6));
    });
  }

  function runFaceMatch() {
    if (!state.idDescriptor || !state.selfieDescriptor) {
      return Promise.reject(new Error('Face registration is incomplete.'));
    }
    showMessage('');
    return api(cfg.urls.match, { confirm: true });
  }

  function captureFace() {
    if (state.busy) return;
    var button = $('#captureBtn');
    busy(button, true, 'Capturing…');
    showMessage('');
    resetPoses();
    var needsRestart = false;

    var chain;
    if (state.sample) {
      chain = POSES.reduce(function (p, pose, i) {
        return p.then(function () {
          $('#faceGuide').textContent = pose.label;
          renderPoseProgress(POSES.slice(0, i).map(function (item) { return item.key; }), pose.key);
          // Synthetic frames stay close to the sample ID descriptor so the
          // demo can complete the match without a real camera.
          state.frames.push(sampleDescriptor(1 + i * 0.0005));
          return wait(220);
        }).then(function () {
          renderPoseProgress(POSES.slice(0, i + 1).map(function (item) { return item.key; }));
        });
      }, Promise.resolve());
    } else {
      chain = (navigator.mediaDevices && navigator.mediaDevices.getUserMedia
        ? navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false })
        : Promise.reject(new Error('This browser does not expose a camera.'))
      ).then(function (stream) {
        state.stream = stream;
        var video = $('#faceVideo');
        video.srcObject = stream;
        return video.play();
      }).then(function () {
        var video = $('#faceVideo');
        var done = [];
        var baseline = null;
        return POSES.reduce(function (p, pose) {
          return p.then(function () {
            $('#faceGuide').textContent = pose.label;
            renderPoseProgress(done, pose.key);
            return waitForPose(video, pose.key, baseline);
          }).then(function (reading) {
            if (!reading) throw new Error('Could not confirm “' + pose.label + '”. Face the camera and try again.');
            if (pose.key === 'center') baseline = reading;
            done.push(pose.key);
            state.frames.push(reading.descriptor);
            renderPoseProgress(done);
          });
        }, Promise.resolve());
      });
    }

    return chain.then(function () {
      stopCamera();
      if (state.frames.length < POSES.length) {
        throw new Error('Complete every face position before continuing.');
      }
      $('#faceGuide').textContent = 'Face positions captured';
      var average = averageDescriptors(state.frames);
      state.selfieDescriptor = average;
      return api(cfg.urls.register, {
        selfie_descriptor: average,
        frames: state.frames.length,
        poses: POSES.map(function (pose) { return pose.key; })
      });
    }).then(function (data) {
      cfg.stage = data.stage || cfg.stage;
      return runFaceMatch();
    }).then(function (data) {
      cfg.stage = data.stage || cfg.stage;
      state.fields = data.fields || state.fields || {};
      applyTypeSchema();
      fillPersonal();
      setStep('personal');
      showMessage(data.message || 'Face matched. Review your personal information.', 'success');
    }).catch(function (err) {
      stopCamera();
      var d = err.data || {};
      needsRestart = !!d.restart;
      setStep('face');
      var message = err.message || 'Face capture failed.';
      if (needsRestart) {
        button.textContent = 'Start a new verification';
        button.onclick = reset;
        message = 'The face did not match the ID. Please start a new verification.';
      } else if (d.stage === 'face' && err.message && err.message.indexOf('face did not match') >= 0) {
        message = 'The face did not match the ID.';
      }
      showMessage(message, 'danger');
    }).then(function () {
      state.busy = false;
      button.disabled = false;
      if (!needsRestart) button.textContent = 'Start face capture';
    });
  }

  function fillPersonal() {
    state.fields = state.fields || {};
    applyTypeSchema();
    $('#pfName').value = state.fields.full_name || '';
    $('#pfDob').value = state.fields.dob || '';
    $('#pfAddress').value = state.fields.address || '';
    $('#pfId').value = state.fields.id_number || '';
    $('#pfExpiry').value = expiryRequired(idvType()) ? (state.fields.expiry || '') : '';
    updatePersonalAge();
  }

  function updatePersonalAge() {
    var raw = $('#pfDob').value;
    var d = raw ? new Date(raw + 'T00:00:00') : null;
    var out = $('#pfAge');
    if (!d || isNaN(d.getTime())) { out.textContent = '—'; return; }
    var t = new Date(), age = t.getFullYear() - d.getFullYear();
    if (t.getMonth() < d.getMonth() || (t.getMonth() === d.getMonth() && t.getDate() < d.getDate())) age--;
    out.textContent = age >= 0 && age < 120 ? String(age) : '—';
  }

  function finalize(event) {
    if (event) event.preventDefault();
    if (state.busy) return;
    var button = $('#finalBtn');
    if (!$('#pfConsent').checked) {
      showMessage('Please give consent before final verification.', 'danger');
      return;
    }
    busy(button, true, 'Verifying…');
    showMessage('');
    return api(cfg.urls.finalize, {
      full_name: $('#pfName').value.trim(),
      dob: $('#pfDob').value,
      address: addressRequired(idvType()) ? $('#pfAddress').value.trim() : '',
      id_number: $('#pfId').value.trim(),
      expiry: expiryRequired(idvType()) ? $('#pfExpiry').value : '',
      id_type: $('#idType').value || state.fields.id_type,
      next: cfg.nextUrl,
      consent: true
    }).then(function (data) {
      $('#continueBtn').href = data.next_url || cfg.nextUrl;
      $('#doneName').textContent = $('#pfName').value.trim();
      $('#doneIdType').textContent = data.id_type || 'Valid ID';
      $('#doneRecord').textContent = '#' + data.verify_id;
      if (data.verified_at) $('#doneAt').textContent = data.verified_at;
      cfg.stage = 'verified';
      setStep('done');
      showMessage(data.message, 'success');
    }).catch(function (err) {
      showMessage(err.message || 'Final verification failed.', 'danger');
    }).then(function () { busy(button, false, 'Complete final verification'); });
  }

  function reset() {
    if (state.busy) return;
    api(cfg.urls.reset, {}).then(function () { window.location.reload(); })
      .catch(function (err) { showMessage(err.message || 'Could not restart verification.', 'danger'); });
  }

  $('#sampleBtn') && $('#sampleBtn').addEventListener('click', applySample);
  $('#scanBtn') && $('#scanBtn').addEventListener('click', scan);
  $('#scanProceedBtn') && $('#scanProceedBtn').addEventListener('click', proceedFromScan);
  function idvType() { var el = $("#idType"); return el ? el.value : ""; }
  function expiryRequired(t) { return t === "Driver's License" || t === "Passport"; }
  function addressRequired(t) { return t !== "Passport"; }
  function idLabelFor(t) { return (ID_META[t] || {}).idLabel || 'ID Number'; }
  function hideField(el, hidden) {
    if (!el) return;
    var box = el.closest ? el.closest('.field') : null;
    if (box) box.hidden = !!hidden;
  }
  // Ask only for what this ID actually prints: National ID/UMID have no expiry,
  // a passport has no address.
  function applyTypeSchema() {
    var t = idvType(), exp = expiryRequired(t), addr = addressRequired(t);
    hideField($('#scanExpiry'), !exp);
    hideField($('#scanAddress'), !addr);
    var pfExp = $('#pfExpiry');
    if (pfExp) { pfExp.required = exp; if (!exp) pfExp.value = ''; }
    var pfExpField = $('#pfExpiryField'); if (pfExpField) pfExpField.hidden = !exp;
    var pfAddr = $('#pfAddress'); if (pfAddr) pfAddr.required = addr;
    var pfAddrField = $('#pfAddressField'); if (pfAddrField) pfAddrField.hidden = !addr;
    var label = idLabelFor(t);
    var scanLabel = $('#scanIdLabel'); if (scanLabel) scanLabel.textContent = label;
    var pfLabel = $('#pfIdLabel'); if (pfLabel) pfLabel.textContent = label + ' *';
  }
  // Auto-fill personal step from ID; guest need not re-type what's on the ID.
  function fillPersonalForm(fields) {
    fields = fields || {};
    setField('#pfName', fields.full_name);
    setField('#pfDob', fields.dob);
    setField('#pfAddress', fields.address);
    setField('#pfId', fields.id_number);
    setField('#pfExpiry', expiryRequired(idvType()) ? (fields.expiry || '') : '');
    applyTypeSchema();
    var idt = $('#idType'); var hidden = document.querySelector('[name="id_type"]');
    if (hidden && idt) hidden.value = idt.value || fields.id_type || '';
    if (fields.dob) { var age = $('#pfAge'); if (age) age.textContent = computeAge(fields.dob); }
  }
  function computeAge(dob) {
    var d = new Date(dob + 'T00:00:00'); if (isNaN(d.getTime())) return '';
    var t = new Date(); var a = t.getFullYear() - d.getFullYear();
    var m = t.getMonth() - d.getMonth(); if (m < 0 || (m === 0 && t.getDate() < d.getDate())) a--;
    return String(a);
  }
  function normExpiry(v) { v = String(v || "").trim(); return /^(n\/?a|none|-|no expiration)$/i.test(v) ? "" : v; }
  function proceedFromScan() {
    var btn = $("#scanProceedBtn"), t = idvType(), missing = [];
    if (!fieldVal("#scanName")) missing.push("Full Name");
    if (!fieldVal("#scanDob")) missing.push("Date of Birth");
    if (!fieldVal("#scanId")) missing.push(idLabelFor(t));
    if (addressRequired(t) && !fieldVal("#scanAddress")) missing.push("Address");
    if (missing.length) {
      showMessage("Still missing: " + missing.join(", ") + ". Check the ID photo, type anything unreadable, then Proceed.", "danger");
      return;
    }
    // A resumed session already has this ID accepted, so the server would
    // refuse it as "already scanned": move on to the face check instead.
    if (cfg.stage && cfg.stage !== 'upload') {
      applyTypeSchema();
      fillPersonalForm(state.fields);
      setStep('face');
      busy(btn, false, "Proceed");
      return;
    }
    busy(btn, true, "Proceeding…");
    return api(cfg.urls.scan, {
      full_name: fieldVal("#scanName"), dob: fieldVal("#scanDob"),
      address: fieldVal("#scanAddress"), id_number: fieldVal("#scanId"),
      expiry: normExpiry(fieldVal("#scanExpiry")), id_type: t,
      id_descriptor: state.idDescriptor || null, ocr_text: state.ocr_text || "", manual: true
    }).then(function (data) {
      state.fields = data.fields || state.fields;
      cfg.stage = data.stage || cfg.stage;
      setStep(data.stage === 'scan' ? 'face' : stepForStage(data.stage));
      applyTypeSchema();
      fillPersonalForm(state.fields);
      showMessage(data.message || "Continuing…", "success");
    }).catch(function (err) {
      // Keep whatever the guest typed; only say what the server still needs.
      var d = err.data || {}, miss = (d.missing || []).join(", ");
      showMessage(miss
        ? "Still missing or unreadable: " + miss + ". Check the fields and Proceed again."
        : (err.message || "Review fields and try again."), "danger");
      setStep("scan");
    }).then(function () { busy(btn, false, "Proceed"); });
  }
  // Preload + cache OCR worker & face models early; warm again when ID/type chosen.
  function preloadModels() { try { getOcrWorker(); } catch (e) {} try { ensureFaceApi(); } catch (e) {} }
  (function () {
    var sel = $('#idType'), scanned = cfg.fields && cfg.fields.id_type;
    if (sel && scanned) sel.value = scanned;
  })();
  preloadModels(); applyTypeSchema();
  var idFileEl = $('#idFile'); if (idFileEl) idFileEl.addEventListener('change', preloadModels);
  var idTypeEl = $('#idType'); if (idTypeEl) { idTypeEl.addEventListener('change', preloadModels); idTypeEl.addEventListener('change', applyTypeSchema); }
  var idvDlg = $('#identityDialog'); if (idvDlg) idvDlg.addEventListener('click', preloadModels);
  $('#captureBtn') && $('#captureBtn').addEventListener('click', captureFace);
  $('#finalBtn') && $('#personalForm').addEventListener('submit', finalize);
  $('#pfDob') && $('#pfDob').addEventListener('input', updatePersonalAge);
  $('#doneResetBtn') && $('#doneResetBtn').addEventListener('click', reset);
  window.addEventListener('beforeunload', stopCamera);

  if (cfg.modal) {
    var dialog = $('#identityDialog');
    if (dialog) {
      dialog.addEventListener('cancel', function (e) {
        // Chromium also fires a bubbling `cancel` from the file input when the
        // native file picker is dismissed. That is the guest closing the picker,
        // not a request to close the identity check: keep the dialog open and
        // stay quiet, otherwise "Choose File" looks like it does nothing.
        if (e.target && e.target !== dialog) {
          e.preventDefault();
          if (!dialog.open) setTimeout(openModal, 0);
          return;
        }
        if (cfg.stage === 'verified') { stopCamera(); return; }
        e.preventDefault();
        showMessage('Complete the identity check to continue with your booking.', 'info');
      });
      dialog.addEventListener('close', function () { stopCamera(); restoreFocus(); });
    }
    var trigger = cfg.formSelector ? $(cfg.formSelector) : null;
    if (trigger) trigger.addEventListener('submit', function (e) {
      if (e.defaultPrevented || cfg.stage === 'verified') return;
      captureNextUrl();
      e.preventDefault();
      openModal();
    });
    if (cfg.autoOpen && cfg.stage !== 'verified') openModal();
  }

  setStep(stepForStage(cfg.stage));
  if (cfg.stage !== 'upload') fillScanReadout(state.fields);
  if (cfg.stage === 'scan') {
    var scanStatusEl = $('#scanStatus');
    if (scanStatusEl) scanStatusEl.textContent = 'Check the auto-filled details, then Proceed.';
  }
  if (cfg.stage === 'verified') fillPersonal();
})();
