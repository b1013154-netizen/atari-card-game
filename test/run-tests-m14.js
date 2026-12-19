// M1.3 の検証スクリプト（Node.js）。
// 実行：node test/run-tests-m14.js
// 対象：ChatGPTのM1.2再レビュー残指摘への M1.3 修正と新規細則 Q-20〜Q-22。
//   R-03-1 単一選択の共通検証 validateSingleSelection（不正な選択で自動選択しない）
//   R-03-2／Q-21 非公開情報の開示後のキャンセル不可（技術的エラーとは分ける）
//   R-04／Q-22 開始順序の分離（createMatch=setup生成／startMatch=確定・配札）
//   R-05 完成可否の残り枚数を消費済み除外で数え直す／選択ドローONで掘り進め可能
//   R-06／Q-20 保険証は回収機会1回のみ（上限で回収できなければ再試行しない）
//   R-08 使用可否の2段階化（候補判定＝公開情報のみ／確定判定＝使用時点）
//   R-11 CPUは消費済みカードを取得しない（物理カードIDで判定）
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
function moveAllInstancesToDiscard(state, name) {
  var zones = [state.deck, state.players[0].hand, state.players[1].hand];
  zones.forEach(function (arr) {
    for (var i = arr.length - 1; i >= 0; i--) {
      if (state.cards[arr[i]] === name) state.discardPile.push(arr.splice(i, 1)[0]);
    }
  });
}
function snapshot(state) {
  return JSON.stringify(state, function (k, v) { return k === 'deckData' ? undefined : v; });
}
function statusOf(st, p, patternId) {
  return game.patternStatus(st, p).filter(function (s) { return s.patternId === patternId; })[0];
}
function passTurn(state) {
  game.applyAction(state, { type: 'draw', choice: 'deck' });
  game.applyAction(state, { type: 'endTurn', discards: [] });
}
// 進行中パターン（構成カードを1枚以上持っているもの）の不足カード名の集合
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

// ===== 1. 虫めがねで存在しないカードID → エラー・状態復元（R-03-1） =====
console.log('=== M1.3-1 invalid instance id for mushimegane ===');
(function () {
  var st = startedMatch({ seed: 301 }, {
    0: ['mushimegane', 'higasa', 'nozoki', 'hayaoki', 'kinko'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var before = snapshot(st);
  var badDecide = function (player, query) {
    if (query.kind === 'pickFromTop') return 'i999999'; // 存在しないID
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'mushimegane' }, badDecide);
  }, 'M1.3-1: nonexistent card id should be rejected');
  check(snapshot(st) === before, 'M1.3-1: state must be fully restored');
  check(st.players[me].specials.filter(function (s) { return s.id === 'mushimegane'; })[0].used === false,
    'M1.3-1: rejected special must not be consumed');
})();

// ===== 2. 探索で候補外のカード名 → エラー・状態復元（R-03-1） =====
console.log('=== M1.3-2 out-of-candidates name for takuhai ===');
(function () {
  var st = startedMatch({ seed: 302 }, {
    0: ['takuhai', 'higasa', 'nozoki', 'hayaoki', 'kinko'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var before = snapshot(st);
  var badDecide = function (player, query) {
    if (query.kind === 'searchPick') return '__not_a_candidate__'; // 候補外の名前
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'takuhai' }, badDecide);
  }, 'M1.3-2: out-of-candidates name should be rejected');
  check(snapshot(st) === before, 'M1.3-2: state must be fully restored');
  check(st.players[me].specials.filter(function (s) { return s.id === 'takuhai'; })[0].used === false,
    'M1.3-2: rejected special must not be consumed');
})();

// ===== 3. 非公開情報の開示後にキャンセル → 不可（R-03-2／Q-21） =====
console.log('=== M1.3-3 cancel after disclosure is rejected ===');
(function () {
  var st = startedMatch({ seed: 303 }, {
    0: ['mushimegane', 'higasa', 'nozoki', 'hayaoki', 'kinko'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var top5 = st.deck.slice(-5);
  var handBefore = st.players[me].hand.length;
  var cancelDecide = function (player, query) {
    if (query.kind === 'pickFromTop') throw game.cancelError('user cancel');
    return null;
  };
  var threw = null;
  try {
    game.applyAction(st, { type: 'special', specialId: 'mushimegane' }, cancelDecide);
  } catch (e) { threw = e; }
  check(threw === null, 'M1.3-3: cancel after disclosure must not abort the action, threw ' + (threw && threw.message));
  check(st.players[me].specials.filter(function (s) { return s.id === 'mushimegane'; })[0].used === true,
    'M1.3-3: special should be consumed (action completed with the default choice)');
  check(st.players[me].hand.length === handBefore + 1,
    'M1.3-3: exactly one card should be taken from the top 5');
  check(st.players[me].hand.some(function (id) { return top5.indexOf(id) >= 0; }),
    'M1.3-3: the taken card should come from the disclosed top 5');

  // 対照：開示を伴わない選択でのキャンセルは従来通り可（巻き戻して例外が伝播）
  // 例は交換系（桜：捨ててから引く。選択の時点では新たな情報を得ていない）。
  // 中ドロー（ご飯）の discardFromHand は、引いたカードを見てから捨てるため
  // F-02 で開示を伴う選択に変わった（そちらは M1.4 系テストで検証する）。
  var st2 = startedMatch({ seed: 304 });
  var me2 = st2.current;
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  var sakura = giveCard(st2, me2, '桜'); // 交換系（discardFromHand は公開情報のみ）
  var before2 = snapshot(st2);
  var cancelDecide2 = function (player, query) {
    if (query.kind === 'discardFromHand') throw game.cancelError('user cancel');
    return null;
  };
  var threw2 = null;
  try {
    game.applyAction(st2, { type: 'cardEffect', cardId: sakura }, cancelDecide2);
  } catch (e) { threw2 = e; }
  check(threw2 && game.isCancelError(threw2),
    'M1.3-3: cancel before disclosure should propagate as a cancel');
  check(snapshot(st2) === before2, 'M1.3-3: state must be rolled back on a pre-disclosure cancel');
})();

// ===== 4. setup中の初期手札 → 未配布（R-04／Q-22） =====
console.log('=== M1.3-4 no initial hands during setup ===');
(function () {
  var st = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 305 });
  check(st.phase === 'setup', 'M1.3-4: phase should be setup, got ' + st.phase);
  check(st.players[0].hand.length === 0 && st.players[1].hand.length === 0,
    'M1.3-4: initial hands must not be dealt during setup');
  check(st.deck.length === 0 && st.discardPile.length === 0,
    'M1.3-4: deck must not be built during setup');
  expectRuleError(function () {
    game.applyAction(st, { type: 'draw', choice: 'deck' });
  }, 'M1.3-4: draw during setup should be rejected');
})();

// ===== 5. スペシャル確定後の初期手札 → 規定枚数配布（R-04／Q-22） =====
console.log('=== M1.3-5 initial hands after specials are fixed ===');
(function () {
  var st = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 306 });
  game.chooseSpecials(st, 0, ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'nozoki']);
  game.startMatch(st);
  check(st.phase === 'draw', 'M1.3-5: phase should be draw after startMatch, got ' + st.phase);
  check(st.players[0].hand.length === 7 && st.players[1].hand.length === 7,
    'M1.3-5: initial hands should be 7 each, got ' +
    st.players[0].hand.length + '/' + st.players[1].hand.length);
  check(st.deck.length === 127 - 14, 'M1.3-5: deck should hold the remaining 113 cards');
  check(st.players[0].specials.map(function (s) { return s.id; }).join(',') ===
    'kekkai,hayaoki,higasa,tatsumaki,nozoki', 'M1.3-5: chosen specials should be fixed at start');
  expectRuleError(function () { game.startMatch(st); }, 'M1.3-5: startMatch twice should be rejected');

  var stS = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 306 });
  game.startMatch(stS);
  check(stS.players[0].hand.length === 7 && stS.players[1].hand.length === 7,
    'M1.3-5: simple mode should also deal 7 each at startMatch');
})();

// ===== 6. 必要カードが捨て札の下にある → 完成不可にしない（R-05） =====
console.log('=== M1.3-6 buried discard card is not impossible with choice draw ===');
(function () {
  var st = startedMatch({ seed: 307 }, {
    0: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  giveCard(st, me, '傘'); // 雨の日（雨＋傘）
  moveAllInstancesToDiscard(st, '雨');     // 必要カードは全て捨て札へ
  moveAllInstancesToDiscard(st, '鉛筆');   // 回収系カードも全て捨て札へ（回収手段を絶つ）
  moveAllInstancesToDiscard(st, '消しゴム'); // ← 一番上は消しゴムで、雨は下に埋もれる
  st.reshuffled = true; // リシャッフルも使い切り済み
  check(st.cards[st.discardPile[st.discardPile.length - 1]] !== '雨',
    'M1.3-6 setup: the needed card should be buried under the discard top');
  check(statusOf(st, me, 'rainyday').availability === 'hard',
    'M1.3-6: buried card with choice draw ON should be hard (not impossible), got ' +
    statusOf(st, me, 'rainyday').availability);
})();

// ===== 7. 必要カードの全枚数が消費済み → 代替手段がなければ完成不可（R-05） =====
console.log('=== M1.3-7 all copies spent means impossible ===');
(function () {
  var st = startedMatch({ seed: 308 }, {
    0: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  giveCard(st, me, '傘');
  moveAllInstancesToDiscard(st, '雨');
  // 雨の全インスタンスを消費済みにする（捨て札にあっても使用可能な分は0）
  st.discardPile.forEach(function (id) {
    if (st.cards[id] === '雨') st.spentInstances[id] = true;
  });
  st.reshuffled = true;
  check(statusOf(st, me, 'rainyday').availability === 'impossible',
    'M1.3-7: pattern should be impossible when every copy of a needed card is spent, got ' +
    statusOf(st, me, 'rainyday').availability);
  var bd = statusOf(st, me, 'rainyday').breakdown;
  check(bd && bd.length === 1 && bd[0].name === '雨' && bd[0].discard === 0 && bd[0].unknown === 0,
    'M1.3-7: breakdown must exclude spent instances, got ' + JSON.stringify(bd));
})();

// ===== 8. コピー機で通常枚数を超えた場合 → 残り枚数に正しく反映（R-05） =====
console.log('=== M1.3-8 copy machine copy is reflected in counts ===');
(function () {
  var st = startedMatch({ seed: 309 }, {
    0: ['copyki', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var ame = giveCard(st, me, '雨');
  var copyDecide = function (player, query) {
    if (query.kind === 'copyTarget') return ame;
    return null;
  };
  game.applyAction(st, { type: 'special', specialId: 'copyki' }, copyDecide);
  var ameCount = st.players[me].hand.filter(function (id) { return st.cards[id] === '雨'; }).length;
  check(ameCount === 2, 'M1.3-8: hand should hold 2 copies of 雨 after copying, got ' + ameCount);
  check(st.totalInstances === 128, 'M1.3-8: total instances should grow to 128, got ' + st.totalInstances);
  var rain = statusOf(st, me, 'rainyday');
  check(rain.have.indexOf('雨') >= 0 && rain.missing.join(',') === '傘',
    'M1.3-8: rainyday should count the copy as held, missing=' + JSON.stringify(rain.missing));
  var bd = rain.breakdown.filter(function (b) { return b.name === '傘'; })[0];
  check(bd && bd.unknown === 2 && bd.discard === 0 && bd.inHand === 0,
    'M1.3-8: breakdown for 傘 should stay at the physical counts, got ' + JSON.stringify(bd));
})();

// ===== 9. CPUが消費済みの必要カードを選択ドローしない（R-11） =====
console.log('=== M1.3-9 CPU does not choice-draw a spent needed card ===');
(function () {
  var st = startedMatch({ seed: 310 }, {
    0: ['higasa', 'nozoki', 'kinko', 'hayaoki', 'mushimegane'],
    1: ['higasa', 'nozoki', 'kinko', 'hayaoki', 'mushimegane']
  });
  var p = st.current;
  giveCard(st, p, '傘'); // 雨の日まであと雨1枚（必要カード）
  var spentId = null;
  for (var i = 0; i < st.deck.length; i++) {
    if (st.cards[st.deck[i]] === '雨') { spentId = st.deck.splice(i, 1)[0]; break; }
  }
  st.discardPile.push(spentId); // 捨て札の一番上に置く
  st.spentInstances[spentId] = true; // ただし消費済み
  cpu.takeTurn(st, ['normal', 'normal'], cpu.makeDecide(st, ['normal', 'normal']));
  check(st.players[p].hand.indexOf(spentId) < 0,
    'M1.3-9: CPU must not take the spent instance via choice draw');
  check(st.discardPile.indexOf(spentId) >= 0,
    'M1.3-9: the spent instance should remain in the discard pile');
})();

// ===== 10. CPUの召喚陣の事前判断が非公開情報に依存しない（R-08） =====
console.log('=== M1.3-10 shokanjin candidate check uses public info only ===');
(function () {
  var st = startedMatch({ seed: 311 }, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  giveCard(st, me, 'ご飯');
  deckTopAvoiding(st, missingNamesInProgress(st, me)); // 上10枚に対象なし
  var def = specialsData.byId.shokanjin;
  check(game.specialCandidateUsable(st, me, def) === true,
    'M1.3-10: candidate check should stay usable without peeking at the top 10');
  check(game.specialUsable(st, me, def) === false,
    'M1.3-10: final check should reject when no target is in the top 10');
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'shokanjin' });
  }, 'M1.3-10: applyAction should enforce the final check');
  check(st.players[me].specials.filter(function (s) { return s.id === 'shokanjin'; })[0].used === false,
    'M1.3-10: rejected shokanjin must not be consumed');
})();

// ===== 11. 物まね芸人で召喚陣をコピー → 使用時点の条件を正しく検証（R-08） =====
console.log('=== M1.3-11 mimic copying shokanjin is validated at use time ===');
(function () {
  var st = startedMatch({ seed: 312 }, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['mimic', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  // P0：上10枚に対象を入れて召喚陣を成功させる
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  giveCard(st, 0, 'ご飯');
  var missing0 = missingNamesInProgress(st, 0);
  var targetName = Object.keys(missing0)[0];
  var tid = null;
  for (var i = 0; i < st.deck.length; i++) {
    if (st.cards[st.deck[i]] === targetName) { tid = st.deck.splice(i, 1)[0]; break; }
  }
  st.deck.push(tid); // 山札の一番上へ
  game.applyAction(st, { type: 'special', specialId: 'shokanjin' });
  check(st.lastSpecialUsedBy[0] === 'shokanjin', 'M1.3-11 setup: P0 should have used shokanjin');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  // P1：進行中パターンを作り、上10枚から対象を外してから物まね芸人を使う
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  giveCard(st, 1, 'ご飯');
  deckTopAvoiding(st, missingNamesInProgress(st, 1));
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'mimic' });
  }, 'M1.3-11: mimic of shokanjin must be validated against the top 10 at use time');
  check(st.players[1].specials.filter(function (s) { return s.id === 'mimic'; })[0].used === false,
    'M1.3-11: rejected mimic must not be consumed');
  check(st.turnState.specialsUsed === 0, 'M1.3-11: rejected mimic must not consume the effect frame');
})();

// ===== 12. 保険証の回収時に手札14枚 → 回収せず、Q-20の細則どおり終了（R-06／Q-20） =====
console.log('=== M1.3-12 insurance single opportunity (Q-20) ===');
(function () {
  var st = startedMatch({ seed: 313 }, {
    0: ['tatsumaki', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['hokensho', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  passTurn(st); // P0
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1
  game.applyAction(st, { type: 'special', specialId: 'hokensho' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P0
  var handBefore = st.players[1].hand.slice();
  game.applyAction(st, { type: 'special', specialId: 'tatsumaki' });
  var victim = handBefore.filter(function (id) { return st.players[1].hand.indexOf(id) < 0; })[0];
  check(victim && st.discardPile.indexOf(victim) >= 0, 'M1.3-12 setup: victim should be in the discard pile');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  setHandSize(st, 1, 14); // 回収タイミングで手札上限いっぱいにしておく
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1 のターン開始（回収機会はこの1回のみ）
  check(st.players[1].hand.indexOf(victim) < 0,
    'M1.3-12: insurance must not return the card while the hand is at the limit (14)');
  check(st.discardPile.indexOf(victim) >= 0, 'M1.3-12: unrecovered card should stay in the discard pile');
  check(!st.players[1].flags.insuranceCard, 'M1.3-12: the single recovery opportunity should be consumed');
  // 手札に空きができても再試行しない
  game.applyAction(st, { type: 'endTurn', discards: st.players[1].hand.slice(0, 3) });
  passTurn(st); // P0
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1 のターン開始
  check(st.players[1].hand.indexOf(victim) < 0,
    'M1.3-12: insurance must not retry at a later turn start (Q-20)');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 40).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all M1.3 checks OK');
}
