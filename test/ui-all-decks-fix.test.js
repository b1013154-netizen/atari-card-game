// 全デッキ製品化の実描画で見つかった重大欠陥2件＋軽微1件の回帰テスト。
// 実行：node test/ui-all-decks-fix.test.js
//
// 対象（2026-12-24）：
//  A. 初回ロードでデッキ2・シンプル版が開始できない
//     （再設計テーブルの登録欠落が createMatch の生エラーで即死する）
//     → 静的契約（スクリプト順）／404再現での自己回復／全デッキ開始
//  B. CPUターンが途中で止まり再開しない
//     → 対照（虫めがねターン完走）／提示層への例外注入／再生中の
//       メニュー開閉での一時停止と再開／フリーズ残骸状態からの
//       ポンプ回復（恒久対策：cpuJob＋100msポンプ方式で検証）
//  C. デッキ・モード選択が保持されない
//     → localStorage への書き込みと、再訪時の復元
//
// ローカル HTTP サーバーで web/ と src/ を配信して読み込む（file://
// では localStorage が使えず、スクリプト取得失敗の再現もできないため）。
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

// ===== ローカル配信サーバー =====
// blockOnce: パス → あと何回 404 を返すか（初回ロードの取得失敗の再現）
var blockOnce = {};
var MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.txt': 'text/plain', '.json': 'application/json'
};
var server = http.createServer(function (req, res) {
  var urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (blockOnce[urlPath] > 0) {
    blockOnce[urlPath]--;
    res.writeHead(404); res.end('blocked by test');
    return;
  }
  var file = path.join(ROOT, urlPath);
  if (file.indexOf(ROOT) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

async function makeDom(baseUrl, seedSettings) {
  // HTML を先に取得してから構築する（beforeParse で localStorage を
  // 仕込めるよう、本文はコンストラクタへ直接渡す）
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
    pretendToBeVisual: true,
    beforeParse: function (w) {
      if (seedSettings) {
        try {
          w.localStorage.setItem('agariUiSettings.v1', JSON.stringify(seedSettings));
        } catch (e) { /* 検証側で検出する */ }
      }
    }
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
  return dom;
}

function setRadio(w, name, value) {
  var r = w.document.querySelector('input[name="' + name + '"][value="' + value + '"]');
  r.checked = true;
  r.dispatchEvent(new w.Event('change', { bubbles: true }));
  return r;
}
function stopCpu(w) {
  var V = w.AgariView;
  // 恒久対策後の進行の正本は cpuJob。テスト間の干渉防止には
  // 管理ごと畳む（参照だけ消すとポンプが復元してしまう）
  if (V._cancelCpuJob) V._cancelCpuJob();
  V.cpuPlayback = null;
  V.cpuTurnDeferred = false;
  V.busy = false;
}
function resetToSetup(w) {
  var V = w.AgariView;
  stopCpu(w);
  V.session = null;
  V.showScreen('screen-setup');
}
// プレイヤー先手のセッションを用意し、1ターン目を終えて CPU ターンにする
function startSeededMatch(w, seed) {
  var V = w.AgariView, UI = w.AgariUI;
  var s = UI.createSession({
    mode: 'simple', deckId: 'deck2', length: 'standard',
    choiceDraw: true, cpuLevel: 'normal', seed: seed, mainline: true
  });
  UI.startMatch(s);
  if (s.state.current !== 0) return null;
  V.session = s;
  V.showScreen('screen-game');
  V.render();
  V.runAction({ type: 'draw', choice: 'deck' });
  V.runAction({ type: 'endTurn', discards: [] });
  return s;
}
function cpuTurnDone(w) {
  var V = w.AgariView;
  return !!V.session && V.session.state.current === 0 &&
    V.session.state.phase === 'draw' && !V.busy && !V.cpuPlayback;
}

(async function main() {
  await new Promise(function (res) { server.listen(0, '127.0.0.1', res); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;

  // ===== A1. 静的契約：スクリプトの読み込み順と登録キー =====
  console.log('■ A1 静的契約（読み込み順・登録）');
  var indexHtml = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  var posGame = indexHtml.indexOf('src/engine/game.js');
  var posCore = indexHtml.indexOf('web/ui-core.js');
  if (posCore < 0) posCore = indexHtml.indexOf('"ui-core.js"');
  for (var n = 1; n <= 6; n++) {
    var tag = 'deck' + n + '-simple-redesign.js';
    var pos = indexHtml.indexOf(tag);
    check(pos >= 0, 'index.html に ' + tag + ' のスクリプトタグがある');
    check(pos >= 0 && pos < posGame, tag + ' が game.js より前に読み込まれる');
    check(pos >= 0 && pos < posCore, tag + ' が ui-core.js より前に読み込まれる');
    var src = fs.readFileSync(path.join(ROOT, 'src', 'data', tag), 'utf8');
    check(src.indexOf('simpleRedesign.deck' + n + ' =') >= 0,
      tag + ' が simpleRedesign.deck' + n + ' を登録する');
  }

  // ===== A2. 初回ロードで deck2 の取得が失敗しても開始時に自己回復する =====
  console.log('■ A2 初回取得失敗からの自己回復');
  blockOnce['/src/data/deck2-simple-redesign.js'] = 1; // 静的タグ分だけ 404
  var domA = await makeDom(baseUrl);
  var wA = domA.window, dA = wA.document, VA = wA.AgariView;
  check(!!wA.Agari.simpleRedesign.deck1 && !wA.Agari.simpleRedesign.deck2,
    '初回ロードでは deck2 のテーブルだけが未登録になる（再現条件）');
  check(!!wA.Agari.simpleRedesign.deck3 && !!wA.Agari.simpleRedesign.deck6,
    '他のデッキのテーブルは登録されている');
  dA.querySelectorAll('#opt-deck .deck-card')[2].click(); // deck2
  check(VA.selectedDeck === 'deck2', 'デッキ2を選択した');
  dA.getElementById('setup-form')
    .dispatchEvent(new wA.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(function () {
    return !!VA.session && dA.body.getAttribute('data-screen') === 'screen-game';
  }, 8000, '未登録でも読み直して対戦が始まる');
  check(!!VA.session && VA.session.state.config.deckId === 'deck2',
    '開始した対戦はデッキ2');
  var errA = dA.getElementById('setup-error');
  check(!errA || !errA.textContent, '生のエンジンエラーが表示されていない');
  stopCpu(wA);

  // ===== A3. 全デッキで初回開始できる =====
  console.log('■ A3 全デッキの初回開始');
  var domB = await makeDom(baseUrl);
  var wB = domB.window, dB = wB.document, VB = wB.AgariView;
  check(['deck1', 'deck2', 'deck3', 'deck4', 'deck5', 'deck6'].every(function (id) {
    return !!wB.Agari.simpleRedesign[id];
  }), '通常ロードで全デッキのテーブルが登録される');
  for (var di = 1; di <= 6; di++) {
    resetToSetup(wB);
    dB.querySelectorAll('#opt-deck .deck-card')[di].click();
    dB.getElementById('setup-form')
      .dispatchEvent(new wB.Event('submit', { bubbles: true, cancelable: true }));
    var okDeck = await waitFor(function () {
      return !!VB.session && VB.session.state.config.deckId === 'deck' + di;
    }, 6000, 'デッキ' + di + ' で対戦が始まる');
    if (okDeck) check(true, 'デッキ' + di + ' の初回開始');
  }
  stopCpu(wB);

  // ===== B1. 対照：虫めがねを使う CPU ターンが完走する =====
  console.log('■ B1 対照（虫めがねターン）');
  var domC = await makeDom(baseUrl);
  var wC = domC.window, VC = wC.AgariView;
  VC.settings.fxSpeed = 'fast';
  var s1 = startSeededMatch(wC, 5);
  check(!!s1, 'seed 5 のセッションを開始できた');
  await waitFor(function () { return cpuTurnDone(wC); }, 20000,
    'CPU ターン（三角帽子→虫めがね）が完走する');
  check(s1.state.log.some(function (l) { return l.msg && l.msg.indexOf('虫めがね') >= 0; }),
    '実際に虫めがねが使われた');
  check(VC.busy === false && !VC.cpuPlayback, '入力ロックと再生状態が残っていない');
  stopCpu(wC);

  // ===== B2. 提示層で例外が出ても CPU ターンが完了する =====
  console.log('■ B2 例外注入（音声再生で1回だけ例外）');
  var domD = await makeDom(baseUrl);
  var wD = domD.window, VD = wD.AgariView;
  VD.settings.fxSpeed = 'fast';
  var S = wD.AgariSound;
  var origPlay = S.play;
  var armed = true;
  S.play = function (name) {
    if (armed && name === 'effect') {
      armed = false;
      throw new Error('injected presentation failure');
    }
    return origPlay.apply(S, arguments);
  };
  var s2 = startSeededMatch(wD, 5);
  check(!!s2, 'seed 5 のセッションを開始できた');
  await waitFor(function () { return cpuTurnDone(wD); }, 20000,
    'ステップ表示で例外が出ても CPU ターンが完了する');
  check(armed === false, '例外注入が実際に発火した（提示経路を通った）');
  check(VD.busy === false && !VD.cpuPlayback, '例外後も入力ロックが残っていない');
  S.play = origPlay;
  stopCpu(wD);

  // ===== B3. 再生中の一時停止シート開閉で止まらず再開する =====
  // 恒久対策で方式が変わった：タイマー連鎖＋paused フラグではなく、
  // ポンプが pauseMenuOpen を見て見送る。開いている間はステップが
  // 進まず、閉じれば dueAt から再開する。
  console.log('■ B3 メニュー開閉での一時停止と再開');
  var domE = await makeDom(baseUrl);
  var wE = domE.window, dE = wE.document, VE = wE.AgariView;
  VE.settings.fxSpeed = 'fast';
  var s3 = startSeededMatch(wE, 11);
  check(!!s3, 'seed 11 のセッションを開始できた');
  await waitFor(function () {
    var j = VE._getCpuJob && VE._getCpuJob();
    return !!j && j.stage === 'playback';
  }, 8000, '段階再生が始まっている');
  var jobE = VE._getCpuJob && VE._getCpuJob();
  if (jobE) {
    dE.getElementById('menu-open').click();
    check(VE.pauseMenuOpen === true, 'メニューが開く');
    var idxAtOpen = jobE.index;
    await sleep(1200);
    check(VE._getCpuJob() === jobE && jobE.index === idxAtOpen,
      'シート表示中はステップが進まない（ポンプが見送る）');
    dE.getElementById('pause-resume').click();
    await waitFor(function () { return cpuTurnDone(wE); }, 20000,
      '閉じたら再生が再開して CPU ターンが終わる');
  }
  stopCpu(wE);

  // ===== B4. フリーズの残骸状態からポンプが回復する =====
  // 旧方式で実際に起きた停止の残骸（current=1 のまま cpuPlayback
  // 無し・busy=false）を再現する。恒久対策では進行の正本は
  // cpuJob で、ポンプが毎回 cpuPlayback と busy を正本から復元
  // するため、この状態を作られても再生が続く。
  console.log('■ B4 残骸状態からの回復（ポンプ）');
  var domF = await makeDom(baseUrl);
  var wF = domF.window, VF = wF.AgariView;
  VF.settings.fxSpeed = 'fast';
  check(typeof VF._cpuPumpTick === 'function' &&
    typeof VF._getCpuJob === 'function',
    'ポンプのテストフックが存在する');
  var s4 = startSeededMatch(wF, 13);
  check(!!s4, 'seed 13 のセッションを開始できた');
  await waitFor(function () {
    var j = VF._getCpuJob && VF._getCpuJob();
    return !!j && j.stage === 'playback';
  }, 8000, '段階再生が始まっている');
  if (VF._getCpuJob()) {
    // 残骸状態を作る：表示側の参照とロックだけを消す（正本は残る）
    VF.cpuPlayback = null;
    VF.busy = false;
    await sleep(400);
    check(VF.cpuPlayback === VF._getCpuJob() && VF.busy === true,
      'ポンプが cpuPlayback と busy を正本から復元する');
    await waitFor(function () { return cpuTurnDone(wF); }, 20000,
      '残骸状態を作られても CPU ターンが完走する');
    check(VF.busy === false && !VF.cpuPlayback, '回復後に入力ロックが残っていない');
  }
  stopCpu(wF);

  // ===== C1. 選択の書き込み（localStorage） =====
  console.log('■ C1 選択の保存');
  var domG = await makeDom(baseUrl);
  var wG = domG.window, dG = wG.document, VG = wG.AgariView;
  dG.getElementById('screen-title').click();
  dG.getElementById('home-battle').click();
  dG.querySelectorAll('#opt-deck .deck-card')[3].click(); // deck3
  check(VG.selectedDeck === 'deck3', 'デッキ3を選択した');
  setRadio(wG, 'mode', 'advanced');
  setRadio(wG, 'cpu', 'strong');
  setRadio(wG, 'length', 'short');
  var saved = null;
  try { saved = JSON.parse(wG.localStorage.getItem('agariUiSettings.v1') || '{}'); } catch (e) {}
  check(!!saved, 'localStorage に設定が保存されている');
  if (saved) {
    check(saved.deckId === 'deck3', '保存値のデッキが deck3');
    check(saved.mode === 'advanced', '保存値のモードが advanced');
    check(saved.cpuLevel === 'strong', '保存値の CPU が strong');
    check(saved.length === 'short', '保存値の試合長が short');
  }

  // ===== C2. 再訪時の復元 =====
  console.log('■ C2 選択の復元');
  var domH = await makeDom(baseUrl, {
    deckId: 'deck3', mode: 'advanced', cpuLevel: 'strong', length: 'short'
  });
  var wH = domH.window, dH = wH.document, VH = wH.AgariView;
  check(VH.selectedDeck === 'deck3', 'デッキ選択が復元される');
  var selCard = dH.querySelector('#opt-deck .deck-card.selected');
  check(!!selCard && selCard.textContent.indexOf('実はある組') >= 0,
    'デッキ3のカードが選択表示になる');
  check(dH.querySelector('input[name="mode"]:checked').value === 'advanced',
    'モードが上級版に復元される');
  check(dH.querySelector('input[name="cpu"]:checked').value === 'strong',
    'CPU の強さが復元される');
  check(dH.querySelector('input[name="length"]:checked').value === 'short',
    '試合長が復元される');
  check(dH.getElementById('tile-cpu-val').textContent === '強い',
    'CPU タイルの値表示も同期する');
  check(dH.getElementById('tile-length-val').textContent === '短め',
    '試合長タイルの値表示も同期する');

  server.close();
  console.log(failures.length ? ('\n失敗 ' + failures.length + ' 件') : '\n全項目 OK');
  process.exit(failures.length ? 1 : 0);
})().catch(function (e) {
  console.error('テスト実行中に例外:', e);
  try { server.close(); } catch (e2) {}
  process.exit(1);
});
