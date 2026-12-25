// デッキ3「実はある組」シンプル版カード効果の再設計テーブル（展開版）。
// 仕様：~/workspace/card-game-design/all-decks-redesign-spec.md（割り当ての正本）。
// 正式採用仕様（simple-full-adoption-spec.md 第7項）の展開手順により、デッキ1の
// 確定テーブルと同じ6系統・同じ効果値で全55種を再編した。クイズデッキのため、
// 割り当ては人物・集団の役割と題材知識からの連想に基づく。
// 現時点ではテスト専用分岐（createMatchForTest + config.simpleFx='redesign'）でのみ
// 読み込まれる。製品用 createMatch の制限は変えていない。
(function (root) {
  'use strict';

  var DRAW = { type: 'draw', n: 2 };                                   // 増加
  var SEARCH = { type: 'takeFromTop', n: 5 };                          // 探索
  var EXCHANGE = { type: 'drawThenDiscard', draw: 2, discard: 1 };     // 交換（中ドロー型）
  var RECOVER = { type: 'recover', mode: 'choice', usableOnly: true }; // 回収
  var DEFENSE = { type: 'shield', n: 1 };                              // 防御
  var DISRUPT = { type: 'discardOpponentRandom', n: 1 };               // 妨害

  function e(family, effect) { return { family: family, effect: effect }; }

  var table = {
    // 増加（15種）：文明の源・音楽の勢い・天下取りと軍の勢い
    'エジプト文明': e('draw', DRAW), 'メソポタミア文明': e('draw', DRAW),
    'インダス文明': e('draw', DRAW), '黄河文明': e('draw', DRAW),
    'ジョン・レノン': e('draw', DRAW), 'ポール・マッカートニー': e('draw', DRAW),
    'ジョージ・ハリスン': e('draw', DRAW), 'リンゴ・スター': e('draw', DRAW),
    '滝川一益': e('draw', DRAW), '柴田勝家': e('draw', DRAW),
    '丹羽長秀': e('draw', DRAW), '明智光秀': e('draw', DRAW),
    '織田信長': e('draw', DRAW), '豊臣秀吉': e('draw', DRAW), '徳川家康': e('draw', DRAW),
    // 探索（11種）：遺伝情報を読み解く・研究・探究
    'アデニン': e('search', SEARCH), 'チミン': e('search', SEARCH),
    'グアニン': e('search', SEARCH), 'シトシン': e('search', SEARCH),
    'アンリ・ベクレル': e('search', SEARCH), 'ピエール・キュリー': e('search', SEARCH),
    'マリー・キュリー': e('search', SEARCH), '教科書': e('search', SEARCH),
    'レオナルド・ダ・ヴィンチ': e('search', SEARCH),
    'ミケランジェロ': e('search', SEARCH), 'ラファエロ': e('search', SEARCH),
    // 交換（9種）：名所巡り・家系が代々巡る
    '松島': e('exchange', EXCHANGE), '天橋立': e('exchange', EXCHANGE),
    '宮島': e('exchange', EXCHANGE),
    '兼六園': e('exchange', EXCHANGE), '偕楽園': e('exchange', EXCHANGE),
    '後楽園': e('exchange', EXCHANGE),
    '尾張家': e('exchange', EXCHANGE), '紀伊家': e('exchange', EXCHANGE),
    '水戸家': e('exchange', EXCHANGE),
    // 回収（4種）：行って戻ってくる・時間を巻き戻す
    'ニール・アームストロング': e('recover', RECOVER),
    'バズ・オルドリン': e('recover', RECOVER),
    'マイケル・コリンズ': e('recover', RECOVER),
    'タイムマシン': e('recover', RECOVER),
    // 防御（9種）：国を守る・守り抜いた武将
    'アメリカ': e('defense', DEFENSE), 'イギリス': e('defense', DEFENSE),
    'フランス': e('defense', DEFENSE), '中国': e('defense', DEFENSE),
    'ロシア': e('defense', DEFENSE),
    '本多忠勝': e('defense', DEFENSE), '榊原康政': e('defense', DEFENSE),
    '井伊直政': e('defense', DEFENSE), '酒井忠次': e('defense', DEFENSE),
    // 妨害（7種）：斬る剣客
    '近藤勇': e('disrupt', DISRUPT), '土方歳三': e('disrupt', DISRUPT),
    '沖田総司': e('disrupt', DISRUPT),
    '河上彦斎': e('disrupt', DISRUPT), '田中新兵衛': e('disrupt', DISRUPT),
    '岡田以蔵': e('disrupt', DISRUPT), '中村半次郎': e('disrupt', DISRUPT)
  };

  root.Agari = root.Agari || {};
  root.Agari.simpleRedesign = root.Agari.simpleRedesign || {};
  root.Agari.simpleRedesign.deck3 = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(typeof globalThis !== 'undefined' ? globalThis : this);
