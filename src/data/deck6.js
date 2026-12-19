// デッキ6「じっくり大物」のデータ。4〜5枚パターンだけの重量デッキ。
// 出典：docs/deck-compositions.md（構成）、docs/scoring-v3-final.md 第4項（得点表・確定値）、
// docs/card-effects.md 第4項（カード個別効果）、docs/spec-v3-two-modes.md（v3での修正）。
// 構成は scoring-v3-final.md 第2項の削減決定を反映した18件（虹（7色版）／お正月／
// バンド編成は保留枠へ移動済み）。初期手札は8枚（spec-v3 第3-1項）。
// 完成効果の原文は候補ドキュメント（pattern-selection-proposal.md、
// pattern-candidates-new-directions.md 方向B、chatgpt-pattern-rounds2.md）に拠り、
// v3の統一形に寄せた（情報系は「見るだけ」、点数追加は+150点固定 等）。
//
// カード効果の simple フィールドの付け方は deck1.js と同じ（ドロー系と妨害の1枚系は 'same'、
// 妨害・強はランダム1枚への置き換えオブジェクト、それ以外は null）。
(function (root) {
  'use strict';

  var patterns = [
    { id: 'curry',       name: 'カレーライス',   cards: ['ご飯', 'カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'],   score: 450, effect: { type: 'draw', n: 3 } },
    { id: 'foodchain',   name: '食物連鎖',       cards: ['草', 'バッタ', 'カエル', 'ヘビ', 'タカ'],                   score: 450, effect: { type: 'discardOpponentRandom', n: 2 } },
    { id: 'timetable',   name: '時間割',         cards: ['国語', '数学', '理科', '社会', '英語'],                     score: 440, effect: { type: 'draw', n: 3 } },
    { id: 'gattai',      name: '五体合体ロボ',   cards: ['頭部付き胴体', '右腕', '左腕', '右脚', '左脚'],             score: 440, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'unsc',        name: '国連安保理常任理事国', cards: ['アメリカ', 'イギリス', 'フランス', '中国', 'ロシア'], score: 440, effect: { type: 'shield', n: 1 } },
    { id: 'dna',         name: 'DNAの四塩基',   cards: ['アデニン', 'チミン', 'グアニン', 'シトシン'],                 score: 430, effect: { type: 'takeFromTop', n: 10, matchHand: true, usableOnly: true } },
    { id: 'stationeryset', name: '文房具セット', cards: ['鉛筆', '消しゴム', '定規', 'ノート'],                       score: 420, effect: { type: 'recover', mode: 'choice', usableOnly: true } },
    { id: 'sushi',       name: 'お寿司定番',     cards: ['まぐろ', 'サーモン', 'えび', 'たまご'],                     score: 410, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'homerun',     name: 'ホームラン',     cards: ['一塁', '二塁', '三塁', 'ホームベース'],                     score: 410, effect: { type: 'drawThenDiscard', draw: 4, discard: 2 } },
    { id: 'seasonspirits', name: '四季の精霊',   cards: ['春の精霊', '夏の精霊', '秋の精霊', '冬の精霊'],             score: 410, effect: { type: 'exchangeSelf', discard: 2, draw: 2 } },
    { id: 'fourgods',    name: '四神',           cards: ['青龍', '朱雀', '白虎', '玄武'],                             score: 410, effect: { type: 'barrier' } },
    { id: 'tokugawa4',   name: '徳川四天王',     cards: ['本多忠勝', '榊原康政', '井伊直政', '酒井忠次'],             score: 410, effect: { type: 'shield', n: 1 } },
    { id: 'beatles',     name: 'ビートルズのメンバー', cards: ['ジョン・レノン', 'ポール・マッカートニー', 'ジョージ・ハリスン', 'リンゴ・スター'], score: 410, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'seasons',     name: '日本の四季',     cards: ['桜', 'ひまわり', '紅葉', '雪'],                             score: 400, effect: { type: 'exchangeSelf', discard: 2, draw: 2 } },
    { id: 'summerfest',  name: '夏祭り',         cards: ['浴衣', '金魚すくい', '屋台', '花火'],                       score: 400, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'camp',        name: 'キャンプ用品',   cards: ['テント', 'ランタン', '寝袋', '焚き火'],                     score: 390, effect: { type: 'peekOpponentHand' } },
    { id: 'christmas',   name: 'クリスマス',     cards: ['ツリー', 'プレゼント', 'ケーキ', 'サンタ'],                 score: 380, effect: { type: 'swapWithOpponent' } },
    { id: 'wedding',     name: '結婚式',         cards: ['指輪', 'ブーケ', 'ケーキ', 'ドレス'],                       score: 380, effect: { type: 'scoreAdd', n: 150 } }
  ];
  // 完成効果の確定（2026-12-19、ChatGPT確定案を実装。scoring-v3-final.md 第6項に記録）：
  // - DNAの四塩基：複製（新規生成）はせず、「山札上10枚から、自分の手札の使用可能な
  //   カードと同種の1枚を選んで獲得」で確定（takeFromTop の matchHand／usableOnly。
  //   デッキ3と共通）
  // - 文房具セット：「使用可能な捨て札を選択回収1枚」（recover の usableOnly）で確定
  // - 時間割：「3枚ドロー」で確定（従来の暫定値のまま）

  // カード個別効果（docs/card-effects.md 第4項、デッキ6登場分76種）。表記は deck1.js と同じ。
  var cardEffects = {
    // ドロー系（シンプル版でも全て有効）
    'じゃがいも': { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '玉ねぎ':     { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    'にんじん':   { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '国語':       { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '数学':       { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '理科':       { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '社会':       { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '英語':       { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    'ご飯':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'カレールー': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'まぐろ':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'サーモン':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'えび':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'たまご':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'ケーキ':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    // 選んで獲得系（シンプル版では効果なし）
    'アデニン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'チミン':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'グアニン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'シトシン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '浴衣':       { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '屋台':       { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '金魚すくい': { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    // 情報系（シンプル版では効果なし）。並び替えはv3で廃止し「見るだけ」
    'テント':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'ランタン': { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '寝袋':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '焚き火':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '定規':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'ノート':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    // 防御系（シンプル版では効果なし）
    'アメリカ':   { system: 'defense', strength: 'strong', effect: { type: 'shield', n: 1, drawAfter: 1 }, simple: null },
    'イギリス':   { system: 'defense', strength: 'strong', effect: { type: 'shield', n: 1, drawAfter: 1 }, simple: null },
    'フランス':   { system: 'defense', strength: 'strong', effect: { type: 'shield', n: 1, drawAfter: 1 }, simple: null },
    '中国':       { system: 'defense', strength: 'strong', effect: { type: 'shield', n: 1, drawAfter: 1 }, simple: null },
    'ロシア':     { system: 'defense', strength: 'strong', effect: { type: 'shield', n: 1, drawAfter: 1 }, simple: null },
    '本多忠勝':   { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '榊原康政':   { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '井伊直政':   { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '酒井忠次':   { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '青龍':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '朱雀':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '白虎':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '玄武':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    // 妨害系（「1枚捨てさせる」形はシンプル版でも有効。強5枚はシンプル版でランダム1枚に置き換え）
    '草':     { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'バッタ': { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'カエル': { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'ヘビ':   { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'タカ':   { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    '花火':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    // 交換・整理系（シンプル版では効果なし）
    '桜':       { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    'ひまわり': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '紅葉':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '雪':       { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    'ツリー':   { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    'サンタ':   { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '一塁':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '二塁':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '三塁':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    'ホームベース': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '春の精霊': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '夏の精霊': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '秋の精霊': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '冬の精霊': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    'プレゼント': { system: 'exchange', strength: 'weak', effect: { type: 'exchangeSelf', discard: 1, draw: 1 }, simple: null },
    // 回収系（シンプル版では効果なし）
    '鉛筆':     { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    '消しゴム': { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    // 点数系（シンプル版では効果なし）
    '頭部付き胴体': { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '右腕':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '左腕':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '右脚':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '左脚':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    'ジョン・レノン': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ポール・マッカートニー': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ジョージ・ハリスン': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'リンゴ・スター': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    '指輪':     { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ブーケ':   { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ドレス':   { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null }
  };

  var deck = {
    id: 'deck6',
    name: 'じっくり大物',
    agariBonus: 400,          // docs/scoring-v3-final.md 第5-1項（確定値）
    initialHand: 8,           // デッキ6のみ8枚（spec-v3 第3-1項）
    dondenThreshold: 310,     // どんでん返しの割合条件の目安（scoring-v3-final.md 第5-2項）
    patterns: patterns,
    cardEffects: cardEffects
  };

  root.Agari = root.Agari || {};
  root.Agari.decks = root.Agari.decks || {};
  root.Agari.decks.deck6 = deck;
  if (typeof module !== 'undefined' && module.exports) module.exports = deck;
})(typeof globalThis !== 'undefined' ? globalThis : this);
