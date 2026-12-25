// M1.1 後半の検証スクリプト（Node.js）。
// 実行：node test/run-tests-m12.js
// 対象：2026-12-19 のユーザー決定（GPT推奨の全面採用）にもとづく実装。
//   同一パターン1ラウンド1回／使用済みカードの再利用不可（H-02）／上がり優先／
//   シールドでのドロー妨害防御／選択ドローの制限／途中点の計算順／
//   保険証の再設計／ペット大集合9種／サーチ上10枚制限（宅配便・召喚陣）／
//   相手ターン中の手札整理（H-04）／完成可否3段階／中ドローの変更／
//   延長戦は1ラウンド1回／H-06（物まね芸人）／H-07（防御の選択）／
//   M-02（大食い選手権）／M-03（対象なし使用不可）／C-01（listLegalDeclarations）
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
var specialsData = require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');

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
    { mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 42 }, extra || {}));
  game.startMatch(st);
  return st;
}
function passTurn(state) {
  game.applyAction(state, { type: 'draw', choice: 'deck' });
  game.applyAction(state, { type: 'endTurn', discards: [] });
}
// 上限超過分を自動で捨ててターン終了する
function endTurnAuto(state) {
  var pl = state.players[state.current];
  var excess = Math.max(0, pl.hand.length - game.handLimit(state));
  game.applyAction(state, { type: 'endTurn', discards: pl.hand.slice(0, excess) });
}
function declarePattern(state, p, patternId) {
  var ids = game.findDeclaration(state, p, patternId);
  if (!ids) throw new Error('no declaration available for ' + patternId);
  game.applyAction(state, { type: 'declare', patternId: patternId, cardIds: ids });
  return ids;
}
function moveAllInstancesToDiscard(state, name) {
  var zones = [state.deck, state.players[0].hand, state.players[1].hand];
  zones.forEach(function (arr) {
    for (var i = arr.length - 1; i >= 0; i--) {
      if (state.cards[arr[i]] === name) state.discardPile.push(arr.splice(i, 1)[0]);
    }
  });
}

// ===== 山札構成（61種・127枚・コピー数） =====
console.log('=== deck composition ===');
(function () {
  var st = freshMatch();
  var counts = {};
  var total = 0;
  st.deck.concat(st.players[0].hand, st.players[1].hand).forEach(function (id) {
    counts[st.cards[id]] = (counts[st.cards[id]] || 0) + 1;
    total++;
  });
  check(total === 127, 'deck total should be 127, got ' + total);
  check(Object.keys(counts).length === 61, 'distinct card names should be 61, got ' + Object.keys(counts).length);
  var membership = {};
  st.deckData.patterns.forEach(function (pat) {
    pat.cards.forEach(function (nm) { membership[nm] = (membership[nm] || 0) + 1; });
  });
  Object.keys(counts).forEach(function (nm) {
    var expected = (membership[nm] || 0) >= 2 ? 3 : 2;
    check(counts[nm] === expected, 'copies of ' + nm + ' should be ' + expected + ', got ' + counts[nm]);
  });
  ['ご飯', '犬', '雨', 'ケーキ', 'プレゼント'].forEach(function (nm) {
    check(counts[nm] === 3, 'shared card ' + nm + ' should have 3 copies');
  });
})();

// ===== 手札上限（上級14/15枚・シンプル大量ドロー・相手ターン中の増加と整理） =====
console.log('=== hand limit ===');
(function () {
  // 14枚ではそのままターン終了できる／15枚では捨てないと終了できない
  var st = freshMatch({ seed: 51 });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  setHandSize(st, st.current, 14);
  game.applyAction(st, { type: 'endTurn', discards: [] });

  var st2 = freshMatch({ seed: 52 });
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var p2 = st2.current;
  setHandSize(st2, p2, 15);
  expectRuleError(function () {
    game.applyAction(st2, { type: 'endTurn', discards: [] });
  }, 'hand limit: endTurn at 15 without discards');
  game.applyAction(st2, { type: 'endTurn', discards: [st2.players[p2].hand[0]] });
  check(st2.players[p2].hand.length === 14, 'hand limit: should be 14 after discarding 1');

  // 大量ドローで上限を超えたらターン終了時に整理が必要
  // （UI再設計3 #14：シンプル版の上限は16に変更。15枚では収まるため、
  //   超過ケースは 15＋おかわり(+2)＝17枚で作る）
  var st3 = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 53 });
  game.setSpecials(st3, {
    0: ['okawari', 'higasa', 'tatsumaki', 'nozoki', 'kinko'],
    1: ['okawari', 'higasa', 'tatsumaki', 'nozoki', 'kinko']
  });
  game.startMatch(st3);
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  var p3 = st3.current;
  setHandSize(st3, p3, 15);
  game.applyAction(st3, { type: 'special', specialId: 'okawari' }); // +2 → 17枚
  check(st3.players[p3].hand.length === 17, 'bulk draw: hand should be 17 mid-turn, got ' + st3.players[p3].hand.length);
  expectRuleError(function () {
    game.applyAction(st3, { type: 'endTurn', discards: [] });
  }, 'bulk draw: endTurn at 17 without discards (simple limit 16)');
  game.applyAction(st3, { type: 'endTurn', discards: [st3.players[p3].hand[0]] });

  // H-04：相手ターン中に増えた相手の手札は、効果解決直後に整理される（回転寿司）
  var st4 = freshMatch({ seed: 54 });
  game.setSpecials(st4, {
    0: ['kaitenzushi', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  game.applyAction(st4, { type: 'draw', choice: 'deck' });
  var actor = st4.current, target = 1 - actor;
  setHandSize(st4, target, 14);
  var discardBefore = st4.discardPile.length;
  game.applyAction(st4, { type: 'special', specialId: 'kaitenzushi' });
  check(st4.players[target].hand.length === 14,
    'H-04: opponent hand should be settled back to 14, got ' + st4.players[target].hand.length);
  check(st4.discardPile.length === discardBefore + 1,
    'H-04: exactly the excess 1 card should be discarded');
})();

// ===== 完成宣言（同一インスタンス二重指定・同一パターン2回目・3つ目で即終了） =====
console.log('=== declarations ===');
(function () {
  // 同一インスタンスの二重指定は拒否
  var st = freshMatch({ seed: 61 });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var p = st.current;
  var g = giveCard(st, p, 'ご飯');
  var m = giveCard(st, p, '味噌汁');
  giveCard(st, p, '焼き魚');
  expectRuleError(function () {
    game.applyAction(st, { type: 'declare', patternId: 'washoku', cardIds: [g, g, m] });
  }, 'declare: same instance twice');

  // 3つの異なるパターンを完成させると、その場でラウンドが終わる（上がり）
  var st2 = game.createMatchForTest({ mode: 'advanced', choiceDraw: true, deckId: 'deck1', seed: 62, rounds: 2 });
  game.startMatch(st2);
  var me = st2.current;
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st2, me, nm); });
  declarePattern(st2, me, 'washoku');
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  passTurn(st2);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  ['歯ブラシ', '歯みがき粉', 'コップ'].forEach(function (nm) { giveCard(st2, me, nm); });
  declarePattern(st2, me, 'teeth');
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  passTurn(st2);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  ['鉛筆', '消しゴム'].forEach(function (nm) { giveCard(st2, me, nm); });
  declarePattern(st2, me, 'stationery');
  check(st2.phase === 'roundEnd', 'agari: round should end immediately on 3rd pattern, phase=' + st2.phase);
  check(st2.roundResult && st2.roundResult.agariPlayer === me, 'agari: agariPlayer mismatch');
  check(st2.players[me].completed.length === 3, 'agari: completed should be 3');

  // 同一パターンの2回目は拒否される／完了済みは完成可能として表示されない
  var st3 = freshMatch({ seed: 63 });
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  var p3 = st3.current;
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st3, p3, nm); });
  declarePattern(st3, p3, 'washoku');
  game.applyAction(st3, { type: 'endTurn', discards: [] });
  passTurn(st3);
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st3, p3, nm); });
  check(game.findDeclaration(st3, p3, 'washoku') === null,
    'declare: findDeclaration should be null for an already-completed pattern');
  var stW = game.patternStatus(st3, p3).filter(function (s) { return s.patternId === 'washoku'; })[0];
  // R-12：完成済みパターンは「完成不可」ではなく「完成済み」に分類する
  check(stW.completable === false && stW.availability === 'completed',
    'declare: completed pattern should show as completed, got ' + stW.availability);
  var idsW = ['ご飯', '味噌汁', '焼き魚'].map(function (nm) {
    return st3.players[p3].hand.filter(function (id) { return st3.cards[id] === nm; })[0];
  });
  expectRuleError(function () {
    game.applyAction(st3, { type: 'declare', patternId: 'washoku', cardIds: idsW });
  }, 'declare: same pattern twice in one round');
})();

// ===== カード再利用（H-02：使用済みカードの回収後の再充当・再発動の拒否） =====
console.log('=== card reuse (H-02) ===');
(function () {
  // 効果で使ったカードを回収しても、宣言にも効果の再発動にも使えない
  var st = freshMatch({ seed: 71 });
  game.setSpecials(st, {
    0: ['timemachine', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var jagaimo = giveCard(st, me, 'じゃがいも');
  game.applyAction(st, { type: 'cardEffect', cardId: jagaimo }); // 純増ドロー2枚
  check(st.players[me].effectUsedIds.indexOf(jagaimo) >= 0, 'H-02: effect use not recorded');
  check(st.discardPile.indexOf(jagaimo) >= 0, 'H-02: used card should be in discard');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  passTurn(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var decideRecover = function (player, query) {
    if (query.kind === 'pickFromDiscard') return jagaimo;
    if (query.kind === 'discardFromHand' || query.kind === 'victimDiscard') {
      return st.players[player].hand.slice(0, query.count);
    }
    return null;
  };
  game.applyAction(st, { type: 'special', specialId: 'timemachine' }, decideRecover);
  check(st.players[me].hand.indexOf(jagaimo) >= 0, 'H-02: recovered card should be back in hand');
  ['ご飯', 'カレールー', '玉ねぎ', 'にんじん'].forEach(function (nm) { giveCard(st, me, nm); });
  // 名前ごとにちょうど1枚ずつ（じゃがいもは回収した使用済みインスタンスを指定する）
  var curryIds = [jagaimo].concat(['ご飯', 'カレールー', '玉ねぎ', 'にんじん'].map(function (nm) {
    return st.players[me].hand.filter(function (id) { return st.cards[id] === nm; })[0];
  }));
  expectRuleError(function () {
    game.applyAction(st, { type: 'declare', patternId: 'curry', cardIds: curryIds });
  }, 'H-02: declaration using an effect-used instance');
  endTurnAuto(st);
  passTurn(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  expectRuleError(function () {
    game.applyAction(st, { type: 'cardEffect', cardId: jagaimo });
  }, 'H-02: re-using the effect of a recovered effect-used instance');

  // 完成に使ったカードを回収しても、別パターンへ再充当できない（別のインスタンスなら可）
  var st2 = freshMatch({ seed: 72 });
  game.setSpecials(st2, {
    0: ['timemachine', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me2 = st2.current;
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st2, me2, nm); });
  var usedIds = declarePattern(st2, me2, 'washoku');
  var gohanUsed = usedIds.filter(function (id) { return st2.cards[id] === 'ご飯'; })[0];
  check(st2.players[me2].completedCardIds.indexOf(gohanUsed) >= 0, 'H-02: completion use not recorded');
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  passTurn(st2);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var decideRecover2 = function (player, query) {
    if (query.kind === 'pickFromDiscard') return gohanUsed;
    if (query.kind === 'discardFromHand' || query.kind === 'victimDiscard') {
      return st2.players[player].hand.slice(0, query.count);
    }
    return null;
  };
  game.applyAction(st2, { type: 'special', specialId: 'timemachine' }, decideRecover2);
  check(st2.players[me2].hand.indexOf(gohanUsed) >= 0, 'H-02: completed card should be back in hand');
  ['カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'].forEach(function (nm) { giveCard(st2, me2, nm); });
  var others = ['カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'].map(function (nm) {
    return st2.players[me2].hand.filter(function (id) { return st2.cards[id] === nm; })[0];
  });
  expectRuleError(function () {
    game.applyAction(st2, { type: 'declare', patternId: 'curry', cardIds: [gohanUsed].concat(others) });
  }, 'H-02: re-allocating a completed card instance to another pattern');
  var gohanFresh = giveCard(st2, me2, 'ご飯');
  check(gohanFresh !== gohanUsed, 'H-02: setup should give a different rice instance');
  game.applyAction(st2, { type: 'declare', patternId: 'curry', cardIds: [gohanFresh].concat(others) });
  check(st2.players[me2].completed.some(function (r) { return r.patternId === 'curry'; }),
    'H-02: declaration with a fresh instance should succeed');
})();

// ===== モード差（シンプル版で無効なカード効果の拒否／置き換え効果） =====
console.log('=== mode differences ===');
(function () {
  var stS = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 81 });
  game.startMatch(stS);
  game.applyAction(stS, { type: 'draw', choice: 'deck' });
  var neko = giveCard(stS, stS.current, '猫'); // シンプル版では効果なし
  expectRuleError(function () {
    game.applyAction(stS, { type: 'cardEffect', cardId: neko });
  }, 'mode: simple mode should reject a null-simple card effect');

  var stA = freshMatch({ seed: 81 });
  game.applyAction(stA, { type: 'draw', choice: 'deck' });
  var neko2 = giveCard(stA, stA.current, '猫');
  game.applyAction(stA, { type: 'cardEffect', cardId: neko2 }); // 上級版では使える

  // シンプル版の妨害・強は「ランダム1枚」に置き換わる
  var stS2 = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 82 });
  game.startMatch(stS2);
  game.applyAction(stS2, { type: 'draw', choice: 'deck' });
  var actor = stS2.current, target = 1 - actor;
  var kusa = giveCard(stS2, actor, '草');
  var before = stS2.players[target].hand.length;
  game.applyAction(stS2, { type: 'cardEffect', cardId: kusa });
  check(stS2.players[target].hand.length === before - 1,
    'mode: simple-mode strong disruption should discard exactly 1, got ' + (before - stS2.players[target].hand.length));
})();

// ===== スペシャル使用（再使用不可・次ラウンドへの持ち越し） =====
console.log('=== specials usage ===');
(function () {
  var st = game.createMatchForTest({ mode: 'simple', choiceDraw: true, deckId: 'deck1', seed: 91, rounds: 2 });
  game.setSpecials(st, {
    0: ['okawari', 'higasa', 'tatsumaki', 'nozoki', 'kinko'],
    1: ['okawari', 'higasa', 'tatsumaki', 'nozoki', 'kinko']
  });
  game.startMatch(st);
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'okawari' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  passTurn(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'okawari' });
  }, 'specials: re-using a used special in the same match');
  endTurnAuto(st);

  // ラウンドを終わらせて次ラウンドへ。使用済みは持ち越され、使用済み記録はリセットされる
  var decide = cpu.makeDecide(st, ['normal', 'normal']);
  var guard = 0;
  while (st.phase !== 'roundEnd' && guard++ < 5000) cpu.takeTurn(st, ['normal', 'normal'], decide);
  check(st.phase === 'roundEnd', 'specials: round 1 did not end');
  game.nextRound(st);
  var entry = st.players[me].specials.filter(function (s) { return s.id === 'okawari'; })[0];
  check(entry.used === true, 'specials: used flag should carry over to the next round');
  check(st.players[me].specials.length === 5, 'specials: frame should still hold 5 cards');
  check(st.players[0].effectUsedIds.length === 0 && st.players[0].completedCardIds.length === 0 &&
        st.players[1].effectUsedIds.length === 0 && st.players[1].completedCardIds.length === 0,
    'specials: per-round used-instance records should reset on round start');
})();

// ===== 防御（シールド上限・期限・身代わりとシールドの選択・結界） =====
console.log('=== defenses ===');
(function () {
  // シールド上限3つ
  var st = freshMatch({ seed: 101 });
  game.setSpecials(st, {
    0: ['yoroi', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'yoroi' }); // シールド2つ
  check(st.players[me].shields.length === 2, 'defense: yoroi should give 2 shields');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  passTurn(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'higasa' }); // +1 → 3つ
  check(st.players[me].shields.length === 3, 'defense: shields should be 3');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  passTurn(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var brush = giveCard(st, me, '歯ブラシ'); // 期限付きシールドのカード効果
  game.applyAction(st, { type: 'cardEffect', cardId: brush });
  check(st.players[me].shields.length === 3, 'defense: shields should stay capped at 3');

  // 期限付きシールドは次の自分のターン開始時に消える
  var st2 = freshMatch({ seed: 102 });
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var me2 = st2.current;
  var kasa = giveCard(st2, me2, '傘');
  game.applyAction(st2, { type: 'cardEffect', cardId: kasa });
  check(st2.players[me2].shields.length === 1 && st2.players[me2].shields[0].temporary === true,
    'defense: temporary shield not set');
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  passTurn(st2);
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  check(st2.players[me2].shields.length === 0, 'defense: temporary shield should expire at own turn start');

  // H-07：身代わり人形とシールドの両方がある時は受ける側が選べる
  function defenseChoiceRun(choice, seed) {
    var s = freshMatch({ seed: seed });
    game.setSpecials(s, {
      0: ['higasa', 'migawari', 'tatsumaki', 'nozoki', 'mushimegane'],
      1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
    });
    // プレイヤー0＝受ける側：日傘（シールド）→身代わり人形の順に仕込む
    game.applyAction(s, { type: 'draw', choice: 'deck' });
    game.applyAction(s, { type: 'special', specialId: 'higasa' });
    game.applyAction(s, { type: 'endTurn', discards: [] });
    passTurn(s);
    game.applyAction(s, { type: 'draw', choice: 'deck' });
    game.applyAction(s, { type: 'special', specialId: 'migawari' });
    game.applyAction(s, { type: 'endTurn', discards: [] });
    // プレイヤー1＝妨害側：草（ランダム2枚捨て）
    game.applyAction(s, { type: 'draw', choice: 'deck' });
    var grass = giveCard(s, 1, '草');
    var decide = function (player, query) {
      if (query.kind === 'chooseDefense') return choice;
      if (query.kind === 'victimDiscard' || query.kind === 'discardFromHand') {
        return s.players[player].hand.slice(0, query.count);
      }
      return null;
    };
    var handBefore = s.players[0].hand.length;
    game.applyAction(s, { type: 'cardEffect', cardId: grass }, decide);
    return { state: s, handBefore: handBefore };
  }
  var runShield = defenseChoiceRun('shield', 103);
  check(runShield.state.players[0].hand.length === runShield.handBefore,
    'H-07: choosing shield should lose no cards');
  check(runShield.state.players[0].shields.length === 0, 'H-07: shield should be consumed');
  check(runShield.state.players[0].flags.standIn === true, 'H-07: stand-in should remain unused');
  var runStandin = defenseChoiceRun('standin', 104);
  check(runStandin.state.players[0].hand.length === runStandin.handBefore - 2,
    'H-07: choosing stand-in should discard the chosen 2 cards');
  check(runStandin.state.players[0].shields.length === 1, 'H-07: shield should remain when stand-in chosen');
  check(runStandin.state.players[0].flags.standIn === false, 'H-07: stand-in should be consumed');

  // 結界があれば捨てさせる妨害は不発
  var st3 = freshMatch({ seed: 105 });
  game.setSpecials(st3, {
    0: ['kekkai', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['tatsumaki', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  game.applyAction(st3, { type: 'special', specialId: 'kekkai' });
  game.applyAction(st3, { type: 'endTurn', discards: [] });
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  var before3 = st3.players[0].hand.length;
  game.applyAction(st3, { type: 'special', specialId: 'tatsumaki' });
  check(st3.players[0].hand.length === before3, 'defense: barrier should nullify the discard disruption');
})();

// ===== 山札切れ（リシャッフル・2回目の流れ・延長戦の回数制限） =====
console.log('=== deck exhaustion ===');
(function () {
  // 1回目は捨て札リシャッフルで継続する
  var st = freshMatch({ seed: 111 });
  st.discardPile.push.apply(st.discardPile, st.deck);
  st.deck = [];
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  check(st.reshuffled === true, 'deck-out: first reshuffle should happen');
  check(st.players[st.current].hand.length === 9, 'deck-out: should draw 2 after reshuffle');
  check(st.deck.length > 0, 'deck-out: deck should be refilled');

  // 2回目は流れになる
  var st2 = game.createMatchForTest({ mode: 'advanced', choiceDraw: true, deckId: 'deck1', seed: 112, rounds: 2 });
  game.startMatch(st2);
  st2.reshuffled = true;
  st2.discardPile.push.apply(st2.discardPile, st2.deck);
  st2.deck = [];
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  check(st2.phase === 'roundEnd', 'deck-out: second exhaustion should flow the round, phase=' + st2.phase);
  check(st2.roundResult && st2.roundResult.agariPlayer === null, 'deck-out: flow should have no agari player');

  // 延長戦：追加リシャッフルは両者合計で1ラウンド1回まで
  var st3 = freshMatch({ seed: 113 });
  game.setSpecials(st3, {
    0: ['enchosen', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['enchosen', 'higasa', 'tatsumaki', 'nozoki', 'mushimegane']
  });
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  game.applyAction(st3, { type: 'special', specialId: 'enchosen' });
  check(st3.extraReshuffleAvailable === true, 'enchosen: extra reshuffle should be armed');
  st3.reshuffled = true; // 通常のリシャッフルは使い切り済みの状況にする
  st3.discardPile.push.apply(st3.discardPile, st3.deck);
  st3.deck = [];
  game.applyAction(st3, { type: 'endTurn', discards: [] });
  game.applyAction(st3, { type: 'draw', choice: 'deck' }); // 相手が追加リシャッフルを消費して引ける
  check(st3.extraReshuffleUsed === true && st3.extraReshuffleAvailable === false,
    'enchosen: extra reshuffle should be consumed exactly once');
  check(st3.phase === 'action', 'enchosen: draw should succeed via the extra reshuffle');
  game.applyAction(st3, { type: 'special', specialId: 'enchosen' }); // もう一方の延長戦
  check(st3.extraReshuffleAvailable === false,
    'enchosen: a second extra reshuffle must not be armed in the same round');
})();

// ===== 得点（途中点・加点・割合・計算順・同点判定） =====
console.log('=== scoring ===');
(function () {
  var st = freshMatch({ seed: 121 });
  var pl = st.players[0];
  pl.completed = [{ patternId: 'washoku', cardIds: [], baseScore: 300, addBonus: 0, halved: false }];
  var lose = game.computeRoundScore(st, 0, 1);
  check(lose.total === 150, 'scoring: midway points should be 50% of 300 = 150, got ' + lose.total);

  pl.completed = [{ patternId: 'band', cardIds: [], baseScore: 400, addBonus: 150, halved: false }];
  var win = game.computeRoundScore(st, 0, 0);
  check(win.patternSum === 550 && win.total === 550 + 300,
    'scoring: add bonus +150 and agari bonus 300, got patternSum=' + win.patternSum + ' total=' + win.total);

  pl.flags.vault = true;
  pl.completed = [{ patternId: 'washoku', cardIds: [], baseScore: 300, addBonus: 0, halved: false }];
  var vault = game.computeRoundScore(st, 0, 0);
  check(vault.patternSum === 330, 'scoring: vault should add 10% (300 -> 330), got ' + vault.patternSum);

  // 計算順：半減（基礎点）→ 加点 → ポイントカード → 割合（金庫）
  pl.flags.pointCard = { per: 30, max: 3, count: 1 };
  pl.completed = [{ patternId: 'curry', cardIds: [], baseScore: 420, addBonus: 150, halved: true }];
  var ordered = game.computeRoundScore(st, 0, 0);
  // 420半減=210 → +150=360 → ポイントカード+30=390 → 金庫+10%は切り捨てで+39 → 429
  // （R-02：10点単位切り捨てを廃止し、割合計算ごとに小数点以下切り捨て）
  check(ordered.patternSum === 429,
    'scoring: order should give patternSum 429, got ' + ordered.patternSum);

  // 同点判定：スコア同点なら上がり回数、それも同点なら引き分け
  var st2 = freshMatch({ seed: 122 });
  st2.scores = [1000, 1000];
  st2.agariCounts = [1, 1];
  check(game.computeMatchResult(st2).winner === null, 'scoring: full tie should be a draw');
  st2.agariCounts = [2, 1];
  check(game.computeMatchResult(st2).winner === 0, 'scoring: tie broken by agari count');
  st2.scores = [1200, 1000];
  check(game.computeMatchResult(st2).winner === 0, 'scoring: higher score wins');
})();

// ===== ドローまわり（中ドローの変更・選択ドローの制限・シールドでのドロー妨害防御） =====
console.log('=== draw rules ===');
(function () {
  // 中ドローは「2枚引いて、その後1枚捨てる」（手札の増減はコスト込みで ±0）
  var st = freshMatch({ seed: 131 });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var p = st.current;
  var gohan = giveCard(st, p, 'ご飯');
  var handBefore = st.players[p].hand.length;
  var discardBefore = st.discardPile.length;
  game.applyAction(st, { type: 'cardEffect', cardId: gohan });
  check(st.players[p].hand.length === handBefore,
    'mid-draw: hand should stay the same size (cost -1, draw +2, discard -1), got ' +
    handBefore + ' -> ' + st.players[p].hand.length);
  check(st.discardPile.length === discardBefore + 2,
    'mid-draw: discard should grow by cost + discarded card');

  // ドロー妨害で1枚しか引けない場合は選択ドロー不可（状態も変わらない）
  var st2 = freshMatch({ seed: 132 });
  var cur2 = st2.current;
  st2.pendingDrawDelta[cur2] = -1;
  expectRuleError(function () {
    game.applyAction(st2, { type: 'draw', choice: 'mixed' });
  }, 'draw: choice draw must be rejected when only 1 card is drawn');
  // 拒否されたドローではフェイズは遷移しない（M1.3：freshMatch は対戦開始済み）
  check(st2.phase === 'draw', 'draw: rejected choice draw should not change the phase');
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  check(st2.players[cur2].hand.length === 8, 'draw: reduced draw should give exactly 1 card');

  // シールドでドロー妨害を防げる（防いだらシールド消費）。対照（シールドなし）では減らされる
  function drawReductionRun(withShield, seed) {
    var s = freshMatch({ seed: seed });
    game.setSpecials(s, {
      0: ['otoshiana', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
      1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
    });
    game.applyAction(s, { type: 'draw', choice: 'deck' }); // P0
    game.applyAction(s, { type: 'endTurn', discards: [] });
    game.applyAction(s, { type: 'draw', choice: 'deck' }); // P1
    if (withShield) game.applyAction(s, { type: 'special', specialId: 'higasa' });
    game.applyAction(s, { type: 'endTurn', discards: [] });
    game.applyAction(s, { type: 'draw', choice: 'deck' }); // P0
    game.applyAction(s, { type: 'special', specialId: 'otoshiana' });
    return s;
  }
  var blocked = drawReductionRun(true, 133);
  check(blocked.pendingDrawDelta[1] === 0, 'draw reduction: shield should block the reduction');
  check(blocked.players[1].shields.length === 0, 'draw reduction: blocking should consume the shield');
  var applied = drawReductionRun(false, 134);
  check(applied.pendingDrawDelta[1] === -1, 'draw reduction: without shield the reduction applies');
})();

// ===== 保険証（次の自分のターン開始時に回収する） =====
console.log('=== insurance ===');
(function () {
  var st = freshMatch({ seed: 141 });
  game.setSpecials(st, {
    0: ['tatsumaki', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['hokensho', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  passTurn(st); // P0 は何もしない
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1
  game.applyAction(st, { type: 'special', specialId: 'hokensho' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P0
  var handBefore = st.players[1].hand.slice();
  game.applyAction(st, { type: 'special', specialId: 'tatsumaki' }); // P1 から1枚捨てさせる
  var victim = handBefore.filter(function (id) { return st.players[1].hand.indexOf(id) < 0; })[0];
  check(victim && st.discardPile.indexOf(victim) >= 0, 'insurance: victim card should be in the discard pile');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  check(st.players[1].hand.indexOf(victim) < 0,
    'insurance: card must NOT return at round/turn end of the opponent');
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1 のターン開始
  check(st.players[1].hand.indexOf(victim) >= 0,
    'insurance: card should return at the start of the insured player\'s next turn');
  check(st.discardPile.indexOf(victim) < 0, 'insurance: card should leave the discard pile');
})();

// ===== H-06 物まね芸人（コピー元の使用条件も満たす必要がある／同士のコピー防止） =====
console.log('=== mimic (H-06) ===');
(function () {
  var st = freshMatch({ seed: 151 });
  game.setSpecials(st, {
    0: ['kishikaisei', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['mimic', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  st.scores = [0, 500]; // P0 が負けている → 起死回生が使える
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'kishikaisei' }); // 3枚ドロー
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1
  var before = st.players[1].hand.length;
  // R-07：条件を満たさない物まね芸人は、消費されずに使用自体が拒否される
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'mimic' });
  }, 'R-07: mimic must be rejected when the copier does not meet the source condition');
  check(st.players[1].hand.length === before,
    'H-06: mimic must not fire when the copier does not meet the source condition (winning side)');
  check(st.players[1].specials.filter(function (s) { return s.id === 'mimic'; })[0].used === false,
    'R-07: rejected mimic must not be consumed');

  // 対照：コピー側も負けていればコピーした起死回生が発動する
  var st2 = freshMatch({ seed: 152 });
  game.setSpecials(st2, {
    0: ['kishikaisei', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['mimic', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  st2.scores = [0, 500];
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  game.applyAction(st2, { type: 'special', specialId: 'kishikaisei' });
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  st2.scores = [600, 500]; // 今度は P1 が負けている
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var before2 = st2.players[1].hand.length;
  game.applyAction(st2, { type: 'special', specialId: 'mimic' });
  check(st2.players[1].hand.length === before2 + 3,
    'H-06: mimic should fire when the copier also meets the source condition');

  // 物まね芸人同士のコピーは不発
  var st3 = freshMatch({ seed: 153 });
  game.setSpecials(st3, {
    0: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki'],
    1: ['mimic', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  st3.lastSpecialUsedBy[0] = 'mimic';
  passTurn(st3);
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  var before3 = st3.players[1].hand.length;
  // R-07：物まね芸人同士のコピーも、消費されずに拒否される
  expectRuleError(function () {
    game.applyAction(st3, { type: 'special', specialId: 'mimic' });
  }, 'R-07: mimic copying mimic must be rejected');
  check(st3.players[1].hand.length === before3, 'H-06: mimic copying mimic must not fire');
  check(st3.players[1].specials.filter(function (s) { return s.id === 'mimic'; })[0].used === false,
    'R-07: rejected mimic-on-mimic must not be consumed');
})();

// ===== M-02 大食い選手権／M-03 対象が存在しないスペシャル =====
console.log('=== M-02 / M-03 special conditions ===');
(function () {
  // M-02：完成宣言したターンには大食い選手権を使えない
  var st = freshMatch({ seed: 161 });
  game.setSpecials(st, {
    0: ['ooogui', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st, me, nm); });
  declarePattern(st, me, 'washoku');
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'ooogui' });
  }, 'M-02: ooogui must not be usable after a declaration');

  var st2 = freshMatch({ seed: 162 });
  game.setSpecials(st2, {
    0: ['ooogui', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
  });
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var before2 = st2.players[st2.current].hand.length;
  game.applyAction(st2, { type: 'special', specialId: 'ooogui' });
  check(st2.turnState.noDeclare === true, 'M-02: ooogui should set noDeclare');
  check(st2.players[st2.current].hand.length === before2 + 5, 'M-02: ooogui should draw 5');

  // M-03：どんでん返しは、相手の完成パターンが無いと使えない（得点差だけでは不可）
  var st3 = freshMatch({ seed: 163 });
  game.setSpecials(st3, {
    0: ['donden', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
  });
  st3.scores = [0, 1000];
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  expectRuleError(function () {
    game.applyAction(st3, { type: 'special', specialId: 'donden' });
  }, 'M-03: donden without an opponent completed pattern');
  st3.players[1].completed.push({ patternId: 'washoku', cardIds: [], baseScore: 300, addBonus: 0, halved: false });
  game.applyAction(st3, { type: 'special', specialId: 'donden' });
  check(st3.players[1].completed[0].halved === true, 'M-03: donden should halve the target pattern');

  // M-03：召喚陣は、進行中のパターン（不足カード）が無いと使えない
  var st4 = freshMatch({ seed: 164 });
  game.setSpecials(st4, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
  });
  game.applyAction(st4, { type: 'draw', choice: 'deck' });
  setHandSize(st4, st4.current, 0); // 手札を空にして「不足カード」を無くす
  expectRuleError(function () {
    game.applyAction(st4, { type: 'special', specialId: 'shokanjin' });
  }, 'M-03: shokanjin without any pattern in progress');
})();

// ===== サーチの範囲制限（宅配便・召喚陣は山札の上10枚まで） =====
console.log('=== search range limit (top 10) ===');
(function () {
  // 宅配便：山札の下の方にあるカード名は候補に出ない
  var st = freshMatch({ seed: 171 });
  game.setSpecials(st, {
    0: ['takuhai', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
  });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var me = st.current;
  var gohanIds = [], others = [];
  st.deck.forEach(function (id) {
    if (st.cards[id] === 'ご飯') gohanIds.push(id); else others.push(id);
  });
  st.deck = gohanIds.concat(others); // ご飯は山札の一番下（上10枚には入らない）
  var captured = null;
  var decideT = function (player, query) {
    if (query.kind === 'searchPick') { captured = query.candidates.slice(); return query.candidates[0]; }
    return null;
  };
  var chosenNameCountBefore = 0;
  game.applyAction(st, { type: 'special', specialId: 'takuhai' }, decideT);
  check(captured !== null, 'search: takuhai should offer candidates');
  check(captured.indexOf('ご飯') < 0, 'search: takuhai candidates must not include cards outside the top 10');
  st.players[me].hand.forEach(function (id) { if (st.cards[id] === captured[0]) chosenNameCountBefore++; });
  check(chosenNameCountBefore >= 1, 'search: takuhai should add the chosen card to hand');

  // 召喚陣：上10枚の中にある不足カードだけが候補になる
  var st2 = freshMatch({ seed: 172 });
  game.setSpecials(st2, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'nozoki', 'mushimegane', 'hayaoki', 'tatsumaki']
  });
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var me2 = st2.current;
  giveCard(st2, me2, 'ご飯');     // 和朝食・カレーライスが進行中になる
  giveCard(st2, me2, 'カレールー');
  // 山札を「ご飯／カレールー／味噌汁」だけに絞る（残りは捨て札へ退避）。
  // この範囲で不足カードは味噌汁だけ。
  var keep = {};
  ['ご飯', 'カレールー', '味噌汁'].forEach(function (nm) {
    var id = st2.deck.filter(function (x) { return st2.cards[x] === nm; })[0];
    if (id) keep[id] = true;
  });
  var rest = st2.deck.filter(function (id) { return !keep[id]; });
  st2.discardPile.push.apply(st2.discardPile, rest);
  st2.deck = st2.deck.filter(function (id) { return keep[id]; });
  var captured2 = null;
  var decideS = function (player, query) {
    if (query.kind === 'searchPick') { captured2 = query.candidates.slice(); return query.candidates[0]; }
    return null;
  };
  game.applyAction(st2, { type: 'special', specialId: 'shokanjin' }, decideS);
  check(JSON.stringify(captured2) === JSON.stringify(['味噌汁']),
    'search: shokanjin candidates should be only the missing cards inside the top 10, got ' + JSON.stringify(captured2));
  check(st2.players[me2].hand.some(function (id) { return st2.cards[id] === '味噌汁'; }),
    'search: shokanjin should add the chosen missing card');
})();

// ===== 完成可否の3段階表示 =====
console.log('=== pattern availability ===');
(function () {
  function statusOf(st, p, patternId) {
    return game.patternStatus(st, p).filter(function (s) { return s.patternId === patternId; })[0];
  }
  // 完成可能
  var st = freshMatch({ seed: 181 });
  var me = st.current;
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st, me, nm); });
  check(statusOf(st, me, 'washoku').availability === 'completable',
    'availability: completable pattern should be completable');

  // 入手困難：不足カードの残りが捨て札にしかない（回収・リシャッフルで戻せる）
  var st2 = freshMatch({ seed: 182 });
  var me2 = st2.current;
  giveCard(st2, me2, '歯ブラシ');
  giveCard(st2, me2, 'コップ');
  moveAllInstancesToDiscard(st2, '歯みがき粉');
  check(statusOf(st2, me2, 'teeth').availability === 'hard',
    'availability: missing card only in discard should be hard, got ' + statusOf(st2, me2, 'teeth').availability);

  // 完成不可：リシャッフル済み＋回収手段も尽きていて、不足カードが捨て札にしかない
  // （M1.3 R-05：選択ドローONでは捨て札を掘り進められるため完成不可にならない。
  //   ここでは「回収手段が一切ない」条件をそろえるため選択ドローOFFで検証する）
  var st3 = freshMatch({ seed: 183, choiceDraw: false });
  game.setSpecials(st3, {
    0: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me3 = st3.current;
  st3.reshuffled = true;
  moveAllInstancesToDiscard(st3, '鉛筆');
  moveAllInstancesToDiscard(st3, '消しゴム');
  check(statusOf(st3, me3, 'stationery').availability === 'impossible',
    'availability: unrecoverable missing cards should be impossible, got ' + statusOf(st3, me3, 'stationery').availability);
  check(statusOf(st3, me3, 'washoku').availability !== 'impossible',
    'availability: unrelated patterns should not be impossible');
})();

// ===== C-01 listLegalDeclarations と CPU（ワイルド完成・共有カード） =====
console.log('=== listLegalDeclarations / CPU ===');
(function () {
  // ワイルド武装時は、粘土を使う候補が列挙される
  var st = freshMatch({ seed: 191 });
  var me = st.current;
  st.players[me].hand.forEach(function (id) { st.deck.push(id); });
  st.players[me].hand = [];
  ['ご飯', '味噌汁', '雪'].forEach(function (nm) { giveCard(st, me, nm); });
  st.turnState = {
    declarationsUsed: 0, extraDeclarations: 0, noDeclare: false,
    specialsUsed: 0, cardEffectsUsed: 0, cleanupExtra: 0,
    specialBlocked: false, armedBonus: null, wildArmed: true, jokerArmed: false
  };
  st.phase = 'action'; // R-10：listLegalDeclarations はフェイズ・手番を検証する
  var cands = game.listLegalDeclarations(st, me);
  var wild = cands.filter(function (c) { return c.patternId === 'washoku'; })[0];
  check(!!wild && wild.usesWild === true && wild.cardIds.length === 3,
    'C-01: wild declaration candidate should be listed for washoku');
  st.turnState = null;

  // CPU（強い）が粘土を使って完成させる
  var st2 = freshMatch({ seed: 192 });
  game.setSpecials(st2, {
    0: ['nendo', 'higasa', 'tatsumaki', 'nozoki', 'oosoji'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  st2.players[0].hand.forEach(function (id) { st2.deck.push(id); });
  st2.players[0].hand = [];
  ['ご飯', '味噌汁', '雪'].forEach(function (nm) { giveCard(st2, 0, nm); });
  // ドローで引く2枚を、他のパターンを完成させないカードに固定する
  ['紅葉', '歯ブラシ'].forEach(function (nm) {
    var idx = st2.deck.findIndex(function (id) { return st2.cards[id] === nm; });
    st2.deck.push(st2.deck.splice(idx, 1)[0]);
  });
  var levels = ['strong', 'normal'];
  cpu.takeTurn(st2, levels, cpu.makeDecide(st2, levels));
  check(st2.players[0].completed.some(function (r) { return r.patternId === 'washoku'; }),
    'C-01: strong CPU should complete washoku using the wild card');

  // 共有カード：1枚のご飯は2つのパターンに二重充当できない
  var st3 = freshMatch({ seed: 193 });
  game.applyAction(st3, { type: 'draw', choice: 'deck' });
  var me3 = st3.current;
  st3.players[me3].hand.forEach(function (id) { st3.deck.push(id); });
  st3.players[me3].hand = [];
  ['ご飯', '味噌汁', '焼き魚', 'カレールー', 'じゃがいも', '玉ねぎ', 'にんじん']
    .forEach(function (nm) { giveCard(st3, me3, nm); });
  var cands3 = game.listLegalDeclarations(st3, me3).map(function (c) { return c.patternId; });
  check(cands3.indexOf('washoku') >= 0 && cands3.indexOf('curry') >= 0,
    'C-01: both patterns sharing the single rice should be listed individually');
  declarePattern(st3, me3, 'curry'); // ご飯のインスタンスを消費する
  check(game.findDeclaration(st3, me3, 'washoku') === null,
    'C-01: washoku must not reuse the rice instance consumed by curry');
  var cands3b = game.listLegalDeclarations(st3, me3).map(function (c) { return c.patternId; });
  check(cands3b.indexOf('washoku') < 0, 'C-01: washoku should no longer be a legal declaration');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 40).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all M1.1-second-half checks OK');
}
