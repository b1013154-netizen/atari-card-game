// デッキ6「じっくり大物」シンプル版カード効果の再設計テーブル（展開版）。
// 仕様：~/workspace/card-game-design/all-decks-redesign-spec.md（割り当ての正本）。
// 正式採用仕様（simple-full-adoption-spec.md 第7項）の展開手順により、デッキ1の
// 確定テーブルと同じ6系統・同じ効果値で全76種を再編した。同名カードは原則として
// 出現デッキ間で系統を一致させている。デッキ6固有の数値（初期手札8枚・専用
// ラウンド数・手札上限）は変更していない。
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
    // 増加（20種）：食べ物・合体と音楽の勢い・打ち上がる花火
    'ご飯': e('draw', DRAW), 'カレールー': e('draw', DRAW),
    'じゃがいも': e('draw', DRAW), '玉ねぎ': e('draw', DRAW),
    'にんじん': e('draw', DRAW),
    'まぐろ': e('draw', DRAW), 'サーモン': e('draw', DRAW),
    'えび': e('draw', DRAW), 'たまご': e('draw', DRAW),
    'ケーキ': e('draw', DRAW), '花火': e('draw', DRAW),
    '頭部付き胴体': e('draw', DRAW), '右腕': e('draw', DRAW),
    '左腕': e('draw', DRAW), '右脚': e('draw', DRAW), '左脚': e('draw', DRAW),
    'ジョン・レノン': e('draw', DRAW), 'ポール・マッカートニー': e('draw', DRAW),
    'ジョージ・ハリスン': e('draw', DRAW), 'リンゴ・スター': e('draw', DRAW),
    // 探索（6種）：遺伝情報を読み解く・照らす・すくって探す
    'アデニン': e('search', SEARCH), 'チミン': e('search', SEARCH),
    'グアニン': e('search', SEARCH), 'シトシン': e('search', SEARCH),
    'ランタン': e('search', SEARCH), '金魚すくい': e('search', SEARCH),
    // 交換（20種）：巡る時間割・四季と精霊・塁の巡り・祭りの巡り
    '国語': e('exchange', EXCHANGE), '数学': e('exchange', EXCHANGE),
    '理科': e('exchange', EXCHANGE), '社会': e('exchange', EXCHANGE),
    '英語': e('exchange', EXCHANGE),
    '桜': e('exchange', EXCHANGE), 'ひまわり': e('exchange', EXCHANGE),
    '紅葉': e('exchange', EXCHANGE), '雪': e('exchange', EXCHANGE),
    '春の精霊': e('exchange', EXCHANGE), '夏の精霊': e('exchange', EXCHANGE),
    '秋の精霊': e('exchange', EXCHANGE), '冬の精霊': e('exchange', EXCHANGE),
    '一塁': e('exchange', EXCHANGE), '二塁': e('exchange', EXCHANGE),
    '三塁': e('exchange', EXCHANGE), 'ホームベース': e('exchange', EXCHANGE),
    '浴衣': e('exchange', EXCHANGE), '屋台': e('exchange', EXCHANGE),
    'プレゼント': e('exchange', EXCHANGE),
    // 回収（9種）：使い回す学用品・毎年戻ってくる・受け継がれる
    '鉛筆': e('recover', RECOVER), '消しゴム': e('recover', RECOVER),
    '定規': e('recover', RECOVER), 'ノート': e('recover', RECOVER),
    'サンタ': e('recover', RECOVER), 'ツリー': e('recover', RECOVER),
    '指輪': e('recover', RECOVER), 'ブーケ': e('recover', RECOVER),
    'ドレス': e('recover', RECOVER),
    // 防御（16種）：野営の備え・国と家を守る・四方の守護神
    'テント': e('defense', DEFENSE), '寝袋': e('defense', DEFENSE),
    '焚き火': e('defense', DEFENSE),
    'アメリカ': e('defense', DEFENSE), 'イギリス': e('defense', DEFENSE),
    'フランス': e('defense', DEFENSE), '中国': e('defense', DEFENSE),
    'ロシア': e('defense', DEFENSE),
    '本多忠勝': e('defense', DEFENSE), '榊原康政': e('defense', DEFENSE),
    '井伊直政': e('defense', DEFENSE), '酒井忠次': e('defense', DEFENSE),
    '青龍': e('defense', DEFENSE), '朱雀': e('defense', DEFENSE),
    '白虎': e('defense', DEFENSE), '玄武': e('defense', DEFENSE),
    // 妨害（5種）：食らう連鎖
    '草': e('disrupt', DISRUPT), 'バッタ': e('disrupt', DISRUPT),
    'カエル': e('disrupt', DISRUPT), 'ヘビ': e('disrupt', DISRUPT),
    'タカ': e('disrupt', DISRUPT)
  };

  root.Agari = root.Agari || {};
  root.Agari.simpleRedesign = root.Agari.simpleRedesign || {};
  root.Agari.simpleRedesign.deck6 = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(typeof globalThis !== 'undefined' ? globalThis : this);
