// ターン交代の合図（ターンフラッシュ＋ログ行）の回帰テスト。
// 実行：node test/ui-turn-signal.test.js
//
// 経緯：実ブラウザ診断で「CPUターンが永久停止した」と見えた現象は、
// 実際にはターンがプレイヤーへ移っていたのに合図が読み取れず、
// 止まったように見えたものだった。欠陥は次の2点：
//  (1) ターンフラッシュが効果バナー（スペシャル提示。z-index が上で
//      画面中央を覆う）の終了を待たずに表示され、表示窓が重なる
//      （スペシャルバナー950ms > ステップ間隔850ms）。
//  (2) 対戦ログにターン交代の行がなく、フラッシュを見逃すと
//      どちらの手番か後から確認できない。
//
// 検証内容（CPUの最後の提示行動がスペシャル使用のターンで）：
//  S-1 再生終了後、対戦ログに「あなたのターン」の行が残る
//  S-2 「あなたのターン」のフラッシュが、効果バナーが消えてから
//      開始する（順序保証）
//  S-3 フラッシュがバナーと重ならずに一定時間（500ms以上）
//      表示され続ける
//  S-4 CPUターン開始側でも「CPUのターン」の行がログに残る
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
  // 競合が最も顕著な通常速度で検証する（スペシャルバナー950msに
  // 対してステップ間隔850ms。高速では差が小さく順序が偶然保たれる）
  if (w.AgariView) w.AgariView.settings.fxSpeed = 'normal';
  return dom;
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
    var dom = await makeDom(baseUrl);
    var w = dom.window, V = w.AgariView, UI = w.AgariUI, d = w.document;

    // 「CPUの最後の提示行動がスペシャル使用」で終わるターンを探す。
    // プレビュー（beginCpuTurnPlayback）は実状態を変えないため、
    // 候補の選定に使える（最後から2番目のステップが special で、
    // 最後が endTurn のもの）。
    var session = null;
    for (var seed = 1; seed <= 300 && !session; seed++) {
      var cand = UI.createSession({
        mode: 'simple', deckId: 'deck2', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: seed, mainline: true
      });
      UI.startMatch(cand);
      if (cand.state.current !== 0 || cand.state.phase !== 'draw') continue;
      // プレイヤーは素通し（ドロー→終了）した後のCPUターンを見るため、
      // 複製ではなく実セッションでプレイヤーの手を進めてから判定する
      V.session = cand;
      V.showScreen('screen-game');
      V.render();
      V.runAction({ type: 'draw', choice: 'deck' });
      V.runAction({ type: 'endTurn', discards: [] });
      if (!V.session || V.session.state.current !== 1) {
        if (V._cancelCpuJob) V._cancelCpuJob();
        V.session = null;
        continue;
      }
      var pb = UI.beginCpuTurnPlayback(cand);
      var types = pb.steps.map(function (s) { return s.action.type; });
      var lastPresent = types.filter(function (t) { return t !== 'endTurn'; }).pop();
      if (lastPresent === 'special') {
        session = cand;
      } else {
        if (V._cancelCpuJob) V._cancelCpuJob();
        V.session = null;
      }
    }
    check(!!session, '準備：最後の提示行動がスペシャル使用のCPUターンを用意できた');
    if (session) {
      // 再生中の表示状態をポーリングで記録する
      var flashEl = d.getElementById('turn-flash');
      var bannerEl = d.getElementById('effect-banner');
      var flashStart = null, flashClearMs = 0, prevT = Date.now();
      var t0 = Date.now(), doneAt = null;
      while (Date.now() - t0 < 30000) {
        var now = Date.now();
        var flashText = flashEl.hidden ? null :
          flashEl.querySelector('.flash-text').textContent;
        if (flashText === 'あなたのターン') {
          if (flashStart === null) {
            flashStart = now - t0;
            check(bannerEl.hidden,
              'S-2：「あなたのターン」のフラッシュは効果バナーが消えてから始まる');
          }
          if (bannerEl.hidden) flashClearMs += now - prevT;
        }
        prevT = now;
        if (doneAt === null && cpuTurnDone(w)) doneAt = now;
        // 完走後もフラッシュの表示が終わるまで観測を続ける
        // （合図の表示窓はターン完了の後にこそ意味がある）
        if (doneAt !== null && now - doneAt > 1800) break;
        await sleep(25);
      }
      check(cpuTurnDone(w), '準備：CPUターンが完走した（プレイヤーのドロー待ち）');
      check(flashStart !== null, 'S-2準備：「あなたのターン」のフラッシュが表示された');
      check(flashClearMs >= 500,
        'S-3：フラッシュがバナーと重ならず ' + flashClearMs + 'ms 表示された（500ms以上）');
      var logText = (d.getElementById('game-log') || { textContent: '' }).textContent;
      check(logText.indexOf('あなたのターン') >= 0,
        'S-1：対戦ログに「あなたのターン」の行が残る');
      check(logText.indexOf('CPUのターン') >= 0,
        'S-4：対戦ログに「CPUのターン」の行が残る');
      // ログの順序：スペシャル使用の後にターン交代が来る
      var spIdx = logText.lastIndexOf('スペシャルを使った');
      var tnIdx = logText.lastIndexOf('あなたのターン');
      check(spIdx >= 0 && tnIdx > spIdx,
        'S-1：ターン交代の行がスペシャル使用の行より後にある');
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
