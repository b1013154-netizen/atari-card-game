// 暫定完成効果18件の確定（2026-12-19、ChatGPT確定案）の検証スクリプト（Node.js）。
// 実行：node test/run-tests-m16.js
// 対象：デッキ2〜6の暫定完成効果18パターンを確定形に差し替え、必要なエンジン拡張
// （recover の usableOnly／cardGroup 'person'、takeFromTop の matchHand、
// draw の nWhenBehind、recover の drawAfter）を検証する。
// 確定内容の記録：~/workspace/card-game-design/scoring-v3-final.md 第6項。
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

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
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
function clearDiscard(state) {
  while (state.discardPile.length) state.deck.unshift(state.discardPile.pop());
}
// 手札を指定したカードだけにする（余りは山札の下へ戻す）
function setHand(state, p, names) {
  var pl = state.players[p];
  while (pl.hand.length) state.deck.unshift(pl.hand.pop());
  return names.map(function (nm) { return giveCard(state, p, nm); });
}
function startedMatch(config) {
  var st = game.createMatch(Object.assign(
    { mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 42 }, config || {}));
  game.startMatch(st);
  return st;
}
// 現在のプレイヤーがドローしてアクションフェイズに入った状態にする
function beginAction(st) {
  game.applyAction(st, { type: 'draw', choice: 'deck' });
  return st.current;
}
// 構成カードを手札にそろえてから完成宣言する。
// 戻り値の handBefore／discardBefore は「そろえた直後・宣言前」の枚数で、
// 効果のネット増減はこれを基準に測る。
function declareWith(st, p, patternId, names, decide) {
  var ids = names.map(function (nm) {
    var inHand = st.players[p].hand.filter(function (id) { return st.cards[id] === nm; })[0];
    return inHand || giveCard(st, p, nm);
  });
  var handBefore = st.players[p].hand.length;
  var discardBefore = st.discardPile.length;
  game.applyAction(st, { type: 'declare', patternId: patternId, cardIds: ids }, decide);
  return { ids: ids, handBefore: handBefore, discardBefore: discardBefore };
}
function patternOf(deckId, patternId) {
  return globalThis.Agari.decks[deckId].patterns.filter(function (p) { return p.id === patternId; })[0];
}
function effectEq(actual, expected) {
  function canon(o) {
    return Object.keys(o).sort().map(function (k) { return k + '=' + JSON.stringify(o[k]); }).join(',');
  }
  return !!actual && canon(actual) === canon(expected);
}

// ===== データ照合：18件の完成効果が確定形と一致する =====
console.log('=== M16-0 confirmed completion effects in deck data (18 patterns) ===');
(function () {
  var table = [
    ['deck2', 'herogear', { type: 'shield', n: 1 }],
    ['deck2', 'adventurers', { type: 'draw', n: 2 }],
    ['deck2', 'dragonbirth', { type: 'draw', n: 2 }],
    ['deck2', 'fourattributes', { type: 'drawThenDiscard', draw: 3, discard: 1 }],
    ['deck3', 'kiyosu', { type: 'shield', n: 1 }],
    ['deck2', 'vampireweak', { type: 'shield', n: 2 }],
    ['deck2', 'phoenixrebirth', { type: 'recover', mode: 'random', usableOnly: true, drawAfter: 1 }],
    ['deck3', 'dna', { type: 'takeFromTop', n: 10, matchHand: true, usableOnly: true }],
    ['deck6', 'dna', { type: 'takeFromTop', n: 10, matchHand: true, usableOnly: true }],
    ['deck3', 'nobel1903', { type: 'takeFromTop', n: 5 }],
    ['deck3', 'apollo11', { type: 'draw', n: 3 }],
    ['deck2', 'summoning', { type: 'takeFromTop', n: 10 }],
    ['deck2', 'broomwizard', { type: 'takeFromTop', n: 3 }],
    ['deck4', 'broomwizard', { type: 'takeFromTop', n: 3 }],
    ['deck5', 'broomwizard', { type: 'takeFromTop', n: 3 }],
    ['deck3', 'historyclass', { type: 'recover', mode: 'choice', cardGroup: 'person', usableOnly: true }],
    ['deck4', 'zoo', { type: 'peekOpponentHand' }],
    ['deck4', 'tortoisehare', { type: 'draw', n: 1, nWhenBehind: 2 }],
    ['deck5', 'tortoisehare', { type: 'draw', n: 1, nWhenBehind: 2 }],
    ['deck5', 'lumiere', { type: 'peekOpponent', n: 2 }],
    ['deck6', 'stationeryset', { type: 'recover', mode: 'choice', usableOnly: true }],
    ['deck6', 'timetable', { type: 'draw', n: 3 }]
  ];
  table.forEach(function (row) {
    var pat = patternOf(row[0], row[1]);
    check(!!pat, 'M16-0: pattern missing ' + row[0] + '/' + row[1]);
    if (pat) {
      check(effectEq(pat.effect, row[2]),
        'M16-0: ' + row[0] + '/' + row[1] + ' (' + pat.name + ') effect ' +
        JSON.stringify(pat.effect) + ' != confirmed ' + JSON.stringify(row[2]));
    }
  });
  // personCards（デッキ3）：31種、全てデッキ3のカードで、非人物を含まない
  var d3 = globalThis.Agari.decks.deck3;
  check(Array.isArray(d3.personCards), 'M16-0: deck3.personCards is not defined');
  if (Array.isArray(d3.personCards)) {
    check(d3.personCards.length === 31,
      'M16-0: deck3.personCards should have 31 entries, got ' + d3.personCards.length);
    var member = {};
    d3.patterns.forEach(function (pat) { pat.cards.forEach(function (nm) { member[nm] = true; }); });
    d3.personCards.forEach(function (nm) {
      check(!!member[nm], 'M16-0: personCards contains a non-deck3 card: ' + nm);
    });
    ['織田信長', 'マリー・キュリー', 'ジョン・レノン'].forEach(function (nm) {
      check(d3.personCards.indexOf(nm) >= 0, 'M16-0: personCards should include ' + nm);
    });
    ['タイムマシン', '教科書', '松島', 'アデニン', 'アメリカ', '尾張家', 'エジプト文明'].forEach(function (nm) {
      check(d3.personCards.indexOf(nm) < 0, 'M16-0: personCards must not include ' + nm);
    });
  }
})();

// ===== 1〜3：シールド／ドローの基本形（デッキ2・3） =====
console.log('=== M16-1 shield and draw confirmations (deck2/3) ===');
(function () {
  // 勇者の装備＝シールド1つ
  var st = startedMatch({ deckId: 'deck2', seed: 501 });
  var me = beginAction(st);
  var sh0 = st.players[me].shields.length;
  declareWith(st, me, 'herogear', ['勇者', '聖剣', '聖なる盾']);
  check(st.players[me].shields.length === sh0 + 1, 'M16-1: 勇者の装備 should add 1 shield');

  // 冒険者パーティー＝2枚ドロー
  st = startedMatch({ deckId: 'deck2', seed: 502 });
  me = beginAction(st);
  var r = declareWith(st, me, 'adventurers', ['戦士', '魔法使い', '僧侶', '盗賊']);
  check(st.players[me].hand.length === r.handBefore - 4 + 2,
    'M16-1: 冒険者パーティー should net -4+2, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 2));

  // ドラゴンの誕生＝2枚ドロー
  st = startedMatch({ deckId: 'deck2', seed: 503 });
  me = beginAction(st);
  r = declareWith(st, me, 'dragonbirth', ['ドラゴンの卵', '幼竜', '成竜']);
  check(st.players[me].hand.length === r.handBefore - 3 + 2,
    'M16-1: ドラゴンの誕生 should net -3+2, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 1));

  // 清洲同盟＝シールド1つ
  st = startedMatch({ deckId: 'deck3', seed: 504 });
  me = beginAction(st);
  sh0 = st.players[me].shields.length;
  declareWith(st, me, 'kiyosu', ['織田信長', '徳川家康']);
  check(st.players[me].shields.length === sh0 + 1, 'M16-1: 清洲同盟 should add 1 shield');

  // 吸血鬼の弱点セット＝シールド2つ
  st = startedMatch({ deckId: 'deck2', seed: 505 });
  me = beginAction(st);
  sh0 = st.players[me].shields.length;
  declareWith(st, me, 'vampireweak', ['ニンニク', '十字架', '聖水']);
  check(st.players[me].shields.length === sh0 + 2,
    'M16-1: 吸血鬼の弱点セット should add 2 shields, got ' + (st.players[me].shields.length - sh0));
})();

// ===== 4：四大属性魔法＝3枚引いて1枚捨てる =====
console.log('=== M16-2 fourattributes draws 3 and discards 1 (deck2) ===');
(function () {
  var st = startedMatch({ deckId: 'deck2', seed: 506 });
  var me = beginAction(st);
  var r = declareWith(st, me, 'fourattributes', ['炎魔法', '水魔法', '風魔法', '土魔法']);
  check(st.players[me].hand.length === r.handBefore - 4 + 3 - 1,
    'M16-2: hand should net -4+3-1, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 2));
  check(st.discardPile.length === r.discardBefore + 4 + 1,
    'M16-2: discard should grow by 4 declared + 1 discarded, got ' + st.discardPile.length + ' vs ' + (r.discardBefore + 5));
})();

// ===== 7：フェニックスの再生＝使用可能な捨て札をランダム回収＋1枚ドロー =====
console.log('=== M16-3 phoenixrebirth recovers only usable discards, then draws (deck2) ===');
(function () {
  // (a) 使用可能な捨て札が1枚だけある場合、その1枚を回収して1枚引く
  var st = startedMatch({ deckId: 'deck2', seed: 507 });
  var me = beginAction(st);
  clearDiscard(st);
  var usable = instancesOf(st, '剣').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, usable, st.discardPile);
  var r = declareWith(st, me, 'phoenixrebirth', ['炎', '灰', '金の卵']);
  check(st.players[me].hand.indexOf(usable) >= 0,
    'M16-3a: the only usable discard should be recovered');
  check(st.players[me].hand.length === r.handBefore - 3 + 1 + 1,
    'M16-3a: hand should net -3+1(recover)+1(draw), got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 1));

  // (b) 捨て札が全て消費済みなら回収は不発でもドローは実行される
  st = startedMatch({ deckId: 'deck2', seed: 508 });
  me = beginAction(st);
  clearDiscard(st);
  var spent = instancesOf(st, '剣').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, spent, st.discardPile);
  st.spentInstances[spent] = true;
  r = declareWith(st, me, 'phoenixrebirth', ['炎', '灰', '金の卵']);
  check(st.players[me].hand.length === r.handBefore - 3 + 1,
    'M16-3b: hand should net -3+1(draw only), got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 2));
  check(st.discardPile.indexOf(spent) >= 0,
    'M16-3b: the spent discard must not be recovered');
})();

// ===== 8：DNAの四塩基＝上10枚から手札と同種（使用可能）を獲得 =====
console.log('=== M16-4 dna takeFromTop matchHand/usableOnly (deck3) ===');
(function () {
  // (a) 手札の使用可能なカードと同種だけが候補になり、その実物を獲得する
  var st = startedMatch({ deckId: 'deck3', seed: 509 });
  var me = beginAction(st);
  setHand(st, me, ['アデニン', 'チミン', 'グアニン', 'シトシン', '織田信長']);
  var target = instancesOf(st, '織田信長').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, target, st.deck); // 山札の一番上（末尾）へ
  var seenQuery = null;
  var decide = function (player, query) {
    if (query.kind === 'pickFromTop') { seenQuery = query; return query.cards[0]; }
    return null;
  };
  declareWith(st, me, 'dna', ['アデニン', 'チミン', 'グアニン', 'シトシン'], decide);
  check(!!seenQuery, 'M16-4a: takeFromTop should ask for a pick');
  if (seenQuery) {
    check(seenQuery.cards.length >= 1, 'M16-4a: candidates should not be empty');
    check(seenQuery.cards.every(function (id) { return st.cards[id] === '織田信長'; }),
      'M16-4a: candidates must be limited to names matching usable hand cards');
  }
  check(st.players[me].hand.some(function (id) { return st.cards[id] === '織田信長'; }) &&
        st.players[me].hand.length === 2,
    'M16-4a: hand should hold the kept 織田信長 plus the acquired one, got ' + st.players[me].hand.length);

  // (b) 上10枚の同種カードが全て消費済みなら不発（獲得なし）
  st = startedMatch({ deckId: 'deck3', seed: 510 });
  me = beginAction(st);
  setHand(st, me, ['アデニン', 'チミン', 'グアニン', 'シトシン', '織田信長']);
  instancesOf(st, '織田信長').forEach(function (id) {
    if (st.deck.indexOf(id) >= 0) st.spentInstances[id] = true;
  });
  var spentTop = instancesOf(st, '織田信長').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, spentTop, st.deck); // 消費済みの実物を一番上へ
  declareWith(st, me, 'dna', ['アデニン', 'チミン', 'グアニン', 'シトシン']);
  check(st.players[me].hand.length === 1,
    'M16-4b: with only spent copies in the top 10 the effect should fizzle, hand got ' +
    st.players[me].hand.length);
  check(st.players[me].completed.length === 1, 'M16-4b: the pattern itself should complete');
})();

// ===== 9〜12：takeFromTop の枚数（ノーベル／アポロ／召喚の儀式／箒） =====
console.log('=== M16-5 takeFromTop ranges and apollo draw (deck2/3) ===');
(function () {
  // 1903年ノーベル物理学賞＝上5枚から1枚
  var st = startedMatch({ deckId: 'deck3', seed: 511 });
  var me = beginAction(st);
  var seen = null;
  var decide = function (player, query) {
    if (query.kind === 'pickFromTop') { seen = query; return query.cards[0]; }
    return null;
  };
  var r = declareWith(st, me, 'nobel1903', ['アンリ・ベクレル', 'ピエール・キュリー', 'マリー・キュリー'], decide);
  check(!!seen && seen.cards.length <= 5 && seen.cards.length >= 1,
    'M16-5: nobel1903 candidates should be within the top 5, got ' + (seen && seen.cards.length));
  check(st.players[me].hand.length === r.handBefore - 3 + 1,
    'M16-5: nobel1903 should net -3+1, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 2));

  // アポロ11号の搭乗員＝3枚ドロー
  st = startedMatch({ deckId: 'deck3', seed: 512 });
  me = beginAction(st);
  r = declareWith(st, me, 'apollo11', ['ニール・アームストロング', 'バズ・オルドリン', 'マイケル・コリンズ']);
  check(st.players[me].hand.length === r.handBefore - 3 + 3,
    'M16-5: apollo11 should net -3+3, got ' + st.players[me].hand.length + ' vs ' + r.handBefore);

  // 召喚の儀式＝上10枚から1枚
  st = startedMatch({ deckId: 'deck2', seed: 513 });
  me = beginAction(st);
  seen = null;
  r = declareWith(st, me, 'summoning', ['魔法陣', 'ろうそく', '魔導書'], decide);
  check(!!seen && seen.cards.length <= 10 && seen.cards.length >= 1,
    'M16-5: summoning candidates should be within the top 10, got ' + (seen && seen.cards.length));
  check(st.players[me].hand.length === r.handBefore - 3 + 1,
    'M16-5: summoning should net -3+1, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 2));

  // 魔法の箒と魔法使い＝上3枚から1枚
  st = startedMatch({ deckId: 'deck2', seed: 514 });
  me = beginAction(st);
  seen = null;
  r = declareWith(st, me, 'broomwizard', ['魔法使い', '魔法の箒'], decide);
  check(!!seen && seen.cards.length <= 3 && seen.cards.length >= 1,
    'M16-5: broomwizard candidates should be within the top 3, got ' + (seen && seen.cards.length));
  check(st.players[me].hand.length === r.handBefore - 2 + 1,
    'M16-5: broomwizard should net -2+1, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 1));
})();

// ===== 13：歴史の体験授業＝使用可能な人物カードだけを選択回収 =====
console.log('=== M16-6 historyclass recovers usable person cards only (deck3) ===');
(function () {
  // (a) 人物カードだけが候補になり、選んだ人物カードを回収する
  var st = startedMatch({ deckId: 'deck3', seed: 515 });
  var me = beginAction(st);
  clearDiscard(st);
  var person = instancesOf(st, '近藤勇').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  var nonPerson = instancesOf(st, '松島').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, person, st.discardPile);
  moveInstance(st, nonPerson, st.discardPile);
  var seen = null;
  var decide = function (player, query) {
    if (query.kind === 'pickFromDiscard') { seen = query; return person; }
    return null;
  };
  declareWith(st, me, 'historyclass', ['タイムマシン', '教科書', '織田信長'], decide);
  check(!!seen, 'M16-6a: recover should ask for a pick');
  if (seen) {
    check(seen.cards.indexOf(person) >= 0, 'M16-6a: the person card should be a candidate');
    check(seen.cards.indexOf(nonPerson) < 0, 'M16-6a: non-person cards must not be candidates');
  }
  check(st.players[me].hand.indexOf(person) >= 0, 'M16-6a: the person card should be recovered');
  check(st.discardPile.indexOf(nonPerson) >= 0, 'M16-6a: the non-person card should stay in the discard pile');

  // (b) 人物カードが捨て札に無ければ効果は不発でも完成は成立する
  st = startedMatch({ deckId: 'deck3', seed: 516 });
  me = beginAction(st);
  clearDiscard(st);
  nonPerson = instancesOf(st, '松島').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, nonPerson, st.discardPile);
  var r = declareWith(st, me, 'historyclass', ['タイムマシン', '教科書', '織田信長']);
  check(st.players[me].completed.length === 1, 'M16-6b: the pattern should complete even when the effect fizzles');
  check(st.players[me].hand.length === r.handBefore - 3,
    'M16-6b: hand should net -3 (no recovery), got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 3));
  check(st.discardPile.indexOf(nonPerson) >= 0, 'M16-6b: the non-person card must not be recovered');
})();

// ===== 14・16：情報系（動物園の人気者／リュミエール兄弟） =====
console.log('=== M16-7 zoo peeks the whole opponent hand, lumiere peeks 2 (deck4/5) ===');
(function () {
  var st = startedMatch({ deckId: 'deck4', seed: 517 });
  var me = beginAction(st);
  var opp = 1 - me;
  var oppHandNames = st.players[opp].hand.map(function (id) { return st.cards[id]; }).sort();
  var k0 = st.players[me].knowledge.length;
  declareWith(st, me, 'zoo', ['パンダ', 'ライオン', 'キリン', 'ゾウ']);
  var entry = st.players[me].knowledge[st.players[me].knowledge.length - 1];
  check(st.players[me].knowledge.length === k0 + 1 && !!entry && entry.type === 'opponentHand',
    'M16-7: zoo should record a full opponent-hand peek');
  if (entry) {
    check(JSON.stringify(entry.cards.slice().sort()) === JSON.stringify(oppHandNames),
      'M16-7: zoo should reveal every card in the opponent hand');
  }

  st = startedMatch({ deckId: 'deck5', seed: 518 });
  me = beginAction(st);
  k0 = st.players[me].knowledge.length;
  declareWith(st, me, 'lumiere', ['オーギュスト・リュミエール', 'ルイ・リュミエール']);
  entry = st.players[me].knowledge[st.players[me].knowledge.length - 1];
  check(st.players[me].knowledge.length === k0 + 1 && !!entry && entry.type === 'opponentHandSample',
    'M16-7: lumiere should record an opponent-hand sample peek');
  if (entry) {
    check(entry.cards.length === 2,
      'M16-7: lumiere should peek exactly 2 cards, got ' + entry.cards.length);
  }
})();

// ===== 15：ウサギとカメ＝劣勢なら2枚ドロー =====
console.log('=== M16-8 tortoisehare draws 2 only when behind on patterns (deck4) ===');
(function () {
  // (a) 同数（相手0・自分はこれが1つ目）なら1枚
  var st = startedMatch({ deckId: 'deck4', seed: 519 });
  var me = beginAction(st);
  var r = declareWith(st, me, 'tortoisehare', ['ウサギ', 'カメ']);
  check(st.players[me].hand.length === r.handBefore - 2 + 1,
    'M16-8a: not behind should draw 1, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 1));

  // (b) 相手が2つ完成済みで、自分はこれが1つ目（完成直後でも劣勢）なら2枚
  st = startedMatch({ deckId: 'deck4', seed: 520 });
  me = beginAction(st);
  var opp = 1 - me;
  st.players[opp].completed.push(
    { patternId: 'dummy1', cardIds: [], baseScore: 0, addBonus: 0, halved: false },
    { patternId: 'dummy2', cardIds: [], baseScore: 0, addBonus: 0, halved: false });
  r = declareWith(st, me, 'tortoisehare', ['ウサギ', 'カメ']);
  check(st.players[me].completed.length === 1, 'M16-8b: tortoisehare should be the first completion');
  check(st.players[me].hand.length === r.handBefore - 2 + 2,
    'M16-8b: behind (1 vs 2 after completing) should draw 2, got ' + st.players[me].hand.length + ' vs ' + r.handBefore);
})();

// ===== 17・18：文房具セット／時間割（デッキ6） =====
console.log('=== M16-9 stationeryset usable-only recovery and timetable draw 3 (deck6) ===');
(function () {
  // (a) 使用可能な捨て札だけが候補になり、選んで回収する
  var st = startedMatch({ deckId: 'deck6', seed: 521 });
  var me = beginAction(st);
  clearDiscard(st);
  var usable = instancesOf(st, '桜').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  var spent = instancesOf(st, '桜').filter(function (id) { return st.deck.indexOf(id) >= 0 && id !== usable; })[0];
  moveInstance(st, usable, st.discardPile);
  moveInstance(st, spent, st.discardPile);
  st.spentInstances[spent] = true;
  var seen = null;
  var decide = function (player, query) {
    if (query.kind === 'pickFromDiscard') { seen = query; return usable; }
    return null;
  };
  declareWith(st, me, 'stationeryset', ['鉛筆', '消しゴム', '定規', 'ノート'], decide);
  check(!!seen, 'M16-9a: recover should ask for a pick');
  if (seen) {
    check(seen.cards.indexOf(usable) >= 0, 'M16-9a: the usable discard should be a candidate');
    check(seen.cards.indexOf(spent) < 0, 'M16-9a: the spent discard must not be a candidate');
  }
  check(st.players[me].hand.indexOf(usable) >= 0, 'M16-9a: the usable discard should be recovered');
  check(st.discardPile.indexOf(spent) >= 0, 'M16-9a: the spent discard should stay in the discard pile');

  // (b) 使用可能な捨て札が無ければ不発
  st = startedMatch({ deckId: 'deck6', seed: 522 });
  me = beginAction(st);
  clearDiscard(st);
  spent = instancesOf(st, '桜').filter(function (id) { return st.deck.indexOf(id) >= 0; })[0];
  moveInstance(st, spent, st.discardPile);
  st.spentInstances[spent] = true;
  var r = declareWith(st, me, 'stationeryset', ['鉛筆', '消しゴム', '定規', 'ノート']);
  check(st.players[me].hand.length === r.handBefore - 4,
    'M16-9b: hand should net -4 (no recovery), got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 4));
  check(st.players[me].completed.length === 1, 'M16-9b: the pattern should complete');

  // 時間割＝3枚ドロー
  st = startedMatch({ deckId: 'deck6', seed: 523 });
  me = beginAction(st);
  r = declareWith(st, me, 'timetable', ['国語', '数学', '理科', '社会', '英語']);
  check(st.players[me].hand.length === r.handBefore - 5 + 3,
    'M16-9c: timetable should net -5+3, got ' + st.players[me].hand.length + ' vs ' + (r.handBefore - 2));
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 40).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all M16 checks OK');
}
