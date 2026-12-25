// M1 検証スクリプト（Node.js）。
// 実行：node test/run-tests.js
// (a) 1対戦が最後まで破綻なく進むこと（不変条件チェック付き）
// (b) CPU同士の自動対戦を複数回回し、勝率と平均ターン数を出すこと
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
}

// 不変条件：インスタンスの所在の一意性と総数、手札上限（ターン終了時点）、完成数
function checkInvariants(state, label) {
  var seen = {};
  var total = 0;
  var zones = [
    ['deck', state.deck],
    ['discard', state.discardPile],
    ['hand0', state.players[0].hand],
    ['hand1', state.players[1].hand]
  ];
  zones.forEach(function (z) {
    z[1].forEach(function (id) {
      if (seen[id]) failures.push(label + ': instance ' + id + ' in two zones (' + seen[id] + ' & ' + z[0] + ')');
      seen[id] = z[0];
      total++;
    });
  });
  if (total !== state.totalInstances) {
    failures.push(label + ': instance total ' + total + ' != ' + state.totalInstances);
  }
  state.players.forEach(function (pl, i) {
    if (pl.completed.length > 3) failures.push(label + ': player' + i + ' completed > 3');
    if (pl.shields.length > game.SHIELD_LIMIT) failures.push(label + ': player' + i + ' shields > 3');
    pl.completed.forEach(function (rec) {
      rec.cardIds.forEach(function (id) {
        if (state.discardPile.indexOf(id) < 0 && !pl.flags.insuranceCard) {
          // 完成カードは捨て札にあるはず（保険証で戻った場合のみ手札）
          if (state.players[0].hand.indexOf(id) < 0 && state.players[1].hand.indexOf(id) < 0) {
            failures.push(label + ': completed card ' + id + ' not in discard');
          }
        }
      });
    });
  });
  if (state.phase === 'draw') {
    // ターン終了直後：両者とも手札上限以下でなければならない
    state.players.forEach(function (pl, i) {
      if (pl.hand.length > game.handLimit(state)) {
        failures.push(label + ': player' + i + ' hand ' + pl.hand.length + ' > ' + game.handLimit(state) + ' at turn boundary');
      }
    });
  }
}

function playMatch(config, levels, opts) {
  opts = opts || {};
  var state = game.createMatch(config);
  game.startMatch(state); // M1.3：開始順序の分離（Q-22）に追随
  var decide = cpu.makeDecide(state, levels);
  check(state.deck.length + state.players[0].hand.length + state.players[1].hand.length === 127,
    'deck1 total at start should be 127, got ' + (state.deck.length + 14));
  var turns = 0;
  var guard = 0;
  while (state.phase !== 'matchEnd') {
    if (guard++ > 20000) { failures.push('match did not finish (guard)'); break; }
    if (state.phase === 'roundEnd') { game.nextRound(state); continue; }
    cpu.takeTurn(state, levels, decide);
    turns++;
    if (opts.checkEachTurn) checkInvariants(state, 'turn ' + turns);
  }
  checkInvariants(state, 'match end');
  return { state: state, turns: turns };
}

// ===== (a) 1対戦の完走（シンプル版・標準3ラウンド・選択ドローON） =====
console.log('=== (a) single match: simple / standard / choiceDraw ON / normal vs normal ===');
var single = playMatch(
  { mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1', seed: 42 },
  ['normal', 'normal'],
  { checkEachTurn: true }
);
console.log('winner:', single.state.matchResult.winner,
  'scores:', single.state.matchResult.scores,
  'agari:', single.state.matchResult.agariCounts,
  'turns:', single.turns);

// ===== (b) CPU同士の自動対戦 =====
function batch(label, config, levels, n, seedBase) {
  var wins = [0, 0], draws = 0, flows = 0, totalTurns = 0, totalRounds = 0;
  for (var i = 0; i < n; i++) {
    var cfg = Object.assign({}, config, { seed: seedBase + i });
    var r = playMatch(cfg, levels, {});
    var w = r.state.matchResult.winner;
    if (w === null) draws++; else wins[w]++;
    totalTurns += r.turns;
    totalRounds += config.rounds != null ? config.rounds : game.roundsFor(config.mode, config.length || 'standard', 'deck1');
    r.state.log.forEach(function (e) { if (e.msg.indexOf('は流れ') >= 0) flows++; });
  }
  console.log(label + ': n=' + n +
    ' P0 wins ' + wins[0] + ' (' + (wins[0] / n * 100).toFixed(1) + '%)' +
    ' P1 wins ' + wins[1] + ' (' + (wins[1] / n * 100).toFixed(1) + '%)' +
    ' draws ' + draws +
    ' avg turns/round ' + (totalTurns / totalRounds).toFixed(1) +
    ' flow rounds ' + flows);
  return { wins: wins, draws: draws };
}

console.log('=== (b) CPU vs CPU batches (deck1) ===');
batch('simple std  P0=normal vs P1=weak  ', { mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1' }, ['normal', 'weak'], 40, 1000);
batch('simple std  P0=normal vs P1=normal', { mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1' }, ['normal', 'normal'], 40, 2000);
batch('simple std  P0=normal vs P1=strong', { mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1' }, ['normal', 'strong'], 40, 3000);
batch('simple std  P0=strong vs P1=weak  ', { mode: 'simple', choiceDraw: true, length: 'standard', deckId: 'deck1' }, ['strong', 'weak'], 20, 4000);
batch('simple std  choiceDraw OFF n/n    ', { mode: 'simple', choiceDraw: false, length: 'standard', deckId: 'deck1' }, ['normal', 'normal'], 20, 5000);
batch('advanced std P0=normal vs P1=normal', { mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1' }, ['normal', 'normal'], 20, 6000);
batch('advanced std P0=normal vs P1=strong', { mode: 'advanced', choiceDraw: true, length: 'standard', deckId: 'deck1' }, ['normal', 'strong'], 20, 7000);

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 30).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all invariants OK');
}
