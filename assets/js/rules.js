/* 拼豆乐园 · 规则引擎（直接填充模式 · 高密度棋盘版）
   纯数据逻辑，不依赖渲染与帧率。
   状态：每个有效格 target[i]=颜色 key，cells[i].st：1 已填充 / 2 待填充；透明格 st=0。
   新开局：有效格（透明不计）预填 30%–40%，默认 35%；其余 60%–70% 由玩家完成。
   随机种子可复现；旧 initialEmptySpans 不再覆盖新开局比例。 */
(function (global) {
  'use strict';

  var D = global.PLData;
  var PREFILL_DEFAULT = 0.35;
  var PREFILL_MIN = 0.30;
  var PREFILL_MAX = 0.40;

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function clampIdx(i, n) { return i < 0 ? (n + i % n) % n : i % n; }
  function levelDims(level) {
    var rows = level.pattern || [];
    var H = rows.length;
    var W = rows.length ? rows[0].length : 0;
    if (level.cols && level.rows && level.cols === W && level.rows === H) return { cols: W, rows: H };
    return { cols: W, rows: H };
  }

  function levelCount(idx) { return D.LEVELS.length; }
  function getLevel(idx) { return D.LEVELS[clampIdx(idx, D.LEVELS.length)]; }

  function buildTarget(level) {
    var rows = level.pattern, H = rows.length, W = rows[0].length;
    var target = new Array(W * H);
    for (var r = 0; r < H; r++) {
      for (var c = 0; c < W; c++) {
        var ch = rows[r][c];
        target[r * W + c] = ch === '.' ? null : ch;
      }
    }
    return { target: target, cols: W, rows: H };
  }

  /* 关卡色序：按该颜色在图案中的总颗数从多到少排列 */
  function colorOrder(level) {
    var cnt = {}, seq = [];
    var rows = level.pattern;
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < rows[r].length; c++) {
        var ch = rows[r][c];
        if (ch === '.') continue;
        if (!cnt[ch]) { cnt[ch] = 0; seq.push(ch); }
        cnt[ch]++;
      }
    }
    seq.sort(function (a, b) { return cnt[b] - cnt[a]; });
    return seq;
  }

  /* 色号：按托盘顺序编号 01..N，用于色号提示（色弱友好 / 空槽与托盘对应） */
  function colorCodes(order) {
    var m = {};
    for (var i = 0; i < order.length; i++) {
      m[order[i]] = (i + 1 < 10 ? '0' : '') + (i + 1);
    }
    return m;
  }

  function colorTotals(level, target) {
    var totals = {};
    for (var i = 0; i < target.length; i++) {
      var k = target[i];
      if (k) totals[k] = (totals[k] || 0) + 1;
    }
    return totals;
  }

  /* 待填区：按颜色配额生长同色连通块，60%–70% 待填时仍保留大片可长按区域，
     且预填格散布保留构图；最后用同种子洗牌补齐，保证待填数量精确。 */
  function pickRandomEmpty(level, built, target, emptyN, seed) {
    var W = built.cols, H = built.rows;
    var total = 0;
    for (var t = 0; t < target.length; t++) if (target[t]) total++;
    emptyN = Math.max(0, Math.min(total, emptyN));
    var rnd = mulberry32((seed >>> 0) ^ 0x9E3779B9);
    var byColor = {}, totals = {};
    for (var i = 0; i < target.length; i++) {
      var ck = target[i];
      if (!ck) continue;
      if (!byColor[ck]) { byColor[ck] = []; totals[ck] = 0; }
      byColor[ck].push(i); totals[ck]++;
    }
    var keys = colorOrder(level);
    var quota = {}, assigned = 0;
    for (var ki = 0; ki < keys.length; ki++) {
      var kk = keys[ki];
      quota[kk] = Math.floor(emptyN * totals[kk] / total);
      assigned += quota[kk];
    }
    var ri = 0;
    while (assigned < emptyN && keys.length) { quota[keys[ri % keys.length]]++; assigned++; ri++; }

    var emptyMask = new Uint8Array(W * H);
    var pickedList = [];
    for (var qk = 0; qk < keys.length; qk++) {
      var key = keys[qk], need = quota[key];
      if (need <= 0) continue;
      var pool = byColor[key].slice();
      for (var pk = pool.length - 1; pk > 0; pk--) {
        var pj = Math.floor(rnd() * (pk + 1)), pt = pool[pk]; pool[pk] = pool[pj]; pool[pj] = pt;
      }
      var picked = 0, pi = 0;
      while (picked < need && pi < pool.length * 2) {
        var seedIdx = pool[pi % pool.length]; pi++;
        if (emptyMask[seedIdx]) continue;
        var frontier = [seedIdx];
        while (frontier.length && picked < need) {
          var pos = Math.floor(rnd() * frontier.length);
          var cur = frontier[pos];
          frontier[pos] = frontier[frontier.length - 1];
          frontier.pop();
          if (emptyMask[cur]) continue;
          emptyMask[cur] = 1; pickedList.push(cur); picked++;
          var cr = Math.floor(cur / W), cc = cur % W;
          if (cr > 0) { var u = cur - W; if (!emptyMask[u] && target[u] === key && rnd() < 0.78) frontier.push(u); }
          if (cr < H - 1) { var d = cur + W; if (!emptyMask[d] && target[d] === key && rnd() < 0.78) frontier.push(d); }
          if (cc > 0) { var l = cur - 1; if (!emptyMask[l] && target[l] === key && rnd() < 0.78) frontier.push(l); }
          if (cc < W - 1) { var rgt = cur + 1; if (!emptyMask[rgt] && target[rgt] === key && rnd() < 0.78) frontier.push(rgt); }
        }
      }
    }
    if (pickedList.length < emptyN) {
      var rest = [];
      for (var r = 0; r < target.length; r++) if (target[r] && !emptyMask[r]) rest.push(r);
      for (var s = rest.length - 1; s > 0; s--) {
        var j = Math.floor(rnd() * (s + 1)), tmp = rest[s]; rest[s] = rest[j]; rest[j] = tmp;
      }
      for (var x = 0; x < rest.length && pickedList.length < emptyN; x++) {
        emptyMask[rest[x]] = 1; pickedList.push(rest[x]);
      }
    }
    return pickedList;
  }

  function matrixHash(level) {
    if (level._plMatrixHash) return level._plMatrixHash;
    var h = 2166136261;
    var rows = level.pattern || [];
    for (var r = 0; r < rows.length; r++) {
      var line = rows[r];
      for (var c = 0; c < line.length; c++) {
        h ^= line.charCodeAt(c);
        h = Math.imul(h, 16777619);
      }
      h ^= 10; h = Math.imul(h, 16777619);
    }
    var pal = level.palette || {};
    Object.keys(pal).sort().forEach(function (k) {
      var chip = pal[k] || {};
      var text = k + '|' + String(chip.hex || '') + '|' + String(chip.name || '');
      for (var i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
    });
    var out = (h >>> 0).toString(16);
    level._plMatrixHash = out;
    return out;
  }

  function prefillRatioFor(level) {
    var ratio = Number(level && level.prefillRatio);
    if (ratio >= PREFILL_MIN && ratio <= PREFILL_MAX) return ratio;
    return PREFILL_DEFAULT;
  }

  function computeRemainingCounts(state) {
    var rem = {};
    for (var k = 0; k < state.order.length; k++) rem[state.order[k]] = 0;
    for (var p = 0; p < state.pendingList.length; p++) {
      var i = state.pendingList[p];
      if (state.cells[i].st === 2) {
        var key = state.target[i];
        rem[key] = (rem[key] || 0) + 1;
      }
    }
    state.remainingCounts = rem;
    return rem;
  }

  function stateFromArrays(level, idx, built, cells, pendingMask, pendingList, meta) {
    var total = 0, filled = 0;
    for (var i = 0; i < cells.length; i++) {
      if (built.target[i]) { total++; if (cells[i].st === 1) filled++; }
    }
    var order = colorOrder(level);
    var state = {
      v: 4, levelIndex: idx, levelId: level.id,
      cols: built.cols, rows: built.rows, target: built.target, cells: cells,
      palette: level.palette,
      pendingMask: pendingMask, pendingList: pendingList,
      order: order, codes: colorCodes(order),
      colorTotals: colorTotals(level, built.target),
      total: total, filled: filled,
      selected: null, steps: (meta && meta.steps) || 0, finished: false, startedAt: 0,
      seed: (meta && meta.seed) || 0,
      matrixHash: matrixHash(level),
      prefillRatio: (meta && meta.prefillRatio != null) ? meta.prefillRatio : null,
      prefilledTarget: (meta && meta.prefilledTarget != null) ? meta.prefilledTarget : null,
      pendingTarget: pendingList.length
    };
    computeRemainingCounts(state);
    if (meta && meta.selected && level.palette[meta.selected] && (state.remainingCounts[meta.selected] || 0) > 0) {
      state.selected = meta.selected;
    } else {
      for (var q = 0; q < order.length; q++) {
        if ((state.remainingCounts[order[q]] || 0) > 0) { state.selected = order[q]; break; }
      }
    }
    return state;
  }

  /* 生成新开局：有效格预填 30%–40%（默认 35%），透明格不计入分母。 */
  function create(levelIndex, seed) {
    var idx = clampIdx(levelIndex, D.LEVELS.length);
    var level = D.LEVELS[idx];
    var built = buildTarget(level);
    var target = built.target, W = built.cols, H = built.rows;
    var total = 0;
    for (var t = 0; t < target.length; t++) if (target[t]) total++;
    var ratio = prefillRatioFor(level);
    var prefilled = Math.round(total * ratio);
    if (total >= 10) {
      prefilled = Math.max(Math.ceil(total * PREFILL_MIN), Math.min(Math.floor(total * PREFILL_MAX), prefilled));
    } else if (total > 1) {
      prefilled = Math.max(1, Math.min(total - 1, prefilled));
    } else {
      prefilled = Math.max(0, total - 1);
    }
    var emptyN = Math.max(1, total - prefilled);
    if (total <= 1) emptyN = Math.max(0, total - prefilled);
    var actualSeed = (seed == null || !isFinite(seed)) ? (1000 + idx * 7919) : (Number(seed) >>> 0);
    var emptyArr = pickRandomEmpty(level, built, target, emptyN, actualSeed);
    var cells = new Array(W * H);
    var pendingMask = new Uint8Array(W * H);
    for (var i = 0; i < W * H; i++) {
      if (target[i]) cells[i] = { st: 1 };
      else cells[i] = { st: 0 };
    }
    for (var e = 0; e < emptyArr.length; e++) {
      var ei = emptyArr[e];
      if (!target[ei]) continue;
      cells[ei].st = 2;
      pendingMask[ei] = 1;
    }
    var pendingList = emptyArr.slice().sort(function (a, b) { return a - b; });
    var state = stateFromArrays(level, idx, built, cells, pendingMask, pendingList, {
      seed: actualSeed, prefillRatio: ratio, prefilledTarget: total - pendingList.length,
      steps: 0, selected: null
    });
    return state;
  }

  /* ---------------- 查询 ---------------- */
  function isSolved(state) { return state.filled >= state.total; }
  function progress(state) { return state.total ? state.filled / state.total : 0; }
  function remainingOf(state, color) {
    if (state.remainingCounts) return state.remainingCounts[color] || 0;
    var n = 0;
    for (var i = 0; i < state.cells.length; i++) {
      if (state.cells[i].st === 2 && state.target[i] === color) n++;
    }
    return n;
  }
  function remainingByColor(state) {
    if (!state.remainingCounts) computeRemainingCounts(state);
    var out = [];
    for (var k = 0; k < state.order.length; k++) {
      var key = state.order[k];
      out.push({ key: key, total: (state.colorTotals && state.colorTotals[key]) || 0, remaining: state.remainingCounts[key] || 0 });
    }
    return out;
  }
  function emptyCells(state, color) {
    var out = [];
    var list = state.pendingList || [];
    for (var p = 0; p < list.length; p++) {
      var i = list[p];
      if (state.cells[i].st === 2 && (color == null || state.target[i] === color)) out.push(i);
    }
    return out;
  }
  function allEmpty(state) { return emptyCells(state, null); }

  /* 同色区域快速填充：以起点为团块中心，四邻接扩散得到同目标色的所有待填充格
     （起点本身可能已被点填充，仍可作为区域锚点） */
  function connected(state, start, color) {
    if (!state.target[start] || state.target[start] !== color) return [];
    var cols = state.cols, rows = state.rows;
    var out = [], stack = [];
    var seen = new Uint8Array(state.cells.length);
    seen[start] = 1;
    var sr = Math.floor(start / cols), sc = start % cols;
    function pushIf(n) {
      if (seen[n]) return;
      if (state.target[n] === color && state.cells[n].st === 2) { seen[n] = 1; stack.push(n); }
    }
    if (sr > 0) pushIf(start - cols);
    if (sr < rows - 1) pushIf(start + cols);
    if (sc > 0) pushIf(start - 1);
    if (sc < cols - 1) pushIf(start + 1);
    while (stack.length) {
      var i = stack.pop();
      out.push(i);
      var r = Math.floor(i / cols), c = i % cols;
      if (r > 0) pushIf(i - cols);
      if (r < rows - 1) pushIf(i + cols);
      if (c > 0) pushIf(i - 1);
      if (c < cols - 1) pushIf(i + 1);
    }
    return out;
  }

  /* ---------------- 填充（合法性校验 + 状态更新） ---------------- */
  function canFill(state, i) {
    return !!(state.target[i] && state.cells[i].st === 2);
  }
  function fill(state, i, color) {
    if (state.finished) return false;
    if (!state.target[i] || state.cells[i].st !== 2) return false;
    if (color != null && state.target[i] !== color) return false;
    state.cells[i].st = 1;
    state.filled++;
    if (state.remainingCounts) {
      var key = state.target[i];
      state.remainingCounts[key] = Math.max(0, (state.remainingCounts[key] || 0) - 1);
    }
    return true;
  }
  /* 批量填充：indices 中符合选中颜色且待填充的格子 */
  function fillBatch(state, indices, color, opts) {
    var done = [];
    for (var k = 0; k < indices.length; k++) {
      var i = indices[k];
      if (fill(state, i, color)) done.push(i);
    }
    if (done.length && !(opts && opts.noStep)) state.steps++;
    return done;
  }

  /* ---------------- 快照 / 撤销 ---------------- */
  function snapshot(state) {
    var rem = {};
    if (state.remainingCounts) {
      for (var k in state.remainingCounts) if (Object.prototype.hasOwnProperty.call(state.remainingCounts, k)) rem[k] = state.remainingCounts[k];
    }
    return {
      st: state.cells.map(function (c) { return c.st; }),
      filled: state.filled,
      steps: state.steps,
      selected: state.selected,
      rem: rem
    };
  }
  function restore(state, snap) {
    for (var i = 0; i < state.cells.length; i++) state.cells[i].st = snap.st[i];
    state.filled = snap.filled;
    state.steps = snap.steps;
    if (snap.selected !== undefined) state.selected = snap.selected;
    if (snap.rem) {
      state.remainingCounts = {};
      for (var k in snap.rem) if (Object.prototype.hasOwnProperty.call(snap.rem, k)) state.remainingCounts[k] = snap.rem[k];
    } else {
      computeRemainingCounts(state);
    }
    state.finished = false;
  }

  /* ---------------- 校验 ---------------- */
  function validate(state) {
    var filled = 0;
    for (var i = 0; i < state.cells.length; i++) {
      var st = state.cells[i].st, t = state.target[i];
      if (!t) { if (st !== 0) return { ok: false, err: 'non-target-cell-not-empty @' + i }; }
      else {
        if (st !== 1 && st !== 2) return { ok: false, err: 'bad-state @' + i };
        if (state.pendingMask && !state.pendingMask[i] && st !== 1) return { ok: false, err: 'non-pending-empty @' + i };
        if (st === 1) filled++;
      }
    }
    if (filled !== state.filled) return { ok: false, err: 'filled-count-out-of-sync' };
    if (state.filled > state.total) return { ok: false, err: 'filled-exceeds-total' };
    return { ok: true };
  }

  /* ---------------- 存档 ---------------- */
  function bitsToHex(mask) {
    var len = mask.length;
    var bytes = Math.ceil(len / 8);
    var out = '';
    var hex = '0123456789abcdef';
    for (var b = 0; b < bytes; b++) {
      var val = 0;
      for (var bit = 0; bit < 8; bit++) {
        var idx = b * 8 + bit;
        if (idx < len && mask[idx]) val |= (1 << bit);
      }
      out += hex.charAt(val >> 4) + hex.charAt(val & 15);
    }
    return out;
  }
  function hexToBits(hex, len) {
    if (typeof hex !== 'string' || hex.length !== Math.ceil(len / 8) * 2) return null;
    var mask = new Uint8Array(len);
    for (var b = 0; b < hex.length / 2; b++) {
      var hi = parseInt(hex.charAt(b * 2), 16), lo = parseInt(hex.charAt(b * 2 + 1), 16);
      if (!isFinite(hi) || !isFinite(lo)) return null;
      var val = (hi << 4) | lo;
      for (var bit = 0; bit < 8; bit++) {
        var idx = b * 8 + bit;
        if (idx < len) mask[idx] = (val >> bit) & 1;
      }
    }
    return mask;
  }

  /* v3 兼容格式（完整 st 字符串；旧测试/旧接口继续可用） */
  function serialize(state) {
    return {
      v: 3,
      lvl: state.levelIndex,
      st: state.cells.map(function (c) { return String(c.st); }).join(''),
      filled: state.filled,
      steps: state.steps,
      sel: state.selected || ''
    };
  }

  /* v4 紧凑格式（位图掩码；144×144 约 10KB 十六进制文本，避免进度簿超过单 key 1MB） */
  function serializeCompact(state) {
    var len = state.cells.length;
    var filledMask = new Uint8Array(len);
    var pm = state.pendingMask || new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      if (pm[i] && state.cells[i].st === 1) filledMask[i] = 1;
    }
    return {
      v: 4,
      lvl: state.levelIndex,
      levelId: state.levelId,
      cols: state.cols,
      rows: state.rows,
      total: state.total,
      filled: state.filled,
      steps: state.steps,
      sel: state.selected || '',
      seed: state.seed || 0,
      matrixHash: state.matrixHash || '',
      prefill: state.prefillRatio,
      pm: bitsToHex(pm),
      fm: bitsToHex(filledMask)
    };
  }

  function deserialize(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.v === 3) {
      if (typeof obj.st !== 'string' || typeof obj.lvl !== 'number') return null;
      var idx3 = clampIdx(obj.lvl, D.LEVELS.length);
      var level3 = D.LEVELS[idx3];
      var built3 = buildTarget(level3);
      // 高分 108/144 矩阵禁止接受无 revision 身份的 v3 存档，避免同 id 同尺寸换图后误映射；旧 <=54 矩阵保留兼容。
      if (built3.cols > 54 || built3.rows > 54) return null;
      if (obj.st.length !== built3.cols * built3.rows) return null;
      var cells3 = new Array(built3.cols * built3.rows);
      var pm3 = new Uint8Array(built3.cols * built3.rows);
      var pending3 = [];
      for (var i3 = 0; i3 < obj.st.length; i3++) {
        var ch = obj.st.charAt(i3);
        if (ch !== '0' && ch !== '1' && ch !== '2') return null;
        var st3 = parseInt(ch, 10);
        if (!built3.target[i3] && st3 !== 0) return null;
        if (built3.target[i3] && st3 === 0) return null;
        cells3[i3] = { st: st3 };
        if (st3 === 2) { pm3[i3] = 1; pending3.push(i3); }
      }
      var state3 = stateFromArrays(level3, idx3, built3, cells3, pm3, pending3, {
        steps: obj.steps || 0, selected: obj.sel || '', seed: 0, prefillRatio: null, prefilledTarget: null
      });
      if (isSolved(state3)) return null;
      if (!state3.selected) {
        var rem3 = remainingByColor(state3);
        for (var q3 = 0; q3 < rem3.length; q3++) if (rem3[q3].remaining > 0) { state3.selected = rem3[q3].key; break; }
      }
      var v3 = validate(state3);
      return v3.ok ? state3 : null;
    }
    if (obj.v === 4) {
      if (typeof obj.lvl !== 'number') return null;
      var idx4 = clampIdx(obj.lvl, D.LEVELS.length);
      var level4 = D.LEVELS[idx4];
      if (obj.levelId && level4.id && obj.levelId !== level4.id) return null;
      if (typeof obj.matrixHash !== 'string' || !obj.matrixHash) return null;
      if (obj.matrixHash !== matrixHash(level4)) return null;
      var built4 = buildTarget(level4);
      if (obj.cols !== built4.cols || obj.rows !== built4.rows) return null;
      var len4 = built4.cols * built4.rows;
      var pm4 = hexToBits(obj.pm, len4);
      var fm4 = hexToBits(obj.fm, len4);
      if (!pm4 || !fm4) return null;
      var cells4 = new Array(len4);
      var pending4 = [];
      for (var i4 = 0; i4 < len4; i4++) {
        if (!built4.target[i4]) {
          if (pm4[i4]) return null;
          cells4[i4] = { st: 0 };
        } else if (pm4[i4]) {
          pending4.push(i4);
          cells4[i4] = { st: fm4[i4] ? 1 : 2 };
        } else {
          if (fm4[i4]) return null;
          cells4[i4] = { st: 1 };
        }
      }
      var state4 = stateFromArrays(level4, idx4, built4, cells4, pm4, pending4, {
        steps: obj.steps || 0, selected: obj.sel || '',
        seed: obj.seed || 0, prefillRatio: obj.prefill != null ? obj.prefill : null,
        prefilledTarget: null
      });
      if (isSolved(state4)) return null;
      if (!state4.selected) {
        var rem4 = remainingByColor(state4);
        for (var q4 = 0; q4 < rem4.length; q4++) if (rem4[q4].remaining > 0) { state4.selected = rem4[q4].key; break; }
      }
      var v4 = validate(state4);
      return v4.ok ? state4 : null;
    }
    return null;
  }

  global.PLRules = {
    create: create,
    getLevel: getLevel,
    levelCount: levelCount,
    buildTarget: buildTarget,
    colorOrder: colorOrder,
    colorCodes: colorCodes,
    prefillRatioFor: prefillRatioFor,
    matrixHash: matrixHash,
    isSolved: isSolved,
    progress: progress,
    remainingOf: remainingOf,
    remainingByColor: remainingByColor,
    emptyCells: emptyCells,
    allEmpty: allEmpty,
    connected: connected,
    canFill: canFill,
    fill: fill,
    fillBatch: fillBatch,
    snapshot: snapshot,
    restore: restore,
    validate: validate,
    serialize: serialize,
    serializeCompact: serializeCompact,
    deserialize: deserialize
  };
})(window);
