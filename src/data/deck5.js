// デッキ5「サクッと上がり」のデータ。全パターン2枚構成の軽量スピードデッキ。
// 出典：docs/deck-compositions.md（構成）、docs/scoring-v3-final.md 第4項（得点表・確定値）、
// docs/card-effects.md 第4項（カード個別効果）、docs/spec-v3-two-modes.md（v3での修正）。
// 完成効果の原文は候補ドキュメント（pattern-candidates-new-directions.md 方向C、
// chatgpt-pattern-rounds2.md ラウンド1・2・3、pattern-selection-proposal.md）に拠り、
// v3の統一形に寄せた（情報系は「見るだけ」、点数追加は+150点固定 等）。
// 宇宙人の来訪の効果は deck-compositions.md の統合注記どおり情報（R1案）を正とし、
// R3の「奪う」強化案は不採用（scoring-v3-final.md の効果調整も情報-10で計上）。
//
// カード効果の simple フィールドの付け方は deck1.js と同じ。
(function (root) {
  'use strict';

  var patterns = [
    { id: 'phoenix',     name: '不死鳥の復活',   cards: ['灰', 'フェニックス'],                                       score: 280, effect: { type: 'recover', mode: 'choice' } },
    { id: 'broomwizard', name: '魔法の箒と魔法使い', cards: ['魔法使い', '魔法の箒'],                                 score: 260, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'stationery',  name: '筆記用具',       cards: ['鉛筆', '消しゴム'],                                         score: 240, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'strike',      name: 'ストライク',     cards: ['ボウリング球', 'ボウリングピン'],                           score: 240, effect: { type: 'discardOpponentRandom', n: 1 } },
    { id: 'tortoisehare', name: 'ウサギとカメ',  cards: ['ウサギ', 'カメ'],                                           score: 240, effect: { type: 'draw', n: 1, nWhenBehind: 2 } },
    { id: 'needthread',  name: '針と糸',         cards: ['針', '糸'],                                                 score: 240, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'bowarrow',    name: '弓と矢',         cards: ['弓', '矢'],                                                 score: 240, effect: { type: 'discardOpponentRandom', n: 1 } },
    { id: 'atpair',      name: 'A–T塩基対',     cards: ['アデニン', 'チミン'],                                       score: 240, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'curies',      name: 'キュリー夫妻',   cards: ['ピエール・キュリー', 'マリー・キュリー'],                   score: 240, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'rainyday',    name: '雨の日',         cards: ['雨', '傘'],                                                 score: 230, effect: { type: 'shield', n: 1 } },
    { id: 'cycling',     name: 'サイクリング',   cards: ['自転車', 'ヘルメット'],                                     score: 230, effect: { type: 'draw', n: 1 } },
    { id: 'teeth2',      name: '歯磨き（2枚版）', cards: ['歯ブラシ', '歯みがき粉'],                                  score: 230, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'flyingschool', name: '空飛ぶ通学',    cards: ['空飛ぶほうき', 'ランドセル'],                               score: 230, effect: { type: 'draw', n: 1 } },
    { id: 'keykeyhole',  name: '鍵と鍵穴',       cards: ['鍵', '鍵穴'],                                               score: 230, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'boltnut',     name: 'ボルトとナット', cards: ['ボルト', 'ナット'],                                         score: 230, effect: { type: 'shield', n: 1 } },
    { id: 'gcpair',      name: 'G–C塩基対',     cards: ['グアニン', 'シトシン'],                                     score: 230, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'moonwalk',    name: '人類初の月面歩行ペア', cards: ['ニール・アームストロング', 'バズ・オルドリン'],       score: 230, effect: { type: 'draw', n: 1 } },
    { id: 'lumiere',     name: 'リュミエール兄弟', cards: ['オーギュスト・リュミエール', 'ルイ・リュミエール'],       score: 220, effect: { type: 'peekOpponent', n: 2 } },
    { id: 'everest',     name: 'エベレスト初登頂ペア', cards: ['エドモンド・ヒラリー', 'テンジン・ノルゲイ'],         score: 210, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'alien',       name: '宇宙人の来訪',   cards: ['宇宙人', 'UFO'],                                           score: 200, effect: { type: 'peekOpponent', n: 1 } },
    { id: 'vampireweak', name: '吸血鬼の弱点',   cards: ['吸血鬼', '太陽'],                                           score: 180, effect: { type: 'shield', n: 1 } },
    { id: 'moonsun',     name: '月と太陽',       cards: ['月', '太陽'],                                               score: 170, effect: { type: 'draw', n: 1 } }
  ];
  // 完成効果の確定（2026-12-19、ChatGPT確定案を実装。scoring-v3-final.md 第6項に記録）：
  // - リュミエール兄弟：原文の3枚から調整し、「相手の手札をランダムに2枚見る」で確定
  // - ウサギとカメ：「1枚ドロー、完成パターン数が相手より少なければ2枚」
  //   （draw の nWhenBehind）で確定。自分の完成数はこのパターンを完成させた
  //   直後の数で判定する
  // - 魔法の箒と魔法使い：「上3枚から1枚獲得」（takeFromTop）に格下げして確定

  // カード個別効果（docs/card-effects.md 第4項、デッキ5登場分43種）。表記は deck1.js と同じ。
  var cardEffects = {
    // ドロー系（シンプル版でも全て有効）
    '魔法使い':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '自転車':     { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'ヘルメット': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    '空飛ぶほうき': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'カメ':       { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'ニール・アームストロング': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'バズ・オルドリン': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    // 選んで獲得系（シンプル版では効果なし）
    'アデニン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'チミン':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'グアニン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'シトシン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '鍵':         { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '鍵穴':       { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'エドモンド・ヒラリー': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'テンジン・ノルゲイ': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ピエール・キュリー': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'マリー・キュリー': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ランドセル': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ウサギ':     { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '雨':         { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '魔法の箒':   { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    // 情報系（シンプル版では効果なし）
    'UFO':       { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    '宇宙人':     { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    'オーギュスト・リュミエール': { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    'ルイ・リュミエール': { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    '太陽':       { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    '月':         { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    // 防御系（シンプル版では効果なし）
    '傘':         { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    '歯ブラシ':   { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    '歯みがき粉': { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    'ボルト':     { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    'ナット':     { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    '吸血鬼':     { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    // 妨害系（「1枚捨てさせる」形はシンプル版でも有効）
    'ボウリング球': { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    'ボウリングピン': { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    '弓':         { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    '矢':         { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    // 交換・整理系（シンプル版では効果なし）
    '針':         { system: 'exchange', strength: 'weak', effect: { type: 'exchangeSelf', discard: 1, draw: 1 }, simple: null },
    '糸':         { system: 'exchange', strength: 'weak', effect: { type: 'exchangeSelf', discard: 1, draw: 1 }, simple: null },
    // 回収系（シンプル版では効果なし）
    'フェニックス': { system: 'recover', strength: 'strong', effect: { type: 'recover', mode: 'choice', drawAfter: 1 }, simple: null },
    '鉛筆':       { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    '消しゴム':   { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    '灰':         { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null }
  };

  var deck = {
    id: 'deck5',
    name: 'サクッと上がり',
    agariBonus: 200,          // docs/scoring-v3-final.md 第5-1項（確定値）
    initialHand: 7,           // デッキ6のみ8枚（spec-v3 第3-1項）
    dondenThreshold: 170,     // どんでん返しの割合条件の目安（scoring-v3-final.md 第5-2項）
    patterns: patterns,
    cardEffects: cardEffects
  };

  root.Agari = root.Agari || {};
  root.Agari.decks = root.Agari.decks || {};
  root.Agari.decks.deck5 = deck;
  if (typeof module !== 'undefined' && module.exports) module.exports = deck;
})(typeof globalThis !== 'undefined' ? globalThis : this);
