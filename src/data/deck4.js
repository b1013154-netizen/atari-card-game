// デッキ4「カオスミックス」のデータ。
// 出典：docs/deck-compositions.md（構成）、docs/scoring-v3-final.md 第4項（得点表・確定値）、
// docs/card-effects.md 第4項（カード個別効果）、docs/spec-v3-two-modes.md（v3での修正）。
// 完成効果の原文は候補ドキュメント（pattern-candidates-new-directions.md 方向B・C、
// chatgpt-pattern-rounds2.md ラウンド1・3・4、pattern-selection-proposal.md）に拠り、
// v3の統一形に寄せた：
// - 情報系の「並び替え」は「見るだけ」（peekDeck）に統一
// - 「ドローを止める」は「次のドローを1枚減らす（最低1枚）」（drawReductionOpponent）に統一
// - 七夕の再会の効果は deck-compositions.md の統合注記どおり「捨て札から1枚回収」を正とする
// - 四神の効果は「次の自分のターンまで妨害を防ぐ」（barrier）に統一
// ペット大集合の完成効果（searchAnimal）の対象 animalCards は、deck1.js の決め方
// （そのデッキ内の生き物カード）に倣い、このデッキの生き物カード8種とした。
//
// カード効果の simple フィールドの付け方は deck1.js と同じ。
(function (root) {
  'use strict';

  var patterns = [
    { id: 'pets',        name: 'ペット大集合',   cards: ['犬', '猫', 'ウサギ'],                                       score: 290, effect: { type: 'searchAnimal' } },
    { id: 'rainbow',     name: '虹の架け橋',     cards: ['太陽', '雨', '虹'],                                         score: 280, effect: { type: 'takeFromTop', n: 5 } },
    { id: 'signal',      name: '信号機',         cards: ['赤信号', '青信号', '黄信号'],                               score: 320, effect: { type: 'drawReductionOpponent', n: 1 } },
    { id: 'raingear',    name: '雨の日の装備',   cards: ['傘', '長靴', 'レインコート'],                               score: 330, effect: { type: 'shield', n: 1 } },
    { id: 'zoo',         name: '動物園の人気者', cards: ['パンダ', 'ライオン', 'キリン', 'ゾウ'],                     score: 400, effect: { type: 'peekOpponentHand' } },
    { id: 'tortoisehare', name: 'ウサギとカメ',  cards: ['ウサギ', 'カメ'],                                           score: 190, effect: { type: 'draw', n: 1, nWhenBehind: 2 } },
    { id: 'schoolprep',  name: '通学準備',       cards: ['ランドセル', '教科書', '筆箱'],                             score: 290, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'werewolf',    name: '狼男の変身',     cards: ['満月', '狼の牙', '伸びた爪'],                               score: 290, effect: { type: 'draw', n: 2 } },
    { id: 'tanabata',    name: '七夕の再会',     cards: ['織姫', '彦星', '天の川'],                                   score: 330, effect: { type: 'recover', mode: 'choice' } },
    { id: 'fourgods',    name: '四神',           cards: ['青龍', '朱雀', '白虎', '玄武'],                             score: 390, effect: { type: 'barrier' } },
    { id: 'apprentice',  name: '魔法使いの弟子', cards: ['魔法使い', '弟子', '魔法の杖'],                             score: 280, effect: { type: 'draw', n: 1 } },
    { id: 'broomwizard', name: '魔法の箒と魔法使い', cards: ['魔法使い', '魔法の箒'],                                 score: 230, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'witchcurry',  name: '魔女の特製カレー', cards: ['魔法の大釜', 'ご飯', 'カレールー'],                       score: 330, effect: { type: 'exchangeSelf', discard: 2, draw: 2 } },
    { id: 'flyingschool', name: '空飛ぶ通学',    cards: ['空飛ぶほうき', 'ランドセル'],                               score: 190, effect: { type: 'draw', n: 1 } },
    { id: 'fairysisters', name: '妖精の三姉妹',  cards: ['妖精', '花', '星'],                                         score: 330, effect: { type: 'draw', n: 2 } },
    { id: 'butterfly',   name: '蝶の変態',       cards: ['幼虫', 'さなぎ', '蝶'],                                     score: 320, effect: { type: 'draw', n: 1 } },
    { id: 'moonphases',  name: '月の満ち欠け',   cards: ['新月', '三日月', '満月'],                                   score: 280, effect: { type: 'peekDeck', n: 3 } },
    { id: 'eclipse',     name: '日食',           cards: ['太陽', '月', '影'],                                         score: 290, effect: { type: 'drawReductionOpponent', n: 1 } },
    { id: 'moonsun',     name: '月と太陽',       cards: ['月', '太陽'],                                               score: 130, effect: { type: 'draw', n: 1 } },
    { id: 'wagyu',       name: '日本三大和牛',   cards: ['松阪牛', '神戸牛', '近江牛'],                               score: 330, effect: { type: 'draw', n: 2 } },
    { id: 'summertriangle', name: '夏の大三角',  cards: ['デネブ', 'ベガ', 'アルタイル'],                             score: 330, effect: { type: 'takeFromTop', n: 3 } }
  ];
  // 完成効果の確定（2026-12-19、ChatGPT確定案を実装。scoring-v3-final.md 第6項に記録）：
  // - 動物園の人気者：複合効果は採用せず、「相手の手札をすべて見る」
  //   （peekOpponentHand）で確定（従来の暫定値のまま）
  // - ウサギとカメ：「1枚ドロー、完成パターン数が相手より少なければ2枚」
  //   （draw の nWhenBehind）で確定。自分の完成数はこのパターンを完成させた
  //   直後の数で判定する
  // - 魔法の箒と魔法使い：「上3枚から1枚獲得」（takeFromTop）に格下げして確定

  // ペット大集合の完成効果「山札から動物カードを1枚手札に加える」の対象。
  // このデッキ内の生き物カード（ペット大集合・ウサギとカメ・動物園の人気者の構成カード）。
  var animalCards = ['犬', '猫', 'ウサギ', 'カメ', 'パンダ', 'ライオン', 'キリン', 'ゾウ'];

  // カード個別効果（docs/card-effects.md 第4項、デッキ4登場分54種）。表記は deck1.js と同じ。
  var cardEffects = {
    // ドロー系（シンプル版でも全て有効）
    'ご飯':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'カレールー': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '松阪牛':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '神戸牛':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '近江牛':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '弟子':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '魔法の杖':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '妖精':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '花':         { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '魔法使い':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'さなぎ':     { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    '幼虫':       { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    '蝶':         { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'カメ':       { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    '空飛ぶほうき': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    // 選んで獲得系（シンプル版では効果なし）
    '猫':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '虹':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '筆箱':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'デネブ': { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'ベガ':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'アルタイル': { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '犬':     { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ウサギ': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ランドセル': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '雨':     { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '魔法の箒': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    // 情報系（シンプル版では効果なし）。並び替えはv3で廃止し「見るだけ」
    'パンダ':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'ライオン': { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'キリン':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'ゾウ':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '新月':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '三日月':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '影':       { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '星':       { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '太陽':     { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    '月':       { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    '満月':     { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    '教科書':   { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    // 防御系（シンプル版では効果なし）
    '青龍':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '朱雀':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '白虎':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '玄武':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '傘':       { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    '長靴':     { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    'レインコート': { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    // 妨害系（「1枚捨てさせる」形はシンプル版でも有効）
    '赤信号':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '青信号':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '黄信号':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '狼の牙':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '伸びた爪': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    // 交換・整理系（シンプル版では効果なし）
    '魔法の大釜': { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    // 回収系（シンプル版では効果なし）
    '織姫':     { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    '彦星':     { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    '天の川':   { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null }
  };

  var deck = {
    id: 'deck4',
    name: 'カオスミックス',
    agariBonus: 300,          // docs/scoring-v3-final.md 第5-1項（確定値。比率34%とやや高めの点は既知として記録済み）
    initialHand: 7,           // デッキ6のみ8枚（spec-v3 第3-1項）
    dondenThreshold: 220,     // どんでん返しの割合条件の目安（scoring-v3-final.md 第5-2項）
    patterns: patterns,
    cardEffects: cardEffects,
    animalCards: animalCards
  };

  root.Agari = root.Agari || {};
  root.Agari.decks = root.Agari.decks || {};
  root.Agari.decks.deck4 = deck;
  if (typeof module !== 'undefined' && module.exports) module.exports = deck;
})(typeof globalThis !== 'undefined' ? globalThis : this);
