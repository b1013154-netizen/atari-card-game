// フェーズ0・修正A（進行・表示系）の回帰テスト。
// 実行：node test/ui-phase0-a.test.js
// （package.json への登録は別担当の作業と競合するため未実施。
//   登録手順は phase0-fix-a-notes.md を参照）
//
// 検証内容（GPTフェーズ末レビュー 2026-12-25 の確定指摘への対応）：
//  PA-1【C-05】上部HUD（#match-bar）が「R{n}/{総ラウンド}・完成
//       {n}/3役・累計 {点}」を分けて表示し、「上がり{回数}/3」の
//       誤読される表記を含まない
//  PA-2【ターン常設表示】#turn-state がフェイズに応じて
//       「あなたのターン／カードを引いてください」→
//       「あなたのターン／戦術行動：あとn回・宣言：あとn回」→
//       「相手のターン／CPUが行動中」と切り替わる
//  PA-3【C-02】演出オフ（V.animEnabled=false。playFx が早期 return
//       する条件）でも、プレイヤーの完成で常設サマリー帯
//       （#completion-note）が更新される
//  PA-4【C-01】プレイヤー側の提示処理（音声再生）が例外を投げて
//       も、状態確定後の進行（postAction→CPUターン開始・完走）が
//       止まらない
//  PA-5【C-03】質問への回答処理（answerAction）が例外を投げた
//       場合、通常の取消ではなく技術エラーとして扱われ
//       （「問題が発生したため…」の通知）、runner が残らず
//       対戦が無言で止まらない
//
// ローカル HTTP サーバーで web/ と src/ を配信して読み込む。
// jsdom が見つからない環境ではスキップして正常終了する。
'use strict';

var JSDOM = null;
var JSDOM_CANDIDATES = ['jsdom'];
if (process.env.AGARI_JSDOM_PATH) JSDOM_CANDIDATES.push(process.env.AGARI_JSDOM_PATH);
JSDOM_CANDIDATES.push(require('path').join(__dirname, '..', '..', 'qa-scratch', 'node_modules', 'jsdom'));
JSDOM_CANDIDATES.forEach(function (p) {
  if (JSDOM) return;
  try { JSDOM = require(p).JSDOM; } catch (e) { /* 次の候補へ */ }
});
if (!JSDOM) {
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
  if (w.AgariView) w.AgariView.settings.fxSpeed = 'minimal'; // 再生を速める
  return dom;
}

function cpuTurnDone(w) {
  var V = w.AgariView;
  return !!V.session && V.session.state.current === 0 &&
    V.session.state.phase === 'draw' && !V.busy && !V.cpuPlayback;
}

function startSession(w, deckId, seed) {
  var V = w.AgariView, UI = w.AgariUI;
  var cand = UI.createSession({
    mode: 'simple', deckId: deckId, length: 'standard',
    choiceDraw: true, cpuLevel: 'normal', seed: seed, mainline: true
  });
  UI.startMatch(cand);
  V.session = cand;
  V.showScreen('screen-game');
  V.render();
  return cand;
}

// プレイヤーのドロー待ち（current=0・phase=draw）で始まる種を探す
function startPlayerDrawSession(w, deckId, seedBase) {
  for (var seed = 1; seed <= 80; seed++) {
    var cand = startSession(w, deckId, seedBase + seed);
    if (cand.state.current === 0 && cand.state.phase === 'draw') return cand;
  }
  return null;
}

// モーダルが出ていたら最初の候補をクリックして答え続ける
async function answerModals(w, timeoutMs) {
  var V = w.AgariView, d = w.document;
  var t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    var backdrop = d.getElementById('modal-backdrop');
    if (backdrop && !backdrop.hidden) {
      var pick = backdrop.querySelector('#modal-body .card.clickable') ||
        backdrop.querySelector('#modal-body .row button');
      if (pick) { pick.click(); await sleep(120); continue; }
      var primary = backdrop.querySelector('#modal-actions button.primary');
      if (primary) { primary.click(); await sleep(120); continue; }
    }
    if (!V.currentRunner) return true;
    await sleep(120);
  }
  return !V.currentRunner;
}

(async function main() {
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;
  try {
    var dom = await makeDom(baseUrl);
    var w = dom.window, V = w.AgariView, UI = w.AgariUI, G = w.Agari.game, d = w.document;

    // ===== PA-1【C-05】HUDの分離表示 =====
    var s1 = startPlayerDrawSession(w, 'deck1', 1000);
    check(!!s1, 'PA-1準備：プレイヤーのドローで始まる対戦を用意できた');
    if (s1) {
      var bar = d.getElementById('match-bar');
      var barText = bar ? bar.textContent : '';
      check(barText.indexOf('R1/3') >= 0, 'PA-1：ラウンドが「R1/3」と表示される（実文：' + barText + '）');
      check(barText.indexOf('完成 0/3役') >= 0, 'PA-1：完成数が「完成 0/3役」と表示される');
      check(barText.indexOf('累計 0点') >= 0, 'PA-1：累計点が分けて表示される');
      check(barText.indexOf('上がり') < 0, 'PA-1：誤読される「上がり{回数}/3」の表記が含まれない');
      check((bar.title || '').indexOf('上がり数') < 0, 'PA-1：title にも上がり回数が混ざっていない');
    }

    // ===== PA-2【ターン常設表示】=====
    if (s1) {
      var ts = d.getElementById('turn-state');
      check(!!ts, 'PA-2：常設表示の要素（#turn-state）が生成されている');
      check(!!ts && !ts.hidden && ts.textContent === 'あなたのターン／カードを引いてください',
        'PA-2：ドローフェイズで「あなたのターン／カードを引いてください」（実文：' +
        (ts ? ts.textContent : 'なし') + '）');
      V.runAction({ type: 'draw', choice: 'deck' });
      await sleep(150);
      ts = d.getElementById('turn-state');
      check(!!ts && !ts.hidden &&
        ts.textContent.indexOf('あなたのターン／戦術行動：あと') >= 0 &&
        ts.textContent.indexOf('宣言：あと') >= 0,
        'PA-2：行動フェイズで残り回数が読める（実文：' + (ts ? ts.textContent : 'なし') + '）');
      var need = UI.requiredDiscards(V.session.state, 0);
      V.runAction({ type: 'endTurn', discards: V.session.state.players[0].hand.slice(0, need) });
      var cpuTextSeen = false;
      var t2 = Date.now();
      while (Date.now() - t2 < 5000) {
        ts = d.getElementById('turn-state');
        if (ts && !ts.hidden && ts.textContent === '相手のターン／CPUが行動中') {
          cpuTextSeen = true;
          break;
        }
        await sleep(50);
      }
      check(cpuTextSeen, 'PA-2：CPUターンで「相手のターン／CPUが行動中」になる');
      var t3 = Date.now(), back = false;
      while (Date.now() - t3 < 30000) {
        if (cpuTurnDone(w)) { back = true; break; }
        await sleep(150);
      }
      check(back, 'PA-2：CPUターンが完走してプレイヤーへ戻った');
      ts = d.getElementById('turn-state');
      check(!!ts && !ts.hidden && ts.textContent === 'あなたのターン／カードを引いてください',
        'PA-2：交代後は再び自分のドロー表示になる');
    }

    // ===== PA-3【C-02】演出オフでも完成サマリーが更新される =====
    V.animEnabled = false; // fxEnabled() が false → playFx は早期 return
    var noteOk = false;
    for (var seed3 = 1; seed3 <= 80 && !noteOk; seed3++) {
      var cand3 = startSession(w, 'deck1', seed3 + 5000);
      var st3 = cand3.state;
      if (st3.current !== 0 || st3.phase !== 'draw') continue;
      V.runAction({ type: 'draw', choice: 'deck' });
      await sleep(120);
      st3 = V.session.state;
      if (st3.phase !== 'action') continue;
      var cands3 = G.listLegalDeclarations(st3, 0);
      if (!cands3.length) continue;
      var patName = st3.deckData.patterns.filter(function (x) {
        return x.id === cands3[0].patternId;
      })[0].name;
      V.runAction({ type: 'declare', patternId: cands3[0].patternId, cardIds: cands3[0].cardIds });
      await answerModals(w, 10000);
      if (V.session.state.players[0].completed.length < 1) continue;
      await sleep(200);
      var note = d.getElementById('completion-note');
      check(!!note && !note.hidden, 'PA-3：演出オフでも完成後にサマリー帯が表示されている');
      check(!!note && note.textContent.indexOf('あなたが完成') >= 0 &&
        note.textContent.indexOf(patName) >= 0 &&
        note.textContent.indexOf('1/3') >= 0,
        'PA-3：帯に「あなたが完成・役名・完成1/3」が入っている（実文：' +
        (note ? note.textContent : 'なし') + '）');
      noteOk = true;
    }
    check(noteOk, 'PA-3：演出オフでのプレイヤー完成を確認できた');
    V.animEnabled = true;

    // ===== PA-4【C-01】提示処理の例外でも進行が止まらない =====
    var origPlay = w.AgariSound ? w.AgariSound.play : null;
    check(!!origPlay, 'PA-4準備：AgariSound.play がある');
    if (origPlay) {
      w.AgariSound.play = function () { throw new Error('テスト用の注入例外（音声）'); };
      var s4 = startPlayerDrawSession(w, 'deck1', 20000);
      check(!!s4, 'PA-4準備：対戦を用意できた');
      if (s4) {
        V.runAction({ type: 'draw', choice: 'deck' });
        await sleep(150);
        check(V.session.state.phase === 'action' && V.session.state.current === 0,
          'PA-4：音声例外があってもドローが完了し行動フェイズへ進んだ');
        var need4 = UI.requiredDiscards(V.session.state, 0);
        V.runAction({ type: 'endTurn', discards: V.session.state.players[0].hand.slice(0, need4) });
        var t4 = Date.now(), done4 = false;
        while (Date.now() - t4 < 30000) {
          if (cpuTurnDone(w)) { done4 = true; break; }
          await sleep(150);
        }
        check(done4, 'PA-4：ターン終了の提示例外でも postAction へ到達し、CPUターンが開始・完走した');
      }
      w.AgariSound.play = origPlay;
    }

    // ===== PA-5【C-03】回答処理の例外は技術エラーとして扱われる =====
    var s5 = startPlayerDrawSession(w, 'deck1', 30000);
    check(!!s5, 'PA-5準備：対戦を用意できた');
    if (s5) {
      V.runAction({ type: 'draw', choice: 'deck' });
      await sleep(150);
      var st5 = V.session.state;
      check(st5.phase === 'action', 'PA-5準備：行動フェイズに入った');
      var origAnswer = UI.answerAction;
      UI.answerAction = function () {
        UI.answerAction = origAnswer;
        throw new Error('テスト用の注入例外（回答処理）');
      };
      var handId = st5.players[0].hand[0];
      V.runAction({ type: 'explore', cardId: handId });
      // 探索の質問モーダル（pickFromTop）が出るまで待つ
      var pickEl = null;
      var t5 = Date.now();
      while (Date.now() - t5 < 10000) {
        var backdrop5 = d.getElementById('modal-backdrop');
        if (backdrop5 && !backdrop5.hidden) {
          pickEl = backdrop5.querySelector('#modal-body .card.clickable');
          if (pickEl) break;
        }
        await sleep(120);
      }
      check(!!pickEl, 'PA-5準備：探索の質問モーダルが開いた');
      if (pickEl) {
        pickEl.click();
        await sleep(300);
        check(V.currentRunner === null, 'PA-5：例外後に runner が残っていない');
        check(!V.busy, 'PA-5：例外後に busy が残っていない（無言で止まらない）');
        check((V.noticeText || '').indexOf('問題が発生したため') >= 0,
          'PA-5：技術エラーとして通知される（実文：' + (V.noticeText || 'なし') + '）');
        var backdrop5b = d.getElementById('modal-backdrop');
        check(!!backdrop5b && backdrop5b.hidden, 'PA-5：モーダルが閉じている');
        check(V.session.state.current === 0 && V.session.state.phase === 'action',
          'PA-5：状態は自分の行動フェイズのまま（巻き戻し済み）で続行できる');
      }
      UI.answerAction = origAnswer;
    }

    dom.window.close();
  } finally {
    server.close();
  }
  console.log(failures.length ? ('\n失敗 ' + failures.length + ' 件') : '\n全項目 OK');
  process.exit(failures.length ? 1 : 0);
})().catch(function (e) {
  console.error('テスト実行中に例外:', e);
  process.exit(1);
});
