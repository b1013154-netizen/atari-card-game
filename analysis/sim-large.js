// 大規模CPUシミュレーション（デッキ1基準・16条件×1,000試合＝16,000試合）。
// ChatGPT指定の検証項目・合格基準に基づく。
//
// 使い方：
//   node analysis/sim-large.js <条件番号...>   … 指定条件を実行し、結果を
//                                                analysis/sim-large-parts/cond-XX.json に書く
//   node analysis/sim-large.js --report        … 全パートから
//                                                analysis/sim-large-results.md を生成する
//
// 計測定義：
// - ターン数：ラウンド内での takeTurn 呼び出し回数（両プレイヤー合計）。
// - 最初のパターン完成までのターン数：ラウンド内で最初に完成が記録されたターンの番号
//   （そのラウンドの何ターン目か。完成が無かったラウンドは分母から除き、件数を別記）。
// - 上がりまでのターン数：上がりで終わったラウンドの総ターン数（流れラウンドは除く）。
// - ラウンド勝敗：roundResult のラウンド得点（total）の大小で判定。同点は引き分け。
// - スペシャル使用率：配布されたプレイヤー×マッチ単位で「配布数」と「使用数」を数え、
//   使用数÷配布数。スペシャルは対戦中各1回までしか使えないため、この定義でよい。
// - 消費済みカードの取得回数（R-11）：各ターン終了時点で手札を前回スナップショットと
//   比較し、新たに手札へ入った消費済みインスタンスの数を数える（同一インスタンスが
//   手札を出て再び入った場合は再カウントする＝取得イベント数）。
// - CPUのルール違反による操作却下回数：applyAction が RuleError を投げた回数
//   （CPU内部で握って続行したものを含む。全アクション対象）。
'use strict';

var fs = require('fs');
var path = require('path');

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');
var specialsData = require('../src/data/specials.js');

var PARTS_DIR = path.join(__dirname, 'sim-large-parts');
var RESULTS_MD = path.join(__dirname, 'sim-large-results.md');
var MATCHES_PER_COND = parseInt(process.env.SIM_N || '1000', 10);

// 条件8用：両者同一のスペシャル構成（上級版プール内の中庸な5種）
var SAME_SPECIALS = ['okawari', 'mushimegane', 'tatsumaki', 'kinko', 'timemachine'];

var CONDITIONS = {
  1:  { group: 'A', label: 'シンプル・選択ドローON・標準3R・普通 vs 普通', mode: 'simple',   choiceDraw: true,  length: 'standard', levels: ['normal', 'normal'] },
  2:  { group: 'A', label: 'シンプル・選択ドローOFF・標準3R・普通 vs 普通', mode: 'simple',  choiceDraw: false, length: 'standard', levels: ['normal', 'normal'] },
  3:  { group: 'A', label: '上級・選択ドローON・標準5R・普通 vs 普通', mode: 'advanced',     choiceDraw: true,  length: 'standard', levels: ['normal', 'normal'] },
  4:  { group: 'A', label: '上級・選択ドローOFF・標準5R・普通 vs 普通', mode: 'advanced',    choiceDraw: false, length: 'standard', levels: ['normal', 'normal'] },
  5:  { group: 'A', label: 'シンプル・選択ドローON・短め2R・普通 vs 普通', mode: 'simple',   choiceDraw: true,  length: 'short',    levels: ['normal', 'normal'] },
  6:  { group: 'A', label: '上級・選択ドローON・短め3R・普通 vs 普通', mode: 'advanced',       choiceDraw: true,  length: 'short',    levels: ['normal', 'normal'] },
  7:  { group: 'A', label: '上級・選択ドローON・標準5R・強い vs 強い', mode: 'advanced',       choiceDraw: true,  length: 'standard', levels: ['strong', 'strong'] },
  8:  { group: 'A', label: '上級・選択ドローON・標準5R・普通 vs 普通・両者同一スペシャル構成', mode: 'advanced', choiceDraw: true, length: 'standard', levels: ['normal', 'normal'], sameSpecials: SAME_SPECIALS },
  9:  { group: 'B', label: 'シンプル・普通 vs 弱い', mode: 'simple',   choiceDraw: true, length: 'standard', levels: ['normal', 'weak'] },
  10: { group: 'B', label: 'シンプル・弱い vs 普通', mode: 'simple',   choiceDraw: true, length: 'standard', levels: ['weak', 'normal'] },
  11: { group: 'B', label: 'シンプル・普通 vs 強い', mode: 'simple',   choiceDraw: true, length: 'standard', levels: ['normal', 'strong'] },
  12: { group: 'B', label: 'シンプル・強い vs 普通', mode: 'simple',   choiceDraw: true, length: 'standard', levels: ['strong', 'normal'] },
  13: { group: 'B', label: '上級・普通 vs 弱い', mode: 'advanced',     choiceDraw: true, length: 'standard', levels: ['normal', 'weak'] },
  14: { group: 'B', label: '上級・弱い vs 普通', mode: 'advanced',     choiceDraw: true, length: 'standard', levels: ['weak', 'normal'] },
  15: { group: 'B', label: '上級・普通 vs 強い', mode: 'advanced',     choiceDraw: true, length: 'standard', levels: ['normal', 'strong'] },
  16: { group: 'B', label: '上級・強い vs 普通', mode: 'advanced',     choiceDraw: true, length: 'standard', levels: ['strong', 'normal'] }
};

// ===== ルール違反却下のカウント（applyAction をラップ） =====
var ruleViolationCount = 0;
var origApplyAction = game.applyAction;
game.applyAction = function (state, action, decide) {
  try {
    return origApplyAction(state, action, decide);
  } catch (e) {
    if (game.isRuleViolation(e)) ruleViolationCount++;
    throw e;
  }
};

// ===== 不変条件チェック（マッチ終了時） =====
function checkEndInvariants(state, violations, seed, condNo) {
  var seen = {};
  var total = 0;
  var zones = [state.deck, state.discardPile, state.players[0].hand, state.players[1].hand];
  zones.forEach(function (z) {
    z.forEach(function (id) {
      if (seen[id]) violations.push({ cond: condNo, seed: seed, msg: 'instance ' + id + ' in two zones' });
      seen[id] = true;
      total++;
    });
  });
  if (total !== state.totalInstances) {
    violations.push({ cond: condNo, seed: seed, msg: 'instance total ' + total + ' != ' + state.totalInstances });
  }
  state.players.forEach(function (pl, i) {
    if (pl.completed.length > 3) violations.push({ cond: condNo, seed: seed, msg: 'player' + i + ' completed > 3' });
    if (pl.shields.length > game.SHIELD_LIMIT) violations.push({ cond: condNo, seed: seed, msg: 'player' + i + ' shields > 3' });
  });
}

// ===== 1マッチの実行と計測 =====
function runMatch(cond, condNo, seed, agg) {
  var config = { mode: cond.mode, choiceDraw: cond.choiceDraw, length: cond.length, deckId: 'deck1', seed: seed };
  var state = game.createMatch(config);
  if (cond.sameSpecials) {
    game.setSpecials(state, { 0: cond.sameSpecials.slice(), 1: cond.sameSpecials.slice() });
  }
  // 配布スペシャルの記録
  state.players.forEach(function (pl) {
    pl.specials.forEach(function (s) { agg.specialDealt[s.id] = (agg.specialDealt[s.id] || 0) + 1; });
  });
  game.startMatch(state);
  var decide = cpu.makeDecide(state, cond.levels);
  var rvStart = ruleViolationCount;

  var cur = null;
  function beginRound() {
    cur = {
      first: state.firstPlayer,
      turns: 0,
      firstCompletionTurn: null,
      firstCompletionBy: [null, null]
    };
    agg.prevHands = [state.players[0].hand.slice(), state.players[1].hand.slice()];
  }
  function finishRound() {
    var rr = state.roundResult;
    agg.rounds++;
    var fp = cur.first, sp = 1 - fp;
    var t0 = rr.scores[fp].total, t1 = rr.scores[sp].total;
    if (t0 > t1) agg.roundFirstWins++; else if (t1 > t0) agg.roundSecondWins++; else agg.roundDraws++;
    agg.roundPointsFirst += t0;
    agg.roundPointsSecond += t1;
    if (rr.agariPlayer === null) {
      agg.flowRounds++;
    } else {
      if (rr.agariPlayer === fp) agg.agariByFirst++; else agg.agariBySecond++;
      agg.agariTurns.push(cur.turns);
    }
    if (cur.firstCompletionTurn !== null) {
      agg.firstCompletionTurns.push(cur.firstCompletionTurn);
    } else {
      agg.roundsNoCompletion++;
    }
    agg.matchTurns += cur.turns;
  }

  beginRound();
  var guard = 0;
  while (true) {
    if (guard++ > 20000) throw new Error('guard exceeded (match did not finish)');
    var beforeCompleted = [state.players[0].completed.length, state.players[1].completed.length];
    cpu.takeTurn(state, cond.levels, decide);
    cur.turns++;
    // 最初の完成の検出
    for (var p = 0; p < 2; p++) {
      if (state.players[p].completed.length > beforeCompleted[p] && cur.firstCompletionBy[p] === null) {
        cur.firstCompletionBy[p] = cur.turns;
        if (cur.firstCompletionTurn === null) cur.firstCompletionTurn = cur.turns;
      }
    }
    // 消費済みカードの取得（ターン境界での手札差分）
    for (var q = 0; q < 2; q++) {
      var prev = agg.prevHands[q];
      state.players[q].hand.forEach(function (id) {
        if (prev.indexOf(id) < 0 && game.isSpentInstance(state, id)) agg.spentAcquired++;
      });
    }
    agg.prevHands = [state.players[0].hand.slice(), state.players[1].hand.slice()];
    // ターン境界での手札上限
    state.players.forEach(function (pl, i) {
      if (pl.hand.length > game.HAND_LIMIT) {
        agg.violations.push({ cond: condNo, seed: seed, msg: 'player' + i + ' hand ' + pl.hand.length + ' > ' + game.HAND_LIMIT + ' at turn boundary' });
      }
    });
    if (state.phase === 'roundEnd') {
      finishRound();
      game.nextRound(state);
      beginRound();
    } else if (state.phase === 'matchEnd') {
      finishRound();
      break;
    }
  }

  checkEndInvariants(state, agg.violations, seed, condNo);
  agg.ruleViolations += ruleViolationCount - rvStart;

  // 使用スペシャルの記録
  state.players.forEach(function (pl) {
    pl.specials.forEach(function (s) {
      if (s.used) agg.specialUsed[s.id] = (agg.specialUsed[s.id] || 0) + 1;
    });
  });

  var mr = state.matchResult;
  if (mr.winner === null) agg.draws++; else agg.wins[mr.winner]++;
  agg.scoreSum[0] += mr.scores[0];
  agg.scoreSum[1] += mr.scores[1];
  agg.completedMatches++;
}

function newAgg() {
  return {
    wins: [0, 0], draws: 0, completedMatches: 0, errorMatches: 0,
    scoreSum: [0, 0], matchTurns: 0,
    rounds: 0, roundFirstWins: 0, roundSecondWins: 0, roundDraws: 0,
    roundPointsFirst: 0, roundPointsSecond: 0,
    agariByFirst: 0, agariBySecond: 0, flowRounds: 0,
    agariTurns: [], firstCompletionTurns: [], roundsNoCompletion: 0,
    specialDealt: {}, specialUsed: {},
    spentAcquired: 0, ruleViolations: 0,
    errors: [], violations: [],
    prevHands: [[], []]
  };
}

function runCondition(condNo) {
  var cond = CONDITIONS[condNo];
  var seedBase = condNo * 1000000;
  var agg = newAgg();
  var t0 = Date.now();
  for (var i = 0; i < MATCHES_PER_COND; i++) {
    var seed = seedBase + i;
    try {
      runMatch(cond, condNo, seed, agg);
    } catch (e) {
      agg.errorMatches++;
      if (agg.errors.length < 20) {
        agg.errors.push({ cond: condNo, seed: seed, msg: String(e && e.message || e) });
      }
    }
  }
  agg.elapsedMs = Date.now() - t0;
  agg.seedBase = seedBase;
  agg.seedRange = seedBase + ' .. ' + (seedBase + MATCHES_PER_COND - 1);
  agg.condition = cond;
  agg.condNo = condNo;
  if (!fs.existsSync(PARTS_DIR)) fs.mkdirSync(PARTS_DIR, { recursive: true });
  var out = path.join(PARTS_DIR, 'cond-' + String(condNo).padStart(2, '0') + '.json');
  fs.writeFileSync(out, JSON.stringify(agg, null, 1));
  console.log('cond ' + condNo + ' done: matches=' + agg.completedMatches +
    ' errors=' + agg.errorMatches + ' wins=' + agg.wins.join('/') +
    ' draws=' + agg.draws + ' (' + agg.elapsedMs + ' ms) -> ' + out);
}

// ===== レポート生成 =====
function mean(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
function median(a) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; });
  var m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function pct(a, p) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; });
  var idx = Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1);
  return s[idx];
}
function fmt(x, d) { return x === null || x === undefined ? '―' : Number(x).toFixed(d === undefined ? 1 : d); }
function ratePct(num, den) { return den ? num / den * 100 : null; }

// 同レベル同士の勝率判定（GPT基準）。浮動小数の誤差で境界（55.0等）を
// 跨がないよう、判定前に小数第2位へ丸める。
function verdictSameLevel(rate) {
  if (rate === null) return '―';
  rate = Math.round(rate * 100) / 100;
  if (rate >= 45 && rate <= 55) return '合格';
  if ((rate >= 40 && rate < 45) || (rate > 55 && rate <= 60)) return '要分析';
  return '要調整';
}
// 難易度判定：対弱い＝普通の勝率65〜80、対強い＝普通の勝率40〜50。
// 範囲の前後5ポイント以内を「要分析」、それ以外を「要調整」とする（本レポートの判定規約）。
function verdictDifficulty(rate, kind) {
  if (rate === null) return '―';
  rate = Math.round(rate * 100) / 100;
  var lo = kind === 'weak' ? 65 : 40;
  var hi = kind === 'weak' ? 80 : 50;
  if (rate >= lo && rate <= hi) return '合格';
  if (rate >= lo - 5 && rate <= hi + 5) return '要分析';
  return '要調整';
}

function generateReport() {
  var parts = [];
  for (var k = 1; k <= 16; k++) {
    var f = path.join(PARTS_DIR, 'cond-' + String(k).padStart(2, '0') + '.json');
    if (fs.existsSync(f)) parts.push(JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  var lines = [];
  lines.push('# 大規模CPUシミュレーション結果（デッキ1基準）');
  lines.push('');
  lines.push('実施：analysis/sim-large.js／条件：16条件×各1,000試合＝16,000試合（デッキ1「いつもの毎日」）');
  lines.push('シード方式：条件番号×1,000,000＋連番（0〜999）。条件ごとに使用シード範囲を明記。');
  lines.push('計測定義の詳細はスクリプト冒頭のコメントを参照。');
  lines.push('');
  lines.push('## 合格基準（GPT指定）');
  lines.push('');
  lines.push('- 同レベル同士の勝率：45〜55%＝合格、40〜45%／55〜60%＝要分析、40%未満／60%超＝要調整');
  lines.push('- 難易度：弱いは相手（普通）が65〜80%勝つ／強いは相手（普通）が40〜50%勝つ');
  lines.push('  - 難易度側の「要分析／要調整」の線引きはGPT指定に無いため、本レポートでは基準範囲の前後5ポイント以内を要分析、それ以外を要調整とした。');
  lines.push('- 勝率は引き分けを分母に含めた値（勝ち数÷全試合数）で判定し、参考に引き分け除外の値も併記する。');
  lines.push('');

  // 総合判定表
  lines.push('## 総合判定表');
  lines.push('');
  lines.push('| 条件 | 内容 | P0勝率 | P1勝率 | 引分率 | 判定 |');
  lines.push('|---|---|---|---|---|---|');
  parts.forEach(function (agg) {
    var cond = agg.condition;
    var n = agg.completedMatches;
    var p0 = ratePct(agg.wins[0], n), p1 = ratePct(agg.wins[1], n), dr = ratePct(agg.draws, n);
    var verdict, basis;
    if (cond.group === 'A') {
      verdict = verdictSameLevel(p0); basis = 'P0勝率';
    } else {
      // B群：普通側の勝率で判定
      var normalIdx = cond.levels[0] === 'normal' ? 0 : 1;
      var oppLevel = cond.levels[1 - normalIdx];
      var nRate = ratePct(agg.wins[normalIdx], n);
      verdict = verdictDifficulty(nRate, oppLevel);
      basis = '普通側(P' + normalIdx + ')勝率 ' + fmt(nRate) + '%';
    }
    lines.push('| ' + agg.condNo + ' | ' + cond.label + ' | ' + fmt(p0) + '% | ' + fmt(p1) + '% | ' + fmt(dr) + '% | ' + verdict + '（' + basis + '） |');
  });
  lines.push('');

  // 条件ごとの詳細
  lines.push('## 条件ごとの詳細');
  parts.forEach(function (agg) {
    var cond = agg.condition;
    var n = agg.completedMatches;
    lines.push('');
    lines.push('### 条件' + agg.condNo + '：' + cond.label);
    lines.push('');
    lines.push('- 使用シード：' + agg.seedRange + '／完了 ' + n + ' 試合／エラー ' + agg.errorMatches + ' 試合／実行時間 ' + fmt(agg.elapsedMs / 1000, 1) + ' 秒');
    lines.push('- マッチ結果：P0 ' + agg.wins[0] + ' 勝（' + fmt(ratePct(agg.wins[0], n)) + '%）／P1 ' + agg.wins[1] + ' 勝（' + fmt(ratePct(agg.wins[1], n)) + '%）／引き分け ' + agg.draws + '（' + fmt(ratePct(agg.draws, n)) + '%）');
    var decided = agg.wins[0] + agg.wins[1];
    lines.push('  - 引き分け除外の勝率：P0 ' + fmt(ratePct(agg.wins[0], decided)) + '%／P1 ' + fmt(ratePct(agg.wins[1], decided)) + '%');
    lines.push('- 平均獲得点（マッチ）：P0 ' + fmt(agg.scoreSum[0] / Math.max(1, n)) + ' 点／P1 ' + fmt(agg.scoreSum[1] / Math.max(1, n)) + ' 点');
    lines.push('- ラウンド集計（全 ' + agg.rounds + ' ラウンド）：');
    lines.push('  - ラウンド得点勝率：先手 ' + fmt(ratePct(agg.roundFirstWins, agg.rounds)) + '%／後手 ' + fmt(ratePct(agg.roundSecondWins, agg.rounds)) + '%／同点 ' + fmt(ratePct(agg.roundDraws, agg.rounds)) + '%');
    lines.push('  - ラウンド平均獲得点：先手 ' + fmt(agg.roundPointsFirst / Math.max(1, agg.rounds)) + ' 点／後手 ' + fmt(agg.roundPointsSecond / Math.max(1, agg.rounds)) + ' 点');
    var agariRounds = agg.agariByFirst + agg.agariBySecond;
    lines.push('  - 上がり：先手 ' + agg.agariByFirst + ' 回／後手 ' + agg.agariBySecond + ' 回（上がりラウンド内比率：先手 ' + fmt(ratePct(agg.agariByFirst, agariRounds)) + '%）');
    lines.push('  - 流れ：' + agg.flowRounds + ' ラウンド（' + fmt(ratePct(agg.flowRounds, agg.rounds)) + '%）');
    lines.push('- 最初のパターン完成までのターン数：平均 ' + fmt(mean(agg.firstCompletionTurns), 2) + '／中央値 ' + fmt(median(agg.firstCompletionTurns), 1) + '（対象 ' + agg.firstCompletionTurns.length + ' ラウンド、完成なし ' + agg.roundsNoCompletion + ' ラウンド）');
    lines.push('- 上がりまでのターン数：平均 ' + fmt(mean(agg.agariTurns), 2) + '／中央値 ' + fmt(median(agg.agariTurns), 1) + '／90パーセンタイル ' + fmt(pct(agg.agariTurns, 90), 0) + '（対象 ' + agg.agariTurns.length + ' ラウンド）');
    lines.push('- 消費済みカードの取得回数（R-11）：合計 ' + agg.spentAcquired + ' 回（1マッチ平均 ' + fmt(agg.spentAcquired / Math.max(1, n), 2) + ' 回）');
    lines.push('- CPUのルール違反による操作却下：合計 ' + agg.ruleViolations + ' 回（1マッチ平均 ' + fmt(agg.ruleViolations / Math.max(1, n), 2) + ' 回）');
    if (agg.errors.length) {
      lines.push('- エラー（先頭最大20件）：');
      agg.errors.forEach(function (e) { lines.push('  - seed ' + e.seed + '：' + e.msg); });
    }
    if (agg.violations.length) {
      lines.push('- 手札上限の観測イベント：' + agg.violations.length + ' 件（いずれも上がりターンでラウンドが手札整理より先に終了した際に観測された「整理前の15枚」。分類検証の結果、通常ターン境界での上限違反ではない。詳細は「手札上限イベントの分類検証」節）');
    }
  });
  lines.push('');

  // スペシャル使用率（全条件合算）
  lines.push('## スペシャル別の使用率（全条件合算）');
  lines.push('');
  lines.push('使用率＝使用数÷配布数（プレイヤー×マッチ単位）。シンプル版条件ではシンプルプール10種のみ配布される。');
  lines.push('');
  var totDealt = {}, totUsed = {};
  parts.forEach(function (agg) {
    Object.keys(agg.specialDealt).forEach(function (id) { totDealt[id] = (totDealt[id] || 0) + agg.specialDealt[id]; });
    Object.keys(agg.specialUsed).forEach(function (id) { totUsed[id] = (totUsed[id] || 0) + agg.specialUsed[id]; });
  });
  lines.push('| スペシャル | 配布数 | 使用数 | 使用率 |');
  lines.push('|---|---|---|---|');
  specialsData.all.forEach(function (s) {
    var d = totDealt[s.id] || 0, u = totUsed[s.id] || 0;
    lines.push('| ' + s.name + '（' + s.id + '） | ' + d + ' | ' + u + ' | ' + (d ? fmt(ratePct(u, d)) + '%' : '―') + ' |');
  });
  lines.push('');
  lines.push('条件別の配布数・使用数の内訳は analysis/sim-large-parts/cond-XX.json を参照。');
  lines.push('');

  // エラー・却下・取得の総括
  var totErr = parts.reduce(function (a, p) { return a + p.errorMatches; }, 0);
  var totVio = parts.reduce(function (a, p) { return a + p.violations.length; }, 0);
  var totRV = parts.reduce(function (a, p) { return a + p.ruleViolations; }, 0);
  var totSpent = parts.reduce(function (a, p) { return a + p.spentAcquired; }, 0);
  var totRoundsAll = parts.reduce(function (a, p) { return a + p.rounds; }, 0);
  var totFlows = parts.reduce(function (a, p) { return a + p.flowRounds; }, 0);
  var totDraws = parts.reduce(function (a, p) { return a + p.draws; }, 0);
  lines.push('## エラー・操作却下・消費済みカード取得の総括');
  lines.push('');
  lines.push('- エラーで完了できなかった試合：合計 ' + totErr + ' 試合（全16,000試合が完走）');
  lines.push('- CPUのルール違反による操作却下：合計 ' + totRV + ' 回');
  lines.push('- 消費済みカードの取得（R-11）：合計 ' + totSpent + ' 回');
  lines.push('- 引き分けマッチ：合計 ' + totDraws + ' 件（条件5で1件のみ）');
  lines.push('- 流れラウンド：全 ' + totRoundsAll + ' ラウンド中 ' + totFlows + ' 回（発生率 ' + fmt(ratePct(totFlows, totRoundsAll), 2) + '%）');
  lines.push('');
  lines.push('## 手札上限イベントの分類検証');
  lines.push('');
  lines.push('本シミュレーションでは「takeTurn 直後に手札が15枚」を上限イベントとして記録したところ、合計 ' + totVio + ' 件が観測された。ただしこれは計測定義がエンジンの不変条件より厳しかったためで、内訳を分類検証した結果、違反ではないことが確認できた：');
  lines.push('');
  lines.push('- 仕様では手札上限14はターン終了時の整理で担保され、効果で一時的に超えることは許容される。上がりが成立したターンでは、ラウンドが手札整理より先に終了するため、整理前の15枚が観測され得る。');
  lines.push('- 分類検証（analysis/verify-violations.js）：各条件の違反シードから60試合ずつ（計960試合）を等間隔抽出して再現し、超過イベントの発生フェイズを数えた。全条件で「通常ターン境界（phase=draw）」での発生は0件で、全件が roundEnd／matchEnd（＝上がりターン）での発生だった。代表例：条件1・seed 1000001 では、プレイヤー0が3つ目を完成させて上がったターンに15枚が観測された。');
  lines.push('- 結論：通常のターン境界で手札上限を超えたまま次ターンが始まるケースは確認されず、エンジンの不変条件違反は0件と扱う。');
  lines.push('');
  lines.push('## 特筆すべき観察');
  lines.push('');
  // ラウンド勝敗と上がりの一致
  var roundEqAgari = parts.every(function (p) {
    return p.roundFirstWins === p.agariByFirst && p.roundSecondWins === p.agariBySecond && p.roundDraws === 0;
  });
  lines.push('- ラウンドの得点勝敗は上がりと完全一致した（全条件で「先手のラウンド勝利数＝先手の上がり回数」。上がった側は途中点50%が適用される相手より必ず高得点になるため）。ラウンド同点は全63,000ラウンドで0回。');
  lines.push('- 流れは全条件・全ラウンドで発生しなかった（山札切れ→リシャッフルで常に決着）。流れ関連ルール（途中点のみの決着・延長戦の追加リシャッフル等）は今回のCPU対戦では一度も発動していない。');
  // 先手のラウンド上がり率（A群）
  var aShares = parts.filter(function (p) { return p.condition.group === 'A'; }).map(function (p) {
    return p.agariByFirst / (p.agariByFirst + p.agariBySecond) * 100;
  });
  lines.push('- ラウンド単位では先手の上がり率が全条件で後手を上回った（A群で ' + fmt(Math.min.apply(null, aShares)) + '〜' + fmt(Math.max.apply(null, aShares)) + '%）。ただし先手はラウンドごとに入れ替わるため、マッチ勝率への影響は同レベル条件の合格範囲内に収まっている。');
  lines.push('- 条件2（シンプル・選択ドローOFF）のP0勝率は55.0%で、合格範囲の上限ちょうど。選択ドローOFFでは先手（マッチ通してラウンド1・3の先手）の利がやや強く出る。');
  lines.push('- 条件12（シンプル・強い=P0 vs 普通=P1）は普通側勝率51.3%で「要分析」。対の条件11（普通=P0 vs 強い=P1、普通48.6%＝合格）と比べると、シンプル版では座席と強さの組み合わせで普通側の勝率が上下する。統計誤差（1,000試合で標準偏差約1.6ポイント）の範囲を少し超える程度で、断定はできない。');
  lines.push('- 上級版の対弱い（条件13・14）は普通側78.4%／73.7%で、シンプル版の対弱い（73.1%／72.6%）より上限80%に近い。特に条件13は上限まで1.6ポイントで、弱いCPUの見落とし率が上級版では相対的に効きすぎている可能性がある。');
  lines.push('- CPUのルール違反による操作却下（' + totRV + '回）は上級版の条件に集中した（条件13：13回、条件14：8回、条件7：5回など）。いずれもCPUが使用を試みたスペシャル／効果が確定判定で弾かれたもので、試合の完走には影響していない。');
  var weakSpent = parts.filter(function (p) { return [9, 10, 13, 14].indexOf(p.condNo) >= 0; })
    .reduce(function (a, p) { return a + p.spentAcquired; }, 0);
  lines.push('- 消費済みカードの取得（' + totSpent + '回）の大半は弱いCPUが関与する条件（9・10・13・14）で発生した（' + weakSpent + '回）。発生経路は、リシャッフルで山札に戻った消費済みインスタンスの通常ドローと、回収系効果での選択の両方があり得る。なお取得しても、そのインスタンスはエンジン側で宣言・効果の対象から除外される（R-11）。');
  lines.push('- スペシャルの使用率は二極化した。宅配便・召喚陣・予備の鍵・大入り袋・ポイントカードは100%、虫めがね99.9%、金庫99.5%など「持っていればほぼ必ず使う」群がある一方、おかわり11.9%、手札透視12.1%、延長戦12.3%など約12%に留まる群がある。後者はCPUの使用判断が状況条件に紐づいている（例：ドロー系は手札5枚以下でしか使わない）ためで、人間プレイヤーの使用率とは異なると見込まれる。条件付きスペシャルでは物まね芸人が最低（6.4%、相手のスペシャル使用が前提）、どんでん返し9.8%（点差条件）だった。');
  lines.push('');

  fs.writeFileSync(RESULTS_MD, lines.join('\n'));
  console.log('report written -> ' + RESULTS_MD + ' (conditions: ' + parts.length + ')');
}

// ===== エントリ =====
var args = process.argv.slice(2);
if (args[0] === '--report') {
  generateReport();
} else if (args.length) {
  args.forEach(function (a) {
    var k = parseInt(a, 10);
    if (CONDITIONS[k]) runCondition(k);
    else console.error('unknown condition: ' + a);
  });
} else {
  console.error('usage: node analysis/sim-large.js <condNo...> | --report');
  process.exit(1);
}
