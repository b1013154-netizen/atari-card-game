// スペシャルカード候補プールのデータ。
// 出典：docs/special-cards-50.md（候補50件）、docs/spec-v3-two-modes.md（v3での修正）。
//
// v3修正の反映：
// - 停電（B3）は spec-v3 第3-3項4 で「次のドローを1枚減らす（最低1枚）」に統一（落とし穴と同形）。
//   強さ区分も同項の差し替え対象で、落とし穴と同じ「中」に統一済み（旧「強」のまま残っていたものを修正。L-03）。
// - 金庫（P1）は spec-v3 第3-3項3 で割合型「そのラウンドの完成パターン点合計の+10%」に変更。
// - 大入り袋（P3）は同項で「上がりボーナスの+30%」に変更。
// - どんでん返し（R6）の条件は同項で割合化：累計スコア差が「そのデッキの想定1ラウンド総得点の25%以上」。
//   実数値はデッキデータ側の dondenThreshold を使う（デッキ1=250。scoring-v3-final.md 第5-2項）。
// - バーゲンセール（P7）は同項で「定義不能として廃止」のため、このプールには含めない（49件）。
// - のぞきメガネ（O1）の「並び替え」は spec-v3 第3-3項5 で廃止し「見るだけ」に統一。
// - 宅配便（S1）・召喚陣（S2相当）のサーチは、2026-12-19 の決定で「山札の上10枚から選ぶ」
//   範囲制限形に確定した（エンジン側の searchDeckTop / searchMissingTop で解決する）。
//
// simple: true の10種がシンプル版の候補プール（spec-v3 第4-3項）。
// effect.type はエンジン側の解決ハンドラに対応する。
(function (root) {
  'use strict';

  var specials = [
    // ドロー系
    { id: 'okawari',   name: 'おかわり',       system: 'draw', strength: 'weak',   simple: true,  effect: { type: 'draw', n: 2 } },
    { id: 'kaitenzushi', name: '回転寿司',     system: 'draw', strength: 'mid',    simple: false, effect: { type: 'drawBoth', self: 2, opponent: 1 } },
    { id: 'fukubukuro', name: '福袋',          system: 'draw', strength: 'mid',    simple: false, effect: { type: 'drawReturnBottom', draw: 3, back: 1 } },
    { id: 'buffet',    name: 'ビュッフェ',     system: 'draw', strength: 'mid',    simple: false, effect: { type: 'drawExtraCleanup', draw: 3, extraCleanup: 2 } },
    { id: 'hayaoki',   name: '早起き',         system: 'draw', strength: 'weak',   simple: false, effect: { type: 'nextDrawPlus', n: 1 } },
    { id: 'ooogui',    name: '大食い選手権',   system: 'draw', strength: 'strong', simple: false, effect: { type: 'drawNoDeclare', n: 5 } },
    // サーチ系
    { id: 'takuhai',   name: '宅配便',         system: 'search', strength: 'strong', simple: false, effect: { type: 'searchDeckTop', n: 10 } },
    { id: 'kaimonomemo', name: '買い物メモ',   system: 'search', strength: 'mid',  simple: false, effect: { type: 'searchTopNamed', n: 10 } },
    { id: 'mushimegane', name: '虫めがね',     system: 'search', strength: 'weak', simple: true,  effect: { type: 'takeFromTop', n: 5 } },
    { id: 'yoyakuchumon', name: '予約注文',    system: 'search', strength: 'mid',  simple: false, effect: { type: 'reserveTop' } },
    { id: 'shokanjin', name: '召喚陣',         system: 'search', strength: 'strong', simple: false, effect: { type: 'searchMissingTop', n: 10 } },
    { id: 'sakuin',    name: '索引カード',     system: 'search', strength: 'mid',  simple: false, effect: { type: 'searchTopGenre', n: 6, genre: 'quiz' } },
    // 防御系
    { id: 'higasa',    name: '日傘',           system: 'defense', strength: 'weak', simple: true, effect: { type: 'shield', n: 1 } },
    { id: 'yoroi',     name: '鎧',             system: 'defense', strength: 'mid',  simple: false, effect: { type: 'shield', n: 2 } },
    { id: 'migawari',  name: '身代わり人形',   system: 'defense', strength: 'mid',  simple: false, effect: { type: 'standIn' } },
    { id: 'kagitsuki', name: '鍵付き日記',     system: 'defense', strength: 'weak', simple: false, effect: { type: 'infoBlock' } },
    { id: 'hokensho',  name: '保険証',         system: 'defense', strength: 'mid',  simple: false, effect: { type: 'insurance' } },
    { id: 'kekkai',    name: '結界',           system: 'defense', strength: 'strong', simple: false, effect: { type: 'barrier' } },
    // 妨害系
    { id: 'tatsumaki', name: '竜巻',           system: 'disrupt', strength: 'mid',  simple: true,  effect: { type: 'discardOpponentRandom', n: 1 } },
    { id: 'otoshiana', name: '落とし穴',       system: 'disrupt', strength: 'mid',  simple: false, effect: { type: 'drawReductionOpponent', n: 1 } },
    { id: 'teiden',    name: '停電',           system: 'disrupt', strength: 'mid',    simple: false, effect: { type: 'drawReductionOpponent', n: 1 } },
    { id: 'jutai',     name: '渋滞',           system: 'disrupt', strength: 'weak', simple: false, effect: { type: 'blockSpecialOpponent' } },
    { id: 'kyofu',     name: '強風',           system: 'disrupt', strength: 'weak', simple: false, effect: { type: 'returnOpponentToDeck', n: 1 } },
    { id: 'sottai',    name: '早退届',         system: 'disrupt', strength: 'mid',  simple: false, effect: { type: 'removeShieldOpponent', n: 1 } },
    { id: 'hooko',     name: 'モンスターの咆哮', system: 'disrupt', strength: 'mid', simple: false, effect: { type: 'peekChooseDiscardOpponent', look: 2 } },
    // 逆転系
    { id: 'kishikaisei', name: '起死回生',     system: 'comeback', strength: 'strong', simple: false, effect: { type: 'draw', n: 3 }, usableWhen: 'losing' },
    { id: 'dotanba',   name: '土壇場の粘り',   system: 'comeback', strength: 'mid',  simple: false, effect: { type: 'shieldDraw', shields: 1, draw: 1 }, usableWhen: 'opponentReach' },
    { id: 'oendan',    name: '応援団',         system: 'comeback', strength: 'mid',  simple: false, effect: { type: 'takeFromTop', n: 5 }, usableWhen: 'behindOnPatterns' },
    { id: 'haisha',    name: '敗者復活戦',     system: 'comeback', strength: 'strong', simple: false, effect: { type: 'recoverAny' }, usableWhen: 'noCompletion' },
    { id: 'lastspurt', name: 'ラストスパート', system: 'comeback', strength: 'mid',  simple: false, effect: { type: 'lastSpurt' } },
    { id: 'donden',    name: 'どんでん返し',   system: 'comeback', strength: 'strong', simple: false, effect: { type: 'halveOpponentPattern' }, usableWhen: 'donden' },
    // 得点系
    { id: 'kinko',     name: '金庫',           system: 'points', strength: 'mid',  simple: true,  effect: { type: 'vault' } },
    { id: 'kinmedal',  name: '金メダル',       system: 'points', strength: 'mid',  simple: false, effect: { type: 'armPatternBonus', amount: 150, minSize: 0 } },
    { id: 'ooiri',     name: '大入り袋',       system: 'points', strength: 'weak', simple: false, effect: { type: 'ooiri' } },
    { id: 'pointcard', name: 'ポイントカード', system: 'points', strength: 'weak', simple: false, effect: { type: 'pointCard', per: 30, max: 3 } },
    { id: 'trophy',    name: '優勝トロフィー', system: 'points', strength: 'strong', simple: false, effect: { type: 'trophy' }, usableWhen: 'finalRound' },
    { id: 'oobutsu',   name: '大物狙い',       system: 'points', strength: 'mid',  simple: false, effect: { type: 'armPatternBonus', amount: 200, minSize: 4 } },
    // ワイルド・代替系
    { id: 'copyki',    name: 'コピー機',       system: 'wild', strength: 'mid',  simple: true,  effect: { type: 'copyCard' } },
    { id: 'nendo',     name: '何にでもなる粘土', system: 'wild', strength: 'mid', simple: false, effect: { type: 'wildSubstitute' } },
    { id: 'henshin',   name: '変身薬',         system: 'wild', strength: 'mid',  simple: false, effect: { type: 'transform', n: 6 } },
    { id: 'almighty',  name: 'オールマイティ券', system: 'wild', strength: 'strong', simple: false, effect: { type: 'joker' } },
    { id: 'mimic',     name: '物まね芸人',     system: 'wild', strength: 'weak', simple: false, effect: { type: 'mimic' }, usableWhen: 'opponentUsedSpecial' },
    { id: 'yobinokagi', name: '予備の鍵',      system: 'wild', strength: 'weak', simple: false, effect: { type: 'rescueKey', n: 5 } },
    // その他系
    { id: 'nozoki',    name: 'のぞきメガネ',   system: 'info', strength: 'weak', simple: true,  effect: { type: 'peekDeck', n: 3 } },
    { id: 'hayaokuri', name: '早送り',         system: 'other', strength: 'mid',  simple: true,  effect: { type: 'extraDeclare' } },
    { id: 'oosoji',    name: '大掃除',         system: 'other', strength: 'mid',  simple: true,  effect: { type: 'resetHand' } },
    { id: 'timemachine', name: 'タイムマシン', system: 'recover', strength: 'strong', simple: true, effect: { type: 'recoverAny' } },
    { id: 'toushi',    name: '手札透視',       system: 'info', strength: 'mid',  simple: false, effect: { type: 'peekOpponentHand' } },
    { id: 'enchosen',  name: '延長戦',         system: 'other', strength: 'strong', simple: false, effect: { type: 'extraReshuffle' } }
  ];

  var byId = {};
  specials.forEach(function (s) { byId[s.id] = s; });

  var api = {
    all: specials,
    byId: byId,
    simplePool: specials.filter(function (s) { return s.simple; })
  };
  root.Agari = root.Agari || {};
  root.Agari.specials = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
