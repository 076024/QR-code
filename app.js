/* QR Studio — client-side QR code generator */
(function () {
  'use strict';

  var QR = window.qrcode;
  if (QR && QR.stringToBytesFuncs && QR.stringToBytesFuncs['UTF-8']) {
    QR.stringToBytes = QR.stringToBytesFuncs['UTF-8'];
  }

  var MODES = ['text', 'wifi', 'vcard', 'email', 'sms', 'phone'];
  var MODE_NAMES = { text: 'link', wifi: 'wifi', vcard: 'contact', email: 'email', sms: 'sms', phone: 'phone' };
  var MAX_BYTES = { L: 2953, M: 2331, Q: 1663, H: 1273 };
  var SHAPES = ['square', 'rounded', 'dots'];
  var ECC_LEVELS = ['L', 'M', 'Q', 'H'];
  var DIRECTIONS = ['diagonal', 'horizontal', 'vertical'];
  var HISTORY_LIMIT = 8;
  var LOGO_IN_HISTORY_MAX = 120000;

  var KEYS = {
    history: 'qrstudio.history.v1',
    state: 'qrstudio.state.v1',
    theme: 'qrstudio.theme'
  };

  var MODE_FIELDS = {
    text: ['text-content'],
    wifi: ['wifi-ssid', 'wifi-password', 'wifi-security', 'wifi-hidden'],
    vcard: [
      'vcard-first', 'vcard-last', 'vcard-org', 'vcard-title', 'vcard-phone', 'vcard-email',
      'vcard-url', 'vcard-street', 'vcard-city', 'vcard-region', 'vcard-zip', 'vcard-country', 'vcard-note'
    ],
    email: ['email-to', 'email-subject', 'email-body'],
    sms: ['sms-phone', 'sms-message'],
    phone: ['phone-number']
  };

  var ALL_FIELDS = Object.keys(MODE_FIELDS).reduce(function (acc, mode) {
    return acc.concat(MODE_FIELDS[mode]);
  }, []);

  var state = {
    mode: 'text',
    fields: {},
    options: {
      ecc: 'M',
      shape: 'square',
      size: 1024,
      margin: 4,
      fg: '#0f172a',
      fg2: '#4f46e5',
      bg: '#ffffff',
      gradient: false,
      gradientDirection: 'diagonal'
    },
    logo: null
  };

  var el = {};
  var logoImage = null;
  var last = null;
  var history = [];
  var renderTimer = 0;
  var saveTimer = 0;
  var toastTimer = 0;

  /* ---------------- helpers ---------------- */

  function byId(id) {
    return document.getElementById(id);
  }

  function clampInt(value, min, max, fallback) {
    var n = parseInt(value, 10);
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function safeColor(value, fallback) {
    return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback;
  }

  function num(value) {
    return String(Math.round(value * 1000) / 1000);
  }

  function debounce(fn, wait) {
    var timer = 0;
    return function () {
      var args = arguments;
      var self = this;
      clearTimeout(timer);
      timer = setTimeout(function () {
        fn.apply(self, args);
      }, wait);
    };
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('is-visible');
    }, 2600);
  }

  /* ---------------- payload builders ---------------- */

  function fieldInput(id) {
    return byId(id);
  }

  function valueOf(id) {
    var input = fieldInput(id);
    if (!input) return '';
    if (input.type === 'checkbox') return input.checked;
    return input.value.trim();
  }

  function escapeWifi(value) {
    return String(value).replace(/([\\;,:"])/g, '\\$1');
  }

  function escapeVCard(value) {
    return String(value)
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/([;,])/g, '\\$1');
  }

  function shorten(text, max) {
    var clean = String(text).replace(/\s+/g, ' ').trim();
    return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
  }

  function buildPayload() {
    var v = valueOf;

    if (state.mode === 'wifi') {
      var ssid = v('wifi-ssid');
      if (!ssid) return { error: 'Enter the network name (SSID) to build a Wi‑Fi code.' };
      var security = v('wifi-security') || 'WPA';
      var body = 'WIFI:T:' + security + ';S:' + escapeWifi(ssid) + ';';
      if (security !== 'nopass') body += 'P:' + escapeWifi(v('wifi-password')) + ';';
      if (v('wifi-hidden')) body += 'H:true;';
      body += ';';
      return { payload: body, label: 'Wi‑Fi · ' + shorten(ssid, 42) };
    }

    if (state.mode === 'vcard') {
      var first = v('vcard-first');
      var last = v('vcard-last');
      var org = v('vcard-org');
      var title = v('vcard-title');
      var phone = v('vcard-phone');
      var email = v('vcard-email');
      var website = v('vcard-url');
      var street = v('vcard-street');
      var city = v('vcard-city');
      var region = v('vcard-region');
      var zip = v('vcard-zip');
      var country = v('vcard-country');
      var note = v('vcard-note');

      if (!first && !last && !org && !phone && !email) {
        return { error: 'Add at least a name, organisation, phone number or email.' };
      }

      var lines = ['BEGIN:VCARD', 'VERSION:3.0'];
      var fullName = (first + ' ' + last).trim();
      if (fullName) {
        lines.push('N:' + escapeVCard(last) + ';' + escapeVCard(first) + ';;;');
        lines.push('FN:' + escapeVCard(fullName));
      }
      if (org) lines.push('ORG:' + escapeVCard(org));
      if (title) lines.push('TITLE:' + escapeVCard(title));
      if (phone) lines.push('TEL;TYPE=CELL:' + escapeVCard(phone));
      if (email) lines.push('EMAIL;TYPE=INTERNET:' + escapeVCard(email));
      if (website) lines.push('URL:' + escapeVCard(website));
      if (street || city || region || zip || country) {
        lines.push('ADR;TYPE=WORK:' + ['', '', street, city, region, zip, country].map(escapeVCard).join(';'));
      }
      if (note) lines.push('NOTE:' + escapeVCard(note));
      lines.push('END:VCARD');

      return {
        payload: lines.join('\r\n'),
        label: 'Contact · ' + shorten(fullName || org || phone || email, 34)
      };
    }

    if (state.mode === 'email') {
      var to = v('email-to');
      if (!to) return { error: 'Enter the recipient email address.' };
      var params = [];
      var subject = v('email-subject');
      var message = v('email-body');
      if (subject) params.push('subject=' + encodeURIComponent(subject));
      if (message) params.push('body=' + encodeURIComponent(message));
      var address = to.split(',').map(function (part) {
        return encodeURIComponent(part.trim());
      }).join(',');
      return {
        payload: 'mailto:' + address + (params.length ? '?' + params.join('&') : ''),
        label: 'Email · ' + shorten(to, 38)
      };
    }

    if (state.mode === 'sms') {
      var smsTo = v('sms-phone');
      if (!smsTo) return { error: 'Enter the phone number to text.' };
      var smsBody = v('sms-message');
      return {
        payload: 'SMSTO:' + smsTo + (smsBody ? ':' + smsBody : ''),
        label: 'SMS · ' + shorten(smsTo, 38)
      };
    }

    if (state.mode === 'phone') {
      var tel = v('phone-number');
      if (!tel) return { error: 'Enter the phone number to dial.' };
      return {
        payload: 'tel:' + tel.replace(/\s+/g, ''),
        label: 'Phone · ' + shorten(tel, 38)
      };
    }

    var content = v('text-content');
    if (!content) return { error: 'Enter a link or some text to encode.' };
    return { payload: content, label: shorten(content, 48) };
  }

  /* ---------------- QR generation ---------------- */

  function utf8Length(text) {
    if (window.TextEncoder) return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  function generateQR(payload) {
    if (typeof QR !== 'function') {
      throw new Error('The QR engine could not be loaded. Check that vendor/qrcode.js exists.');
    }
    var ecc = state.options.ecc;
    var limit = MAX_BYTES[ecc] || MAX_BYTES.M;
    var bytes = utf8Length(payload);
    if (bytes > limit) {
      throw new Error('Too much data: ' + bytes + ' bytes, but ' + ecc + ' level holds ' + limit +
        '. Shorten the content or pick a lower error correction level.');
    }
    var qr = QR(0, ecc);
    qr.addData(payload, 'Byte');
    qr.make();
    return qr;
  }

  function isEye(row, col, count) {
    var tl = row < 7 && col < 7;
    var tr = row < 7 && col >= count - 7;
    var bl = row >= count - 7 && col < 7;
    return tl || tr || bl;
  }

  function roundedRectPath(ctx, x, y, w, h, tl, tr, br, bl) {
    var max = Math.min(w, h) / 2;
    tl = Math.min(tl, max);
    tr = Math.min(tr, max);
    br = Math.min(br, max);
    bl = Math.min(bl, max);
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y);
    ctx.arcTo(x + w, y, x + w, y + tr, tr);
    ctx.lineTo(x + w, y + h - br);
    ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
    ctx.lineTo(x + bl, y + h);
    ctx.arcTo(x, y + h, x, y + h - bl, bl);
    ctx.lineTo(x, y + tl);
    ctx.arcTo(x, y, x + tl, y, tl);
    ctx.closePath();
  }

  function foregroundFill(ctx, options, origin, span) {
    var fg = safeColor(options.fg, '#0f172a');
    if (!options.gradient) return fg;
    var fg2 = safeColor(options.fg2, fg);
    var gradient;
    if (options.gradientDirection === 'horizontal') {
      gradient = ctx.createLinearGradient(origin, 0, origin + span, 0);
    } else if (options.gradientDirection === 'vertical') {
      gradient = ctx.createLinearGradient(0, origin, 0, origin + span);
    } else {
      gradient = ctx.createLinearGradient(origin, origin, origin + span, origin + span);
    }
    gradient.addColorStop(0, fg);
    gradient.addColorStop(1, fg2);
    return gradient;
  }

  function logoLayout(px) {
    var box = px * 0.22;
    return {
      box: box,
      pad: px * 0.02,
      radius: box * 0.16,
      x: (px - box) / 2,
      y: (px - box) / 2
    };
  }

  function drawLogo(ctx, image, options, px) {
    var layout = logoLayout(px);
    ctx.save();
    ctx.fillStyle = safeColor(options.bg, '#ffffff');
    roundedRectPath(ctx, layout.x, layout.y, layout.box, layout.box,
      layout.radius, layout.radius, layout.radius, layout.radius);
    ctx.fill();

    var inner = layout.box - layout.pad * 2;
    var iw = image.naturalWidth || image.width || 0;
    var ih = image.naturalHeight || image.height || 0;
    if (iw > 0 && ih > 0) {
      var scale = Math.min(inner / iw, inner / ih);
      var w = iw * scale;
      var h = ih * scale;
      ctx.drawImage(image, layout.x + (layout.box - w) / 2, layout.y + (layout.box - h) / 2, w, h);
    } else {
      ctx.drawImage(image, layout.x + layout.pad, layout.y + layout.pad, inner, inner);
    }
    ctx.restore();
  }

  function drawQR(canvas, qr, options, image) {
    var count = qr.getModuleCount();
    var px = options.size;
    var cell = px / (count + options.margin * 2);
    var origin = options.margin * cell;
    var ctx = canvas.getContext('2d');

    canvas.width = px;
    canvas.height = px;

    ctx.fillStyle = safeColor(options.bg, '#ffffff');
    ctx.fillRect(0, 0, px, px);

    var fill = foregroundFill(ctx, options, origin, count * cell);
    var row;
    var col;

    for (row = 0; row < count; row++) {
      var y0 = Math.round(origin + row * cell);
      var y1 = Math.round(origin + (row + 1) * cell);
      for (col = 0; col < count; col++) {
        if (!qr.isDark(row, col)) continue;
        var x0 = Math.round(origin + col * cell);
        var x1 = Math.round(origin + (col + 1) * cell);
        ctx.fillStyle = fill;

        if (options.shape === 'square' || isEye(row, col, count)) {
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        } else if (options.shape === 'dots') {
          ctx.beginPath();
          ctx.arc((x0 + x1) / 2, (y0 + y1) / 2, Math.min(x1 - x0, y1 - y0) * 0.55, 0, Math.PI * 2);
          ctx.fill();
        } else {
          var up = row > 0 && qr.isDark(row - 1, col);
          var down = row < count - 1 && qr.isDark(row + 1, col);
          var left = col > 0 && qr.isDark(row, col - 1);
          var right = col < count - 1 && qr.isDark(row, col + 1);
          var radius = cell * 0.45;
          var overlap = 0.4;
          roundedRectPath(ctx,
            x0 - overlap / 2, y0 - overlap / 2, (x1 - x0) + overlap, (y1 - y0) + overlap,
            up && left ? 0 : radius,
            up && right ? 0 : radius,
            down && right ? 0 : radius,
            down && left ? 0 : radius);
          ctx.fill();
        }
      }
    }

    if (image) drawLogo(ctx, image, options, px);
  }

  /* ---------------- SVG export ---------------- */

  function svgRoundRect(x, y, w, h, tl, tr, br, bl) {
    var d = 'M' + num(x + tl) + ' ' + num(y);
    d += 'h' + num(w - tl - tr);
    if (tr) d += 'a' + num(tr) + ' ' + num(tr) + ' 0 0 1 ' + num(tr) + ' ' + num(tr);
    d += 'v' + num(h - tr - br);
    if (br) d += 'a' + num(br) + ' ' + num(br) + ' 0 0 1 ' + num(-br) + ' ' + num(br);
    d += 'h' + num(-(w - br - bl));
    if (bl) d += 'a' + num(bl) + ' ' + num(bl) + ' 0 0 1 ' + num(-bl) + ' ' + num(-bl);
    d += 'v' + num(-(h - bl - tl));
    if (tl) d += 'a' + num(tl) + ' ' + num(tl) + ' 0 0 1 ' + num(tl) + ' ' + num(-tl);
    return d + 'z';
  }

  function buildSvg(qr, options, image) {
    var count = qr.getModuleCount();
    var px = options.size;
    var cell = px / (count + options.margin * 2);
    var origin = options.margin * cell;
    var fg = safeColor(options.fg, '#0f172a');
    var bg = safeColor(options.bg, '#ffffff');
    var out = [];
    var shape = options.shape;
    var row;
    var col;

    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px +
      '" viewBox="0 0 ' + px + ' ' + px + '" role="img" aria-label="QR code">');

    if (options.gradient) {
      var x1 = 0;
      var y1 = 0;
      var x2 = 0;
      var y2 = 0;
      if (options.gradientDirection === 'horizontal') {
        x1 = origin; x2 = origin + count * cell;
      } else if (options.gradientDirection === 'vertical') {
        y1 = origin; y2 = origin + count * cell;
      } else {
        x1 = origin; y1 = origin; x2 = origin + count * cell; y2 = origin + count * cell;
      }
      out.push('<defs><linearGradient id="qr-gradient" gradientUnits="userSpaceOnUse" x1="' + num(x1) +
        '" y1="' + num(y1) + '" x2="' + num(x2) + '" y2="' + num(y2) + '">' +
        '<stop offset="0" stop-color="' + fg + '"/>' +
        '<stop offset="1" stop-color="' + safeColor(options.fg2, fg) + '"/>' +
        '</linearGradient></defs>');
    }

    out.push('<rect width="' + px + '" height="' + px + '" fill="' + bg + '"/>');
    out.push('<g fill="' + (options.gradient ? 'url(#qr-gradient)' : fg) + '">');

    if (shape === 'square') {
      for (row = 0; row < count; row++) {
        col = 0;
        while (col < count) {
          if (!qr.isDark(row, col)) {
            col++;
            continue;
          }
          var start = col;
          while (col < count && qr.isDark(row, col)) col++;
          out.push('<rect x="' + num(origin + start * cell) + '" y="' + num(origin + row * cell) +
            '" width="' + num((col - start) * cell) + '" height="' + num(cell) + '"/>');
        }
      }
    } else {
      var paths = [];
      for (row = 0; row < count; row++) {
        for (col = 0; col < count; col++) {
          if (!qr.isDark(row, col)) continue;
          var x = origin + col * cell;
          var y = origin + row * cell;

          if (isEye(row, col, count)) {
            out.push('<rect x="' + num(x) + '" y="' + num(y) + '" width="' + num(cell) +
              '" height="' + num(cell) + '"/>');
            continue;
          }

          if (shape === 'dots') {
            var cx = x + cell / 2;
            var cy = y + cell / 2;
            var r = cell * 0.55;
            paths.push('M' + num(cx - r) + ' ' + num(cy) +
              'a' + num(r) + ' ' + num(r) + ' 0 1 0 ' + num(r * 2) + ' 0' +
              'a' + num(r) + ' ' + num(r) + ' 0 1 0 ' + num(-r * 2) + ' 0z');
            continue;
          }

          var up = row > 0 && qr.isDark(row - 1, col);
          var down = row < count - 1 && qr.isDark(row + 1, col);
          var left = col > 0 && qr.isDark(row, col - 1);
          var right = col < count - 1 && qr.isDark(row, col + 1);
          var radius = cell * 0.45;
          paths.push(svgRoundRect(x, y, cell, cell,
            up && left ? 0 : radius,
            up && right ? 0 : radius,
            down && right ? 0 : radius,
            down && left ? 0 : radius));
        }
      }
      if (paths.length) out.push('<path d="' + paths.join('') + '"/>');
    }

    out.push('</g>');

    if (image && state.logo && /^data:image\//.test(state.logo.dataUrl)) {
      var layout = logoLayout(px);
      var inner = layout.box - layout.pad * 2;
      out.push('<rect x="' + num(layout.x) + '" y="' + num(layout.y) + '" width="' + num(layout.box) +
        '" height="' + num(layout.box) + '" rx="' + num(layout.radius) + '" fill="' + bg + '"/>');
      out.push('<image x="' + num(layout.x + layout.pad) + '" y="' + num(layout.y + layout.pad) +
        '" width="' + num(inner) + '" height="' + num(inner) +
        '" preserveAspectRatio="xMidYMid meet" href="' + state.logo.dataUrl + '"/>');
    }

    out.push('</svg>');
    return out.join('');
  }

  /* ---------------- rendering ---------------- */

  function setActionsEnabled(enabled) {
    ['downloadPng', 'downloadJpeg', 'downloadSvg', 'copyImage', 'saveHistory'].forEach(function (id) {
      if (el[id]) el[id].disabled = !enabled;
    });
  }

  function showEmpty(message) {
    last = null;
    el.stage.classList.add('is-empty');
    el.emptyMessage.textContent = message;
    el.meta.textContent = '';
    el.logoWarning.hidden = true;
    el.scanWarning.hidden = true;
    el.qrCanvas.setAttribute('aria-label', 'QR code preview');
    setActionsEnabled(false);
  }

  function render() {
    var built = buildPayload();
    if (built.error) {
      showEmpty(built.error);
      saveStateSoon();
      return;
    }

    var qr;
    try {
      qr = generateQR(built.payload);
    } catch (err) {
      showEmpty(err && err.message ? err.message : 'That content cannot be encoded.');
      saveStateSoon();
      return;
    }

    last = { qr: qr, payload: built.payload, label: built.label };
    drawQR(el.qrCanvas, qr, state.options, logoImage);

    el.stage.classList.remove('is-empty');
    el.qrCanvas.setAttribute('aria-label', 'QR code for ' + built.label);
    var modules = qr.getModuleCount();
    var version = (modules - 17) / 4;
    el.meta.textContent = 'v' + version + ' · ' + modules + ' × ' + modules + ' modules · ECC ' +
      state.options.ecc + ' · ' + utf8Length(built.payload) + ' bytes';
    el.logoWarning.hidden = !(state.logo && state.options.ecc !== 'H');

    var modulePx = state.options.size / (modules + state.options.margin * 2);
    if (modulePx < 8) {
      el.scanWarning.hidden = false;
      el.scanWarningText.textContent = 'Modules are only ' + modulePx.toFixed(1) +
        ' px wide — increase the size or shorten the content for reliable scanning.';
    } else {
      el.scanWarning.hidden = true;
    }

    setActionsEnabled(true);
    saveStateSoon();
  }

  var scheduleRender = debounce(render, 80);
  var saveStateSoon = debounce(function () {
    var payload = {
      mode: state.mode,
      fields: state.fields,
      options: state.options,
      logo: state.logo && state.logo.dataUrl.length <= LOGO_IN_HISTORY_MAX ? state.logo : null
    };
    writeJSON(KEYS.state, payload);
  }, 350);

  /* ---------------- options + fields ---------------- */

  function updateOutputs() {
    el.sizeOut.textContent = state.options.size + ' px';
    el.marginOut.textContent = state.options.margin + (state.options.margin === 1 ? ' module' : ' modules');
  }

  function readOptionInputs() {
    var ecc = document.querySelector('input[name="ecc"]:checked');
    var shape = document.querySelector('input[name="shape"]:checked');
    state.options.ecc = ecc ? ecc.value : 'M';
    state.options.shape = shape ? shape.value : 'square';
    state.options.size = clampInt(el.sizeRange.value, 256, 2048, 1024);
    state.options.margin = clampInt(el.marginRange.value, 0, 8, 4);
    state.options.fg = safeColor(el.fgColor.value, '#0f172a');
    state.options.fg2 = safeColor(el.fgColor2.value, '#4f46e5');
    state.options.bg = safeColor(el.bgColor.value, '#ffffff');
    state.options.gradient = el.gradientToggle.checked;
    state.options.gradientDirection = el.gradientDirection.value;
    el.gradientExtra.hidden = !state.options.gradient;
    updateOutputs();
  }

  function syncOptionInputs() {
    var options = state.options;
    options.ecc = ECC_LEVELS.indexOf(options.ecc) >= 0 ? options.ecc : 'M';
    options.shape = SHAPES.indexOf(options.shape) >= 0 ? options.shape : 'square';
    options.size = clampInt(options.size, 256, 2048, 1024);
    options.margin = clampInt(options.margin, 0, 8, 4);
    options.fg = safeColor(options.fg, '#0f172a');
    options.fg2 = safeColor(options.fg2, '#4f46e5');
    options.bg = safeColor(options.bg, '#ffffff');
    options.gradient = !!options.gradient;
    options.gradientDirection = DIRECTIONS.indexOf(options.gradientDirection) >= 0
      ? options.gradientDirection : 'diagonal';

    var eccInput = document.querySelector('input[name="ecc"][value="' + options.ecc + '"]');
    if (eccInput) eccInput.checked = true;
    var shapeInput = document.querySelector('input[name="shape"][value="' + options.shape + '"]');
    if (shapeInput) shapeInput.checked = true;

    el.sizeRange.value = String(options.size);
    el.marginRange.value = String(options.margin);
    el.fgColor.value = options.fg;
    el.fgColor2.value = options.fg2;
    el.bgColor.value = options.bg;
    el.gradientToggle.checked = options.gradient;
    el.gradientDirection.value = options.gradientDirection;
    el.gradientExtra.hidden = !options.gradient;
    updateOutputs();
  }

  function captureField(target) {
    if (!target || !target.id) return;
    if (ALL_FIELDS.indexOf(target.id) < 0) return;
    state.fields[target.id] = target.type === 'checkbox' ? target.checked : target.value;
  }

  function applyFieldsToDom() {
    ALL_FIELDS.forEach(function (id) {
      if (!(id in state.fields)) return;
      var input = byId(id);
      if (!input) return;
      if (input.type === 'checkbox') input.checked = !!state.fields[id];
      else input.value = state.fields[id] == null ? '' : String(state.fields[id]);
    });
  }

  function collectFieldsForCurrentMode() {
    var subset = {};
    MODE_FIELDS[state.mode].forEach(function (id) {
      if (id in state.fields) subset[id] = state.fields[id];
    });
    return subset;
  }

  /* ---------------- tabs ---------------- */

  function setMode(mode, focusTab) {
    if (MODES.indexOf(mode) < 0) mode = 'text';
    state.mode = mode;

    el.tabs.forEach(function (tab) {
      var active = tab.getAttribute('data-mode') === mode;
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
      if (active && focusTab) tab.focus();
      var panel = byId('panel-' + tab.getAttribute('data-mode'));
      if (panel) panel.hidden = !active;
    });

    render();
  }

  /* ---------------- history ---------------- */

  function loadHistory() {
    var list = readJSON(KEYS.history, []);
    return Array.isArray(list) ? list.filter(function (entry) {
      return entry && entry.payload;
    }) : [];
  }

  function persistHistory() {
    if (writeJSON(KEYS.history, history)) return;
    var slim = history.map(function (entry) {
      var copy = Object.assign({}, entry);
      delete copy.thumb;
      delete copy.logo;
      return copy;
    });
    writeJSON(KEYS.history, slim);
  }

  function timeAgo(timestamp) {
    var diff = Date.now() - timestamp;
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return Math.round(diff / 60000) + ' min ago';
    if (diff < 86400000) return Math.round(diff / 3600000) + ' h ago';
    var date = new Date(timestamp);
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function makeThumb() {
    var canvas = document.createElement('canvas');
    canvas.width = 88;
    canvas.height = 88;
    canvas.getContext('2d').drawImage(el.qrCanvas, 0, 0, 88, 88);
    try {
      return canvas.toDataURL('image/png');
    } catch (err) {
      return '';
    }
  }

  function saveToHistory(announce) {
    if (!last) return;
    var entry = {
      id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      ts: Date.now(),
      mode: state.mode,
      payload: last.payload,
      label: last.label,
      fields: collectFieldsForCurrentMode(),
      options: JSON.parse(JSON.stringify(state.options)),
      logo: state.logo && state.logo.dataUrl.length <= LOGO_IN_HISTORY_MAX ? state.logo : null,
      thumb: makeThumb()
    };

    var signature = entry.mode + '|' + entry.payload + '|' + JSON.stringify(entry.options) +
      '|' + (entry.logo ? entry.logo.name : '');
    history = history.filter(function (item) {
      var itemSignature = item.mode + '|' + item.payload + '|' + JSON.stringify(item.options) +
        '|' + (item.logo ? item.logo.name : '');
      return itemSignature !== signature;
    });
    history.unshift(entry);
    if (history.length > HISTORY_LIMIT) history = history.slice(0, HISTORY_LIMIT);
    persistHistory();
    renderHistory();
    if (announce) toast('Saved to recent codes');
  }

  function renderHistory() {
    el.historyList.textContent = '';
    el.historyEmpty.hidden = history.length > 0;
    el.clearHistory.disabled = history.length === 0;

    history.forEach(function (entry) {
      var item = document.createElement('li');
      item.className = 'history-item';
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.setAttribute('aria-label', 'Restore ' + entry.label);
      item.dataset.id = entry.id;

      if (entry.thumb) {
        var img = document.createElement('img');
        img.src = entry.thumb;
        img.alt = '';
        item.appendChild(img);
      }

      var info = document.createElement('span');
      info.className = 'history-info';
      var label = document.createElement('span');
      label.className = 'history-label';
      label.textContent = entry.label;
      var sub = document.createElement('span');
      sub.className = 'history-sub';
      sub.textContent = (MODE_NAMES[entry.mode] || entry.mode) + ' · ' + timeAgo(entry.ts);
      info.appendChild(label);
      info.appendChild(sub);
      item.appendChild(info);

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'history-remove';
      remove.setAttribute('aria-label', 'Delete ' + entry.label);
      remove.textContent = '×';
      item.appendChild(remove);

      el.historyList.appendChild(item);
    });
  }

  function removeHistoryEntry(id) {
    history = history.filter(function (entry) {
      return entry.id !== id;
    });
    persistHistory();
    renderHistory();
  }

  function restoreEntry(entry) {
    // Clearing fields missing from the entry keeps the restored code identical to the saved one.
    MODE_FIELDS[entry.mode].forEach(function (id) {
      var value = entry.fields && Object.prototype.hasOwnProperty.call(entry.fields, id) ? entry.fields[id] : '';
      state.fields[id] = value;
      var input = byId(id);
      if (!input) return;
      if (input.type === 'checkbox') input.checked = !!value;
      else input.value = value == null ? '' : String(value);
    });

    state.options = Object.assign({}, state.options, entry.options || {});
    syncOptionInputs();

    if (entry.logo && entry.logo.dataUrl) {
      logoImage = null;
      state.logo = null;
      setLogo(entry.logo.dataUrl, entry.logo.name || 'logo');
    } else {
      clearLogo();
    }

    setMode(entry.mode, false);
    if (window.innerWidth <= 940) {
      el.preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    toast('Restored ' + entry.label);
  }

  /* ---------------- logo ---------------- */

  function updateLogoUI() {
    if (state.logo) {
      el.logoChip.hidden = false;
      el.logoThumb.src = state.logo.dataUrl;
      el.logoName.textContent = state.logo.name || 'logo';
    } else {
      el.logoChip.hidden = true;
      el.logoThumb.removeAttribute('src');
      el.logoName.textContent = '';
    }
  }

  function setLogo(dataUrl, name) {
    var image = new Image();
    image.onload = function () {
      logoImage = image;
      state.logo = { dataUrl: dataUrl, name: name };
      updateLogoUI();
      render();
    };
    image.onerror = function () {
      toast('That image could not be read');
    };
    image.src = dataUrl;
  }

  function clearLogo() {
    logoImage = null;
    state.logo = null;
    updateLogoUI();
    render();
  }

  /* ---------------- export ---------------- */

  function canvasBlob(type, quality) {
    return new Promise(function (resolve, reject) {
      if (el.qrCanvas.toBlob) {
        el.qrCanvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('Could not export the image'));
        }, type, quality);
        return;
      }
      try {
        var url = el.qrCanvas.toDataURL(type, quality);
        var base64 = url.split(',')[1];
        var binary = atob(base64);
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        resolve(new Blob([bytes], { type: type }));
      } catch (err) {
        reject(err);
      }
    });
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 4000);
  }

  function fileStamp() {
    var date = new Date();
    function pad(value) {
      return ('0' + value).slice(-2);
    }
    return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + '-' +
      pad(date.getHours()) + pad(date.getMinutes());
  }

  function baseFileName() {
    return 'qr-' + (MODE_NAMES[state.mode] || 'code') + '-' + fileStamp();
  }

  function downloadPng() {
    if (!last) return;
    canvasBlob('image/png').then(function (blob) {
      downloadBlob(blob, baseFileName() + '.png');
      saveToHistory();
    }).catch(function () {
      toast('Could not create the PNG');
    });
  }

  function downloadJpeg() {
    if (!last) return;
    canvasBlob('image/jpeg', 0.95).then(function (blob) {
      downloadBlob(blob, baseFileName() + '.jpg');
      saveToHistory();
    }).catch(function () {
      toast('Could not create the JPEG');
    });
  }

  function downloadSvg() {
    if (!last) return;
    try {
      var svg = buildSvg(last.qr, state.options, logoImage);
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), baseFileName() + '.svg');
      saveToHistory();
    } catch (err) {
      toast('Could not create the SVG');
    }
  }

  function legacyCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (err) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  function copyOutput() {
    if (!last) return;

    function copyText() {
      if (legacyCopy(last.payload)) {
        saveToHistory();
        toast('Content copied to clipboard');
      } else {
        toast('Copying is blocked in this browser — download instead');
      }
    }

    if (navigator.clipboard && window.ClipboardItem) {
      canvasBlob('image/png').then(function (blob) {
        return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      }).then(function () {
        saveToHistory();
        toast('QR image copied to clipboard');
      }).catch(copyText);
      return;
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(last.payload).then(function () {
        saveToHistory();
        toast('Content copied to clipboard');
      }).catch(copyText);
      return;
    }

    copyText();
  }

  /* ---------------- theme ---------------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    el.themeToggle.setAttribute('aria-label',
      theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    try {
      window.localStorage.setItem(KEYS.theme, theme);
    } catch (err) {
      /* storage may be unavailable (file:// in some browsers) */
    }
  }

  function initTheme() {
    var stored = null;
    try {
      stored = window.localStorage.getItem(KEYS.theme);
    } catch (err) {
      stored = null;
    }
    if (stored !== 'light' && stored !== 'dark') {
      stored = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark' : 'light';
    }
    applyTheme(stored);
  }

  /* ---------------- init ---------------- */

  function cacheElements() {
    [
      'builder', 'tabs', 'sizeRange', 'marginRange', 'sizeOut', 'marginOut', 'fgColor', 'fgColor2',
      'bgColor', 'gradientToggle', 'gradientExtra', 'gradientDirection', 'logoInput', 'logoChip',
      'logoThumb', 'logoName', 'logoClear', 'stage', 'emptyMessage', 'qrCanvas', 'meta', 'logoWarning',
      'scanWarning', 'scanWarningText', 'downloadPng', 'downloadJpeg', 'downloadSvg', 'copyImage',
      'saveHistory', 'historyList', 'historyEmpty', 'clearHistory', 'themeToggle', 'toast', 'preview'
    ].forEach(function (id) {
      el[id] = byId(id);
    });

    el.tabs = Array.prototype.slice.call(el.builder.querySelectorAll('[role="tab"]'));
  }

  function loadPersisted() {
    var saved = readJSON(KEYS.state, null);
    if (saved && typeof saved === 'object') {
      if (MODES.indexOf(saved.mode) >= 0) state.mode = saved.mode;
      if (saved.fields && typeof saved.fields === 'object') {
        ALL_FIELDS.forEach(function (id) {
          if (id in saved.fields) state.fields[id] = saved.fields[id];
        });
      }
      if (saved.options && typeof saved.options === 'object') {
        state.options = Object.assign({}, state.options, saved.options);
      }
      if (saved.logo && saved.logo.dataUrl) {
        setLogo(saved.logo.dataUrl, saved.logo.name || 'logo');
      }
    }
    history = loadHistory();
  }

  function wireEvents() {
    el.builder.addEventListener('input', function (event) {
      captureField(event.target);
      readOptionInputs();
      scheduleRender();
    });

    el.builder.addEventListener('change', function (event) {
      captureField(event.target);
      readOptionInputs();
      scheduleRender();
    });

    el.builder.querySelector('[role="tablist"]').addEventListener('click', function (event) {
      var tab = event.target.closest('[role="tab"]');
      if (tab) setMode(tab.getAttribute('data-mode'), false);
    });

    el.builder.querySelector('[role="tablist"]').addEventListener('keydown', function (event) {
      var index = el.tabs.indexOf(document.activeElement);
      if (index < 0) return;
      var next = -1;
      if (event.key === 'ArrowRight') next = (index + 1) % el.tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + el.tabs.length) % el.tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = el.tabs.length - 1;
      if (next < 0) return;
      event.preventDefault();
      setMode(el.tabs[next].getAttribute('data-mode'), true);
    });

    el.sizeRange.addEventListener('input', updateOutputs);
    el.marginRange.addEventListener('input', updateOutputs);

    el.gradientToggle.addEventListener('change', function () {
      el.gradientExtra.hidden = !el.gradientToggle.checked;
    });

    el.logoInput.addEventListener('change', function () {
      var file = el.logoInput.files && el.logoInput.files[0];
      el.logoInput.value = '';
      if (!file) return;
      if (!/^image\//.test(file.type)) {
        toast('Choose an image file');
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast('Use an image smaller than 2 MB');
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        setLogo(String(reader.result), file.name);
      };
      reader.onerror = function () {
        toast('That image could not be read');
      };
      reader.readAsDataURL(file);
    });

    el.logoClear.addEventListener('click', clearLogo);
    el.downloadPng.addEventListener('click', downloadPng);
    el.downloadJpeg.addEventListener('click', downloadJpeg);
    el.downloadSvg.addEventListener('click', downloadSvg);
    el.copyImage.addEventListener('click', copyOutput);
    el.saveHistory.addEventListener('click', function () {
      saveToHistory(true);
    });

    el.historyList.addEventListener('click', function (event) {
      var item = event.target.closest('.history-item');
      if (!item) return;
      if (event.target.closest('.history-remove')) {
        removeHistoryEntry(item.dataset.id);
        return;
      }
      var entry = history.filter(function (candidate) {
        return candidate.id === item.dataset.id;
      })[0];
      if (entry) restoreEntry(entry);
    });

    el.historyList.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      var item = event.target.closest('.history-item');
      if (!item || event.target !== item) return;
      event.preventDefault();
      item.click();
    });

    el.clearHistory.addEventListener('click', function () {
      if (!history.length) return;
      history = [];
      persistHistory();
      renderHistory();
      toast('Recent codes cleared');
    });

    el.themeToggle.addEventListener('click', function () {
      var current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });
  }

  function init() {
    cacheElements();
    initTheme();
    loadPersisted();
    wireEvents();
    syncOptionInputs();
    applyFieldsToDom();
    updateLogoUI();
    renderHistory();
    setMode(state.mode, false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
