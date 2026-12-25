// デッキ4「カオスミックス」シンプル版カード効果の再設計テーブル（展開版）。
// 仕様：~/workspace/card-game-design/all-decks-redesign-spec.md（割り当ての正本）。
// 正式採用仕様（simple-full-adoption-spec.md 第7項）の展開手順により、デッキ1の
// 確定テーブルと同じ6系統・同じ効果値で全54種を再編した。同名カードは原則として
// 出現デッキ間で系統を一致させている（デッキ1・2の確定割り当てに準拠）。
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
    // 増加（10種）：食べ物・太陽・咲く花と巨体の勢い
    'ご飯': e('draw', DRAW), 'カレールー': e('draw', DRAW),
    '松阪牛': e('draw', DRAW), '神戸牛': e('draw', DRAW), '近江牛': e('draw', DRAW),
    '魔法の大釜': e('draw', DRAW), '太陽': e('draw', DRAW),
    '花': e('draw', DRAW), '星': e('draw', DRAW), 'ゾウ': e('draw', DRAW),
    // 探索（15種）：動物を探す・照らす星・学び調べる
    '猫': e('search', SEARCH), '犬': e('search', SEARCH), 'ウサギ': e('search', SEARCH),
    '虹': e('search', SEARCH), '雨': e('search', SEARCH),
    'パンダ': e('search', SEARCH), 'キリン': e('search', SEARCH),
    '魔法使い': e('search', SEARCH), '魔法の杖': e('search', SEARCH),
    '弟子': e('search', SEARCH), '妖精': e('search', SEARCH),
    'デネブ': e('search', SEARCH), 'ベガ': e('search', SEARCH),
    'アルタイル': e('search', SEARCH), '教科書': e('search', SEARCH),
    // 交換（6種）：月の満ち欠けと空の乗り物の巡り
    '新月': e('exchange', EXCHANGE), '三日月': e('exchange', EXCHANGE),
    '満月': e('exchange', EXCHANGE), '月': e('exchange', EXCHANGE),
    '魔法の箒': e('exchange', EXCHANGE), '空飛ぶほうき': e('exchange', EXCHANGE),
    // 回収（8種）：生まれ変わる・使い回す・毎年巡ってくる再会
    'さなぎ': e('recover', RECOVER), '幼虫': e('recover', RECOVER),
    '蝶': e('recover', RECOVER), '筆箱': e('recover', RECOVER),
    'ランドセル': e('recover', RECOVER),
    '織姫': e('recover', RECOVER), '彦星': e('recover', RECOVER),
    '天の川': e('recover', RECOVER),
    // 防御（8種）：雨の装備・四方の守護神・甲羅
    '傘': e('defense', DEFENSE), '長靴': e('defense', DEFENSE),
    'レインコート': e('defense', DEFENSE),
    '青龍': e('defense', DEFENSE), '朱雀': e('defense', DEFENSE),
    '白虎': e('defense', DEFENSE), '玄武': e('defense', DEFENSE),
    'カメ': e('defense', DEFENSE),
    // 妨害（7種）：止める信号・牙と爪・食らう王者・光を遮る影
    '赤信号': e('disrupt', DISRUPT), '青信号': e('disrupt', DISRUPT),
    '黄信号': e('disrupt', DISRUPT),
    '狼の牙': e('disrupt', DISRUPT), '伸びた爪': e('disrupt', DISRUPT),
    'ライオン': e('disrupt', DISRUPT), '影': e('disrupt', DISRUPT)
  };

  root.Agari = root.Agari || {};
  root.Agari.simpleRedesign = root.Agari.simpleRedesign || {};
  root.Agari.simpleRedesign.deck4 = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(typeof globalThis !== 'undefined' ? globalThis : this);
