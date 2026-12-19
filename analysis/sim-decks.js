// デッキ2〜6の自動対戦シミュレーション（得点補正の見直し材料収集）。
// GPT指定の順序「完成効果を確定→現行得点で自動対戦→効果補正を見直す」の第2段階。
// デッキ1は analysis/sim-large.js で先行実施済みのため対象外。
//
// 使い方：
//   node analysis/sim-decks.js <デッキ番号 2..6> <条件キー>  … 1条件を実行し
//        analysis/sim-decks-parts/deck<D>-<条件キー>.json に書く
//   node analysis/sim-decks.js --report                     … 全パートから
//        analysis/sim-decks2-6-results.md を生成する
//
// 条件キー：
//   simpleNN … シンプル版・普通 vs 普通・選択ドローON・標準ラウンド数（500試合）
//   advNN    … 上級版・普通 vs 普通・選択ドローON・標準ラウンド数（500試合）
//   advNW    … 上級版・普通 vs 弱い・選択ドローON・標準ラウンド数（300試合）
//   advNS    … 上級版・普通 vs 強い・選択ドローON・標準ラウンド数（300試合）
//
// 計測定義：
// - ターン数：ラウンド内での takeTurn 呼び出し回数（両プレイヤー合計）。
// - パターン完成回数：ラウンド終了時点の pl.completed の rec を数える（両者合計）。
// - パターン別平均獲得点への寄与：rec 単位の寄与点＝（halved の場合は
//   floor(baseScore/2)、でなければ baseScore）＋addBonus の合計と平均。
//   途中点50%・金庫の割合加点・上がりボーナスはラウンド単位の計算のため
//   パターン別寄与には含めない（定義として明記）。
// - 完成率：完成回数 ÷（ラウンド数×2プレイヤー）×100（プレイヤー・ラウンドあたり）。
// - 完成効果の発動回数：宣言時に効果解決（resolveEffect）が1回呼ばれるため、
//   効果を持つパターンの発動回数＝完成回数とする。scoreAdd 型は加点として
//   常時適用されるため同様に完成回数＝発動回数。部分不発（例：フェニックスの
//   再生で回収対象が無い場合の回収部分のみ不発）はエンジン外部から観測
//   できないため、解決回数として数える。
// - スペシャル使用率：配布数と使用数（プレイヤー×マッチ単位）の比率。
// - シード：デッキ番号×10,000,000＋条件インデックス×1,000,000＋連番。
'use strict';

var fs = require('fs');
var path = require('path');

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/deck2.js');
require('../src/data/deck3.js');
require('../src/data/deck4.js');
require('../src/data/deck5.js');
require('../src/data/deck6.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var cpu = require('../src/engine/cpu.js');
var specialsData = require('../src/data/specials.js');

var PARTS_DIR = path.join(__dirname, 'sim-decks-parts');
var RESULTS_MD = path.join(__dirname, 'sim-decks2-6-results.md');

var CONDS = {
  simpleNN: { idx: 1, label: 'シンプル・普通 vs 普通', mode: 'simple',   levels: ['normal', 'normal'], n: 500 },
  advNN:    { idx: 2, label: '上級・普通 vs 普通',     mode: 'advanced', levels: ['normal', 'normal'], n: 500 },
  advNW:    { idx: 3, label: '上級・普通 vs 弱い',     mode: 'advanced', levels: ['normal', 'weak'],   n: 300 },
  advNS:    { idx: 4, label: '上級・普通 vs 強い',     mode: 'advanced', levels: ['normal', 'strong'], n: 300 }
};
var COND_ORDER = ['simpleNN', 'advNN', 'advNW', 'advNS'];

// 確定した完成効果18件の対象パターン（scoring-v3-final.md 第6項）。
// deck3/dna はデッキ6にも同名パターンがあるため deck6 側も対象に含める。
var CONFIRMED18 = {
  deck2: ['herogear', 'adventurers', 'dragonbirth', 'fourattributes', 'vampireweak', 'phoenixrebirth', 'summoning', 'broomwizard'],
  deck3: ['kiyosu', 'dna', 'nobel1903', 'apollo11', 'historyclass'],
  deck4: ['zoo', 'tortoisehare', 'broomwizard'],
  deck5: ['tortoisehare', 'broomwizard', 'lumiere'],
  deck6: ['dna', 'stationeryset', 'timetable']
};

// ===== ルール違反却下のカウント =====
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

function newAgg() {
  return {
    wins: [0, 0], draws: 0, completedMatches: 0, errorMatches: 0,
    scoreSum: [0, 0],
    rounds: 0, flowRounds: 0, agariTurns: [],
    completions: {},       // patternId -> 回数
    contribSum: {},        // patternId -> 寄与点合計
    contribCount: {},      // patternId -> rec数（＝完成回数と一致するはず）
    specialDealt: {}, specialUsed: {},
    ruleViolations: 0, errors: [], violations: []
  };
}

function checkEndInvariants(state, agg, seed) {
  var seen = {};
  var total = 0;
  [state.deck, state.discardPile, state.players[0].hand, state.players[1].hand].forEach(function (z) {
    z.forEach(function (id) {
      if (seen[id]) agg.violations.push({ seed: seed, msg: 'instance ' + id + ' in two zones' });
      seen[id] = true;
      total++;
    });
  });
  if (total !== state.totalInstances) {
    agg.violations.push({ seed: seed, msg: 'instance total ' + total + ' != ' + state.totalInstances });
  }
}

function runMatch(deckId, cond, seed, agg) {
  var config = { mode: cond.mode, choiceDraw: true, length: 'standard', deckId: deckId, seed: seed };
  var state = game.createMatch(config);
  state.players.forEach(function (pl) {
    pl.specials.forEach(function (s) { agg.specialDealt[s.id] = (agg.specialDealt[s.id] || 0) + 1; });
  });
  game.startMatch(state);
  var decide = cpu.makeDecide(state, cond.levels);
  var rvStart = ruleViolationCount;

  var curTurns = 0;
  function finishRound() {
    var rr = state.roundResult;
    agg.rounds++;
    if (rr.agariPlayer === null) agg.flowRounds++;
    else agg.agariTurns.push(curTurns);
    // パターン完成と寄与点を、ラウンド終了時点の completed から集計
    state.players.forEach(function (pl) {
      pl.completed.forEach(function (rec) {
        agg.completions[rec.patternId] = (agg.completions[rec.patternId] || 0) + 1;
        var contrib = (rec.halved ? Math.floor(rec.baseScore / 2) : rec.baseScore) + rec.addBonus;
        agg.contribSum[rec.patternId] = (agg.contribSum[rec.patternId] || 0) + contrib;
        agg.contribCount[rec.patternId] = (agg.contribCount[rec.patternId] || 0) + 1;
      });
    });
    curTurns = 0;
  }

  var guard = 0;
  while (true) {
    if (guard++ > 20000) throw new Error('guard exceeded (match did not finish)');
    cpu.takeTurn(state, cond.levels, decide);
    curTurns++;
    state.players.forEach(function (pl, i) {
      if (pl.hand.length > game.HAND_LIMIT && state.phase !== 'roundEnd' && state.phase !== 'matchEnd') {
        agg.violations.push({ seed: seed, msg: 'player' + i + ' hand ' + pl.hand.length + ' > limit mid-round' });
      }
    });
    if (state.phase === 'roundEnd') {
      finishRound();
      game.nextRound(state);
    } else if (state.phase === 'matchEnd') {
      finishRound();
      break;
    }
  }

  checkEndInvariants(state, agg, seed);
  agg.ruleViolations += ruleViolationCount - rvStart;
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

function runCondition(deckNo, condKey) {
  var cond = CONDS[condKey];
  var deckId = 'deck' + deckNo;
  var seedBase = deckNo * 10000000 + cond.idx * 1000000;
  var agg = newAgg();
  var t0 = Date.now();
  for (var i = 0; i < cond.n; i++) {
    var seed = seedBase + i;
    try {
      runMatch(deckId, cond, seed, agg);
    } catch (e) {
      agg.errorMatches++;
      if (agg.errors.length < 20) agg.errors.push({ seed: seed, msg: String(e && e.message || e) });
    }
  }
  agg.elapsedMs = Date.now() - t0;
  agg.seedRange = seedBase + ' .. ' + (seedBase + cond.n - 1);
  agg.deckId = deckId;
  agg.deckNo = deckNo;
  agg.condKey = condKey;
  agg.condition = cond;
  if (!fs.existsSync(PARTS_DIR)) fs.mkdirSync(PARTS_DIR, { recursive: true });
  var out = path.join(PARTS_DIR, 'deck' + deckNo + '-' + condKey + '.json');
  fs.writeFileSync(out, JSON.stringify(agg, null, 1));
  console.log('deck' + deckNo + ' ' + condKey + ' done: matches=' + agg.completedMatches +
    ' errors=' + agg.errorMatches + ' wins=' + agg.wins.join('/') + ' draws=' + agg.draws +
    ' rounds=' + agg.rounds + ' (' + agg.elapsedMs + ' ms) -> ' + out);
}

// ===== レポート生成 =====
function mean(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
function median(a) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; });
  var m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function fmt(x, d) { return x === null || x === undefined ? '―' : Number(x).toFixed(d === undefined ? 1 : d); }
function ratePct(num, den) { return den ? num / den * 100 : null; }

function verdictSameLevel(rate) {
  if (rate === null) return '―';
  rate = Math.round(rate * 100) / 100;
  if (rate >= 45 && rate <= 55) return '合格';
  if ((rate >= 40 && rate < 45) || (rate > 55 && rate <= 60)) return '要分析';
  return '要調整';
}
function verdictDifficulty(rate, kind) {
  if (rate === null) return '―';
  rate = Math.round(rate * 100) / 100;
  var lo = kind === 'weak' ? 65 : 40;
  var hi = kind === 'weak' ? 80 : 50;
  if (rate >= lo && rate <= hi) return '合格';
  if (rate >= lo - 5 && rate <= hi + 5) return '要分析';
  return '要調整';
}

function effectLabel(eff) {
  if (!eff) return 'なし';
  var s = eff.type;
  if (eff.type === 'draw') s += ' ' + eff.n + (eff.nWhenBehind ? '（劣勢時' + eff.nWhenBehind + '）' : '');
  else if (eff.type === 'drawThenDiscard') s += ' ' + eff.draw + '引いて' + eff.discard + '捨て';
  else if (eff.type === 'scoreAdd') s += ' +' + eff.n;
  else if (eff.type === 'shield') s += ' ' + eff.n + (eff.drawAfter ? '＋' + eff.drawAfter + 'ドロー' : '');
  else if (eff.type === 'takeFromTop') s += ' 上' + eff.n + (eff.matchHand ? '・手札同種' : '');
  else if (eff.type === 'recover') s += ' ' + eff.mode + (eff.usableOnly ? '・使用可のみ' : '') + (eff.cardGroup ? '・' + eff.cardGroup : '') + (eff.drawAfter ? '＋' + eff.drawAfter + 'ドロー' : '');
  else if (eff.type === 'peekDeck') s += ' ' + eff.n;
  else if (eff.type === 'peekOpponent') s += ' ' + (eff.n || '全');
  return s;
}

function generateReport() {
  var decks = [2, 3, 4, 5, 6];
  var allParts = {}; // deckNo -> condKey -> agg
  decks.forEach(function (d) {
    allParts[d] = {};
    COND_ORDER.forEach(function (ck) {
      var f = path.join(PARTS_DIR, 'deck' + d + '-' + ck + '.json');
      if (fs.existsSync(f)) allParts[d][ck] = JSON.parse(fs.readFileSync(f, 'utf8'));
    });
  });

  var L = [];
  L.push('# デッキ2〜6 自動対戦シミュレーション結果（得点補正の見直し材料）');
  L.push('');
  L.push('実施：analysis/sim-decks.js／GPT指定の順序「完成効果を確定→現行得点で自動対戦→効果補正を見直す」の第2段階。');
  L.push('デッキ1は analysis/sim-large-results.md で先行実施済みのため対象外。得点は全て現行の得点表（scoring-v3-final.md）のまま。');
  L.push('');
  L.push('条件（デッキごと）：');
  L.push('- simpleNN：シンプル版・普通 vs 普通・選択ドローON・標準ラウンド数 500試合');
  L.push('- advNN：上級版・普通 vs 普通・選択ドローON・標準ラウンド数 500試合');
  L.push('- advNW：上級版・普通 vs 弱い・選択ドローON・標準ラウンド数 300試合');
  L.push('- advNS：上級版・普通 vs 強い・選択ドローON・標準ラウンド数 300試合');
  L.push('');
  L.push('標準ラウンド数：シンプル版＝3（デッキ6は2）、上級版＝5（デッキ6は3）。');
  L.push('シード方式：デッキ番号×10,000,000＋条件インデックス×1,000,000＋連番。');
  L.push('');
  L.push('計測定義：');
  L.push('- 完成率＝完成回数÷（ラウンド数×2プレイヤー）×100（プレイヤー・ラウンドあたりの完成確率）。');
  L.push('- パターン別寄与点＝rec単位の（半減適用後の基礎点＋addBonus）の合計・平均。途中点50%・金庫の割合加点・上がりボーナスはラウンド単位のため含めない。');
  L.push('- 完成効果の発動回数＝効果解決回数。宣言時に効果は1回解決されるため、効果を持つパターンでは完成回数と同数（部分不発は外部から観測できないため解決回数で数える）。');
  L.push('- 判定基準（デッキ1の大規模検証と同じ）：同レベル同士の勝率は45〜55%＝合格、40〜45%／55〜60%＝要分析、それ以外＝要調整。難易度は対弱い＝普通の勝率65〜80%、対強い＝普通の勝率40〜50%が目安（範囲の前後5ポイント以内を要分析、それ以外を要調整）。');
  L.push('- 勝率判定の母数は normal vs normal は各500試合（標準誤差 約2.2ポイント）、難易度条件は各300試合（同 約2.9ポイント）。');
  L.push('');

  // ===== 総合判定表 =====
  L.push('## 総合判定表');
  L.push('');
  L.push('| デッキ | 条件 | P0勝率 | P1勝率 | 引分率 | 判定 |');
  L.push('|---|---|---|---|---|---|');
  decks.forEach(function (d) {
    COND_ORDER.forEach(function (ck) {
      var agg = allParts[d][ck];
      if (!agg) return;
      var deckData = global.Agari.decks['deck' + d];
      var n = agg.completedMatches;
      var p0 = ratePct(agg.wins[0], n), p1 = ratePct(agg.wins[1], n), dr = ratePct(agg.draws, n);
      var verdict;
      if (ck === 'simpleNN' || ck === 'advNN') verdict = verdictSameLevel(p0) + '（P0勝率）';
      else if (ck === 'advNW') verdict = verdictDifficulty(p0, 'weak') + '（普通側勝率）';
      else verdict = verdictDifficulty(p0, 'strong') + '（普通側勝率）';
      L.push('| ' + deckData.name + ' | ' + agg.condition.label + ' | ' + fmt(p0) + '% | ' + fmt(p1) + '% | ' + fmt(dr) + '% | ' + verdict + ' |');
    });
  });
  L.push('');

  // ===== デッキごとの詳細 =====
  decks.forEach(function (d) {
    var deckData = global.Agari.decks['deck' + d];
    L.push('## デッキ' + d + '「' + deckData.name + '」');
    L.push('');
    COND_ORDER.forEach(function (ck) {
      var agg = allParts[d][ck];
      if (!agg) return;
      var n = agg.completedMatches;
      L.push('### ' + agg.condition.label + '（' + n + '試合）');
      L.push('');
      L.push('- 使用シード：' + agg.seedRange + '／エラー ' + agg.errorMatches + ' 試合／実行時間 ' + fmt(agg.elapsedMs / 1000, 1) + ' 秒');
      L.push('- マッチ結果：P0 ' + agg.wins[0] + ' 勝（' + fmt(ratePct(agg.wins[0], n)) + '%）／P1 ' + agg.wins[1] + ' 勝（' + fmt(ratePct(agg.wins[1], n)) + '%）／引き分け ' + agg.draws + '（' + fmt(ratePct(agg.draws, n)) + '%）');
      L.push('- 平均獲得点（マッチ）：P0 ' + fmt(agg.scoreSum[0] / Math.max(1, n)) + ' 点／P1 ' + fmt(agg.scoreSum[1] / Math.max(1, n)) + ' 点');
      L.push('- ラウンド：全 ' + agg.rounds + '／流れ ' + agg.flowRounds + '（' + fmt(ratePct(agg.flowRounds, agg.rounds), 2) + '%）／上がりまでのターン数 平均 ' + fmt(mean(agg.agariTurns), 2) + '・中央値 ' + fmt(median(agg.agariTurns), 1));
      L.push('- CPUのルール違反による操作却下：' + agg.ruleViolations + ' 回');
      if (agg.errors.length) {
        L.push('- エラー（最大20件）：');
        agg.errors.forEach(function (e) { L.push('  - seed ' + e.seed + '：' + e.msg); });
      }
      if (agg.violations.length) {
        L.push('- 不変条件イベント：' + agg.violations.length + ' 件（詳細はパートJSON参照）');
      }
      L.push('');
    });

    // パターン別集計（simpleNN＋advNN を合算＝同レベル対戦での素の完成頻度）
    var base = {};
    ['simpleNN', 'advNN'].forEach(function (ck) {
      var agg = allParts[d][ck];
      if (!agg) return;
      base.rounds = (base.rounds || 0) + agg.rounds;
      base.comp = base.comp || {};
      base.sum = base.sum || {};
      Object.keys(agg.completions).forEach(function (pid) {
        base.comp[pid] = (base.comp[pid] || 0) + agg.completions[pid];
        base.sum[pid] = (base.sum[pid] || 0) + (agg.contribSum[pid] || 0);
      });
    });
    var adv = allParts[d]['advNN'];
    L.push('### パターン別：完成頻度と得点寄与');
    L.push('');
    L.push('完成率・寄与は simpleNN＋advNN 合算（同レベル対戦、全 ' + base.rounds + ' ラウンド）。発動回数は確定18件の対象のみ別表。');
    L.push('');
    L.push('| パターン | 枚数 | 得点 | 完成効果 | 完成回数 | 完成率 | 平均寄与点 | 寄与合計 |');
    L.push('|---|---|---|---|---|---|---|---|');
    var rows = deckData.patterns.map(function (p) {
      var c = base.comp[p.id] || 0;
      var s = base.sum[p.id] || 0;
      return { p: p, comp: c, rate: ratePct(c, base.rounds * 2), avg: c ? s / c : null, sum: s };
    });
    rows.sort(function (a, b) { return b.comp - a.comp; });
    var totalSum = rows.reduce(function (a, r) { return a + r.sum; }, 0);
    rows.forEach(function (r) {
      L.push('| ' + r.p.name + ' | ' + r.p.cards.length + ' | ' + r.p.score + ' | ' + effectLabel(r.p.effect) + ' | ' + r.comp + ' | ' + fmt(r.rate, 2) + '% | ' + fmt(r.avg) + ' | ' + r.sum + '（' + fmt(ratePct(r.sum, totalSum)) + '%） |');
    });
    L.push('');
    if (adv) {
      L.push('上級版（advNN）のみ：全 ' + adv.rounds + ' ラウンド。完成率上位・下位は合算表と概ね一致するか本文の候補抽出で言及する。');
      L.push('');
    }

    // 確定18件の対象
    var targets = CONFIRMED18['deck' + d] || [];
    if (targets.length) {
      L.push('### 確定した完成効果18件：対象パターンの完成頻度と発動回数（このデッキ分）');
      L.push('');
      L.push('| パターン | 得点 | 完成効果 | 完成回数（simpleNN＋advNN） | 完成率 | 効果発動回数 |');
      L.push('|---|---|---|---|---|---|');
      targets.forEach(function (pid) {
        var p = null;
        deckData.patterns.forEach(function (q) { if (q.id === pid) p = q; });
        if (!p) { L.push('| （id ' + pid + ' がデータに無い） | | | | | |'); return; }
        var c = base.comp[pid] || 0;
        L.push('| ' + p.name + ' | ' + p.score + ' | ' + effectLabel(p.effect) + ' | ' + c + ' | ' + fmt(ratePct(c, base.rounds * 2), 2) + '% | ' + c + ' |');
      });
      L.push('');
    }

    // スペシャル使用率（このデッキの全条件合算）
    var td = {}, tu = {};
    COND_ORDER.forEach(function (ck) {
      var agg = allParts[d][ck];
      if (!agg) return;
      Object.keys(agg.specialDealt).forEach(function (id) { td[id] = (td[id] || 0) + agg.specialDealt[id]; });
      Object.keys(agg.specialUsed).forEach(function (id) { tu[id] = (tu[id] || 0) + agg.specialUsed[id]; });
    });
    var totD = Object.keys(td).reduce(function (a, k) { return a + td[k]; }, 0);
    var totU = Object.keys(tu).reduce(function (a, k) { return a + (tu[k] || 0); }, 0);
    L.push('### スペシャル使用率（このデッキ・全条件合算）');
    L.push('');
    L.push('全体：配布 ' + totD + '／使用 ' + totU + '（' + fmt(ratePct(totU, totD)) + '%）。使用率が高い順に上位・下位のみ抜粋（全内訳はパートJSON）。');
    L.push('');
    var sp = specialsData.all.map(function (s) {
      return { name: s.name, id: s.id, d: td[s.id] || 0, u: tu[s.id] || 0 };
    }).filter(function (x) { return x.d > 0; });
    sp.sort(function (a, b) { return (b.u / b.d) - (a.u / a.d); });
    L.push('| 区分 | スペシャル | 配布 | 使用 | 使用率 |');
    L.push('|---|---|---|---|---|');
    sp.slice(0, 5).forEach(function (x) { L.push('| 上位 | ' + x.name + '（' + x.id + '） | ' + x.d + ' | ' + x.u + ' | ' + fmt(ratePct(x.u, x.d)) + '% |'); });
    sp.slice(-5).forEach(function (x) { L.push('| 下位 | ' + x.name + '（' + x.id + '） | ' + x.d + ' | ' + x.u + ' | ' + fmt(ratePct(x.u, x.d)) + '% |'); });
    L.push('');
  });

  fs.writeFileSync(RESULTS_MD, L.join('\n'));
  console.log('report written -> ' + RESULTS_MD);
}

// ===== エントリ =====
var args = process.argv.slice(2);
if (args[0] === '--report') {
  generateReport();
} else if (args.length === 2 && CONDS[args[1]]) {
  runCondition(parseInt(args[0], 10), args[1]);
} else {
  console.error('usage: node analysis/sim-decks.js <deckNo 2..6> <simpleNN|advNN|advNW|advNS> | --report');
  process.exit(1);
}
