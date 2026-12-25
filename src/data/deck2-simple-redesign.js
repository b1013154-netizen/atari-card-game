// デッキ2「魔法と冒険」シンプル版カード効果の再設計テーブル（展開版）。
// 仕様：~/workspace/card-game-design/all-decks-redesign-spec.md（割り当ての正本）。
// 正式採用仕様（simple-full-adoption-spec.md 第7項）の展開手順により、デッキ1の
// 確定テーブル（deck1-simple-redesign.js）と同じ6系統・同じ効果値で全60種を再編した。
// 現時点ではテスト専用分岐（createMatchForTest + config.simpleFx='redesign'）でのみ
// 読み込まれる。製品用 createMatch の制限（デッキ1・シンプル版のみ）は変えていない。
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
    // 増加（14種）：燃える力・調合の材料・富と合体の勢い
    '炎': e('draw', DRAW), '炎魔法': e('draw', DRAW),
    'ハーブ': e('draw', DRAW), 'キノコ': e('draw', DRAW), '泉の水': e('draw', DRAW),
    '幼竜': e('draw', DRAW), '勇者': e('draw', DRAW),
    '宝石': e('draw', DRAW), '金貨の山': e('draw', DRAW),
    '頭部付き胴体': e('draw', DRAW), '右腕': e('draw', DRAW), '左腕': e('draw', DRAW),
    '右脚': e('draw', DRAW), '左脚': e('draw', DRAW),
    // 探索（10種）：見通す・調べる・照らす・偵察
    '水晶玉': e('search', SEARCH), '魔導書': e('search', SEARCH), '本': e('search', SEARCH),
    'ろうそく': e('search', SEARCH), '魔法のランプ': e('search', SEARCH),
    '魔法の鍵': e('search', SEARCH), '魔法使い': e('search', SEARCH),
    '盗賊': e('search', SEARCH), '杖': e('search', SEARCH), '三角帽子': e('search', SEARCH),
    // 交換（7種）：時空と月と風の巡り
    '古い鍵': e('exchange', EXCHANGE), '大きな扉': e('exchange', EXCHANGE),
    '砂時計': e('exchange', EXCHANGE), '魔法陣': e('exchange', EXCHANGE),
    '魔法の箒': e('exchange', EXCHANGE), '風魔法': e('exchange', EXCHANGE),
    '満月': e('exchange', EXCHANGE),
    // 回収（7種）：蘇る・水の循環・使い回す・立て直す
    'フェニックス': e('recover', RECOVER), '灰': e('recover', RECOVER),
    '金の卵': e('recover', RECOVER), 'ドラゴンの卵': e('recover', RECOVER),
    '空き瓶': e('recover', RECOVER), '水魔法': e('recover', RECOVER),
    '僧侶': e('recover', RECOVER),
    // 防御（13種）：装備・退魔・守護神・大地と身を隠す装い
    '盾': e('defense', DEFENSE), '聖なる盾': e('defense', DEFENSE),
    '兜': e('defense', DEFENSE), '鎧': e('defense', DEFENSE),
    'ニンニク': e('defense', DEFENSE), '十字架': e('defense', DEFENSE),
    '聖水': e('defense', DEFENSE), '土魔法': e('defense', DEFENSE),
    '青龍': e('defense', DEFENSE), '朱雀': e('defense', DEFENSE),
    '白虎': e('defense', DEFENSE), '玄武': e('defense', DEFENSE),
    '魔法のマント': e('defense', DEFENSE),
    // 妨害（9種）：斬る・撃つ・襲う・牙と爪
    '剣': e('disrupt', DISRUPT), '聖剣': e('disrupt', DISRUPT),
    '剣士': e('disrupt', DISRUPT), '戦士': e('disrupt', DISRUPT),
    '弓使い': e('disrupt', DISRUPT), '成竜': e('disrupt', DISRUPT),
    '竜の鱗': e('disrupt', DISRUPT), '狼の牙': e('disrupt', DISRUPT),
    '伸びた爪': e('disrupt', DISRUPT)
  };

  root.Agari = root.Agari || {};
  root.Agari.simpleRedesign = root.Agari.simpleRedesign || {};
  root.Agari.simpleRedesign.deck2 = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(typeof globalThis !== 'undefined' ? globalThis : this);
