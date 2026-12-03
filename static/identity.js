/* Identity verification wizard: image processing runs in the browser.
   Recognized OCR text is sent transiently for server-side parsing; images stay local. */
(function () {
  'use strict';
  var cfg = window.LZ_VERIFY;
  if (!cfg) return;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };
  var STEP_ORDER = ['upload', 'scan', 'face', 'personal', 'done'];
  var STAGE_STEP = { upload: 'upload', scan: 'face', face: 'face', personal: 'personal', verified: 'done' };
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
    if (!form || !window.URLSearchParams) return;
    var params = new URLSearchParams();
    ['accommodation_id', 'booking_type', 'checkin', 'checkout', 'guests'].forEach(function (name) {
      var field = form.elements[name];
      if (field && field.value) params.set(name, field.value);
    });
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
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || data.ok === false) {
          var err = new Error(data.error || 'The request could not be completed.');
          err.data = data;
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

  var NOISE_RE = /^(?:[\[\]()=\s\d-]+$|(?:show\s*back\s*id|enlarge\s*qr|close|fi|lp|hx|nombrado)\b)/i;

  function isNoise(value) {
    var v = String(value || '').trim();
    return !v || NOISE_RE.test(v) || /^(?:yes|no|on|off)$/i.test(v);
  }

  function looksLikeName(v) {
    v = v.trim().toUpperCase();
    var words = v.split(/\s+/);
    return words.length >= 1 && words.length <= 6 &&
      !/\b(?:REPUBLIC|PHILIPPINES|PILIPINAS|NATIONAL|IDENTITY|IDENTIFICATION|PAMBANSANG|PAGKAKAKILANLAN|DIGITAL|NUMBER|ADDRESS|TIRAHAN|BIRTH|DATE)\b/.test(v) &&
      /^[A-ZÑ][A-ZÑ .,'\-]*$/.test(v);
  }

  function looksLikeId(v) {
    return /^[A-Z0-9][A-Z0-9-]{4,}$/i.test(v) && v.length <= 40;
  }

  function detectIDType(text) {
    var s = String(text || '').toUpperCase();
    if (/\b(?:LAND TRANSPORTATION OFFICE|DRIVER'?S LICENSE|DRIVERS LICENSE|LTO)\b/.test(s)) return "Driver's License";
    if (/\b(?:UNIFIED MULTI[- ]?PURPOSE ID|UMID|CRN)\b/.test(s)) return 'UMID';
    if (/\b(?:PHILIPPINE IDENTIFICATION|PHILIPPINE NATIONA|PHILSYS|PAMBANSANG PAGKAKAKILANLAN|PCN|EPHILID|E-PHILID)\b/.test(s) ||
        (/DIGITAL ID NUMBER/.test(s) && /\b(?:APELYIDO|TIRAHAN|MGA PANGALAN)\b/.test(s))) return 'Philippine National ID';
    if (/\b(?:PASAPORTE|PASSPORT)\b/.test(s) || /(?:^|\n)\s*(?:P<PHL|PPPHL)/i.test(String(text || ''))) return 'Passport';
    if (/\bREPUBLIKA NG PILIPINAS\b/.test(s)) return 'Passport';
    try {
      var payload = JSON.parse(String(text || ''));
      var keys = Object.keys(payload).map(function (key) { return key.toLowerCase().replace(/[^a-z]/g, ''); });
      if (keys.indexOf('pcn') >= 0 ||
          ['firstname', 'lastname', 'birthdate'].every(function (key) { return keys.indexOf(key) >= 0; })) {
        return 'Philippine National ID';
      }
    } catch (e) {}
    return '';
  }

  function followingValue(lines, labelPattern, accept, max) {
    for (var i = 0; i < lines.length; i++) {
      if (!labelPattern.test(lines[i])) continue;
      var inline = lines[i]
        .replace(labelPattern, '')
        .replace(/[\/:;,\-]+/g, ' ')
        .replace(/\b(?:apelyido|last\s*name|given\s*names|mga\s*pangalan|gitnang\s*apelyido|middle\s*name|date\s*of\s*birth|petsa\s*ng\s*kapanganakan|id\s*number|digital|address|tirahan)\b/gi, '')
        .replace(/\s+/g, ' ').trim();
      if (inline && (!accept || accept(inline))) return inline;
      for (var j = i + 1; j < lines.length && j <= i + (max || 6); j++) {
        var v = lines[j].trim();
        if (isNoise(v)) continue;
        if (!accept || accept(v)) return v;
      }
    }
    return '';
  }

  function multiLineValue(lines, labelPattern, accept) {
    for (var i = 0; i < lines.length; i++) {
      if (!labelPattern.test(lines[i])) continue;
      var inline = lines[i].replace(labelPattern, '').replace(/[\/:;,\-]+/g, ' ')
        .replace(/\b(?:tirahan|address)\b/gi, '').replace(/\s+/g, ' ').trim();
      var parts = [];
      if (inline && (!accept || accept(inline)) &&
          (looksLikeAddress(inline) || inline.split(/\s+/).length >= 2)) parts.push(inline);
      var interleaved = false;
      var otherLabels = /\b(?:full\s*name|name\s*of\s*holder|given\s*names?|first\s*name|middle\s*name|last\s*name|surname|apelyido|mga\s*pangalan|gitnang\s*apelyido|date\s*of\s*birth|birth\s*date|d\.?\s*o\.?\s*b\.?|digital\s*id\s*number|id\s*(?:no\.?|number|#)|license\s*(?:no\.?|number)|passport\s*(?:no\.?|number)|umid\s*(?:no\.?|number)|pcn|psn|crn|expiry|expiration|valid\s*until)\b/i;
      for (var j = i + 1; j < lines.length && j <= i + 8; j++) {
        var v = lines[j].trim();
        if (isNoise(v)) continue;
        if (labelPattern.test(v)) {
          if (parts.length) break;
          continue;
        }
        if (otherLabels.test(v)) {
          if (parts.length) break;
          interleaved = true;
          continue;
        }
        var addressCandidate = looksLikeAddress(v) ||
          (!interleaved && v.split(/\s+/).length >= 2);
        if ((!accept || accept(v)) && addressCandidate) {
          parts.push(v);
        } else if (parts.length) break;
      }
      return parts.join(', ').replace(/,\s*,/g, ',').trim();
    }
    return '';
  }

  function looksLikeAddress(v) {
    return /\b(?:street|st\.?|road|rd\.?|highway|barangay|brgy\.?|purok|sitio|zone|village|subdivision|city|municipality|province|philippines|batangas|lipa|block|lot|unit|phase|poblacion)\b/i.test(v) ||
      (/\d/.test(v) && /[A-Za-z]/.test(v)) ||
      (v.indexOf(',') !== -1 && v.trim().split(/\s+/).length >= 2);
  }

  var NATIONAL_NUMBER_RE = /\b(\d{4}(?:[-.\s]?\d{4}){3})\b/g;

  function normalNationalNumber(value) {
    var digits = String(value || '').replace(/\D/g, '');
    return digits.length === 16 ? digits.match(/.{4}/g).join('-') : '';
  }

  function labelledNationalNumber(text) {
    var lines = String(text || '').split(/\n+/);
    var label = /\b(?:pcn|phil\s*sys\s*(?:card\s*)?(?:no\.?|number|#)|psn)\b/i;
    for (var i = 0; i < lines.length; i++) {
      if (!label.test(lines[i])) continue;
      var match = lines[i].match(/\b(\d{4}(?:[-.\s]?\d{4}){3})\b/);
      if (match) return normalNationalNumber(match[1]);
      for (var j = i + 1; j < lines.length && j <= i + 3; j++) {
        match = lines[j].match(/\b(\d{4}(?:[-.\s]?\d{4}){3})\b/);
        if (match) return normalNationalNumber(match[1]);
      }
    }
    return '';
  }

  function nationalNumbers(text) {
    var found = [], seen = {}, match;
    NATIONAL_NUMBER_RE.lastIndex = 0;
    while ((match = NATIONAL_NUMBER_RE.exec(String(text || '')))) {
      var number = normalNationalNumber(match[1]);
      if (number && !seen[number]) { seen[number] = true; found.push(number); }
    }
    return found;
  }

  function soleNationalNumber(text) {
    var found = nationalNumbers(text);
    return found.length === 1 ? found[0] : '';
  }

  function parseID(text, idType) {
    var lines = String(text || '').split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
    // Ignore rotated/vertical side-UI noise + digital screenshot chrome; never corrupts line order or triggers invalid ID.
    var NOISE_LINE = /^(enlarge\s*qr|show\s*back\s*id|show\s*back|back\s*id|close|enlarge|qr|view|scan)\b/i;
    lines = lines.filter(function (l) { return !NOISE_LINE.test(l); });
    var detectedType = detectIDType(text) || idType;
    var mrzName = '', mrzNumber = '', mrzDob = '', mrzExpiry = '';
    var mrz1 = null, mrz2 = null;
    lines.forEach(function (line) {
      var value = line.replace(/\s+/g, '').toUpperCase();
      var first = value.match(/^P<[A-Z0-9<]{3}([A-Z<]+?)<<([A-Z<]+?)<*$/);
      var second = value.match(/^([A-Z0-9<]{9})\d[A-Z]{3}(\d{6})\d([MF<])(\d{6})\d/);
      if (first) mrz1 = first;
      if (second) mrz2 = second;
    });
    if (mrz1) {
      mrzName = (mrz1[2].replace(/<+/g, ' ') + ' ' + mrz1[1].replace(/<+/g, ' ')).trim();
    }
    if (mrz2) {
      mrzNumber = mrz2[1].replace(/</g, '');
      function resolveMrzDob(value, expiry) {
        var yy = +value.slice(0, 2), month = +value.slice(2, 4), day = +value.slice(4, 6);
        var year = Math.floor(new Date().getFullYear() / 100) * 100 + yy;
        var result = normalizeDate(year + '-' + month + '-' + day);
        if (!result) return '';
        if (!expiry && result >= new Date().toISOString().slice(0, 10)) {
          result = normalizeDate((year - 100) + '-' + month + '-' + day);
        }
        return result;
      }
      mrzDob = resolveMrzDob(mrz2[2], false);
      mrzExpiry = resolveMrzDob(mrz2[4], true);
    }
    var name = followingValue(lines, /^(?:full\s*name|name\s*of\s*holder)\b/i, looksLikeName, 6);
    if (!name) {
      var given = followingValue(lines, /^(?:mga\s*pangalan|given\s*names)\b/i, looksLikeName, 6);
      var middle = followingValue(lines, /^(?:gitnang\s*apelyido|middle\s*name)\b/i, looksLikeName, 6);
      var last = followingValue(lines, /^(?:apelyido|last\s*name|surname)\b/i, looksLikeName, 6);
      name = [given, middle, last].filter(Boolean).join(' ');
    }
    if (!name && detectedType === "Driver's License") {
      for (var n = 0; n < lines.length; n++) {
        var nameParts = lines[n].match(/^\s*([A-Z][A-Z .'-]+),\s*([A-Z][A-Z .'-]+)\s*$/i);
        if (nameParts) { name = (nameParts[2] + ' ' + nameParts[1]).replace(/\s+/g, ' ').trim(); break; }
      }
    }
    if (detectedType === 'Passport' && mrzName && looksLikeName(mrzName)) name = mrzName;
    var dobRaw = followingValue(lines,
      /^(?:petsa\s*ng\s*kapanganakan|date\s*of\s*birth|birth\s*date|d\.?o\.?b\.?)\b/i,
      function (v) { return !!normalizeDate(v); }, 6);
    var address = multiLineValue(lines, /^(?:tirahan|address)\b/i,
      function (v) { return v.length >= 8 && /[A-Za-z]/.test(v); });
    var idNumber = detectedType === 'Passport' && mrzNumber ? mrzNumber : followingValue(lines,
      /^(?:digital\s*id\s*number|id\s*(?:no\.?|number)|license\s*(?:no\.?|number)|passport\s*(?:no\.?|number)|umid\s*(?:no\.?|number)|pcn|phil\s*sys\s*(?:card\s*)?(?:no\.?|number|#)|psn)\b/i,
      looksLikeId, 6);
    if (!idNumber) {
      var found = String(text || '').toUpperCase().match(/\b([A-Z0-9]{4}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3,4})\b/);
      idNumber = found ? found[1] : '';
    }
    // Philippine National ID: prefer the labelled 16-digit PhilSys Card Number.
    // An unlabelled 16-digit number is accepted only when it is the sole one.
    var isNationalId = detectedType
      ? detectedType === 'Philippine National ID'
      : /\b(?:philippine national id|philsys|pambansang pagkakakilanlan)\b/i.test(text);
    if (isNationalId) {
      var nationalNumber = labelledNationalNumber(text) || soleNationalNumber(text);
      if (nationalNumber) idNumber = nationalNumber;
    }
    var expiryRaw = followingValue(lines, /^(?:expiry|expiration|valid\s*until|expires|hanggang)\b/i,
      function (v) { return !!normalizeDate(v); }, 6);
    return {
      full_name: name.slice(0, 80),
      dob: detectedType === 'Passport' && mrzDob ? mrzDob : normalizeDate(dobRaw),
      address: address.slice(0, 180),
      id_number: idNumber.replace(/\s+/g, '').toUpperCase().slice(0, 40),
      expiry: detectedType === 'Passport' && mrzExpiry ? mrzExpiry : normalizeDate(expiryRaw),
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
      id_number: '1234-5678-9012-3456',
      expiry: '2029-08-12'
    };
    state.sampleOcrText = [
      'PHILIPPINE NATIONAL ID',
      'FULL NAME: SAMPLE Juan Dela Cruz',
      'DATE OF BIRTH: 1994-08-12',
      'ADDRESS: 12 Sample Street, Lazaro, Batangas',
      'PCN: 1234-5678-9012-3456',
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

  // Keep the face pass bounded; OCR can make a separate enlarged text canvas.
  var MAX_DIM = 1500;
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
    return canvas;
  }
  function rotateCanvas(source, degrees) {
    var angle = ((degrees % 360) + 360) % 360;
    if (!angle) return source;
    var canvas = document.createElement('canvas');
    var radians = angle * Math.PI / 180;
    canvas.width = Math.ceil(Math.abs(source.width * Math.cos(radians)) + Math.abs(source.height * Math.sin(radians)));
    canvas.height = Math.ceil(Math.abs(source.width * Math.sin(radians)) + Math.abs(source.height * Math.cos(radians)));
    var ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(angle * Math.PI / 180);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return canvas;
  }
  function trimWhite(canvas) {
    try {
      var ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
      var data = ctx.getImageData(0, 0, w, h).data, minX = w, minY = h, maxX = 0, maxY = 0;
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var i = (y * w + x) * 4;
          if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX <= minX || maxY <= minY) return canvas;
      var pad = 4, cx = Math.max(0, minX - pad), cy = Math.max(0, minY - pad);
      var cw = Math.min(w - cx, (maxX - minX) + 2 * pad);
      var ch = Math.min(h - cy, (maxY - minY) + 2 * pad);
      var out = document.createElement('canvas');
      out.width = cw; out.height = ch;
      out.getContext('2d').drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
      out.__crop = { x: cx, y: cy };
      return out;
    } catch (e) { return canvas; }
  }

  function rectFromBox(box) {
    if (!box) return null;
    if (typeof box.x0 === 'number') {
      return { x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 };
    }
    return {
      x: Number(box.x) || 0, y: Number(box.y) || 0,
      width: Number(box.width) || 0, height: Number(box.height) || 0
    };
  }

  function unrotateRect(rect, degrees, sourceWidth, sourceHeight, rotatedWidth, rotatedHeight) {
    var angle = ((degrees % 360) + 360) % 360;
    var radians = angle * Math.PI / 180;
    var cos = Math.cos(radians), sin = Math.sin(radians);
    var corners = [
      [rect.x, rect.y], [rect.x + rect.width, rect.y],
      [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height]
    ];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    corners.forEach(function (point) {
      var dx = point[0] - rotatedWidth / 2, dy = point[1] - rotatedHeight / 2;
      var x = cos * dx + sin * dy + sourceWidth / 2;
      var y = -sin * dx + cos * dy + sourceHeight / 2;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    });
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  function mapOcrRect(rect, ocr, sourceWidth, sourceHeight) {
    var transform = ocr.transform || { scale: 1, offsetX: 0, offsetY: 0 };
    var scale = transform.scale || 1;
    var rotated = {
      x: (rect.x + (transform.offsetX || 0)) / scale,
      y: (rect.y + (transform.offsetY || 0)) / scale,
      width: rect.width / scale,
      height: rect.height / scale
    };
    return unrotateRect(rotated, ocr.angle || 0, sourceWidth, sourceHeight,
      ocr.rotatedWidth || sourceWidth, ocr.rotatedHeight || sourceHeight);
  }

  function mapFaceRect(box, face, sourceWidth, sourceHeight) {
    var rect = rectFromBox(box);
    if (!rect) return null;
    return unrotateRect(rect, face.angle || 0, sourceWidth, sourceHeight,
      face.width || sourceWidth, face.height || sourceHeight);
  }

  function horizontalOverlap(left, right) {
    return Math.max(0, Math.min(left.x + left.width, right.x + right.width) -
      Math.max(left.x, right.x));
  }

  function selectPhilSysNumber(ocr, face, sourceWidth, sourceHeight) {
    var candidates = [], seen = {};
    (ocr.lines || []).forEach(function (line) {
      var match = String(line.text || '').match(/\b(\d{4}(?:[-.\s]?\d{4}){3})\b/);
      if (!match) return;
      var number = normalNationalNumber(match[1]);
      var rect = rectFromBox(line.bbox);
      if (!number || !rect || seen[number]) return;
      seen[number] = true;
      candidates.push({
        number: number, text: String(line.text || ''),
        confidence: Number(line.confidence) || 0,
        rect: mapOcrRect(rect, ocr, sourceWidth, sourceHeight)
      });
    });
    if (!candidates.length) return '';

    var labelled = candidates.filter(function (candidate) {
      return /\b(?:pcn|phil\s*sys\s*(?:card\s*)?(?:no\.?|number|#)|psn)\b/i.test(candidate.text);
    });
    if (labelled.length) return labelled[0].number;

    if (face && face.box) {
      var faceRect = mapFaceRect(face.box, face, sourceWidth, sourceHeight);
      if (faceRect) {
        var above = candidates.filter(function (candidate) {
          return candidate.rect.y + candidate.rect.height <=
            faceRect.y + faceRect.height * 0.25;
        });
        if (above.length) {
          above.sort(function (left, right) {
            var overlap = horizontalOverlap(right.rect, faceRect) -
              horizontalOverlap(left.rect, faceRect);
            if (overlap) return overlap;
            var leftGap = Math.abs(faceRect.y - (left.rect.y + left.rect.height));
            var rightGap = Math.abs(faceRect.y - (right.rect.y + right.rect.height));
            if (leftGap !== rightGap) return leftGap - rightGap;
            return right.confidence - left.confidence;
          });
          return above[0].number;
        }
        candidates.sort(function (left, right) {
          var leftDistance = Math.abs((left.rect.y + left.rect.height / 2) -
            (faceRect.y + faceRect.height / 2)) +
            Math.abs((left.rect.x + left.rect.width / 2) -
            (faceRect.x + faceRect.width / 2));
          var rightDistance = Math.abs((right.rect.y + right.rect.height / 2) -
            (faceRect.y + faceRect.height / 2)) +
            Math.abs((right.rect.x + right.rect.width / 2) -
            (faceRect.x + faceRect.width / 2));
          return leftDistance - rightDistance;
        });
        return candidates[0].number;
      }
    }
    candidates.sort(function (left, right) { return left.rect.y - right.rect.y; });
    return candidates[0].number;
  }
  function ocrCanvas(img, enhance) {
    var sourceWidth = img.width || img.naturalWidth;
    var sourceHeight = img.height || img.naturalHeight;
    var canvas = resizedCanvas(img, MAX_DIM);
    if (enhance) {
      var scale = Math.min(3, 3000 / Math.max(canvas.width, canvas.height));
      if (scale > 1) {
        var enlarged = document.createElement('canvas');
        enlarged.width = Math.round(canvas.width * scale);
        enlarged.height = Math.round(canvas.height * scale);
        var enlargedContext = enlarged.getContext('2d');
        enlargedContext.imageSmoothingEnabled = true;
        enlargedContext.imageSmoothingQuality = 'high';
        enlargedContext.drawImage(canvas, 0, 0, enlarged.width, enlarged.height);
        canvas = enlarged;
      }
    }
    try {
      var ctx = canvas.getContext('2d');
      var frame = ctx.getImageData(0, 0, canvas.width, canvas.height), d = frame.data;
      var pixelCount = canvas.width * canvas.height;
      var gray = new Uint8Array(pixelCount);
      var tile = 64, columns = Math.ceil(canvas.width / tile), rows = Math.ceil(canvas.height / tile);
      var tileCount = columns * rows, histograms = [], lookups = [], sums = new Float64Array(tileCount);
      var counts = new Uint32Array(tileCount), enhanced = enhance ? new Uint8Array(pixelCount) : null;
      if (enhance) {
        for (var c = 0; c < tileCount; c++) histograms.push(new Uint32Array(256));
      }
      for (var i = 0, p = 0; i < d.length; i += 4, p++) {
        var luminance = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        gray[p] = luminance;
        if (enhance) {
          var cell = Math.floor(Math.floor(p / canvas.width) / tile) * columns +
            Math.floor((p % canvas.width) / tile);
          histograms[cell][gray[p]]++;
        }
      }
      if (enhance) {
        for (var c = 0; c < tileCount; c++) {
          var histogram = histograms[c], tilePixels = 0, excess = 0;
          for (var bin = 0; bin < 256; bin++) tilePixels += histogram[bin];
          var clipLimit = Math.max(2, Math.floor(tilePixels / 256 * 2));
          for (var bin = 0; bin < 256; bin++) {
            if (histogram[bin] > clipLimit) {
              excess += histogram[bin] - clipLimit;
              histogram[bin] = clipLimit;
            }
          }
          var each = Math.floor(excess / 256), remainder = excess - each * 256;
          for (var bin = 0; bin < 256; bin++) histogram[bin] += each + (bin < remainder ? 1 : 0);
          var lut = new Uint8Array(256), cumulative = 0, first = -1;
          for (var bin = 0; bin < 256; bin++) {
            cumulative += histogram[bin];
            if (first < 0 && cumulative) first = cumulative;
            lut[bin] = tilePixels > first
              ? Math.max(0, Math.min(255, Math.round((cumulative - first) * 255 / (tilePixels - first))))
              : bin;
          }
          lookups.push(lut);
        }
        for (var p = 0; p < pixelCount; p++) {
          var cell = Math.floor(Math.floor(p / canvas.width) / tile) * columns +
            Math.floor((p % canvas.width) / tile);
          var equalized = lookups[cell][gray[p]];
          enhanced[p] = equalized;
          sums[cell] += equalized;
          counts[cell]++;
        }
      }
      for (var y = 0, p = 0; y < canvas.height; y++) {
        for (var x = 0; x < canvas.width; x++, p++) {
          var value = enhance ? enhanced[p] : gray[p];
          if (enhance) {
            var tileIndex = Math.floor(y / tile) * columns + Math.floor(x / tile);
            var localMean = counts[tileIndex] ? sums[tileIndex] / counts[tileIndex] : 128;
            value = value < localMean - 8 ? 0 : 255;
          } else {
            value = (value - 128) * 1.12 + 128;
            value = value < 0 ? 0 : value > 255 ? 255 : value;
          }
          var offset = p * 4;
          d[offset] = d[offset + 1] = d[offset + 2] = value;
        }
      }
      ctx.putImageData(frame, 0, 0);
    } catch (e) {}
    var totalScale = canvas.width / Math.max(1, sourceWidth);
    var trimmed = trimWhite(canvas);
    trimmed.__ocrTransform = {
      scale: totalScale,
      offsetX: trimmed.__crop ? trimmed.__crop.x : 0,
      offsetY: trimmed.__crop ? trimmed.__crop.y : 0
    };
    return trimmed;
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
    }, {
      load_system_dawg: '0',
      load_freq_dawg: '0'
    }).then(function (worker) {
      return worker.setParameters({ tessedit_pageseg_mode: '6' })
        .then(function () { ocrWorker = worker; return worker; });
    }).catch(function (error) {
      ocrWorker = null;
      ocrWorkerPromise = null;
      throw error;
    });
    return ocrWorkerPromise;
  }

  function idFormatValid(value, type) {
    var number = String(value || '').toUpperCase().replace(/\s+/g, '');
    if (type === 'Philippine National ID') {
      return /^(?:\d{4}-){3}\d{4}$/.test(number) || /^[A-Z0-9]{6}$/.test(number);
    }
    if (type === 'UMID') return /^\d{4}-\d{7}-\d$/.test(number);
    if (type === "Driver's License") return /^[A-Z]\d{2}-\d{2}-\d{6}$/.test(number);
    if (type === 'Passport') return /^[A-Z0-9]{9}$/.test(number);
    return !!number;
  }

  function ocrImage(img) {
    if (typeof Tesseract === 'undefined') throw new Error('The local OCR library did not load.');
    updateScanProgress(0.08);
    return getOcrWorker().then(function (worker) {
      $('#scanStatus').textContent = 'Reading the ID text…';
      var outputs = [], errors = [], passCount = 0, maxPasses = 6;
      var portrait = img.height > img.width * 1.08;
      var angles = ($('#idType').value === 'Passport' || !portrait)
        ? [0, 90, 270, 180] : [90, 270, 0, 180];
      var modes = ['6', '11'];

      function resultType(data) {
        return detectIDType(data.text || '') || $('#idType').value;
      }
      function quality(data) {
        var type = resultType(data);
        var parsed = parseID(data.text || '', type);
        var score = 0;
        if (parsed.full_name) score += 30;
        if (parsed.dob) score += 25;
        if (parsed.address) score += 20;
        if (parsed.id_number && idFormatValid(parsed.id_number, type)) score += 45;
        else if (parsed.id_number) score += 5;
        score += Math.min(100, Number(data.confidence) || 0) / 10;
        return score;
      }
      function bestOutput() {
        return outputs.slice().sort(function (a, b) { return quality(b) - quality(a); })[0];
      }
      function hasAllFields(data) {
        if (!data) return false;
        var type = resultType(data);
        var parsed = parseID(data.text || '', type);
        if (!parsed.full_name || !parsed.dob || !parsed.id_number ||
            !idFormatValid(parsed.id_number, type)) return false;
        return type === 'Passport' || !!parsed.address;
      }
      function runPass(canvas, angle, enhance, mode, rotatedWidth, rotatedHeight) {
        if (passCount >= maxPasses) return Promise.resolve(null);
        passCount++;
        return worker.setParameters({ tessedit_pageseg_mode: mode }).then(function () {
          return worker.recognize(canvas);
        }).then(function (result) {
          var data = result.data || {};
          data.__angle = angle;
          data.__rotatedWidth = rotatedWidth;
          data.__rotatedHeight = rotatedHeight;
          data.__transform = canvas.__ocrTransform || null;
          outputs.push(data);
          return data;
        }).catch(function (error) {
          errors.push(error);
          console.warn('An OCR pass failed; continuing with other image treatments.', error);
          return null;
        });
      }
      function readOrientation(index) {
        if (index >= angles.length || passCount >= maxPasses) {
          return Promise.resolve(bestOutput());
        }
        var angle = angles[index];
        var source = rotateCanvas(img, angle);
        var normal = ocrCanvas(source, false);
        var enhanced = null;
        function attempt(canvas, enhance, mode) {
          return runPass(canvas, angle, enhance, mode, source.width, source.height)
            .then(function (data) { return data && hasAllFields(data) ? data : null; });
        }
        return attempt(normal, false, modes[0]).then(function (done) {
          if (done) return done;
          enhanced = ocrCanvas(source, true);
          return attempt(enhanced, true, modes[0]);
        }).then(function (done) {
          if (done) return done;
          return attempt(normal, false, modes[1]);
        }).then(function (done) {
          if (done) return done;
          return attempt(enhanced, true, modes[1]);
        }).then(function (done) {
          return done || readOrientation(index + 1);
        });
      }
      return readOrientation(0).then(function (best) {
        if (!best) throw errors[0] || new Error('The OCR engine returned no results.');
        return {
          text: best.text || '',
          confidence: typeof best.confidence === 'number' ? best.confidence : 0,
          lines: best.lines || [],
          angle: best.__angle || 0,
          rotatedWidth: best.__rotatedWidth || img.width,
          rotatedHeight: best.__rotatedHeight || img.height,
          transform: best.__transform || null
        };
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
      var options = new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.5 });
      return withTimeout(faceapi.detectSingleFace(media, options).withFaceLandmarks().withFaceDescriptor(), 8000);
    });
  }

  function descriptorFromOrientations(media) {
    var angles = [0, 90, 270, 180];
    function findFace(index) {
      if (index >= angles.length) return Promise.resolve(null);
      var candidate = rotateCanvas(media, angles[index]);
      return Promise.resolve().then(function () {
        return faceFromMedia(candidate);
      }).then(function (result) {
        if (!result) return findFace(index + 1);
        return {
          descriptor: Array.from(result.descriptor),
          box: result.box,
          angle: angles[index],
          width: candidate.width,
          height: candidate.height
        };
      }).catch(function () {
        return findFace(index + 1);
      });
    }
    return findFace(0);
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
  function fillScanReadout(fields) {
    fields = fields || {};
    setField('#scanName', fields.full_name);
    setField('#scanDob', fields.dob);
    setField('#scanAddress', fields.address);
    setField('#scanId', fields.id_number);
    // Philippine National ID has no expiration; default optional field to N/A.
    setField('#scanExpiry', fields.expiry || 'N/A');
    var r = $('#scanReadout'); if (r) r.hidden = false;
  }

  function checkIdImage(obj) {
    var width = obj.img.naturalWidth, height = obj.img.naturalHeight;
    if (Math.max(width, height) < 320 || Math.min(width, height) < 200) {
      throw new Error('The image is too small. Upload a clearer photo of the whole ID.');
    }
  }

  function readQRCode(image) {
    var source = resizedCanvas(image, MAX_DIM);
    var angles = [0, 90, 270, 180];
    function detectWithJsQR(index) {
      if (index >= angles.length) return Promise.resolve(null);
      var candidate = rotateCanvas(source, angles[index]);
      if (typeof window.jsQR !== 'function') return Promise.resolve(null);
      try {
        var imageData = candidate.getContext('2d').getImageData(
          0, 0, candidate.width, candidate.height);
        var code = window.jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth'
        });
        return Promise.resolve(code && code.data ? code.data : detectWithJsQR(index + 1));
      } catch (error) {
        return detectWithJsQR(index + 1);
      }
    }
    if (typeof window.BarcodeDetector !== 'function') return detectWithJsQR(0);
    var detector;
    try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); }
    catch (error) { return detectWithJsQR(0); }
    function detectNative(index) {
      if (index >= angles.length) return Promise.resolve(null);
      var candidate = rotateCanvas(source, angles[index]);
      return Promise.resolve().then(function () { return detector.detect(candidate); })
        .then(function (codes) {
          var value = (codes || []).map(function (code) { return code.rawValue || ''; })
            .filter(Boolean).join('\n');
          return value || detectNative(index + 1);
        }).catch(function () { return detectNative(index + 1); });
    }
    return detectNative(0).then(function (result) {
      return result || detectWithJsQR(0);
    });
  }

  // Keep the loading state bounded if image decoding or OCR stalls.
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
    var restartRequired = false;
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
            // Keep the color canvas for face matching; OCR processes a grayscale copy.
            var canvas = resizedCanvas(obj.img, MAX_DIM);
            var ocrPromise = withTimeout(ocrImage(canvas), 45000).then(function (ocr) {
              return ocr || {};
            });
            var qrPromise = readQRCode(obj.img);
            var facePromise = descriptorFromOrientations(canvas).catch(function () { return null; });
            $('#scanStatus').textContent = 'Reading text and finding the face on the ID…';
            return Promise.all([ocrPromise, qrPromise, facePromise]).then(function (parts) {
              var ocr = parts[0], qrText = parts[1] || '', text = String(ocr.text || '');
              if (!text.trim() && !qrText.trim()) {
                throw new Error('No readable ID text was detected and no PhilSys QR data was decoded. Use a clear, close photo of the full ID.');
              }
              var detectedType = detectIDType(text) || detectIDType(qrText) || $('#idType').value;
              var faceInfo = parts[2] || null;
              var fields = parseID(text, detectedType);
              if (detectedType === 'Philippine National ID') {
                var geometryNumber = selectPhilSysNumber(ocr, faceInfo, canvas.width, canvas.height);
                if (geometryNumber) fields.id_number = geometryNumber;
              }
              return {
                fields: fields, descriptor: faceInfo && faceInfo.descriptor, face: faceInfo,
                ocr_text: text, qr_text: qrText, detected_type: detectedType
              };
            });
          });
        })();

    updateScanProgress(0.5);
    return withTimeout(task, 55000).then(function (result) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      state.fields = result.fields;
      state.idDescriptor = result.descriptor; state.ocr_text = result.ocr_text || state.ocr_text || '';
      return api(cfg.urls.scan, {
        id_type: result.detected_type || $('#idType').value,
        id_descriptor: state.idDescriptor || null,
        ocr_text: state.ocr_text,
        qr_text: result.qr_text || '',
        id_number_hint: result.fields.id_number || ''
      }).then(function (data) {
        state.fields = data.fields || {};
        if (state.fields.id_type) $('#idType').value = state.fields.id_type;
        cfg.stage = data.stage || cfg.stage;
        fillScanReadout(state.fields);
        updateScanProgress(1);
        $('#scanStatus').textContent = state.fields.id_type === 'Passport' && !state.fields.address
          ? 'Review the extracted fields. Enter your current address below; passports do not include a residential address.'
          : 'Review and correct the extracted fields before continuing.';
        setStep('scan');
        applyTypeSchema();
        fillScanReadout(state.fields);
        showMessage('ID read. Review the details and correct any mistakes before continuing.', 'info');
      });
    }).catch(function (err) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      var d = err.data || {};
      var timedOut = err.message === 'TIMEOUT';
      // Graceful manual-review fallback: never stuck on the loading bar; recover progress.
      updateScanProgress(1);
      state.fields = {};
      fillScanReadout(state.fields);
      setStep(d.stage === 'scan' ? 'scan' : 'upload');
      var scanIssues = (d.missing || []).concat(d.problems || []).filter(function (reason, index, all) {
        return reason && all.indexOf(reason) === index;
      });
      var failureMessage = scanIssues.length
        ? 'Could not read: ' + scanIssues.join(', ') + '. Choose a clearer photo and try again.'
        : (err.message || 'The ID could not be scanned. Choose a clearer photo and retry.');
      if (scanIssues.length) {
        $('#scanStatus').textContent = failureMessage;
      } else if (!timedOut && err.message) {
        $('#scanStatus').textContent = err.message;
      }
      if (d.restart) {
        restartRequired = true;
        button.removeEventListener('click', scan);
        button.addEventListener('click', reset);
      }
      showMessage(timedOut
        ? 'Scanning is taking longer than expected. Choose a clearer photo and try again.'
        : failureMessage, timedOut ? 'info' : 'danger');
    }).then(function () {
      busy(button, false, restartRequired ? 'Start a new verification' : 'Proceed');
    });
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

  function descriptorDistance(left, right) {
    if (!left || !right || left.length !== 128 || right.length !== 128) return null;
    var sum = 0;
    for (var i = 0; i < 128; i++) {
      var delta = Number(left[i]) - Number(right[i]);
      if (!isFinite(delta)) return null;
      sum += delta * delta;
    }
    return Math.sqrt(sum);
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
            var distance = descriptorDistance(state.idDescriptor, reading.descriptor);
            if (distance === null || distance > 0.55) {
              throw new Error('The face did not match the ID. Please try again with the person shown on the ID.');
            }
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
        button.removeEventListener('click', captureFace);
        button.addEventListener('click', reset);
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
    $('#pfName').value = state.fields.full_name || '';
    $('#pfDob').value = state.fields.dob || '';
    $('#pfAddress').value = state.fields.address || '';
    $('#pfId').value = state.fields.id_number || '';
    $('#pfExpiry').value = state.fields.expiry || '';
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
      address: $('#pfAddress').value.trim(),
      id_number: $('#pfId').value.trim(),
      expiry: $('#pfExpiry').value,
      id_type: state.fields.id_type || $('#idType').value,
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
  $('#scanRetryBtn') && $('#scanRetryBtn').addEventListener('click', retryScan);
  function idvType() { var el = $("#idType"); return state.fields.id_type || (el ? el.value : ""); }
  function expiryRequired(t) { return t === "Driver's License" || t === "Passport"; }
  function addressRequired(t) { return t !== "Passport"; }
  function applyTypeSchema() {
    var exp = $("#scanExpiry"); var expField = exp && exp.closest ? exp.closest(".field") : null;
    if (expField) { expField.hidden = !expiryRequired(idvType()); }
    if (exp && !expiryRequired(idvType())) exp.value = "";
    var addr = $("#scanAddress"); var addrField = addr && addr.closest ? addr.closest(".field") : null;
    var passport = idvType() === 'Passport';
    var hint = $('#passportAddressHint');
    if (addrField) {
      addrField.setAttribute('data-address-required', addressRequired(idvType()) ? 'true' : 'false');
      addrField.classList.toggle('idv-passport-address', passport && !(addr && addr.value.trim()));
    }
    if (hint) hint.hidden = !(passport && !(addr && addr.value.trim()));
    var badge = $('#detectedIdType');
    if (badge && state.fields.id_type) {
      badge.textContent = 'Detected: ' + state.fields.id_type;
      badge.hidden = false;
    }
    var typeSelect = $('#idType');
    if (typeSelect) typeSelect.disabled = !!state.fields.id_type;
    if (addr) addr.required = true;
  }
  // Auto-fill personal step from ID; guest need not re-type what's on the ID.
  function fillPersonalForm(fields) {
    fields = fields || {};
    setField('#pfName', fields.full_name);
    setField('#pfDob', fields.dob);
    setField('#pfAddress', fields.address);
    setField('#pfId', fields.id_number);
    setField('#pfExpiry', fields.expiry || '');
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
  function proceedFromScan() {
    var btn = $('#scanProceedBtn');
    if (cfg.stage !== 'scan') {
      showMessage('Scan a valid ID before continuing.', 'danger');
      return;
    }
    busy(btn, true, 'Proceeding…');
    api(cfg.urls.updateFields, {
      full_name: $('#scanName').value.trim(),
      dob: $('#scanDob').value,
      address: $('#scanAddress').value.trim(),
      id_number: $('#scanId').value.trim(),
      expiry: $('#scanExpiry').value
    }).then(function (data) {
      state.fields = data.fields || state.fields;
      setStep('face');
      showMessage('ID details saved. Continue to face verification.', 'info');
    }).catch(function (err) {
      showMessage(err.message || 'Please correct the ID details before continuing.', 'danger');
    }).then(function () { busy(btn, false, 'Proceed'); });
  }
  function retryScan() {
    if (state.busy) return;
    var button = $('#scanRetryBtn');
    busy(button, true, 'Starting over…');
    api(cfg.urls.reset, {}).then(function (data) {
      cfg.verifyKey = data.verify_key;
      cfg.stage = 'upload';
      state.fields = {};
      state.idDescriptor = null;
      state.selfieDescriptor = null;
      state.frames = [];
      state.ocr_text = '';
      state.sample = false;
      var input = $('#idFile');
      if (input) input.value = '';
      fillScanReadout({});
      var badge = $('#detectedIdType');
      if (badge) badge.hidden = true;
      state.fields = {};
      var typeSelect = $('#idType');
      if (typeSelect) typeSelect.disabled = false;
      applyTypeSchema();
      setStep('upload');
      showMessage('Choose a clearer photo of the full ID and scan again.', 'info');
    }).catch(function (err) {
      showMessage(err.message || 'Could not restart the scan.', 'danger');
    }).then(function () { busy(button, false, 'Scan a different photo'); });
  }
  // Preload + cache OCR worker & face models early; warm again when ID/type chosen.
  function preloadModels() {
    try {
      getOcrWorker().catch(function (error) {
        console.warn('Local OCR preload failed; the scan will retry.', error);
      });
    } catch (error) {
      console.warn('Local OCR preload failed; the scan will retry.', error);
    }
    try { ensureFaceApi(); } catch (e) {}
  }
  preloadModels(); applyTypeSchema();
  var idFileEl = $('#idFile'); if (idFileEl) idFileEl.addEventListener('change', preloadModels);
  var idTypeEl = $('#idType'); if (idTypeEl) { idTypeEl.addEventListener('change', preloadModels); idTypeEl.addEventListener('change', applyTypeSchema); }
  var idvDlg = $('#identityDialog'); if (idvDlg) idvDlg.addEventListener('click', preloadModels);
  $('#captureBtn') && $('#captureBtn').addEventListener('click', captureFace);
  $('#finalBtn') && $('#personalForm').addEventListener('submit', finalize);
  $('#pfDob') && $('#pfDob').addEventListener('input', updatePersonalAge);
  $('#scanAddress') && $('#scanAddress').addEventListener('input', applyTypeSchema);
  $('#doneResetBtn') && $('#doneResetBtn').addEventListener('click', reset);
  window.addEventListener('beforeunload', stopCamera);

  if (cfg.modal) {
    var dialog = $('#identityDialog');
    if (dialog) {
      dialog.addEventListener('cancel', function (e) {
        e.preventDefault();
        window.location.assign(cfg.exitUrl);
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
  var closeButton = $('#idvClose');
  if (closeButton && cfg.modal) {
    closeButton.addEventListener('click', function () { window.location.assign(cfg.exitUrl); });
  }

  setStep(stepForStage(cfg.stage));
  if (cfg.stage !== 'upload') fillScanReadout(state.fields);
  if (cfg.stage === 'verified') fillPersonal();
})();
