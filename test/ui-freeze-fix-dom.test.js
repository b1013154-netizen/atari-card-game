// CPUターンフリーズ恒久対策（2026-12-24 GPT技術レビュー反映）の
// DOM側 回帰テスト。実行：node test/ui-freeze-fix-dom.test.js
//
// 対象：
//  T-07/T-09 表示系の失敗（ログ要素の欠落）でもCPUターンが完走する
//  T-08 V.cpuPlayback を外部から消されてもポンプが正本から復元する
//  T-10 CPUターン中にホームへ離脱 → 新しい対戦のCPUターンが完走する
//  T-11 再生中の一時停止シート開閉（3回）でもステップの欠落・
//       二重適用がなく、最終状態がプレビューと一致する
//  T-13 runVisualWithDeadline：通知なしでも期限で1回だけ続行する
//  T-15 Q-21：開示系の質問の後の非開示の質問でも取消ボタンが出ない
//       （対照：開示が無ければ取消ボタンが出る）
//
// ローカル HTTP サーバーで web/ と src/ を配信して読み込む。
// jsdom が見つからない環境ではスキップして正常終了する。
'use strict';

var JSDOM = null;
// jsdom の解決候補：通常の node_modules → 環境変数 AGARI_JSDOM_PATH →
// リポジトリ相対（<workspace>/qa-scratch/node_modules/jsdom）。
// 公開リポジトリに内部の絶対パスを残さないため、相対解決に寄せている。
var JSDOM_CANDIDATES = ['jsdom'];
if (process.env.AGARI_JSDOM_PATH) JSDOM_CANDIDATES.push(process.env.AGARI_JSDOM_PATH);
JSDOM_CANDIDATES.push(require('path').join(__dirname, '..', '..', 'qa-scratch', 'node_modules', 'jsdom'));
JSDOM_CANDIDATES.forEach(function (p) {
  if (JSDOM) return;
  try { JSDOM = require(p).JSDOM; } catch (e) { /* 次の候補へ */ }
});
if (!JSDOM) {
  // スキップを無言で素通りさせない。npm test が exit 0 でも、この
  // ファイルの検証は一切実行されていないことを目立つ形で警告する。
  console.error('');
  console.error('============================================================');
  console.error('【警告】jsdom が見つからないため DOM 回帰テストをスキップしました');
  console.error('  ファイル: ' + __filename);
  console.error('  このファイルの検証は一切実行されていません。jsdom のある');
  console.error('  環境か、AGARI_JSDOM_PATH の指定で再実行してください。');
  console.error('============================================================');
  process.exit(0);
}

var fs = require('fs');
var path = require('path');
var http = require('http');
var ROOT = path.join(__dirname, '..');
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

var failures = [];
function check(cond, label) {
  console.log((cond ? '  OK  ' : '  NG  ') + label);
  if (!cond) failures.push(label);
}
async function waitFor(fn, timeout, label) {
  var t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (fn()) return true;
    await sleep(60);
  }
  console.log('  NG  （タイムアウト）' + label);
  failures.push(label);
  return false;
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

var MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.txt': 'text/plain', '.json': 'application/json'
};
var server = http.createServer(function (req, res) {
  var urlPath = decodeURIComponent(req.url.split('?')[0]);
  var file = path.join(ROOT, urlPath);
  if (file.indexOf(ROOT) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

async function makeDom(baseUrl) {
  var html = await new Promise(function (resolve, reject) {
    http.get(baseUrl + '/web/index.html', function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    }).on('error', reject);
  });
  var dom = new JSDOM(html, {
    url: baseUrl + '/web/index.html',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  var w = dom.window;
  await new Promise(function (res) {
    if (w.document.readyState === 'complete') res();
    else w.addEventListener('load', res);
  });
  await sleep(300);
  var counter = 0;
  w.Element.prototype.getBoundingClientRect = function () {
    counter++;
    var x = 40 + (counter % 7) * 30, y = 60 + (counter % 5) * 40;
    return { left: x, top: y, width: 120, height: 90, right: x + 120, bottom: y + 90, x: x, y: y };
  };
  if (w.AgariView) w.AgariView.settings.fxSpeed = 'fast';
  return dom;
}

// プレイヤー先手のセッションを対戦画面に載せ、人間のターンを
// 素通しして CPU ターンを開始させる
function startCpuTurn(w) {
  var V = w.AgariView, UI = w.AgariUI;
  for (var seed = 1; seed <= 120; seed++) {
    var s = UI.createSession({
      mode: 'simple', deckId: 'deck2', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal', seed: seed * 31 + 5, mainline: true
    });
    UI.startMatch(s);
    if (s.state.current !== 0 || s.state.phase !== 'draw') continue;
    V.session = s;
    V.showScreen('screen-game');
    V.render();
    V.runAction({ type: 'draw', choice: 'deck' });
    V.runAction({ type: 'endTurn', discards: [] });
    if (V.session && V.session.state.current === 1) return s;
    if (V._cancelCpuJob) V._cancelCpuJob();
  }
  return null;
}
function cpuTurnDone(w) {
  var V = w.AgariView;
  return !!V.session && V.session.state.current === 0 &&
    V.session.state.phase === 'draw' && !V.busy && !V.cpuPlayback;
}

(async function main() {
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;
  try {
    // ===== T-13 runVisualWithDeadline =====
    console.log('■ T-13 演出の期限ガード');
    {
      var domA = await makeDom(baseUrl);
      var wA = domA.window, VA = wA.AgariView;
      check(typeof VA._runVisualWithDeadline === 'function',
        'T-13：runVisualWithDeadline が公開されている');
      var calls = { a: 0, b: 0, c: 0 };
      // (a) 演出が通知しない → 期限で1回だけ続行
      VA._runVisualWithDeadline(function () { /* 通知しない */ },
        function () { calls.a++; }, 60);
      // (b) 演出が先に通知する → 続行は1回だけ（期限で再発しない）
      VA._runVisualWithDeadline(function (finish) { setTimeout(finish, 10); },
        function () { calls.b++; }, 60);
      // (c) 演出の開始が例外 → それでも続行する
      VA._runVisualWithDeadline(function () { throw new Error('fx boom'); },
        function () { calls.c++; }, 60);
      await sleep(220);
      check(calls.a === 1, 'T-13：通知がなくても期限で続行が1回走る');
      check(calls.b === 1, 'T-13：先行通知があれば期限では再発しない');
      check(calls.c === 1, 'T-13：演出の例外でも続行する');
      domA.window.close();
    }

    // ===== T-09 ログ要素の欠落でも完走する =====
    console.log('■ T-09 表示系の失敗と進行の分離');
    {
      var domB = await makeDom(baseUrl);
      var wB = domB.window, VB = wB.AgariView;
      var sB = startCpuTurn(wB);
      check(!!sB, 'T-09準備：CPUターンを開始できた');
      var logEl = wB.document.getElementById('game-log');
      check(!!logEl, 'T-09準備：ログ要素がある');
      if (logEl && logEl.parentNode) logEl.parentNode.removeChild(logEl);
      await waitFor(function () { return cpuTurnDone(wB); }, 20000,
        'T-09：ログ要素が無くてもCPUターンが完走する');
      check(cpuTurnDone(wB), 'T-09：手番がプレイヤーへ戻り、ロックが残っていない');
      domB.window.close();
    }

    // ===== T-08 cpuPlayback を消されても復元する =====
    console.log('■ T-08 進行参照の復元');
    {
      var domC = await makeDom(baseUrl);
      var wC = domC.window, VC = wC.AgariView;
      var sC = startCpuTurn(wC);
      check(!!sC, 'T-08準備：CPUターンを開始できた');
      await waitFor(function () {
        var j = VC._getCpuJob();
        return !!j && j.stage === 'playback';
      }, 8000, 'T-08準備：段階再生に入る');
      VC.cpuPlayback = null; // 描画側の都合で参照が消された状況を再現
      await sleep(350);
      var jobC = VC._getCpuJob();
      check(!!jobC && VC.cpuPlayback === jobC,
        'T-08：ポンプが cpuPlayback を正本（cpuJob）から復元する');
      await waitFor(function () { return cpuTurnDone(wC); }, 20000,
        'T-08：参照を消されてもCPUターンが完走する');
      domC.window.close();
    }

    // ===== T-11 一時停止シートの開閉を挟んでも欠落・二重適用がない =====
    console.log('■ T-11 一時停止シート開閉と最終状態の一致');
    {
      var domD = await makeDom(baseUrl);
      var wD = domD.window, VD = wD.AgariView;
      var dD = wD.document;
      var sD = startCpuTurn(wD);
      check(!!sD, 'T-11準備：CPUターンを開始できた');
      var finalJson = null;
      await waitFor(function () {
        var j = VD._getCpuJob();
        if (j && j.playback) {
          finalJson = JSON.stringify(canon(j.playback.finalState));
          return true;
        }
        return false;
      }, 8000, 'T-11準備：プレビューが確定する');
      for (var i = 0; i < 3; i++) {
        dD.getElementById('menu-open').click();
        await sleep(260);
        dD.getElementById('pause-resume').click();
        await sleep(120);
      }
      await waitFor(function () { return cpuTurnDone(wD); }, 25000,
        'T-11：開閉を3回挟んでもCPUターンが完走する');
      check(finalJson !== null &&
        JSON.stringify(canon(VD.session.state)) === finalJson,
        'T-11：最終状態がプレビューと一致する（欠落・二重適用なし）');
      domD.window.close();
    }

    // ===== T-10 再生中の離脱 → 新しい対戦が完走する =====
    console.log('■ T-10 再生中の離脱と新規対戦');
    {
      var domE = await makeDom(baseUrl);
      var wE = domE.window, VE = wE.AgariView;
      var dE = wE.document;
      var sE = startCpuTurn(wE);
      check(!!sE, 'T-10準備：CPUターンを開始できた');
      await waitFor(function () {
        var j = VE._getCpuJob();
        return !!j && j.stage === 'playback';
      }, 8000, 'T-10準備：段階再生に入る');
      dE.getElementById('menu-open').click();
      check(VE.pauseMenuOpen === true, 'T-10：再生中にシートが開く');
      dE.getElementById('pause-quit').click();
      dE.getElementById('pause-quit-yes').click();
      check(VE.session === null, 'T-10：離脱でセッションが破棄される');
      check(VE._getCpuJob() === null && VE.cpuPlayback === null,
        'T-10：離脱でCPU進行の管理も畳まれている');
      check(dE.body.getAttribute('data-screen') === 'screen-home',
        'T-10：ホーム画面に戻る');
      var sE2 = startCpuTurn(wE);
      check(!!sE2 && sE2 !== sE, 'T-10：新しい対戦を開始できる');
      await waitFor(function () { return cpuTurnDone(wE); }, 20000,
        'T-10：新しい対戦のCPUターンが完走する（旧対戦の残骸が干渉しない）');
      domE.window.close();
    }

    // ===== T-15 Q-21（DOM）：開示後の質問でも取消ボタンが出ない =====
    console.log('■ T-15 Q-21：開示済み後の取消不可（DOM）');
    {
      var domF = await makeDom(baseUrl);
      var wF = domF.window, VF = wF.AgariView, UIF = wF.AgariUI;
      var dF = wF.document;
      var sF = null;
      for (var seedF = 1; seedF <= 120 && !sF; seedF++) {
        var cand = UIF.createSession({
          mode: 'simple', deckId: 'deck1', length: 'standard',
          choiceDraw: true, cpuLevel: 'normal', seed: seedF * 17 + 3, mainline: true
        });
        UIF.startMatch(cand);
        if (cand.state.current === 0 && cand.state.phase === 'draw') sF = cand;
      }
      check(!!sF, 'T-15準備：プレイヤー先手のセッションを用意できた');
      VF.session = sF;
      VF.showScreen('screen-game');
      VF.render();
      var origApplyF = wF.Agari.game.applyAction;
      var cancelIn = function () {
        return dF.querySelector('#modal-actions .cancel');
      };
      // --- 本命：1問目が開示系、2問目が非開示 ---
      wF.Agari.game.applyAction = function (state, action, decide) {
        decide(0, { kind: 'pickFromTop', discloses: true, cards: [state.deck[0]] });
        decide(0, { kind: 'discardFromHand', discloses: false, count: 1 });
        return state;
      };
      try {
        VF.runAction({ type: 'draw', choice: 'deck' });
        check(dF.getElementById('modal-backdrop').hidden === false,
          'T-15：1問目のモーダルが出る');
        check(!cancelIn(), 'T-15：開示系の1問目に取消ボタンは出ない');
        // pickFromTop はカード面そのものが選択肢（.card-row の .card）
        var pickCard = dF.querySelector('#modal-body .card-row .card');
        check(!!pickCard, 'T-15：1問目の選択肢（カード）がある');
        if (pickCard) pickCard.click();
        check(dF.getElementById('modal-backdrop').hidden === false &&
          !!dF.querySelector('#modal-actions button'),
          'T-15：回答後に2問目のモーダルが出る');
        check(!cancelIn(),
          'T-15：開示済みの後の非開示の質問でも取消ボタンは出ない（disclosedEver）');
        // discardFromHand はカードを選んで「決定」ボタンで確定する
        var pickCard2 = dF.querySelector('#modal-body .card-row .card');
        if (pickCard2) pickCard2.click();
        var confirmBtn = null;
        dF.querySelectorAll('#modal-actions button').forEach(function (b) {
          if (b.textContent.indexOf('決定') >= 0) confirmBtn = b;
        });
        check(!!confirmBtn && !confirmBtn.disabled,
          'T-15：2問目のカード選択と決定ボタンが機能する');
        if (confirmBtn) confirmBtn.click();
        check(dF.getElementById('modal-backdrop').hidden === true,
          'T-15：2問目に回答するとモーダルが閉じる');
        check(VF.currentRunner === null, 'T-15：アクションが最後まで解決される');
      } finally {
        wF.Agari.game.applyAction = origApplyF;
      }
      // --- 対照：開示が無ければ取消ボタンが出て、取消できる ---
      wF.Agari.game.applyAction = function (state, action, decide) {
        decide(0, { kind: 'discardFromHand', discloses: false, count: 1 });
        return state;
      };
      try {
        VF.runAction({ type: 'draw', choice: 'deck' });
        var cancelBtn = cancelIn();
        check(!!cancelBtn, 'T-15対照：開示が無ければ取消ボタンが出る');
        if (cancelBtn) cancelBtn.click();
        check(VF.currentRunner === null &&
          dF.getElementById('modal-backdrop').hidden === true,
          'T-15対照：取消で runner が破棄されモーダルが閉じる');
      } finally {
        wF.Agari.game.applyAction = origApplyF;
      }
      domF.window.close();
    }
  } finally {
    server.close();
  }
  console.log(failures.length ? ('\n失敗 ' + failures.length + ' 件') : '\n全項目 OK');
  process.exit(failures.length ? 1 : 0);
})().catch(function (e) {
  console.error('テスト実行中に例外:', e);
  process.exit(1);
});
