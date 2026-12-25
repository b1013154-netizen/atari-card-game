// 対戦メニュー（一時停止シート）と全部入り注記の回帰テスト（jsdom）。
// 実行：node test/ui-pause-menu.test.js
//
// 対象（2026-12-24 追加分）：
//  1. 対戦設定の全部入り注記が、シンプル版では全デッキで全部入り
//     文言になり、上級版では市場・探索の注記に切り替わること
//  2. 対戦画面 F 区画のメニューボタン（B-37）から一時停止シート
//     （B-38）が開閉できること
//  3. シート内の設定変更が V.settings と端末設定画面の部品に同期し、
//     localStorage に保存されること
//  4. 「対戦をやめてホームに戻る」が確認を挟んでからセッションを
//     破棄し、ホームに戻ること（確認前は試合が続くこと）
//  5. CPU の段階再生が、シートを開いている間は進まず（開始待ちの
//     間に開いた場合は開始自体が先送りされ）、閉じたら再開すること
//
// jsdom が見つからない環境ではスキップして正常終了する
// （ui-fx-order.test.js と同じ読み込み方式）。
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
var WEB = path.join(__dirname, '..', 'web');
var html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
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

async function makeDom() {
  var dom = new JSDOM(html, {
    url: 'file://' + WEB + '/index.html',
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
  return dom;
}
function setRadio(w, name, value) {
  var r = w.document.querySelector('input[name="' + name + '"][value="' + value + '"]');
  r.checked = true;
  r.dispatchEvent(new w.Event('change', { bubbles: true }));
  return r;
}
// 前のセッションの CPU 再生が残っていたら止める（テスト間の干渉防止）。
// 恒久対策後の進行の正本は cpuJob なので、管理ごと畳む
function stopCpu(w) {
  var V = w.AgariView;
  if (V._cancelCpuJob) V._cancelCpuJob();
  V.cpuPlayback = null;
  V.cpuTurnDeferred = false;
  V.busy = false;
}
function playerFirstSession(w) {
  var V = w.AgariView, UI = w.AgariUI;
  for (var seed = 1; seed <= 120; seed++) {
    var s = UI.createSession({
      mode: 'simple', deckId: 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal', seed: seed, mainline: true
    });
    UI.startMatch(s);
    if (s.state.current === 0 && s.state.phase === 'draw') return s;
  }
  return null;
}

(async function main() {
  var dom = await makeDom();
  var w = dom.window;
  var d = w.document;
  var V = w.AgariView, UI = w.AgariUI;
  var el = function (id) { return d.getElementById(id); };

  // ===== 1. 全部入り注記（対戦設定） =====
  console.log('■ 全部入り注記');
  el('screen-title').click();
  el('home-battle').click();
  check(d.body.getAttribute('data-screen') === 'screen-setup', '対戦設定画面にいる');
  var note = el('fullset-note');
  check(!!note, '注記要素 #fullset-note が存在する');
  check(note.hidden === false, '初期（ランダム＋シンプル版）から注記が出る');
  check(note.textContent.indexOf('全部入り') >= 0 &&
    note.textContent.indexOf('公開市場') >= 0, '初期は全部入り文言になっている');
  var deckCards = el('opt-deck').querySelectorAll('.deck-card');
  deckCards[1].click(); // [0]=ランダム の次が deck1
  check(V.selectedDeck === 'deck1', 'デッキ1を選択した');
  check(note.hidden === false, 'デッキ1＋シンプル版で注記が出る');
  check(note.textContent.indexOf('全部入り') >= 0 &&
    note.textContent.indexOf('公開市場') >= 0, '注記に全部入りルールの中身が書かれている');
  setRadio(w, 'mode', 'advanced');
  check(note.hidden === false, '上級版でも注記は出たまま');
  check(note.textContent.indexOf('上級版でも公開市場・汎用探索が有効') >= 0 &&
    note.textContent.indexOf('全カードに効果') < 0,
    '上級版では市場・探索の注記に切り替わる');
  setRadio(w, 'mode', 'simple');
  check(note.hidden === false &&
    note.textContent.indexOf('全部入り') >= 0, 'シンプル版に戻すと全部入り文言に戻る');
  deckCards[2].click();
  check(V.selectedDeck === 'deck2', 'デッキ2を選択した');
  check(note.hidden === false &&
    note.textContent.indexOf('全部入り') >= 0, 'デッキ2＋シンプル版でも全部入り注記が出る');
  deckCards[1].click();
  check(note.hidden === false, 'デッキ1に戻しても注記が出ている');

  // ===== 2. 対戦開始 → メニューボタンの存在とシート開閉 =====
  console.log('■ 一時停止シートの開閉');
  el('setup-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  check(!!V.session, '対戦が開始された');
  check(d.body.getAttribute('data-screen') === 'screen-game', '対戦画面にいる');
  var menuBtn = el('menu-open');
  check(!!menuBtn, 'メニューボタン #menu-open が存在する');
  check(!!menuBtn.closest('.f-icons'), 'メニューボタンが F 区画のアイコン列にある');
  // CPU 先手だった場合はターンが終わるまで待ってから操作する
  if (V.session && V.session.state.current === 1) {
    await waitFor(function () {
      return !V.session || V.session.state.current === 0 || !V.busy;
    }, 9000, 'CPU の初手が終わる');
    stopCpu(w);
  }
  menuBtn.click();
  check(V.pauseMenuOpen === true, 'メニューボタンでシートが開く（状態）');
  check(el('pause-sheet').classList.contains('open'), 'シートに open クラスが付く');
  check(el('pause-backdrop').hidden === false, '背景幕が出る');
  check(el('pause-main').hidden === false && el('pause-confirm').hidden === true,
    '通常表示で開き、確認表示は出ていない');

  // ===== 3. シート内の設定変更と同期・保存 =====
  console.log('■ 設定の同期と保存');
  var pMute = el('pause-muted');
  pMute.checked = true;
  pMute.dispatchEvent(new w.Event('change', { bubbles: true }));
  check(V.settings.muted === true, 'ミュート変更が V.settings に反映される');
  check(el('set-muted').checked === true, '設定画面側のミュートも同期する');
  var pSpeed = el('pause-speed');
  pSpeed.value = 'fast';
  pSpeed.dispatchEvent(new w.Event('change', { bubbles: true }));
  check(V.settings.fxSpeed === 'fast', '演出速度の変更が V.settings に反映される');
  check(el('set-speed').value === 'fast', '設定画面側の演出速度も同期する');
  var pSkip = el('pause-skip-confirm');
  pSkip.checked = true;
  pSkip.dispatchEvent(new w.Event('change', { bubbles: true }));
  check(V.settings.skipConfirm === true, '確認省略の変更が V.settings に反映される');
  check(el('set-skip-confirm').checked === true, '設定画面側の確認省略も同期する');
  try {
    var saved = JSON.parse(w.localStorage.getItem('agariUiSettings.v1') || '{}');
    check(saved.muted === true && saved.fxSpeed === 'fast' && saved.skipConfirm === true,
      'localStorage に保存される');
  } catch (e) {
    console.log('  --  localStorage が使えない環境のため保存確認はスキップ');
  }
  // 後片付け（以降の対戦に影響させない）
  pMute.checked = false; pMute.dispatchEvent(new w.Event('change', { bubbles: true }));
  pSpeed.value = 'normal'; pSpeed.dispatchEvent(new w.Event('change', { bubbles: true }));
  pSkip.checked = false; pSkip.dispatchEvent(new w.Event('change', { bubbles: true }));

  // ===== 4. 離脱の確認フロー =====
  console.log('■ 離脱の確認');
  el('pause-quit').click();
  check(el('pause-confirm').hidden === false && el('pause-main').hidden === true,
    '「やめて戻る」で確認表示に切り替わる');
  check(!!V.session && d.body.getAttribute('data-screen') === 'screen-game',
    '確認の段階では試合は続いている');
  el('pause-quit-no').click();
  check(el('pause-confirm').hidden === true && el('pause-main').hidden === false,
    '「やめない」で通常表示に戻る');
  el('pause-resume').click();
  check(V.pauseMenuOpen === false && !el('pause-sheet').classList.contains('open'),
    '「対戦に戻る」でシートが閉じる');
  check(!!V.session, '閉じても試合は続いている');

  // ===== 5. CPU 再生の一時停止と再開 =====
  // 第1ラウンドの先手は常にプレイヤー（エンジン仕様）なので、実際に
  // 引いてターン終了し、CPU ターンを開始させてから検証する
  console.log('■ CPU再生の一時停止');
  stopCpu(w);
  var s1 = playerFirstSession(w);
  check(!!s1, 'プレイヤー先手のセッションを用意できた');
  V.session = s1;
  V.showScreen('screen-game');
  V.render();
  V.runAction({ type: 'draw', choice: 'deck' });
  V.runAction({ type: 'endTurn', discards: [] });
  check(V.session.state.current === 1, 'ターン終了で CPU ターンになった');
  await sleep(150); // 開始待ち（650ms）が来る前に開く
  el('menu-open').click();
  check(V.pauseMenuOpen === true, 'CPU開始待ちの間にシートが開く');
  await sleep(1100);
  // 恒久対策後の開始待ちは「管理オブジェクトはあるが planning の
  // まま進んでいない」状態（旧方式の cpuTurnDeferred は廃止）
  var jobAtWait = V._getCpuJob && V._getCpuJob();
  check(!!jobAtWait && jobAtWait.stage === 'planning' &&
    V.session.state.current === 1,
    'シート表示中は CPU ターンが始まらない（ポンプが見送る）');
  el('pause-resume').click();
  await waitFor(function () {
    var j = V._getCpuJob && V._getCpuJob();
    return (!!j && j.stage === 'playback') ||
      (V.session && V.session.state.current === 0);
  }, 5000, 'シートを閉じたら CPU ターンが始まる');
  // 再生の途中で開く
  await waitFor(function () {
    var j = V._getCpuJob && V._getCpuJob();
    return !!j && j.stage === 'playback';
  }, 5000, '段階再生が始まっている');
  el('menu-open').click();
  var jobAtPause = V._getCpuJob && V._getCpuJob();
  check(!!jobAtPause && V.pauseMenuOpen === true, '再生中に開くと一時停止する');
  var idxAtPause = jobAtPause ? jobAtPause.index : -1;
  var logAtPause = V.session.state.log.length;
  await sleep(1300);
  check(V._getCpuJob() === jobAtPause && !!jobAtPause &&
    jobAtPause.index === idxAtPause &&
    V.session.state.log.length === logAtPause,
    '一時停止中はステップが進まない');
  el('pause-resume').click();
  await waitFor(function () {
    return V.session && V.session.state.current === 0 && V.session.state.phase === 'draw';
  }, 9000, '閉じたら再生が再開して CPU ターンが終わる');
  stopCpu(w);

  // ===== 6. 確認つきでホームに戻る =====
  console.log('■ ホームへの離脱');
  var s2 = playerFirstSession(w);
  check(!!s2, 'プレイヤー先手のセッションを用意できた');
  V.session = s2;
  V.showScreen('screen-game');
  V.render();
  el('menu-open').click();
  el('pause-quit').click();
  el('pause-quit-yes').click();
  check(V.session === null, '「やめる」でセッションが破棄される');
  check(d.body.getAttribute('data-screen') === 'screen-home', 'ホーム画面に戻る');
  check(V.pauseMenuOpen === false && !el('pause-sheet').classList.contains('open'),
    'シートが閉じている');
  check(V.busy === false, '入力ロックが残っていない');
  // 破棄後に新しい対戦が始められること（状態が毒されていないこと）
  el('home-battle').click();
  el('setup-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  check(!!V.session && d.body.getAttribute('data-screen') === 'screen-game',
    '離脱後も新しい対戦が始められる');
  stopCpu(w);

  console.log(failures.length ? ('\n失敗 ' + failures.length + ' 件') : '\n全項目 OK');
  process.exit(failures.length ? 1 : 0);
})().catch(function (e) {
  console.error('テスト実行中に例外:', e);
  process.exit(1);
});
