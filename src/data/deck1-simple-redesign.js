// デッキ1 シンプル版カード効果の再設計テーブル（正式採用版・正本）。
// 仕様：~/workspace/card-game-design/simple-effects-redesign-spec.md（割り当ての正本）に、
// 正式採用仕様（~/workspace/card-game-design/simple-full-adoption-spec.md 第2項）の
// 変更を反映した確定版：
//   - 交換は「中ドロー型」（2枚引いて、その後1枚捨てる）に再定義（12種→10種）
//   - 回収は6種に拡大（サンタ・ツリーを交換から移す。「毎年戻ってくる」）
//   - 探索は上5枚を維持
// GPT相談2 第1位「カード効果の再設計」に基づき、デッキ1の全61種を6系統
// （増加／探索／交換／回収／防御／妨害）に再編したもの。
// 2026-12-24 の製品化で、デッキ1・シンプル版に限り製品用 createMatch からも
// config.simpleFx='redesign' として指定できる正式ルールになった（他デッキ・
// 上級版での指定は引き続きエラー。ui-rebuild-design.md §6-10）。
// createMatchForTest 経由の指定も従来どおり可能。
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
    // 増加（17種）：食べ物・燃料・勢い
    'ご飯': e('draw', DRAW), '味噌汁': e('draw', DRAW), '焼き魚': e('draw', DRAW),
    'カレールー': e('draw', DRAW), 'じゃがいも': e('draw', DRAW), '玉ねぎ': e('draw', DRAW),
    'にんじん': e('draw', DRAW), 'まぐろ': e('draw', DRAW), 'サーモン': e('draw', DRAW),
    'えび': e('draw', DRAW), 'たまご': e('draw', DRAW), 'ケーキ': e('draw', DRAW),
    '太陽': e('draw', DRAW),
    'ボーカル': e('draw', DRAW), 'ギター': e('draw', DRAW),
    'ベース': e('draw', DRAW), 'ドラム': e('draw', DRAW),
    // 探索（12種）：探す・調べる・偵察
    '犬': e('search', SEARCH), '猫': e('search', SEARCH), 'ウサギ': e('search', SEARCH),
    '猿': e('search', SEARCH), 'キジ': e('search', SEARCH), 'ろうそく': e('search', SEARCH),
    '雨': e('search', SEARCH), '虹': e('search', SEARCH),
    'パソコン': e('search', SEARCH), 'マウス': e('search', SEARCH),
    'キーボード': e('search', SEARCH), 'ランタン': e('search', SEARCH),
    // 交換（10種）：巡る・回る・交換する（中ドロー型）
    '桜': e('exchange', EXCHANGE), 'ひまわり': e('exchange', EXCHANGE),
    '紅葉': e('exchange', EXCHANGE), '雪': e('exchange', EXCHANGE),
    '一塁': e('exchange', EXCHANGE), '二塁': e('exchange', EXCHANGE),
    '三塁': e('exchange', EXCHANGE), 'ホームベース': e('exchange', EXCHANGE),
    'プレゼント': e('exchange', EXCHANGE), '自転車': e('exchange', EXCHANGE),
    // 回収（6種）：使い回す・立て直される・毎年戻ってくる
    '鉛筆': e('recover', RECOVER), '消しゴム': e('recover', RECOVER),
    'コップ': e('recover', RECOVER), 'ボウリングピン': e('recover', RECOVER),
    'サンタ': e('recover', RECOVER), 'ツリー': e('recover', RECOVER),
    // 防御（7種）：防ぐ・守る・しのぐ
    '傘': e('defense', DEFENSE), '歯ブラシ': e('defense', DEFENSE),
    '歯みがき粉': e('defense', DEFENSE), 'テント': e('defense', DEFENSE),
    '寝袋': e('defense', DEFENSE), 'ヘルメット': e('defense', DEFENSE),
    '焚き火': e('defense', DEFENSE),
    // 妨害（9種）：食らう・止める・倒す
    '草': e('disrupt', DISRUPT), 'バッタ': e('disrupt', DISRUPT),
    'カエル': e('disrupt', DISRUPT), 'ヘビ': e('disrupt', DISRUPT),
    'タカ': e('disrupt', DISRUPT),
    '赤信号': e('disrupt', DISRUPT), '青信号': e('disrupt', DISRUPT),
    '黄信号': e('disrupt', DISRUPT), 'ボウリング球': e('disrupt', DISRUPT)
  };

  root.Agari = root.Agari || {};
  // デッキ2〜6のテーブル（deckN-simple-redesign.js）と併せて読み込めるよう、
  // オブジェクトを置き換えず自分のキーだけを登録する（読み込み順に依存しない）。
  root.Agari.simpleRedesign = root.Agari.simpleRedesign || {};
  root.Agari.simpleRedesign.deck1 = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(typeof globalThis !== 'undefined' ? globalThis : this);
