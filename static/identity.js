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
  var STEP_ORDER = ['upload', 'scan', 'face', 'match', 'personal', 'done'];
  var STAGE_STEP = { upload: 'upload', scan: 'face', face: 'match', personal: 'personal', verified: 'done' };
  var ID_TYPE_KEYWORDS = {
    'Philippine National ID': ['philippine national id', 'philsys', 'national id'],
    "Driver's License": ["driver's license", 'drivers license', 'driver license',
      'drivers licence', 'driving licence'],
    'Passport': ['passport'],
    'UMID': ['umid', 'unified multi-purpose id', 'unified multipurpose id']
  };
  var GUIDES = [
    'Look straight at the camera',
    'Turn your head slightly to the left',
    'Turn your head slightly to the right',
    'Move a little closer',
    'Move a little farther back',
    'Keep your entire face visible with even lighting'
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
    $$('[data-idv-step]').forEach(function (section) {
      section.hidden = section.getAttribute('data-idv-step') !== step;
      if (!section.hidden) section.classList.remove('idv-invalid');
    });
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

  function normalizeDate(raw) {
    var s = String(raw || '').trim().replace(/[.\/]/g, '-');
    var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    var y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
      if (!m) return '';
      mo = +m[1]; d = +m[2]; y = +m[3];
    }
    var date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return '';
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function valueAfter(lines, pattern) {
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(pattern);
      if (!m) continue;
      var inline = lines[i].slice(m[0].length).trim();
      if (inline) return inline;
      if (lines[i + 1]) return lines[i + 1].trim();
    }
    return '';
  }

  function parseID(text) {
    var lines = String(text || '').split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var idNumber = valueAfter(lines, /^(?:id\s*(?:no\.?|number)|license\s*(?:no\.?|number)|passport\s*(?:no\.?|number)|umid\s*(?:no\.?|number))\s*[:\-]?\s*/i);
    var pattern = /\b([A-Z0-9]{4}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3,4})\b/;
    if (!idNumber) {
      var found = String(text || '').toUpperCase().match(pattern);
      idNumber = found ? found[1] : '';
    }
    return {
      full_name: valueAfter(lines, /^(?:full\s*name|name\s*of\s*holder|name)\s*[:\-]?\s*/i).slice(0, 80),
      dob: normalizeDate(valueAfter(lines, /^(?:d\.?o\.?b\.?|date\s*of\s*birth|birth\s*date)\s*[:\-]?\s*/i)),
      address: valueAfter(lines, /^(?:address|present\s*address|home\s*address)\s*[:\-]?\s*/i).slice(0, 180),
      id_number: idNumber.replace(/\s+/g, '-').toUpperCase().slice(0, 40),
      expiry: normalizeDate(valueAfter(lines, /^(?:expiry|expiration|valid\s*until|expires)\s*[:\-]?\s*/i)),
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

  function ocrImage(img) {
    if (typeof Tesseract === 'undefined') throw new Error('The local OCR library did not load.');
    var base = cfg.vendor.tesseract.replace(/\/$/, '');
    updateScanProgress(0.08);
    return Tesseract.createWorker('eng', 1, {
      workerPath: base + '/worker.min.js',
      corePath: base + '/core',
      langPath: base + '/lang',
      logger: function (m) {
        if (m.status === 'recognizing text') updateScanProgress(0.2 + (m.progress || 0) * 0.6);
      }
    }).then(function (worker) {
      $('#scanStatus').textContent = 'Reading the ID text…';
      return worker.recognize(img).then(function (out) {
        return worker.terminate().then(function () {
          return {
            text: (out.data && out.data.text) || '',
            confidence: out.data && typeof out.data.confidence === 'number' ? out.data.confidence : 0
          };
        });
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

  function descriptorFromMedia(media) {
    return ensureFaceApi().then(function () {
      var options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 });
      return faceapi.detectSingleFace(media, options).withFaceLandmarks().withFaceDescriptor();
    }).then(function (result) {
      return result ? Array.from(result.descriptor) : null;
    });
  }

  function fillScanReadout(fields) {
    $('#scanName').textContent = fields.full_name || '—';
    $('#scanDob').textContent = fields.dob || '—';
    $('#scanAddress').textContent = fields.address || '—';
    $('#scanId').textContent = fields.id_number || '—';
    $('#scanExpiry').textContent = fields.expiry || '—';
    $('#scanReadout').hidden = false;
  }

  function checkIdImage(obj) {
    if (obj.img.naturalWidth < 600 || obj.img.naturalHeight < 350) {
      throw new Error('The image is too small. Upload a clearer photo of the whole ID.');
    }
  }

  function checkOcrText(text, confidence) {
    var lower = String(text || '').toLowerCase();
    var type = $('#idType').value;
    var words = ID_TYPE_KEYWORDS[type] || [];
    if (!words.some(function (w) { return lower.indexOf(w) >= 0; })) {
      throw new Error('The uploaded image does not appear to be a ' + type +
        '. Select the ID it actually shows.');
    }
    if (lower.length < 40 || confidence < 30) {
      throw new Error('The ID text is too unclear. Upload a sharper, straight-on photo.');
    }
  }

  function scan() {
    if (state.busy) return;
    var button = $('#scanBtn');
    busy(button, true, 'Scanning…');
    showMessage('');
    setStep('scan');
    updateScanProgress(0.03);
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
            return ocrImage(obj.img).then(function (ocr) {
              checkOcrText(ocr.text, ocr.confidence);
              var parsed = parseID(ocr.text);
              $('#scanStatus').textContent = 'Finding the face on the ID…';
              return descriptorFromMedia(obj.img).then(function (descriptor) {
                return { fields: parsed, descriptor: descriptor, ocr_text: ocr.text };
              });
            });
          });
        })();

    return task.then(function (result) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      state.fields = result.fields;
      state.idDescriptor = result.descriptor;
      fillScanReadout(state.fields);
      updateScanProgress(0.9);
      $('#scanStatus').textContent = 'Checking that all required fields are readable…';
      return api(cfg.urls.scan, Object.assign({}, result.fields, {
        id_type: $('#idType').value, id_descriptor: result.descriptor,
        ocr_text: result.ocr_text || ''
      }));
    }).then(function (data) {
      state.fields = data.fields || state.fields;
      updateScanProgress(1);
      cfg.stage = data.stage || cfg.stage;
      setStep(stepForStage(data.stage));
      showMessage(data.message, 'success');
    }).catch(function (err) {
      if (loaded) URL.revokeObjectURL(loaded.url);
      var d = err.data || {};
      setStep(d.stage ? stepForStage(d.stage) : 'upload');
      if (d.missing && d.missing.length) {
        fillScanReadout(state.fields || {});
        $('#scanStatus').textContent = 'Could not read: ' + d.missing.join(', ') + '.';
        if (d.restart) {
          $('#scanBtn').textContent = 'Start a new verification';
          $('#scanBtn').onclick = reset;
        }
      }
      showMessage(err.message || 'The ID could not be scanned.', 'danger');
    }).then(function () { busy(button, false, 'Upload & scan ID'); });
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

  function captureFace() {
    if (state.busy) return;
    var button = $('#captureBtn');
    busy(button, true, 'Capturing…');
    showMessage('');
    $('#recaptureBtn').hidden = true;

    var chain;
    if (state.sample) {
      chain = GUIDES.reduce(function (p, text, i) {
        return p.then(function () {
          $('#faceGuide').textContent = text;
          // Keep synthetic frames close to the sample ID descriptor so the
          // demo can complete the match without a real camera.
          state.frames.push(sampleDescriptor(1 + i * 0.0005));
          return wait(180);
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
        return GUIDES.reduce(function (p, text) {
          return p.then(function () {
            $('#faceGuide').textContent = text;
            return wait(1200).then(function () { return descriptorFromMedia($('#faceVideo')); });
          }).then(function (descriptor) {
            if (descriptor) state.frames.push(descriptor);
          });
        }, Promise.resolve());
      });
    }

    return chain.then(function () {
      stopCamera();
      if (state.frames.length < 3) throw new Error('Could not detect a clear face. Check lighting and try again.');
      var average = averageDescriptors(state.frames);
      state.selfieDescriptor = average;
      $('#faceGuide').textContent = 'Face registered';
      return api(cfg.urls.register, { selfie_descriptor: average, frames: state.frames.length });
    }).then(function (data) {
      cfg.stage = data.stage || cfg.stage;
      setStep(stepForStage(data.stage));
      showMessage(data.message, 'success');
      $('#recaptureBtn').hidden = false;
    }).catch(function (err) {
      stopCamera();
      setStep(err.data && err.data.stage ? stepForStage(err.data.stage) : 'face');
      showMessage(err.message || 'Face capture failed.', 'danger');
    }).then(function () { busy(button, false, 'Start face capture'); });
  }

  function distance(a, b) {
    if (!a || !b || a.length !== b.length) return null;
    var sum = 0;
    for (var i = 0; i < a.length; i++) sum += Math.pow(a[i] - b[i], 2);
    return Number(Math.sqrt(sum).toFixed(4));
  }

  function matchFace() {
    if (state.busy) return;
    var button = $('#matchBtn');
    busy(button, true, 'Comparing…');
    showMessage('');
    var score = distance(state.idDescriptor, state.selfieDescriptor);
    return api(cfg.urls.match, { match_score: score }).then(function (data) {
      if (data.score !== undefined) $('#matchScore').textContent = Number(data.score).toFixed(4);
      cfg.stage = data.stage || cfg.stage;
      fillPersonal();
      setStep(stepForStage(data.stage));
      showMessage(data.message, 'success');
    }).catch(function (err) {
      var d = err.data || {};
      if (d.score !== undefined && d.score !== null) $('#matchScore').textContent = Number(d.score).toFixed(4);
      setStep(d.stage ? stepForStage(d.stage) : 'match');
      showMessage(err.message || 'Face matching failed.', 'danger');
      if (d.restart) {
        $('#matchBtn').textContent = 'Start a new verification';
        $('#matchBtn').onclick = reset;
      }
    }).then(function () { busy(button, false, 'Run face match'); });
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
      id_type: $('#idType').value || state.fields.id_type,
      next: cfg.nextUrl,
      consent: true
    }).then(function (data) {
      $('#continueBtn').href = data.next_url || cfg.nextUrl;
      $('#doneName').textContent = $('#pfName').value.trim();
      $('#doneIdType').textContent = data.id_type || 'Valid ID';
      $('#doneRecord').textContent = '#' + data.verify_id;
      if (data.score !== undefined) $('#doneScore').textContent = Number(data.score).toFixed(3);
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
  $('#captureBtn') && $('#captureBtn').addEventListener('click', captureFace);
  $('#recaptureBtn') && $('#recaptureBtn').addEventListener('click', function () {
    state.frames = []; state.selfieDescriptor = null; stopCamera(); setStep('face');
  });
  $('#redoFaceBtn') && $('#redoFaceBtn').addEventListener('click', function () {
    state.frames = []; state.selfieDescriptor = null; setStep('face');
  });
  $('#matchBtn') && $('#matchBtn').addEventListener('click', matchFace);
  $('#finalBtn') && $('#personalForm').addEventListener('submit', finalize);
  $('#pfDob') && $('#pfDob').addEventListener('input', updatePersonalAge);
  $('#doneResetBtn') && $('#doneResetBtn').addEventListener('click', reset);
  window.addEventListener('beforeunload', stopCamera);

  if (cfg.modal) {
    $$('[data-idv-close]').forEach(function (b) { b.addEventListener('click', closeModal); });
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
  if (cfg.stage === 'verified') fillPersonal();
})();
