// UI結合テスト（Node.js）。
// 実行：node test/ui-integration.test.js
// web/ui-core.js（画面と共有する進行ロジック）を使い、モックの decide で
// プレイヤーの選択に答えながら、1対戦が最後まで進むことを確認する。
// あわせて、一時停止（質問の提示）→回答→再開の仕組みと、質問の途中で
// アクションをやめた場合に状態が変わらないことも確認する。
'use strict';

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

var failures = [];
function check(cond, label) {
  if (!cond) failures.push(label);
}

// モックの回答器：画面のモーダル代わりに、先頭の候補などを機械的に返す。
// 手札から選ぶ質問では、画面と同じく「質問が出た瞬間に凍結された手札」
// （runner.queryHand）を候補にする。巻き戻し後の手札で答えると、効果で
// 使ったカード自身や、解決中に引いたカードと食い違って候補外になる。
function mockAnswer(session, query, queryHand) {
  var hand = queryHand || session.state.players[0].hand;
  switch (query.kind) {
    case 'pickFromTop':
    case 'pickFromDiscard':
    case 'copyTarget':
      return query.cards[0];
    case 'discardFromHand':
    case 'victimDiscard':
      return hand.slice(0, query.count);
    case 'giveCard':
    case 'returnToBottom':
      return hand[0];
    case 'searchPick':
    case 'declareName':
      return query.candidates[0];
    case 'pickOpponentPattern':
      return query.patterns[0];
    case 'chooseDefense':
      return query.options.indexOf('shield') >= 0 ? 'shield' : query.options[0];
    default:
      return null;
  }
}

// アクションを、質問にモックで答えながら最後まで実行する。
// 画面側の stepRunner と同じ手順（startAction → stepAction → 回答 → stepAction…）。
function runActionSync(session, action, label) {
  var runner = UI.startAction(session, action);
  var guard = 0;
  while (true) {
    UI.stepAction(session, runner);
    if (runner.error) {
      failures.push(label + ': action error: ' + runner.error.message);
      return runner;
    }
    if (runner.done) return runner;
    if (!runner.query) {
      failures.push(label + ': runner stalled without query');
      return runner;
    }
    if (guard++ > 100) {
      failures.push(label + ': too many queries');
      return runner;
    }
    UI.answerAction(runner, mockAnswer(session, runner.query, runner.queryHand));
  }
}

function checkInvariants(state, label) {
  var seen = {};
  var total = 0;
  [state.deck, state.discardPile, state.players[0].hand, state.players[1].hand]
    .forEach(function (zone) {
      zone.forEach(function (id) {
        if (seen[id]) failures.push(label + ': instance ' + id + ' duplicated');
        seen[id] = true;
        total++;
      });
    });
  if (total !== state.totalInstances) {
    failures.push(label + ': instance total ' + total + ' != ' + state.totalInstances);
  }
  // 手札上限の確認はターン境界（phase==='draw'）でのみ行う
  // （既存の run-tests.js と同じ基準。ラウンド終了直後は対象外）
  if (state.phase === 'draw') {
    state.players.forEach(function (pl, i) {
      if (pl.hand.length > game.handLimit(state)) {
        failures.push(label + ': player' + i + ' hand over limit at turn boundary');
      }
    });
  }
  state.players.forEach(function (pl, i) {
    if (pl.completed.length > 3) failures.push(label + ': player' + i + ' completed > 3');
  });
}

// プレイヤーのターンを画面操作と同じ並びで進める
function humanTurn(session) {
  var st = session.state;
  if (st.phase === 'draw') {
    var choice = UI.canChoiceDraw(st, 0) ? 'mixed' : 'deck';
    runActionSync(session, { type: 'draw', choice: choice }, 'human draw');
  }
  var guard = 0;
  var failed = false;
  while (st.phase === 'action' && st.current === 0 && guard++ < 12 && !failed) {
    var candidates = game.listLegalDeclarations(st, 0);
    if (candidates.length) {
      var rd = runActionSync(session,
        { type: 'declare', patternId: candidates[0].patternId, cardIds: candidates[0].cardIds },
        'human declare');
      if (rd.error) failed = true;
      continue;
    }
    var effectCard = st.players[0].hand.filter(function (id) {
      return UI.cardEffectUsable(st, 0, id);
    })[0];
    if (effectCard) {
      var re = runActionSync(session, { type: 'cardEffect', cardId: effectCard }, 'human cardEffect');
      if (re.error) failed = true;
      continue;
    }
    var special = st.players[0].specials.filter(function (s) {
      return UI.specialUsableForDisplay(st, 0, s);
    })[0];
    if (special) {
      var rs = runActionSync(session, { type: 'special', specialId: special.id }, 'human special');
      if (rs.error) failed = true;
      continue;
    }
    break;
  }
  if (st.phase === 'action' && st.current === 0) {
    var required = UI.requiredDiscards(st, 0);
    var discards = st.players[0].hand.slice(0, required);
    runActionSync(session, { type: 'endTurn', discards: discards }, 'human endTurn');
  }
}

function playFullMatch(session, label) {
  var st = session.state;
  var guard = 0;
  while (st.phase !== 'matchEnd') {
    if (guard++ > 20000) { failures.push(label + ': match did not finish'); return; }
    if (st.phase === 'roundEnd') {
      // ラウンド結果の内訳が画面表示に必要な形で取れること
      check(st.roundResult && Array.isArray(st.roundResult.scores), label + ': roundResult missing');
      game.nextRound(st);
      continue;
    }
    if (st.current === 1) {
      UI.runCpuTurn(session);
    } else {
      humanTurn(session);
    }
    checkInvariants(st, label);
  }
  check(st.matchResult !== null, label + ': matchResult missing');
  check(typeof st.matchResult.scores[0] === 'number' && typeof st.matchResult.scores[1] === 'number',
    label + ': scores not numeric');
  console.log(label + ': winner=' + st.matchResult.winner +
    ' scores=' + st.matchResult.scores.join('-') +
    ' agari=' + st.matchResult.agariCounts.join('-'));
}

// ===== (1) シンプル版・デッキ1：1対戦の完走 =====
console.log('=== (1) simple / deck1 full match via ui-core ===');
var s1 = UI.createSession({
  mode: 'simple', deckId: 'deck1', length: 'standard',
  choiceDraw: true, cpuLevel: 'normal', seed: 12345
});
check(s1.state.phase === 'setup', 'session should start in setup phase');
UI.startMatch(s1);
check(s1.state.phase === 'draw', 'after startMatch phase should be draw');
playFullMatch(s1, 'simple deck1');

// ===== (2) 上級版・デッキ3：スペシャル自選つきで完走 =====
console.log('=== (2) advanced / deck3 full match with chooseSpecials ===');
var s2 = UI.createSession({
  mode: 'advanced', deckId: 'deck3', length: 'short',
  choiceDraw: true, cpuLevel: 'strong', seed: 777
});
var firstFive = SP.all.slice(0, 5).map(function (s) { return s.id; });
UI.chooseSpecials(s2, firstFive);
check(s2.state.players[0].specials.map(function (s) { return s.id; }).join() === firstFive.join(),
  'chooseSpecials should set the player specials');
UI.startMatch(s2);
playFullMatch(s2, 'advanced deck3');

// ===== (3) 一時停止とキャンセル：状態が変わらないこと =====
console.log('=== (3) suspend / cancel leaves state unchanged ===');
// 質問（decide）が出るカード効果（drawThenDiscard / peekTake）を手札に
// 含むセッションをシードを変えて探す。質問が出ない効果を先に使うと
// 効果枠を使い切ってしまうため、対象カードを直接選ぶ。
var s3 = null;
var targetCard3 = null;
for (var seed3 = 1; seed3 <= 60 && !targetCard3; seed3++) {
  var cand = UI.createSession({
    mode: 'simple', deckId: 'deck1', length: 'standard',
    choiceDraw: true, cpuLevel: 'normal', seed: seed3
  });
  UI.startMatch(cand);
  var rDraw = UI.startAction(cand, { type: 'draw', choice: 'deck' });
  UI.stepAction(cand, rDraw);
  if (!rDraw.done || rDraw.error) continue;
  var found = cand.state.players[0].hand.filter(function (id) {
    if (!UI.cardEffectUsable(cand.state, 0, id)) return false;
    var eff = game.cardEffectFor(cand.state, cand.state.cards[id]);
    return eff && (eff.type === 'drawThenDiscard' || eff.type === 'peekTake');
  })[0];
  if (found) { s3 = cand; targetCard3 = found; }
}
check(!!targetCard3, 'a query-producing card effect should be found in some seed');
var st3 = s3.state;
var snap3 = function () {
  return JSON.stringify(st3, function (k, v) { return k === 'deckData' ? undefined : v; });
};
var suspendChecked = false;
var triedCards = [targetCard3];
for (var ti = 0; ti < triedCards.length && !suspendChecked; ti++) {
  var before3 = snap3();
  var runner3 = UI.startAction(s3, { type: 'cardEffect', cardId: triedCards[ti] });
  UI.stepAction(s3, runner3);
  if (runner3.query) {
    // ここで回答せず runner を捨てる＝画面でキャンセルしたのと同じ。
    // 状態はアクション開始時点に巻き戻っているはず。
    check(snap3() === before3, 'state must be unchanged after suspend+cancel');
    console.log('suspend query kind: ' + runner3.query.kind + ' (state unchanged: OK)');
    // 回答して再開すると最後まで進むこと（凍結手札で答える）
    var guard3 = 0;
    while (!runner3.done && !runner3.error && guard3++ < 100) {
      if (runner3.query) {
        UI.answerAction(runner3, mockAnswer(s3, runner3.query, runner3.queryHand));
      }
      UI.stepAction(s3, runner3);
    }
    check(runner3.done && !runner3.error, 'resumed action should complete');
    suspendChecked = true;
  }
}
check(suspendChecked, 'a suspending query should be found among usable card effects');

// ===== (4) ランダムデッキ選択のヘルパー =====
console.log('=== (4) pickRandomDeck helper ===');
var picked = UI.pickRandomDeck(['deck2', 'deck2', 'deck2'], [], function () { return 0; });
check(picked !== 'deck2' || UI.deckList().length <= 1,
  'deck used 3 times in a row should be excluded, got ' + picked);
var pickedQuick = UI.pickRandomDeck([], ['deck6'], function () { return 0.999; });
check(pickedQuick !== 'deck6', 'excluded deck should not be picked');

console.log('=== result ===');
if (failures.length) {
  console.log('FAILURES (' + failures.length + '):');
  failures.slice(0, 30).forEach(function (f) { console.log(' - ' + f); });
  process.exit(1);
} else {
  console.log('all UI integration checks OK');
}
