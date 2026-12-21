// UI再設計3 #14 の回帰テスト：シンプル版の手札上限は16、上級版は14。
// 実行：node test/hand-limit.test.js
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/deck2.js');
require('../src/data/deck3.js');
require('../src/data/deck4.js');
require('../src/data/deck5.js');
require('../src/data/deck6.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
require('../src/engine/cpu.js');
var UI = require('../web/ui-core.js');

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
  console.log((cond ? '  OK  ' : '  NG  ') + label);
}
function expectRuleError(fn, label) {
  try {
    fn();
  } catch (e) {
    check(game.isRuleViolation(e), label + '（ルール違反として拒否）');
    return;
  }
  check(false, label + '（拒否されるべきだった）');
}
function setHandSize(state, p, n) {
  var hand = state.players[p].hand;
  while (hand.length > n) state.deck.push(hand.pop());
  while (hand.length < n) hand.push(state.deck.pop());
}
function startedMatch(mode, seed) {
  var st = game.createMatch({ mode: mode, choiceDraw: true, length: 'standard', deckId: 'deck1', seed: seed });
  game.startMatch(st);
  return st;
}

// ===== 上限値そのもの =====
check(game.handLimit(startedMatch('simple', 11)) === 16, 'handLimit: simple = 16');
check(game.handLimit(startedMatch('advanced', 12)) === 14, 'handLimit: advanced = 14');
check(game.MODES.simple.handLimit === 16 && game.MODES.advanced.handLimit === 14,
  'MODES: simple.handLimit=16 / advanced.handLimit=14');

// ===== シンプル版：16枚は捨てずに終われる／17枚は1枚捨てが必要 =====
(function () {
  var st = startedMatch('simple', 21);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var p = st.current;
  setHandSize(st, p, 16);
  game.applyAction(st, { type: 'endTurn', discards: [] });
  check(st.current === 1 - p, 'simple: 16枚でそのままターン終了できる');

  var st2 = startedMatch('simple', 22);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var p2 = st2.current;
  setHandSize(st2, p2, 17);
  expectRuleError(function () {
    game.applyAction(st2, { type: 'endTurn', discards: [] });
  }, 'simple: 17枚で捨てずに終了');
  game.applyAction(st2, { type: 'endTurn', discards: [st2.players[p2].hand[0]] });
  check(st2.players[p2].hand.length === 16, 'simple: 1枚捨てて16枚で終了できる');
})();

// ===== 上級版：従来通り14／15 =====
(function () {
  var st = startedMatch('advanced', 23);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var p = st.current;
  setHandSize(st, p, 14);
  game.applyAction(st, { type: 'endTurn', discards: [] });
  check(st.current === 1 - p, 'advanced: 14枚でそのままターン終了できる');

  var st2 = startedMatch('advanced', 24);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var p2 = st2.current;
  setHandSize(st2, p2, 15);
  expectRuleError(function () {
    game.applyAction(st2, { type: 'endTurn', discards: [] });
  }, 'advanced: 15枚で捨てずに終了');
})();

// ===== UI層の requiredDiscards / handLimit もモードに追随する =====
(function () {
  var sSimple = UI.createSession({ mode: 'simple', deckId: 'deck1', length: 'standard', choiceDraw: true, cpuLevel: 'normal', seed: 31 });
  UI.startMatch(sSimple);
  check(UI.handLimit(sSimple.state) === 16, 'ui-core: simple の上限表示は16');
  var sAdv = UI.createSession({ mode: 'advanced', deckId: 'deck1', length: 'standard', choiceDraw: true, cpuLevel: 'normal', seed: 32 });
  UI.startMatch(sAdv);
  check(UI.handLimit(sAdv.state) === 14, 'ui-core: advanced の上限表示は14');
})();

// ===== CPUターンの段階再生（UI再設計3 #6 の土台） =====
// プレビュー実行で得た最終状態が、従来の一括実行（runCpuTurn）と
// 完全に一致すること（決定的再現の確認）。ステップは成功アクション単位。
(function () {
  function cpuTurnPair(seed) {
    var mk = function () {
      var s = UI.createSession({ mode: 'simple', deckId: 'deck1', length: 'standard', choiceDraw: true, cpuLevel: 'normal', seed: seed });
      UI.startMatch(s);
      // プレイヤー側のターンを素通しして CPU のターンまで進める
      var st = s.state;
      var runner = UI.startAction(s, { type: 'draw', choice: 'deck' });
      UI.stepAction(s, runner);
      var r2 = UI.startAction(s, { type: 'endTurn', discards: [] });
      UI.stepAction(s, r2);
      return s;
    };
    var a = mk();
    var b = mk();
    UI.runCpuTurn(a);
    var playback = UI.beginCpuTurnPlayback(b);
    check(!!playback, 'playback: プレビューが生成できる (seed ' + seed + ')');
    if (!playback) return;
    check(playback.steps.length >= 2, 'playback: ドローとターン終了を含む複数ステップ (seed ' + seed + ', steps=' + playback.steps.length + ')');
    check(playback.steps[0].action.type === 'draw', 'playback: 最初のステップはドロー');
    check(playback.steps[playback.steps.length - 1].action.type === 'endTurn', 'playback: 最後のステップはターン終了');
    for (var i = 0; i < playback.steps.length; i++) {
      UI.commitCpuStep(b, playback, i);
    }
    var canon = function (v) {
      if (Array.isArray(v)) return v.map(canon);
      if (v && typeof v === 'object') {
        var o = {};
        Object.keys(v).sort().forEach(function (k) {
          if (k === 'deckData') return;
          o[k] = canon(v[k]);
        });
        return o;
      }
      return v;
    };
    var ja = JSON.stringify(canon(a.state));
    var jb = JSON.stringify(canon(b.state));
    check(ja === jb, 'playback: 段階再生の最終状態が一括実行と一致する (seed ' + seed + ')');
    // 確定後の cpuDecide が新しい状態で作り直されていること
    check(typeof b.cpuDecide === 'function', 'playback: cpuDecide が再生成される');
  }
  cpuTurnPair(41);
  cpuTurnPair(42);
  cpuTurnPair(43);
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
}
console.log('all hand-limit / cpu-playback checks OK');
