/* 拼豆乐园 · UI 编排层（直接填充模式 · P0 打磨版）
   组合：规则引擎 PLRules、渲染引擎 PLRender、手势输入 PLInput、音效 PLAudio、存档 PLStorage。
   规则：选颜色 → 点按/滑动填充同色待填充槽位；长按同色区域整块填充；错色不填充、轻微反馈。
   无倒计时、无体力、无失败、无收集。
   P0 打磨：长按/滑动手势引导气泡、色号提示（空槽+托盘编号、色弱友好）、五声音阶音效与微动效。 */
(function () {
  'use strict';

  var D = window.PLData, R = window.PLRules, audio = window.PLAudio, store = window.PLStorage;
  var renderer = null;
  var input = null;
  var S = null;
  var prefs = { sound: true, codeHint: true, pureMode: false, coach: { swipe: false, longpress: false } };
  var undoStack = [];
  var undoMeta = [];
  var focusMode = false;
  var onlyLeft = false;
  var runAutoCount = 0;
  var lastActivityAt = 0;
  var palPreviewTimer = null, palPreviewKey = null, palSuppressClick = false;
  var targetBaseCanvas = null, targetBaseLevel = -1;
  var posterDataUrl = '';
  var progressBook = { v: 5, active: 1, levels: {}, cleared: {} };
  var legacyBook = { v: 1, entries: {}, notes: {} };
  var migrationNotice = '';
  var saveFailedNotified = false;
  var completionTimer = null;
  var autoCompleted = false;
  var paint = null;          // 当前填充手势 { snap, filled, errCell }
  var toastTimer = null;
  var hintTimer = null;
  var confirmedButton = null;
  var confirmationTimer = null;
  var tipHidden = false;
  var lastPct = -1;

  /* 托盘 DOM 复用状态（避免整块重建，便于数量跳动微动效） */
  var palBuiltFor = -1;
  var palPrev = {};
  var levelTotalCache = {};
  var pickerGroupKey = null;

  /* 手势教学引导 */
  var coach = null;          // {mode:'swipe'|'longpress', cells:[], path:[]}
  var coachTimer = null;
  var coachScheduleTimer = null;
  var tutorial = null;       // {active, step, startFilled, startScale}
  var TUT_STEPS = 6;

  function $(id) { return document.getElementById(id); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function escHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function levelTotal(lv) {
    if (levelTotalCache[lv.id] !== undefined) return levelTotalCache[lv.id];
    var n = 0;
    for (var r = 0; r < lv.pattern.length; r++) {
      for (var c = 0; c < lv.pattern[r].length; c++) if (lv.pattern[r].charAt(c) !== '.') n++;
    }
    levelTotalCache[lv.id] = n;
    return n;
  }
  function level() { return D.LEVELS[S.levelIndex]; }
  function hexOf(key) { var p = level().palette[key]; return p ? p.hex : '#ccc'; }
  function nameOf(key) { var p = level().palette[key]; return p ? p.name : key; }
  function codeOf(key) { return (S && S.codes && S.codes[key]) ? S.codes[key] : ''; }
  function colorLbl(key) {
    var c = codeOf(key);
    return '「' + nameOf(key) + '」' + (prefs.codeHint && c ? ' ' + c : '');
  }
  function colorLblFull(key) {
    var c = codeOf(key);
    return '「' + nameOf(key) + '」' + (c ? ' ' + c : '');
  }
  function pushUndo(snap) {
    undoStack.push(snap);
    undoMeta.push({ auto: runAutoCount });
    if (undoStack.length > 100) { undoStack.shift(); undoMeta.shift(); }
  }
  function popUndo() {
    var meta = undoMeta.pop();
    if (meta && typeof meta.auto === 'number') runAutoCount = meta.auto;
    return undoStack.pop();
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function hexRgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function lighten(h, f) { var c = hexRgb(h); return 'rgb(' + c.map(function (v) { return Math.round(v + (255 - v) * f); }).join(',') + ')'; }
  function darken(h, f) { var c = hexRgb(h); return 'rgb(' + c.map(function (v) { return Math.round(v * (1 - f)); }).join(',') + ')'; }
  function candyBg(hex) {
    return 'radial-gradient(circle at 34% 28%,' + lighten(hex, 0.46) + ' 0%,' + hex + ' 52%,' + darken(hex, 0.3) + ' 100%)';
  }
  function stepOf(key) { var i = S.order.indexOf(key); return i < 0 ? 0 : i; }

  /* ---------------- 平台版本 / getWindowInfo / 安全区 / 视口高度 ---------------- */
  var MIN_WINDOW_INFO = 9490;
  var MIN_CAPSULE = 9550;
  var windowInfoSeq = 0;

  function parseBuildVersion(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    var text = String(value);
    if (!/^[1-9]\d{6,}$/.test(text)) return null;
    var num = Number(text);
    if (!isFinite(num) || Math.floor(num) !== num || num <= 0) return null;
    return num;
  }
  function clientVersionOf(buildVersion) {
    return buildVersion ? Math.floor(buildVersion / 1000) : null;
  }
  function readLaunchOptionsSync() {
    var xhs = window.xhs;
    return xhs && xhs.launchOptions ? xhs.launchOptions : null;
  }
  function isVisibleRect(rect) {
    return !!(rect && typeof rect === 'object' && Number(rect.width) > 0 && Number(rect.height) > 0);
  }
  function applyWindowInfo(info) {
    if (!info || typeof info !== 'object') return false;
    var root = document.documentElement;
    var style = root.style;
    var sa = info.safeArea && typeof info.safeArea === 'object' ? info.safeArea : null;
    var ww = Number(info.windowWidth) || 0, wh = Number(info.windowHeight) || 0;
    var top = sa ? Number(sa.top) : NaN;
    if (!isFinite(top)) top = 0;
    var left = sa ? Number(sa.left) : 0;
    var bottom = 0, right = 0;
    if (sa) {
      if (isFinite(Number(sa.bottom))) bottom = Math.max(0, wh ? wh - Number(sa.bottom) : 0);
      else if (isFinite(Number(sa.height))) bottom = Math.max(0, wh - top - Number(sa.height));
      if (isFinite(Number(sa.right))) right = Math.max(0, ww ? ww - Number(sa.right) : 0);
      else if (isFinite(Number(sa.width))) right = Math.max(0, ww - (isFinite(Number(sa.left)) ? Number(sa.left) : 0) - Number(sa.width));
    }
    if (!isFinite(left) || left < 0) left = 0;
    if (!isFinite(bottom) || bottom < 0) bottom = 0;
    if (!isFinite(right) || right < 0) right = 0;
    style.setProperty('--safe-area-inset-top', top + 'px');
    style.setProperty('--safe-area-inset-bottom', bottom + 'px');
    style.setProperty('--safe-area-inset-left', left + 'px');
    style.setProperty('--safe-area-inset-right', right + 'px');
    var mb = info.menuButtons && typeof info.menuButtons === 'object' ? info.menuButtons : {};
    var rects = [];
    if (isVisibleRect(mb.capsule)) rects.push(mb.capsule);
    else {
      ['back', 'me', 'share'].forEach(function (k) { if (isVisibleRect(mb[k])) rects.push(mb[k]); });
    }
    var contentTop = top;
    var capsuleLeft = ww || 0;
    for (var i = 0; i < rects.length; i++) {
      var b = Number(rects[i].bottom);
      if (isFinite(b) && b > contentTop) contentTop = b;
      var l = Number(rects[i].left);
      if (isFinite(l) && l < capsuleLeft) capsuleLeft = l;
    }
    if (rects.length) {
      style.setProperty('--content-top', (contentTop + 8) + 'px');
      root.classList.add('has-content-top');
      if (ww && capsuleLeft < ww) style.setProperty('--capsule-reserve-right', Math.max(0, ww - capsuleLeft + 8) + 'px');
    }
    if (ww) style.setProperty('--window-width', ww + 'px');
    if (wh) style.setProperty('--window-height', wh + 'px');
    return true;
  }
  function applyLaunchWindowInfo() {
    var opts = readLaunchOptionsSync();
    var info = opts && opts.miniToolEnv && opts.miniToolEnv.windowInfo;
    if (info) applyWindowInfo(info);
  }
  function refreshWindowInfo() {
    var seq = ++windowInfoSeq;
    if (typeof store.getWindowInfo === 'function') {
      try {
        Promise.resolve(store.getWindowInfo()).then(function (info) {
          if (seq !== windowInfoSeq) return;
          if (info) applyWindowInfo(info);
        }, function () {});
      } catch (e) {}
    }
  }
  function syncViewportHeight() {
    var h = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
    if (window.visualViewport && window.visualViewport.height) h = window.visualViewport.height;
    if (h > 0) document.documentElement.style.setProperty('--app-height', Math.round(h) + 'px');
  }

  function toast(msg, ms) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 1700);
  }

  /* ---------------- 色号提示 ---------------- */
  function applyCodeHint() {
    renderer.setCodeHint(!!prefs.codeHint);
    var panel = document.querySelector('.palette-panel');
    if (panel) panel.classList.toggle('no-code', !prefs.codeHint);
  }

  /* ---------------- 颜色托盘（原位更新 + 微动效） ---------------- */
  function buildPalette() {
    var row = $('paletteRow'), html = '';
    for (var i = 0; i < S.order.length; i++) {
      var key = S.order[i], p = level().palette[key];
      html += '<button class="swatch" type="button" data-color="' + key + '" role="option" aria-selected="false">' +
        '<span class="sw-wrap"><span class="sw-bead" style="background:' + candyBg(p.hex) + '"></span>' +
        '<span class="sw-code">' + codeOf(key) + '</span></span>' +
        '<b class="sw-count">×0</b>' +
        '<span class="sw-name">' + p.name + '</span>' +
        '</button>';
    }
    row.innerHTML = html;
    palBuiltFor = S.levelIndex;
    palPrev = {};
  }

  function updatePalette(animate) {
    var row = $('paletteRow');
    if (palBuiltFor !== S.levelIndex || row.children.length !== S.order.length) buildPalette();
    var rem = R.remainingByColor(S);
    for (var i = 0; i < rem.length; i++) {
      var it = rem[i], btn = row.children[i];
      if (!btn) continue;
      var countEl = btn.querySelector('.sw-count');
      var isSel = S.selected === it.key;
      countEl.textContent = '×' + it.remaining;
      btn.classList.toggle('selected', isSel);
      btn.classList.toggle('done', it.remaining === 0);
      btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
      if (animate && palPrev[it.key] !== undefined && it.remaining < palPrev[it.key]) {
        btn.classList.remove('bump');
        void btn.offsetWidth;
        btn.classList.add('bump');
        (function (b) { setTimeout(function () { b.classList.remove('bump'); }, 340); })(btn);
      }
      palPrev[it.key] = it.remaining;
    }
    var panel = document.querySelector('.palette-panel');
    if (panel) panel.classList.toggle('only-left', !!onlyLeft);
    var filterBtn = $('palFilter');
    if (filterBtn) {
      filterBtn.setAttribute('aria-pressed', onlyLeft ? 'true' : 'false');
      filterBtn.textContent = onlyLeft ? '显示全部' : '只看未完成';
    }
  }
  function scrollSelectedIntoView() {
    if (!S) return;
    var row = $('paletteRow');
    var btn = row ? row.querySelector('.swatch[data-color="' + S.selected + '"]') : null;
    if (!row || !btn) return;
    var left = btn.offsetLeft - (row.clientWidth - btn.offsetWidth) / 2;
    row.scrollLeft = Math.max(0, left);
  }

  /* ---------------- UI 更新 ---------------- */
  function updateUI(animate) {
    if (!S) return;
    var pct = Math.round(R.progress(S) * 100);
    var pctEl = $('pctNum');
    if (pctEl.textContent !== String(pct)) {
      pctEl.textContent = pct;
      if (animate) {
        pctEl.classList.remove('bump');
        void pctEl.offsetWidth;
        pctEl.classList.add('bump');
      }
    }
    var rem = R.remainingByColor(S), totalRem = 0;
    for (var k = 0; k < rem.length; k++) totalRem += rem[k].remaining;
    $('remainNum').textContent = totalRem;
    var cur = S.selected ? (nameOf(S.selected) + (prefs.codeHint ? ' · ' + codeOf(S.selected) : '')) : '—';
    $('palCur').textContent = '当前：' + cur;
    updatePalette(!!animate);
  }

  function updateLevelUI() {
    var lv = level();
    $('levelNum').textContent = lv.num;
    $('levelName').textContent = lv.name;
    $('levelPill').setAttribute('aria-label', '选择关卡，当前第 ' + lv.num + ' 关 ' + lv.name);
    $('levelNC').hidden = lv.commercial !== false;
    PLRender.drawFullPattern($('targetThumb'), 12, lv);
    cacheTargetBase();
    $('targetTitle').textContent = '目标图 · ' + lv.name;
    PLRender.drawFullPattern($('targetBig'), 22, lv);
    var cols = lv.cols || lv.pattern[0].length, rows = lv.rows || lv.pattern.length;
    var meta = cols + ' × ' + rows + ' 格 · ' + R.colorOrder(lv).length + ' 色 · 共 ' + S.total + ' 颗豆 · 预填 ' + Math.round((lv.prefillRatio != null ? lv.prefillRatio : R.prefillRatioFor(lv)) * 100) + '%';
    if (lv.sourceId != null) meta += ' · IP50 #' + pad2(lv.sourceId);
    if (lv.sourceType === 'legacy_matrix_reconstruction') meta += ' · 旧矩阵重构（未新增原画细节）';
    if (lv.credit && lv.credit.license && /BY-SA/i.test(lv.credit.license)) {
      meta += ' · 改编矩阵按 ' + lv.credit.license + ' 同许可';
    }
    if (lv.commercial === false) meta += ' · 非商业同人方案（仅本地体验）';
    $('targetMeta').textContent = meta;
    syncSettingsUI();
  }

  /* ---------------- 存档（v5 进度簿 + 紧凑位图条目；旧档备份到独立 key） ---------------- */
  function loadLegacyBook() {
    var raw = null;
    if (typeof store.loadLegacy === 'function') raw = store.loadLegacy();
    if (raw && raw.v === 1 && raw.entries && typeof raw.entries === 'object') {
      return { v: 1, entries: raw.entries, notes: raw.notes && typeof raw.notes === 'object' ? raw.notes : {} };
    }
    return { v: 1, entries: {}, notes: {} };
  }
  function saveLegacyBook() {
    if (typeof store.saveLegacy === 'function') store.saveLegacy(legacyBook);
  }
  function archiveLegacy(id, entry, note) {
    if (!entry) return;
    if (!legacyBook.entries[id]) legacyBook.entries[id] = entry;
    legacyBook.notes[id] = note || '旧进度备份（与当前矩阵尺寸/版本不一致）';
  }
  function looksLikeSaveEntry(entry) {
    return !!(entry && typeof entry === 'object' && (entry.v === 3 || entry.v === 4) && (typeof entry.st === 'string' || typeof entry.pm === 'string'));
  }
  function loadProgress() {
    var saved = store.loadSave();
    progressBook = { v: 5, active: 1, levels: {}, cleared: {} };
    legacyBook = loadLegacyBook();
    var archived = false;
    var notices = [];
    if (saved && (saved.v === 5 || saved.v === 4) && saved.levels && typeof saved.levels === 'object') {
      if (Number.isInteger(saved.active) && D.LEVELS[saved.active]) progressBook.active = saved.active;
      if (saved.cleared && typeof saved.cleared === 'object') {
        Object.keys(saved.cleared).forEach(function (id) { if (saved.cleared[id]) progressBook.cleared[id] = true; });
      }
      D.LEVELS.forEach(function (lv, idx) {
        var entry = saved.levels[lv.id];
        if (!entry) return;
        if (entry.lvl !== idx) {
          archiveLegacy(lv.id, entry, '关卡索引变化，旧进度已备份');
          archived = true; notices.push(lv.name);
          return;
        }
        var restored = R.deserialize(entry);
        if (restored && restored.levelId === lv.id && restored.cols === lv.cols && restored.rows === lv.rows) {
          progressBook.levels[lv.id] = entry;
        } else if (looksLikeSaveEntry(entry)) {
          archiveLegacy(lv.id, entry, '尺寸或矩阵版本与新版不一致，旧进度已备份');
          archived = true; notices.push(lv.name);
        }
      });
      if (archived) saveLegacyBook();
      if (notices.length) migrationNotice = '检测到旧进度与新版棋盘尺寸不一致，已备份旧档；' + notices.slice(0, 2).join('、') + (notices.length > 2 ? ' 等' : '') + ' 将从新开局开始';
      return;
    }
    if (saved && typeof saved === 'object') {
      var previous = R.deserialize(saved);
      if (previous && D.LEVELS[previous.levelIndex]) {
        var plv = D.LEVELS[previous.levelIndex];
        if (previous.levelId === plv.id) {
          progressBook.active = previous.levelIndex;
          progressBook.levels[previous.levelId] = R.serializeCompact(previous);
          return;
        }
      }
      if (looksLikeSaveEntry(saved)) {
        archiveLegacy('_single', saved, '旧单关存档尺寸/版本不一致，已备份');
        saveLegacyBook();
        migrationNotice = '检测到旧单关进度与新版棋盘尺寸不一致，已备份旧档；本关将从新开局开始';
      }
    }
  }

  function saveProgress() {
    if (!S || (S.finished && autoCompleted)) return;
    if (!progressBook.cleared) progressBook.cleared = {};
    progressBook.v = 5;
    progressBook.active = S.levelIndex;
    if (S.finished) {
      delete progressBook.levels[S.levelId];
      progressBook.cleared[S.levelId] = true;
    } else {
      progressBook.levels[S.levelId] = R.serializeCompact(S);
    }
    var ok = store.save(progressBook);
    if (ok === false && !saveFailedNotified) {
      saveFailedNotified = true;
      toast('本局进度暂无法保存', 2600);
    }
  }

  /* ---------------- 颜色选择 ---------------- */
  function selectColor(key, silent) {
    if (!S || S.finished) return;
    if (!level().palette[key]) return;
    var remain = R.remainingOf(S, key);
    if (remain === 0) {
      if (!silent) toast('「' + nameOf(key) + '」' + (prefs.codeHint ? ' ' + codeOf(key) : '') + ' 已经填满啦，换一个颜色吧', 1500);
      return;
    }
    if (S.selected === key) return;
    S.selected = key;
    renderer.setSelectedColor(key);
    clearHint();
    audio.play('switch', { step: stepOf(key) });
    var btn = document.querySelector('#paletteRow .swatch[data-color="' + key + '"]');
    if (btn) {
      btn.classList.remove('pop');
      void btn.offsetWidth;
      btn.classList.add('pop');
      setTimeout(function () { btn.classList.remove('pop'); }, 380);
    }
    if (!silent) toast('已选 ' + colorLbl(key) + ' · 剩余 ' + remain + ' 颗', 1100);
    updateUI(false);
    if (focusMode) refreshFocusHint();
    scrollSelectedIntoView();
    saveProgress();
  }
  function autoPickNextColor() {
    var rem = R.remainingByColor(S);
    for (var k = 0; k < rem.length; k++) {
      if (rem[k].remaining > 0) {
        var old = S.selected, oldName = nameOf(old);
        var nextKey = rem[k].key;
        S.selected = nextKey;
        renderer.setSelectedColor(nextKey);
        clearHint();
        var btn = document.querySelector('#paletteRow .swatch[data-color="' + nextKey + '"]');
        if (btn) {
          btn.classList.remove('pop');
          void btn.offsetWidth;
          btn.classList.add('pop');
          setTimeout(function () { btn.classList.remove('pop'); }, 380);
        }
        audio.play('switch', { step: stepOf(nextKey) });
        toast('「' + oldName + '」填满啦 · 已自动切换到' + colorLbl(nextKey), 1600);
        if (focusMode) refreshFocusHint();
        scrollSelectedIntoView();
        return;
      }
    }
  }

  /* ---------------- 填充操作 ---------------- */
  function flashMismatch(i, colorKey) {
    if (paint && paint.errCell === i) return;
    if (paint) paint.errCell = i;
    renderer.errorFlash(i);
    audio.play('err');
    audio.vibrate(18);
    toast('颜色不匹配：这个空位需要' + colorLblFull(colorKey), 1400);
  }

  function paintCell(c) {
    if (!S || S.finished || !c) return;
    var i = c.i;
    if (!S.target[i]) return;
    if (S.cells[i].st !== 2) return;
    if (S.target[i] !== S.selected) { flashMismatch(i, S.target[i]); return; }
    if (R.fill(S, i, S.selected)) {
      var first = !paint || paint.filled === 0;
      if (paint) { paint.filled++; paint.direct = (paint.direct || 0) + 1; }
      renderer.playFill([i], 0, 220);
      var nowSound = Date.now();
      if (first || !paint || !paint.lastSoundAt || nowSound - paint.lastSoundAt >= 36) {
        audio.play('place', { step: stepOf(S.selected) });
        if (paint) paint.lastSoundAt = nowSound;
      }
      if (first) audio.vibrate(6); // 仅在每次手势的第一颗轻微触觉，避免连续震动
      if (tutorialActive() && tutorial.step === 1) tutorialNotify('fill');
      updateUI(true);
      if (R.remainingOf(S, S.selected) === 0) {
        renderer.colorDone(S.selected);
      }
      checkComplete();
    }
  }

  function fillRegion(c) {
    if (!S || S.finished || !c || !paint) return;
    var i = c.i;
    if (!S.target[i]) return;
    if (S.target[i] !== S.selected) { flashMismatch(i, S.target[i]); return; }
    var list = R.connected(S, i, S.selected);
    if (!list.length) return;
    list.sort(function (a, b) { return a - b; });
    var done = R.fillBatch(S, list, S.selected, { noStep: true });
    if (done.length) {
      paint.filled += done.length;
      renderer.playFill(done, 22, 230);
      audio.play('region', { step: stepOf(S.selected) });
      audio.vibrate(14);
      renderer.floatText(done[Math.floor(done.length / 2)], '+' + done.length, '#E8862B');
      updateUI(true);
      if (R.remainingOf(S, S.selected) === 0) renderer.colorDone(S.selected);
      toast('长按区域 · 一次填入 ' + done.length + ' 颗', 1300);
      if (tutorialActive() && tutorial.step === 3) tutorialNotify('region');
      // 记下长按手势已学会
      if (coach && coach.mode === 'longpress') dismissCoach(true);
      else markCoachSeen('longpress');
      checkComplete();
    }
  }

  function beginPaint() {
    paint = { snap: R.snapshot(S), filled: 0, direct: 0, errCell: -1, lastSoundAt: 0 };
  }
  function cancelPaint() {
    if (!paint || !S) return;
    var p = paint;
    paint = null;
    R.restore(S, p.snap);
    renderer.clearAnims();
    renderer.syncOverlay();
    renderer.setSelectedColor(S.selected);
    updateUI(false);
    refreshFocusHint();
    saveProgress();
  }
  function endPaint() {
    if (!paint) return;
    var p = paint;
    paint = null;
    if (p.filled > 0) {
      pushUndo(p.snap);
      saveProgress();
      if (p.filled >= 2) {
        // 滑动连填学会
        if (coach && coach.mode === 'swipe') dismissCoach(true);
        else markCoachSeen('swipe');
      }
      if (S.selected && R.remainingOf(S, S.selected) === 0) autoPickNextColor();
      if (tutorialActive() && tutorial.step === 2 && (p.direct || 0) >= 2) tutorialNotify('stroke', { direct: p.direct || 0 });
      updateUI(false);
      refreshFocusHint();
      // 如果引导高亮的格子已经填完，收起引导
      if (coach) {
        var allDone = true;
        for (var k = 0; k < coach.cells.length; k++) if (S.cells[coach.cells[k]].st === 2) { allDone = false; break; }
        if (allDone) dismissCoach(true);
      }
    }
  }

  /* ---------------- 手势教学引导（滑动连填 / 长按区域） ---------------- */
  function buildPath(cells, cols) {
    var rest = cells.slice(), path = [];
    rest.sort(function (a, b) {
      return (Math.floor(a / cols) * cols + a % cols) - (Math.floor(b / cols) * cols + b % cols);
    });
    var cur = rest.shift();
    path.push(cur);
    while (rest.length) {
      var cr = Math.floor(cur / cols), cc = cur % cols, best = 0, bd = 1e9;
      for (var k = 0; k < rest.length; k++) {
        var r = Math.floor(rest[k] / cols), c = rest[k] % cols;
        var d = Math.abs(r - cr) + Math.abs(c - cc);
        if (d < bd) { bd = d; best = k; }
      }
      cur = rest.splice(best, 1)[0];
      path.push(cur);
    }
    return path;
  }

  function findCoachRegion(kind) {
    if (!S.selected) return null;
    var pending = S.pendingList || R.allEmpty(S);
    if (!pending.length) return null;
    var tried = new Uint8Array(S.cells.length);
    var regions = [];
    var attempts = 0;
    for (var q = 0; q < pending.length && attempts < 120; q++) {
      var i = pending[q];
      if (tried[i] || S.cells[i].st !== 2 || S.target[i] !== S.selected) continue;
      var key = S.target[i];
      var reg = R.connected(S, i, key);
      var cells = [i].concat(reg);
      tried[i] = 1;
      for (var r = 0; r < reg.length; r++) tried[reg[r]] = 1;
      attempts++;
      if (cells.length >= 2 && cells.length <= 40) regions.push({ key: key, cells: cells });
      if (cells.length >= 4 && cells.length <= 10) break;
    }
    if (!regions.length) return null;
    function score(rg) {
      var n = rg.cells.length;
      if (kind === 'swipe') return (n >= 3 && n <= 7) ? 400 : ((n >= 8 && n <= 11) ? 240 : 80);
      return (n >= 4 && n <= 14) ? 300 - Math.abs(n - 9) * 6 : 100;
    }
    regions.sort(function (a, b) { return score(b) - score(a); });
    var pick = regions[0];
    return { key: pick.key, cells: pick.cells, path: buildPath(pick.cells, S.cols) };
  }

  function markCoachSeen(modeFlag) {
    if (!prefs.coach[modeFlag]) {
      prefs.coach[modeFlag] = true;
      store.savePrefs(prefs);
    }
  }
  function showCoach(mode) {
    if (!S || S.finished || coach) return;
    if (document.querySelector('.modal:not([hidden])')) { scheduleCoach(1600); return; }
    var c = findCoachRegion(mode);
    if (!c) { scheduleCoach(4200); return; }
    coach = { mode: mode, cells: c.cells, path: c.path, color: c.key };
    renderer.setCoach({ mode: mode, cells: c.cells, path: c.path });
    $('coachIc').textContent = mode === 'swipe' ? '☝' : '✊';
    $('coachText').textContent = mode === 'swipe'
      ? '按住同色空槽滑过去 · 连填多颗'
      : '长按同色空槽 · 填满整块同色区域';
    $('coach').hidden = false;
    hideGestureTip();
    audio.play('soft');
    if (coachTimer) clearTimeout(coachTimer);
    coachTimer = setTimeout(function () { dismissCoach(false); }, 12000);
  }
  function dismissCoach(seen) {
    if (!coach) return;
    if (coachTimer) { clearTimeout(coachTimer); coachTimer = null; }
    var mode = coach.mode;
    if (seen) markCoachSeen(mode);
    coach = null;
    renderer.setCoach(null);
    $('coach').hidden = true;
    scheduleCoach(seen ? 900 : 4200);
  }
  function clearCoachUI() {
    if (coachTimer) { clearTimeout(coachTimer); coachTimer = null; }
    if (coachScheduleTimer) { clearTimeout(coachScheduleTimer); coachScheduleTimer = null; }
    coach = null;
    renderer.setCoach(null);
    $('coach').hidden = true;
  }
  function scheduleCoach(delay) {
    if (coachScheduleTimer) { clearTimeout(coachScheduleTimer); coachScheduleTimer = null; }
    if (!S || S.finished) return;
    var next = !prefs.coach.swipe ? 'swipe' : (!prefs.coach.longpress ? 'longpress' : null);
    if (!next) return;
    coachScheduleTimer = setTimeout(function () {
      coachScheduleTimer = null;
      if (!S || S.finished || coach) return;
      if (next === 'swipe' && prefs.coach.swipe) { scheduleCoach(500); return; }
      if (next === 'longpress' && prefs.coach.longpress) { scheduleCoach(500); return; }
      if (Date.now() - lastActivityAt < 1500) { scheduleCoach(1200); return; }
      if (document.querySelector('.modal:not([hidden])')) { scheduleCoach(1600); return; }
      showCoach(next);
    }, delay);
  }

  /* ---------------- 新手教学（分步实操） ---------------- */
  function tutorialActive() { return !!(tutorial && tutorial.active); }
  function clearTutorialFocus() {
    var els = document.querySelectorAll('.tut-focus');
    for (var k = 0; k < els.length; k++) els[k].classList.remove('tut-focus');
  }
  function tutorialSafeCell(i) {
    if (!renderer) return false;
    var cam = renderer.getCamera();
    var p = renderer.cellToScreen(i);
    if (!p) return false;
    return p.x >= cam.viewW * 0.12 && p.x <= cam.viewW * 0.88 && p.y >= cam.viewH * 0.30 && p.y <= cam.viewH * 0.86;
  }
  function tutorialTapCell(color) {
    var list = R.emptyCells(S, color);
    if (!list.length) return -1;
    for (var k = 0; k < list.length && k < 500; k++) if (tutorialSafeCell(list[k])) return list[k];
    return list[0];
  }
  function tutorialRun(color) {
    var W = S.cols, H = S.rows, best = null;
    function consider(arr) {
      if (arr.length < 3) return;
      var cand = arr.slice(0, 4);
      var safe = tutorialSafeCell(cand[0]) && tutorialSafeCell(cand[cand.length - 1]);
      if (!best || (safe && !best.safe) || (safe === best.safe && cand.length > best.cells.length)) best = { cells: cand, safe: safe };
    }
    for (var r = 0; r < H; r++) {
      var run = [];
      for (var c = 0; c <= W; c++) {
        var i = r * W + c;
        var ok = c < W && S.cells[i].st === 2 && S.target[i] === color;
        if (ok) run.push(i);
        else { if (run.length >= 3) { consider(run); if (best && best.safe && best.cells.length >= 4) return best.cells; } run = []; }
      }
    }
    for (var c2 = 0; c2 < W; c2++) {
      var run2 = [];
      for (var r2 = 0; r2 <= H; r2++) {
        var i2 = r2 * W + c2;
        var ok2 = r2 < H && S.cells[i2].st === 2 && S.target[i2] === color;
        if (ok2) run2.push(i2);
        else { if (run2.length >= 3) { consider(run2); if (best && best.safe && best.cells.length >= 4) return best.cells; } run2 = []; }
      }
    }
    return best ? best.cells : null;
  }
  function tutorialRegion(excludeColor) {
    var rem = R.remainingByColor(S).filter(function (x) { return x.remaining > 0 && x.key !== excludeColor; });
    if (!rem.length) rem = R.remainingByColor(S).filter(function (x) { return x.remaining > 0; });
    rem.sort(function (a, b) { return b.remaining - a.remaining; });
    var fallback = null;
    for (var ri = 0; ri < rem.length; ri++) {
      var key = rem[ri].key;
      var list = R.emptyCells(S, key);
      var tried = {};
      var attempts = 0;
      for (var k = 0; k < list.length && attempts < 36; k++) {
        var i = list[k];
        if (tried[i]) continue;
        attempts++;
        var reg = R.connected(S, i, key);
        var cells = [i].concat(reg);
        for (var m = 0; m < reg.length; m++) tried[reg[m]] = 1;
        if (cells.length >= 4 && cells.length <= 18 && tutorialSafeCell(i)) return { color: key, cells: cells };
        if (!fallback && cells.length >= 3) fallback = { color: key, cells: cells.slice(0, 12) };
      }
    }
    return fallback;
  }
  function updateTutorialStep() {
    if (!tutorialActive()) return;
    clearTutorialFocus();
    renderer.setCoach(null);
    var step = tutorial.step;
    $('tutStep').textContent = (step + 1) + '/' + TUT_STEPS;
    $('tutNext').hidden = step !== 5;
    $('tutText').textContent = '';
    tutorial.cells = null;
    tutorial.path = null;
    if (step === 0) {
      $('tutTitle').textContent = '选颜色';
      $('tutText').textContent = '点一下底部托盘里的任意颜色，选好当前要拼的颜色。颜色旁的 × 数字表示还剩多少颗。';
      var panel = document.querySelector('.palette-panel');
      if (panel) panel.classList.add('tut-focus');
    } else if (step === 1) {
      var key = S.selected && R.remainingOf(S, S.selected) > 0 ? S.selected : null;
      if (!key) {
        var rems = R.remainingByColor(S).filter(function (x) { return x.remaining > 0; });
        if (!rems.length) { endTutorial(true); return; }
        key = rems[0].key;
        selectColor(key, true);
      }
      var cell = tutorialTapCell(key);
      if (cell < 0) { tutorial.step++; return updateTutorialStep(); }
      tutorial.startFilled = S.filled;
      $('tutTitle').textContent = '点按填一颗';
      $('tutText').textContent = '已为你选中' + colorLblFull(key) + '；点一下棋盘上高亮的空槽，填入 1 颗同色拼豆。';
      tutorial.cells = [cell];
      renderer.setCoach({ mode: 'tap', cells: [cell], path: [] });
    } else if (step === 2) {
      var runColor = S.selected && R.remainingOf(S, S.selected) > 0 ? S.selected : null;
      var run = runColor ? tutorialRun(runColor) : null;
      if (!run) {
        var colors = R.remainingByColor(S).filter(function (x) { return x.remaining > 0; });
        for (var ci = 0; ci < colors.length && !run; ci++) {
          run = tutorialRun(colors[ci].key);
          if (run) { runColor = colors[ci].key; break; }
        }
      }
      if (!run || !runColor) { tutorial.step++; return updateTutorialStep(); }
      if (S.selected !== runColor) selectColor(runColor, true);
      $('tutTitle').textContent = '滑动连填';
      $('tutText').textContent = '按住高亮的' + colorLblFull(runColor) + ' 第一颗，沿着高亮路径滑过去，一次连填多颗。';
      tutorial.cells = run;
      tutorial.path = run;
      renderer.setCoach({ mode: 'swipe', cells: run, path: run });
    } else if (step === 3) {
      var reg = tutorialRegion(S.selected);
      if (!reg) { tutorial.step++; return updateTutorialStep(); }
      if (S.selected !== reg.color) selectColor(reg.color, true);
      $('tutTitle').textContent = '长按区域';
      $('tutText').textContent = '长按高亮的' + colorLblFull(reg.color) + ' 区域约半秒，整块同色空槽会一起填满。';
      tutorial.cells = reg.cells;
      renderer.setCoach({ mode: 'longpress', cells: reg.cells, path: [] });
    } else if (step === 4) {
      tutorial.startScale = renderer.getCamera().scale;
      $('tutTitle').textContent = '缩放与定位';
      $('tutText').textContent = '双指捏合可以放大图案；也可以点底部高亮的「定位」，直接跳到当前颜色最近的待填位置。';
      var loc = $('btnLocateColor');
      if (loc) loc.classList.add('tut-focus');
    } else {
      $('tutTitle').textContent = '更多小工具';
      $('tutText').textContent = '颜色提示=按色聚焦；撤销可整笔回退；自动填充会二次确认，可在设置开启亲手模式；右上角目标图可对照并点选定位。';
      var aux = document.querySelector('.aux');
      if (aux) aux.classList.add('tut-focus');
    }
  }
  function advanceTutorial() {
    if (!tutorialActive()) return;
    audio.play('soft');
    tutorial.step++;
    if (tutorial.step >= TUT_STEPS) { endTutorial(true); return; }
    updateTutorialStep();
  }
  function tutorialNotify(kind, data) {
    if (!tutorialActive()) return;
    var step = tutorial.step;
    if (step === 0 && kind === 'palette') advanceTutorial();
    else if (step === 1 && kind === 'fill') advanceTutorial();
    else if (step === 2 && kind === 'stroke' && data && data.direct >= 2) advanceTutorial();
    else if (step === 3 && kind === 'region') advanceTutorial();
    else if (step === 4 && (kind === 'locate' || kind === 'zoom')) advanceTutorial();
  }
  function startTutorial(replay) {
    if (!S || S.finished) {
      if (replay) toast('当前关卡已完成，请先进入未完成关卡再播放教学', 1800);
      return;
    }
    clearCoachUI();
    hideGestureTip();
    clearHint();
    tutorial = { active: true, step: 0, startFilled: S.filled, startScale: renderer.getCamera().scale };
    $('tutorialBox').hidden = false;
    $('tutNext').hidden = true;
    updateTutorialStep();
    toast(replay ? '新手教学开始：跟着高亮一步步操作' : '欢迎！先花 30 秒学会拼豆操作', 1800);
  }
  function endTutorial(completed) {
    clearTutorialFocus();
    if (renderer) renderer.setCoach(null);
    tutorial = null;
    $('tutorialBox').hidden = true;
    prefs.tutorialDone = true;
    if (completed) { prefs.coach.swipe = true; prefs.coach.longpress = true; }
    store.savePrefs(prefs);
    if (completed) { audio.play('done'); toast('教学完成！现在开始拼豆吧', 1800); }
    else { toast('已跳过教学，可在设置里重新播放', 1600); scheduleCoach(1800); }
  }
  function cancelTutorialForLevelChange() {
    if (!tutorialActive()) return;
    clearTutorialFocus();
    if (renderer) renderer.setCoach(null);
    tutorial = null;
    $('tutorialBox').hidden = true;
    prefs.tutorialDone = true;
    store.savePrefs(prefs);
  }

  /* ---------------- 辅助功能 ---------------- */
  function clearConfirmation() {
    clearTimeout(confirmationTimer);
    if (confirmedButton) confirmedButton.classList.remove('confirmed');
    confirmedButton = null;
  }

  function confirmAction(button) {
    if (!button) return;
    clearConfirmation();
    confirmedButton = button;
    button.classList.add('confirmed');
    confirmationTimer = setTimeout(clearConfirmation, 700);
  }

  function clearHint() {
    clearTimeout(hintTimer);
    hintTimer = null;
    focusMode = false;
    renderer.setFocusMode(false);
    renderer.setHint(null);
    $('btnColorHint').setAttribute('aria-pressed', 'false');
  }

  function refreshFocusHint() {
    if (!renderer) return;
    if (!focusMode || !S || S.finished) { renderer.setHint(null); renderer.setFocusMode(false); return; }
    if (!S.selected) { renderer.setHint(null); renderer.setFocusMode(false); return; }
    renderer.setHint(null);
    renderer.setFocusMode(true);
  }

  function doUndo(button) {
    if (!S) return;
    input.reset();
    if (!undoStack.length) { toast('没有可以撤销的操作', 1300); return; }
    clearCompletion();
    R.restore(S, popUndo());
    if (progressBook.cleared) delete progressBook.cleared[S.levelId];
    paint = null;
    renderer.clearAnims();
    renderer.syncOverlay();
    renderer.setSelectedColor(S.selected);
    refreshFocusHint();
    confirmAction(button);
    audio.play('undo');
    updateUI(true);
    saveProgress();
    toast('已撤销上一步', 1100);
  }

  function doHint() {
    if (!S || S.finished) return;
    if (focusMode) {
      clearHint();
      toast('已关闭按色聚焦', 1000);
      return;
    }
    if (!S.selected) { toast('先选一个颜色，再点「颜色提示」', 1500); return; }
    var list = R.emptyCells(S, S.selected);
    if (!list.length) { toast('这个颜色已经填满啦', 1400); return; }
    focusMode = true;
    refreshFocusHint();
    $('btnColorHint').setAttribute('aria-pressed', 'true');
    audio.play('hint');
    toast('按色聚焦：突出「' + nameOf(S.selected) + '」' + list.length + ' 个待填槽', 1800);
  }

  function openAutoConfirm() {
    if (!S || S.finished) return;
    input.reset();
    var ids = R.allEmpty(S);
    if (!ids.length) { toast('已经全部填充啦', 1400); return; }
    if (prefs.pureMode) {
      toast('亲手模式已开启：本关不可一键自动填充，请继续亲手拼完', 2000);
      return;
    }
    $('autoConfirmText').textContent = '将自动填充剩余 ' + ids.length + ' 颗拼豆并直接完成本关。补完后可在完成页点「撤销补完」恢复。';
    $('autoConfirmModal').hidden = false;
  }

  function performAutoFill(button) {
    if (!S || S.finished) return;
    input.reset();
    var ids = R.allEmpty(S);
    if (!ids.length) { toast('已经全部填充啦', 1400); return; }
    pushUndo(R.snapshot(S));
    // Keep the last playable state on disk until the player leaves the result.
    saveProgress();
    autoCompleted = true;
    runAutoCount += ids.length;
    R.fillBatch(S, ids, null, { noStep: false });
    confirmAction(button);
    paint = null;
    var stagger = ids.length > 120 ? 0 : Math.max(8, Math.min(28, Math.floor(1400 / ids.length)));
    renderer.playFill(ids, stagger, 220);
    if (ids.length <= 24) renderer.floatText(ids[Math.floor(ids.length / 2)], '+' + ids.length, '#E8862B');
    audio.play('auto');
    updateUI(true);
    refreshFocusHint();
    toast('自动填充剩余 ' + ids.length + ' 颗（可撤销）', 1800);
    checkComplete();
  }

  function doAuto(button) {
    if (!S || S.finished) return;
    openAutoConfirm();
  }

  function doFit(button) {
    renderer.fit();
    confirmAction(button);
  }

  /* ---------------- 完成 ---------------- */
  function clearCompletion() {
    clearTimeout(completionTimer);
    completionTimer = null;
    autoCompleted = false;
    $('resultModal').hidden = true;
    $('btnUndoAuto').hidden = true;
  }

  function checkComplete() {
    if (!R.isSolved(S) || S.finished) return;
    S.finished = true;
    if (tutorialActive()) endTutorial(true);
    clearHint();
    if (!progressBook.cleared) progressBook.cleared = {};
    progressBook.cleared[S.levelId] = true;
    saveProgress();
    clearCoachUI();
    audio.play('done');
    audio.vibrate([12, 40, 18]);
    var list = [];
    var stride = Math.max(1, Math.floor(S.target.length / 16));
    for (var i = 0; i < S.target.length && list.length < 16; i += stride) if (S.target[i]) list.push(i);
    var timer = setTimeout(function () {
      completionTimer = null;
      showResult();
    }, 760);
    completionTimer = timer;
    for (var k = 0; k < 6; k++) {
      (function (kk) {
        setTimeout(function () {
          if (completionTimer === timer && list.length) renderer.sparkleAt(list[Math.floor(Math.random() * list.length)], 5);
        }, 120 * kk);
      })(k);
    }
  }

  function resultBreakdown() {
    var prefilled = (S.pendingTarget != null) ? Math.max(0, S.total - S.pendingTarget) : 0;
    var auto = Math.max(0, runAutoCount || 0);
    var manual = Math.max(0, S.filled - prefilled - auto);
    return { prefilled: prefilled, auto: auto, manual: manual };
  }

  function showResult() {
    var lv = level();
    PLRender.drawFullPattern($('resultCanvas'), 16, lv);
    $('resultSub').textContent = '第 ' + lv.num + ' 关 · ' + lv.name + ' · ' + S.cols + '×' + S.rows + ' · ' + S.total + ' 颗' +
      (lv.commercial === false ? ' · 非商业同人方案' : '');
    var used = Math.floor((Date.now() - S.startedAt) / 1000);
    var bd = resultBreakdown();
    var stat = '用时 ' + fmtTime(used) + ' · 亲手填 ' + bd.manual + ' 颗';
    if (bd.auto > 0) stat += ' · 辅助补完 ' + bd.auto + ' 颗';
    else stat += ' · 无失败无倒计时';
    $('resultStats').textContent = stat;
    var nextIdx = (S.levelIndex + 1) % D.LEVELS.length;
    $('btnNext').textContent = '下一关：' + D.LEVELS[nextIdx].name;
    $('btnUndoAuto').hidden = !autoCompleted;
    $('resultModal').hidden = false;
    if (autoCompleted) $('btnUndoAuto').focus();
  }

  /* ---------------- 完成作品海报：本地生成，保存/分享 ---------------- */
  function buildPoster() {
    var lv = level();
    var W = 1080, H = 1440;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    var g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#F4E8FF'); g.addColorStop(0.55, '#E4D0FA'); g.addColorStop(1, '#D3B9F0');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.beginPath(); c.arc(140, 160, 170, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(960, 1260, 210, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#6E3B9E';
    c.font = '900 64px "PingFang SC","Microsoft YaHei",sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('魔鬼拼拼豆', W / 2, 96);
    c.fillStyle = '#7A4AA8';
    c.font = '800 38px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('第 ' + lv.num + ' 关 · ' + lv.name, W / 2, 158);
    var art = document.createElement('canvas');
    PLRender.drawFullPattern(art, 16, lv);
    var box = 880;
    var scale = Math.min(box / art.width, box / art.height);
    var dw = art.width * scale, dh = art.height * scale;
    var dx = (W - dw) / 2, dy = 208 + (box - dh) / 2;
    c.save();
    c.fillStyle = '#FFF9F1';
    c.shadowColor = 'rgba(80,40,120,0.25)'; c.shadowBlur = 26; c.shadowOffsetY = 12;
    var pad = 24;
    c.beginPath();
    var rx = dx - pad, ry = dy - pad, rw = dw + pad * 2, rh = dh + pad * 2, rad = 42;
    c.moveTo(rx + rad, ry); c.arcTo(rx + rw, ry, rx + rw, ry + rh, rad); c.arcTo(rx + rw, ry + rh, rx, ry + rh, rad);
    c.arcTo(rx, ry + rh, rx, ry, rad); c.arcTo(rx, ry, rx + rw, ry, rad); c.closePath(); c.fill();
    c.restore();
    c.drawImage(art, dx, dy, dw, dh);
    var bd = resultBreakdown();
    var used = Math.floor((Date.now() - S.startedAt) / 1000);
    c.fillStyle = '#6E3B9E';
    c.font = '800 32px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText(S.cols + ' × ' + S.rows + ' 格 · ' + R.colorOrder(lv).length + ' 色 · 共 ' + S.total + ' 颗', W / 2, 1160);
    c.fillStyle = '#8A55A8';
    c.font = '700 30px "PingFang SC","Microsoft YaHei",sans-serif';
    var line = '用时 ' + fmtTime(used) + ' · 亲手填 ' + bd.manual + ' 颗' + (bd.auto > 0 ? ' · 辅助补完 ' + bd.auto + ' 颗' : '');
    c.fillText(line, W / 2, 1224);
    c.fillStyle = 'rgba(110,59,158,0.65)';
    c.font = '700 26px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('选色拼豆 · 组成可爱图案', W / 2, 1304);
    return cv.toDataURL('image/png');
  }

  function openPoster() {
    if (!S) return;
    posterDataUrl = buildPoster();
    $('posterImg').src = posterDataUrl;
    $('posterModal').hidden = false;
  }

  function savePoster() {
    if (!posterDataUrl) posterDataUrl = buildPoster();
    var xhs = window.xhs;
    var tool = xhs && xhs.miniTool;
    if (tool && typeof tool.saveImageToPhotosAlbum === 'function') {
      try {
        var res = tool.saveImageToPhotosAlbum({ dataUrl: posterDataUrl });
        if (res && typeof res.then === 'function') {
          res.then(function () { toast('作品图已保存到相册', 1800); }, function () { downloadPoster(); });
          return;
        }
        toast('已请求保存到相册', 1600);
        return;
      } catch (e) {}
    }
    downloadPoster();
  }

  function downloadPoster() {
    try {
      var lv = level();
      var a = document.createElement('a');
      a.href = posterDataUrl;
      a.download = 'pindou-' + lv.id + '.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('作品图已生成：可长按图片保存或分享', 2200);
    } catch (e) {
      toast('作品图已生成：可长按图片保存或分享', 2200);
    }
  }

  /* ---------------- 关卡启动 ---------------- */
  function startLevel(idx, restart) {
    if (tutorialActive()) cancelTutorialForLevelChange();
    input.reset();
    if (S && S.finished) delete progressBook.levels[S.levelId];
    paint = null;
    undoStack = [];
    undoMeta = [];
    runAutoCount = 0;
    lastPct = -1;
    lastActivityAt = Date.now();
    clearConfirmation();
    clearHint();
    clearCoachUI();
    clearCompletion();
    $('autoConfirmModal').hidden = true;
    $('posterModal').hidden = true;
    var savedEntry = restart ? null : progressBook.levels[D.LEVELS[idx].id];
    var restored = savedEntry ? R.deserialize(savedEntry) : null;
    S = restored || R.create(idx, Date.now() % 100000 + idx * 7919);
    S.startedAt = Date.now();
    renderer.resize();
    renderer.setLevel(S);
    renderer.clearAnims();
    renderer.setSelectedColor(S.selected);
    renderer.setFocusMode(false);
    renderer.setPreviewColor(null);
    renderer.setCodeHint(!!prefs.codeHint);
    targetBaseCanvas = null;
    targetBaseLevel = -1;
    updateLevelUI();
    updateUI(false);
    applyCodeHint();
    scrollSelectedIntoView();
    renderMinimap();
    saveProgress();
    // 首次进入由新手教学分步实操；已学过的用户才走轻量手势气泡
    if (prefs.tutorialDone) scheduleCoach(3800);
    return !!restored;
  }

  function hideGestureTip() {
    if (tipHidden) return;
    tipHidden = true;
    $('gestureTip').hidden = true;
  }

  /* ---------------- 选关（经典 + IP50 分组，手机友好） ---------------- */
  function buildLevelGroups() {
    var groups = [], classic = [], ip = [];
    for (var i = 0; i < D.LEVELS.length; i++) {
      var lv = D.LEVELS[i];
      if (lv.sourceId == null && !/^ip50-/.test(lv.id)) classic.push(i);
      else ip.push({ idx: i, lv: lv });
    }
    if (classic.length) groups.push({ key: 'classic', label: '经典', indices: classic, note: '' });
    ip.sort(function (a, b) {
      return (a.lv.sourceId || 0) - (b.lv.sourceId || 0) || a.idx - b.idx;
    });
    var buckets = {};
    ip.forEach(function (item, order) {
      var sid = item.lv.sourceId;
      var bucket = (sid != null && isFinite(sid)) ? Math.floor((sid - 1) / 10) : Math.floor(order / 10);
      if (!buckets[bucket]) buckets[bucket] = [];
      buckets[bucket].push(item);
    });
    Object.keys(buckets).map(Number).sort(function (a, b) { return a - b; }).forEach(function (b) {
      var arr = buckets[b];
      var sids = arr.map(function (x) { return x.lv.sourceId; }).filter(function (v) { return v != null && isFinite(v); });
      var label = sids.length ? (pad2(Math.min.apply(null, sids)) + '–' + pad2(Math.max.apply(null, sids))) : '更多';
      var nc = arr.filter(function (x) { return x.lv.commercial === false; });
      var note = '';
      if (nc.length) {
        var ncIds = nc.map(function (x) { return x.lv.sourceId != null ? pad2(x.lv.sourceId) : String(x.lv.num); });
        note = '含非商业同人方案 ' + ncIds.join('、') + ' · 仅本地体验，不进入正式候选';
      }
      groups.push({ key: 'g' + b, label: label, indices: arr.map(function (x) { return x.idx; }), note: note });
    });
    return groups;
  }

  function savedPercent(lv, entry) {
    if (!entry) return 0;
    var total = levelTotal(lv);
    var filled = 0;
    if (typeof entry.filled === 'number') filled = entry.filled;
    else if (typeof entry.st === 'string') {
      for (var i = 0; i < entry.st.length; i++) if (entry.st.charAt(i) === '1') filled++;
    }
    if (!total) return 0;
    return Math.max(0, Math.min(100, Math.round(filled / total * 100)));
  }

  function drawLevelThumb(canvas, lv) {
    var rows = lv.pattern, H = rows.length, W = rows[0].length;
    var tmp = document.createElement('canvas');
    tmp.width = W; tmp.height = H;
    var tc = tmp.getContext('2d');
    var img = tc.createImageData(W, H);
    var data = img.data;
    for (var r = 0; r < H; r++) {
      var line = rows[r];
      for (var col = 0; col < W; col++) {
        var ch = line.charAt(col);
        if (ch === '.') continue;
        var chip = lv.palette[ch];
        if (!chip) continue;
        var rgb = hexRgb(chip.hex);
        var off = (r * W + col) * 4;
        data[off] = rgb[0]; data[off + 1] = rgb[1]; data[off + 2] = rgb[2]; data[off + 3] = 255;
      }
    }
    tc.putImageData(img, 0, 0);
    var size = 96;
    canvas.width = size; canvas.height = size;
    var c = canvas.getContext('2d');
    c.clearRect(0, 0, size, size);
    c.imageSmoothingEnabled = true;
    c.drawImage(tmp, 0, 0, size, size);
  }

  function creditEntries() {
    var out = [];
    for (var i = 0; i < D.LEVELS.length; i++) {
      var lv = D.LEVELS[i];
      if (lv.credit && (lv.credit.author || lv.credit.license || lv.credit.url || lv.credit.sourceUrl)) {
        out.push({ idx: i, lv: lv });
      }
    }
    return out;
  }

  function renderCredits() {
    var list = $('creditsList');
    var items = creditEntries();
    if (!items.length) {
      list.innerHTML = '<p class="credits-empty">当前关卡包没有额外素材署名信息。</p>';
      return;
    }
    var html = '';
    items.forEach(function (item) {
      var lv = item.lv, c = lv.credit;
      var rows = '';
      if (c.author) {
        rows += '<div class="credit-row"><span class="credit-k">作者</span><span class="credit-v">' + escHtml(c.author) + '</span></div>';
      }
      if (c.license) {
        rows += '<div class="credit-row"><span class="credit-k">许可</span><span class="credit-v">' + escHtml(c.license) + '</span></div>';
      }
      function urlRow(label, url) {
        if (!url) return '';
        return '<div class="credit-row"><span class="credit-k">' + label + '</span>' +
          '<span class="credit-v credit-url">' + escHtml(url) + '</span></div>';
      }
      rows += urlRow('原始来源', c.url);
      if (c.sourceUrl && c.sourceUrl !== c.url) rows += urlRow('来源页面', c.sourceUrl);
      if (c.modified === true) {
        rows += '<div class="credit-note">本关图案已改编为拼豆矩阵。</div>';
      } else if (typeof c.modified === 'string' && c.modified) {
        rows += '<div class="credit-note">修改说明：' + escHtml(c.modified) + '</div>';
      }
      var license = String(c.license || '');
      var sameLicense = /BY-SA/i.test(license);
      if (sameLicense) {
        rows += '<div class="credit-note credit-same-license">本关拼豆矩阵为改编作品，按相同许可 ' +
          escHtml(license || 'CC BY-SA 4.0') + ' 共享。</div>';
      }
      html += '<section class="credit-item' + (lv.commercial === false ? ' noncommercial' : '') + '">' +
        '<div class="credit-head"><b>第 ' + lv.num + ' 关 · ' + escHtml(lv.name) + '</b>' +
        (lv.sourceId != null ? '<span class="credit-src">IP50 #' + pad2(lv.sourceId) + '</span>' : '') +
        (lv.commercial === false ? '<span class="lc-badge nc">非商业</span>' : '') + '</div>' +
        rows + '</section>';
    });
    list.innerHTML = html;
  }

  function openCredits() {
    renderCredits();
    $('creditsModal').hidden = false;
  }

  function renderLevelPicker(scrollToCurrent) {
    var groups = buildLevelGroups();
    if (!groups.length) return;
    var creditCount = creditEntries().length;
    $('btnOpenCredits').textContent = creditCount ? ('素材署名 ' + creditCount) : '素材署名';
    $('btnOpenCredits').setAttribute('aria-label', creditCount ? ('查看素材署名，共 ' + creditCount + ' 关') : '查看素材署名');
    var currentGroup = null;
    groups.forEach(function (g) {
      if (g.indices.indexOf(S.levelIndex) >= 0) currentGroup = g;
    });
    var group = null;
    groups.forEach(function (g) { if (g.key === pickerGroupKey) group = g; });
    if (!group) {
      group = currentGroup || groups[0];
      pickerGroupKey = group.key;
    }

    // 同关续玩入口：突出上次/当前关卡和进度
    var activeIdx = progressBook.active;
    if (!D.LEVELS[activeIdx]) activeIdx = S.levelIndex;
    var alv = D.LEVELS[activeIdx];
    var aEntry = progressBook.levels[alv.id];
    var aCleared = !aEntry && !!progressBook.cleared[alv.id];
    var aPct = aEntry ? savedPercent(alv, aEntry) : (aCleared ? 100 : 0);
    var resumeLabel = aEntry ? '继续上次关卡' : (aCleared ? '再拼一次' : '进入上次关卡');
    var resumeSub = aEntry ? ('已完成 ' + aPct + '% · 接着上次拼') :
      (aCleared ? '上次已拼完，可重新挑战' : ('还未开始 · 第 ' + alv.num + ' 关'));
    $('pickerResume').innerHTML =
      '<button type="button" class="picker-resume-btn" id="pickerResumeBtn" data-idx="' + activeIdx + '" aria-label="' + escHtml(resumeLabel + ' 第 ' + alv.num + ' 关 ' + alv.name) + '">' +
        '<span class="pr-play" aria-hidden="true">▶</span>' +
        '<span class="pr-info">' +
          '<small>' + escHtml(resumeLabel) + '</small>' +
          '<b>第 ' + alv.num + ' 关 · ' + escHtml(alv.name) + (alv.commercial === false ? ' <em class="pr-nc">非商业</em>' : '') + '</b>' +
          '<span class="pr-sub">' + escHtml(resumeSub) + '</span>' +
          '<span class="pr-bar"><i style="width:' + Math.max(4, aPct) + '%"></i></span>' +
        '</span>' +
        '<span class="pr-go">' + (aEntry ? '继续' : '进入') + '</span>' +
      '</button>';

    var tabsHtml = '';
    groups.forEach(function (g) {
      var on = g.key === pickerGroupKey;
      tabsHtml += '<button type="button" class="picker-tab' + (on ? ' on' : '') + '" role="tab" aria-selected="' +
        (on ? 'true' : 'false') + '" data-group="' + g.key + '">' + escHtml(g.label) + '</button>';
    });
    var tabsEl = $('pickerTabs');
    tabsEl.innerHTML = tabsHtml;
    var onTab = tabsEl.querySelector('.picker-tab.on');
    if (onTab) {
      tabsEl.scrollLeft = Math.max(0, onTab.offsetLeft - (tabsEl.clientWidth - onTab.offsetWidth) / 2);
    }

    var sumHtml = '<span>' + escHtml(group.label) + ' · 共 ' + group.indices.length + ' 关</span>';
    if (group.note) sumHtml += '<span class="picker-note">' + escHtml(group.note) + '</span>';
    $('pickerSummary').innerHTML = sumHtml;

    var grid = $('pickerGrid'), html = '';
    group.indices.forEach(function (idx) {
      var lv = D.LEVELS[idx];
      var entry = progressBook.levels[lv.id];
      var cleared = !!progressBook.cleared[lv.id];
      var isCur = idx === S.levelIndex;
      var pct = entry ? savedPercent(lv, entry) : (cleared ? 100 : 0);
      var stateClass = lv.commercial === false ? ' noncommercial' : '', status = '未开始';
      if (entry) { stateClass += ' in-progress'; status = '继续 ' + pct + '%'; }
      else if (cleared) { stateClass += ' cleared'; status = '已完成 ✓'; }
      if (isCur) {
        stateClass += ' current';
        status = entry ? ('当前 · 继续 ' + pct + '%') : (cleared ? '当前 · 已完成' : '当前关卡');
      }
      var badges = '';
      if (lv.credit) badges += '<span class="lc-badge cred">署名</span>';
      if (lv.commercial === false) badges += '<span class="lc-badge nc">非商业</span>';
      if (isCur) badges += '<span class="lc-badge cur">当前</span>';
      html += '<button type="button" class="level-card' + stateClass + '" data-idx="' + idx + '" aria-label="' +
        escHtml('第 ' + lv.num + ' 关 ' + lv.name + ' ' + status + (lv.commercial === false ? ' 非商业' : '')) + '">' +
        '<canvas class="lc-thumb" data-idx="' + idx + '" width="108" height="108" aria-hidden="true"></canvas>' +
        '<span class="lc-info">' +
          '<span class="lc-top"><b class="lc-num">' + lv.num + '</b>' +
            (lv.sourceId != null ? '<span class="lc-src">#' + pad2(lv.sourceId) + '</span>' : '') +
            '<span class="lc-tier">' + escHtml(lv.tier || '') + '</span></span>' +
          '<span class="lc-name">' + escHtml(lv.name) + '</span>' +
          '<span class="lc-meta">' + escHtml(status) + '</span>' +
          (badges ? '<span class="lc-badges">' + badges + '</span>' : '') +
        '</span>' +
      '</button>';
    });
    grid.innerHTML = html;
    Array.prototype.forEach.call(grid.querySelectorAll('canvas.lc-thumb'), function (cv) {
      var idx = parseInt(cv.getAttribute('data-idx'), 10);
      if (D.LEVELS[idx]) drawLevelThumb(cv, D.LEVELS[idx]);
    });
    grid.scrollTop = 0;
    if (scrollToCurrent) {
      var curCard = grid.querySelector('.level-card.current');
      if (curCard) {
        var target = curCard.offsetTop - Math.max(0, (grid.clientHeight - curCard.offsetHeight) / 2);
        grid.scrollTop = Math.max(0, target);
      }
    }
  }

  function openLevelPicker() {
    pickerGroupKey = null;
    $('settingsModal').hidden = true;
    $('levelPickerModal').hidden = false;
    renderLevelPicker(true);
  }

  function chooseLevelFromPicker(idx) {
    if (isNaN(idx) || !D.LEVELS[idx]) return;
    var lv = D.LEVELS[idx];
    $('levelPickerModal').hidden = true;
    if (idx === S.levelIndex && !S.finished) {
      toast('继续第 ' + lv.num + ' 关 · ' + lv.name + (lv.commercial === false ? ' · 非商业' : ''), 1600);
      return;
    }
    var resumed = startLevel(idx);
    toast((resumed ? '继续 ' : '进入 ') + '第 ' + lv.num + ' 关 · ' + lv.name + (lv.commercial === false ? ' · 非商业' : ''), 1700);
  }

  /* ---------------- 缩略地图（复用目标图缩略） / 定位当前色 ---------------- */
  function cacheTargetBase() {
    var cv = $('targetThumb');
    if (!cv || !cv.width || !cv.height) return;
    targetBaseCanvas = document.createElement('canvas');
    targetBaseCanvas.width = cv.width;
    targetBaseCanvas.height = cv.height;
    targetBaseCanvas.getContext('2d').drawImage(cv, 0, 0);
    targetBaseLevel = S ? S.levelIndex : -1;
  }

  function drawViewportRect(c, ox, oy, size, cam) {
    if (!cam || !S) return;
    var scale = cam.scale || 1;
    var x0 = (-cam.tx) / scale, y0 = (-cam.ty) / scale;
    var x1 = (cam.viewW - cam.tx) / scale, y1 = (cam.viewH - cam.ty) / scale;
    var rx = ox + (Math.max(0, x0) / S.cols) * size;
    var ry = oy + (Math.max(0, y0) / S.rows) * size;
    var rw = (Math.max(0, Math.min(S.cols, x1) - Math.max(0, x0)) / S.cols) * size;
    var rh = (Math.max(0, Math.min(S.rows, y1) - Math.max(0, y0)) / S.rows) * size;
    if (rw <= 0 || rh <= 0) return;
    c.fillStyle = 'rgba(255,208,82,0.26)';
    c.fillRect(rx, ry, rw, rh);
    c.lineWidth = Math.max(2, size * 0.03); c.strokeStyle = '#7A4AA8';
    c.strokeRect(rx + 1, ry + 1, Math.max(2, rw - 2), Math.max(2, rh - 2));
  }

  function drawMinimap(cam) {
    var cv = $('targetThumb');
    if (!cv || !S) return;
    if (!targetBaseCanvas || targetBaseLevel !== S.levelIndex) return;
    var c = cv.getContext('2d');
    c.clearRect(0, 0, cv.width, cv.height);
    c.drawImage(targetBaseCanvas, 0, 0);
    drawViewportRect(c, 0, 0, Math.min(cv.width, cv.height), cam);
  }

  function renderMinimap() { if (renderer) drawMinimap(renderer.getCamera()); }

  function drawTargetBigOverlay() {
    var cv = $('targetBig');
    if (!cv || !S || !renderer) return;
    var c = cv.getContext('2d');
    drawViewportRect(c, 0, 0, Math.min(cv.width, cv.height), renderer.getCamera());
  }

  function locateCurrentColor() {
    if (!S || S.finished || !renderer) return;
    if (!S.selected) { toast('先选一个颜色，再点「定位」', 1400); return; }
    var list = R.emptyCells(S, S.selected);
    if (!list.length) { toast('这个颜色已经填满啦，换一个颜色吧', 1400); return; }
    var cam = renderer.getCamera();
    var cx = (cam.viewW / 2 - cam.tx) / cam.scale, cy = (cam.viewH / 2 - cam.ty) / cam.scale;
    var best = list[0], bd = 1e18;
    for (var k = 0; k < list.length; k++) {
      var i = list[k], c = i % S.cols, r = Math.floor(i / S.cols);
      var d = (c + 0.5 - cx) * (c + 0.5 - cx) + (r + 0.5 - cy) * (r + 0.5 - cy);
      if (d < bd) { bd = d; best = i; }
    }
    var minScale = Math.min(cam.maxScale, Math.max(cam.fitScale * 3.5, 12));
    renderer.focusCell(best, minScale);
    if (tutorialActive() && tutorial.step === 4) tutorialNotify('locate');
    toast('已定位到「' + nameOf(S.selected) + '」最近的待填槽（剩余 ' + list.length + ' 颗）', 1600);
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    // 颜色托盘选择 + 长按预览该色全部空槽
    var palRow = $('paletteRow');
    function clearPalPreview() {
      if (palPreviewTimer) { clearTimeout(palPreviewTimer); palPreviewTimer = null; }
      if (palPreviewKey) {
        renderer.setPreviewColor(null);
        var el = palRow.querySelector('.swatch[data-color="' + palPreviewKey + '"]');
        if (el) el.classList.remove('previewing');
        palPreviewKey = null;
      }
    }
    palRow.addEventListener('click', function (e) {
      if (palSuppressClick) { palSuppressClick = false; return; }
      var el = e.target.closest ? e.target.closest('.swatch') : null;
      if (!el) return;
      selectColor(el.getAttribute('data-color'));
      if (tutorialActive() && tutorial.step === 0) tutorialNotify('palette');
    });
    palRow.addEventListener('pointerdown', function (e) {
      var el = e.target.closest ? e.target.closest('.swatch') : null;
      if (!el || !S || S.finished) return;
      var key = el.getAttribute('data-color');
      if (palPreviewTimer) clearTimeout(palPreviewTimer);
      palPreviewTimer = setTimeout(function () {
        palPreviewTimer = null;
        if (!S || S.finished || !renderer) return;
        var remain = R.remainingOf(S, key);
        if (!remain) { toast('「' + nameOf(key) + '」已经填满啦', 1200); return; }
        palPreviewKey = key;
        palSuppressClick = true;
        el.classList.add('previewing');
        renderer.setPreviewColor(key);
        toast('预览' + colorLblFull(key) + ' · 剩余 ' + remain + ' 颗空槽', 1500);
      }, 420);
    });
    palRow.addEventListener('pointerup', function () {
      if (palPreviewKey) setTimeout(function () { palSuppressClick = false; }, 60);
      clearPalPreview();
    });
    palRow.addEventListener('pointercancel', clearPalPreview);
    palRow.addEventListener('pointerleave', function () {
      if (palPreviewKey) setTimeout(function () { palSuppressClick = false; }, 60);
      clearPalPreview();
    });
    $('palFilter').addEventListener('click', function () {
      onlyLeft = !onlyLeft;
      updateUI(false);
      scrollSelectedIntoView();
      toast(onlyLeft ? '只看未完成：已隐藏填满的颜色' : '显示全部颜色', 1200);
    });

    // 手势教学气泡「知道了」
    $('coachOk').addEventListener('click', function (e) {
      e.stopPropagation();
      dismissCoach(true);
    });

    // 辅助按钮
    document.querySelectorAll('.aux-btn').forEach(function (el) {
      el.addEventListener('click', function () {
        var act = el.getAttribute('data-act');
        if (act === 'undo') doUndo(el);
        else if (act === 'hint') doHint();
        else if (act === 'auto') doAuto(el);
        else if (act === 'fit') doFit(el);
      });
    });

    // 弹层通用关闭
    document.querySelectorAll('[data-close]').forEach(function (el) {
      el.addEventListener('click', function () { $(el.getAttribute('data-close')).hidden = true; });
    });
    document.querySelectorAll('.modal').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) m.hidden = true; });
    });

    $('btnBack').addEventListener('click', openLevelPicker);
    $('btnSettings').addEventListener('click', function () {
      syncSettingsUI();
      $('settingsModal').hidden = false;
    });
    $('levelPill').addEventListener('click', openLevelPicker);
    $('btnOpenLevels').addEventListener('click', openLevelPicker);
    $('btnOpenCredits').addEventListener('click', openCredits);
    $('toggleSound').addEventListener('click', function () {
      prefs.sound = !prefs.sound;
      audio.setEnabled(prefs.sound);
      store.savePrefs(prefs);
      syncSettingsUI();
      if (prefs.sound) audio.play('sel');
    });
    $('toggleCode').addEventListener('click', function () {
      prefs.codeHint = !prefs.codeHint;
      store.savePrefs(prefs);
      applyCodeHint();
      syncSettingsUI();
      updateUI(false);
      toast(prefs.codeHint ? '色号提示已开：放大到可读倍率显示色号，托盘编号始终可见' : '色号提示已关：托盘与空槽不显示色号', 1700);
    });
    $('togglePure').addEventListener('click', function () {
      prefs.pureMode = !prefs.pureMode;
      store.savePrefs(prefs);
      syncSettingsUI();
      toast(prefs.pureMode ? '亲手模式已开启：禁用一键自动填充（长按区域仍可用）' : '亲手模式已关闭：可使用一键自动填充（会二次确认）', 1900);
    });
    $('btnRestartLevel').addEventListener('click', function () {
      if (!S.finished && !window.confirm('重新开始会清除本关进度，确定重新开始吗？')) return;
      $('settingsModal').hidden = true;
      startLevel(S.levelIndex, true);
      toast('本关已重置', 1200);
    });

    // 选关弹层：分组切换 / 卡片选关 / 同关续玩
    $('pickerTabs').addEventListener('click', function (e) {
      var tab = e.target.closest ? e.target.closest('.picker-tab') : null;
      if (!tab) return;
      pickerGroupKey = tab.getAttribute('data-group');
      renderLevelPicker(false);
    });
    $('pickerGrid').addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.level-card') : null;
      if (!card) return;
      chooseLevelFromPicker(parseInt(card.getAttribute('data-idx'), 10));
    });
    $('pickerResume').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-idx]') : null;
      if (!btn) return;
      chooseLevelFromPicker(parseInt(btn.getAttribute('data-idx'), 10));
    });

    $('btnAgain').addEventListener('click', function () {
      $('resultModal').hidden = true;
      startLevel(S.levelIndex, true);
    });
    $('btnUndoAuto').addEventListener('click', function () {
      if (!autoCompleted) return;
      var button = document.querySelector('.aux-btn[data-act="undo"]');
      doUndo(button);
      button.focus();
    });
    $('btnNext').addEventListener('click', function () {
      $('resultModal').hidden = true;
      var ni = (S.levelIndex + 1) % D.LEVELS.length;
      startLevel(ni);
      toast('第 ' + D.LEVELS[ni].num + ' 关 · ' + D.LEVELS[ni].name, 1500);
    });
    $('btnAutoConfirm').addEventListener('click', function () {
      $('autoConfirmModal').hidden = true;
      performAutoFill(this);
    });
    $('btnPoster').addEventListener('click', openPoster);
    $('btnSavePoster').addEventListener('click', savePoster);
    $('btnLocateColor').addEventListener('click', locateCurrentColor);
    $('tutSkip').addEventListener('click', function () { if (tutorialActive()) endTutorial(false); });
    $('tutNext').addEventListener('click', function () { if (tutorialActive()) endTutorial(true); });
    $('btnReplayTutorial').addEventListener('click', function () {
      $('settingsModal').hidden = true;
      startTutorial(true);
    });
    $('btnTarget').addEventListener('click', function () {
      $('targetModal').hidden = false;
      setTimeout(drawTargetBigOverlay, 0);
    });
    $('targetBig').addEventListener('click', function (e) {
      if (!S || !renderer) return;
      var rect = this.getBoundingClientRect();
      var fx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      var fy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      var c = Math.min(S.cols - 1, Math.floor(fx * S.cols));
      var r = Math.min(S.rows - 1, Math.floor(fy * S.rows));
      var cam = renderer.getCamera();
      var minScale = Math.min(cam.maxScale, Math.max(cam.fitScale * 3.5, 12));
      renderer.focusCell(r * S.cols + c, minScale);
      $('targetModal').hidden = true;
      toast('已定位到目标图点击区域', 1300);
    });
  }

  function syncSettingsUI() {
    $('toggleSound').classList.toggle('on', prefs.sound);
    $('toggleCode').classList.toggle('on', prefs.codeHint);
    $('togglePure').classList.toggle('on', prefs.pureMode);
    var autoBtn = document.querySelector('.aux-btn[data-act="auto"]');
    if (autoBtn) autoBtn.classList.toggle('off', !!prefs.pureMode);
    if (!S) return;
    var lv = level();
    $('settingsLevelNow').textContent = '第 ' + lv.num + ' 关 · ' + lv.name + (lv.commercial === false ? '（非商业）' : '');
    var entry = progressBook.levels[lv.id];
    var pct = entry ? savedPercent(lv, entry) : (progressBook.cleared[lv.id] ? 100 : 0);
    var sub = entry ? ('当前进度 ' + pct + '%') : (progressBook.cleared[lv.id] ? '本关已完成，可重玩' : '尚未开始');
    $('settingsLevelSub').textContent = sub + ' · 共 ' + D.LEVELS.length + ' 关';
  }

  /* ---------------- 启动 ---------------- */
  /* 预览/截图用参数（不影响正常使用）：?level=0..2 & coach=swipe|longpress|none & demo=region|complete & modal=settings|target */
  function readDemoParams() {
    var out = {};
    try {
      var q = (window.location.search || '').replace(/^\?/, '').split('&');
      for (var i = 0; i < q.length; i++) {
        var kv = q[i].split('=');
        if (kv[0]) out[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
      }
    } catch (e) {}
    return out;
  }
  function demoRegionFill() {
    if (!S || !coach || S.finished) return;
    var i = coach.cells[0];
    if (!S.target[i] || S.target[i] !== S.selected) return;
    var list = R.connected(S, i, S.selected);
    if (!list.length) return;
    list.sort(function (a, b) { return a - b; });
    var before = R.snapshot(S);
    var done = R.fillBatch(S, list, S.selected, {});
    if (!done.length) return;
    pushUndo(before);
    renderer.playFill(done, 22, 230);
    audio.play('region', { step: stepOf(S.selected) });
    renderer.floatText(done[Math.floor(done.length / 2)], '+' + done.length, '#E8862B');
    updateUI(true);
    if (R.remainingOf(S, S.selected) === 0) renderer.colorDone(S.selected);
    toast('长按区域 · 一次填入 ' + done.length + ' 颗', 6000);
    dismissCoach(true);
    checkComplete();
  }

  function init() {
    var demo = store.platform === 'xhs' ? {} : readDemoParams();
    var loaded = store.loadPrefs();
    prefs = {
      sound: loaded.sound !== false,
      codeHint: loaded.codeHint !== false,
      pureMode: loaded.pureMode === true,
      tutorialDone: loaded.tutorialDone === true || !!(loaded.coach && (loaded.coach.swipe || loaded.coach.longpress)),
      coach: { swipe: !!(loaded.coach && loaded.coach.swipe), longpress: !!(loaded.coach && loaded.coach.longpress) }
    };
    var hasDemoParam = demo.coach !== undefined || demo.level !== undefined || demo.demo !== undefined || demo.modal !== undefined || demo.code !== undefined;
    if (hasDemoParam && !prefs.tutorialDone) { prefs.tutorialDone = true; store.savePrefs(prefs); }
    if (demo.code === '0') prefs.codeHint = false;
    else if (demo.code === '1') prefs.codeHint = true;
    if (demo.coach === 'swipe') { prefs.coach = { swipe: false, longpress: false }; }
    else if (demo.coach === 'longpress') { prefs.coach = { swipe: true, longpress: false }; }
    else if (demo.coach === 'none' || demo.coach === 'seen') { prefs.coach = { swipe: true, longpress: true }; }
    audio.setEnabled(prefs.sound);
    renderer = PLRender.create($('board'), function () { return S; });
    renderer.setViewListener(function (cam) {
      drawMinimap(cam);
      if (tutorialActive() && tutorial.step === 4 && tutorial.startScale && Math.abs(cam.scale - tutorial.startScale) > 0.25) tutorialNotify('zoom');
    });
    input = PLInput.attach($('board'), renderer, {
      classify: function (sx, sy) {
        if (!S || S.finished) return 'pan';
        var c = renderer.screenToCell(sx, sy);
        if (!c || !S.target[c.i]) return 'pan';
        if (S.cells[c.i].st === 2 && S.target[c.i] === S.selected) return 'paint';
        return 'pan';
      },
      onPaintDown: function (c) { beginPaint(); paintCell(c); },
      onPaintMove: function (c) { if (paint) paintCell(c); },
      onLongPress: function (c) { fillRegion(c); },
      onPaintEnd: endPaint,
      onPaintCancel: cancelPaint,
      onFirstGesture: hideGestureTip,
      onActivity: function () { lastActivityAt = Date.now(); },
      onTap: function (sx, sy) {
        if (!S || S.finished) return;
        var c = renderer.screenToCell(sx, sy);
        if (!c || !S.target[c.i]) return;
        if (S.cells[c.i].st === 2 && S.target[c.i] !== S.selected) {
          flashMismatch(c.i, S.target[c.i]);
        }
      },
      isInteractive: function (sx, sy) {
        var c = renderer.screenToCell(sx, sy);
        return !!(c && S && S.target[c.i] && S.cells[c.i].st === 2);
      }
    });
    bindEvents();

    refreshWindowInfo();
    loadProgress();
    var startIdx = progressBook.active;
    var restart = false;
    if (demo.level !== undefined) {
      var lv = parseInt(demo.level, 10);
      if (!isNaN(lv)) { startIdx = Math.max(0, Math.min(D.LEVELS.length - 1, lv)); restart = true; }
    }
    startLevel(startIdx, restart);
    if (!prefs.tutorialDone) setTimeout(function () { if (S && !S.finished && !tutorialActive() && !prefs.tutorialDone) startTutorial(false); }, 650);
    if (migrationNotice) setTimeout(function () { toast(migrationNotice, 4200); }, 600);

    // 预览参数：缩短引导等待 / 自动演示 / 打开指定弹层
    if (demo.coach === 'swipe' || demo.coach === 'longpress') { lastActivityAt = 0; scheduleCoach(450); }
    if (demo.demo === 'region') {
      var tReg = setInterval(function () {
        if (coach && coach.mode === 'longpress') { clearInterval(tReg); demoRegionFill(); }
      }, 120);
      setTimeout(function () { clearInterval(tReg); }, 6000);
    }
    if (demo.demo === 'complete') setTimeout(function () { performAutoFill(); }, 450);
    if (demo.modal === 'settings') setTimeout(function () { syncSettingsUI(); $('settingsModal').hidden = false; }, 350);
    if (demo.modal === 'target') setTimeout(function () { $('targetModal').hidden = false; }, 350);
    if (demo.modal === 'levels') setTimeout(function () { openLevelPicker(); }, 350);

    $('gestureTip').hidden = !!demo.coach && demo.coach !== 'swipe' && demo.coach !== 'seen' ? true : false;
    if (!demo.coach || demo.coach === 'seen') setTimeout(hideGestureTip, 3600);

    if (window.ResizeObserver) {
      new ResizeObserver(function () { renderer.resize(); syncViewportHeight(); }).observe($('board'));
    }
    var resizeTimer = null;
    function onViewportChange() {
      syncViewportHeight();
      renderer.resize();
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { resizeTimer = null; refreshWindowInfo(); }, 180);
    }
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', function () { setTimeout(onViewportChange, 120); });
    if (window.visualViewport) {
      try { window.visualViewport.addEventListener('resize', onViewportChange); } catch (e) {}
    }
    var startup = $('startupStatus');
    if (startup) startup.hidden = true;
    var startupRetry = $('startupRetry');
    if (startupRetry) startupRetry.hidden = true;
    $('boardWrap').removeAttribute('aria-busy');
    if (store.platform === 'xhs') {
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) renderer.stop();
        else renderer.start();
      });
      if (typeof store.onError === 'function') store.onError(function () { toast('本局进度暂无法保存', 4000); });
      if (!document.hidden) renderer.start();
    } else {
      renderer.start();
    }

    window.__pl = {
      state: function () { return S; },
      rules: R,
      camera: function () { return renderer.getCamera(); },
      cellToScreen: function (i) { return renderer.cellToScreen(i); },
      selectColor: selectColor,
      prefs: function () { return prefs; },
      undoDepth: function () { return undoStack.length; },
      coach: function () { return coach; },
      dismissCoach: dismissCoach,
      openLevelPicker: openLevelPicker,
      openCredits: openCredits,
      levelGroups: buildLevelGroups,
      progressBook: function () { return progressBook; },
      legacyBook: function () { return legacyBook; },
      renderer: renderer,
      stats: function () { return renderer.getStats ? renderer.getStats() : null; },
      focusMode: function () { return focusMode; },
      onlyLeft: function () { return onlyLeft; },
      posterData: function () { return posterDataUrl; },
      tutorial: function () { return tutorial; },
      startTutorial: startTutorial
    };
  }

  function showStartupError(message) {
    var status = $('startupStatus');
    if (status) {
      status.hidden = false;
      status.textContent = '棋盘准备失败：' + message + '。请重试或退出后重新打开。';
    }
    var retry = $('startupRetry');
    if (retry) retry.hidden = false;
    var wrap = $('boardWrap');
    if (wrap) wrap.removeAttribute('aria-busy');
  }
  function boot() {
    applyLaunchWindowInfo();
    syncViewportHeight();
    var start = function () {
      try { init(); }
      catch (err) { showStartupError(err && err.message ? err.message : '未知错误'); }
    };
    if (store.prepare) {
      store.prepare().then(start, function (err) { showStartupError(err && err.message ? err.message : '存储初始化失败'); });
    } else start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
