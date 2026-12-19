// 決定的乱数（mulberry32）。状態は { s: uint32 } のプレーンオブジェクトで保持し、
// ゲーム状態と一緒にシリアライズできるようにする（仕様v1 第10項：乱数シード管理）。
(function (root) {
  'use strict';

  function createRng(seed) {
    return { s: (seed >>> 0) || 1 };
  }

  // 0 <= x < 1 の小数を返し、状態を進める
  function next(rng) {
    rng.s = (rng.s + 0x6D2B79F5) >>> 0;
    var t = rng.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function nextInt(rng, n) {
    return Math.floor(next(rng) * n);
  }

  function pick(rng, arr) {
    return arr[nextInt(rng, arr.length)];
  }

  // Fisher-Yates（新しい配列を返す）
  function shuffle(rng, arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = nextInt(rng, i + 1);
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  var api = { createRng: createRng, next: next, nextInt: nextInt, pick: pick, shuffle: shuffle };
  root.Agari = root.Agari || {};
  root.Agari.rng = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
