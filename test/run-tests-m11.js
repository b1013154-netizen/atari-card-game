// M1.1 前半の修正検証スクリプト（Node.js）。
// 実行：node test/run-tests-m11.js
// 対象：H-01（2枚捨ての重複抽選）／H-03（スペシャル配布の検証）／
//       H-05（選択コールバックの検証）／H-08（結界×渋滞）／
//       M-05（入力検証）／M-06（例外の区別）／
//       L-01（ラウンド開始時の cards 初期化）／L-02（シード0と1）／L-03（停電の区分）
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
var specialsData = require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');
var R = globalThis.Agari.rng;

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
}
function expectRuleError(fn, label) {
  try {
    fn();
  } catch (e) {
    if (!game.isRuleViolation(e)) failures.push(label + ': threw non-rule error: ' + e.message);
    return;
  }
  failures.push(label + ': did not throw');
}
function expectThrow(fn, label) {
  try { fn(); } catch (e) { return; }
  failures.push(label + ': did not throw');
}
function snapshot(state) { return JSON.stringify(state); }

// 指定した名前のカードインスタンスを、どこかのゾーンから player の手札へ移す
function giveCard(state, p, name) {
  var zones = [state.deck, state.players[1 - p].hand, state.discardPile, state.players[p].hand];
  for (var z = 0; z < zones.length; z++) {
    var arr = zones[z];
    for (var i = 0; i < arr.length; i++) {
      if (state.cards[arr[i]] === name) {
        var id = arr.splice(i, 1)[0];
        state.players[p].hand.push(id);
        return id;
      }
    }
  }
  throw new Error('card not found: ' + name);
}
function setHandSize(state, p, n) {
  var hand = state.players[p].hand;
  while (hand.length > n) state.deck.push(hand.pop());
  while (hand.length < n) hand.push(state.deck.pop());
}
function freshMatch(extra) {
  // M1.3：開始順序の分離（Q-22）に追随し、対戦開始まで進めた状態を返す
  var st = game.createMatch(Object.assign(
    { mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 42 }, extra || {}));
  game.startMatch(st);
  return st;
}

// ===== H-03：スペシャル配布の検証 =====
console.log('=== H-03 specials distribution validation ===');
(function () {
  var simpleIds = specialsData.simplePool.map(function (s) { return s.id; });
  var allIds = specialsData.all.map(function (s) { return s.id; });

  // ランダム配布は常に「5枚・重複なし・候補内」
  for (var seed = 1; seed <= 30; seed++) {
    [['simple', simpleIds], ['advanced', allIds]].forEach(function (pair) {
      var st = game.createMatch({ mode: pair[0], choiceDraw: true, length: 'standard', deckId: 'deck1', seed: seed });
      st.players.forEach(function (pl, pi) {
        var ids = pl.specials.map(function (s) { return s.id; });
        check(ids.length === 5, 'H-03 seed' + seed + ' ' + pair[0] + ' P' + pi + ': not 5 specials');
        check(new Set(ids).size === 5, 'H-03 seed' + seed + ' ' + pair[0] + ' P' + pi + ': duplicate specials');
        ids.forEach(function (id) {
          check(pair[1].indexOf(id) >= 0, 'H-03 seed' + seed + ' ' + pair[0] + ' P' + pi + ': ' + id + ' outside pool');
        });
      });
    });
  }

  // 開始APIでの外部指定は禁止
  expectRuleError(function () {
    game.createMatch({ mode: 'advanced', deckId: 'deck1', seed: 1, specials: { 0: allIds.slice(0, 5) } });
  }, 'H-03 createMatch with config.specials');

  // setSpecials の正常系
  var ok = game.createMatch({ mode: 'advanced', deckId: 'deck1', seed: 3 });
  var want = ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'nozoki'];
  game.setSpecials(ok, { 0: want });
  check(JSON.stringify(ok.players[0].specials.map(function (s) { return s.id; })) === JSON.stringify(want),
    'H-03 setSpecials valid selection not applied');

  // setSpecials の異常系：例外＋状態不変
  var invalidCases = [
    ['4 cards', ['kekkai', 'hayaoki', 'higasa', 'tatsumaki']],
    ['6 cards', ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'nozoki', 'okawari']],
    ['duplicate', ['kekkai', 'kekkai', 'higasa', 'tatsumaki', 'nozoki']],
    ['unknown id', ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'no-such-id']],
    ['not an array', 'kekkai']
  ];
  invalidCases.forEach(function (c) {
    var st = game.createMatch({ mode: 'advanced', deckId: 'deck1', seed: 5 });
    var before = snapshot(st);
    expectRuleError(function () { game.setSpecials(st, { 0: c[1] }); }, 'H-03 setSpecials ' + c[0]);
    check(snapshot(st) === before, 'H-03 setSpecials ' + c[0] + ': state changed on invalid input');
  });

  // シンプル版では候補外（simple:false）のスペシャルを配れない
  var stS = freshMatch();
  var beforeS = snapshot(stS);
  expectRuleError(function () {
    game.setSpecials(stS, { 0: ['kekkai', 'higasa', 'tatsumaki', 'nozoki', 'okawari'] });
  }, 'H-03 simple mode pool restriction');
  check(snapshot(stS) === beforeS, 'H-03 simple mode: state changed on invalid input');
})();

// ===== M-05：マッチ生成の入力検証 =====
console.log('=== M-05 createMatch input validation ===');
(function () {
  [0, -1, 2.5, NaN, '3', 100].forEach(function (r) {
    expectRuleError(function () {
      game.createMatch({ mode: 'simple', deckId: 'deck1', seed: 1, rounds: r });
    }, 'M-05 rounds=' + String(r));
  });
  expectRuleError(function () {
    game.createMatch({ mode: 'advanced', deckId: 'deck1', seed: 1, length: 'quick' });
  }, 'M-05 advanced + quick');
  expectRuleError(function () {
    game.createMatch({ mode: 'simple', deckId: 'deck1', seed: 1, length: 'long' });
  }, 'M-05 unknown length');
  var q = game.createMatch({ mode: 'simple', deckId: 'deck1', seed: 1, length: 'quick' });
  check(q.config.roundsTotal === 1, 'M-05 simple + quick should be 1 round, got ' + q.config.roundsTotal);
  // 任意ラウンド数はテスト専用APIに分離された（R-09／Q-17）
  var c = game.createMatchForTest({ mode: 'advanced', deckId: 'deck1', seed: 1, rounds: 2 });
  check(c.config.roundsTotal === 2, 'M-05 explicit rounds=2 not applied');
  expectRuleError(function () {
    game.createMatch({ mode: 'advanced', deckId: 'deck1', seed: 1, rounds: 2 });
  }, 'R-09 product createMatch must reject rounds');
})();

// ===== H-05：選択コールバックの検証 =====
console.log('=== H-05 selection validation ===');
(function () {
  var V = game.validateSelection;
  check(JSON.stringify(V(['a', 'b'], ['a', 'b', 'c'], 2)) === '["a","b"]', 'H-05 validateSelection valid case');
  expectRuleError(function () { V('a', ['a'], 1); }, 'H-05 validateSelection non-array');
  expectRuleError(function () { V([], ['a'], 1); }, 'H-05 validateSelection empty (count short)');
  expectRuleError(function () { V(['a', 'b'], ['a', 'b'], 1); }, 'H-05 validateSelection too many');
  expectRuleError(function () { V(['a', 'a'], ['a', 'b'], 2); }, 'H-05 validateSelection duplicate');
  expectRuleError(function () { V(['x'], ['a', 'b'], 1); }, 'H-05 validateSelection outside candidates');

  // 不正な victimDiscard（空配列）：相手の手札は1枚も減らない
  var st = freshMatch({ seed: 11 });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var ballId = giveCard(st, st.current, 'ボウリング球');
  var targetHandBefore = st.players[1].hand.slice();
  var discardBefore = st.discardPile.length;
  var badDecide = function (player, query) {
    if (query.kind === 'victimDiscard') return []; // 捨てずに済まそうとする不正な選択
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st, { type: 'cardEffect', cardId: ballId }, badDecide);
  }, 'H-05 victimDiscard empty selection');
  check(JSON.stringify(st.players[1].hand) === JSON.stringify(targetHandBefore),
    'H-05 victimDiscard: target hand changed on invalid selection');
  // R-03（アクションの原子性）：不正な選択ではコストのカードも含めて
  // アクション前の状態に戻る（旧期待値「コストだけ捨てられる」は R-03 で置き換え）
  check(st.discardPile.length === discardBefore,
    'H-05 victimDiscard: discard pile should be fully rolled back on invalid selection');
  check(st.players[st.current].hand.indexOf(ballId) >= 0,
    'H-05 victimDiscard: cost card should be back in hand after rollback');

  // 不正な discardFromHand（空配列）：アクション全体が巻き戻る（R-03）
  var st2 = freshMatch({ seed: 12 });
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var gohanId = giveCard(st2, st2.current, 'ご飯');
  var handBefore2 = st2.players[0].hand.length;
  var discardBefore2 = st2.discardPile.length;
  var badDecide2 = function (player, query) {
    if (query.kind === 'discardFromHand') return [];
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st2, { type: 'cardEffect', cardId: gohanId }, badDecide2);
  }, 'H-05 discardFromHand empty selection');
  // R-03：不正な選択ではドローもコスト消費も巻き戻り、手札・捨て札は不変
  check(st2.discardPile.length === discardBefore2,
    'H-05 discardFromHand: discard pile should be fully rolled back on invalid selection');
  check(st2.players[0].hand.length === handBefore2,
    'H-05 discardFromHand: hand should be unchanged after rollback');

  // フェイズ違反・不正なターン終了では状態が変わらない
  var st3 = freshMatch({ seed: 13 });
  var snap3 = snapshot(st3);
  expectRuleError(function () {
    game.applyAction(st3, { type: 'declare', patternId: 'washoku', cardIds: [] });
  }, 'H-05 declare in draw phase');
  check(snapshot(st3) === snap3, 'H-05 declare in draw phase: state changed');
  expectRuleError(function () {
    game.applyAction(st3, { type: 'endTurn', discards: [] });
  }, 'H-05 endTurn in draw phase');
  check(snapshot(st3) === snap3, 'H-05 endTurn in draw phase: state changed');
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  var snap3b = snapshot(st3);
  expectRuleError(function () {
    game.applyAction(st3, { type: 'endTurn', discards: ['no-such-instance'] });
  }, 'H-05 endTurn with bogus discard');
  check(snapshot(st3) === snap3b, 'H-05 endTurn bogus discard: state changed');
})();

// ===== H-01：妨害（ランダム2枚捨て）の重複抽選 =====
console.log('=== H-01 discardOpponentRandom x2 ===');
(function () {
  function disruptionRun(seed, targetCount) {
    var st = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: seed });
    game.startMatch(st);
    game.applyAction(st, { type: 'draw', choice: 'deck' });
    var actor = st.current;
    var target = 1 - actor;
    var grassId = giveCard(st, actor, '草'); // 妨害・強：ランダム2枚
    setHandSize(st, target, targetCount);
    var before = st.players[target].hand.slice();
    var discardBefore = st.discardPile.length;
    game.applyAction(st, { type: 'cardEffect', cardId: grassId });
    var expected = Math.min(2, targetCount);
    var discarded = before.filter(function (id) { return st.players[target].hand.indexOf(id) < 0; });
    check(st.players[target].hand.length === targetCount - expected,
      'H-01 seed' + seed + ' target' + targetCount + ': hand ' + st.players[target].hand.length +
      ' != ' + (targetCount - expected));
    check(discarded.length === expected && new Set(discarded).size === expected,
      'H-01 seed' + seed + ' target' + targetCount + ': discarded ' + JSON.stringify(discarded) + ' (dup or short)');
    check(st.discardPile.length === discardBefore + 1 + expected,
      'H-01 seed' + seed + ' target' + targetCount + ': discard pile size mismatch');
  }
  for (var seed = 1; seed <= 60; seed++) disruptionRun(seed, 7);
  disruptionRun(101, 0);
  disruptionRun(102, 1);
  disruptionRun(103, 2);
  disruptionRun(104, 3);
})();

// ===== H-08：結界が有効なら渋滞（スペシャル使用禁止）は適用されない =====
console.log('=== H-08 barrier vs blockSpecialOpponent ===');
(function () {
  function setup(seed) {
    var st = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: seed });
    game.setSpecials(st, {
      0: ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'nozoki'],
      1: ['jutai', 'yoroi', 'migawari', 'kagitsuki', 'hokensho']
    });
    game.startMatch(st);
    return st;
  }
  // 結界あり：渋滞は不発（使用自体は消費される）
  var st = setup(21);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'kekkai' });
  check(game.barrierActive(st, 0), 'H-08 barrier should be active after kekkai');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'jutai' });
  check(st.players[0].blockSpecialNextTurn === false,
    'H-08 jutai applied despite barrier');
  check(st.players[1].specials.filter(function (s) { return s.id === 'jutai'; })[0].used === true,
    'H-08 jutai should still be consumed');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  // 次の自分のターンでスペシャルが使えること
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'hayaoki' });

  // 対照：結界なしでは渋滞が適用される
  var st2 = setup(22);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  game.applyAction(st2, { type: 'special', specialId: 'higasa' });
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  game.applyAction(st2, { type: 'special', specialId: 'jutai' });
  check(st2.players[0].blockSpecialNextTurn === true,
    'H-08 control: jutai should apply without barrier');
})();

// ===== L-02／乱数の決定性 =====
console.log('=== L-02 rng seeds / determinism ===');
(function () {
  function series(seed, n) {
    var rng = R.createRng(seed);
    var out = [];
    for (var i = 0; i < n; i++) out.push(R.next(rng));
    return out;
  }
  check(JSON.stringify(series(0, 50)) !== JSON.stringify(series(1, 50)),
    'L-02 seed 0 and seed 1 produce the same series');
  check(JSON.stringify(series(0, 50)) === JSON.stringify(series(0, 50)),
    'L-02 seed 0 is not deterministic');
  check(JSON.stringify(series(7, 50)) === JSON.stringify(series(7, 50)),
    'L-02 seed 7 is not deterministic');

  // 同一シード・同一条件のマッチ生成は同一結果
  function fingerprint(seed) {
    var st = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: seed });
    game.startMatch(st);
    return JSON.stringify({
      deck: st.deck,
      h0: st.players[0].hand, h1: st.players[1].hand,
      s0: st.players[0].specials, s1: st.players[1].specials
    });
  }
  check(fingerprint(99) === fingerprint(99), 'determinism: same seed, different match setup');
  check(fingerprint(99) !== fingerprint(100), 'determinism: different seeds, same match setup');
})();

// ===== L-01：ラウンド開始時に cards が初期化される =====
console.log('=== L-01 cards reset on round start ===');
(function () {
  var st = game.createMatchForTest({ mode: 'simple', choiceDraw: true, deckId: 'deck1', seed: 31, rounds: 2 });
  game.startMatch(st);
  var decide = cpu.makeDecide(st, ['normal', 'normal']);
  var guard = 0;
  while (st.phase !== 'roundEnd' && guard++ < 5000) cpu.takeTurn(st, ['normal', 'normal'], decide);
  check(st.phase === 'roundEnd', 'L-01 setup: round 1 did not end');
  game.nextRound(st);
  check(Object.keys(st.cards).length === st.totalInstances,
    'L-01 cards accumulated across rounds: ' + Object.keys(st.cards).length + ' keys vs ' + st.totalInstances + ' instances');
  var allKnown = st.deck.concat(st.players[0].hand, st.players[1].hand)
    .every(function (id) { return typeof st.cards[id] === 'string'; });
  check(allKnown, 'L-01 some live instance missing from cards after round start');
})();

// ===== M-06：ルール違反とプログラム障害の区別 =====
console.log('=== M-06 rule violation vs program error ===');
(function () {
  // エンジンのルール違反は RuleError、設定ミス等の障害は通常の Error
  var st = freshMatch({ seed: 41 });
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'okawari' });
  }, 'M-06 phase violation should be a rule error');
  try {
    game.createMatch({ mode: 'simple', deckId: 'no-such-deck', seed: 1 });
    failures.push('M-06 unknown deck did not throw');
  } catch (e) {
    check(!game.isRuleViolation(e), 'M-06 unknown deck should NOT be a rule error');
  }

  // CPU：プログラム障害は握りつぶさずに伝播する
  var origApply = game.applyAction;
  try {
    game.applyAction = function (state, action, decide) {
      if (action.type === 'special') throw new Error('boom-program');
      return origApply(state, action, decide);
    };
    var stP = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 43 });
    game.setSpecials(stP, {
      0: ['pointcard', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
      1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
    });
    game.startMatch(stP);
    var propagated = null;
    try {
      cpu.takeTurn(stP, ['normal', 'normal'], cpu.makeDecide(stP, ['normal', 'normal']));
    } catch (e) { propagated = e; }
    check(propagated && propagated.message === 'boom-program' && !game.isRuleViolation(propagated),
      'M-06 program error inside CPU turn was swallowed');

    // CPU：ルール違反は従来通り握ってターンを続行する
    game.applyAction = function (state, action, decide) {
      if (action.type === 'special') {
        var re = new Error('simulated rule rejection');
        re.ruleViolation = true;
        throw re;
      }
      return origApply(state, action, decide);
    };
    var stR = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 44 });
    game.setSpecials(stR, {
      0: ['pointcard', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
      1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
    });
    game.startMatch(stR);
    var currentBefore = stR.current;
    cpu.takeTurn(stR, ['normal', 'normal'], cpu.makeDecide(stR, ['normal', 'normal']));
    check(stR.current !== currentBefore || stR.phase === 'roundEnd' || stR.phase === 'matchEnd',
      'M-06 rule violation inside CPU turn should be swallowed and the turn should finish');
  } finally {
    game.applyAction = origApply;
  }
})();

// ===== L-03：停電の強さ区分 =====
console.log('=== L-03 teiden strength ===');
(function () {
  check(specialsData.byId.teiden.strength === 'mid',
    'L-03 teiden strength should be mid (same form as otoshiana), got ' + specialsData.byId.teiden.strength);
  check(specialsData.byId.teiden.effect.type === specialsData.byId.otoshiana.effect.type &&
    specialsData.byId.teiden.effect.n === specialsData.byId.otoshiana.effect.n,
    'L-03 teiden effect form differs from otoshiana');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 40).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all M1.1 checks OK');
}
