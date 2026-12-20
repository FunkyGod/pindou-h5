/* 拼豆乐园 · 本地存档 + 平台适配层
   当前为 Web/H5 实现：localStorage；在微信小游戏 / 小红书小工具中可在此层替换为宿主存储 API。 */
(function (global) {
  'use strict';
  var KEY_SAVE = 'pl_fill_save_v1';
  var KEY_PREFS = 'pl_fill_prefs_v1';
  var KEY_LEGACY = 'pl_fill_legacy_v1';

  function safeGet(key) {
    try { return global.localStorage ? global.localStorage.getItem(key) : null; } catch (e) { return null; }
  }
  function safeSet(key, val) {
    try { if (global.localStorage) { global.localStorage.setItem(key, val); return true; } } catch (e) {}
    return false;
  }
  function safeRemove(key) {
    try { if (global.localStorage) global.localStorage.removeItem(key); } catch (e) {}
  }
  function defPrefs() {
    return { sound: true, codeHint: true, pureMode: false, tutorialDone: false, coach: { swipe: false, longpress: false } };
  }

  global.PLStorage = {
    platform: 'web', // 'web' | 'weapp' | 'xhs'
    loadSave: function () {
      var raw = safeGet(KEY_SAVE);
      if (!raw) return null;
      try { return JSON.parse(raw); } catch (e) { return null; }
    },
    save: function (obj) { return safeSet(KEY_SAVE, JSON.stringify(obj)); },
    clearSave: function () { safeRemove(KEY_SAVE); },
    loadLegacy: function () {
      var raw = safeGet(KEY_LEGACY);
      if (!raw) return null;
      try { return JSON.parse(raw); } catch (e) { return null; }
    },
    saveLegacy: function (obj) { return safeSet(KEY_LEGACY, JSON.stringify(obj)); },
    clearLegacy: function () { safeRemove(KEY_LEGACY); },
    loadPrefs: function () {
      var def = defPrefs();
      var raw = safeGet(KEY_PREFS);
      if (!raw) return def;
      try {
        var p = JSON.parse(raw);
        var coach = p.coach && typeof p.coach === 'object' ? p.coach : {};
        return {
          sound: p.sound !== false,
          codeHint: p.codeHint !== false,
          pureMode: p.pureMode === true,
          tutorialDone: p.tutorialDone === true,
          coach: { swipe: !!coach.swipe, longpress: !!coach.longpress }
        };
      } catch (e) { return def; }
    },
    savePrefs: function (prefs) { return safeSet(KEY_PREFS, JSON.stringify(prefs)); }
  };
})(window);
