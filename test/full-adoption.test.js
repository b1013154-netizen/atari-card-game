// 全部入り（効果再設計＋公開市場＋汎用探索）の製品化の回帰テスト。
// 仕様：~/workspace/card-game-design/simple-full-adoption-spec.md、
//       ~/workspace/card-game-design/all-decks-redesign-spec.md（全デッキ展開）、
//       ~/workspace/card-game-design/ui-rebuild-design.md §6-10。
// 実行：node test/full-adoption.test.js
// 検証内容：
// - 製品用 createMatch の受け付け範囲
//   - シンプル版：全デッキで simpleFx='redesign'／market／explore を指定できる
//   - 上級版：market／explore のみ指定でき、simpleFx はエラーになる
//     （効果は従来の上級版フル効果のままで、再設計テーブルは効かない）
//   - 未知の simpleFx 値、scoring／fxVariant／initialHand／rounds は
//     引き続きエラーになること
// - 未指定時は従来ルール（全部入りなし）のままであること
// - 再設計テーブルが全デッキの製品マッチで正本として効くこと
//   （デッキ1は確定テーブルの内訳まで検証）
// - 製品マッチ（全デッキ×シンプル版の全部入り／全デッキ×上級版の
//   市場・探索つき）が CPU ミラーで完走し、インスタンス保存
//   （市場ゾーン込み）が成立すること
// - 試作導線（createMatchForTest）は従来どおり使えること
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/deck2.js');
require('../src/data/deck3.js');
require('../src/data/deck4.js');
require('../src/data/deck5.js');
require('../src/data/deck6.js');
require('../src/data/specials.js');
var redesignTables = { deck1: require('../src/data/deck1-simple-redesign.js') };
for (var dn = 2; dn <= 6; dn++) {
  redesignTables['deck' + dn] = require('../src/data/deck' + dn + '-simple-redesign.js');
}
require('../src/data/deck1-simple-redesign-variants.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');

var ALL_DECKS = ['deck1', 'deck2', 'deck3', 'deck4', 'deck5', 'deck6'];

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
  console.log((cond ? '  OK  ' : '  NG  ') + label);
}
function expectRuleError(fn, label) {
  try {
    fn();
  } catch (e) {
    check(game.isRuleViolation(e), label);
    return;
  }
  check(false, label + '（拒否されるべきだった）');
}

var FULL = { simpleFx: 'redesign', market: true, explore: true };
function productCfg(extra) {
  return Object.assign({ mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 7 }, extra || {});
}

// ===== 製品API：シンプル版は全デッキで全部入りを指定できる =====
console.log('=== product createMatch: full set for all decks (simple) ===');
ALL_DECKS.forEach(function (deckId) {
  var st = game.createMatch(productCfg(Object.assign({}, FULL, { deckId: deckId })));
  check(st.config.simpleFx === 'redesign' && st.config.market === true && st.config.explore === true,
    deckId + ' simple: full set accepted');
  game.startMatch(st);
  check(st.market.length === 3, deckId + ' simple: market has 3 cards at round start, got ' + st.market.length);
});

// ===== 製品API：上級版は market／explore のみ。効果は上級版のまま =====
console.log('=== product createMatch: advanced takes market/explore only ===');
ALL_DECKS.forEach(function (deckId) {
  var st = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: deckId, seed: 7, market: true, explore: true });
  check(st.config.simpleFx === null && st.config.market === true && st.config.explore === true,
    deckId + ' advanced: market/explore accepted, simpleFx stays null');
  game.startMatch(st);
  check(st.market.length === 3, deckId + ' advanced: market has 3 cards at round start, got ' + st.market.length);
  // 再設計テーブルは上級版に適用されない（全種で上級版の効果と一致）
  var table = redesignTables[deckId];
  var differs = Object.keys(table).filter(function (nm) {
    var eff = game.cardEffectFor(st, nm);
    var adv = st.deckData.cardEffects[nm] && st.deckData.cardEffects[nm].effect;
    return JSON.stringify(eff) !== JSON.stringify(adv || null);
  });
  check(differs.length === 0, deckId + ' advanced: effects remain the advanced ones for all types' +
    (differs.length ? ' (differ: ' + differs.slice(0, 5).join('/') + ')' : ''));
});
expectRuleError(function () {
  game.createMatch(productCfg(Object.assign({}, FULL, { mode: 'advanced' })));
}, 'createMatch rejects simpleFx for deck1 advanced');
expectRuleError(function () {
  game.createMatch({ mode: 'advanced', deckId: 'deck3', seed: 1, simpleFx: 'redesign' });
}, 'createMatch rejects simpleFx for deck3 advanced');
expectRuleError(function () {
  game.createMatch(productCfg({ simpleFx: 'bogus' }));
}, 'createMatch rejects unknown simpleFx value');

// ===== 試作専用のままの指定は引き続きエラー =====
console.log('=== product createMatch: still-prototype options are rejected ===');
expectRuleError(function () {
  game.createMatch(productCfg({ scoring: { agariBonus: 200, midRate: 0.8 } }));
}, 'createMatch rejects scoring');
expectRuleError(function () {
  game.createMatch(productCfg({ fxVariant: 'x2r1' }));
}, 'createMatch rejects fxVariant');
expectRuleError(function () {
  game.createMatch(productCfg({ initialHand: 6 }));
}, 'createMatch rejects initialHand');
expectRuleError(function () {
  game.createMatch(productCfg({ rounds: 2 }));
}, 'createMatch rejects rounds');

// ===== 未指定時は従来ルール =====
console.log('=== product createMatch: defaults unchanged ===');
(function () {
  var st = game.createMatch(productCfg());
  check(st.config.simpleFx === null && st.config.market === false && st.config.explore === false,
    'no options: simpleFx null / market false / explore false');
  game.startMatch(st);
  check(st.market.length === 0, 'no options: market stays empty');
  var stA = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck4', seed: 7 });
  check(stA.config.simpleFx === null && stA.config.market === false && stA.config.explore === false,
    'advanced no options: simpleFx null / market false / explore false');
})();

// ===== 再設計テーブルが全デッキの製品マッチで効く =====
console.log('=== redesign tables are authoritative in product simple matches ===');
ALL_DECKS.forEach(function (deckId) {
  var st = game.createMatch(productCfg(Object.assign({}, FULL, { deckId: deckId })));
  game.startMatch(st);
  var table = redesignTables[deckId];
  var names = Object.keys(table);
  var mismatch = names.filter(function (nm) {
    return JSON.stringify(game.cardEffectFor(st, nm)) !== JSON.stringify(table[nm].effect);
  });
  check(mismatch.length === 0, deckId + ': all ' + names.length + ' types use the redesign table' +
    (mismatch.length ? ' (mismatch: ' + mismatch.slice(0, 5).join('/') + ')' : ''));
});

// ===== デッキ1確定テーブルの内訳 =====
console.log('=== deck1 final table details ===');
(function () {
  var redesignTable = redesignTables.deck1;
  var st = game.createMatch(productCfg(FULL));
  game.startMatch(st);
  var names = Object.keys(redesignTable);
  check(names.length === 61, 'redesign table covers 61 card types, got ' + names.length);
  var missing = names.filter(function (nm) { return game.cardEffectFor(st, nm) === null; });
  check(missing.length === 0, 'all 61 types have an effect in product simple mode' +
    (missing.length ? ' (missing: ' + missing.join('/') + ')' : ''));
  var exc = game.cardEffectFor(st, '桜');
  check(exc && exc.type === 'drawThenDiscard' && exc.draw === 2 && exc.discard === 1,
    'exchange is mid-draw type (draw 2, discard 1)');
  ['サンタ', 'ツリー', '鉛筆', '消しゴム', 'コップ', 'ボウリングピン'].forEach(function (nm) {
    var eff = game.cardEffectFor(st, nm);
    check(eff && eff.type === 'recover', nm + ' is recover family');
  });
  var search = game.cardEffectFor(st, '犬');
  check(search && search.type === 'takeFromTop' && search.n === 5, 'search stays top-5');
  // 系統分布（確定値：増加17／探索12／交換10／回収6／防御7／妨害9）
  var counts = {};
  names.forEach(function (nm) {
    var fam = redesignTable[nm].family;
    counts[fam] = (counts[fam] || 0) + 1;
  });
  check(counts.draw === 17 && counts.search === 12 && counts.exchange === 10 &&
    counts.recover === 6 && counts.defense === 7 && counts.disrupt === 9,
    'family distribution 17/12/10/6/7/9, got ' + JSON.stringify(counts));
  // 上級版は従来どおり（再設計テーブルは効かない）
  var stA = game.createMatch({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 7 });
  var adv = game.cardEffectFor(stA, '桜');
  check(adv && adv.type === 'exchangeSelf', 'advanced mode still uses the advanced effect for 桜');
})();

// ===== 製品マッチの完走とインスタンス保存 =====
console.log('=== product matches: CPU mirror completes, instances conserved ===');
function runMirror(cfg, label) {
  var st = game.createMatch(cfg);
  game.startMatch(st);
  var decide = cpu.makeDecide(st, ['normal', 'normal']);
  var guard = 0;
  while (st.phase !== 'matchEnd') {
    if (guard++ > 20000) { check(false, label + ': match did not finish'); return; }
    if (st.phase === 'roundEnd') { game.nextRound(st); continue; }
    cpu.takeTurn(st, ['normal', 'normal'], decide);
  }
  var zones = st.deck.length + st.discardPile.length + st.market.length +
    st.players[0].hand.length + st.players[1].hand.length;
  check(zones === st.totalInstances,
    label + ': instance conservation incl. market ' + zones + ' = ' + st.totalInstances);
}
ALL_DECKS.forEach(function (deckId) {
  [101, 202].forEach(function (seed) {
    runMirror(productCfg(Object.assign({}, FULL, { deckId: deckId, seed: seed })),
      deckId + ' simple full set (seed ' + seed + ')');
  });
  runMirror({ mode: 'advanced', choiceDraw: true, length: 'standard', deckId: deckId, seed: 303, market: true, explore: true },
    deckId + ' advanced market/explore (seed 303)');
});

// ===== 試作導線は壊れていない =====
console.log('=== createMatchForTest: prototype path intact ===');
(function () {
  var st = game.createMatchForTest({ mode: 'simple', deckId: 'deck1', seed: 9, rounds: 2, simpleFx: 'redesign' });
  check(st.config.simpleFx === 'redesign' && st.config.market === false,
    'createMatchForTest: partial proto (redesign only) still works');
  var st2 = game.createMatchForTest({ mode: 'simple', deckId: 'deck1', seed: 9, rounds: 2, simpleFx: 'redesign', fxVariant: 'x2r1' });
  check(st2.config.fxVariant === 'x2r1', 'createMatchForTest: fxVariant still works');
  var st3 = game.createMatchForTest({ mode: 'simple', deckId: 'deck1', seed: 9, rounds: 2, market: true, scoring: { agariBonus: 200 } });
  check(st3.config.market === true && !!st3.config.scoring, 'createMatchForTest: market+scoring still works');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
}
console.log('all full-adoption checks OK');
