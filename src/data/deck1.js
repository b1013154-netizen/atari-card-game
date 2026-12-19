// デッキ1「いつもの毎日」のデータ。
// 出典：docs/deck-compositions.md（構成）、docs/scoring-v3-final.md 第4項（得点表・確定値）、
// docs/card-effects.md 第4項（カード個別効果）、docs/spec-v3-two-modes.md（v3での修正）。
//
// v3修正の反映：
// - 中ドロー（カード効果）は spec-v3 第3-3項2 の置換型「1枚引いて、その後手札1枚を捨てる」に変更。
//   card-effects.md の「カードを1枚引く」のままでは弱（上2枚から選ぶ）より弱くなる逆転があるため。
// - 情報系の「並び替え」は spec-v3 第3-3項5 で廃止され「見るだけ」に統一（完成効果・カード効果とも）。
// - 信号機の完成効果「次のドローを止める」は spec-v3 第3-3項4 の統一形
//   「次のドローフェイズで引く枚数を1枚減らす（最低1枚）」に変更。
// - 点数追加（バンド編成）は spec-v3 第3-3項1 で「+150点固定」に変更。
//
// カード効果の simple フィールド：
// - 'same' … シンプル版でもそのまま有効
// - オブジェクト … シンプル版ではその効果に置き換えて有効（妨害・強の5枚のみ。spec-v3 第4-5項の唯一の置き換え例外）
// - null … シンプル版では効果なし（構成カードとしてのみ使う）
// ドロー系63枚・妨害の「1枚捨てさせる」系は 'same'、それ以外は null が原則（spec-v3 第4-5項）。
(function (root) {
  'use strict';

  // 完成効果の表記：
  //   draw {n} / takeFromTop {n} / searchAnimal / discardOpponentRandom {n} / shield {n}
  //   exchangeSelf {discard, draw} / peekDeck {n} / peekOpponentHand
  //   drawReductionOpponent {n} / swapWithOpponent / drawThenDiscard {draw, discard} / scoreAdd {n}
  var patterns = [
    { id: 'washoku',    name: '和朝食',           cards: ['ご飯', '味噌汁', '焼き魚'],                                     score: 300, effect: { type: 'draw', n: 1 } },
    { id: 'curry',      name: 'カレーライス',     cards: ['ご飯', 'カレールー', 'じゃがいも', '玉ねぎ', 'にんじん'],       score: 420, effect: { type: 'draw', n: 3 } },
    { id: 'sushi',      name: 'お寿司定番',       cards: ['まぐろ', 'サーモン', 'えび', 'たまご'],                           score: 400, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'pets',       name: 'ペット大集合',     cards: ['犬', '猫', 'ウサギ'],                                             score: 300, effect: { type: 'searchAnimal' } },
    { id: 'momotaro',   name: '桃太郎のお供',     cards: ['犬', '猿', 'キジ'],                                               score: 310, effect: { type: 'draw', n: 2 } },
    { id: 'foodchain',  name: '食物連鎖',         cards: ['草', 'バッタ', 'カエル', 'ヘビ', 'タカ'],                         score: 450, effect: { type: 'discardOpponentRandom', n: 2 } },
    { id: 'rainyday',   name: '雨の日',           cards: ['雨', '傘'],                                                       score: 200, effect: { type: 'shield', n: 1 } },
    { id: 'rainbow',    name: '虹の架け橋',       cards: ['太陽', '雨', '虹'],                                               score: 300, effect: { type: 'takeFromTop', n: 5 } },
    { id: 'seasons',    name: '日本の四季',       cards: ['桜', 'ひまわり', '紅葉', '雪'],                                   score: 390, effect: { type: 'exchangeSelf', discard: 2, draw: 2 } },
    { id: 'stationery', name: '筆記用具',         cards: ['鉛筆', '消しゴム'],                                               score: 250, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'deskwork',   name: 'デスクワーク',     cards: ['パソコン', 'マウス', 'キーボード'],                               score: 330, effect: { type: 'peekDeck', n: 5 } },
    { id: 'camp',       name: 'キャンプ用品',     cards: ['テント', 'ランタン', '寝袋', '焚き火'],                           score: 380, effect: { type: 'peekOpponentHand' } },
    { id: 'signal',     name: '信号機',           cards: ['赤信号', '青信号', '黄信号'],                                     score: 350, effect: { type: 'drawReductionOpponent', n: 1 } },
    { id: 'cycling',    name: 'サイクリング',     cards: ['自転車', 'ヘルメット'],                                           score: 260, effect: { type: 'draw', n: 1 } },
    { id: 'birthday',   name: '誕生日パーティー', cards: ['ケーキ', 'ろうそく', 'プレゼント'],                               score: 260, effect: { type: 'draw', n: 2 } },
    { id: 'christmas',  name: 'クリスマス',       cards: ['ツリー', 'プレゼント', 'ケーキ', 'サンタ'],                       score: 340, effect: { type: 'swapWithOpponent' } },
    { id: 'strike',     name: 'ストライク',       cards: ['ボウリング球', 'ボウリングピン'],                                 score: 260, effect: { type: 'discardOpponentRandom', n: 1 } },
    { id: 'homerun',    name: 'ホームラン',       cards: ['一塁', '二塁', '三塁', 'ホームベース'],                           score: 400, effect: { type: 'drawThenDiscard', draw: 4, discard: 2 } },
    { id: 'band',       name: 'バンド編成',       cards: ['ボーカル', 'ギター', 'ベース', 'ドラム'],                         score: 400, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'teeth',      name: '歯みがきセット',   cards: ['歯ブラシ', '歯みがき粉', 'コップ'],                               score: 340, effect: { type: 'shield', n: 1 } }
  ];

  // ペット大集合の完成効果「山札から動物カードを1枚手札に加える」の対象。
  // TODO: 「動物カード」の範囲は正本ドキュメントで未定義。デッキ1内の生き物カード
  // （ペット大集合・桃太郎のお供・食物連鎖の構成カード）を対象として実装した。設計確認が必要。
  var animalCards = ['犬', '猫', 'ウサギ', '猿', 'キジ', 'バッタ', 'カエル', 'ヘビ', 'タカ'];

  // カード個別効果（docs/card-effects.md 第4項、デッキ1登場分61種）。
  // 表記：draw {n}=純増ドロー / drawThenDiscard {draw, discard}=置換型ドロー（中ドローのv3修正形）
  //   peekTake {n}=上n枚見て1枚取り残りを下へ（弱ドロー） / takeFromTop {n}=上n枚から好きな1枚
  //   conditionalSearch {n}=上n枚見て、使ったカードが属するパターンのカードがあれば1枚取る
  //   peekDeck {n}=上n枚を見るだけ / peekOpponent {n}=相手の手札からランダムn枚を見る
  //   shield {n, temporary, drawAfter} / discardOpponentRandom {n} / discardOpponentChosen {n}
  //   exchangeSelf {discard, draw} / recover {mode:'choice'|'random', drawAfter} / points {n}
  var cardEffects = {
    // ドロー系（シンプル版でも全て有効）
    'じゃがいも': { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    '玉ねぎ':     { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    'にんじん':   { system: 'draw', strength: 'strong', effect: { type: 'draw', n: 2 }, simple: 'same' },
    'ご飯':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    '味噌汁':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    '焼き魚':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'カレールー': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'まぐろ':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'サーモン':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'えび':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'たまご':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    '猿':         { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'キジ':       { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    'ケーキ':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 1, discard: 1 }, simple: 'same' },
    '自転車':     { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'ヘルメット': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    // 妨害系（「1枚捨てさせる」形はシンプル版でも有効。強5枚はシンプル版でランダム1枚に置き換え）
    '草':     { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'バッタ': { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'カエル': { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'ヘビ':   { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    'タカ':   { system: 'disrupt', strength: 'strong', effect: { type: 'discardOpponentRandom', n: 2 }, simple: { type: 'discardOpponentRandom', n: 1 } },
    '赤信号': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '青信号': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '黄信号': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    'ボウリング球': { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    'ボウリングピン': { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    // 選んで獲得系（シンプル版では効果なし）
    '猫':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '虹':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '犬':     { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ウサギ': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'ろうそく': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '雨':     { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    // 情報系（シンプル版では効果なし）。並び替えはv3で廃止し「見るだけ」
    'パソコン':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'マウス':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'キーボード': { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'テント':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'ランタン':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '寝袋':       { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '焚き火':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '太陽':       { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    // 防御系（シンプル版では効果なし）
    '傘':         { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    '歯ブラシ':   { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    '歯みがき粉': { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    'コップ':     { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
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
    'プレゼント': { system: 'exchange', strength: 'weak', effect: { type: 'exchangeSelf', discard: 1, draw: 1 }, simple: null },
    // 回収系（シンプル版では効果なし）
    '鉛筆':     { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    '消しゴム': { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    // 点数系（シンプル版では効果なし）
    'ボーカル': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ギター':   { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ベース':   { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ドラム':   { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null }
  };

  var deck = {
    id: 'deck1',
    name: 'いつもの毎日',
    agariBonus: 300,          // docs/scoring-v3-final.md 第5-1項（確定値）
    initialHand: 7,           // デッキ6のみ8枚（spec-v3 第3-1項）。デッキ1は7枚
    dondenThreshold: 250,     // どんでん返しの割合条件の目安（scoring-v3-final.md 第5-2項）
    patterns: patterns,
    cardEffects: cardEffects,
    animalCards: animalCards
  };

  root.Agari = root.Agari || {};
  root.Agari.decks = root.Agari.decks || {};
  root.Agari.decks.deck1 = deck;
  if (typeof module !== 'undefined' && module.exports) module.exports = deck;
})(typeof globalThis !== 'undefined' ? globalThis : this);
