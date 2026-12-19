// M1.4 の検証スクリプト（Node.js）。
// 実行：node test/run-tests-m15.js
// 対象：ChatGPTの最終確認（条件付き合格・エンジン96/100）で残った指摘 F-01〜F-05。
//   F-01 deck-data.test.js の開始API追随（createMatch→startMatch）と npm test 全体の完走
//   F-02 ドローしてから捨てる／下に戻す効果と、候補を山札の内容から作る選択への
//        開示（discloses）適用漏れ（開示後のキャンセル不可が効いていない）
//   F-03 hasRecoverAccess の二重減算（消費済み×捨て札）
//   F-04 召喚陣の確定判定・候補生成・取得対象がカード名のみで、消費済みの
//        物理カードでも使用できてしまう
//   F-05 chooseDefense に入力検証がなく、候補外の値でシールドが自動消費される
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/deck2.js');
require('../src/data/deck3.js');
require('../src/data/deck4.js');
require('../src/data/deck5.js');
require('../src/data/deck6.js');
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
function instancesOf(state, name) {
  var out = [];
  [state.deck, state.discardPile, state.players[0].hand, state.players[1].hand].forEach(function (arr) {
    arr.forEach(function (id) { if (state.cards[id] === name) out.push(id); });
  });
  return out;
}
function moveInstance(state, id, dest) {
  [state.deck, state.discardPile, state.players[0].hand, state.players[1].hand].forEach(function (arr) {
    var i = arr.indexOf(id);
    if (i >= 0) arr.splice(i, 1);
  });
  dest.push(id);
}
function snapshot(state) {
  return JSON.stringify(state, function (k, v) { return k === 'deckData' ? undefined : v; });
}
function statusOf(st, p, patternId) {
  return game.patternStatus(st, p).filter(function (s) { return s.patternId === patternId; })[0];
}
function missingNamesInProgress(st, p) {
  var set = {};
  game.patternStatus(st, p).forEach(function (s) {
    if (s.have.length > 0) s.missing.forEach(function (nm) { set[nm] = true; });
  });
  return set;
}
// 山札の上10枚が names を含まないように並べ替える（上＝配列の末尾側）
function deckTopAvoiding(st, names) {
  var bad = [], good = [];
  st.deck.forEach(function (id) { (names[st.cards[id]] ? bad : good).push(id); });
  if (good.length < 10) throw new Error('not enough safe cards in deck');
  st.deck = bad.concat(good);
}
function startedMatch(config, specials) {
  var st = game.createMatch(Object.assign(
    { mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 42 }, config || {}));
  if (specials) game.setSpecials(st, specials);
  game.startMatch(st);
  return st;
}
var PLAIN_SPECIALS = {
  0: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki'],
  1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
};

// ===== F-01：開始API（createMatch→startMatch）が全デッキで機能する =====
console.log('=== M1.4-1 start API works for every deck (F-01) ===');
(function () {
  ['deck1', 'deck2', 'deck3', 'deck4', 'deck5', 'deck6'].forEach(function (deckId) {
    var st = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: deckId, seed: 7 });
    check(st.phase === 'setup', 'M1.4-1: ' + deckId + ' should start in setup phase');
    check(st.players[0].hand.length === 0 && st.players[1].hand.length === 0,
      'M1.4-1: ' + deckId + ' must not deal hands before startMatch');
    game.startMatch(st);
    var total = st.deck.length + st.players[0].hand.length + st.players[1].hand.length;
    check(total === st.totalInstances,
      'M1.4-1: ' + deckId + ' total after start ' + total + ' != ' + st.totalInstances);
    check(st.phase === 'draw', 'M1.4-1: ' + deckId + ' should be in draw phase after startMatch');
  });
})();

// ===== F-02a：中ドロー（引いてから捨てる）の選択は開示を伴い、キャンセル不可 =====
console.log('=== M1.4-2 cancel after drawThenDiscard draw is rejected (F-02) ===');
(function () {
  var st = startedMatch({ seed: 411 }, PLAIN_SPECIALS);
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var gohan = giveCard(st, me, 'ご飯'); // 中ドロー：2枚引いて1枚捨てる
  var handBefore = st.players[me].hand.length;
  var cancelDecide = function (player, query) {
    if (query.kind === 'discardFromHand') throw game.cancelError('user cancel');
    return null;
  };
  var threw = null;
  try {
    game.applyAction(st, { type: 'cardEffect', cardId: gohan }, cancelDecide);
  } catch (e) { threw = e; }
  check(threw === null,
    'M1.4-2: cancel after seeing drawn cards must not abort the action, threw ' + (threw && threw.message));
  check(st.turnState.cardEffectsUsed === 1, 'M1.4-2: the card effect should be consumed');
  check(st.players[me].hand.length === handBefore,
    'M1.4-2: hand should net to the same size (-1 use, +2 draw, -1 discard), got ' +
    st.players[me].hand.length + ' vs ' + handBefore);
  check(st.discardPile.indexOf(gohan) >= 0, 'M1.4-2: the used card should be in the discard pile');
})();

// ===== F-02b：福袋（引いてから下に戻す）の選択も開示を伴い、キャンセル不可 =====
console.log('=== M1.4-3 cancel after drawReturnBottom draw is rejected (F-02) ===');
(function () {
  var st = startedMatch({ seed: 412 }, {
    0: ['fukubukuro', 'higasa', 'nozoki', 'hayaoki', 'kinko'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var handBefore = st.players[me].hand.length;
  var cancelDecide = function (player, query) {
    if (query.kind === 'returnToBottom') throw game.cancelError('user cancel');
    return null;
  };
  var threw = null;
  try {
    game.applyAction(st, { type: 'special', specialId: 'fukubukuro' }, cancelDecide);
  } catch (e) { threw = e; }
  check(threw === null,
    'M1.4-3: cancel after seeing drawn cards must not abort the action, threw ' + (threw && threw.message));
  check(st.players[me].specials.filter(function (s) { return s.id === 'fukubukuro'; })[0].used === true,
    'M1.4-3: fukubukuro should be consumed (action completed with the default choice)');
  check(st.players[me].hand.length === handBefore + 2,
    'M1.4-3: hand should be +2 (draw 3, return 1), got ' + st.players[me].hand.length +
    ' vs ' + (handBefore + 2));
})();

// ===== F-02c：予約注文（候補が山札の内容から作られる）の選択も開示を伴う =====
console.log('=== M1.4-4 cancel on reserveTop is rejected (F-02) ===');
(function () {
  var st = startedMatch({ seed: 413 }, {
    0: ['yoyakuchumon', 'higasa', 'nozoki', 'hayaoki', 'kinko'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var deckSizeBefore = st.deck.length;
  var cancelDecide = function (player, query) {
    if (query.kind === 'searchPick') throw game.cancelError('user cancel');
    return null;
  };
  var threw = null;
  try {
    game.applyAction(st, { type: 'special', specialId: 'yoyakuchumon' }, cancelDecide);
  } catch (e) { threw = e; }
  check(threw === null,
    'M1.4-4: cancel after seeing the deck-derived candidates must not abort, threw ' + (threw && threw.message));
  check(st.players[me].specials.filter(function (s) { return s.id === 'yoyakuchumon'; })[0].used === true,
    'M1.4-4: yoyakuchumon should be consumed');
  check(st.deck.length === deckSizeBefore, 'M1.4-4: reserveTop must not change the deck size');
})();

// ===== F-02d：山札の内容から作られる候補への選択も開示を伴う =====
// 対象は魔法の箒と魔法使いの完成効果。当初は searchAny（searchPick）だったが、
// 完成効果の確定（2026-12-19）で takeFromTop（pickFromTop）に変わったため、
// クエリ種別を追随させた。検証の趣旨（開示後のキャンセル不可）は不変。
console.log('=== M1.4-5 cancel on takeFromTop pick is rejected (F-02, deck2) ===');
(function () {
  var st = startedMatch({ deckId: 'deck2', seed: 414 }, PLAIN_SPECIALS);
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var mahoutsukai = giveCard(st, me, '魔法使い');
  var houki = giveCard(st, me, '魔法の箒');
  var handBefore = st.players[me].hand.length;
  var cancelDecide = function (player, query) {
    if (query.kind === 'pickFromTop') throw game.cancelError('user cancel');
    return null;
  };
  var threw = null;
  try {
    game.applyAction(st, { type: 'declare', patternId: 'broomwizard', cardIds: [mahoutsukai, houki] }, cancelDecide);
  } catch (e) { threw = e; }
  check(threw === null,
    'M1.4-5: cancel after seeing the deck-derived candidates must not abort, threw ' + (threw && threw.message));
  check(st.players[me].completed.length === 1,
    'M1.4-5: the declaration should complete (takeFromTop resolved with the default choice)');
  check(st.players[me].hand.length === handBefore - 1,
    'M1.4-5: hand should be -2 (declared) +1 (taken from top), got ' + st.players[me].hand.length +
    ' vs ' + (handBefore - 1));
})();

// ===== F-03：回収手段の判定で消費済み×捨て札を二重に差し引かない =====
console.log('=== M1.4-6 recover access is not double-subtracted (F-03) ===');
(function () {
  var st = game.createMatch({ mode: 'advanced', choiceDraw: false, length: 'standard', deckId: 'deck1', seed: 415 });
  game.setSpecials(st, PLAIN_SPECIALS);
  game.startMatch(st);
  var me = st.current;
  giveCard(st, me, '傘'); // 雨の日（雨＋傘）まで雨1枚
  // 雨は全て捨て札へ（うち1枚は消費済み）。使用可能な捨て札は2枚ある
  var ame = instancesOf(st, '雨');
  check(ame.length === 3, 'M1.4-6 setup: 雨 should have 3 instances, got ' + ame.length);
  ame.forEach(function (id) { moveInstance(st, id, st.discardPile); });
  st.spentInstances[ame[0]] = true;
  // 回収系カード（鉛筆・消しゴム）：
  // 消しゴムは全て消費済み×捨て札にして、所在不明の使用可能分を0にする
  instancesOf(st, '消しゴム').forEach(function (id) {
    moveInstance(st, id, st.discardPile);
    st.spentInstances[id] = true;
  });
  // 鉛筆は2枚：1枚は消費済み×捨て札、もう1枚は所在不明（山札）。
  // 正しい集計では使用可能な所在不明分は 2-1-0-0=1（回収手段あり）。
  // 二重減算すると 2-1-0-1=0 になり、回収手段なしと誤判定する。
  var enpitsu = instancesOf(st, '鉛筆');
  check(enpitsu.length === 2, 'M1.4-6 setup: 鉛筆 should have 2 instances, got ' + enpitsu.length);
  moveInstance(st, enpitsu[0], st.discardPile);
  st.spentInstances[enpitsu[0]] = true;
  moveInstance(st, enpitsu[1], st.deck);
  st.reshuffled = true; // リシャッフルも使い切り済みにして、回収手段は回収系カードだけにする
  var rain = statusOf(st, me, 'rainyday');
  check(rain.availability === 'hard',
    'M1.4-6: recover access via the usable unknown copy should keep rainyday at hard, got ' +
    rain.availability);
  var bd = rain.breakdown.filter(function (b) { return b.name === '雨'; })[0];
  check(bd && bd.discard === 2 && bd.unknown === 0,
    'M1.4-6: breakdown for 雨 should count only usable discards, got ' + JSON.stringify(bd));
})();

// ===== F-04：召喚陣は消費済みでない物理カードで判定・候補生成・取得する =====
console.log('=== M1.4-7 shokanjin checks physical instances, not names (F-04) ===');
(function () {
  var def = specialsData.byId.shokanjin;

  // (a) 上10枚に対象名の消費済み実物しかない場合は使用不可
  var st = startedMatch({ seed: 416 }, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  giveCard(st, me, 'ご飯');
  var missing = missingNamesInProgress(st, me);
  deckTopAvoiding(st, missing); // 上10枚から不足カードを全て外す
  var spentMisoshiru = instancesOf(st, '味噌汁').filter(function (id) {
    return st.deck.indexOf(id) >= 0;
  })[0];
  moveInstance(st, spentMisoshiru, st.deck); // 山札の一番上（末尾）へ
  st.spentInstances[spentMisoshiru] = true; // その実物は消費済み
  check(game.specialCandidateUsable(st, me, def) === true,
    'M1.4-7a: candidate check (public info only) should stay usable');
  check(game.specialUsable(st, me, def) === false,
    'M1.4-7a: final check must reject when the only top-10 copy is spent');
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'shokanjin' });
  }, 'M1.4-7a: applyAction should reject shokanjin with only a spent copy in the top 10');
  check(st.players[me].specials.filter(function (s) { return s.id === 'shokanjin'; })[0].used === false,
    'M1.4-7a: rejected shokanjin must not be consumed');

  // (b) 使用可能な実物を一番上に置けば使え、その実物を取得する（独立したマッチで検証）
  var stb = startedMatch({ seed: 419 }, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var meb = stb.current;
  game.applyAction(stb, { type: 'draw', choice: 'deck' });
  giveCard(stb, meb, 'ご飯');
  var missingB = missingNamesInProgress(stb, meb);
  deckTopAvoiding(stb, missingB);
  var spentB2 = instancesOf(stb, '味噌汁').filter(function (id) {
    return stb.deck.indexOf(id) >= 0;
  })[0];
  moveInstance(stb, spentB2, stb.deck); // 一番上へ置くが消費済みにする
  stb.spentInstances[spentB2] = true;
  var usableMisoshiru = instancesOf(stb, '味噌汁').filter(function (id) {
    return stb.deck.indexOf(id) >= 0 && !stb.spentInstances[id];
  })[0];
  stb.deck.push(stb.deck.splice(stb.deck.indexOf(usableMisoshiru), 1)[0]); // 使用可能な方を一番上へ
  check(game.specialUsable(stb, meb, def) === true,
    'M1.4-7b: final check should pass with a usable copy in the top 10');
  game.applyAction(stb, { type: 'special', specialId: 'shokanjin' });
  check(stb.players[meb].hand.indexOf(usableMisoshiru) >= 0,
    'M1.4-7b: the usable physical card should be the one acquired');
  check(stb.players[meb].hand.indexOf(spentB2) < 0,
    'M1.4-7b: the spent physical card must not be acquired');

  // (c) 候補生成：消費済み実物しかないカード名は候補に入らない
  var st2 = startedMatch({ seed: 417 }, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me2 = st2.current;
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  giveCard(st2, me2, 'ご飯'); // 和朝食まで味噌汁・焼き魚
  var missing2 = missingNamesInProgress(st2, me2);
  deckTopAvoiding(st2, missing2);
  var usableA = instancesOf(st2, '味噌汁').filter(function (id) { return st2.deck.indexOf(id) >= 0; })[0];
  st2.deck.push(st2.deck.splice(st2.deck.indexOf(usableA), 1)[0]); // 使用可能な味噌汁を上へ
  var spentB = instancesOf(st2, '焼き魚').filter(function (id) { return st2.deck.indexOf(id) >= 0; })[0];
  st2.deck.push(st2.deck.splice(st2.deck.indexOf(spentB), 1)[0]); // 消費済みの焼き魚も上10枚へ
  st2.spentInstances[spentB] = true;
  var before2 = snapshot(st2);
  var pickSpentDecide = function (player, query) {
    if (query.kind === 'searchPick') return '焼き魚'; // 消費済み実物しかない名前
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st2, { type: 'special', specialId: 'shokanjin' }, pickSpentDecide);
  }, 'M1.4-7c: a name with only a spent copy in the top 10 must not be a candidate');
  check(snapshot(st2) === before2, 'M1.4-7c: state must be fully restored');
  check(st2.players[me2].specials.filter(function (s) { return s.id === 'shokanjin'; })[0].used === false,
    'M1.4-7c: rejected shokanjin must not be consumed');
})();

// ===== F-05：chooseDefense の候補外の値は検証で弾く（シールドを自動消費しない） =====
console.log('=== M1.4-8 invalid chooseDefense value is rejected (F-05) ===');
(function () {
  var st = startedMatch({ seed: 418 }, {
    0: ['higasa', 'migawari', 'tatsumaki', 'nozoki', 'mushimegane'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  // プレイヤー0＝受ける側：日傘（シールド）→身代わり人形の順に仕込む
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'higasa' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'migawari' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  // プレイヤー1＝妨害側：草（ランダム2枚捨て）。受ける側の decide が候補外を返す
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var grass = giveCard(st, 1, '草');
  var before = snapshot(st);
  var badDecide = function (player, query) {
    if (query.kind === 'chooseDefense') return 'banana'; // 候補外
    if (query.kind === 'victimDiscard' || query.kind === 'discardFromHand') {
      return st.players[player].hand.slice(0, query.count);
    }
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st, { type: 'cardEffect', cardId: grass }, badDecide);
  }, 'M1.4-8: an out-of-candidates defense choice should be rejected');
  check(snapshot(st) === before, 'M1.4-8: state must be fully restored');
  check(st.players[0].shields.length === 1, 'M1.4-8: shield must not be auto-consumed');
  check(st.players[0].flags.standIn === true, 'M1.4-8: stand-in must remain unused');
  check(st.players[1].hand.indexOf(grass) >= 0, 'M1.4-8: the attacking card should be back in hand');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 40).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all M1.4 checks OK');
}
