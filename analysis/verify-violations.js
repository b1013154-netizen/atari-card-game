// 不変条件違反（手札15枚）の分類検証。
// sim-large.js の違反記録は「takeTurn 直後に手札が15枚」を無条件に数えていたが、
// 上がりターンではラウンドが手札整理より先に終わるため、整理前の15枚が残る。
// これは仕様上の許容（効果で一時的に超えるのは可・上がり優先）であり、
// run-tests.js の不変条件定義でも手札上限は phase==='draw'（通常のターン境界）
// でのみ検査する。本スクリプトは違反シードを再現し、各超過イベントを
// 発生フェイズで分類する。
//
// 使い方：node analysis/verify-violations.js <条件番号...> <サンプル数>
//   各条件の違反シード（ソート済み）から等間隔にサンプル数だけ抽出して再現する。
'use strict';

var fs = require('fs');
var path = require('path');

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');

var SAME_SPECIALS = ['okawari', 'mushimegane', 'tatsumaki', 'kinko', 'timemachine'];
var CONDITIONS = {
  1:  { mode: 'simple',   choiceDraw: true,  length: 'standard', levels: ['normal', 'normal'] },
  2:  { mode: 'simple',   choiceDraw: false, length: 'standard', levels: ['normal', 'normal'] },
  3:  { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['normal', 'normal'] },
  4:  { mode: 'advanced', choiceDraw: false, length: 'standard', levels: ['normal', 'normal'] },
  5:  { mode: 'simple',   choiceDraw: true,  length: 'short',    levels: ['normal', 'normal'] },
  6:  { mode: 'advanced', choiceDraw: true,  length: 'short',    levels: ['normal', 'normal'] },
  7:  { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['strong', 'strong'] },
  8:  { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['normal', 'normal'], sameSpecials: SAME_SPECIALS },
  9:  { mode: 'simple',   choiceDraw: true,  length: 'standard', levels: ['normal', 'weak'] },
  10: { mode: 'simple',   choiceDraw: true,  length: 'standard', levels: ['weak', 'normal'] },
  11: { mode: 'simple',   choiceDraw: true,  length: 'standard', levels: ['normal', 'strong'] },
  12: { mode: 'simple',   choiceDraw: true,  length: 'standard', levels: ['strong', 'normal'] },
  13: { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['normal', 'weak'] },
  14: { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['weak', 'normal'] },
  15: { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['normal', 'strong'] },
  16: { mode: 'advanced', choiceDraw: true,  length: 'standard', levels: ['strong', 'normal'] }
};

function replay(cond, seed, out) {
  var state = game.createMatch({ mode: cond.mode, choiceDraw: cond.choiceDraw, length: cond.length, deckId: 'deck1', seed: seed });
  if (cond.sameSpecials) game.setSpecials(state, { 0: cond.sameSpecials.slice(), 1: cond.sameSpecials.slice() });
  game.startMatch(state);
  var decide = cpu.makeDecide(state, cond.levels);
  var guard = 0;
  while (state.phase !== 'matchEnd') {
    if (guard++ > 20000) throw new Error('guard');
    if (state.phase === 'roundEnd') { game.nextRound(state); continue; }
    cpu.takeTurn(state, cond.levels, decide);
    state.players.forEach(function (pl, i) {
      if (pl.hand.length > game.HAND_LIMIT) {
        var key = state.phase; // 'draw' | 'roundEnd' | 'matchEnd'
        out[key] = (out[key] || 0) + 1;
        if (key === 'draw' && out.samples.length < 5) {
          out.samples.push({ seed: seed, player: i, hand: pl.hand.length, round: state.round });
        }
      }
    });
  }
}

var args = process.argv.slice(2);
var sampleN = parseInt(args[args.length - 1], 10);
var condNos = args.slice(0, -1).map(function (a) { return parseInt(a, 10); });
var result = {};
condNos.forEach(function (k) {
  var part = JSON.parse(fs.readFileSync(path.join(__dirname, 'sim-large-parts', 'cond-' + String(k).padStart(2, '0') + '.json'), 'utf8'));
  var seeds = Array.from(new Set(part.violations.map(function (v) { return v.seed; }))).sort(function (a, b) { return a - b; });
  var step = Math.max(1, Math.floor(seeds.length / sampleN));
  var picked = [];
  for (var i = 0; i < seeds.length && picked.length < sampleN; i += step) picked.push(seeds[i]);
  var out = { draw: 0, roundEnd: 0, matchEnd: 0, samples: [] };
  picked.forEach(function (seed) { replay(CONDITIONS[k], seed, out); });
  result[k] = { distinctSeeds: seeds.length, sampledMatches: picked.length, byPhase: out };
  console.log('cond ' + k + ': sampled ' + picked.length + '/' + seeds.length + ' matches, events by phase: ' +
    JSON.stringify({ draw: out.draw, roundEnd: out.roundEnd, matchEnd: out.matchEnd }) +
    (out.samples.length ? ' DRAW-PHASE SAMPLES: ' + JSON.stringify(out.samples) : ''));
});
fs.writeFileSync(path.join(__dirname, 'verify-violations-result.json'), JSON.stringify(result, null, 1));
console.log('written: analysis/verify-violations-result.json');
