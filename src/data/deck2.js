// デッキ2「魔法と冒険」のデータ。
// 出典：docs/deck-compositions.md（構成）、docs/scoring-v3-final.md 第4項（得点表・確定値）、
// docs/card-effects.md 第4項（カード個別効果）、docs/spec-v3-two-modes.md（v3での修正）。
// 完成効果の原文は候補ドキュメント（pattern-candidates-new-directions.md 方向A、
// chatgpt-pattern-rounds2.md ラウンド1・3・4）に拠り、v3の統一形に寄せた：
// - 情報系の「並び替え」は「見るだけ」（peekDeck）に統一
// - 「ドローを止める」は「次のドローを1枚減らす（最低1枚）」（drawReductionOpponent）に統一
// - 点数追加は +150点固定（scoreAdd）
// - 「相手のカードを奪う」は「ランダムに捨てさせる」（discardOpponentRandom）に統一
// - 四神の効果は deck-compositions.md の統合注記どおり「次の自分のターンまで妨害を防ぐ」（barrier）
//
// カード効果の simple フィールドの付け方は deck1.js と同じ（ドロー系と妨害の1枚系は 'same'、
// 妨害・強はランダム1枚への置き換えオブジェクト、それ以外は null）。
(function (root) {
  'use strict';

  var patterns = [
    { id: 'wizardtools', name: '魔法使いの道具', cards: ['杖', '三角帽子', '水晶玉', '魔法のマント'],                 score: 390, effect: { type: 'peekDeck', n: 3 } },
    { id: 'rpgparty',    name: 'RPGパーティー',   cards: ['剣士', '魔法使い', '僧侶', '弓使い'],                       score: 350, effect: { type: 'shield', n: 1 } },
    { id: 'heroarmor',   name: '勇者の装備一式', cards: ['剣', '盾', '兜', '鎧'],                                     score: 410, effect: { type: 'shield', n: 1, drawAfter: 1 } },
    { id: 'potion',      name: 'ポーション調合', cards: ['ハーブ', 'キノコ', '泉の水', '空き瓶'],                     score: 410, effect: { type: 'recover', mode: 'choice' } },
    { id: 'summoning',   name: '召喚の儀式',     cards: ['魔法陣', 'ろうそく', '魔導書'],                             score: 380, effect: { type: 'searchAny' } },
    { id: 'dragontreasure', name: 'ドラゴンの巣の宝', cards: ['ドラゴンの卵', '金貨の山', '宝石'],                   score: 340, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'vampireweak', name: '吸血鬼の弱点セット', cards: ['ニンニク', '十字架', '聖水'],                           score: 370, effect: { type: 'shield', n: 1 } },
    { id: 'werewolf',    name: '狼男の変身',     cards: ['満月', '狼の牙', '伸びた爪'],                               score: 330, effect: { type: 'draw', n: 2 } },
    { id: 'phoenixrebirth', name: 'フェニックスの再生', cards: ['炎', '灰', '金の卵'],                               score: 300, effect: { type: 'recover', mode: 'random', drawAfter: 1 } },
    { id: 'timedoor',    name: '時空の扉',       cards: ['古い鍵', '大きな扉', '砂時計'],                             score: 330, effect: { type: 'draw', n: 1 } },
    { id: 'fourgods',    name: '四神',           cards: ['青龍', '朱雀', '白虎', '玄武'],                             score: 400, effect: { type: 'barrier' } },
    { id: 'phoenix',     name: '不死鳥の復活',   cards: ['灰', 'フェニックス'],                                       score: 240, effect: { type: 'recover', mode: 'choice' } },
    { id: 'herogear',    name: '勇者の装備',     cards: ['勇者', '聖剣', '聖なる盾'],                                 score: 260, effect: { type: 'shield', n: 1 } },
    { id: 'adventurers', name: '冒険者パーティー', cards: ['戦士', '魔法使い', '僧侶', '盗賊'],                       score: 340, effect: { type: 'draw', n: 2 } },
    { id: 'dragonbirth', name: 'ドラゴンの誕生', cards: ['ドラゴンの卵', '幼竜', '成竜'],                             score: 260, effect: { type: 'draw', n: 2 } },
    { id: 'fourattributes', name: '四大属性魔法', cards: ['炎魔法', '水魔法', '風魔法', '土魔法'],                     score: 370, effect: { type: 'draw', n: 2 } },
    { id: 'gattai',      name: '五体合体ロボ',   cards: ['頭部付き胴体', '右腕', '左腕', '右脚', '左脚'],             score: 430, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'broomwizard', name: '魔法の箒と魔法使い', cards: ['魔法使い', '魔法の箒'],                                 score: 250, effect: { type: 'searchAny' } },
    { id: 'dragonslayer', name: 'ドラゴン討伐',  cards: ['勇者', '聖剣', '成竜'],                                     score: 210, effect: { type: 'draw', n: 2 } },
    { id: 'magiclibrary', name: '魔法の図書館', cards: ['本', '魔法のランプ', '魔法の鍵', '魔法使い'],                 score: 380, effect: { type: 'draw', n: 2 } },
    { id: 'dragonhatch', name: 'ドラゴンの孵化', cards: ['ドラゴンの卵', '炎', '竜の鱗'],                             score: 290, effect: { type: 'discardOpponentRandom', n: 1 } }
  ];
  // TODO（正本未確定）：
  // - 吸血鬼の弱点セット：原文は「相手が直前に完成させたパターンの効果を打ち消す」。打ち消しを系統に
  //   追加するかシールド形式に寄せるかは仕様差し替え時の未決事項（deck-compositions.md 第4項）のため、
  //   暫定で shield 1 に寄せた。
  // - フェニックスの再生：原文は「自分の捨て札をすべて山札に戻して切り直し、1枚引く」（リセット系）。
  //   エンジンに該当する効果タイプがないため、暫定で「ランダム回収＋1枚引く」に寄せた。
  // - 勇者の装備／冒険者パーティー／ドラゴンの誕生／四大属性魔法：完成効果は正本で未定
  //   （scoring-v3-final.md 第6項の「効果未定パターン」）。テーマ連想で暫定の効果を置いた。
  // - 召喚の儀式／魔法の箒と魔法使い：サーチ級の効果を原文どおり searchAny とした。
  //   「上10枚から選ぶ」等への格下げは検討課題のまま未確定（deck-compositions.md 第4項）。

  // カード個別効果（docs/card-effects.md 第4項、デッキ2登場分60種）。表記は deck1.js と同じ。
  var cardEffects = {
    // ドロー系（シンプル版でも全て有効）
    '古い鍵':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '大きな扉': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '砂時計':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '幼竜':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '戦士':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '盗賊':     { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '炎魔法':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '水魔法':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '風魔法':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '土魔法':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '魔法のランプ': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '魔法の鍵': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '魔法使い': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '勇者':     { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    '成竜':     { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    // 選んで獲得系（シンプル版では効果なし）
    '魔法陣':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'ろうそく': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    '魔法の箒': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    // 情報系（シンプル版では効果なし）。並び替えはv3で廃止し「見るだけ」
    '杖':         { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '三角帽子':   { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '水晶玉':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '魔法のマント': { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '本':         { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '魔導書':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '満月':       { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
    // 防御系（シンプル版では効果なし）
    '剣士':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '弓使い':   { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '兜':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '盾':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '鎧':       { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '聖なる盾': { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    'ニンニク': { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '十字架':   { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '聖水':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '青龍':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '朱雀':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '白虎':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '玄武':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '僧侶':     { system: 'defense', strength: 'weak', effect: { type: 'shield', n: 1, temporary: true }, simple: null },
    // 妨害系（「1枚捨てさせる」形はシンプル版でも有効）
    '剣':       { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '竜の鱗':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '狼の牙':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '伸びた爪': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '聖剣':     { system: 'disrupt', strength: 'weak', effect: { type: 'discardOpponentChosen', n: 1 }, simple: 'same' },
    // 回収系（シンプル版では効果なし）
    'フェニックス': { system: 'recover', strength: 'strong', effect: { type: 'recover', mode: 'choice', drawAfter: 1 }, simple: null },
    'ハーブ':   { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    'キノコ':   { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    '泉の水':   { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    '空き瓶':   { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    '金の卵':   { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    '灰':       { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    '炎':       { system: 'recover', strength: 'weak', effect: { type: 'recover', mode: 'random' }, simple: null },
    // 点数系（シンプル版では効果なし）
    '頭部付き胴体': { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '右腕':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '左腕':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '右脚':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '左脚':     { system: 'points', strength: 'strong', effect: { type: 'points', n: 50 }, simple: null },
    '宝石':     { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    '金貨の山': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ドラゴンの卵': { system: 'points', strength: 'weak', effect: { type: 'points', n: 10 }, simple: null }
  };

  var deck = {
    id: 'deck2',
    name: '魔法と冒険',
    agariBonus: 300,          // docs/scoring-v3-final.md 第5-1項（確定値）
    initialHand: 7,           // デッキ6のみ8枚（spec-v3 第3-1項）
    dondenThreshold: 260,     // どんでん返しの割合条件の目安（scoring-v3-final.md 第5-2項）
    patterns: patterns,
    cardEffects: cardEffects
  };

  root.Agari = root.Agari || {};
  root.Agari.decks = root.Agari.decks || {};
  root.Agari.decks.deck2 = deck;
  if (typeof module !== 'undefined' && module.exports) module.exports = deck;
})(typeof globalThis !== 'undefined' ? globalThis : this);
