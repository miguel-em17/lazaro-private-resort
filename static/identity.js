/* Identity verification wizard: image processing runs in the browser.
   Recognized OCR text is sent transiently for server-side parsing; images stay local. */
(function () {
  'use strict';
  var cfg = window.LZ_VERIFY;
  if (!cfg) return;
  var BUILD = 'hybrid-reader-v30-adaptive';
  if (cfg.build !== BUILD) {
    var warning = document.querySelector('#idvMessage');
    if (warning) { warning.hidden = false; warning.querySelector('span').textContent = 'Identity scanner versions do not match. Restart Flask and reload this page.'; }
    var start = document.querySelector('#scanBtn'); if (start) start.disabled = true;
    return;
  }

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };
  var STEP_ORDER = ['upload', 'scan', 'face', 'personal', 'done'];
  var STAGE_STEP = { upload: 'upload', scan: 'scan', face: 'face', personal: 'personal', verified: 'done' };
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
    ['#idType', '#idFile', '#idBackFile'].forEach(function (sel) {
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
      cache: 'no-store',
      body: JSON.stringify(Object.assign({ verify_key: cfg.verifyKey, reader_build: BUILD }, body || {}))
    }).then(function (res) {
      if (res.headers.get('X-Identity-Build') !== BUILD) {
        throw new Error('The running server is not using identity build ' + BUILD + '. Restart Flask and reload this page.');
      }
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
    var s = String(raw || '').trim().replace(/[–—]/g, '-').replace(/\s*[-.\/]\s*/g, '-');
    if (/^\d{1,4}\s+\d{1,2}\s+\d{1,4}$/.test(s)) s = s.replace(/\s+/g, '-');
    s = s.replace(/([A-Za-z])-(?=\s*\d)/g, '$1 ').replace(/(\d)-(?=[A-Za-z])/g, '$1 ');
    var y, mo, d, m;
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
      if (m) { mo = +m[1]; d = +m[2]; y = +m[3]; if (mo > 12 && d <= 12) { var swap = mo; mo = d; d = swap; } }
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
    if (/\b(?:LAND TRANSPORTATION OFFICE|DRIVER'?S LICEN[CS]E|DRIVER LICEN[CS]E|LTO)\b/.test(s)) return "Driver's License";
    if (/\b(?:UNIFIED MULTI[- ]?PURPOSE ID|UMID|CRN)\b/.test(s)) return 'UMID';
    if (/\b(?:PHILIPPINE IDENTIFICATION|PHILIPPINE NATIONAL ID|PHILIPPINE NATIONA|PHILSYS|PAMBANSANG PAGKAKAKILANLAN|PCN|EPHILID|E-PHILID)\b/.test(s) ||
        (/DIGITAL ID NUMBER/.test(s) && /\b(?:APELYIDO|TIRAHAN|MGA PANGALAN)\b/.test(s))) return 'Philippine National ID';
    if (/\b(?:PASAPORTE|PASSPORT)\b/.test(s) || /(?:^|\n)\s*(?:P<PHL|PPPHL)/i.test(String(text || ''))) return 'Passport';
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
        if (/\b(?:full\s*name|given\s*names?|first\s*name|middle\s*name|last\s*name|surname|apelyido|mga\s*pangalan|date\s*of\s*birth|kapanganakan|address|tirahan|id\s*number|expiry|expiration|crn|pcn)\b/i.test(v)) break;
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
    var dobRaw = '';
    var dobLabel = /\b(?:petsa\s*ng\s*kapanganakan|kapanganakan|date\s*of\s*birth|birth\s*date|d\.?\s*o\.?\s*b\.?)\b/i;
    function extractDob(value) {
      value = value.split(/\b(?:expiry|expiration|valid\s*until|expires|hanggang)\b/i)[0];
      var matches = value.match(/\b(?:\d{4}\s*[-/. ]\s*\d{1,2}\s*[-/. ]\s*\d{1,2}|\d{1,2}\s*[-/. ]\s*\d{1,2}\s*[-/. ]\s*\d{4}|[A-Za-z]+\.?[ -]+\d{1,2}\s*,?\s*[- ]?\s*\d{4}|\d{1,2}[ -]+[A-Za-z]+\.?[ ,.-]+\d{4})\b/g) || [];
      var dates = Array.from(new Set(matches.map(normalizeDate).filter(Boolean)));
      return dates.length === 1 ? dates[0] : '';
    }
    for (var i = 0; i < lines.length && !dobRaw; i++) {
      var label = dobLabel.exec(lines[i]);
      if (!label) continue;
      dobRaw = extractDob(lines[i].slice(label.index + label[0].length));
      for (var j = i + 1; j < Math.min(lines.length, i + 4) && !dobRaw; j++) {
        if (dobLabel.test(lines[j])) dobRaw = extractDob(lines[j].split(dobLabel).pop());
        else if (/\b(?:address|tirahan|expiry|expiration|valid\s*until|surname|apelyido|given\s*names?|middle\s*name|id\s*number|pcn|crn)\b/i.test(lines[j])) break;
        else dobRaw = extractDob(lines[j]);
      }
    }
    var address = multiLineValue(lines, /^(?:tirahan|address)\b/i,
      function (v) { return v.length >= 8 && /[A-Za-z]/.test(v); });
    var idNumber = detectedType === 'Passport' && mrzNumber ? mrzNumber : followingValue(lines,
      /^(?:digital\s*id\s*number|id\s*(?:no\.?|number)|license\s*(?:no\.?|number)|passport\s*(?:no\.?|number)|umid\s*(?:no\.?|number))\b/i,
      looksLikeId, 6);
    if (!idNumber) {
      var found = String(text || '').toUpperCase().match(/\b([A-Z0-9]{4}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3,4})\b/);
      idNumber = found ? found[1] : '';
    }
    // Philippine National ID: prefer the 16-digit PhilSys number above the face; NOT 6-char DIGITAL ID NUMBER.
    var isNationalId = detectedType
      ? detectedType === 'Philippine National ID'
      : /\b(?:philippine national id|philsys|pambansang pagkakakilanlan)\b/i.test(text);
    if (isNationalId) {
      var raw = String(text || '').toUpperCase().replace(/[–—−‑]/g, '-');
      var numbers = new Set();
      var pattern = /(?:^|[^A-Z0-9])([0-9]{4}(?:[ \t.\-]*[0-9]{4}){3})(?![A-Z0-9])/g;
      var match;
      while ((match = pattern.exec(raw))) numbers.add(match[1].replace(/\D/g, ''));
      var wrapped = /^\s*([0-9]{4}[ \t.\-]+[0-9]{4}[ \t.\-]*\n[ \t]*[0-9]{4}[ \t.\-]+[0-9]{4})[ \t]*$/gm;
      while ((match = wrapped.exec(raw))) numbers.add(match[1].replace(/\D/g, ''));
      idNumber = '';
      if (numbers.size === 1) idNumber = Array.from(numbers)[0].match(/.{4}/g).join('-');
      else if (!numbers.size) {
        var codes = new Set();
        var label = /\bDIG[I1L]TAL\s*[I1L]D\s*(?:NUMBER|NUM8ER|N0\.?|NO\.?|#)\s*[:./-]*[ \t]*/g;
        while ((match = label.exec(raw))) {
          var tail = raw.slice(label.lastIndex).split('\n');
          var code = (tail[0].trim() || tail[1] || '').trim().replace(/^[ :;,.|]+|[ :;,.|]+$/g, '').replace(/[ \t-]/g, '');
          if (/^(?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6}$/.test(code)) codes.add(code);
        }
        if (codes.size === 1) idNumber = Array.from(codes)[0];
      }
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
  function trimWhite(canvas) { try { var ctx=canvas.getContext('2d'), w=canvas.width, h=canvas.height, data=ctx.getImageData(0,0,w,h).data, minX=w,minY=h,maxX=0,maxY=0; for(var y=0;y<h;y++){for(var x=0;x<w;x++){var i=(y*w+x)*4; if(data[i]<235||data[i+1]<235||data[i+2]<235){ if(x<minX)minX=x; if(x>maxX)maxX=x; if(y<minY)minY=y; if(y>maxY)maxY=y; }}} if(maxX<=minX||maxY<=minY) return canvas; var pad=4, cx=Math.max(0,minX-pad), cy=Math.max(0,minY-pad), cw=Math.min(w-cx,(maxX-minX)+2*pad), ch=Math.min(h-cy,(maxY-minY)+2*pad); var out=document.createElement('canvas'); out.width=cw; out.height=ch; out.getContext('2d').drawImage(canvas,cx,cy,cw,ch,0,0,cw,ch); return out; } catch(e){ return canvas; } }
  function ocrCanvas(img, enhance) {
    var canvas = resizedCanvas(img, 2200);
    if (enhance) {
      var scale = Math.min(3, 2200 / Math.max(canvas.width, canvas.height));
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
    return trimWhite(canvas);
  }

  // Cache a single Tesseract worker + loaded language data; never recreate per scan.
  var ocrWorker = null, ocrWorkerPromise = null, ocrGeneration = 0;
  var faceModelsPromise = null;
  function resetOcrWorker() {
    ocrGeneration++;
    var old = ocrWorker;
    ocrWorker = null; ocrWorkerPromise = null;
    if (old) Promise.resolve(old.terminate()).catch(function () {});
  }
  function getOcrWorker() {
    if (ocrWorker) return Promise.resolve(ocrWorker);
    if (ocrWorkerPromise) return ocrWorkerPromise;
    var base = cfg.vendor.tesseract.replace(/\/$/, '');
    var generation = ocrGeneration;
    var rejectWorker;
    var workerFailure = new Promise(function (_, reject) { rejectWorker = reject; });
    var creation = Tesseract.createWorker('eng', 1, {
      workerPath: base + '/worker.min.js',
      corePath: base + '/core',
      errorHandler: function (error) { rejectWorker(new Error('Local OCR worker error: ' + String(error && error.message || error))); },
      langPath: base + '/lang',
      logger: function (m) {
        if (m.status === 'recognizing text' && state.busy && cfg.stage === 'upload' && generation === ocrGeneration) updateScanProgress(0.2 + (m.progress || 0) * 0.55);
      }
    }, {
      load_system_dawg: '0',
      load_freq_dawg: '0'
    }).then(function (worker) {
      if (generation !== ocrGeneration) { worker.terminate(); throw new Error('OCR restarted'); }
      return worker.setParameters({ tessedit_pageseg_mode: '6' })
        .then(function () { if (generation !== ocrGeneration) { worker.terminate(); throw new Error('OCR restarted'); } ocrWorker = worker; return worker; });
    });
    ocrWorkerPromise = Promise.race([creation, workerFailure]).catch(function (error) {
      if (generation === ocrGeneration) { ocrWorker = null; ocrWorkerPromise = null; }
      throw error;
    });
    return ocrWorkerPromise;
  }

  var fieldKeys = ['last_name','given_name','middle_name','suffix','dob','address','id_number','expiry'];
  var aliases = {last_name:['last name','surname','family name','apelyido'],given_name:['given names','given name','first name','mga pangalan'],middle_name:['middle name','gitnang pangalan','gitnang apelyido'],suffix:['suffix','name extension','name suffix'],dob:['date of birth','birth date','birthday','petsa ng kapanganakan','dob'],address:['address','tirahan','residential address'],id_number:['digital id number','philsys card number','id number','id no','card number','card no','pcn','passport no','passport number','license no','license number','crn','document no','umid no'],expiry:['expiration date','date of expiry','date of expiration','expiry date','expiry','expiration','valid until']};
  var fieldCanvas, fieldRegions = {};
  function normLabel(s){return s.toLowerCase().replace(/[^a-z0-9]/g,'');}
  function distance(a,b){var row=Array.from({length:b.length+1},function(_,i){return i;}); for(var i=1;i<=a.length;i++){var prev=row[0];row[0]=i;for(var j=1;j<=b.length;j++){var old=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));prev=old;}}return row[b.length];}
  function labelOf(text){var words=String(text||'').trim().split(/\s+/), best=null;fieldKeys.forEach(function(key){aliases[key].forEach(function(alias){var a=normLabel(alias);for(var n=1;n<=Math.min(words.length,alias.split(' ').length+1);n++){var b=normLabel(words.slice(0,n).join(' ')), d=distance(a,b);if(d<= (a.length>=8?2:a.length>=5?1:0)){var score=1-d/a.length;if(!best||score>best.score||(score===best.score&&a.length>best.length))best={key:key,score:score,length:a.length,count:n};}}});});return best;}
  function getLines(data){var lines=data.lines||[];if(!lines.length)(data.blocks||[]).forEach(function(b){(b.paragraphs||[]).forEach(function(p){lines=lines.concat(p.lines||[]);});});return lines.filter(function(l){return l.bbox&&String(l.text||'').trim();}).sort(function(a,b){return a.bbox.y0-b.bbox.y0;});}
  function locate(data,canvas){var lines=getLines(data), hits=lines.map(function(l){return {line:l,label:labelOf(l.text)};}).filter(function(x){return x.label;});var regions={};hits.forEach(function(hit){var l=hit.line,b=l.bbox,key=hit.label.key,h=Math.max(10,b.y1-b.y0), words=l.words||[], inline=String(l.text).trim().split(/\s+/).slice(hit.label.count).join(' ');var left=Math.max(0,b.x0-h*.4),top=b.y1, right=canvas.width, bottom=Math.min(canvas.height,b.y1+h*(key==='address'?9:3));var next=hits.filter(function(x){return x.line.bbox.y0>b.y1+h*.15&&Math.abs(x.line.bbox.x0-b.x0)<canvas.width*.35;})[0];if(next)bottom=Math.min(bottom,next.line.bbox.y0);if(inline&&words.length>hit.label.count&&!labelOf(inline.replace(/^\s*[/:|-]+\s*/,''))&&!/^(\/|:|-)$/.test(inline)){var w=words[hit.label.count].bbox;if(w){left=w.x0;top=b.y0;bottom=key==='address'?bottom:b.y1+h*.2;right=key==='address'?right:b.x1+h*.3;}}else{var value=lines.find(function(x){return x.bbox.y0>=b.y1-2&&x.bbox.y0<bottom&&Math.abs(x.bbox.x0-b.x0)<canvas.width*.22&&!labelOf(x.text);});if(value){left=Math.max(0,Math.min(left,value.bbox.x0-h*.3));top=Math.max(b.y1,value.bbox.y0-h*.15);if(key!=='address'){bottom=Math.min(bottom,value.bbox.y1+h*.25);right=Math.min(canvas.width,Math.max(value.bbox.x1+h*.6,b.x1));}}}if(bottom-top<5||right-left<10)return;var rect={left:Math.floor(left),top:Math.floor(top),width:Math.floor(right-left),height:Math.floor(bottom-top)};if(!regions[key]||hit.label.score>regions[key].score)regions[key]={rect:rect,score:hit.label.score};});return regions;}
  function remaining(deadline){var ms=deadline-Date.now();if(ms<=0)throw new Error('TIMEOUT');return ms;}
  async function recognizeBound(worker,image,mode,deadline,blocks){await withTimeout(worker.setParameters({tessedit_pageseg_mode:String(mode)}),Math.min(10000,remaining(deadline)));return withTimeout(worker.recognize(image,{}, {text:true,blocks:!!blocks}),Math.min(35000,remaining(deadline)));}
  // Digital National ID front: coordinates relative to the printed card, not the upload margins.
  var digitalLayout = {last_name:[.375,.307,.36,.055],given_name:[.375,.409,.36,.055],middle_name:[.375,.512,.36,.055],dob:[.375,.615,.36,.055],address:[.045,.785,.67,.105],id_number:[.025,.270,.28,.055]};
  function cardBounds(canvas){
    var w=canvas.width,h=canvas.height,d=canvas.getContext('2d').getImageData(0,0,w,h).data, rows=new Uint32Array(h),cols=new Uint32Array(w);
    for(var y=0;y<h;y++)for(var x=0;x<w;x++){var i=(y*w+x)*4,hi=Math.max(d[i],d[i+1],d[i+2]),lo=Math.min(d[i],d[i+1],d[i+2]);if(hi-lo>18&&hi>120){rows[y]++;cols[x]++;}}
    var x0=0,x1=w-1,y0=0,y1=h-1;
    while(x0<x1&&cols[x0]<h*.12)x0++;while(x1>x0&&cols[x1]<h*.12)x1--;
    while(y0<y1&&rows[y0]<w*.12)y0++;while(y1>y0&&rows[y1]<w*.12)y1--;
    var cw=x1-x0+1,ch=y1-y0+1;
    if(cw<w*.55||ch<h*.55||cw/ch<1.3||cw/ch>1.85)return null;
    var pad=Math.round(ch*.012);x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);x1=Math.min(w-1,x1+pad);y1=Math.min(h-1,y1+pad);
    return {left:x0,top:y0,width:x1-x0+1,height:y1-y0+1};
  }
  function layoutRegions(canvas,text){
    if($('#idType').value!=='Philippine National ID')return {};
    var normalized=normLabel(text);
    var evidence=[/pambansangpagkakakilanlan|philippinenationalid/.test(normalized), /apelyido|lastname/.test(normalized), /mgapangalan|givennames/.test(normalized), /tirahan|address/.test(normalized), /digitalid|\d{4}\s*-\s*\d{4}\s*-\s*\d{4}\s*-\s*\d{4}/i.test(text)];
    if(evidence.filter(Boolean).length<3 || !evidence[0])return {};
    var b=cardBounds(canvas);if(!b)return {};var result={};
    Object.keys(digitalLayout).forEach(function(k){var r=digitalLayout[k];result[k]={rect:{left:Math.round(b.left+r[0]*b.width),top:Math.round(b.top+r[1]*b.height),width:Math.round(r[2]*b.width),height:Math.round(r[3]*b.height)},score:1,layout:true};});return result;
  }
  async function discover(worker,deadline,force){
    await withTimeout(worker.setParameters({tessedit_char_whitelist:''}),remaining(deadline));var candidates=[fieldCanvas,rotateCanvas(fieldCanvas,180)],best=null;
    for(var i=0;i<candidates.length;i++){
      var canvas=candidates[i],r;try{r=await recognizeBound(worker,canvas,11,deadline,true);}catch(e){if(best){ocrDiagnostic('orientation-retry',e);break;}throw e;}var text=r.data.text||'',regions=locate(r.data,canvas),fixed=layoutRegions(canvas,text);
      // On the recognized digital layout, known value-only regions avoid bilingual label contamination.
      Object.keys(fixed).forEach(function(k){regions[k]=fixed[k];});
      var count=Object.keys(regions).length,score=count+Object.keys(fixed).length*2;
      if(!best||score>best.score)best={canvas:canvas,regions:regions,score:score,text:text};
      if(Object.keys(fixed).length||count>=6)break;
    }
    if(best){fieldCanvas=best.canvas;fieldRegions=best.regions;return best.text;}return '';
  }
  function cropVariant(canvas,rect,variant,key,fixed){var c=document.createElement('canvas'),scale=Math.min(5,Math.max(1,130/rect.height)),pad=18;c.width=Math.ceil(rect.width*scale)+pad*2;c.height=Math.ceil(rect.height*scale)+pad*2;var ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.imageSmoothingQuality='high';if(!fixed&&variant===1)ctx.filter='grayscale(1) contrast(1.6)';if(!fixed&&variant===2)ctx.filter='grayscale(1) contrast(2.1)';ctx.drawImage(canvas,rect.left,rect.top,rect.width,rect.height,pad,pad,rect.width*scale,rect.height*scale);if(fixed){var frame=ctx.getImageData(0,0,c.width,c.height),d=frame.data,threshold=(key==='id_number'?[80,110,140]:[95,115,135])[variant];for(var j=0;j<d.length;j+=4){var r=d[j],g=d[j+1],b=d[j+2],ink=key==='id_number'?(r<threshold&&b-r>25):(.299*r+.587*g+.114*b<threshold);d[j]=d[j+1]=d[j+2]=ink?0:255;}ctx.putImageData(frame,0,0);}return c;}
  async function regionRead(worker,canvas,rect,key,deadline,out){out=out||[];var fixed=!!(fieldRegions[key]&&fieldRegions[key].layout);for(var i=0;i<3;i++){await withTimeout(worker.setParameters({tessedit_char_whitelist:fixed&&key==='id_number'?'0123456789-':''}),remaining(deadline));var r=await recognizeBound(worker,cropVariant(canvas,rect,i,key,fixed),key==='address'?6:7,deadline,false);out.push(String(r.data.text||'').trim());if(out.length>=2&&out[0]&&out[0].replace(/\s+/g,' ').toUpperCase()===out[1].replace(/\s+/g,' ').toUpperCase())break;}return out;}
  function ocrDiagnostic(stage,error){
    var msg=String(error && error.message || '');
    var code=/TIMEOUT/i.test(msg)?'TIMEOUT':/worker|wasm|memory/i.test(msg)?'WORKER_FAILURE':/canvas|image|indexsize/i.test(msg)?'IMAGE_FAILURE':'OCR_FAILURE';
    console.warn('[ID OCR]',stage,code); return code;
  }
  function agreement(items){var counts={};return (items||[]).some(function(v){var k=String(v||'').trim().replace(/\s+/g,' ').toUpperCase();if(!k)return false;counts[k]=(counts[k]||0)+1;return counts[k]>=2;});}
  async function ocrImage(img,missing,deadline){
    fieldRegions={};fieldCanvas=resizedCanvas(img,2800);if(fieldCanvas.height>fieldCanvas.width*1.2)fieldCanvas=rotateCanvas(fieldCanvas,90);
    var out={},readings=[],errors=[],worker;
    var keys=['last_name','given_name','middle_name','dob','address','id_number','expiry','suffix'].filter(function(k){return !missing||missing.indexOf(k)>=0||k==='middle_name'||k==='suffix';});
    function failed(stage,e){errors.push(ocrDiagnostic(stage,e));resetOcrWorker();worker=null;}
    async function acquire(limit){if(!worker)worker=await withTimeout(getOcrWorker(),Math.min(35000,remaining(limit||deadline)));return worker;}
    var discoveryDeadline=Math.min(deadline,Date.now()+45000);
    try{await acquire(discoveryDeadline);var text=await discover(worker,discoveryDeadline,false);if(text.trim())readings.push(text);}catch(e){failed('label-discovery',e);}
    // Preserve general OCR even if label discovery or individual crops fail.
    var generalDeadline=Math.min(deadline,Date.now()+30000);
    for(var mode of [6,11]){if(Date.now()>=generalDeadline)break;try{await acquire(generalDeadline);await withTimeout(worker.setParameters({tessedit_char_whitelist:''}),remaining(generalDeadline));var r=await recognizeBound(worker,fieldCanvas,mode,generalDeadline,false);if(String(r.data.text||'').trim())readings.push(r.data.text);}catch(e){failed('general-pass-'+mode,e);}}
    // Re-locate using another recognition pass if the first discovery failed.
    if(!Object.keys(fieldRegions).length&&Date.now()<deadline){try{var retryDeadline=Math.min(deadline,Date.now()+15000);await acquire(retryDeadline);var t=await discover(worker,retryDeadline,true);if(t.trim()&&readings.length<3)readings.push(t);}catch(e){failed('label-retry',e);}}
    // Finish all attempts for one field before starting another. Reserve time for later fields.
    var located=keys.filter(function(k){return !!fieldRegions[k];});
    for(var index=0;index<located.length;index++){
      var key=located[index]; if(Date.now()>=deadline)break;
      var weights={last_name:25,given_name:25,middle_name:20,dob:15,address:40,id_number:25,expiry:10,suffix:5};
      var weightLeft=located.slice(index).reduce(function(n,k){return n+weights[k];},0);
      var fieldDeadline=Math.min(deadline,Date.now()+Math.floor(remaining(deadline)*weights[key]/weightLeft));
      for(var pass=0;pass<3&&!agreement(out[key])&&Date.now()<fieldDeadline;pass++){
        $('#scanStatus').textContent='Field '+(index+1)+' of '+located.length+': '+key.replace(/_/g,' ')+' — reading '+(pass+1)+' of 3…';
        try{await acquire(fieldDeadline);var region=fieldRegions[key],fixed=!!region.layout;
          await withTimeout(worker.setParameters({tessedit_char_whitelist:fixed&&key==='id_number'?'0123456789-':''}),remaining(fieldDeadline));
          var rr=await recognizeBound(worker,cropVariant(fieldCanvas,region.rect,pass,key,fixed),key==='address'?6:7,fieldDeadline,false);
          (out[key]||(out[key]=[])).push(String(rr.data.text||'').trim());
        }catch(e){failed('field-'+key,e);}
      }
      updateScanProgress(.5+.45*(index+1)/located.length);
    }
    console.info('[ID OCR] completed', {generalPasses:readings.length, locatedFields:Object.keys(fieldRegions), fieldPassCounts:Object.fromEntries(Object.keys(out).map(function(k){return [k,out[k].length];})), errors:errors});
    return {text:readings[0]||'',readings:readings.slice(0,3),field_readings:out,errors:errors};
  }
  function manualAvailable(on){var b=$('#manualFallback');if(b)b.hidden=!on;}
  async function rescanField(key){if(state.busy)return;if(!fieldCanvas){showMessage('Please scan the original ID again.','danger');return;}state.busy=true;var deadline=Date.now()+120000;var button=$('[data-rescan-field="'+key+'"]');if(button)button.disabled=true;try{$('#scanStatus').textContent='Locating '+key.replace(/_/g,' ')+'…';var worker=await withTimeout(getOcrWorker(),remaining(deadline));if(!fieldRegions[key])await discover(worker,deadline,true);if(!fieldRegions[key])throw new Error('Could not locate the printed label. Try a clearer ID photo.');var readings=await regionRead(worker,fieldCanvas,fieldRegions[key].rect,key,deadline);var d=await api(cfg.urls.rescanField,{field:key,readings:readings});state.fields=d.fields;fillScanReadout(state.fields);showMessage('Field rescanned. Review the result.','info');}catch(e){ocrDiagnostic('rescan-'+key,e);resetOcrWorker();manualAvailable(true);showMessage(e.data ? 'Field readings did not pass validation. Try again or use manual review.' : 'OCR rescan failed. Try again or use manual review.','danger');}finally{state.busy=false;if(button)button.disabled=false;$('#scanStatus').textContent='Review the locked extracted information.';}}

  function ensureFaceApi() {
    if (state.modelsLoaded) return Promise.resolve();
    if (faceModelsPromise) return faceModelsPromise;
    if (typeof faceapi === 'undefined') throw new Error('The local face library did not load.');
    var base = cfg.vendor.faceApi.replace(/\/$/, '') + '/models';
    $('#scanStatus').textContent = 'Loading local face models…';
    faceModelsPromise = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(base),
      faceapi.nets.faceLandmark68Net.loadFromUri(base),
      faceapi.nets.faceRecognitionNet.loadFromUri(base)
    ]).then(function () { state.modelsLoaded = true; }).catch(function (error) { faceModelsPromise = null; throw error; });
    return faceModelsPromise;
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
    var deadline = Date.now() + 17000;
    function findFace(index) {
      if (index >= angles.length || Date.now() >= deadline) return Promise.resolve(null);
      var candidate = rotateCanvas(media, angles[index]);
      return Promise.resolve().then(function () {
        return faceFromMedia(candidate);
      }).then(function (result) {
        return result ? Array.from(result.descriptor) : findFace(index + 1);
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
    fieldKeys.forEach(function(k){setField('#field_'+k,fields[k]);});
    setField('#scanDob', fields.dob);
    setField('#scanAddress', fields.address);
    setField('#scanId', fields.id_number);
    // Philippine National ID has no expiration; default optional field to N/A.
    setField('#scanExpiry', fields.expiry || '');
    var r = $('#scanReadout'); if (r) r.hidden = false;
  }

  function checkIdImage(obj) {
    var width = obj.img.naturalWidth, height = obj.img.naturalHeight;
    if (Math.max(width, height) < 320 || Math.min(width, height) < 200) {
      throw new Error('The image is too small. Upload a clearer photo of the whole ID.');
    }
  }

  function readQRCode(image) {
    var source = resizedCanvas(image, 2200);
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
            .filter(Boolean)[0];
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

  function usableQR(value) {
    if (!value || value.length > 4000) return false;
    try {
      var parsed = JSON.parse(value);
      function hasFields(obj, depth) {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 5) return false;
        return Object.keys(obj).some(function (key) {
          var k = key.toLowerCase().replace(/[^a-z0-9]/g, ''), v = obj[key];
          if (/^(subject|data|demographics|payload|credentialsubject|credential|vc)$/.test(k)) return hasFields(v, depth + 1);
          return /^(fullname|name|firstname|givenname|givennames|fname|firstnames|lastname|surname|familyname|lname|birthdate|dateofbirth|dob|pcn|philsyscardnumber|idnumber|digitalidnumber|licensenumber|passportnumber|crn|address|residentialaddress|expiry|expirationdate|dateofexpiry)$/.test(k) &&
            (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== '';
        });
      }
      return hasFields(parsed, 0);
    } catch (e) { return false; }
  }
  var previewUrl = '', previewAngle = 0, previewZoom = false;
  function clearIdPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = ''; $('#idPreviewImage').removeAttribute('src'); $('#idPreview').hidden = true;
  }
  function showIdPreview(file) {
    clearIdPreview(); previewAngle = 0; previewZoom = false;
    previewUrl = URL.createObjectURL(file); $('#idPreviewImage').src = previewUrl;
    $('#idPreviewImage').style.width = '100%'; $('#idPreviewImage').style.transform = 'none';
    $('#idPreview').hidden = false; $('#idPreview').open = true;
  }
  $('#idZoom').addEventListener('click', function () { previewZoom = !previewZoom; $('#idPreviewImage').style.width = previewZoom ? '200%' : '100%'; });
  $('#idRotate').addEventListener('click', function () { previewAngle = (previewAngle + 90) % 360; $('#idPreviewImage').style.transform = 'rotate(' + previewAngle + 'deg)'; });
  window.addEventListener('pagehide', clearIdPreview);
  function showSources(sources) {
    var ids = {last_name:'field_last_name',given_name:'field_given_name',middle_name:'field_middle_name',suffix:'field_suffix', dob:'scanDob', address:'scanAddress', id_number:'scanId', expiry:'scanExpiry'};
    Object.keys(ids).forEach(function (key) {
      var input = $('#' + ids[key]), field = input.closest('.field'), hint = field.querySelector('.idv-source');
      if (!hint) { hint = document.createElement('small'); hint.className = 'muted idv-source'; field.appendChild(hint); }
      hint.textContent = (sources || {})[key] || '';
      input.oninput = function () { hint.textContent = 'Edited by guest — check printed ID'; };
    });
  }

  function scan() {
    if (state.busy) return;
    var button = $('#scanBtn');
    var restartRequired = false;
    var scanDeadline;
    manualAvailable(false);
    busy(button, true, 'Scanning…');
    showMessage('');
    setStep('scan');
    $('#scanReadout').hidden = true;
    $('#qrStatus').textContent = '';
    $('#scanProceedBtn').disabled = true;
    $('#scanRetryBtn').disabled = true;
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
          return withTimeout(loadImage(file), 15000).catch(function (error) { throw new Error(error.message === 'TIMEOUT' ? 'The browser could not open the image within 15 seconds.' : error.message); }).then(function (obj) {
            loaded = obj;
            checkIdImage(obj);
            // Keep the color canvas for face matching; OCR processes a grayscale copy.
            var canvas = resizedCanvas(obj.img, MAX_DIM);
            // QR first; keep printed OCR for cross-checks and specimen detection.
            showIdPreview(file);
            $('#scanStatus').textContent = 'Looking for an optional QR code…';
            var faceTask = Promise.resolve().then(function () { return withTimeout(descriptorFromOrientations(canvas), 35000); }).catch(function () { return null; });
            var qrTask = withTimeout(readQRCode(obj.img), 8000).catch(function () { return null; });
            return qrTask.then(function (qrText) {
              var back = $('#idBackFile').files[0];
              if (!back || usableQR(qrText)) return qrText;
              return withTimeout(loadImage(back), 15000).then(function (backObj) {
                return withTimeout(readQRCode(backObj.img), 8000).then(function (value) {
                  URL.revokeObjectURL(backObj.url); return usableQR(value) ? value : (qrText || value);
                }, function () { URL.revokeObjectURL(backObj.url); return qrText; });
              }).catch(function () { return qrText; });
            }).then(function (qrText) {
              var detected = !!qrText, supported = usableQR(qrText);
              qrText = supported ? qrText : '';
              $('#qrStatus').textContent = supported ? 'QR data detected. Checking required fields…' :
                detected ? 'QR detected, but its data format is unsupported. Using printed details.' :
                'QR could not be decoded. Using printed details.';
              var type = $('#idType').value;
              var plan = qrText ? api(cfg.urls.scan, {preview_only:true, id_type:type, qr_text:qrText}) : Promise.resolve({missing:['printed fields']});
              return plan.then(function(plan) {
                if (!plan.missing.length) {
                  fieldCanvas=resizedCanvas(obj.img,2200);
                  $('#qrStatus').textContent = 'QR fields complete. Skipping OCR.';
                  return {text:'', readings:[]};
                }
                $('#scanStatus').textContent = 'Reading missing information from the printed ID…';
                scanDeadline = Date.now()+240000;
                return ocrImage(obj.img, qrText ? plan.missing : null, scanDeadline).catch(function(e){return {text:'', readings:[], errors:[ocrDiagnostic('scan',e)]};});
              }).then(function(printed) {
                return faceTask.then(function(descriptor) {
                  return {fields:{}, descriptor:descriptor, ocr_text:printed.text || '', ocr_readings:printed.readings || [], field_readings:printed.field_readings || {}, qr_text:qrText, detected_type:type, ocr_errors:printed.errors || []};
                });
              });
            });
          });
        })();

    updateScanProgress(0.5);
    return task.then(function (result) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      state.fields = result.fields;
      state.idDescriptor = result.descriptor; state.ocr_text = result.ocr_text || '';
      $('#scanStatus').textContent = 'Checking extracted fields with the server…';
      return api(cfg.urls.scan, {
        id_type: result.detected_type || $('#idType').value,
        id_descriptor: state.idDescriptor || null,
        ocr_text: state.ocr_text,
        ocr_readings: result.ocr_readings || [],
        field_readings: result.field_readings || {},
        qr_text: result.qr_text || ''
      }).then(function (data) {
        state.fields = data.fields || {};
        showSources(data.sources);
        manualAvailable(!!data.manual_review);
        if (result.qr_text) {
          var used = Object.keys(data.sources || {}).some(function (key) { return /^QR/.test(data.sources[key]); });
          $('#qrStatus').textContent = (data.conflicts || []).length ? 'QR and printed details differ. Check the marked fields.' :
            used ? 'QR information extracted. Missing fields may require review.' :
            'QR decoded, but no usable fields were extracted. Review the printed details.';
        }
        if (state.fields.id_type) $('#idType').value = state.fields.id_type;
        state.ocr_text = ''; // Do not retain the raw OCR text after the server has parsed it.
        cfg.stage = data.stage || cfg.stage;
        fillScanReadout(state.fields);
        updateScanProgress(1);
        $('#scanStatus').textContent = state.fields.id_type === 'Passport' && !state.fields.address
          ? 'Passports do not include a residential address. Use manual review if required.'
          : 'Review the locked extracted information. Rescan or request manual review if incorrect.';
        setStep('scan');
        applyTypeSchema();
        fillScanReadout(state.fields);
        $('#scanProceedBtn').disabled = false;
        $('#scanRetryBtn').disabled = false;
        showMessage(result.ocr_errors && result.ocr_errors.length ? 'Some OCR attempts failed ('+Array.from(new Set(result.ocr_errors)).join(', ')+'). Rescan missing fields or use manual review.' : '', result.ocr_errors && result.ocr_errors.length ? 'danger' : 'info');
      });
    }).catch(function (err) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      var d = err.data || {};
      var timedOut = err.message === 'TIMEOUT';
      if (timedOut) resetOcrWorker();
      updateScanProgress(1);
      state.ocr_text = '';
      state.fields = {};
      fillScanReadout(state.fields);
      setStep('upload');
      var failureMessage = err.message || 'The ID reader could not complete the request.';
      if (d.stage === 'scan') {
        // A previous request may have succeeded even if the response was lost.
        failureMessage = 'This ID was already read. Reload the page to review the saved information.';
      }
      $('#scanStatus').textContent = failureMessage;
      if (d.restart) {
        restartRequired = true;
        button.removeEventListener('click', scan);
        button.addEventListener('click', reset);
      }
      manualAvailable(true);
      showMessage(failureMessage, 'danger');
    }).then(function () {
      $('#scanProceedBtn').disabled = false;
      $('#scanRetryBtn').disabled = false;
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
    if (!state.selfieDescriptor) {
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
      manualAvailable(true);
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
      badge.textContent = 'ID type: ' + state.fields.id_type;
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
    if (state.busy) return;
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
      clearIdPreview();
      setStep('face');
      showMessage('ID details saved. Continue to face verification.', 'info');
    }).catch(function (err) {
      manualAvailable(true);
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
      manualAvailable(false);
      state.fields = {};
      state.idDescriptor = null;
      state.selfieDescriptor = null;
      state.frames = [];
      state.ocr_text = '';
      state.sample = false;
      var input = $('#idFile');
      if (input) input.value = '';
      $('#idBackFile').value = ''; clearIdPreview(); showSources({}); $('#qrStatus').textContent = '';
      fillScanReadout({});
      var badge = $('#detectedIdType');
      if (badge) badge.hidden = true;
      state.fields = {};
      var typeSelect = $('#idType');
      if (typeSelect) typeSelect.disabled = false;
      applyTypeSchema();
      setStep('upload');
      showMessage('Choose an ID photo to scan again.', 'info');
    }).catch(function (err) {
      showMessage(err.message || 'Could not restart the scan.', 'danger');
    }).then(function () { busy(button, false, 'Scan a different photo'); });
  }
  // Preload + cache OCR worker & face models early; warm again when ID/type chosen.
  function preloadModels() {
    try { ensureFaceApi().catch(function () {}); } catch (error) {}
  }
  console.info('Identity scanner build: ' + BUILD);
  applyTypeSchema();
  var idFileEl = $('#idFile'); if (idFileEl) idFileEl.addEventListener('change', preloadModels);
  var idTypeEl = $('#idType'); if (idTypeEl) { idTypeEl.addEventListener('change', applyTypeSchema); }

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

  $$('[data-rescan-field]').forEach(function(b){b.onclick=function(){rescanField(b.dataset.rescanField);};});
  setStep(stepForStage(cfg.stage));
  if (cfg.stage !== 'upload') fillScanReadout(state.fields);
  if (cfg.stage === 'verified') fillPersonal();
})();

(function () {
  var cfg = window.LZ_VERIFY, button = document.getElementById('manualFallback');
  if (!cfg || !button) return;
  button.addEventListener('click', async function () {
    button.disabled = true;
    try {
      var response = await fetch(cfg.urls.manual, {method:'POST', credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-CSRF-Token':cfg.csrf},
        body:JSON.stringify({verify_key:cfg.verifyKey})});
      if (!response.ok) throw new Error('Manual review unavailable.');
      window.location.assign(cfg.nextUrl);
    } catch(e) { button.disabled = false; alert(e.message); }
  });
})();
