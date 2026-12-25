// feedback3（2026-12-25 実機プレイ指摘）の回帰テスト。
// 実行：node test/ui-feedback3.test.js
//
// 検証内容：
//  F3-2 サーチ系の選択モーダル（pickFromTop）に「自分の手札」帯が
//       併記され、チップ数が質問時点の手札（queryHand）と一致する
//  F3-3 プレイヤーが完成させると、盤上に直近の完成サマリー帯
//       （#completion-note）が残り、役名と得点と完成数が読める
//  F3-4 相手が完成させると、相手の紋章が埋まり（filled）、完成数
//       ラベル「n/3」と just-filled のパルスが付き、紋章列の title
//       に完成役名が入る。CPU完成時のサマリー帯も確認する
//
// 件1（完成宣言は1ターン1回）は仕様書 spec-v3 #3/#13 と第2項で
// 明示された意図ある制限のため、ここでは扱わない
// （feedback3-fix-notes.md 参照）。
//
// ローカル HTTP サーバーで web/ と src/ を配信して読み込む。
// jsdom が見つからない環境では、警告を大きく表示してスキップする
// （無言で素通りすると「合格」に見えてしまうため）。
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

// 条件待ちヘルパー（決定的化：2026-12-25 単体レビュー M-1 対策）。
// 固定時間 sleep してから1回だけ状態を見る方式は、CPU競合下では
// 待ち窓を取りこぼして落ちる。条件が成立するまで細かく（50ms）
// ポーリングし、成立した時点で即座に次へ進む形に統一する。
// 上限は「通常数秒で成立する条件」に十分な余裕を持たせ、超えた場合は
// そのシード／ターンを外れとして扱う（テスト自体の失敗とはしない）。
async function waitFor(fn, timeoutMs) {
  var t0 = Date.now();
  for (;;) {
    var v = fn();
    if (v) return v;
    if (Date.now() - t0 >= timeoutMs) return null;
    await sleep(50);
  }
}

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
  // 固定300msではなく、アプリ側の初期化完了（AgariView/AgariUI の
  // 公開）を条件に待つ。負荷下でも初期化を取りこぼさない。
  await waitFor(function () { return w.AgariView && w.AgariUI; }, 20000);
  await sleep(100);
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

// プレイヤーがドロー→（可能なら宣言）→終了し、CPUターン完走を待つ。
// 途中でモーダルが出たら、最初の選択肢をクリックして答える。
async function playPlayerTurn(w, opts) {
  opts = opts || {};
  var V = w.AgariView, UI = w.AgariUI, d = w.document;
  var st = V.session.state;
  if (st.current !== 0 || st.phase !== 'draw') return false;
  V.runAction({ type: 'draw', choice: 'deck' });
  // ドロー後のフェイズ遷移を条件待ちにする（旧：固定120ms＋1回判定。
  // 負荷下では遷移前に判定してターン全体を取りこぼしていた）
  await waitFor(function () {
    var s = V.session.state;
    return (s.phase !== 'draw' || s.current !== 0) ? s : null;
  }, 15000);
  st = V.session.state;
  if (opts.declare && st.phase === 'action') {
    var cands = V.G.listLegalDeclarations(st, 0);
    if (cands.length) {
      V.runAction({ type: 'declare', patternId: cands[0].patternId, cardIds: cands[0].cardIds });
      // 完成効果の質問モーダルが出たら最初の候補で答える
      var t0 = Date.now();
      while (Date.now() - t0 < 20000) {
        await sleep(50);
        var backdrop = d.getElementById('modal-backdrop');
        if (backdrop && !backdrop.hidden) {
          var pick = backdrop.querySelector('#modal-body .card.clickable') ||
            backdrop.querySelector('#modal-body .row button');
          if (pick) { pick.click(); continue; }
          var primary = backdrop.querySelector('#modal-actions button.primary');
          if (primary) { primary.click(); continue; }
        }
        if (!V.currentRunner) break;
      }
    }
  }
  st = V.session.state;
  if (st.phase === 'roundEnd' || st.phase === 'matchEnd') return true;
  if (st.current === 0 && st.phase === 'action') {
    var need = UI.requiredDiscards(st, 0);
    var discards = st.players[0].hand.slice(0, need);
    V.runAction({ type: 'endTurn', discards: discards });
  }
  // CPUターン完走待ち：50msポーリング・上限45秒（旧：150ms・30秒。
  // 並行負荷で全体が数倍に膨らんでも完走を取りこぼさない余裕を持たせる）
  var t1 = Date.now();
  while (Date.now() - t1 < 45000) {
    if (cpuTurnDone(w)) return true;
    var st2 = V.session.state;
    if (st2.phase === 'roundEnd' || st2.phase === 'matchEnd') return true;
    await sleep(50);
  }
  return false;
}

(async function main() {
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;
  try {
    var dom = await makeDom(baseUrl);
    var w = dom.window, V = w.AgariView, UI = w.AgariUI, G = w.Agari.game, d = w.document;

    // ===== F3-2：サーチ系モーダルに自分の手札帯 =====
    var modalChecked = false;
    for (var seed = 1; seed <= 60 && !modalChecked; seed++) {
      var cand = startSession(w, 'deck1', seed);
      var st = cand.state;
      if (st.current !== 0 || st.phase !== 'draw') continue;
      V.runAction({ type: 'draw', choice: 'deck' });
      await waitFor(function () {
        var s = V.session.state;
        return (s.phase !== 'draw' || s.current !== 0) ? s : null;
      }, 15000);
      st = V.session.state;
      if (st.phase !== 'action') continue;
      // 探索（pickFromTop）系統の効果を持つ手札カードを探す
      var target = null;
      st.players[0].hand.forEach(function (id) {
        if (target) return;
        var re = V.redesignEntryFor(st, st.cards[id]);
        if (re && re.family === 'search' && UI.cardEffectUsable(st, 0, id)) target = id;
      });
      if (!target) continue;
      V.runAction({ type: 'cardEffect', cardId: target });
      // 発動確認モーダル→質問モーダルの順に進め、手札帯が出るまで待つ
      var t0 = Date.now(), strip = null;
      while (Date.now() - t0 < 20000) {
        await sleep(50);
        strip = d.querySelector('#modal-body .modal-hand');
        if (strip) break;
        var backdrop = d.getElementById('modal-backdrop');
        if (backdrop && !backdrop.hidden) {
          var primary = backdrop.querySelector('#modal-actions button.primary');
          // 質問モーダル本体（候補カード）が出ている場合は押さない
          var hasCards = !!backdrop.querySelector('#modal-body .card.clickable');
          if (primary && !hasCards) primary.click();
        }
      }
      if (!strip) continue;
      modalChecked = true;
      check(true, 'F3-2準備：探索効果の質問モーダルが開いた（seed=' + seed + '）');
      var label = strip.querySelector('.modal-hand-label');
      check(!!label && label.textContent.indexOf('自分の手札') >= 0,
        'F3-2：モーダル内に「自分の手札」の見出しがある');
      var chips = strip.querySelectorAll('.mh-chip');
      var runner = V.currentRunner;
      check(!!runner && !!runner.queryHand && chips.length === runner.queryHand.length,
        'F3-2：手札チップ数（' + chips.length + '）が質問時点の手札枚数と一致する');
      var handNames = {};
      (runner && runner.queryHand || []).forEach(function (id) {
        handNames[V.session.state.cards[id]] = true;
      });
      var allKnown = true;
      chips.forEach(function (chip) {
        var nm = chip.textContent.replace(/（使用済み）$/, '');
        // バッジの1文字が先頭に混ざるため、既知の名前で終わるかで判定
        var ok = Object.keys(handNames).some(function (n) {
          return nm === n || nm.slice(-n.length) === n;
        });
        if (!ok) allKnown = false;
      });
      check(allKnown, 'F3-2：チップの名前がすべて自分の手札のカードである');
      // 後始末：開示系の質問は取消不可のため、最初の候補カードを
      // 選んでアクションを完了させ、モーダルと runner を畳んでから
      // 次のシナリオへ進む（開いたままにすると後続が汚染される）
      var answerCard = d.querySelector('#modal-body .card.clickable');
      if (answerCard) answerCard.click();
      var tEnd = Date.now();
      while (Date.now() - tEnd < 20000) {
        await sleep(50);
        var bdEnd = d.getElementById('modal-backdrop');
        if ((!bdEnd || bdEnd.hidden) && !V.currentRunner) break;
        if (bdEnd && !bdEnd.hidden) {
          var more = bdEnd.querySelector('#modal-body .card.clickable');
          if (more) more.click();
        }
      }
    }
    check(modalChecked, 'F3-2：探索効果の質問モーダルで手札帯を確認できた');

    // ===== F3-3：プレイヤー完成でサマリー帯が残る =====
    // 宣言できる種を選び、宣言→完了→帯の確認までを通す
    var noteOk = false;
    for (var seed3 = 1; seed3 <= 80 && !noteOk; seed3++) {
      var cand3 = startSession(w, 'deck1', seed3 + 5000);
      var st3 = cand3.state;
      if (st3.current !== 0 || st3.phase !== 'draw') continue;
      // ドロー後に宣言候補があるかを、状態を壊さずに知ることはできない
      // ため、実際にドローしてから判定し、外れたら次の種へ進む
      V.runAction({ type: 'draw', choice: 'deck' });
      await waitFor(function () {
        var s = V.session.state;
        return (s.phase !== 'draw' || s.current !== 0) ? s : null;
      }, 15000);
      st3 = V.session.state;
      if (st3.phase !== 'action') continue;
      var cands3 = G.listLegalDeclarations(st3, 0);
      if (!cands3.length) continue;
      var patName = st3.deckData.patterns.filter(function (x) {
        return x.id === cands3[0].patternId;
      })[0].name;
      V.runAction({ type: 'declare', patternId: cands3[0].patternId, cardIds: cands3[0].cardIds });
      var t3 = Date.now();
      while (Date.now() - t3 < 30000) {
        await sleep(50);
        var bd3 = d.getElementById('modal-backdrop');
        if (bd3 && !bd3.hidden) {
          var pick3 = bd3.querySelector('#modal-body .card.clickable') ||
            bd3.querySelector('#modal-body .row button');
          if (pick3) { pick3.click(); continue; }
        }
        if (V.session.state.players[0].completed.length >= 1) break;
      }
      if (V.session.state.players[0].completed.length < 1) continue;
      // サマリー帯の表示を条件待ちにする（旧：固定300ms。帯は完成演出の
      // 後に出るため、負荷下では300msで間に合わないことがあった）
      var note = await waitFor(function () {
        var n = d.getElementById('completion-note');
        return (n && !n.hidden) ? n : null;
      }, 10000);
      if (!note) note = d.getElementById('completion-note');
      check(!!note && !note.hidden, 'F3-3：完成後にサマリー帯が表示されている');
      check(!!note && note.textContent.indexOf('あなたが完成') >= 0 &&
        note.textContent.indexOf(patName) >= 0 &&
        note.textContent.indexOf('1/3') >= 0,
        'F3-3：帯に「あなたが完成・役名・完成1/3」が入っている（実文：' +
        (note ? note.textContent : 'なし') + '）');
      var myFilled = d.querySelectorAll('#my-crests .crest-slot.filled').length;
      check(myFilled === 1, 'F3-4（自分側）：自分の紋章が1つ埋まっている');
      noteOk = true;
    }
    check(noteOk, 'F3-3：プレイヤー完成のサマリー帯を確認できた');

    // ===== F3-4：CPU完成で相手の紋章・帯が機能する =====
    var cpuOk = false;
    for (var seed4 = 1; seed4 <= 12 && !cpuOk; seed4++) {
      startSession(w, 'deck5', seed4 + 9000);
      for (var turn = 0; turn < 8 && !cpuOk; turn++) {
        var st4 = V.session.state;
        if (st4.phase === 'roundEnd' || st4.phase === 'matchEnd') break;
        var oppBefore = st4.players[1].completed.length;
        var ok = await playPlayerTurn(w, { declare: true });
        if (!ok) break;
        var st5 = V.session.state;
        if (st5.players[1].completed.length > oppBefore) {
          // 紋章表示の反映を条件待ちにする（旧：固定200ms。状態は先に
          // 進んでいても描画反映が遅れる負荷下で取りこぼしていた）
          await waitFor(function () {
            return d.querySelectorAll('#opp-crests .crest-slot.filled').length ===
              V.session.state.players[1].completed.length;
          }, 10000);
          var filled = d.querySelectorAll('#opp-crests .crest-slot.filled').length;
          check(filled === st5.players[1].completed.length,
            'F3-4：相手の紋章の filled 数（' + filled + '）がCPUの完成数と一致する');
          var countLabel = d.querySelector('#opp-crests .crest-count');
          check(!!countLabel && countLabel.textContent ===
            st5.players[1].completed.length + '/3',
            'F3-4：相手の紋章列に完成数ラベル「' +
            st5.players[1].completed.length + '/3」がある');
          var title = d.getElementById('opp-crests').title || '';
          check(title.indexOf('CPUの完成') >= 0,
            'F3-4：相手の紋章列の title に完成役名の一覧が入っている');
          var note5 = d.getElementById('completion-note');
          check(!!note5 && !note5.hidden && note5.textContent.indexOf('CPUが完成') >= 0,
            'F3-3（相手側）：CPU完成のサマリー帯が表示されている（実文：' +
            (note5 ? note5.textContent : 'なし') + '）');
          cpuOk = true;
        }
        if (st5.phase === 'roundEnd' || st5.phase === 'matchEnd') break;
      }
    }
    check(cpuOk, 'F3-4：CPU完成時の相手側表示を確認できた');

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
