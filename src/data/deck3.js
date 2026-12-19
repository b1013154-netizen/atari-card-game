// デッキ3「実はある組」のデータ。
// 出典：docs/deck-compositions.md（構成）、docs/scoring-v3-final.md 第4項（得点表・確定値）、
// docs/card-effects.md 第4項（カード個別効果）、docs/spec-v3-two-modes.md（v3での修正）。
// 完成効果の原文は候補ドキュメント（pattern-candidates-new-directions.md 方向B、
// chatgpt-pattern-rounds2.md ラウンド2・3）に拠り、v3の統一形に寄せた：
// - 情報系の「並び替え」は「見るだけ」（peekDeck）に統一
// - 「ドローを止める」は「次のドローを1枚減らす（最低1枚）」（drawReductionOpponent）に統一
// - 点数追加は +150点固定（scoreAdd）
// - 戦国の三英傑の効果は deck-compositions.md の統合注記どおり点数追加（N案）を正とする
// カード名の表記統一（card-effects.md 第4項）：DNAの四塩基の構成カードは
// アデニン／チミン／グアニン／シトシン、国連安保理常任理事国は国名（アメリカ等）。
//
// カード効果の simple フィールドの付け方は deck1.js と同じ。
(function (root) {
  'use strict';

  var patterns = [
    { id: 'historyclass', name: '歴史の体験授業', cards: ['タイムマシン', '教科書', '織田信長'],                       score: 300, effect: { type: 'recover', mode: 'choice' } },
    { id: 'shinsengumi', name: '新選組の幹部',   cards: ['近藤勇', '土方歳三', '沖田総司'],                           score: 340, effect: { type: 'drawReductionOpponent', n: 1 } },
    { id: 'tokugawa4',   name: '徳川四天王',     cards: ['本多忠勝', '榊原康政', '井伊直政', '酒井忠次'],             score: 400, effect: { type: 'shield', n: 1 } },
    { id: 'oda4',        name: '織田四天王',     cards: ['滝川一益', '柴田勝家', '丹羽長秀', '明智光秀'],             score: 390, effect: { type: 'draw', n: 2 } },
    { id: 'sengoku3',    name: '戦国の三英傑',   cards: ['織田信長', '豊臣秀吉', '徳川家康'],                         score: 250, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'bakumatsu4',  name: '幕末の四大人斬り', cards: ['河上彦斎', '田中新兵衛', '岡田以蔵', '中村半次郎'],       score: 410, effect: { type: 'discardOpponentRandom', n: 1 } },
    { id: 'gosanke',     name: '徳川御三家',     cards: ['尾張家', '紀伊家', '水戸家'],                               score: 330, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'sankei',      name: '日本三景',       cards: ['松島', '天橋立', '宮島'],                                   score: 340, effect: { type: 'takeFromTop', n: 5 } },
    { id: 'sanmeien',    name: '日本三名園',     cards: ['兼六園', '偕楽園', '後楽園'],                               score: 330, effect: { type: 'shield', n: 1 } },
    { id: 'fourcivs',    name: '四大文明',       cards: ['エジプト文明', 'メソポタミア文明', 'インダス文明', '黄河文明'], score: 370, effect: { type: 'peekDeck', n: 5 } },
    { id: 'beatles',     name: 'ビートルズのメンバー', cards: ['ジョン・レノン', 'ポール・マッカートニー', 'ジョージ・ハリスン', 'リンゴ・スター'], score: 390, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'apollo11',    name: 'アポロ11号の搭乗員', cards: ['ニール・アームストロング', 'バズ・オルドリン', 'マイケル・コリンズ'], score: 330, effect: { type: 'recover', mode: 'choice', drawAfter: 2 } },
    { id: 'renaissance3', name: 'ルネサンス三大巨匠', cards: ['レオナルド・ダ・ヴィンチ', 'ミケランジェロ', 'ラファエロ'], score: 330, effect: { type: 'scoreAdd', n: 150 } },
    { id: 'nobel1903',   name: '1903年ノーベル物理学賞', cards: ['アンリ・ベクレル', 'ピエール・キュリー', 'マリー・キュリー'], score: 290, effect: { type: 'takeFromTop', n: 5 } },
    { id: 'dna',         name: 'DNAの四塩基',   cards: ['アデニン', 'チミン', 'グアニン', 'シトシン'],                 score: 270, effect: { type: 'searchAny' } },
    { id: 'atpair',      name: 'A–T塩基対',     cards: ['アデニン', 'チミン'],                                       score: 120, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'gcpair',      name: 'G–C塩基対',     cards: ['グアニン', 'シトシン'],                                     score: 130, effect: { type: 'exchangeSelf', discard: 1, draw: 1 } },
    { id: 'unsc',        name: '国連安保理常任理事国', cards: ['アメリカ', 'イギリス', 'フランス', '中国', 'ロシア'], score: 430, effect: { type: 'shield', n: 1 } },
    { id: 'curies',      name: 'キュリー夫妻',   cards: ['ピエール・キュリー', 'マリー・キュリー'],                   score: 130, effect: { type: 'takeFromTop', n: 3 } },
    { id: 'kiyosu',      name: '清洲同盟',       cards: ['織田信長', '徳川家康'],                                     score: 130, effect: { type: 'draw', n: 1 } }
  ];
  // TODO（正本未確定・出典間の食い違い）：
  // - アポロ11号の搭乗員：完成効果が N案「カードを3枚引く」と G案「2枚ドロー＋捨て札1枚回収」で
  //   食い違う。deck-compositions.md の効果系統（ドロー加速＋捨て札回収の複合）と
  //   scoring-v3-final.md の効果調整（捨て札回収+10）に寄せ、G案の複合形で暫定実装した。
  // - 1903年ノーベル物理学賞：原文は「上5枚を見て2枚獲得」。獲得2枚は獲得系で最強クラスのため
  //   1枚への格下げが検討課題（deck-compositions.md 第4項）だが未確定。エンジンの takeFromTop が
  //   1枚取得のため、暫定で「上5枚から1枚」とした。
  // - DNAの四塩基：原文は「山札から手札と同じ種類のカード1枚を獲得」（複製）。エンジンに
  //   該当する効果タイプがないため、暫定で searchAny に寄せた。
  // - 歴史の体験授業：原文は「捨て札から人物カード1枚を獲得」。エンジンに人物限定の回収がないため、
  //   暫定で通常の選択回収とした。
  // - 清洲同盟：完成効果は正本で未定（scoring-v3-final.md 第6項）。テーマ連想で暫定の効果を置いた。

  // カード個別効果（docs/card-effects.md 第4項、デッキ3登場分55種）。表記は deck1.js と同じ。
  var cardEffects = {
    // ドロー系（シンプル版でも全て有効）
    'マイケル・コリンズ': { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '滝川一益':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '柴田勝家':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '丹羽長秀':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    '明智光秀':   { system: 'draw', strength: 'mid', effect: { type: 'drawThenDiscard', draw: 2, discard: 1 }, simple: 'same' },
    'ニール・アームストロング': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    'バズ・オルドリン': { system: 'draw', strength: 'weak', effect: { type: 'peekTake', n: 2 }, simple: 'same' },
    // 選んで獲得系（シンプル版では効果なし）
    'アデニン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'チミン':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'グアニン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'シトシン':   { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '松島':       { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '天橋立':     { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    '宮島':       { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'アンリ・ベクレル': { system: 'acquire', strength: 'mid', effect: { type: 'takeFromTop', n: 4 }, simple: null },
    'ピエール・キュリー': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    'マリー・キュリー': { system: 'acquire', strength: 'weak', effect: { type: 'conditionalSearch', n: 3 }, simple: null },
    // 情報系（シンプル版では効果なし）。並び替えはv3で廃止し「見るだけ」
    'エジプト文明':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'メソポタミア文明': { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    'インダス文明':     { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '黄河文明':         { system: 'info', strength: 'mid', effect: { type: 'peekDeck', n: 3 }, simple: null },
    '教科書':     { system: 'info', strength: 'weak', effect: { type: 'peekOpponent', n: 1 }, simple: null },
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
    '兼六園':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '偕楽園':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    '後楽園':     { system: 'defense', strength: 'mid', effect: { type: 'shield', n: 1 }, simple: null },
    // 妨害系（「1枚捨てさせる」形はシンプル版でも有効）
    '近藤勇':     { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '土方歳三':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '沖田総司':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '河上彦斎':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '田中新兵衛': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '岡田以蔵':   { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    '中村半次郎': { system: 'disrupt', strength: 'mid', effect: { type: 'discardOpponentRandom', n: 1 }, simple: 'same' },
    // 交換・整理系（シンプル版では効果なし）
    '尾張家':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '紀伊家':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    '水戸家':     { system: 'exchange', strength: 'mid', effect: { type: 'exchangeSelf', discard: 2, draw: 2 }, simple: null },
    // 回収系（シンプル版では効果なし）
    'タイムマシン': { system: 'recover', strength: 'mid', effect: { type: 'recover', mode: 'choice' }, simple: null },
    // 点数系（シンプル版では効果なし）
    'ジョン・レノン': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ポール・マッカートニー': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ジョージ・ハリスン': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'リンゴ・スター': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'レオナルド・ダ・ヴィンチ': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ミケランジェロ': { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    'ラファエロ':   { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    '豊臣秀吉':     { system: 'points', strength: 'mid', effect: { type: 'points', n: 30 }, simple: null },
    '徳川家康':     { system: 'points', strength: 'weak', effect: { type: 'points', n: 10 }, simple: null },
    '織田信長':     { system: 'points', strength: 'weak', effect: { type: 'points', n: 10 }, simple: null }
  };

  var deck = {
    id: 'deck3',
    name: '実はある組',
    agariBonus: 300,          // docs/scoring-v3-final.md 第5-1項（確定値）
    initialHand: 7,           // デッキ6のみ8枚（spec-v3 第3-1項）
    dondenThreshold: 250,     // どんでん返しの割合条件の目安（scoring-v3-final.md 第5-2項）
    patterns: patterns,
    cardEffects: cardEffects
  };

  root.Agari = root.Agari || {};
  root.Agari.decks = root.Agari.decks || {};
  root.Agari.decks.deck3 = deck;
  if (typeof module !== 'undefined' && module.exports) module.exports = deck;
})(typeof globalThis !== 'undefined' ? globalThis : this);
