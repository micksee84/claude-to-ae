// extractor.js - runs inside a page. Walks the DOM and returns a "scene": a flat, paint-ordered list of
// layers (rect / text / image / svg) with geometry and styling that an After Effects builder can recreate natively.
// Units are CSS px, origin = top-left of the artboard root.
window.__extractScene = function (opts) {
  opts = opts || {};
  var root = opts.rootSelector ? document.querySelector(opts.rootSelector) : (document.querySelector('[data-artboard]') || document.body);
  var rootRect = root.getBoundingClientRect();
  var OX = rootRect.left, OY = rootRect.top;
  var W = Math.round(opts.width || rootRect.width), H = Math.round(opts.height || rootRect.height);

  var nodes = [];
  var usedIds = {};
  var fontsUsed = {};
  var notes = [];

  // ---------- helpers ----------
  var cvs = document.createElement('canvas'); cvs.width = cvs.height = 1;
  var cctx = cvs.getContext('2d', { willReadFrequently: true });
  function parseColor(str) {
    if (!str || str === 'transparent') return null;
    cctx.clearRect(0, 0, 1, 1);
    cctx.fillStyle = '#000'; cctx.fillStyle = str;
    cctx.fillRect(0, 0, 1, 1);
    var d = cctx.getImageData(0, 0, 1, 1).data;
    var a = d[3] / 255;
    if (a === 0) return null;
    // un-premultiply is handled by getImageData; return straight rgba
    return { r: d[0], g: d[1], b: d[2], a: Math.round(a * 1000) / 1000 };
  }
  function px(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function round(n) { return Math.round(n * 100) / 100; }
  function splitTop(str) { // split on top-level commas
    var out = [], depth = 0, cur = '';
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function uniqueId(base) {
    var id = base, n = 2;
    while (usedIds[id]) { id = base + '~' + n; n++; }
    usedIds[id] = true;
    return id;
  }
  function parseRadii(cs, w, h) {
    function one(v) {
      var parts = String(v).trim().split(/\s+/);
      var rx = parts[0], ry = parts[1] || parts[0];
      function res(s, ref) { return /%$/.test(s) ? parseFloat(s) / 100 * ref : px(s); }
      return [res(rx, w), res(ry, h)];
    }
    var tl = one(cs.borderTopLeftRadius), tr = one(cs.borderTopRightRadius),
        br = one(cs.borderBottomRightRadius), bl = one(cs.borderBottomLeftRadius);
    // use horizontal radius (AE builder uses circular corners); clamp like CSS
    var r = [tl[0], tr[0], br[0], bl[0]];
    var f = Math.min(1, w / Math.max(1e-6, r[0] + r[1]), w / Math.max(1e-6, r[3] + r[2]), h / Math.max(1e-6, r[0] + r[3]), h / Math.max(1e-6, r[1] + r[2]));
    if (f < 1) r = r.map(function (x) { return x * f; });
    return r.map(round);
  }
  function parseGradient(bg) {
    var m = /^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/s.exec(bg.trim());
    if (!m) return null;
    var kind = m[2];
    var parts = splitTop(m[3]);
    var angle = 180, shape = null, first = parts[0];
    var stopsStart = 0;
    if (kind === 'linear') {
      if (/^-?[\d.]+(deg|turn|rad|grad)$/.test(first)) {
        var v = parseFloat(first);
        if (/turn$/.test(first)) v *= 360; else if (/rad$/.test(first)) v = v * 180 / Math.PI; else if (/grad$/.test(first)) v = v * 0.9;
        angle = v; stopsStart = 1;
      } else if (/^to /.test(first)) {
        var d = first.replace('to ', '').trim();
        var map = { 'top': 0, 'right': 90, 'bottom': 180, 'left': 270, 'top right': 45, 'right top': 45, 'bottom right': 135, 'right bottom': 135, 'bottom left': 225, 'left bottom': 225, 'top left': 315, 'left top': 315 };
        angle = map[d] != null ? map[d] : 180; stopsStart = 1;
      }
    } else if (kind === 'radial') {
      if (/^(circle|ellipse|closest|farthest|at )/.test(first)) { shape = first; stopsStart = 1; }
    } else { return { type: 'conic', css: bg }; }
    var stops = [];
    for (var i = stopsStart; i < parts.length; i++) {
      var p = parts[i];
      var mm = /^(.*?)(?:\s+(-?[\d.]+%|-?[\d.]+px))?$/.exec(p);
      var col = parseColor(mm ? mm[1].trim() : p);
      var pos = null;
      if (mm && mm[2] && /%$/.test(mm[2])) pos = parseFloat(mm[2]) / 100;
      if (col) stops.push({ color: col, pos: pos });
    }
    // distribute missing positions evenly
    if (stops.length) {
      if (stops[0].pos == null) stops[0].pos = 0;
      if (stops[stops.length - 1].pos == null) stops[stops.length - 1].pos = 1;
      var i0 = 0;
      for (var j = 1; j < stops.length; j++) {
        if (stops[j].pos != null) {
          for (var k = i0 + 1; k < j; k++) stops[k].pos = stops[i0].pos + (stops[j].pos - stops[i0].pos) * (k - i0) / (j - i0);
          i0 = j;
        }
      }
    }
    return { type: kind, angle: angle, shape: shape, stops: stops, css: bg };
  }
  function parseShadows(str) {
    if (!str || str === 'none') return [];
    return splitTop(str).map(function (s) {
      var inset = /\binset\b/.test(s); s = s.replace(/\binset\b/, '').trim();
      var m = /^(.*?)\s+(-?[\d.]+px)\s+(-?[\d.]+px)(?:\s+(-?[\d.]+px))?(?:\s+(-?[\d.]+px))?\s*(.*)$/.exec(s);
      var colorStr, x, y, blur, spread;
      if (m) { colorStr = (m[1] || m[6] || '').trim(); x = px(m[2]); y = px(m[3]); blur = px(m[4]); spread = px(m[5]); if (!colorStr) colorStr = m[6]; }
      else {
        var m2 = /^(-?[\d.]+px)\s+(-?[\d.]+px)(?:\s+(-?[\d.]+px))?(?:\s+(-?[\d.]+px))?\s+(.*)$/.exec(s);
        if (!m2) return null;
        x = px(m2[1]); y = px(m2[2]); blur = px(m2[3]); spread = px(m2[4]); colorStr = m2[5];
      }
      var col = parseColor(colorStr);
      if (!col) return null;
      return { x: x, y: y, blur: blur, spread: spread, color: col, inset: inset };
    }).filter(Boolean);
  }
  function rectOf(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left - OX, y: r.top - OY, w: r.width, h: r.height };
  }
  function nameOf(el) {
    return el.getAttribute('data-layer') || el.getAttribute('data-name') || el.id ||
      (typeof el.className === 'string' && el.className.trim() ? el.className.trim().split(/\s+/)[0] : '') || el.tagName.toLowerCase();
  }
  function effectiveOpacity(el) {
    var o = 1, e = el;
    while (e && e !== document.documentElement) {
      var cs = getComputedStyle(e); o *= parseFloat(cs.opacity);
      if (e === root) break;
      e = e.parentElement;
    }
    return round(o);
  }
  function chainTransform(el) {
    // accumulated rotation (deg) and scale along the ancestor chain, within the artboard
    var rot = 0, sx = 1, sy = 1, e = el;
    while (e && e !== document.documentElement) {
      var t = getComputedStyle(e).transform;
      if (t && t !== 'none') {
        var m = new DOMMatrix(t);
        rot += Math.atan2(m.b, m.a) * 180 / Math.PI;
        sx *= Math.hypot(m.a, m.b); sy *= Math.hypot(m.c, m.d);
      }
      if (e === root) break;
      e = e.parentElement;
    }
    return { rot: round(rot), sx: sx, sy: sy };
  }
  function clipOf(el, rect) {
    // nearest ancestor that clips (overflow not visible) and has a rounded corner or cuts this element
    var e = el.parentElement;
    while (e) {
      var cs = getComputedStyle(e);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.clipPath !== 'none') {
        var r = rectOf(e);
        var radii = parseRadii(cs, r.w, r.h);
        var rounded = radii.some(function (v) { return v > 0.5; });
        var cuts = rect.x < r.x - 0.5 || rect.y < r.y - 0.5 || rect.x + rect.w > r.x + r.w + 0.5 || rect.y + rect.h > r.y + r.h + 0.5;
        if (rounded || cuts) return { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h), radii: radii };
      }
      if (e === root || e === document.body) break;
      e = e.parentElement;
    }
    return null;
  }
  function addNode(n) { nodes.push(n); return n; }

  function isVisible(el, cs) {
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    return true;
  }

  // ---------- text ----------
  function applyTransform(txt, tt) {
    if (tt === 'uppercase') return txt.toUpperCase();
    if (tt === 'lowercase') return txt.toLowerCase();
    if (tt === 'capitalize') return txt.replace(/\b(\p{L})/gu, function (c) { return c.toUpperCase(); });
    return txt;
  }
  function extractText(el, cs, baseId, tIndex, textNode) {
    var raw = textNode.nodeValue;
    var range = document.createRange();
    var lines = [], cur = null;
    var fs = px(cs.fontSize);
    var fontStr = cs.fontStyle + ' ' + cs.fontWeight + ' ' + fs + 'px ' + cs.fontFamily;
    cctx.font = fontStr;
    var ascent = cctx.measureText('Hg').fontBoundingBoxAscent || fs * 0.8;
    var preserve = /^pre/.test(cs.whiteSpace);
    for (var i = 0; i < raw.length; i++) {
      range.setStart(textNode, i); range.setEnd(textNode, i + 1);
      var rects = range.getClientRects();
      var ch = raw[i];
      if (ch === '\n' && preserve) { cur = null; continue; }
      if (!rects.length) continue; // collapsed whitespace
      var r = rects[0];
      if (r.width === 0 && r.height === 0) continue;
      if (!cur || Math.abs((r.top + r.bottom) / 2 - cur.mid) > fs * 0.45) {
        cur = { text: '', left: r.left, right: r.right, top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2 };
        lines.push(cur);
      }
      cur.text += ch; cur.left = Math.min(cur.left, r.left); cur.right = Math.max(cur.right, r.right);
      cur.top = Math.min(cur.top, r.top); cur.bottom = Math.max(cur.bottom, r.bottom);
    }
    lines = lines.filter(function (l) { return l.text.replace(/\s/g, '').length > 0; });
    if (!lines.length) return;
    var align = cs.textAlign;
    if (align === 'start') align = cs.direction === 'rtl' ? 'right' : 'left';
    if (align === 'end') align = cs.direction === 'rtl' ? 'left' : 'right';
    if (align === 'justify') align = 'left';
    var ctRot = chainTransform(el);
    var rotated = Math.abs(ctRot.rot) > 0.01;
    var descent = cctx.measureText('Hg').fontBoundingBoxDescent || fs * 0.2;
    var pivot = null;
    if (rotated) {
      var bl = Infinity, bt = Infinity, br = -Infinity, bb = -Infinity;
      lines.forEach(function (l) { bl = Math.min(bl, l.left); bt = Math.min(bt, l.top); br = Math.max(br, l.right); bb = Math.max(bb, l.bottom); });
      pivot = { x: (bl + br) / 2 - OX, y: (bt + bb) / 2 - OY };
    }
    var rad = -ctRot.rot * Math.PI / 180;
    var outLines = lines.map(function (l) {
      var t = applyTransform(l.text.replace(/\s+$/, '').replace(/^\s+/, ''), cs.textTransform);
      if (rotated) {
        // un-rotate this line's center about the pivot, then place it as if the element were not rotated
        var cx = (l.left + l.right) / 2 - OX, cy = (l.top + l.bottom) / 2 - OY;
        var dx = cx - pivot.x, dy = cy - pivot.y;
        var ux = pivot.x + dx * Math.cos(rad) - dy * Math.sin(rad), uy = pivot.y + dx * Math.sin(rad) + dy * Math.cos(rad);
        cctx.font = fontStr;
        var wdt = (cctx.measureText(t).width + (cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing)) * t.length) * ctRot.sx;
        var left0 = ux - wdt / 2, right0 = ux + wdt / 2, top0 = uy - (ascent + descent) / 2;
        return { text: t, left: round(left0), right: round(right0), width: round(wdt),
          x: round(align === 'center' ? ux : align === 'right' ? right0 : left0), baseline: round(top0 + ascent) };
      }
      var left = l.left - OX, right = l.right - OX;
      return {
        text: t, left: round(left), right: round(right), width: round(right - left),
        x: round(align === 'center' ? (left + right) / 2 : align === 'right' ? right : left),
        baseline: round(l.top - OY + ascent)
      };
    });
    var family = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    fontsUsed[family] = true;
    var col = parseColor(cs.webkitTextFillColor && cs.webkitTextFillColor !== 'rgba(0, 0, 0, 0)' ? cs.webkitTextFillColor : cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    var ls = cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing);
    var lh = cs.lineHeight === 'normal' ? null : px(cs.lineHeight);
    var content = outLines.map(function (l) { return l.text; }).join(outLines.length > 1 && preserve ? '\n' : ' ');
    var minL = Math.min.apply(null, outLines.map(function (l) { return l.left; }));
    var maxR = Math.max.apply(null, outLines.map(function (l) { return l.right; }));
    var parentRect = rectOf(el);
    var blockLeft = parentRect.x + px(cs.paddingLeft) + px(cs.borderLeftWidth);
    var blockWidth = parentRect.w - px(cs.paddingLeft) - px(cs.paddingRight) - px(cs.borderLeftWidth) - px(cs.borderRightWidth);
    var ct = chainTransform(el);
    var firstTop = lines[0].top - OY;
    addNode({
      id: uniqueId(baseId + '.t' + tIndex), name: (el.getAttribute('data-layer') || content).slice(0, 40), type: 'text',
      x: round(minL), y: round(firstTop), w: round(maxR - minL), h: round(lines[lines.length - 1].bottom - lines[0].top - 0),
      rotation: ct.rot, opacity: effectiveOpacity(el), pivot: pivot ? { x: round(pivot.x), y: round(pivot.y) } : null,
      text: {
        content: content, lines: outLines, fontFamily: family, fontFamilyStack: cs.fontFamily, fontSize: round(fs * ct.sx),
        fontWeight: parseInt(cs.fontWeight, 10) || 400, fontStyle: cs.fontStyle, color: col, align: align,
        letterSpacing: round(ls), lineHeight: lh, textDecoration: cs.textDecorationLine,
        boxLeft: round(blockLeft), boxWidth: round(blockWidth),
        gradientText: (cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text') && cs.backgroundImage !== 'none'
      },
      clip: clipOf(textNode.parentElement, { x: minL, y: firstTop, w: maxR - minL, h: lines[lines.length - 1].bottom - lines[0].top })
    });
  }

  // ---------- element walk ----------
  function walk(el, parentId, indexAmongTag) {
    var cs = getComputedStyle(el);
    var tag = el.tagName.toLowerCase();
    if (/^(script|style|link|meta|head|title|noscript|template)$/.test(tag)) return;
    if (!isVisible(el, cs)) return;
    var r = rectOf(el);
    var baseId = el.getAttribute('data-layer') || el.getAttribute('data-name') || el.id ||
      (el === root ? 'root' : (parentId ? parentId + '/' : '') + tag + ':' + indexAmongTag);
    baseId = uniqueId(baseId);
    var name = (el === root && !el.getAttribute('data-layer') && !el.id) ? 'Background' : nameOf(el);
    var ct = chainTransform(el);
    var hasTransform = cs.transform !== 'none';
    var w = r.w, h = r.h, x = r.x, y = r.y;
    if (hasTransform && Math.abs(ct.rot) > 0.01) {
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      w = el.offsetWidth * ct.sx; h = el.offsetHeight * ct.sy;
      x = cx - w / 2; y = cy - h / 2;
    }
    var opacity = effectiveOpacity(el);
    var radii = parseRadii(cs, w, h);

    // -- box visuals (background color, border, gradient, shadow)
    var bg = parseColor(cs.backgroundColor);
    var bgImage = cs.backgroundImage;
    var borders = [
      { w: px(cs.borderTopWidth), c: parseColor(cs.borderTopColor), s: cs.borderTopStyle },
      { w: px(cs.borderRightWidth), c: parseColor(cs.borderRightColor), s: cs.borderRightStyle },
      { w: px(cs.borderBottomWidth), c: parseColor(cs.borderBottomColor), s: cs.borderBottomStyle },
      { w: px(cs.borderLeftWidth), c: parseColor(cs.borderLeftColor), s: cs.borderLeftStyle }
    ];
    var hasBorder = borders.some(function (b) { return b.w > 0 && b.c && b.s !== 'none'; });
    var uniform = hasBorder && borders.every(function (b) { return b.w === borders[0].w && b.s === borders[0].s && b.c && borders[0].c && b.c.r === borders[0].c.r && b.c.g === borders[0].c.g && b.c.b === borders[0].c.b && b.c.a === borders[0].c.a; });
    var shadows = parseShadows(cs.boxShadow).filter(function (s) { return !s.inset; });
    var clip = clipOf(el, { x: x, y: y, w: w, h: h });

    if (bg || (uniform && hasBorder) || shadows.length) {
      var rectNode = {
        id: baseId + '#box', name: name, type: 'rect', x: round(x), y: round(y), w: round(w), h: round(h), rotation: ct.rot, opacity: opacity,
        radii: radii,
        fill: bg ? { type: 'solid', color: bg } : null,
        stroke: (uniform && hasBorder) ? { width: round(borders[0].w), color: borders[0].c, style: borders[0].s } : null,
        shadows: shadows, clip: clip
      };
      if (bg || rectNode.stroke) { usedIds[rectNode.id] = true; addNode(rectNode); }
      else if (shadows.length) { notes.push(baseId + ': box-shadow without a fill was skipped'); }
    }
    if (hasBorder && !uniform) {
      // per-side borders as thin rectangles
      var sides = [['top', 0], ['right', 1], ['bottom', 2], ['left', 3]];
      sides.forEach(function (sd) {
        var b = borders[sd[1]]; if (!(b.w > 0 && b.c && b.s !== 'none')) return;
        var bx = x, by = y, bw = w, bh = h;
        if (sd[0] === 'top') bh = b.w; if (sd[0] === 'bottom') { by = y + h - b.w; bh = b.w; }
        if (sd[0] === 'left') bw = b.w; if (sd[0] === 'right') { bx = x + w - b.w; bw = b.w; }
        addNode({ id: baseId + '#border-' + sd[0], name: name + ' border ' + sd[0], type: 'rect', x: round(bx), y: round(by), w: round(bw), h: round(bh), rotation: ct.rot, opacity: opacity, radii: [0, 0, 0, 0], fill: { type: 'solid', color: b.c }, stroke: null, shadows: [], clip: clip });
      });
    }
    if (bgImage && bgImage !== 'none') {
      splitTop(bgImage).forEach(function (layer, li) {
        var g = parseGradient(layer);
        if (g) {
          addNode({ id: baseId + '#grad' + (li || ''), name: name + ' gradient', type: 'rect', x: round(x), y: round(y), w: round(w), h: round(h), rotation: ct.rot, opacity: opacity, radii: radii, fill: { type: 'gradient', gradient: g }, stroke: null, shadows: [], clip: clip });
        } else {
          var um = /url\(["']?(.*?)["']?\)/.exec(layer);
          if (um) {
            addNode({ id: baseId + '#bgimg' + (li || ''), name: name + ' image', type: 'image', x: round(x), y: round(y), w: round(w), h: round(h), rotation: ct.rot, opacity: opacity, radii: radii,
              image: { src: um[1], fit: /contain/.test(cs.backgroundSize) ? 'contain' : /cover/.test(cs.backgroundSize) ? 'cover' : 'fill', natural: null, background: true, selector: null }, clip: clip });
          }
        }
      });
    }

    // -- replaced / special elements
    if (tag === 'img') {
      var objFit = cs.objectFit;
      addNode({ id: baseId, name: name, type: 'image', x: round(x), y: round(y), w: round(w), h: round(h), rotation: ct.rot, opacity: opacity, radii: radii,
        image: { src: el.currentSrc || el.src, fit: objFit === 'cover' ? 'cover' : objFit === 'contain' ? 'contain' : 'fill', natural: [el.naturalWidth, el.naturalHeight], background: false }, clip: clip });
      return;
    }
    if (tag === 'svg') {
      var clone = el.cloneNode(true);
      if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', round(r.w)); clone.setAttribute('height', round(r.h));
      var svgText = clone.outerHTML.replace(/currentColor/g, cs.color);
      addNode({ id: baseId, name: name, type: 'svg', x: round(x), y: round(y), w: round(w), h: round(h), rotation: ct.rot, opacity: opacity, svg: svgText, clip: clip });
      return;
    }
    if (tag === 'canvas' || tag === 'video') {
      addNode({ id: baseId, name: name, type: 'image', x: round(x), y: round(y), w: round(w), h: round(h), rotation: ct.rot, opacity: opacity, radii: radii, image: { src: null, fit: 'fill', natural: null, raster: true }, clip: clip });
      return;
    }

    // -- children in approximate paint order
    var kids = Array.prototype.slice.call(el.childNodes);
    var tagCount = {}, tIdx = 0;
    var items = kids.map(function (k, i) { return { k: k, i: i }; });
    function zOf(k) {
      if (k.nodeType !== 1) return 0;
      var kcs = getComputedStyle(k);
      if (kcs.position !== 'static' && kcs.zIndex !== 'auto') return parseInt(kcs.zIndex, 10) || 0;
      return 0;
    }
    items.forEach(function (it) { it.z = zOf(it.k); });
    items.sort(function (a, b) { return a.z - b.z || a.i - b.i; });
    // assign per-tag indexes in DOM order so IDs do not depend on z-index sorting
    var domIdx = {};
    kids.forEach(function (k) { if (k.nodeType === 1) { var t = k.tagName.toLowerCase(); domIdx[t] = (domIdx[t] == null ? 0 : domIdx[t] + 1); k.__idx = domIdx[t]; } });
    kids.forEach(function (k, i) { if (k.nodeType === 3) { k.__tidx = tIdx++; } });
    items.forEach(function (it) {
      var k = it.k;
      if (k.nodeType === 3) {
        if (k.nodeValue.replace(/\s+/g, '') === '') return;
        extractText(el, cs, baseId, k.__tidx, k);
      } else if (k.nodeType === 1) {
        walk(k, baseId, k.__idx);
      }
    });
  }

  // page background (html) as the bottom layer when the artboard root is body
  var htmlBg = parseColor(getComputedStyle(document.documentElement).backgroundColor);
  var bodyBg = parseColor(getComputedStyle(document.body).backgroundColor);
  var pageBg = (root === document.body) ? (bodyBg || htmlBg) : (htmlBg);
  if (pageBg && root === document.body && !bodyBg) {
    addNode({ id: 'page-background', name: 'Page Background', type: 'rect', x: 0, y: 0, w: W, h: H, rotation: 0, opacity: 1, radii: [0, 0, 0, 0], fill: { type: 'solid', color: pageBg }, stroke: null, shadows: [], clip: null });
    usedIds['page-background'] = true;
  }
  walk(root, '', 0);

  return {
    version: 1, name: document.title || 'Design', width: W, height: H,
    background: pageBg, fonts: Object.keys(fontsUsed), nodes: nodes, notes: notes
  };
};
