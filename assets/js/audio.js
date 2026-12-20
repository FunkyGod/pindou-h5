/* 拼豆乐园 · 音效系统（WebAudio 即时合成，零音频文件）
   设计：清脆软糖「嗒」+ 五声音阶（每种颜色有自己的音高，连续填充像弹小琴）；轻量、不刺耳。 */
(function (global) {
  'use strict';
  var ctx = null, master = null, enabled = true;
  var PENTA = [0, 2, 4, 7, 9]; // 宫商角徵羽（C 大调五声）

  function ensure() {
    if (!enabled) return null;
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.55; // 全站统一音量
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    } catch (e) { return null; }
  }

  function tone(c, freq, start, dur, vol, type, endFreq) {
    var t = c.currentTime + start;
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur * 0.8);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.04);
  }

  /* 高频瞬态噪声：模拟塑料/软糖碰撞的「嗒」 */
  function tick(c, start, dur, vol, hp) {
    try {
      var len = Math.max(1, Math.floor(c.sampleRate * dur));
      var buf = c.createBuffer(1, len, c.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = c.createBufferSource(); src.buffer = buf;
      var f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp || 3200;
      var g = c.createGain();
      g.gain.setValueAtTime(vol, c.currentTime + start);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
      src.connect(f); f.connect(g); g.connect(master);
      src.start(c.currentTime + start);
    } catch (e) {}
  }

  /* 五声音阶音高：step = 颜色序号；同色连续填充时加一点细微随机，听起来更自然 */
  function noteFreq(step, octaveUp) {
    var s = PENTA[((step % 5) + 5) % 5];
    var oct = Math.floor(step / 5) + (octaveUp ? 1 : 0);
    var semi = s + 12 * oct;
    return 523.25 * Math.pow(2, semi / 12); // 以 C5 为基准
  }

  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
  }

  global.PLAudio = {
    unlock: function () { var c = ensure(); if (c && c.state === 'suspended') c.resume(); },
    setEnabled: function (v) { enabled = !!v; },
    isEnabled: function () { return enabled; },
    vibrate: vibrate,
    play: function (kind, opt) {
      var c = ensure(); if (!c) return;
      opt = opt || {};
      var step = typeof opt.step === 'number' ? opt.step : 0;
      try {
        if (kind === 'sel') {
          var f = noteFreq(step, true);
          tone(c, 660, 0, 0.045, 0.055, 'triangle');
          tone(c, f, 0.02, 0.05, 0.045, 'sine');
        } else if (kind === 'switch') {
          tone(c, 760, 0, 0.04, 0.05, 'triangle');
          tone(c, 1140, 0.03, 0.05, 0.04, 'sine');
        } else if (kind === 'place') {
          // 软糖「嗒」：五声音阶单音 + 倍频泛音 + 高频瞬态
          var base = noteFreq(step) * (0.985 + Math.random() * 0.03);
          tone(c, base, 0, 0.10, 0.085, 'triangle', base * 0.72);
          tone(c, base * 2, 0.004, 0.05, 0.032, 'sine');
          tick(c, 0, 0.018, 0.07, 3600);
        } else if (kind === 'region') {
          // 长按区域：三连上行小琶音
          for (var i = 0; i < 3; i++) {
            var rf = noteFreq(step + i, i === 2);
            tone(c, rf, i * 0.045, 0.12, 0.07, 'triangle');
          }
          tick(c, 0, 0.02, 0.05, 4200);
        } else if (kind === 'auto') {
          // 自动填充：五声上行小跑动
          for (var k = 0; k < 6; k++) {
            tone(c, noteFreq(k, k >= 5), k * 0.055, 0.13, 0.062, k % 2 ? 'sine' : 'triangle');
          }
        } else if (kind === 'hint') {
          tone(c, 880, 0, 0.07, 0.055, 'sine');
          tone(c, 1175, 0.06, 0.1, 0.05, 'sine');
        } else if (kind === 'undo') {
          tone(c, 520, 0, 0.07, 0.06, 'triangle');
          tone(c, 392, 0.055, 0.1, 0.045, 'sine');
        } else if (kind === 'soft') {
          tone(c, 520, 0, 0.05, 0.045, 'sine');
        } else if (kind === 'err') {
          // 柔和提示音：低沉短促，不刺耳
          tone(c, 210, 0, 0.09, 0.06, 'sine');
          tone(c, 170, 0.085, 0.11, 0.05, 'sine');
        } else if (kind === 'done') {
          // 完成：温柔四连音 + 泛音尾韵
          var notes = [523.25, 659.25, 783.99, 1046.5];
          for (var m = 0; m < notes.length; m++) {
            tone(c, notes[m], m * 0.11, 0.34, m === 3 ? 0.085 : 0.07, m % 2 ? 'sine' : 'triangle');
            tone(c, notes[m] * 2, m * 0.11 + 0.01, 0.18, 0.02, 'sine');
          }
        } else if (kind === 'time') {
          tone(c, 330, 0, 0.2, 0.07, 'sawtooth');
          tone(c, 247, 0.2, 0.3, 0.07, 'sawtooth');
        }
      } catch (e) { /* ignore */ }
    }
  };
})(window);
