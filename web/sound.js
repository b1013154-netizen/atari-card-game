// サウンドマネージャ（UI再設計3 仕様5項）。
// web/sound/ に固定名のファイルがあれば再生し、無ければ無音で進む
// （404やデコード失敗は「その音は無い」として記録し、エラーにはしない）。
// 音源はユーザーが用意する前提で、このファイルは再生の仕組みだけを持つ。
//
// ファイル名（.mp3 が無ければ .ogg を探す）：
//   tap / draw / play / effect / declare / reach / turnend / win / lose
//   bgm-title / bgm-battle
// 自動再生ポリシー対策：AudioContext は初回のユーザー操作（pointerdown）で
// 生成・再開する。それまでは再生要求を捨てる（エラーにはしない）。
(function () {
  'use strict';

  var NAMES = ['tap', 'draw', 'play', 'effect', 'declare', 'reach',
    'turnend', 'win', 'lose', 'bgm-title', 'bgm-battle'];
  var BASE = 'sound/';

  var ctx = null;          // AudioContext（初回タップで生成）
  var master = null;       // GainNode（音量・ミュートの集約点）
  var buffers = {};        // name -> AudioBuffer
  var missing = {};        // name -> true（ファイルが無いことが判明した音）
  var loading = {};        // name -> true（読み込み中）
  var loadCallbacks = {};  // name -> [fn]（読み込みが決着した時にまとめて呼ぶ）
  var pendingPlayAt = {};  // name -> ctx.currentTime（初回再生の予約時刻）
  var volume = 0.8;
  var muted = false;
  var bgmName = null;      // 現在のBGM名
  var bgmSource = null;    // 再生中の BufferSource
  var bgmWanted = null;    // 再生したいBGM（バッファ到着後に開始する）

  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(ctx.destination);
    } catch (e) {
      ctx = null;
      return false;
    }
    // BGMが予約されていたら読み込みを開始する
    if (bgmWanted) loadBuffer(bgmWanted, function () { startBgmIfReady(); });
    return true;
  }

  function flushLoadCallbacks(name) {
    var cbs = loadCallbacks[name];
    delete loadCallbacks[name];
    if (cbs) cbs.forEach(function (fn) { fn(); });
  }

  function loadBuffer(name, done) {
    if (buffers[name] || missing[name]) {
      if (done) done();
      return;
    }
    // 読み込み中の場合はコールバックを積んでおき、決着した時に呼ぶ
    // （従来は読み込み中でも即座に呼ばれ、完了時の処理が漏れることがあった）
    if (done) (loadCallbacks[name] = loadCallbacks[name] || []).push(done);
    if (loading[name]) return;
    loading[name] = true;
    var tryExt = function (exts) {
      if (!exts.length) {
        missing[name] = true;
        delete loading[name];
        flushLoadCallbacks(name);
        return;
      }
      fetch(BASE + name + exts[0]).then(function (res) {
        if (!res.ok) throw new Error('not found');
        return res.arrayBuffer();
      }).then(function (ab) {
        return ctx.decodeAudioData(ab);
      }).then(function (buf) {
        buffers[name] = buf;
        delete loading[name];
        flushLoadCallbacks(name);
      }).catch(function () {
        tryExt(exts.slice(1));
      });
    };
    tryExt(['.mp3', '.ogg']);
  }

  function playBuffer(name, loop) {
    if (!ctx || !buffers[name]) return null;
    var src = ctx.createBufferSource();
    src.buffer = buffers[name];
    src.loop = !!loop;
    src.connect(master);
    src.start(0);
    return src;
  }

  // 効果音（ワンショット）。バッファがまだ無ければ読み込みを開始し、
  // 完了した時点で鳴らす（初回呼び出しでも無音にならない。D-04対応）。
  // ただし読み込みに時間がかかった古い要求（2秒超）は鳴らさない。
  function play(name) {
    if (!ctx) return;
    if (buffers[name]) {
      if (!muted) playBuffer(name, false);
      return;
    }
    if (missing[name]) return;
    if (muted) { loadBuffer(name, null); return; } // 読み込みだけ進める
    if (pendingPlayAt[name] == null) {
      pendingPlayAt[name] = ctx.currentTime;
      loadBuffer(name, function () {
        var at = pendingPlayAt[name];
        delete pendingPlayAt[name];
        if (at == null || muted) return;
        if (ctx.currentTime - at <= 2 && buffers[name]) playBuffer(name, false);
      });
    } else {
      pendingPlayAt[name] = ctx.currentTime; // 予約済みなら時刻だけ更新
    }
  }

  function startBgmIfReady() {
    if (!ctx || !bgmWanted) return;
    if (bgmName === bgmWanted && bgmSource) return;
    stopBgm();
    if (buffers[bgmWanted]) {
      bgmName = bgmWanted;
      bgmSource = playBuffer(bgmName, true);
    }
  }

  function stopBgm() {
    if (bgmSource) {
      try { bgmSource.stop(); } catch (e) { /* 停止済み */ }
      bgmSource = null;
    }
    bgmName = null;
  }

  // BGMの切り替え（null で停止）。同じ曲の指定は継続する。
  function bgm(name) {
    if (bgmWanted === name) { startBgmIfReady(); return; }
    bgmWanted = name;
    if (!name) { stopBgm(); return; }
    if (!ctx) return; // 初回タップ後に ensureCtx から開始される
    if (buffers[name]) startBgmIfReady();
    else if (!missing[name]) loadBuffer(name, function () { startBgmIfReady(); });
    else stopBgm();
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (master && ctx) master.gain.setValueAtTime(muted ? 0 : volume, ctx.currentTime);
  }
  function setMuted(m) {
    muted = !!m;
    if (master && ctx) master.gain.setValueAtTime(muted ? 0 : volume, ctx.currentTime);
  }

  // 初回のユーザー操作で AudioContext を初期化する（自動再生ポリシー）
  document.addEventListener('pointerdown', function () { ensureCtx(); }, false);

  window.AgariSound = {
    play: play,
    bgm: bgm,
    setVolume: setVolume,
    setMuted: setMuted,
    unlock: ensureCtx,
    // テスト・診断用
    _names: NAMES,
    _has: function (name) { return !!buffers[name]; },
    _missing: function (name) { return !!missing[name]; }
  };
})();
