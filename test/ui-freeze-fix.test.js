// CPUターンフリーズ恒久対策（2026-12-24 GPT技術レビュー反映）の
// 回帰テスト。実行：node test/ui-freeze-fix.test.js
//
// 対象：
//  P0-1 不変条件：全デッキ×両モード×複数シードで、プレビュー
//       （beginCpuTurnPlayback）の最終状態が常にターン終了状態
//  T-01 不完全なプレビュー（ターン終了に到達しない）は例外で
//       検出され、実状態は進まない
//  T-02 プレビュー例外時も applyAction が復元され、実状態は不変
//  T-03 commitCpuStep がターン終了でない最終状態を拒否する
//  T-15 Q-21：開示系の質問の後に非開示の質問が来ても、
//       runner.disclosedEver により取消不可のままになる
//  （DOM側の T-07〜T-13 はこのファイルの後半、jsdom がある場合のみ）
'use strict';

require('../src/engine/rng.js');
require('../src/data/deck1.js');
require('../src/data/deck2.js');
require('../src/data/deck3.js');
require('../src/data/deck4.js');
require('../src/data/deck5.js');
require('../src/data/deck6.js');
require('../src/data/deck1-simple-redesign.js');
require('../src/data/deck2-simple-redesign.js');
require('../src/data/deck3-simple-redesign.js');
require('../src/data/deck4-simple-redesign.js');
require('../src/data/deck5-simple-redesign.js');
require('../src/data/deck6-simple-redesign.js');
require('../src/data/specials.js');
var game = require('../src/engine/game.js');
var CPU = require('../src/engine/cpu.js');
var UI = require('../web/ui-core.js');
var SP = require('../src/data/specials.js');

var failures = [];
function check(cond, label) {
  console.log((cond ? '  OK  ' : '  NG  ') + label);
  if (!cond) failures.push(label);
}
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    var o = {};
    Object.keys(v).sort().forEach(function (k) {
      if (k === 'deckData') return;
      o[k] = canon(v[k]);
    });
    return o;
  }
  return v;
}
function canonJson(state) { return JSON.stringify(canon(state)); }

// プレイヤー先手で始まり、素通しで CPU ターン直前まで進めたセッション
function sessionAtCpuTurn(opts) {
  var s = UI.createSession(opts);
  if (opts.mode === 'advanced') {
    UI.chooseSpecials(s, SP.all.slice(0, 5).map(function (x) { return x.id; }));
  }
  UI.startMatch(s);
  var st = s.state;
  if (st.current !== 0) return null;
  var r1 = UI.startAction(s, { type: 'draw', choice: 'deck' });
  UI.stepAction(s, r1);
  if (r1.error || !r1.done) return null;
  var r2 = UI.startAction(s, { type: 'endTurn', discards: [] });
  UI.stepAction(s, r2);
  if (r2.error || !r2.done) return null;
  if (s.state.current !== 1 || s.state.phase !== 'draw') return null;
  return s;
}
function findCpuTurnSession(opts) {
  for (var seed = 1; seed <= 60; seed++) {
    var o = Object.assign({}, opts, { seed: seed * 104729 + 7 });
    var s = sessionAtCpuTurn(o);
    if (s) return s;
  }
  return null;
}

console.log('■ T-01/T-02 プレビューの検証と例外時の復元');
(function () {
  var s = findCpuTurnSession({
    mode: 'simple', deckId: 'deck1', length: 'standard',
    choiceDraw: true, cpuLevel: 'normal', mainline: true
  });
  check(!!s, 'T-01準備：CPUターン直前のセッションを用意できた');
  if (!s) return;
  var origApply = game.applyAction;
  var origTakeTurn = CPU.takeTurn;
  var beforeJson = canonJson(s.state);

  // T-01：ドローだけして endTurn せずに戻る takeTurn（不完全プレビュー）
  CPU.takeTurn = function (previewState, levels, decide) {
    game.applyAction(previewState, { type: 'draw', choice: 'deck' }, decide);
  };
  var threw = null;
  try { UI.beginCpuTurnPlayback(s); } catch (e) { threw = e; }
  check(!!threw && /did not end the turn/.test(threw.message),
    'T-01：ターン終了に到達しないプレビューは例外で検出される');
  check(game.applyAction === origApply, 'T-01：applyAction が復元されている');
  check(canonJson(s.state) === beforeJson, 'T-01：実状態は進んでいない');

  // T-02：途中で例外を投げる takeTurn
  CPU.takeTurn = function (previewState, levels, decide) {
    game.applyAction(previewState, { type: 'draw', choice: 'deck' }, decide);
    throw new Error('boom-t02');
  };
  threw = null;
  try { UI.beginCpuTurnPlayback(s); } catch (e) { threw = e; }
  check(!!threw && threw.message === 'boom-t02',
    'T-02：プレビューの例外は握り潰されず呼び出し側へ伝わる');
  check(game.applyAction === origApply, 'T-02：例外時も applyAction が復元されている');
  check(canonJson(s.state) === beforeJson, 'T-02：実状態は不変');

  CPU.takeTurn = origTakeTurn;
  // 復旧後は正常なプレビューが得られること
  var pb = UI.beginCpuTurnPlayback(s);
  check(!!pb && pb.steps.length >= 2 && UI.isCpuTurnEnded(pb.finalState),
    'T-01/02後：正常なプレビューは従来どおり得られる');
})();

console.log('■ T-03 commitCpuStep の最終状態検証');
(function () {
  var s = findCpuTurnSession({
    mode: 'simple', deckId: 'deck2', length: 'standard',
    choiceDraw: true, cpuLevel: 'normal', mainline: true
  });
  check(!!s, 'T-03準備：CPUターン直前のセッションを用意できた');
  if (!s) return;
  var stateRef = s.state;
  // 行動フェイズのまま current=1 で終わる偽の最終状態
  var fakeFinal = JSON.parse(canonJson(s.state));
  fakeFinal.current = 1;
  fakeFinal.phase = 'action';
  var fake = {
    steps: [{ action: { type: 'draw' }, state: JSON.parse(canonJson(s.state)), notes: [] }],
    finalState: fakeFinal
  };
  var threw = null;
  try { UI.commitCpuStep(s, fake, 0); } catch (e) { threw = e; }
  check(!!threw && /not a turn-ended state/.test(threw.message),
    'T-03：ターン終了でない最終状態は commit で拒否される');
  check(s.state === stateRef, 'T-03：拒否時に実状態は差し替わらない');
  threw = null;
  var pb = UI.beginCpuTurnPlayback(s);
  try { UI.commitCpuStep(s, pb, pb.steps.length + 5); } catch (e) { threw = e; }
  check(!!threw && /invalid index/.test(threw.message),
    'T-03：範囲外インデックスは拒否される');
  check(s.state === stateRef, 'T-03：範囲外でも実状態は差し替わらない');
})();

console.log('■ T-15 Q-21：開示済みフラグ（runner.disclosedEver）');
(function () {
  var s = UI.createSession({
    mode: 'simple', deckId: 'deck1', length: 'standard',
    choiceDraw: true, cpuLevel: 'normal', seed: 424242, mainline: true
  });
  UI.startMatch(s);
  var origApply = game.applyAction;
  // 1問目＝開示系（pickFromTop）、2問目＝非開示（discardFromHand）
  // という decide 列を再現する偽の applyAction。stepAction は毎回
  // 先頭から再実行するので、decide の呼び出しは決定的に再生される
  game.applyAction = function (state, action, decide) {
    decide(0, { kind: 'pickFromTop', discloses: true, cards: [state.deck[0]] });
    decide(0, { kind: 'discardFromHand', discloses: false, count: 1 });
    return state;
  };
  try {
    var runner = UI.startAction(s, { type: 'draw', choice: 'deck' });
    UI.stepAction(s, runner);
    check(!!runner.query && runner.query.kind === 'pickFromTop',
      'T-15：1問目（開示系）で停止する');
    check(runner.disclosedEver === true,
      'T-15：開示系の質問を提示した時点で disclosedEver が立つ');
    UI.answerAction(runner, s.state.deck[0]);
    UI.stepAction(s, runner);
    check(!!runner.query && runner.query.kind === 'discardFromHand',
      'T-15：2問目（非開示）に進む');
    check(runner.disclosedEver === true,
      'T-15：2問目でも disclosedEver は立ったまま（現在の質問だけで判断しない）');
    UI.answerAction(runner, runner.queryHand[0]);
    UI.stepAction(s, runner);
    check(runner.done === true && !runner.error, 'T-15：最後まで解決できる');
  } finally {
    game.applyAction = origApply;
  }
})();

console.log('■ P0-1 不変条件：全デッキでプレビュー最終状態は常にターン終了状態');
(function () {
  function mockAnswer(session, query, queryHand) {
    var hand = queryHand || session.state.players[0].hand;
    switch (query.kind) {
      case 'pickFromTop': case 'pickFromDiscard': case 'copyTarget':
        return query.cards[0];
      case 'discardFromHand': case 'victimDiscard':
        return hand.slice(0, query.count);
      case 'giveCard': case 'returnToBottom':
        return hand[0];
      case 'searchPick': case 'declareName':
        return query.candidates[0];
      case 'pickOpponentPattern':
        return query.patterns[0];
      case 'chooseDefense':
        return query.options.indexOf('shield') >= 0 ? 'shield' : query.options[0];
      default:
        return null;
    }
  }
  function runActionSync(session, action) {
    var runner = UI.startAction(session, action);
    var guard = 0;
    while (true) {
      UI.stepAction(session, runner);
      if (runner.error) throw new Error('human action error: ' + runner.error.message);
      if (runner.done) return;
      if (!runner.query) throw new Error('runner stalled');
      if (guard++ > 100) throw new Error('too many queries');
      UI.answerAction(runner, mockAnswer(session, runner.query, runner.queryHand));
    }
  }
  function humanTurn(session) {
    var st = session.state;
    if (st.phase === 'draw') runActionSync(session, { type: 'draw', choice: 'deck' });
    var guard = 0;
    while (st.phase === 'action' && st.current === 0 && guard++ < 12) {
      var cands = game.listLegalDeclarations(st, 0);
      if (!cands.length) break;
      runActionSync(session, {
        type: 'declare', patternId: cands[0].patternId, cardIds: cands[0].cardIds
      });
    }
    if (st.phase === 'action' && st.current === 0) {
      var required = UI.requiredDiscards(st, 0);
      runActionSync(session, {
        type: 'endTurn', discards: st.players[0].hand.slice(0, required)
      });
    }
  }
  var turns = 0;
  var bad = [];
  function playMatch(opts, label) {
    var session = UI.createSession(opts);
    if (opts.mode === 'advanced') {
      UI.chooseSpecials(session, SP.all.slice(0, 5).map(function (x) { return x.id; }));
    }
    UI.startMatch(session);
    var st = session.state;
    var guard = 0;
    while (st.phase !== 'matchEnd') {
      if (guard++ > 20000) { bad.push(label + ': match did not finish'); return; }
      if (st.phase === 'roundEnd') { game.nextRound(st); continue; }
      if (st.current === 1 && st.phase === 'draw') {
        turns++;
        var pb = null;
        try { pb = UI.beginCpuTurnPlayback(session); }
        catch (e) { bad.push(label + ' R' + st.round + ': preview threw: ' + e.message); return; }
        if (!pb.steps.length) { bad.push(label + ': steps empty'); return; }
        if (!UI.isCpuTurnEnded(pb.finalState)) {
          bad.push(label + ' R' + st.round + ': finalState not ended (phase=' +
            pb.finalState.phase + ', current=' + pb.finalState.current + ')');
          return;
        }
        UI.runCpuTurn(session);
      } else if (st.current === 0) {
        humanTurn(session);
      } else {
        bad.push(label + ': unexpected state');
        return;
      }
    }
  }
  var decks = ['deck1', 'deck2', 'deck3', 'deck4', 'deck5', 'deck6'];
  var combos = [];
  decks.forEach(function (deckId) {
    ['simple', 'advanced'].forEach(function (mode) {
      combos.push({ deckId: deckId, mode: mode, level: 'normal' });
    });
  });
  combos.push({ deckId: 'deck2', mode: 'simple', level: 'strong' });
  combos.push({ deckId: 'deck2', mode: 'advanced', level: 'strong' });
  combos.push({ deckId: 'deck1', mode: 'simple', level: 'weak' });
  combos.forEach(function (c) {
    for (var seed = 1; seed <= 3; seed++) {
      var label = c.deckId + '/' + c.mode + '/' + c.level + '/seed=' + seed;
      try {
        playMatch({
          mode: c.mode, deckId: c.deckId, length: 'standard',
          choiceDraw: true, cpuLevel: c.level, seed: seed * 7919 + 13,
          mainline: true
        }, label);
      } catch (e) {
        bad.push(label + ': ' + e.message);
      }
    }
  });
  check(bad.length === 0,
    'P0-1：全デッキ×両モード×3シード（CPUターン ' + turns + ' 回）で不変条件が保たれる' +
    (bad.length ? '（違反: ' + bad.slice(0, 3).join(' / ') + '）' : ''));
})();

console.log(failures.length ? ('\n失敗 ' + failures.length + ' 件') : '\nコア部分 OK');
process.exit(failures.length ? 1 : 0);
