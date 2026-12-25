// デッキ5「サクッと上がり」シンプル版カード効果の再設計テーブル（展開版）。
// 仕様：~/workspace/card-game-design/all-decks-redesign-spec.md（割り当ての正本）。
// 正式採用仕様（simple-full-adoption-spec.md 第7項）の展開手順により、デッキ1の
// 確定テーブルと同じ6系統・同じ効果値で全43種（全て2枚役のペア）を再編した。
// 同名カードは原則として出現デッキ間で系統を一致させている。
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
    // 増加（6種）：太陽・挑む勢い・発明の勢い・未知の力
    '太陽': e('draw', DRAW),
    'エドモンド・ヒラリー': e('draw', DRAW), 'テンジン・ノルゲイ': e('draw', DRAW),
    'オーギュスト・リュミエール': e('draw', DRAW), 'ルイ・リュミエール': e('draw', DRAW),
    'UFO': e('draw', DRAW),
    // 探索（12種）：読み解く・探し開ける・偵察
    'アデニン': e('search', SEARCH), 'チミン': e('search', SEARCH),
    'グアニン': e('search', SEARCH), 'シトシン': e('search', SEARCH),
    '鍵': e('search', SEARCH), '鍵穴': e('search', SEARCH),
    'ピエール・キュリー': e('search', SEARCH), 'マリー・キュリー': e('search', SEARCH),
    '魔法使い': e('search', SEARCH), 'ウサギ': e('search', SEARCH),
    '雨': e('search', SEARCH), '宇宙人': e('search', SEARCH),
    // 交換（4種）：乗り物と月の巡り
    '自転車': e('exchange', EXCHANGE), '空飛ぶほうき': e('exchange', EXCHANGE),
    '魔法の箒': e('exchange', EXCHANGE), '月': e('exchange', EXCHANGE),
    // 回収（12種）：行って戻る・使い回す・直す・蘇る
    'ニール・アームストロング': e('recover', RECOVER),
    'バズ・オルドリン': e('recover', RECOVER),
    'ランドセル': e('recover', RECOVER),
    'ボルト': e('recover', RECOVER), 'ナット': e('recover', RECOVER),
    '針': e('recover', RECOVER), '糸': e('recover', RECOVER),
    'フェニックス': e('recover', RECOVER), '灰': e('recover', RECOVER),
    '鉛筆': e('recover', RECOVER), '消しゴム': e('recover', RECOVER),
    'ボウリングピン': e('recover', RECOVER),
    // 防御（5種）：頭と体を守る・甲羅・雨を防ぐ・歯を守る
    'ヘルメット': e('defense', DEFENSE), 'カメ': e('defense', DEFENSE),
    '傘': e('defense', DEFENSE),
    '歯ブラシ': e('defense', DEFENSE), '歯みがき粉': e('defense', DEFENSE),
    // 妨害（4種）：食らう・倒す・撃つ
    '吸血鬼': e('disrupt', DISRUPT), 'ボウリング球': e('disrupt', DISRUPT),
    '弓': e('disrupt', DISRUPT), '矢': e('disrupt', DISRUPT)
  };

  root.Agari = root.Agari || {};
  root.Agari.simpleRedesign = root.Agari.simpleRedesign || {};
  root.Agari.simpleRedesign.deck5 = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(typeof globalThis !== 'undefined' ? globalThis : this);
