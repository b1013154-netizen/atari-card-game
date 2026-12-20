// UI再設計2フェーズ GPTレビュー高優先度指摘（UI-H03 / UI-H05）の回帰テスト。
// 実行：node test/ui-hfixes.test.js
//
// H03: 枚数内訳 cardCounts() の二重集計の解消。QA の実測例
// （デッキ1「和朝食」宣言直後の「ご飯」：総数3・完成使用1 → 所在不明は2。
// 旧実装は捨て札と完成記録の両方で数えて所在不明が1になっていた）を
// エンジンの実挙動で再現し、新しい分類で正しくなることを確認する。
// あわせて、エンジン側 patternStatus の内訳（breakdown）に同種の二重
// 集計がないことも実データで確認する（所在不明は使用可能な分だけを数え、
// 捨て札にある消費済みは捨て札欄にも所在不明欄にも入らない）。
//
// H05: 手札ラックの段数・実寸の決定（V.rackLayout）が、画面幅でなく
// ラックの実利用可能幅を基準にすること。PC幅（利用可能幅＝画面幅−432px
// の QA 検算）で14枚が66px幅に収まらない場合は2段になることを確認する。
'use strict';

global.window = globalThis; // ui-common.js は window.AgariView に載せる作りのため

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/deck2.js');
require('../src/data/deck3.js');
require('../src/data/deck4.js');
require('../src/data/deck5.js');
require('../src/data/deck6.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
require('../src/engine/cpu.js');
var UI = require('../web/ui-core.js');
var SP = require('../src/data/specials.js');
require('../web/ui/ui-common.js');
var V = globalThis.AgariView;

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
  console.log((cond ? '  OK  ' : '  NG  ') + label);
}

// アクションを最後まで実行する（質問が出たら先頭候補で答える）
function runSync(session, action) {
  var runner = UI.startAction(session, action);
  var guard = 0;
  while (!runner.done && guard++ < 100) {
    UI.stepAction(session, runner);
    if (runner.query) {
      var q = runner.query;
      var hand = runner.queryHand || session.state.players[0].hand;
      var ans = null;
      if (q.cards) ans = q.cards[0];
      else if (q.candidates) ans = q.candidates[0];
      else if (q.patterns) ans = q.patterns[0];
      else if (q.options) ans = q.options[0];
      else if (q.count) ans = hand.slice(0, q.count);
      else ans = hand[0];
      UI.answerAction(runner, ans);
    }
  }
  return runner;
}

// 「和朝食」を初手ドロー後に宣言でき、宣言後の「ご飯」が QA 実測例の
// 形（総数3・手札0）になるシードを探す
function findWashokuSession(mode) {
  for (var seed = 1; seed <= 400; seed++) {
    var s = UI.createSession({
      mode: mode, deckId: 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal', seed: seed
    });
    if (mode === 'advanced') {
      UI.chooseSpecials(s, SP.all.slice(0, 5).map(function (x) { return x.id; }));
    }
    UI.startMatch(s);
    var st = s.state;
    if (st.current !== 0 || st.phase !== 'draw') continue;
    var rd = runSync(s, { type: 'draw', choice: 'deck' });
    if (rd.error || st.phase !== 'action') continue;
    var cand = game.listLegalDeclarations(st, 0).filter(function (c) {
      return c.patternId === 'washoku';
    })[0];
    if (!cand) continue;
    var rc = runSync(s, { type: 'declare', patternId: 'washoku', cardIds: cand.cardIds });
    if (rc.error) continue;
    var total = 0, inHand = 0;
    Object.keys(st.cards).forEach(function (id) { if (st.cards[id] === 'ご飯') total++; });
    st.players[0].hand.forEach(function (id) { if (st.cards[id] === 'ご飯') inHand++; });
    if (total === 3 && inHand === 0) return s;
  }
  return null;
}

console.log('=== H05: rackLayout（実利用可能幅が基準） ===');
(function () {
  var L = V.rackLayout;
  // 広い画面：利用可能幅1008px（画面幅1440px相当）では14枚が66pxで収まる
  var a = L(1008, 14, true);
  check(a.rows.length === 1 && a.cardW === 66 && a.cardH === 92,
    'wide avail=1008 n=14 → 1段 66×92, got rows=' + a.rows + ' ' + a.cardW + 'x' + a.cardH);
  // 境界：必要幅ちょうど963px
  var b = L(963, 14, true);
  check(b.rows.length === 1 && b.cardW === 66, 'wide avail=963 n=14 → 1段');
  // 広い画面：利用可能幅848px（画面幅1280px相当）では66px×14枚は収まらない → 2段
  var c = L(848, 14, true);
  check(c.rows.length === 2 && c.rows[0] + c.rows[1] === 14,
    'wide avail=848 n=14 → 2段, got rows=' + c.rows);
  check(c.cardW * 7 + 3 * 6 <= 848, 'wide avail=848 2段の1行が幅に収まる');
  // 広い画面：利用可能幅934px（画面幅1366px相当。QA実測で29px不足だった幅）→ 2段
  var c2 = L(934, 14, true);
  check(c2.rows.length === 2, 'wide avail=934 n=14 → 2段（旧実装は1段ではみ出していた）');
  // 広い画面：枚数が少なければ従来どおり1段
  var d = L(848, 5, true);
  check(d.rows.length === 1 && d.cardW === 66 && d.cardH === 92, 'wide avail=848 n=5 → 1段 66×92');
  // 狭い画面（スマホ）：従来の実寸を維持する
  var e = L(376, 14, false);
  check(e.rows.length === 2 && e.cardW === 50 && e.cardH === 70,
    'narrow avail=376 n=14 → 2段 50×70, got ' + e.cardW + 'x' + e.cardH);
  var f = L(346, 14, false);
  check(f.rows.length === 2 && f.cardW >= 45 && f.cardH >= 63,
    'narrow avail=346 n=14 → 仕様下限45×63以上, got ' + f.cardW + 'x' + f.cardH);
  var g = L(376, 7, false);
  check(g.rows.length === 1, 'narrow n=7 → 1段');
  var h2 = L(376, 8, false);
  check(h2.rows.length === 2 && h2.rows[0] === 4 && h2.rows[1] === 4, 'narrow n=8 → 2段 4+4');
  var z = L(376, 0, false);
  check(z.rows.length === 1 && z.cardW === 74, 'narrow n=0 → 空段1つ（従来どおり）');
})();

console.log('=== H03: cardCounts の二重集計解消（QA実測例） ===');
(function () {
  var s = findWashokuSession('simple');
  check(!!s, '和朝食を宣言できるシードが見つかる');
  if (!s) return;
  var st = s.state;
  var counts = V.cardCounts(st, 'ご飯');
  console.log('  「ご飯」内訳: ' + JSON.stringify(counts));
  check(counts.total === 3, '総数 3');
  check(counts.hand === 0, '手札 0');
  check(counts.discard === 0, '捨て札（使用可能）0 ※捨て札にある1枚は消費済み');
  check(counts.completed === 1, '消費済み（公開分）1');
  check(counts.unknown === 2, '所在不明 2（旧実装は二重集計で1になっていた）');
  // 旧式（捨て札全数＋完成記録を別々に差し引く）だと1になること＝
  // このシナリオが元の欠陥を実際に踏んでいることの確認
  var pileAll = st.discardPile.filter(function (id) { return st.cards[id] === 'ご飯'; }).length;
  var oldUnknown = counts.total - counts.hand - pileAll - counts.completed;
  check(oldUnknown === 1, '旧式の計算では所在不明が1になる（欠陥の再現条件）');
  // 全カード名で「分類の合計＝総数」が崩れていないこと
  var names = {};
  Object.keys(st.cards).forEach(function (id) { names[st.cards[id]] = true; });
  var sumOk = true;
  Object.keys(names).forEach(function (nm) {
    var c = V.cardCounts(st, nm);
    if (c.hand + c.discard + c.completed + c.unknown !== c.total) sumOk = false;
  });
  check(sumOk, '全カード名で hand+discard+completed+unknown === total');
})();

console.log('=== H03残件: エンジン patternStatus の内訳に同種の計算がないか ===');
(function () {
  var s = findWashokuSession('advanced');
  check(!!s, '上級版でも和朝食を宣言できるシードが見つかる');
  if (!s) return;
  var st = s.state;
  var status = game.patternStatus(st, 0);
  var curry = status.filter(function (x) { return x.patternId === 'curry'; })[0];
  check(!!(curry && curry.breakdown), 'カレーライスの breakdown が取れる');
  if (!curry || !curry.breakdown) return;
  var row = curry.breakdown.filter(function (b) { return b.name === 'ご飯'; })[0];
  check(!!row, 'breakdown に「ご飯」の行がある（未完成パターンの不足分）');
  if (!row) return;
  console.log('  breakdown「ご飯」: ' + JSON.stringify(row));
  // 捨て札にある「ご飯」は消費済みの1枚だけ。その1枚は「捨て札から
  // 取れる使用可能な分」にも「所在不明の使用可能な分」にも入らない。
  check(row.discard === 0, 'breakdown.discard は使用可能な分だけ（消費済みは入らない）');
  check(row.inHand === 0, 'breakdown.inHand は 0');
  check(row.unknown === 2, 'breakdown.unknown は使用可能な所在不明 2（二重差し引きなし）');
})();

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all H03/H05 regression checks OK');
}
