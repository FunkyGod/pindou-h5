/* 拼豆乐园 · 手势输入系统
   点击/拖动填充（paint）· 长按同色区域填充（long press）· 单指平移（pan）· 双指捏合（pinch）· 双击空白放大 · 滚轮缩放。
   待确认触屏笔画会缓存起点到当前位置的路径；确认后按 screenToCell 分格插值补齐经过格（含阈值前 1–2 格）。
   第二指加入时若已开始落豆，回调 onPaintCancel 恢复手势前快照，避免误落。 */
(function (global) {
  'use strict';
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function attach(canvas, renderer, opts) {
    opts = opts || {};
    var pointers = {}, mode = null;
    var PINCH_WINDOW = 80;
    var drag = null, paint = null, pinch = null;
    var lastTap = { t: 0, x: 0, y: 0 };
    var firstFired = false;

    function first() {
      if (firstFired) return;
      firstFired = true;
      if (opts.onFirstGesture) opts.onFirstGesture();
    }
    function activity() {
      if (opts.onActivity) opts.onActivity();
    }
    function local(e) {
      var r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
    function cellAt(p) { return renderer.screenToCell(p.x, p.y); }

    function clearPaintTimers(st) {
      if (!st) return;
      clearTimeout(st.longTimer);
      clearTimeout(st.pinchTimer);
      st.longTimer = null;
      st.pinchTimer = null;
    }
    function startPaint(stroke) {
      if (stroke.started) return;
      stroke.started = true;
      if (opts.onPaintDown && stroke.cell0) opts.onPaintDown(stroke.cell0);
      processPath(stroke);
    }
    function processPath(stroke) {
      if (!stroke.started) return;
      var path = stroke.path || [];
      var idx = stroke.processed || 0;
      if (!path.length) return;
      if (idx >= path.length - 1) return;
      var cam = renderer.getCamera();
      var step = Math.max(0.75, cam.scale * 0.35);
      for (var i = idx; i < path.length - 1; i++) {
        var a = path[i], b = path[i + 1];
        var dx = b.x - a.x, dy = b.y - a.y;
        var d = Math.hypot(dx, dy);
        var n = Math.max(1, Math.ceil(d / step));
        for (var k = 0; k <= n; k++) {
          var t = k / n;
          var cell = renderer.screenToCell(a.x + dx * t, a.y + dy * t);
          if (!cell) continue;
          if (stroke.visited[cell.i]) continue;
          stroke.visited[cell.i] = 1;
          if (opts.onPaintMove) opts.onPaintMove(cell);
        }
      }
      stroke.processed = path.length - 1;
    }
    function movePaintTo(stroke, p) {
      if (!stroke.started) return;
      stroke.path.push({ x: p.x, y: p.y });
      processPath(stroke);
    }
    function cancelPaint(st) {
      if (!st) return;
      clearPaintTimers(st);
      if (st.started && opts.onPaintCancel) opts.onPaintCancel();
      else if (st.started && opts.onPaintEnd) opts.onPaintEnd();
    }
    function finishPaint() {
      var stroke = paint;
      paint = null;
      mode = null;
      if (!stroke) return;
      clearPaintTimers(stroke);
      if (stroke.started && opts.onPaintEnd) opts.onPaintEnd();
    }
    function reset() {
      if (paint) clearPaintTimers(paint);
      pointers = {};
      drag = null;
      paint = null;
      pinch = null;
      mode = null;
      lastTap.t = 0;
    }

    function down(e) {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      if (global.PLAudio && global.PLAudio.unlock) global.PLAudio.unlock();
      activity();
      var p = local(e);
      pointers[e.pointerId] = p;
      try { canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); } catch (err) {}
      var ids = Object.keys(pointers);
      if (ids.length === 1) {
        var kind = opts.classify ? opts.classify(p.x, p.y) : 'pan';
        if (kind === 'paint') {
          mode = 'paint';
          var cell = cellAt(p);
          var pt = {
            id: e.pointerId, x0: p.x, y0: p.y,
            moved: false, longFired: false, cell0: cell, started: false,
            path: [{ x: p.x, y: p.y }], processed: 0,
            visited: {}, pinchTimer: null, longTimer: null
          };
          if (cell) pt.visited[cell.i] = 1;
          paint = pt;
          if (e.pointerType === 'touch') {
            // 80ms 内不落豆；确认单指后按缓存路径补填起点与中间经过格。
            pt.pinchTimer = setTimeout(function () {
              pt.pinchTimer = null;
              if (paint === pt && mode === 'paint') startPaint(pt);
            }, PINCH_WINDOW);
          } else {
            startPaint(pt);
          }
          pt.longTimer = setTimeout(function () {
            if (!paint || paint !== pt || pt.moved || pt.longFired) return;
            pt.longFired = true;
            startPaint(pt);
            if (opts.onLongPress && cell) opts.onLongPress(cell);
          }, 460);
        } else {
          mode = 'pan';
          drag = { id: e.pointerId, x0: p.x, y0: p.y, cam0: renderer.getCamera(), moved: false, t0: Date.now() };
        }
      } else if (ids.length === 2) {
        if (paint) { cancelPaint(paint); paint = null; }
        drag = null;
        var a = pointers[ids[0]], b = pointers[ids[1]];
        pinch = { d0: Math.max(1, dist(a, b)), mx0: (a.x + b.x) / 2, my0: (a.y + b.y) / 2, cam0: renderer.getCamera() };
        mode = 'pinch';
        first();
      }
    }

    function move(e) {
      if (!pointers[e.pointerId]) return;
      activity();
      var p = local(e);
      pointers[e.pointerId] = p;
      var ids = Object.keys(pointers);
      if (mode === 'pinch' && ids.length >= 2) {
        e.preventDefault();
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var d = Math.max(1, dist(a, b));
        var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        var ns = clamp(pinch.cam0.scale * (d / pinch.d0), 1, 1e6);
        var wx = (pinch.mx0 - pinch.cam0.tx) / pinch.cam0.scale;
        var wy = (pinch.my0 - pinch.cam0.ty) / pinch.cam0.scale;
        renderer.setCamera({ scale: ns, tx: mid.x - wx * ns, ty: mid.y - wy * ns });
        return;
      }
      if (mode === 'paint' && paint && e.pointerId === paint.id) {
        var pt = paint;
        pt.path.push({ x: p.x, y: p.y });
        if (!pt.moved && Math.hypot(p.x - pt.x0, p.y - pt.y0) > 7) {
          pt.moved = true;
          clearTimeout(pt.longTimer);
          pt.longTimer = null;
          first();
        }
        if (pt.started && !pt.longFired) processPath(pt);
        return;
      }
      if (mode === 'pan' && drag && e.pointerId === drag.id) {
        var dx = p.x - drag.x0, dy = p.y - drag.y0;
        if (!drag.moved && Math.hypot(dx, dy) > 7) { drag.moved = true; first(); }
        if (drag.moved) {
          renderer.setCamera({ scale: drag.cam0.scale, tx: drag.cam0.tx + dx, ty: drag.cam0.ty + dy });
        }
      }
    }

    function up(e) {
      var id = e.pointerId;
      if (!pointers[id]) return;
      activity();
      var p = pointers[id];
      delete pointers[id];
      var ids = Object.keys(pointers);
      if (mode === 'pinch') {
        if (ids.length < 2) { pinch = null; mode = null; }
        return;
      }
      if (mode === 'paint' && paint && paint.id === id) {
        if (e.type === 'pointerup' && !paint.started && !paint.longFired) {
          paint.path.push({ x: p.x, y: p.y });
          startPaint(paint);
        }
        if (e.type === 'pointercancel') cancelPaint(paint);
        else finishPaint();
        return;
      }
      if (mode === 'pan' && drag && drag.id === id) {
        var moved = drag.moved, t0 = drag.t0;
        drag = null; mode = null;
        if (!moved && Date.now() - t0 < 500 && e.type === 'pointerup') {
          var now = Date.now();
          var interactive = opts.isInteractive ? !!opts.isInteractive(p.x, p.y) : false;
          var isDouble = !interactive && (now - lastTap.t < 320) && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 28;
          if (isDouble) {
            lastTap.t = 0;
            renderer.zoomAt(p.x, p.y, 1.55);
            first();
          } else {
            lastTap = { t: now, x: p.x, y: p.y };
            if (opts.onTap) opts.onTap(p.x, p.y);
          }
        }
      }
    }

    function wheel(e) {
      e.preventDefault();
      activity();
      var r = canvas.getBoundingClientRect();
      renderer.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : 0.9);
      first();
    }

    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });

    function detach() {
      reset();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
    }
    return { reset: reset, detach: detach };
  }

  global.PLInput = { attach: attach };
})(window);
