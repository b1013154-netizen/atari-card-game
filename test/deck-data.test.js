// デッキデータ検証スクリプト（Node.js）。
// 実行：node test/deck-data.test.js
// 照合先（正本）：
// - docs/scoring-v3-final.md 第1項（山札総数・カード種数）、第4項（デッキ別得点表：
//   パターンごとの得点と構成カードのコピー数列）、第5項（上がりボーナス・どんでん返し目安）
// - docs/deck-compositions.md（デッキ構成。デッキ6は scoring-v3-final.md 第2項の削減後18件）
// - docs/card-effects.md 第4項（カード個別効果の有無と simple 付けの原則）
// 確認内容：
// (1) デッキごとに、パターン数・カード種数・共有カード数・山札総数（エンジンの
//     コピー数ルール：2パターン以上に属するカードは3枚、それ以外は2枚）が確定値と一致
// (2) パターンごとに、名前・得点・コピー数列が scoring-v3-final.md 第4項と一致
// (3) 全ての構成カードにカード個別効果が定義され、余分な定義がない
// (4) simple フィールドが原則どおり（ドロー系は全て 'same'、妨害の1枚系は 'same'、
//     妨害・強はランダム1枚への置き換え、それ以外は null）
// (5) エンジンでマッチを開始でき、初期配布後の総数が山札総数と一致し、
//     CPU同士の1対戦が最後まで完走する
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
var cpu = require('../src/engine/cpu.js');

var failures = [];
var warnings = [];
function check(cond, label) { if (!cond) failures.push(label); }

// 期待値：scoring-v3-final.md 第4項の転記。[パターン名, 得点, コピー数列]
// コピー数列は構成カードの並び順に対応する。
var EXPECTED = {
  deck1: { patterns: 20, types: 61, shared: 5, total: 127, bonus: 300, hand: 7, donden: 250, rows: [
    ['食物連鎖', 450, [2,2,2,2,2]], ['カレーライス', 420, [3,2,2,2,2]], ['お寿司定番', 400, [2,2,2,2]],
    ['ホームラン', 400, [2,2,2,2]], ['バンド編成', 400, [2,2,2,2]], ['日本の四季', 390, [2,2,2,2]],
    ['キャンプ用品', 380, [2,2,2,2]], ['信号機', 350, [2,2,2]], ['クリスマス', 340, [2,3,3,2]],
    ['歯みがきセット', 340, [2,2,2]], ['デスクワーク', 330, [2,2,2]], ['桃太郎のお供', 310, [3,2,2]],
    ['和朝食', 300, [3,2,2]], ['ペット大集合', 300, [3,2,2]], ['虹の架け橋', 300, [2,3,2]],
    ['サイクリング', 260, [2,2]], ['誕生日パーティー', 260, [3,2,3]], ['ストライク', 260, [2,2]],
    ['筆記用具', 250, [2,2]], ['雨の日', 200, [3,2]]
  ] },
  deck2: { patterns: 21, types: 60, shared: 8, total: 128, bonus: 300, hand: 7, donden: 260, rows: [
    ['五体合体ロボ', 430, [2,2,2,2,2]], ['勇者の装備一式', 410, [2,2,2,2]], ['ポーション調合', 410, [2,2,2,2]],
    ['四神', 400, [2,2,2,2]], ['魔法使いの道具', 390, [2,2,2,2]], ['召喚の儀式', 340, [2,2,2]],
    ['魔法の図書館', 370, [2,2,2,3]], ['吸血鬼の弱点セット', 370, [2,2,2]],
    // 四大属性魔法のコピー数列は scoring-v3-final.md では 3/2/2/2 と記載されているが、
    // card-effects.md の表記統一（炎魔法は独立したカード）に従うと 2/2/2/2 になる。
    // 種数60・総数128 は後者でのみ一致するため、データ側の値を期待値とし、食い違いは警告として出す。
    ['四大属性魔法', 370, [2,2,2,2]],
    ['RPGパーティー', 350, [2,3,3,2]],
    // ドラゴンの巣の宝のコピー数列は scoring-v3-final.md では 2/2/2（共有0）と記載されているが、
    // ドラゴンの卵は誕生・孵化と共有するカード（同書の誕生 3/2/3・孵化 3/3/2 と card-effects.md の
    // 表記統一が根拠）であり、データ側の 3/2/2 が正しい。食い違いは警告として出す。
    ['ドラゴンの巣の宝', 340, [3,2,2]], ['冒険者パーティー', 360, [2,3,3,2]],
    ['狼男の変身', 330, [2,2,2]], ['時空の扉', 330, [2,2,2]], ['フェニックスの再生', 300, [3,3,2]],
    ['ドラゴンの孵化', 290, [3,3,2]], ['勇者の装備', 260, [3,3,2]], ['ドラゴンの誕生', 260, [3,2,3]],
    ['魔法の箒と魔法使い', 250, [3,2]], ['不死鳥の復活', 240, [3,2]], ['ドラゴン討伐', 240, [3,3,3]]
  ] },
  deck3: { patterns: 20, types: 55, shared: 8, total: 118, bonus: 300, hand: 7, donden: 250, rows: [
    ['国連安保理常任理事国', 430, [2,2,2,2,2]], ['幕末の四大人斬り', 410, [2,2,2,2]],
    ['徳川四天王', 400, [2,2,2,2]], ['織田四天王', 390, [2,2,2,2]], ['ビートルズのメンバー', 390, [2,2,2,2]],
    ['四大文明', 370, [2,2,2,2]], ['新選組の幹部', 340, [2,2,2]], ['日本三景', 340, [2,2,2]],
    ['徳川御三家', 330, [2,2,2]], ['日本三名園', 330, [2,2,2]], ['アポロ11号の搭乗員', 330, [2,2,2]],
    ['ルネサンス三大巨匠', 330, [2,2,2]], ['歴史の体験授業', 300, [2,2,3]],
    ['1903年ノーベル物理学賞', 290, [2,3,3]], ['DNAの四塩基', 350, [3,3,3,3]],
    ['戦国の三英傑', 250, [3,2,3]], ['G–C塩基対', 130, [3,3]], ['キュリー夫妻', 130, [3,3]],
    ['清洲同盟', 130, [3,3]], ['A–T塩基対', 120, [3,3]]
  ] },
  deck4: { patterns: 21, types: 54, shared: 6, total: 114, bonus: 300, hand: 7, donden: 220, rows: [
    ['動物園の人気者', 400, [2,2,2,2]], ['四神', 390, [2,2,2,2]], ['信号機', 320, [2,2,2]],
    ['雨の日の装備', 330, [2,2,2]], ['七夕の再会', 330, [2,2,2]], ['魔女の特製カレー', 330, [2,2,2]],
    ['妖精の三姉妹', 330, [2,2,2]], ['日本三大和牛', 330, [2,2,2]], ['夏の大三角', 330, [2,2,2]],
    ['蝶の変態', 320, [2,2,2]], ['ペット大集合', 290, [2,2,3]], ['通学準備', 290, [3,2,2]],
    ['狼男の変身', 290, [3,2,2]], ['虹の架け橋', 280, [3,2,2]], ['魔法使いの弟子', 280, [3,2,2]],
    ['月の満ち欠け', 280, [2,2,3]], ['日食', 290, [3,3,2]], ['魔法の箒と魔法使い', 230, [3,2]],
    ['ウサギとカメ', 190, [3,2]], ['空飛ぶ通学', 190, [2,3]], ['月と太陽', 130, [3,3]]
  ] },
  deck5: { patterns: 22, types: 43, shared: 1, total: 87, bonus: 200, hand: 7, donden: 170, rows: [
    ['不死鳥の復活', 280, [2,2]], ['魔法の箒と魔法使い', 260, [2,2]], ['筆記用具', 240, [2,2]],
    ['ストライク', 240, [2,2]], ['ウサギとカメ', 240, [2,2]], ['針と糸', 240, [2,2]],
    ['弓と矢', 240, [2,2]], ['A–T塩基対', 240, [2,2]], ['キュリー夫妻', 240, [2,2]],
    ['雨の日', 230, [2,2]], ['サイクリング', 230, [2,2]], ['歯磨き（2枚版）', 230, [2,2]],
    ['空飛ぶ通学', 230, [2,2]], ['鍵と鍵穴', 230, [2,2]], ['ボルトとナット', 230, [2,2]],
    ['G–C塩基対', 230, [2,2]], ['人類初の月面歩行ペア', 230, [2,2]], ['リュミエール兄弟', 220, [2,2]],
    ['エベレスト初登頂ペア', 210, [2,2]], ['宇宙人の来訪', 200, [2,2]],
    ['吸血鬼の弱点', 180, [2,3]], ['月と太陽', 170, [2,3]]
  ] },
  // デッキ6のカード種数：scoring-v3-final.md 第1項・第2-4項は「73種」と記載するが、
  // 削減後18件の構成カードを実数で数えると76種になる。山札総数153は
  // 「76種・共有1種（ケーキ）」でのみ一致するため、実数76を期待値とし、食い違いは警告として出す。
  deck6: { patterns: 18, types: 76, shared: 1, total: 153, bonus: 400, hand: 8, donden: 310, rows: [
    ['カレーライス', 450, [2,2,2,2,2]], ['食物連鎖', 450, [2,2,2,2,2]], ['時間割', 460, [2,2,2,2,2]],
    ['五体合体ロボ', 440, [2,2,2,2,2]], ['国連安保理常任理事国', 440, [2,2,2,2,2]],
    ['DNAの四塩基', 380, [2,2,2,2]], ['文房具セット', 380, [2,2,2,2]], ['お寿司定番', 410, [2,2,2,2]],
    ['ホームラン', 410, [2,2,2,2]], ['四季の精霊', 410, [2,2,2,2]], ['四神', 410, [2,2,2,2]],
    ['徳川四天王', 410, [2,2,2,2]], ['ビートルズのメンバー', 410, [2,2,2,2]],
    ['日本の四季', 400, [2,2,2,2]], ['夏祭り', 400, [2,2,2,2]], ['キャンプ用品', 390, [2,2,2,2]],
    ['クリスマス', 380, [2,2,3,2]], ['結婚式', 380, [2,2,3,2]]
  ] }
};
warnings.push('deck2 四大属性魔法：scoring-v3-final.md のコピー数列 3/2/2/2 は、card-effects.md の表記統一（炎魔法は独立カード）と両立しない（種数60・総数128はデータ側でのみ一致）');
warnings.push('deck6 カード種数：scoring-v3-final.md の「73種」は実数76種と食い違う（総数153は76種・共有1種で一致）');
warnings.push('deck2 ドラゴンの巣の宝：scoring-v3-final.md のコピー数列 2/2/2（共有0）は、同書のドラゴンの誕生・孵化の行および card-effects.md の表記統一（ドラゴンの卵は3パターン共有）と食い違う（データ側 3/2/2 が正）');

Object.keys(EXPECTED).forEach(function (deckId) {
  var exp = EXPECTED[deckId];
  var deck = globalThis.Agari.decks[deckId];
  check(!!deck, deckId + ': deck not registered');
  if (!deck) return;
  var label = deckId + ' (' + deck.name + ')';

  check(deck.patterns.length === exp.patterns,
    label + ': pattern count ' + deck.patterns.length + ' != ' + exp.patterns);
  check(deck.agariBonus === exp.bonus, label + ': agariBonus ' + deck.agariBonus + ' != ' + exp.bonus);
  check(deck.initialHand === exp.hand, label + ': initialHand ' + deck.initialHand + ' != ' + exp.hand);
  check(deck.dondenThreshold === exp.donden,
    label + ': dondenThreshold ' + deck.dondenThreshold + ' != ' + exp.donden);

  // 所属数と種数・共有数・総数
  var membership = {};
  deck.patterns.forEach(function (pat) {
    pat.cards.forEach(function (nm) { membership[nm] = (membership[nm] || 0) + 1; });
  });
  var typeNames = Object.keys(membership);
  var sharedNames = typeNames.filter(function (nm) { return membership[nm] >= 2; });
  var total = typeNames.reduce(function (sum, nm) { return sum + (membership[nm] >= 2 ? 3 : 2); }, 0);
  check(typeNames.length === exp.types, label + ': card types ' + typeNames.length + ' != ' + exp.types);
  check(sharedNames.length === exp.shared,
    label + ': shared cards ' + sharedNames.length + ' != ' + exp.shared + ' (' + sharedNames.join('・') + ')');
  check(total === exp.total, label + ': deck total ' + total + ' != ' + exp.total);

  // パターンごとの得点とコピー数列
  var byName = {};
  deck.patterns.forEach(function (pat) { byName[pat.name] = pat; });
  exp.rows.forEach(function (row) {
    var pat = byName[row[0]];
    check(!!pat, label + ': pattern missing: ' + row[0]);
    if (!pat) return;
    check(pat.score === row[1], label + ': ' + row[0] + ' score ' + pat.score + ' != ' + row[1]);
    var copies = pat.cards.map(function (nm) { return membership[nm] >= 2 ? 3 : 2; });
    check(JSON.stringify(copies) === JSON.stringify(row[2]),
      label + ': ' + row[0] + ' copies [' + copies.join('/') + '] != [' + row[2].join('/') + ']');
    check(pat.cards.length === row[2].length,
      label + ': ' + row[0] + ' size ' + pat.cards.length + ' != ' + row[2].length);
    check(!!pat.effect && typeof pat.effect.type === 'string',
      label + ': ' + row[0] + ' has no completion effect');
  });
  check(Object.keys(byName).length === exp.rows.length,
    label + ': pattern name set differs from scoring table');

  // カード個別効果の網羅と simple の原則
  var effectNames = Object.keys(deck.cardEffects);
  typeNames.forEach(function (nm) {
    check(!!deck.cardEffects[nm], label + ': no card effect defined for ' + nm);
  });
  effectNames.forEach(function (nm) {
    check(membership[nm] >= 1, label + ': card effect defined for non-pattern card ' + nm);
    var def = deck.cardEffects[nm];
    if (def.system === 'draw') {
      check(def.simple === 'same', label + ': ' + nm + ' (draw) simple should be same');
    } else if (def.system === 'disrupt' &&
               def.effect.type === 'discardOpponentRandom' && def.effect.n === 2) {
      check(!!def.simple && typeof def.simple === 'object' &&
            def.simple.type === 'discardOpponentRandom' && def.simple.n === 1,
        label + ': ' + nm + ' (disrupt strong) simple should be random-1 replacement');
    } else if (def.system === 'disrupt') {
      check(def.simple === 'same', label + ': ' + nm + ' (disrupt 1) simple should be same');
    } else {
      check(def.simple === null, label + ': ' + nm + ' (' + def.system + ') simple should be null');
    }
  });

  // エンジンでの開始と完走（シンプル版・標準・CPU normal同士）
  var state = game.createMatch({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: deckId, seed: 7 });
  game.startMatch(state); // M1.3：開始順序の分離（Q-22）に追随
  var startTotal = state.deck.length + state.players[0].hand.length + state.players[1].hand.length;
  check(startTotal === exp.total, label + ': engine start total ' + startTotal + ' != ' + exp.total);
  var decide = cpu.makeDecide(state, ['normal', 'normal']);
  var guard = 0;
  while (state.phase !== 'matchEnd') {
    if (guard++ > 20000) { failures.push(label + ': match did not finish (guard)'); break; }
    if (state.phase === 'roundEnd') { game.nextRound(state); continue; }
    cpu.takeTurn(state, ['normal', 'normal'], decide);
  }
  if (state.phase === 'matchEnd') {
    var zones = state.deck.length + state.discardPile.length +
      state.players[0].hand.length + state.players[1].hand.length;
    check(zones === state.totalInstances,
      label + ': instance conservation at match end ' + zones + ' != ' + state.totalInstances);
  }
  console.log(label + ': patterns ' + deck.patterns.length + ' / types ' + typeNames.length +
    ' / shared ' + sharedNames.length + ' / total ' + total + ' / match smoke OK');
});

warnings.forEach(function (w) { console.log('WARNING (known source discrepancy): ' + w); });
if (failures.length > 0) {
  console.log('\nFAILURES (' + failures.length + '):');
  failures.forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
}
console.log('\nAll deck-data checks passed.');
