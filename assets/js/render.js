/* 拼豆乐园 · Canvas 渲染引擎（高密度棋盘 + balanced 保色圆润材质）
   策略：
   1) 底板缓存：固定预填格画“原色轻暗缝衬底 + 圆润豆”；待填槽单独画槽位，不铺完成色衬底。
   2) 待填覆盖层：已填的待填格增量画入 overlay 缓存；撤销/恢复时重建 overlay；满幅只画两块缓存。
   3) 放大（>=8 CSS px/格）切动态绘制并做视口裁切，只遍历可见格。
   4) 按需 rAF：无动画/引导/错误/浮动文字时停止重绘。
   5) 完成图/目标图/缩略图共用同一真实矩阵与 balanced 材质。 */
(function (global) {
  'use strict';

  var D = global.PLData;
  var LOD_SCALE = 8;
  var CACHE_MIN = 8;

  function hexToRgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function mixRgb(h1, h2, t) {
    var a = hexToRgb(h1), b = hexToRgb(h2);
    return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' + Math.round(a[1] + (b[1] - a[1]) * t) + ',' + Math.round(a[2] + (b[2] - a[2]) * t) + ')';
  }
  function tint(h, t) {
    return 'rgb(' + hexToRgb(h).map(function (v) { return Math.round(t > 0 ? v + (255 - v) * t : v * (1 + t)); }).join(',') + ')';
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rr(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function nowMs() { return (global.performance && performance.now) ? performance.now() : Date.now(); }

  /* ---------------- balanced 材质（与 material-beta.js 同参数/同算法，ES5 内嵌） ---------------- */
  function materialParams(cellCss) {
    var a = clamp((cellCss - 10 / 3) / (12 - 10 / 3), 0, 1);
    return {
      tier: 'balanced-' + Math.round(a * 100),
      inset: 0.012 + 0.006 * a,
      radius: 0.34 + 0.04 * a,
      topLight: 0.012 + 0.008 * a,
      bottomShade: 0.06 + 0.02 * a,
      seamShade: 0.09 + 0.015 * a,
      spotAlpha: 0.018 + 0.01 * a,
      placement: 1
    };
  }
  function quantizeCell(cellCss) {
    var c = clamp(Number(cellCss) || 3.3333, 3.3333, 12);
    if (c <= 3.34) return 3.3333;
    return Math.round(c);
  }
  var DYNAMIC_BUCKETS = [3.3333, 5, 8, 10, 12, 16, 20, 24];
  function dynamicCell(cellCss) {
    var c = clamp(Number(cellCss) || 3.3333, 3.3333, 24);
    var best = DYNAMIC_BUCKETS[0], bd = Infinity;
    for (var i = 0; i < DYNAMIC_BUCKETS.length; i++) {
      var d = Math.abs(DYNAMIC_BUCKETS[i] - c);
      if (d < bd) { bd = d; best = DYNAMIC_BUCKETS[i]; }
    }
    return best;
  }
  var spriteCache = {};
  function getBalancedSprite(hex, cellCss) {
    var p = materialParams(cellCss);
    var key = hex + '|' + p.tier;
    if (spriteCache[key]) return spriteCache[key];
    var SZ = 64;
    var cv = document.createElement('canvas');
    cv.width = cv.height = SZ;
    var c = cv.getContext('2d');
    var m = p.inset * SZ, w = SZ - m * 2;
    rr(c, m, m, w, w, w * p.radius);
    var g = c.createLinearGradient(14 / 120 * SZ, 5 / 120 * SZ, 93 / 120 * SZ, 118 / 120 * SZ);
    g.addColorStop(0, tint(hex, p.topLight));
    g.addColorStop(0.28, hex);
    g.addColorStop(0.66, hex);
    g.addColorStop(1, tint(hex, -p.bottomShade));
    c.fillStyle = g; c.fill();
    c.save(); c.clip();
    var s = c.createRadialGradient(38 / 120 * SZ, 27 / 120 * SZ, 0, 38 / 120 * SZ, 27 / 120 * SZ, 26 / 120 * SZ);
    s.addColorStop(0, 'rgba(255,255,255,' + p.spotAlpha + ')');
    s.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = s; c.fillRect(8 / 120 * SZ, 0, 64 / 120 * SZ, 60 / 120 * SZ);
    c.restore();
    spriteCache[key] = cv;
    return cv;
  }
  /* 兼容旧导出名：默认按 12px/格 balanced 精灵 */
  function getCandySprite(hex) { return getBalancedSprite(hex, 12); }

  function drawFilled(ctx, x, y, size, hex, cellCss, p) {
    p = p || materialParams(cellCss);
    ctx.fillStyle = tint(hex, -p.seamShade);
    ctx.fillRect(x, y, size, size);
    ctx.drawImage(getBalancedSprite(hex, cellCss), x, y, size, size);
  }

  /* 静态整图绘制（目标图缩略 / 完成预览 / 导入预览）：同一真实矩阵 + balanced 材质 */
  function drawFullPattern(cv, cell, level) {
    var rows = level.pattern, H = rows.length, W = rows[0].length;
    var cap = cell <= 10 ? 480 : (cell <= 12 ? 320 : 960);
    var maxDim = Math.max(W, H) || 1;
    var cpx = Math.max(2, Math.min(cell, Math.floor(cap / maxDim)));
    cv.width = W * cpx; cv.height = H * cpx;
    var c = cv.getContext('2d');
    c.clearRect(0, 0, cv.width, cv.height);
    var cellCss = quantizeCell(cpx);
    var p = materialParams(cellCss);
    for (var r = 0; r < H; r++) {
      for (var col = 0; col < W; col++) {
        var ch = rows[r].charAt(col);
        if (ch === '.') continue;
        var chip = level.palette[ch];
        if (!chip) continue;
        drawFilled(c, col * cpx, r * cpx, cpx, chip.hex, cellCss, p);
      }
    }
  }

  function create(canvas, getState) {
    var ctx = canvas.getContext('2d');
    var view = { w: 0, h: 0, dpr: 1 };
    var cam = { scale: 12, tx: 0, ty: 0 };
    var fitScale = 12;
    var maxScale = 24;
    var autoFit = true;
    var selectedColor = null, hintSet = null, hintList = null, codeHint = true, coach = null;
    var focusMode = false, previewColor = null, viewListener = null;
    var focusMaskCanvas = null, focusMaskKey = '';
    var lastViewKey = '';
    var err = { i: -1, until: 0 };
    var anims = {};
    var animCount = 0;
    var floaters = [];
    var rafId = null, running = false, dirty = true;
    var baseCache = null, overlayCanvas = null, overlayCtx = null;
    var cacheState = null;
    var cacheCell = 16, cacheCss = 3.3333;
    var cacheBuildMs = 0, cacheBuildCount = 0, cacheReleased = 0;
    var colorCells = {};
    var stats = { frames: 0, drawMsTotal: 0, lastDrawMs: 0, maxDrawMs: 0, lastCellsDrawn: 0, lastPendingDrawn: 0, lastMode: 'idle' };

    function levelOf(S) { return D.LEVELS[S.levelIndex]; }
    function hexOf(S, key) {
      var lv = levelOf(S);
      return lv && lv.palette && lv.palette[key] ? lv.palette[key].hex : '#ccc';
    }

    function releaseCaches() {
      if (baseCache) { baseCache.width = 0; baseCache.height = 0; baseCache = null; cacheReleased++; }
      if (overlayCanvas) { overlayCanvas.width = 0; overlayCanvas.height = 0; overlayCanvas = null; overlayCtx = null; cacheReleased++; }
      cacheState = null;
      colorCells = {};
    }

    var slotSpriteCache = {};
    function getSlotSprite(hex, size) {
      var key = hex + '|' + size;
      if (slotSpriteCache[key]) return slotSpriteCache[key];
      var cv = document.createElement('canvas');
      cv.width = cv.height = size;
      var c = cv.getContext('2d');
      var inset = size * 0.07, s = size - inset * 2;
      rr(c, inset, inset, s, s, s * 0.34);
      c.fillStyle = mixRgb('#FFF8EE', hex, 0.55);
      c.fill();
      c.lineWidth = Math.max(1, size * 0.045);
      c.strokeStyle = mixRgb('#FFF8EE', hex, 0.78);
      c.stroke();
      var d = size * 0.30;
      rr(c, (size - d) / 2, (size - d) / 2, d, d, d * 0.30);
      c.fillStyle = mixRgb('#FFF6EA', hex, 0.88);
      c.fill();
      slotSpriteCache[key] = cv;
      return cv;
    }

    function buildCaches(S) {
      var t0 = nowMs();
      releaseCaches();
      var cols = S.cols, rows = S.rows;
      var maxDim = Math.max(cols, rows);
      cacheCell = maxDim <= 108 ? 16 : 12;
      cacheCss = quantizeCell(fitScale || 12);
      var p = materialParams(cacheCss);
      baseCache = document.createElement('canvas');
      baseCache.width = cols * cacheCell;
      baseCache.height = rows * cacheCell;
      var bc = baseCache.getContext('2d');
      overlayCanvas = document.createElement('canvas');
      overlayCanvas.width = cols * cacheCell;
      overlayCanvas.height = rows * cacheCell;
      overlayCtx = overlayCanvas.getContext('2d');
      colorCells = {};
      for (var r = 0; r < rows; r++) {
        for (var col = 0; col < cols; col++) {
          var i = r * cols + col;
          var key = S.target[i];
          if (!key) continue;
          if (!colorCells[key]) colorCells[key] = [];
          colorCells[key].push(i);
          var hex = S.palette[key].hex;
          if (S.pendingMask && S.pendingMask[i]) {
            bc.drawImage(getSlotSprite(hex, cacheCell), col * cacheCell, r * cacheCell);
            if (S.cells[i].st === 1) drawFilled(overlayCtx, col * cacheCell, r * cacheCell, cacheCell, hex, cacheCss, p);
          } else {
            drawFilled(bc, col * cacheCell, r * cacheCell, cacheCell, hex, cacheCss, p);
          }
        }
      }
      cacheState = S;
      cacheBuildMs = nowMs() - t0;
      cacheBuildCount++;
    }

    function ensureCaches(S) {
      if (cacheState === S && baseCache && overlayCanvas) return;
      if (!fitScale || fitScale <= 0) fitView();
      buildCaches(S);
    }

    function syncOverlay(S) {
      if (!overlayCtx || cacheState !== S) { if (S) buildCaches(S); return; }
      var cols = S.cols, rows = S.rows;
      var p = materialParams(cacheCss);
      overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
      var list = S.pendingList || [];
      for (var k = 0; k < list.length; k++) {
        var i = list[k];
        if (S.cells[i].st !== 1) continue;
        var r = Math.floor(i / cols), col = i % cols;
        drawFilled(overlayCtx, col * cacheCell, r * cacheCell, cacheCell, S.palette[S.target[i]].hex, cacheCss, p);
      }
    }

    function updateOverlayCell(S, i) {
      if (!overlayCtx || cacheState !== S) return;
      var cols = S.cols;
      var r = Math.floor(i / cols), col = i % cols;
      drawFilled(overlayCtx, col * cacheCell, r * cacheCell, cacheCell, S.palette[S.target[i]].hex, cacheCss, materialParams(cacheCss));
    }

    function resize() {
      var oldW = view.w, oldH = view.h;
      var rect = canvas.getBoundingClientRect();
      view.w = Math.max(10, rect.width);
      view.h = Math.max(10, rect.height);
      view.dpr = Math.min(global.devicePixelRatio || 1, 2);
      canvas.width = Math.round(view.w * view.dpr);
      canvas.height = Math.round(view.h * view.dpr);
      var S = getState();
      var cols = S ? S.cols : 20, rows = S ? S.rows : 20;
      var pad = 0.5;
      fitScale = Math.min(view.w / (cols + pad), view.h / (rows + pad));
      maxScale = Math.min(44, Math.max(24, fitScale * 8));
      if (autoFit || !oldW) {
        fitView();
      } else {
        var wx = oldW ? ((oldW / 2 - cam.tx) / cam.scale) : cols / 2;
        var wy = oldH ? ((oldH / 2 - cam.ty) / cam.scale) : rows / 2;
        cam.scale = clamp(cam.scale, fitScale * 0.7, maxScale);
        cam.tx = view.w / 2 - wx * cam.scale;
        cam.ty = view.h / 2 - wy * cam.scale;
        clampCam();
      }
      if (cacheState) {
        var q = quantizeCell(fitScale);
        if (q !== cacheCss) syncOverlay(cacheState); // 触发重算时保持缓存参数
      }
      requestRender();
    }

    function fitView() {
      var S = getState();
      var cols = S ? S.cols : 20, rows = S ? S.rows : 20;
      var pad = 0.5;
      fitScale = Math.min(view.w / (cols + pad), view.h / (rows + pad));
      maxScale = Math.min(44, Math.max(24, fitScale * 8));
      cam.scale = fitScale;
      cam.tx = (view.w - cols * cam.scale) / 2;
      cam.ty = (view.h - rows * cam.scale) / 2;
      autoFit = true;
      requestRender();
    }
    function clampCam() {
      var S = getState();
      var cols = S ? S.cols : 20, rows = S ? S.rows : 20;
      cam.scale = clamp(cam.scale, fitScale * 0.7, maxScale);
      var pw = cols * cam.scale, ph = rows * cam.scale;
      cam.tx = clamp(cam.tx, view.w * 0.45 - pw, view.w * 0.55);
      cam.ty = clamp(cam.ty, view.h * 0.45 - ph, view.h * 0.55);
    }
    function getCamera() { return { scale: cam.scale, tx: cam.tx, ty: cam.ty, fitScale: fitScale, maxScale: maxScale, viewW: view.w, viewH: view.h, cols: getState() ? getState().cols : 0, rows: getState() ? getState().rows : 0 }; }
    function zoomAt(sx, sy, factor) {
      var ns = clamp(cam.scale * factor, fitScale * 0.7, maxScale);
      var k = ns / cam.scale;
      cam.tx = sx - (sx - cam.tx) * k;
      cam.ty = sy - (sy - cam.ty) * k;
      cam.scale = ns;
      autoFit = false;
      clampCam();
      requestRender();
    }
    function screenToCell(sx, sy) {
      var S = getState(); if (!S) return null;
      var wx = (sx - cam.tx) / cam.scale, wy = (sy - cam.ty) / cam.scale;
      var c = Math.floor(wx), r = Math.floor(wy);
      if (c < 0 || c >= S.cols || r < 0 || r >= S.rows) return null;
      return { r: r, c: c, i: r * S.cols + c };
    }
    function cellToScreen(i) {
      var S = getState();
      var cols = S ? S.cols : 20;
      return { x: cam.tx + (i % cols + 0.5) * cam.scale, y: cam.ty + (Math.floor(i / cols) + 0.5) * cam.scale };
    }
    function cellCenter(i, cols) { return { x: (i % cols) + 0.5, y: Math.floor(i / cols) + 0.5 }; }
    function visibleBounds(S) {
      var c0 = Math.max(0, Math.floor((0 - cam.tx) / cam.scale) - 1);
      var c1 = Math.min(S.cols - 1, Math.ceil((view.w - cam.tx) / cam.scale) + 1);
      var r0 = Math.max(0, Math.floor((0 - cam.ty) / cam.scale) - 1);
      var r1 = Math.min(S.rows - 1, Math.ceil((view.h - cam.ty) / cam.scale) + 1);
      if (c0 > c1 || r0 > r1) return null;
      return { c0: c0, c1: c1, r0: r0, r1: r1 };
    }

    function drawSlotDetailed(x, y, idx, targetKey, S, now, selected) {
      var hex = hexOf(S, targetKey);
      // 动态模式同样复用槽位精灵，避免每格创建渐变/路径；仅选中/提示/错误/色号叠加少量描边文字
      ctx.drawImage(getSlotSprite(hex, 64), x, y, 1, 1);
      if (codeHint && cam.scale >= 12 && S.codes && S.codes[targetKey]) {
        ctx.save();
        ctx.font = '900 0.52px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 0.12; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,250,242,0.92)';
        ctx.strokeText(S.codes[targetKey], x + 0.5, y + 0.52);
        ctx.fillStyle = '#4A2A22';
        ctx.fillText(S.codes[targetKey], x + 0.5, y + 0.52);
        ctx.restore();
      }
    }

    function drawAnimatedBead(i, key, an, now, S, cellCss, p) {
      var cols = S.cols;
      var x = i % cols, y = Math.floor(i / cols);
      var prog = (now - an.t0 - an.delay) / an.dur;
      var hex = S.palette[key].hex;
      if (prog < 0) {
        if (!coach && !(hintSet && hintSet[i])) {
          rr(ctx, x + 0.07, y + 0.07, 0.86, 0.86, 0.34);
          ctx.fillStyle = mixRgb('#FFF8EE', hex, 0.24); ctx.fill();
        }
        return true;
      }
      if (prog < 1) {
        var e = 1 - Math.pow(1 - prog, 3);
        var drop = -(1 - e) * 0.45;
        var sc = 1.22 - 0.22 * e;
        var bounce = Math.sin(prog * Math.PI) * 0.05;
        var size = (0.96 + bounce) * sc;
        var off = (1 - size) / 2;
        ctx.save();
        ctx.globalAlpha = Math.min(1, prog * 4);
        ctx.fillStyle = tint(hex, -p.seamShade);
        ctx.fillRect(x, y, 1, 1);
        ctx.drawImage(getBalancedSprite(hex, cellCss), x + off, y + off + drop, size, size);
        ctx.restore();
        return true;
      }
      return false;
    }

    function ensureFocusMask(S, activeColor) {
      var key = S.levelId + '|' + activeColor + '|' + S.filled + '|' + (S.cells && S.cells.length);
      if (focusMaskCanvas && focusMaskKey === key) return focusMaskCanvas;
      if (!focusMaskCanvas) focusMaskCanvas = document.createElement('canvas');
      if (focusMaskCanvas.width !== S.cols || focusMaskCanvas.height !== S.rows) {
        focusMaskCanvas.width = S.cols; focusMaskCanvas.height = S.rows;
      }
      var fc = focusMaskCanvas.getContext('2d');
      var img = fc.createImageData(S.cols, S.rows);
      var d = img.data;
      for (var i = 0; i < S.target.length; i++) {
        var t = S.target[i];
        if (!t || S.cells[i].st !== 2 || t === activeColor) continue;
        var o = i * 4;
        d[o] = 255; d[o + 1] = 249; d[o + 2] = 240; d[o + 3] = 255;
      }
      fc.putImageData(img, 0, 0);
      focusMaskKey = key;
      return focusMaskCanvas;
    }

    function drawSelectedOverlay(S, bounds, cacheMode, now) {
      if (!S || S.finished) return;
      var activeColor = previewColor || selectedColor;
      var isFocus = focusMode || !!previewColor;
      if (isFocus && activeColor) {
        var mask = ensureFocusMask(S, activeColor);
        ctx.save();
        ctx.globalAlpha = 0.52;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(mask, 0, 0, S.cols, S.rows);
        ctx.restore();
      }
      if (!activeColor) return;
      var list = colorCells[activeColor];
      if (!list) return;
      var lw = Math.max(0.03, (isFocus ? 1.8 : 0.65) / cam.scale);
      var pulse = 0.82 + 0.18 * Math.sin(now / 260);
      for (var k = 0; k < list.length; k++) {
        var i = list[k];
        if (S.cells[i].st !== 2) continue;
        var r = Math.floor(i / S.cols), c = i % S.cols;
        if (r < bounds.r0 || r > bounds.r1 || c < bounds.c0 || c > bounds.c1) continue;
        rr(ctx, c + 0.04, r + 0.04, 0.92, 0.92, 0.36);
        ctx.fillStyle = 'rgba(255,208,82,' + ((isFocus ? 0.22 : 0.035) * pulse).toFixed(3) + ')';
        ctx.fill();
        ctx.lineWidth = lw;
        ctx.strokeStyle = isFocus ? 'rgba(255,150,20,0.95)' : 'rgba(255,168,28,' + (0.5 * pulse + 0.12).toFixed(3) + ')';
        ctx.stroke();
      }
    }

    function drawHintOverlay(S, bounds, cacheMode) {
      if (!hintList || !hintList.length) return;
      var lw = Math.max(0.075, 2.4 / cam.scale);
      for (var k = 0; k < hintList.length; k++) {
        var i = hintList[k];
        if (S.cells[i].st !== 2) continue;
        var r = Math.floor(i / S.cols), c = i % S.cols;
        if (r < bounds.r0 || r > bounds.r1 || c < bounds.c0 || c > bounds.c1) continue;
        rr(ctx, c + 0.015, r + 0.015, 0.97, 0.97, 0.38);
        ctx.lineWidth = lw; ctx.strokeStyle = 'rgba(255,246,234,0.96)'; ctx.stroke();
        rr(ctx, c + 0.015, r + 0.015, 0.97, 0.97, 0.38);
        ctx.lineWidth = Math.max(0.06, 1.6 / cam.scale); ctx.strokeStyle = 'rgba(255,176,32,0.92)'; ctx.stroke();
      }
    }

    function drawCoach(now, S) {
      if (!coach) return;
      var ct = now - coach.t0;
      var cp = 0.5 + 0.5 * Math.sin(now / 200);
      var px = 1 / cam.scale;
      var lw = Math.max(0.075, 2.4 * px);
      var dotR = Math.max(0.095, 3.2 * px);
      var haloR = Math.max(0.27, 7 * px);
      var innerR = Math.max(0.165, 4.2 * px);
      for (var ci = 0; ci < coach.cells.length; ci++) {
        var cidx = coach.cells[ci];
        if (S.cells[cidx].st !== 2) continue;
        var ccx = cidx % S.cols, ccy = Math.floor(cidx / S.cols);
        rr(ctx, ccx + 0.02, ccy + 0.02, 0.96, 0.96, 0.38);
        ctx.lineWidth = lw; ctx.strokeStyle = 'rgba(255,246,234,0.94)'; ctx.stroke();
        rr(ctx, ccx + 0.02, ccy + 0.02, 0.96, 0.96, 0.38);
        ctx.lineWidth = Math.max(0.05, 1.8 * px); ctx.strokeStyle = 'rgba(255,176,32,' + (0.55 + 0.4 * cp).toFixed(3) + ')'; ctx.stroke();
      }
      if (coach.mode === 'swipe' && coach.path && coach.path.length > 1) {
        var path = coach.path, segs = path.length - 1;
        var tt = (ct % 1500) / 1500;
        var head = tt * segs;
        var seg = Math.min(segs - 1, Math.floor(head)), f = head - seg;
        var pa = cellCenter(path[seg], S.cols), pb = cellCenter(path[seg + 1], S.cols);
        var hx = pa.x + (pb.x - pa.x) * f, hy = pa.y + (pb.y - pa.y) * f;
        for (var d = 0; d < seg; d++) {
          var dp = cellCenter(path[d], S.cols);
          ctx.beginPath(); ctx.arc(dp.x, dp.y, dotR, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,208,82,0.40)'; ctx.fill();
        ctx.beginPath(); ctx.arc(hx, hy, innerR, 0, Math.PI * 2);
        ctx.fillStyle = '#FFD052'; ctx.fill();
        ctx.lineWidth = lw; ctx.strokeStyle = '#FFF6EA'; ctx.stroke();
      } else if (coach.mode === 'longpress') {
        var anchor = cellCenter(coach.cells[0], S.cols);
        var ph = (ct % 1300) / 1300;
        var ringMin = Math.max(0.22, 6 * px);
        ctx.beginPath(); ctx.arc(anchor.x, anchor.y, ringMin + ph * Math.max(0.40, 9 * px), 0, Math.PI * 2);
        ctx.lineWidth = lw; ctx.strokeStyle = 'rgba(255,208,82,' + (0.85 * (1 - ph)).toFixed(3) + ')'; ctx.stroke();
        var hold = Math.min(1, ph / 0.5);
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, Math.max(0.47, 13 * px), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hold);
        ctx.lineWidth = Math.max(0.085, 2.6 * px); ctx.strokeStyle = '#FFD052'; ctx.lineCap = 'round'; ctx.stroke();
        ctx.beginPath(); ctx.arc(anchor.x, anchor.y, Math.max(0.12, 3 * px), 0, Math.PI * 2);
        ctx.fillStyle = '#FFD052'; ctx.fill();
        ctx.lineWidth = Math.max(0.05, 1.6 * px); ctx.strokeStyle = '#FFF6EA'; ctx.stroke();
      } else if (coach.mode === 'tap') {
        var tapAnchor = cellCenter(coach.cells[0], S.cols);
        var tp = (ct % 1200) / 1200;
        ctx.beginPath(); ctx.arc(tapAnchor.x, tapAnchor.y, Math.max(0.30, 7 * px) + tp * Math.max(0.35, 8 * px), 0, Math.PI * 2);
        ctx.lineWidth = lw; ctx.strokeStyle = 'rgba(255,150,20,' + (0.9 * (1 - tp)).toFixed(3) + ')'; ctx.stroke();
        ctx.beginPath(); ctx.arc(tapAnchor.x, tapAnchor.y, Math.max(0.16, 3.5 * px), 0, Math.PI * 2);
        ctx.fillStyle = '#FFD052'; ctx.fill();
        ctx.lineWidth = Math.max(0.05, 1.6 * px); ctx.strokeStyle = '#FFF6EA'; ctx.stroke();
      }
    }

    function drawFloaters(now, S) {
      for (var fl = floaters.length - 1; fl >= 0; fl--) {
        var ft = floaters[fl];
        var flp = (now - ft.t0) / ft.dur;
        if (flp >= 1) { floaters.splice(fl, 1); continue; }
        var efl = 1 - Math.pow(1 - flp, 3);
        var fx = ft.x, fy = ft.y - 0.1 - efl * 0.9;
        ctx.save();
        ctx.globalAlpha = flp < 0.65 ? 1 : Math.max(0, (1 - flp) / 0.35);
        ctx.font = '900 0.60px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 0.16; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,251,243,0.96)';
        ctx.strokeText(ft.text, fx, fy);
        ctx.fillStyle = ft.color || '#E8862B';
        ctx.fillText(ft.text, fx, fy);
        ctx.restore();
      }
    }

    function draw(now) {
      var t0 = nowMs();
      var S = getState();
      if (!S) return;
      if (cacheState !== S) ensureCaches(S);
      var dpr = view.dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, view.w, view.h);
      var bounds = visibleBounds(S);
      if (!bounds) return;
      var cacheMode = cam.scale < LOD_SCALE;
      var renderCss = cacheMode ? cacheCss : dynamicCell(cam.scale);
      var p = materialParams(renderCss);
      var cellsDrawn = 0, pendingDrawn = 0;
      var mode = cacheMode ? 'cache' : 'dynamic';

      ctx.save();
      ctx.translate(cam.tx, cam.ty);
      ctx.scale(cam.scale, cam.scale);
      ctx.imageSmoothingEnabled = true;

      if (cacheMode) {
        var C = cacheCell;
        var cw = bounds.c1 - bounds.c0 + 1, ch = bounds.r1 - bounds.r0 + 1;
        ctx.drawImage(baseCache, bounds.c0 * C, bounds.r0 * C, cw * C, ch * C, bounds.c0, bounds.r0, cw, ch);
        ctx.drawImage(overlayCanvas, bounds.c0 * C, bounds.r0 * C, cw * C, ch * C, bounds.c0, bounds.r0, cw, ch);
        cellsDrawn = cw * ch;
        for (var k in anims) {
          if (!Object.prototype.hasOwnProperty.call(anims, k)) continue;
          var ai = parseInt(k, 10);
          var ar = Math.floor(ai / S.cols), ac = ai % S.cols;
          if (ar < bounds.r0 || ar > bounds.r1 || ac < bounds.c0 || ac > bounds.c1) continue;
          pendingDrawn++;
          var still = drawAnimatedBead(ai, S.target[ai], anims[k], now, S, renderCss, p);
          if (!still) delete anims[k];
        }
        drawSelectedOverlay(S, bounds, true, now);
        drawHintOverlay(S, bounds, true);
        drawCoach(now, S);
        drawFloaters(now, S);
      } else {
        for (var r = bounds.r0; r <= bounds.r1; r++) {
          for (var c = bounds.c0; c <= bounds.c1; c++) {
            var i = r * S.cols + c;
            var key = S.target[i];
            if (!key) continue;
            cellsDrawn++;
            if (S.pendingMask && S.pendingMask[i]) pendingDrawn++;
            var hex = S.palette[key].hex;
            if (S.cells[i].st === 2) {
              if (err.i === i && now < err.until) {
                var shake = Math.sin(now / 20) * 0.05;
                drawSlotDetailed(c + shake, r, i, key, S, now, true);
                rr(ctx, c + 0.02 + shake, r + 0.02, 0.96, 0.96, 0.38);
                ctx.lineWidth = 0.055; ctx.strokeStyle = 'rgba(239,83,114,0.85)'; ctx.stroke();
              } else {
                drawSlotDetailed(c, r, i, key, S, now, true);
              }
            } else {
              var an = anims[i];
              if (an) {
                var dst = drawAnimatedBead(i, key, an, now, S, renderCss, p);
                if (!dst) delete anims[i];
              } else {
                drawFilled(ctx, c, r, 1, hex, renderCss, p);
              }
            }
          }
        }
        if (err.i >= 0 && now < err.until) {
          var er = Math.floor(err.i / S.cols), ec = err.i % S.cols;
          if (er >= bounds.r0 && er <= bounds.r1 && ec >= bounds.c0 && ec <= bounds.c1 && S.cells[err.i].st === 2) {
            rr(ctx, ec + 0.02, er + 0.02, 0.96, 0.96, 0.38);
            ctx.lineWidth = 0.055; ctx.strokeStyle = 'rgba(239,83,114,0.85)'; ctx.stroke();
          }
        }
        drawSelectedOverlay(S, bounds, false, now);
        drawHintOverlay(S, bounds, false);
        drawCoach(now, S);
        drawFloaters(now, S);
      }
      ctx.restore();

      var vk = cam.scale.toFixed(3) + '|' + cam.tx.toFixed(1) + '|' + cam.ty.toFixed(1) + '|' + view.w + '|' + view.h + '|' + (S ? S.levelId : '');
      if (vk !== lastViewKey) {
        lastViewKey = vk;
        if (viewListener) { try { viewListener(getCamera()); } catch (e) {} }
      }

      var live = 0;
      for (var kk in anims) if (Object.prototype.hasOwnProperty.call(anims, kk)) live++;
      animCount = live;
      var ms = nowMs() - t0;
      stats.frames++;
      stats.drawMsTotal += ms;
      stats.lastDrawMs = ms;
      if (ms > stats.maxDrawMs) stats.maxDrawMs = ms;
      stats.lastCellsDrawn = cellsDrawn;
      stats.lastPendingDrawn = pendingDrawn;
      stats.lastMode = mode;
    }

    function hasActiveEffects() {
      return animCount > 0 || coach !== null || floaters.length > 0 || err.until > nowMs();
    }
    function schedule() {
      if (rafId != null) return;
      if (typeof requestAnimationFrame !== 'function') return;
      rafId = requestAnimationFrame(frame);
    }
    function frame(now) {
      rafId = null;
      if (!running) return;
      dirty = false;
      draw(now);
      if (dirty || hasActiveEffects()) schedule();
    }
    function requestRender() {
      dirty = true;
      if (running) schedule();
    }
    function start() { if (running) return; running = true; requestRender(); }
    function stop() {
      running = false;
      if (rafId != null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(rafId); rafId = null; }
    }

    return {
      resize: resize,
      fit: function () { fitView(); },
      getCamera: getCamera,
      setCamera: function (c) {
        if (!c) return;
        if (isFinite(c.scale)) cam.scale = c.scale;
        if (isFinite(c.tx)) cam.tx = c.tx;
        if (isFinite(c.ty)) cam.ty = c.ty;
        autoFit = false;
        clampCam();
        requestRender();
      },
      zoomAt: zoomAt,
      screenToCell: screenToCell,
      cellToScreen: cellToScreen,
      setLevel: function (S) {
        releaseCaches();
        if (!fitScale) { var rect = canvas.getBoundingClientRect(); view.w = Math.max(10, rect.width); view.h = Math.max(10, rect.height); view.dpr = Math.min(global.devicePixelRatio || 1, 2); canvas.width = Math.round(view.w * view.dpr); canvas.height = Math.round(view.h * view.dpr); }
        if (S) { var cols = S.cols, rows = S.rows; fitScale = Math.min(view.w / (cols + 0.5), view.h / (rows + 0.5)); maxScale = Math.min(44, Math.max(24, fitScale * 8)); }
        fitView();
        if (S) buildCaches(S);
        requestRender();
      },
      syncOverlay: function () { syncOverlay(getState()); requestRender(); },
      setSelectedColor: function (c) { selectedColor = c; requestRender(); },
      setFocusMode: function (v) { focusMode = !!v; requestRender(); },
      setPreviewColor: function (c) { previewColor = c || null; requestRender(); },
      setViewListener: function (fn) { viewListener = typeof fn === 'function' ? fn : null; lastViewKey = ''; requestRender(); },
      focusCell: function (i, minScale) {
        var S = getState();
        if (!S || i == null || i < 0 || i >= S.cells.length) return false;
        var cols = S.cols;
        var r = Math.floor(i / cols), c = i % cols;
        var ns = Math.max(cam.scale, minScale || 0);
        ns = clamp(ns, fitScale * 0.7, maxScale);
        cam.scale = ns;
        cam.tx = view.w / 2 - (c + 0.5) * ns;
        cam.ty = view.h / 2 - (r + 0.5) * ns;
        autoFit = false;
        clampCam();
        requestRender();
        return true;
      },
      setCodeHint: function (v) { codeHint = !!v; requestRender(); },
      setCoach: function (c) {
        coach = c ? { mode: c.mode, cells: c.cells, path: c.path, t0: nowMs() } : null;
        requestRender();
      },
      setHint: function (cells) {
        if (!cells || !cells.length) { hintSet = null; hintList = null; }
        else {
          hintSet = {}; hintList = [];
          for (var k = 0; k < cells.length; k++) { hintSet[cells[k]] = 1; hintList.push(cells[k]); }
        }
        requestRender();
      },
      playFill: function (indices, stagger, dur) {
        var S = getState();
        if (!S) return;
        if (!indices || !indices.length) return;
        if (indices.length > 120) {
          for (var b = 0; b < indices.length; b++) updateOverlayCell(S, indices[b]);
          requestRender();
          return;
        }
        var t0 = nowMs();
        for (var k = 0; k < indices.length; k++) {
          var i = indices[k];
          updateOverlayCell(S, i);
          anims[i] = { t0: t0, delay: k * (stagger || 0), dur: dur || 220 };
        }
        requestRender();
      },
      clearAnims: function () {
        anims = {}; animCount = 0; floaters = []; err.until = 0;
        requestRender();
      },
      errorFlash: function (i) { err.i = i; err.until = nowMs() + 340; requestRender(); },
      colorDone: function (color) { /* 高密度棋盘不逐格扫描高光；保持空操作避免全盘遍历 */ },
      floatText: function (i, text, color) {
        var S = getState();
        if (!S) return;
        var cc = cellCenter(i, S.cols);
        floaters.push({ x: cc.x, y: cc.y, text: text, color: color || '#E8862B', t0: nowMs(), dur: 950 });
        requestRender();
      },
      sparkleAt: function (i, n) { /* 高密度棋盘跳过全盘粒子 */ },
      start: start,
      stop: stop,
      requestRender: requestRender,
      drawNow: function () { draw(nowMs()); },
      getStats: function () {
        var S = getState();
        return {
          frames: stats.frames,
          avgDrawMs: stats.frames ? stats.drawMsTotal / stats.frames : 0,
          lastDrawMs: stats.lastDrawMs,
          maxDrawMs: stats.maxDrawMs,
          lastCellsDrawn: stats.lastCellsDrawn,
          lastPendingDrawn: stats.lastPendingDrawn,
          lastMode: stats.lastMode,
          cacheBuildMs: cacheBuildMs,
          cacheBuildCount: cacheBuildCount,
          cacheReleased: cacheReleased,
          cacheW: baseCache ? baseCache.width : 0,
          cacheH: baseCache ? baseCache.height : 0,
          cacheCell: cacheCell,
          cacheCss: cacheCss,
          dpr: view.dpr,
          viewW: view.w,
          viewH: view.h,
          scale: cam.scale,
          fitScale: fitScale,
          maxScale: maxScale,
          levelKey: S ? (S.levelId + '|' + S.cols + 'x' + S.rows) : '',
          pendingTotal: S && S.pendingList ? S.pendingList.length : 0,
          totalCells: S ? S.total : 0,
          anims: animCount
        };
      },
      resetStats: function () { stats = { frames: 0, drawMsTotal: 0, lastDrawMs: 0, maxDrawMs: 0, lastCellsDrawn: 0, lastPendingDrawn: 0, lastMode: 'idle' }; }
    };
  }

  global.PLRender = {
    create: create,
    drawFullPattern: drawFullPattern,
    getCandySprite: getCandySprite,
    materialParams: materialParams
  };
})(window);
