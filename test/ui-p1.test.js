// P1「操作安定化」の DOM 回帰テスト（jsdom）。
// 実行：node test/ui-p1.test.js
//
// 検証対象（GPT F-04 の項目を jsdom で再現できる範囲で）：
//  A. ドロー直後／演出復帰タイマー相当の再描画がドラッグ中に来ても
//     ドラッグが死なない（F-01。リスナーは document＋固定レイヤー、
//     対象は物理カードID。再描画で要素が差し替わっても継続できる）
//  B. ドロップ領域がドラッグ中だけ広く表示される（F-02：中央ゾーン
//     基準で縦は画面の約32%）。領域外＝キャンセル、手札側もキャンセル
//  C. pointercancel でドラッグ状態が必ず解除され、再ドラッグできる
//  D. 16枚の手札（2段ラック）からでもドラッグできる
//  E. 開示型カード効果の発動確認ゲート（F-03）：確認省略ONでも、
//     開示クエリの前に「効果を使用しますか？」が出る。ゲートでの
//     キャンセルでは状態（手札・山札・乱数・消費）が変わらない。
//     ゲート通過後の開示クエリにはキャンセルが出ない（Q-21維持）
//  F. 明示的な確定（ドックのボタン）を経た場合はゲートが出ない
//  G. 非開示・無クエリの効果ではゲートが出ず即解決する
//  H. 覗き見系（クエリ無し開示）は実行前に発動確認が出る
//  I. スペシャル（開示型／覗き見系）でも同じゲートが働く
//  J. 効果モードで選択中カードを再タップしても即発動しない
//     （選択解除になる。確定はドックのボタンだけ）
//
// 実機でしか確認できない項目（画面回転時の実挙動、iOS の長押し
// コールアウト等）は対象外。回転・タブ切替は resize/blur/
// visibilitychange での cancelDrag 呼び出しをコードで担保する。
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

async function makeDom(innerWidth, innerHeight) {
  var dom = new JSDOM(html, {
    url: 'file://' + WEB + '/index.html',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  var w = dom.window;
  Object.defineProperty(w, 'innerWidth', { value: innerWidth, configurable: true });
  if (innerHeight) {
    Object.defineProperty(w, 'innerHeight', { value: innerHeight, configurable: true });
  }
  await new Promise(function (res) {
    if (w.document.readyState === 'complete') res();
    else w.addEventListener('load', res);
  });
  await sleep(300);
  return dom;
}
function click(w, elm) {
  elm.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
}
function ptrEl(w, elm, type, x, y) {
  elm.dispatchEvent(new w.MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0
  }));
}
// document へ直接 dispatch する（実ブラウザでキャプチャ先や要素差し
// 替え後にイベントが届く先は document 側になる、という F-01 の前提）
function ptrDoc(w, type, x, y) {
  w.document.dispatchEvent(new w.MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0
  }));
}
function btnByText(root, text) {
  return Array.prototype.slice.call(root.querySelectorAll('button'))
    .filter(function (b) { return b.textContent.indexOf(text) >= 0; })[0] || null;
}
function startSession(w, opts) {
  var V = w.AgariView;
  var UI = w.AgariUI;
  V.session = UI.createSession(opts);
  if (opts.mode === 'advanced') {
    UI.chooseSpecials(V.session, w.Agari.specials.all.slice(0, 5).map(function (s) { return s.id; }));
  }
  UI.startMatch(V.session);
  V.showScreen('screen-game');
  V.render();
  return V;
}
function findMyTurnSession(w, opts) {
  for (var seed = 1; seed <= 80; seed++) {
    var V = startSession(w, Object.assign({}, opts, { seed: seed }));
    var st = V.session.state;
    if (st.current === 0 && st.phase === 'draw') return V;
  }
  return null;
}
async function drawToAction(w) {
  var d = w.document;
  click(w, btnByText(d.getElementById('action-bar'), '山札から引く'));
  await sleep(50);
}
// 中央ゾーンの矩形を実機相当（390×844 のうち y 210〜390）に差し替える
function stubZoneRect(w) {
  var zone = w.document.getElementById('drop-zone');
  zone.getBoundingClientRect = function () {
    return { left: 10, top: 210, right: 380, bottom: 390,
             width: 370, height: 180, x: 10, y: 210 };
  };
}
// 状態の要約（開示前キャンセルで「変わっていない」ことの照合用）
function snapState(st) {
  return JSON.stringify({
    hand: st.players[0].hand,
    deck: st.deck,
    discard: st.discardPile,
    rng: st.rng,
    ce: st.turnState ? st.turnState.cardEffectsUsed : null,
    spUsed: st.players[0].specials.map(function (s) { return s.used; })
  });
}
async function answerModal(w) {
  var d = w.document;
  for (var i = 0; i < 12; i++) {
    if (d.getElementById('modal-backdrop').hidden) return;
    var confirm = Array.prototype.slice.call(
      d.getElementById('modal-actions').querySelectorAll('button'))
      .filter(function (b) { return b.textContent.indexOf('決定') >= 0 && !b.disabled; })[0];
    if (confirm) { click(w, confirm); await sleep(40); continue; }
    var card = d.getElementById('modal-body').querySelector('.card');
    if (card) { click(w, card); await sleep(40); continue; }
    var rowBtn = d.getElementById('modal-body').querySelector('.row button');
    if (rowBtn) { click(w, rowBtn); await sleep(40); continue; }
    await sleep(40);
  }
}
function modalTitle(w) {
  return w.document.getElementById('modal-title').textContent;
}
function modalActionBtn(w, text) {
  return btnByText(w.document.getElementById('modal-actions'), text);
}

(async function () {
  // ===== A〜D：ドラッグの構造（F-01 / F-02） =====
  console.log('=== シナリオA：ドラッグ中の再描画耐性・ドロップ領域・再ドラッグ ===');
  {
    var dom = await makeDom(390, 844);
    var w = dom.window, d = w.document;
    var V = null, st = null, effectId = null;
    for (var s = 1; s <= 120 && !V; s++) {
      var cand = startSession(w, {
        mode: 'simple', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: s
      });
      var cst = cand.session.state;
      if (cst.current !== 0 || cst.phase !== 'draw') continue;
      await drawToAction(w);
      if (cst.phase !== 'action') continue;
      var declared = {};
      w.Agari.game.listLegalDeclarations(cst, 0).forEach(function (c) {
        c.cardIds.forEach(function (id) { declared[id] = true; });
      });
      var usable = cst.players[0].hand.filter(function (id) {
        return !declared[id] && w.AgariUI.cardEffectUsable(cst, 0, id);
      });
      if (usable.length) { V = cand; st = cst; effectId = usable[0]; }
    }
    check(!!V, 'A: 効果に使えるカードのある局面を用意できる');
    if (V) {
      stubZoneRect(w);
      var cardElA = d.querySelector('#my-hand .card[data-iid="' + effectId + '"]');
      check(!!cardElA, 'A: 対象カードが描画される');
      // ドラッグ開始（move は document 側へ＝キャプチャ前提の配送）
      ptrEl(w, cardElA, 'pointerdown', 100, 600);
      ptrDoc(w, 'pointermove', 140, 540);
      check(!!V.dragState && V.dragState.active, 'A: 閾値を超えるとドラッグ開始');
      check(!!d.querySelector('#drag-layer .drag-ghost'),
        'A: ゴーストは固定レイヤー（#drag-layer）に出る');
      var area = d.getElementById('drop-area');
      check(area.hidden === false, 'F-02: ドラッグ中はドロップ領域が表示される');
      // 領域の寸法：縦は画面 844 の約32%＝270px、ゾーン中央（300）基準
      check(area.style.height === '270px' && area.style.top === '165px',
        'F-02: 領域は縦270px（画面の約32%）でゾーン中心に広がる, got ' +
        area.style.height + '/' + area.style.top);
      check(area.style.width === '378px',
        'F-02: 領域は横ほぼ全幅（378px）, got ' + area.style.width);
      // 演出復帰タイマー相当：ドラッグ中に render() が走る
      V.render();
      check(d.contains(cardElA) === false,
        'A: 再描画で元のカード要素は差し替わる（前提条件の再現）');
      check(!!V.dragState, 'A: 再描画後もドラッグ状態が残留しない（継続中）');
      check(!!d.querySelector('#drag-layer .drag-ghost'),
        'A: 再描画後もゴーストが残る');
      // 領域内で離す → 選択シート（確認省略OFF・行動1つ）
      ptrDoc(w, 'pointermove', 195, 300);
      ptrDoc(w, 'pointerup', 195, 300);
      check(V.dragState === null, 'A: ドロップでドラッグ状態が解除される');
      check(!d.querySelector('#drag-layer .drag-ghost'), 'A: ゴーストが消える');
      check(d.getElementById('drop-area').hidden === true, 'F-02: 領域表示が消える');
      check(d.getElementById('modal-backdrop').hidden === false,
        'A: ドロップで選択シートが出る（旧欠陥ではここで詰まった）');
      // シートで戻す → 消費しない
      click(w, modalActionBtn(w, '手札に戻す'));
      await sleep(40);
      check(st.turnState.cardEffectsUsed === 0 &&
        st.players[0].hand.indexOf(effectId) >= 0,
        'A: シートで戻すと消費しない');
      // 再ドラッグ → 今度は使う
      var cardElA2 = d.querySelector('#my-hand .card[data-iid="' + effectId + '"]');
      ptrEl(w, cardElA2, 'pointerdown', 100, 600);
      ptrDoc(w, 'pointermove', 150, 520);
      ptrDoc(w, 'pointerup', 195, 300);
      check(d.getElementById('modal-backdrop').hidden === false,
        'A: キャンセル後も再ドラッグできる');
      var rowBtn = d.getElementById('modal-body').querySelector('.row button');
      check(!!rowBtn, 'A: 選択シートに行動ボタンがある');
      if (rowBtn) { click(w, rowBtn); await answerModal(w); await sleep(60); }
      check(st.turnState.cardEffectsUsed === 1,
        'A: 再ドラッグ→ドロップで効果が使われる');

      // 領域外（相手側）で離す → キャンセル
      var other = st.players[0].hand.filter(function (id) {
        return id !== effectId;
      })[0];
      var otherEl = d.querySelector('#my-hand .card[data-iid="' + other + '"]');
      var handLen = st.players[0].hand.length;
      ptrEl(w, otherEl, 'pointerdown', 100, 600);
      ptrDoc(w, 'pointermove', 150, 400);
      ptrDoc(w, 'pointerup', 195, 60); // 領域の上（相手側）
      await sleep(30);
      check(V.dragState === null && st.players[0].hand.length === handLen,
        'F-02: 領域外で離すとキャンセルされ消費しない');
      // 手札側（下）で離す → キャンセル
      var otherEl2 = d.querySelector('#my-hand .card[data-iid="' + other + '"]');
      ptrEl(w, otherEl2, 'pointerdown', 100, 600);
      ptrDoc(w, 'pointermove', 150, 500);
      ptrDoc(w, 'pointerup', 195, 760); // 手札のほう
      await sleep(30);
      check(V.dragState === null && st.players[0].hand.length === handLen,
        'F-02: 手札側に戻して離してもキャンセル');

      // pointercancel で必ず解除され、その後もドラッグできる
      var otherEl3 = d.querySelector('#my-hand .card[data-iid="' + other + '"]');
      ptrEl(w, otherEl3, 'pointerdown', 100, 600);
      ptrDoc(w, 'pointermove', 150, 500);
      check(!!V.dragState && V.dragState.active, 'C: ドラッグ中');
      ptrDoc(w, 'pointercancel', 150, 480);
      check(V.dragState === null && !d.querySelector('#drag-layer .drag-ghost'),
        'C: pointercancel で状態とゴーストが解除される');
      var otherEl4 = d.querySelector('#my-hand .card[data-iid="' + other + '"]');
      ptrEl(w, otherEl4, 'pointerdown', 100, 600);
      ptrDoc(w, 'pointermove', 150, 500);
      check(!!V.dragState && V.dragState.active, 'C: キャンセル後も再ドラッグできる');
      ptrDoc(w, 'pointerup', 195, 760);
      check(V.dragState === null, 'C: 再ドラッグも正常に終わる');
    }
    dom.window.close();
  }

  // ===== D：16枚手札からのドラッグ =====
  console.log('=== シナリオD：16枚手札からのドラッグ ===');
  {
    var domD = await makeDom(390, 844);
    var wD = domD.window, dD = wD.document;
    var VD = findMyTurnSession(wD, {
      mode: 'simple', deckId: 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal'
    });
    check(!!VD, 'D: セッションを用意できる');
    if (VD) {
      var stD = VD.session.state;
      await drawToAction(wD);
      while (stD.players[0].hand.length < 16) {
        stD.players[0].hand.push(stD.deck.pop());
      }
      VD.render();
      stubZoneRect(wD);
      var cardsD = dD.querySelectorAll('#my-hand .card');
      check(cardsD.length === 16, 'D: 手札16枚が描画される, got ' + cardsD.length);
      var lastEl = cardsD[cardsD.length - 1];
      ptrEl(wD, lastEl, 'pointerdown', 100, 700);
      ptrDoc(wD, 'pointermove', 150, 560);
      check(!!VD.dragState && VD.dragState.active, 'D: 2段目（最後尾）のカードでもドラッグ開始');
      ptrDoc(wD, 'pointerup', 195, 300);
      await sleep(40);
      check(VD.dragState === null, 'D: ドロップ処理まで完了する（詰まらない）');
      // 行動があればシート、無ければ通知。どちらでもモーダルは閉じられる
      if (!dD.getElementById('modal-backdrop').hidden) {
        var back = modalActionBtn(wD, '手札に戻す');
        if (back) { click(wD, back); await sleep(30); }
        else await answerModal(wD);
      }
      check(VD.currentRunner === null, 'D: 実行中ランナーが残らない');
    }
    domD.window.close();
  }

  // ===== E〜G：カード効果の発動確認ゲート =====
  // takeFromTop（山札の上から選ぶ＝最初のクエリが開示型）のカードを
  // 上級版デッキ1で探す
  async function findDisclosingCard(w) {
    for (var s = 1; s <= 300; s++) {
      var V = startSession(w, {
        mode: 'advanced', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: s
      });
      var st = V.session.state;
      if (st.current !== 0 || st.phase !== 'draw') continue;
      await drawToAction(w);
      if (st.phase !== 'action') continue;
      var found = null;
      st.players[0].hand.forEach(function (id) {
        if (found) return;
        if (!w.AgariUI.cardEffectUsable(st, 0, id)) return;
        var eff = w.Agari.game.cardEffectFor(st, st.cards[id]);
        if (eff && eff.type === 'takeFromTop') found = id;
      });
      if (found) return { V: V, st: st, id: found };
    }
    return null;
  }

  console.log('=== シナリオE：開示型効果のゲート（確認省略ON） ===');
  {
    var domE = await makeDom(390, 844);
    var wE = domE.window, dE = wE.document;
    var fE = await findDisclosingCard(wE);
    check(!!fE, 'E: takeFromTop のカードがある局面を用意できる');
    if (fE) {
      var VE = fE.V, stE = fE.st;
      VE.settings.skipConfirm = true;
      var before = snapState(stE);
      click(wE, btnByText(dE.getElementById('action-bar'), 'カード効果を使う'));
      check(VE.pickMode === 'effect', 'E: 効果モードに入る');
      click(wE, dE.querySelector('#my-hand .card[data-iid="' + fE.id + '"]'));
      await sleep(40);
      check(dE.getElementById('modal-backdrop').hidden === false &&
        modalTitle(wE) === '効果を使用しますか？',
        'E: 開示の前に発動確認が出る（クエリはまだ出ていない）, got ' + modalTitle(wE));
      check(snapState(stE) === before && stE.turnState.cardEffectsUsed === 0,
        'E: ゲート表示時点では状態が変わっていない');
      // ゲートでやめる → 状態不変のまま取り消せる（F-04）
      click(wE, modalActionBtn(wE, 'やめる'));
      await sleep(40);
      check(dE.getElementById('modal-backdrop').hidden === true,
        'E: ゲートでやめるとモーダルが閉じる');
      check(snapState(stE) === before && VE.currentRunner === null,
        'E: 開示前キャンセルで手札・山札・乱数が変わらない');
      // もう一度 → ゲート通過 → 開示クエリ（キャンセル無し＝Q-21維持）
      click(wE, btnByText(dE.getElementById('action-bar'), 'カード効果を使う'));
      click(wE, dE.querySelector('#my-hand .card[data-iid="' + fE.id + '"]'));
      await sleep(40);
      check(modalTitle(wE) === '効果を使用しますか？', 'E: 再実行でもゲートが出る');
      click(wE, modalActionBtn(wE, '効果を使う'));
      await sleep(40);
      check(modalTitle(wE).indexOf('山札の上から取るカード') >= 0,
        'E: ゲート通過後に開示クエリが出る, got ' + modalTitle(wE));
      check(!modalActionBtn(wE, 'やめる（取り消す）'),
        'E: 開示クエリにはキャンセルが出ない（Q-21維持）');
      await answerModal(wE);
      await sleep(60);
      check(stE.turnState.cardEffectsUsed === 1, 'E: 回答すると効果が解決する');
    }
    domE.window.close();
  }

  console.log('=== シナリオF：明示的な確定ではゲートが出ない（確認省略OFF＋ドック） ===');
  {
    var domF = await makeDom(390, 844);
    var wF = domF.window, dF = wF.document;
    var fF = await findDisclosingCard(wF);
    check(!!fF, 'F: 局面を用意できる');
    if (fF) {
      var VF = fF.V, stF = fF.st;
      click(wF, btnByText(dF.getElementById('action-bar'), 'カード効果を使う'));
      click(wF, dF.querySelector('#my-hand .card[data-iid="' + fF.id + '"]'));
      await sleep(30);
      check(VF.effectPickId === fF.id && stF.turnState.cardEffectsUsed === 0,
        'F: 1タップ目は選択だけ（消費しない）');
      click(wF, btnByText(dF.getElementById('action-bar'), 'この効果を使う'));
      await sleep(40);
      check(modalTitle(wF).indexOf('山札の上から取るカード') >= 0,
        'F: ドック確定ではゲートを経ず直接クエリが出る, got ' + modalTitle(wF));
      await answerModal(wF);
      await sleep(60);
      check(stF.turnState.cardEffectsUsed === 1, 'F: 効果が解決する');
    }
    domF.window.close();
  }

  console.log('=== シナリオG：非開示の効果ではゲートが出ない／シナリオJ：再タップ ===');
  {
    var domG = await makeDom(390, 844);
    var wG = domG.window, dG = wG.document;
    var SAFE = ['draw', 'shield', 'points', 'scoreAdd', 'nextDrawPlus',
      'drawNoDeclare', 'barrier', 'infoBlock', 'standIn'];
    var VG = null, stG = null, safeId = null;
    for (var sG = 1; sG <= 300 && !VG; sG++) {
      var cG = startSession(wG, {
        mode: 'advanced', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: sG
      });
      var csG = cG.session.state;
      if (csG.current !== 0 || csG.phase !== 'draw') continue;
      await drawToAction(wG);
      if (csG.phase !== 'action') continue;
      var fG = null;
      csG.players[0].hand.forEach(function (id) {
        if (fG) return;
        if (!wG.AgariUI.cardEffectUsable(csG, 0, id)) return;
        var eff = wG.Agari.game.cardEffectFor(csG, csG.cards[id]);
        if (eff && SAFE.indexOf(eff.type) >= 0) fG = id;
      });
      if (fG) { VG = cG; stG = csG; safeId = fG; }
    }
    check(!!VG, 'G/J: 非開示の効果カードがある局面を用意できる');
    if (VG) {
      // J：再タップで即発動しない（選択解除になる）
      click(wG, btnByText(dG.getElementById('action-bar'), 'カード効果を使う'));
      click(wG, dG.querySelector('#my-hand .card[data-iid="' + safeId + '"]'));
      check(VG.effectPickId === safeId && stG.turnState.cardEffectsUsed === 0,
        'J: 1タップで選択される');
      click(wG, dG.querySelector('#my-hand .card[data-iid="' + safeId + '"]'));
      await sleep(30);
      check(stG.turnState.cardEffectsUsed === 0 &&
        stG.players[0].hand.indexOf(safeId) >= 0,
        'J: 選択中カードの再タップでは発動しない');
      check(VG.effectPickId === null && VG.pickMode === 'effect',
        'J: 再タップは選択解除（効果モードは続く）');
      click(wG, btnByText(dG.getElementById('action-bar'), 'やめる'));
      // G：確認省略ONではゲート無しで即解決
      VG.settings.skipConfirm = true;
      click(wG, btnByText(dG.getElementById('action-bar'), 'カード効果を使う'));
      click(wG, dG.querySelector('#my-hand .card[data-iid="' + safeId + '"]'));
      await sleep(80);
      check(dG.getElementById('modal-backdrop').hidden === true,
        'G: 非開示の効果ではモーダル（ゲート）が出ない');
      check(stG.turnState.cardEffectsUsed === 1, 'G: そのまま解決する');
    }
    domG.window.close();
  }

  console.log('=== シナリオH：覗き見系カード効果の事前確認 ===');
  {
    var domH = await makeDom(390, 844);
    var wH = domH.window, dH = wH.document;
    var PEEK = ['peekDeck', 'peekOpponent', 'peekOpponentHand'];
    var VH = null, stH = null, peekId = null;
    for (var sH = 1; sH <= 300 && !VH; sH++) {
      var cH = startSession(wH, {
        mode: 'advanced', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: sH
      });
      var csH = cH.session.state;
      if (csH.current !== 0 || csH.phase !== 'draw') continue;
      await drawToAction(wH);
      if (csH.phase !== 'action') continue;
      var fH = null;
      csH.players[0].hand.forEach(function (id) {
        if (fH) return;
        if (!wH.AgariUI.cardEffectUsable(csH, 0, id)) return;
        var eff = wH.Agari.game.cardEffectFor(csH, csH.cards[id]);
        if (eff && PEEK.indexOf(eff.type) >= 0) fH = id;
      });
      if (fH) { VH = cH; stH = csH; peekId = fH; }
    }
    check(!!VH, 'H: 覗き見系のカードがある局面を用意できる');
    if (VH) {
      var beforeH = snapState(stH);
      VH.settings.skipConfirm = true;
      click(wH, btnByText(dH.getElementById('action-bar'), 'カード効果を使う'));
      click(wH, dH.querySelector('#my-hand .card[data-iid="' + peekId + '"]'));
      await sleep(40);
      check(modalTitle(wH) === '効果を使用しますか？' &&
        stH.turnState.cardEffectsUsed === 0 &&
        stH.players[0].hand.indexOf(peekId) >= 0,
        'H: 覗き見系は実行前に発動確認が出て、まだ消費していない');
      click(wH, modalActionBtn(wH, 'やめる'));
      await sleep(30);
      check(snapState(stH) === beforeH, 'H: やめると状態が変わらない');
      click(wH, btnByText(dH.getElementById('action-bar'), 'カード効果を使う'));
      click(wH, dH.querySelector('#my-hand .card[data-iid="' + peekId + '"]'));
      await sleep(30);
      click(wH, modalActionBtn(wH, '効果を使う'));
      await sleep(60);
      check(stH.turnState.cardEffectsUsed === 1 &&
        dH.getElementById('modal-backdrop').hidden === true,
        'H: 確認するとそのまま解決する（クエリ無し）');
    }
    domH.window.close();
  }

  // ===== I：スペシャルのゲート =====
  console.log('=== シナリオI：スペシャルの発動確認（開示型／覗き見系） ===');
  {
    var domI = await makeDom(390, 844);
    var wI = domI.window, dI = wI.document;
    var VI = findMyTurnSession(wI, {
      mode: 'simple', deckId: 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal'
    });
    check(!!VI, 'I: セッションを用意できる');
    if (VI) {
      var stI = VI.session.state;
      VI.settings.skipConfirm = true;
      // 開示型スペシャル（虫めがね＝takeFromTop）を棚に置く
      stI.players[0].specials = [{ id: 'mushimegane', used: false }];
      VI.render();
      await drawToAction(wI);
      var chipI = dI.querySelector('#my-specials .special-chip');
      check(!!chipI, 'I: スペシャルチップが描画される');
      var beforeI = snapState(stI);
      click(wI, chipI);
      await sleep(40);
      check(modalTitle(wI) === '効果を使用しますか？' &&
        stI.players[0].specials[0].used === false,
        'I: 開示型スペシャルはチップの1タップで使われず、発動確認が出る');
      click(wI, modalActionBtn(wI, 'やめる'));
      await sleep(30);
      check(snapState(stI) === beforeI, 'I: やめると状態が変わらない');
      click(wI, dI.querySelector('#my-specials .special-chip'));
      await sleep(30);
      click(wI, modalActionBtn(wI, '効果を使う'));
      await sleep(40);
      check(modalTitle(wI).indexOf('山札の上から取るカード') >= 0,
        'I: ゲート通過後に開示クエリが出る');
      var qCard = dI.getElementById('modal-body').querySelector('.card');
      if (qCard) click(wI, qCard);
      await sleep(60);
      check(stI.players[0].specials[0].used === true, 'I: 回答するとスペシャルが使われる');

      // 覗き見系スペシャル（のぞきメガネ＝peekDeck）は事前確認になる。
      // 効果枠はターンごとに1回のため、次の自分のターンで試す
      stI.players[0].specials = [{ id: 'nozoki', used: false }];
      VI.render();
      // ターンを終えて CPU を回し、自分のドローまで進める
      var guard = 0;
      while (guard++ < 120) {
        var cur = VI.session.state;
        // 再生の最終ステップ確定直後は、局面が戻っていても busy の
        // 解除と再描画がまだの窓があるため、busy も条件に入れる
        if (cur.current === 0 && cur.phase === 'draw' && !VI.busy) break;
        if (VI.busy) { ptrDoc(wI, 'pointerdown', 10, 10); await sleep(100); continue; }
        if (cur.current === 0 && cur.phase === 'action') {
          var etb = dI.getElementById('end-turn-btn');
          if (etb && !etb.disabled) click(wI, etb);
          await sleep(60);
          continue;
        }
        await sleep(100);
      }
      var stI2 = VI.session.state;
      check(stI2.current === 0 && stI2.phase === 'draw', 'I: 次の自分のターンに戻る');
      await drawToAction(wI);
      var chipI2 = dI.querySelector('#my-specials .special-chip');
      click(wI, chipI2);
      await sleep(40);
      check(modalTitle(wI) === '効果を使用しますか？' &&
        stI2.players[0].specials[0].used === false,
        'I: 覗き見系スペシャルも実行前に発動確認が出る');
      click(wI, modalActionBtn(wI, '効果を使う'));
      await sleep(60);
      check(stI2.players[0].specials[0].used === true,
        'I: 確認するとスペシャルが使われる');
    }
    domI.window.close();
  }

  console.log('=== result ===');
  if (failures.length) {
    console.log('FAILURES (' + failures.length + '):');
    failures.forEach(function (f) { console.log(' - ' + f); });
    process.exit(1);
  }
  console.log('all P1 DOM checks OK');
  process.exit(0);
})().catch(function (e) {
  console.error('P1テスト異常: ' + (e && e.stack || e));
  process.exit(2);
});
