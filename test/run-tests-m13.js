// M1.2 の検証スクリプト（Node.js）。
// 実行：node test/run-tests-m13.js
// 対象：ChatGPT再レビューの残指摘 R-01〜R-12 と新規細則 Q-16〜Q-19。
//   R-01/Q-16 使用済みインスタンスのラウンド全体管理（所有者が変わっても再利用不可）
//   R-02 端数処理（割合計算ごとの小数点以下切り捨て）
//   R-03 アクションの原子性（不正な選択・キャンセルで状態と乱数を巻き戻す。Q-18）
//   R-04 スペシャル確定の状態遷移（setup フェイズ）
//   R-05 完成不可判定への回収・代替手段の反映／上級版の残り枚数内訳
//   R-06 保険証は手札14枚では回収不可
//   R-07 物まね芸人は条件不成立なら消費せず拒否
//   R-08/Q-19 召喚陣は上10枚に対象が無ければ使用不可
//   R-10 listLegalDeclarations のフェイズ・手番・残り回数検証
//   R-12 完成済みパターンの分類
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
function moveInstanceToHand(state, instanceId, p) {
  var idx = state.discardPile.indexOf(instanceId);
  if (idx < 0) throw new Error('instance not in discard: ' + instanceId);
  state.discardPile.splice(idx, 1);
  state.players[p].hand.push(instanceId);
}
function moveAllInstancesToDiscard(state, name) {
  var zones = [state.deck, state.players[0].hand, state.players[1].hand];
  zones.forEach(function (arr) {
    for (var i = arr.length - 1; i >= 0; i--) {
      if (state.cards[arr[i]] === name) state.discardPile.push(arr.splice(i, 1)[0]);
    }
  });
}
function freshMatch(extra) {
  return game.createMatch(Object.assign(
    { mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 42 }, extra || {}));
}
function passTurn(state) {
  game.applyAction(state, { type: 'draw', choice: 'deck' });
  game.applyAction(state, { type: 'endTurn', discards: [] });
}
function declarePattern(state, p, patternId) {
  var ids = game.findDeclaration(state, p, patternId);
  if (!ids) throw new Error('no declaration available for ' + patternId);
  game.applyAction(state, { type: 'declare', patternId: patternId, cardIds: ids });
  return ids;
}
function snapshot(state) {
  return JSON.stringify(state, function (k, v) { return k === 'deckData' ? undefined : v; });
}
function statusOf(st, p, patternId) {
  return game.patternStatus(st, p).filter(function (s) { return s.patternId === patternId; })[0];
}

// ===== R-01／Q-16：使用済みカードは所有者が変わっても再利用不可 =====
console.log('=== R-01 spent instances are round-wide ===');
(function () {
  // 効果使用済みカードを相手が取得しても、効果の再発動も完成宣言もできない
  var st = freshMatch({ seed: 211 });
  game.startMatch(st);
  var me = st.current, opp = 1 - me;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var jagaimo = giveCard(st, me, 'じゃがいも');
  game.applyAction(st, { type: 'cardEffect', cardId: jagaimo }); // 純増ドロー2枚
  check(game.isSpentInstance(st, jagaimo), 'R-01: effect-used instance should be marked spent');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  passTurn(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // 相手のターン
  moveInstanceToHand(st, jagaimo, opp); // 相手が回収して手札に入れた状況を作る
  expectRuleError(function () {
    game.applyAction(st, { type: 'cardEffect', cardId: jagaimo });
  }, 'R-01: opponent must not re-use the effect of a spent instance');
  ['ご飯', 'カレールー', '玉ねぎ', 'にんじん'].forEach(function (nm) { giveCard(st, opp, nm); });
  var curryIds = [jagaimo].concat(['ご飯', 'カレールー', '玉ねぎ', 'にんじん'].map(function (nm) {
    return st.players[opp].hand.filter(function (id) { return st.cards[id] === nm; })[0];
  }));
  expectRuleError(function () {
    game.applyAction(st, { type: 'declare', patternId: 'curry', cardIds: curryIds });
  }, 'R-01: opponent must not declare with a spent instance');
  // 相手の手札にある「使用済みでない」じゃがいもを取り除けば、割り当ては成立しない
  st.players[opp].hand.slice().forEach(function (id) {
    if (id !== jagaimo && st.cards[id] === 'じゃがいも') {
      st.players[opp].hand.splice(st.players[opp].hand.indexOf(id), 1);
      st.discardPile.push(id);
    }
  });
  check(game.findDeclaration(st, opp, 'curry') === null,
    'R-01: findDeclaration must not allocate a spent instance');

  // 完成使用済みの共有カード（ご飯）を相手が別パターン（カレーライス）に使えない
  var st2 = freshMatch({ seed: 212 });
  game.startMatch(st2);
  var me2 = st2.current, opp2 = 1 - me2;
  game.applyAction(st2, { type: 'draw', choice: 'deck' });
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st2, me2, nm); });
  var usedIds = declarePattern(st2, me2, 'washoku');
  var gohanUsed = usedIds.filter(function (id) { return st2.cards[id] === 'ご飯'; })[0];
  check(game.isSpentInstance(st2, gohanUsed), 'R-01: completion-used instance should be marked spent');
  game.applyAction(st2, { type: 'endTurn', discards: [] });
  passTurn(st2);
  game.applyAction(st2, { type: 'draw', choice: 'deck' }); // 相手のターン
  moveInstanceToHand(st2, gohanUsed, opp2);
  ['カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'].forEach(function (nm) { giveCard(st2, opp2, nm); });
  var others = ['カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'].map(function (nm) {
    return st2.players[opp2].hand.filter(function (id) { return st2.cards[id] === nm; })[0];
  });
  expectRuleError(function () {
    game.applyAction(st2, { type: 'declare', patternId: 'curry', cardIds: [gohanUsed].concat(others) });
  }, 'R-01: opponent must not re-allocate a completion-used shared card');
  // 相手の手札にある「使用済みでない」ご飯を取り除けば、割り当ては成立しない
  st2.players[opp2].hand.slice().forEach(function (id) {
    if (id !== gohanUsed && st2.cards[id] === 'ご飯') {
      st2.players[opp2].hand.splice(st2.players[opp2].hand.indexOf(id), 1);
      st2.discardPile.push(id);
    }
  });
  check(game.findDeclaration(st2, opp2, 'curry') === null,
    'R-01: findDeclaration must not allocate the completion-used shared card');
})();

// ===== R-02：端数処理（割合計算ごとの小数点以下切り捨て） =====
console.log('=== R-02 rounding ===');
(function () {
  var st = freshMatch({ seed: 213 });
  var pl = st.players[0];
  // 250点の半減＝125点
  pl.completed = [{ patternId: 'stationery', cardIds: [], baseScore: 250, addBonus: 0, halved: true }];
  var halved = game.computeRoundScore(st, 0, 0);
  check(halved.patternSum === 125, 'R-02: halving 250 should give 125, got ' + halved.patternSum);
  // 半減と途中点の連続：125点の途中点50%＝62点（切り捨て）
  var midway = game.computeRoundScore(st, 0, 1);
  check(midway.patternSum === 125 && midway.total === 62,
    'R-02: midway 50% of 125 should give 62, got patternSum=' + midway.patternSum + ' total=' + midway.total);
  // 250点への金庫+10%＝+25点
  pl.completed = [{ patternId: 'stationery', cardIds: [], baseScore: 250, addBonus: 0, halved: false }];
  pl.flags.vault = true;
  var vault250 = game.computeRoundScore(st, 0, 0);
  check(vault250.patternSum === 275, 'R-02: vault on 250 should add 25 (total 275), got ' + vault250.patternSum);
  // 390点への金庫+10%＝+39点（10点単位切り捨てではない）
  pl.completed = [{ patternId: 'seasons', cardIds: [], baseScore: 390, addBonus: 0, halved: false }];
  var vault390 = game.computeRoundScore(st, 0, 0);
  check(vault390.patternSum === 429, 'R-02: vault on 390 should give 429, got ' + vault390.patternSum);
})();

// ===== R-03／Q-18：アクションの原子性（状態・使用回数・乱数の巻き戻し） =====
console.log('=== R-03 action atomicity ===');
(function () {
  var st = freshMatch({ seed: 216 });
  game.startMatch(st);
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var me = st.current;
  var gohan = giveCard(st, me, 'ご飯'); // 中ドロー（2枚引いて1枚捨てる）
  var before = snapshot(st);
  var badDecide = function (player, query) {
    if (query.kind === 'discardFromHand') return []; // 枚数不足の不正な選択
    return null;
  };
  expectRuleError(function () {
    game.applyAction(st, { type: 'cardEffect', cardId: gohan }, badDecide);
  }, 'R-03: invalid selection should throw');
  check(snapshot(st) === before,
    'R-03: state (hand/deck/discards/counters/rng) must be fully restored after an invalid selection');
  check(st.turnState.cardEffectsUsed === 0, 'R-03: effect-use counter must be rolled back');
  check(st.players[me].hand.indexOf(gohan) >= 0, 'R-03: cost card must be back in hand');

  // Q-18：選択の確定前に decide がキャンセル（例外）した場合も、状態と乱数が巻き戻る
  var cancelDecide = function (player, query) {
    if (query.kind === 'discardFromHand') throw new Error('user cancel');
    return null;
  };
  var threw = null;
  try {
    game.applyAction(st, { type: 'cardEffect', cardId: gohan }, cancelDecide);
  } catch (e) { threw = e; }
  check(threw && threw.message === 'user cancel' && !game.isRuleViolation(threw),
    'Q-18: cancel error should propagate as-is');
  check(snapshot(st) === before, 'Q-18: state and rng must be rolled back on cancel');
})();

// ===== R-04：スペシャル確定の状態遷移（setup フェイズ） =====
// 開始順序は Q-22 で「デッキ決定→スペシャル選択・確定→初期手札配布→対戦開始」に
// 分離された（M1.3）：createMatch は setup まで、startMatch で確定・配札する。
console.log('=== R-04 specials setup phase ===');
(function () {
  var stS = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 217 });
  check(stS.phase === 'setup', 'R-04: match should start in setup phase, got ' + stS.phase);
  expectRuleError(function () {
    game.chooseSpecials(stS, 0, ['okawari', 'higasa', 'tatsumaki', 'nozoki', 'kinko']);
  }, 'R-04: simple mode must not allow choosing specials');

  var st = freshMatch({ seed: 217 });
  check(st.phase === 'setup', 'R-04: advanced match should start in setup phase');
  game.chooseSpecials(st, 0, ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'nozoki']);
  check(st.players[0].specials.map(function (s) { return s.id; }).join(',') ===
    'kekkai,hayaoki,higasa,tatsumaki,nozoki', 'R-04: setup-phase choice should be applied');
  expectRuleError(function () {
    game.chooseSpecials(st, 0, ['kekkai', 'kekkai', 'higasa', 'tatsumaki', 'nozoki']);
  }, 'R-04: invalid choice in setup should be rejected');
  game.startMatch(st); // スペシャル確定・配札（setup が閉じる）
  expectRuleError(function () {
    game.chooseSpecials(st, 1, ['kekkai', 'hayaoki', 'higasa', 'tatsumaki', 'nozoki']);
  }, 'R-04: choosing specials after the game started must be rejected');
})();

// ===== R-05：完成不可の判定（選択ドローで拾えるカードは完成不可にしない） =====
console.log('=== R-05 availability with recovery/substitute means ===');
(function () {
  function setup(choiceDraw, seed) {
    var st = game.createMatch({ mode: 'advanced', choiceDraw: choiceDraw, length: 'standard', deckId: 'deck1', seed: seed });
    game.setSpecials(st, {
      0: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki'],
      1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
    });
    game.startMatch(st);
    var me = st.current;
    giveCard(st, me, '傘'); // 雨の日（雨＋傘）の傘だけ持っている状態
    moveAllInstancesToDiscard(st, '鉛筆');   // 回収系カードを全て捨て札へ（所在を確定させる）
    moveAllInstancesToDiscard(st, '消しゴム');
    moveAllInstancesToDiscard(st, '雨');     // 不足カード「雨」は全て捨て札。一番上も雨
    st.reshuffled = true; // リシャッフルは使い切り済み
    return { st: st, me: me };
  }
  var on = setup(true, 218);
  check(statusOf(on.st, on.me, 'rainyday').availability === 'hard',
    'R-05: card on top of discard with choice draw ON should be hard, got ' +
    statusOf(on.st, on.me, 'rainyday').availability);
  var off = setup(false, 218);
  check(statusOf(off.st, off.me, 'rainyday').availability === 'impossible',
    'R-05: same setup with choice draw OFF should be impossible, got ' +
    statusOf(off.st, off.me, 'rainyday').availability);

  // 上級版の残り枚数内訳（breakdown）。シンプル版には付けない
  var bd = statusOf(on.st, on.me, 'rainyday').breakdown;
  check(Array.isArray(bd) && bd.length === 1 && bd[0].name === '雨' &&
    bd[0].need === 1 && bd[0].discard === 3 && bd[0].unknown === 0,
    'R-05: advanced breakdown mismatch: ' + JSON.stringify(bd));
  var stSimple = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 218 });
  check(game.patternStatus(stSimple, 0)[0].breakdown === undefined,
    'R-05: simple mode should not include breakdown');
})();

// ===== R-06：保険証は手札14枚では回収できない =====
// M1.3で Q-20 が確定：回収機会は次の自分のターン開始時の1回のみで、
// 上限で回収できなかった場合は再試行せず終了する（旧・再試行仕様から変更）。
console.log('=== R-06 insurance at full hand ===');
(function () {
  var st = freshMatch({ seed: 219 });
  game.setSpecials(st, {
    0: ['tatsumaki', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['hokensho', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  game.startMatch(st);
  passTurn(st); // P0
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1
  game.applyAction(st, { type: 'special', specialId: 'hokensho' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P0
  var handBefore = st.players[1].hand.slice();
  game.applyAction(st, { type: 'special', specialId: 'tatsumaki' });
  var victim = handBefore.filter(function (id) { return st.players[1].hand.indexOf(id) < 0; })[0];
  check(victim && st.discardPile.indexOf(victim) >= 0, 'R-06 setup: victim should be in the discard pile');
  game.applyAction(st, { type: 'endTurn', discards: [] });
  setHandSize(st, 1, 14); // P1 の手札を上限いっぱいにしておく
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1 のターン開始（回収判定）
  check(st.players[1].hand.indexOf(victim) < 0,
    'R-06: insurance must not return the card while the hand is at the limit (14)');
  check(st.discardPile.indexOf(victim) >= 0, 'R-06: unrecovered card should stay in the discard pile');
  // Q-20：手札に空きができても再試行しない。記録は消費され、カードは戻らない
  game.applyAction(st, { type: 'endTurn', discards: st.players[1].hand.slice(0, 3) });
  passTurn(st); // P0
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1 のターン開始
  check(st.players[1].hand.indexOf(victim) < 0,
    'Q-20: insurance must not retry the recovery at a later turn start');
  check(st.discardPile.indexOf(victim) >= 0, 'Q-20: unrecovered card should stay in the discard pile');
  check(!st.players[1].flags.insuranceCard, 'Q-20: insurance record should be consumed');
})();

// ===== R-07：物まね芸人は条件不成立なら消費されず、別のスペシャルは使える =====
console.log('=== R-07 mimic rejection ===');
(function () {
  var st = freshMatch({ seed: 220 });
  game.setSpecials(st, {
    0: ['kishikaisei', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['mimic', 'higasa', 'nozoki', 'mushimegane', 'hayaoki']
  });
  game.startMatch(st);
  st.scores = [0, 500]; // P0 が負けている → 起死回生が使える
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  game.applyAction(st, { type: 'special', specialId: 'kishikaisei' });
  game.applyAction(st, { type: 'endTurn', discards: [] });
  game.applyAction(st, { type: 'draw', choice: 'deck' }); // P1（勝っている側）
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'mimic' });
  }, 'R-07: mimic without meeting the source condition must be rejected');
  check(st.players[1].specials.filter(function (s) { return s.id === 'mimic'; })[0].used === false,
    'R-07: rejected mimic must not be consumed');
  check(st.turnState.specialsUsed === 0, 'R-07: rejected mimic must not consume the effect frame');
  game.applyAction(st, { type: 'special', specialId: 'higasa' }); // 別のスペシャルは使える
  check(st.players[1].shields.length === 1, 'R-07: another special should still be usable after the rejection');
})();

// ===== R-08／Q-19：召喚陣は上10枚に対象が無ければ使用不可 =====
console.log('=== R-08 shokanjin top-10 gate ===');
(function () {
  var st = freshMatch({ seed: 221 });
  game.setSpecials(st, {
    0: ['shokanjin', 'higasa', 'nozoki', 'mushimegane', 'hayaoki'],
    1: ['higasa', 'tatsumaki', 'nozoki', 'mushimegane', 'hayaoki']
  });
  game.startMatch(st);
  var me = st.current;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  var gohan = giveCard(st, me, 'ご飯');
  // 手札を ご飯 だけにする（進行中パターンは和朝食とカレーライスだけになる）
  st.players[me].hand.slice().forEach(function (id) {
    if (id !== gohan) {
      st.players[me].hand.splice(st.players[me].hand.indexOf(id), 1);
      st.discardPile.push(id);
    }
  });
  // 山札の上10枚に不足カード（味噌汁・焼き魚・カレールー・じゃがいも・玉ねぎ・にんじん）を入れない
  var missingSet = { '味噌汁': 1, '焼き魚': 1, 'カレールー': 1, 'じゃがいも': 1, '玉ねぎ': 1, 'にんじん': 1 };
  var unsafe = [], safe = [];
  st.deck.forEach(function (id) { (missingSet[st.cards[id]] ? unsafe : safe).push(id); });
  check(safe.length >= 10, 'R-08 setup: not enough safe cards in deck');
  st.deck = unsafe.concat(safe);
  expectRuleError(function () {
    game.applyAction(st, { type: 'special', specialId: 'shokanjin' });
  }, 'R-08: shokanjin without a target in the top 10 must be rejected');
  check(st.players[me].specials.filter(function (s) { return s.id === 'shokanjin'; })[0].used === false,
    'R-08: rejected shokanjin must not be consumed');
  // 対照：不足カードを1枚、上10枚に入れれば使える
  var misoIdx = st.deck.findIndex(function (id) { return st.cards[id] === '味噌汁'; });
  st.deck.push(st.deck.splice(misoIdx, 1)[0]);
  game.applyAction(st, { type: 'special', specialId: 'shokanjin' });
  check(st.players[me].hand.some(function (id) { return st.cards[id] === '味噌汁'; }),
    'R-08: shokanjin should fetch the missing card once it is inside the top 10');
})();

// ===== R-10：listLegalDeclarations の検証 =====
console.log('=== R-10 listLegalDeclarations guards ===');
(function () {
  var st = freshMatch({ seed: 222 });
  game.startMatch(st);
  var me = st.current, opp = 1 - me;
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  ['ご飯', '味噌汁', '焼き魚'].forEach(function (nm) { giveCard(st, me, nm); });
  declarePattern(st, me, 'washoku'); // 宣言回数を使い切る
  ['ご飯', 'カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'].forEach(function (nm) { giveCard(st, me, nm); });
  check(game.listLegalDeclarations(st, me).length === 0,
    'R-10: no candidates should be listed after the declaration count is used up');
  // 手札15枚（完成効果のドロー込み）のため、超過分1枚を捨てて終了する
  game.applyAction(st, { type: 'endTurn', discards: st.players[me].hand.slice(0, 1) });
  check(game.listLegalDeclarations(st, me).length === 0,
    'R-10: no candidates should be listed on the opponent\'s turn');
  check(game.listLegalDeclarations(st, opp).length === 0,
    'R-10: no candidates should be listed during the draw phase');

  // ラウンド終了後はどちらのプレイヤーにも候補を返さない
  var st2 = freshMatch({ seed: 223 });
  game.startMatch(st2);
  var decide = cpu.makeDecide(st2, ['normal', 'normal']);
  var guard = 0;
  while (st2.phase !== 'roundEnd' && guard++ < 5000) cpu.takeTurn(st2, ['normal', 'normal'], decide);
  check(st2.phase === 'roundEnd', 'R-10 setup: round did not end');
  check(game.listLegalDeclarations(st2, 0).length === 0 &&
    game.listLegalDeclarations(st2, 1).length === 0,
    'R-10: no candidates should be listed after the round ended');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 40).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all M1.2 checks OK');
}
