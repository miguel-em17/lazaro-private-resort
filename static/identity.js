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
  var STAGE_STEP = { upload: 'upload', scan: 'face', face: 'face', personal: 'personal', verified: 'done' };
  var ID_TYPE_KEYWORDS = {
    'Philippine National ID': ['philippine national id', 'philippine nationa', 'philsys', 'national id'],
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
    return v.length >= 2 && /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .,'\-]*$/.test(v);
  }

  function looksLikeId(v) {
    return /^[A-Z0-9][A-Z0-9-]{4,}$/i.test(v) && v.length <= 40;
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

  function parseID(text) {
    var lines = String(text || '').split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var name = followingValue(lines, /^(?:full\s*name|name\s*of\s*holder)\b/i, looksLikeName, 6);
    if (!name) {
      var given = followingValue(lines, /^(?:mga\s*pangalan|given\s*names)\b/i, looksLikeName, 6);
      var last = followingValue(lines, /^(?:apelyido|last\s*name|surname)\b/i, looksLikeName, 6);
      name = [given, last].filter(Boolean).join(' ');
    }
    var dobRaw = followingValue(lines,
      /^(?:petsa\s*ng\s*kapanganakan|date\s*of\s*birth|birth\s*date|d\.?o\.?b\.?)\b/i,
      function (v) { return !!normalizeDate(v); }, 6);
    var address = followingValue(lines, /^(?:tirahan|address)\b/i,
      function (v) { return v.length >= 8 && /[A-Za-z]/.test(v); }, 6);
    var idNumber = followingValue(lines,
      /^(?:digital\s*id\s*number|id\s*(?:no\.?|number)|license\s*(?:no\.?|number)|passport\s*(?:no\.?|number)|umid\s*(?:no\.?|number))\b/i,
      looksLikeId, 6);
    if (!idNumber) {
      var found = String(text || '').toUpperCase().match(/\b([A-Z0-9]{4}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3}[-\s]?[A-Z0-9]{3,4})\b/);
      idNumber = found ? found[1] : '';
    }
    var expiryRaw = followingValue(lines, /^(?:expiry|expiration|valid\s*until|expires|hanggang)\b/i,
      function (v) { return !!normalizeDate(v); }, 6);
    return {
      full_name: name.slice(0, 80),
      dob: normalizeDate(dobRaw),
      address: address.slice(0, 180),
      id_number: idNumber.replace(/\s+/g, '-').toUpperCase().slice(0, 40),
      expiry: normalizeDate(expiryRaw),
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

  function ocrCanvas(img) {
    var scale = Math.max(1, Math.min(3, 1200 / img.naturalWidth));
    var canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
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
      return worker.setParameters({ tessedit_pageseg_mode: '12' }).then(function () {
        return worker.recognize(ocrCanvas(img));
      }).then(function (out) {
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

  function faceFromMedia(media) {
    return ensureFaceApi().then(function () {
      var options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 });
      return faceapi.detectSingleFace(media, options).withFaceLandmarks().withFaceDescriptor();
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

  function fillScanReadout(fields) {
    $('#scanName').textContent = fields.full_name || '—';
    $('#scanDob').textContent = fields.dob || '—';
    $('#scanAddress').textContent = fields.address || '—';
    $('#scanId').textContent = fields.id_number || '—';
    $('#scanExpiry').textContent = fields.expiry || '—';
    $('#scanReadout').hidden = false;
  }

  function checkIdImage(obj) {
    if (obj.img.naturalWidth < 480 || obj.img.naturalHeight < 300) {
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
  $('#finalBtn') && $('#personalForm').addEventListener('submit', finalize);
  $('#pfDob') && $('#pfDob').addEventListener('input', updatePersonalAge);
  $('#doneResetBtn') && $('#doneResetBtn').addEventListener('click', reset);
  window.addEventListener('beforeunload', stopCamera);

  if (cfg.modal) {
    var dialog = $('#identityDialog');
    if (dialog) {
      dialog.addEventListener('cancel', function (e) {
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
  if (cfg.stage === 'verified') fillPersonal();
})();
