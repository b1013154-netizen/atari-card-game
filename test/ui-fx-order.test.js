// UI再構築 修正第2ラウンドの回帰テスト（jsdom）。
// 実行：node test/ui-fx-order.test.js
//
// 第1ラウンドの検証は getBoundingClientRect をモックしなかったため、
// 完成演出の分離再生（前半A→質問→後半B）が「矩形なしフォールバック」
// でしか通っておらず、実ブラウザで順序が崩れたのを見抜けなかった。
// 本テストは矩形モックで実ブラウザ相当の経路を通し、実際のボタン
// クリック（宣言ボタン→モーダルのカード選択→決定／やめる）で駆動する。
//
// jsdom が見つからない環境ではスキップして正常終了する
// （ui-dom-hfixes.test.js と同じ読み込み方式）。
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
  // 実ブラウザ相当：全要素に非ゼロの矩形を返す（第1ラウンド検証との
  // 決定的な差。矩形が無いと演出系はフォールバック経路に入る）
  var counter = 0;
  w.Element.prototype.getBoundingClientRect = function () {
    counter++;
    var x = 40 + (counter % 7) * 30, y = 60 + (counter % 5) * 40;
    return { left: x, top: y, width: 120, height: 90, right: x + 120, bottom: y + 90, x: x, y: y };
  };
  return dom;
}
function tap(w, elm) {
  elm.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  elm.dispatchEvent(new w.PointerEvent('pointerup', { bubbles: true, cancelable: true }));
  elm.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
}
function btnByText(root, text) {
  return Array.prototype.slice.call(root.querySelectorAll('button')).filter(function (b) {
    return b.textContent.indexOf(text) >= 0 && !b.disabled;
  })[0] || null;
}
// 自分のドローフェーズから始まるセッションを用意し、指定カードを手札へ
function setupDeclareScene(w, opts) {
  var V = w.AgariView, UI = w.AgariUI;
  var st = null;
  for (var seed = 1; seed <= 60 && !st; seed++) {
    V.session = UI.createSession({
      mode: 'simple', deckId: 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal', seed: seed,
      mainline: !!(opts && opts.mainline)
    });
    UI.startMatch(V.session);
    if (V.session.state.current === 0 && V.session.state.phase === 'draw') st = V.session.state;
  }
  if (!st) return null;
  function takeByName(name) {
    var zones = [st.deck, st.discardPile, st.players[0].hand, st.players[1].hand];
    for (var z = 0; z < zones.length; z++) {
      for (var i = 0; i < zones[z].length; i++) {
        if (st.cards[zones[z][i]] === name) return zones[z].splice(i, 1)[0];
      }
    }
    return null;
  }
  (opts && opts.inject || []).forEach(function (nm) {
    var id = takeByName(nm);
    if (id == null) throw new Error('inject できない: ' + nm);
    st.players[0].hand.push(id);
  });
  V.showScreen('screen-game');
  V.render();
  return { V: V, UI: UI, st: st, takeByName: takeByName };
}

(async function () {
  // ===== シナリオ1：完成効果つき宣言の演出順序（前半A→質問→後半B） =====
  console.log('=== シナリオ1：筆記用具の宣言（A→質問→B の順序） ===');
  {
    var dom1 = await makeDom();
    var w1 = dom1.window, d1 = w1.document;
    var sc1 = setupDeclareScene(w1, { inject: ['鉛筆', '消しゴム', '傘'] });
    check(!!sc1, 'シーンを用意できる');
    tap(w1, btnByText(d1, '山札から引く'));
    await sleep(600);
    check(sc1.st.phase === 'action', 'ドローして行動フェーズに入る');

    // 遷移の観察（ゴースト／ステージ／モーダルの時刻つき記録）
    var t0 = Date.now();
    var seen = { ghost: 0, stageAt: 0, modalAt: 0 };
    var watcher = setInterval(function () {
      var g = d1.querySelectorAll('#fx-layer .fx-ghost').length;
      if (g > seen.ghost) seen.ghost = g;
      var stage = d1.getElementById('field-stage');
      if (!seen.stageAt && stage && !stage.hidden) seen.stageAt = Date.now() - t0;
      var modal = d1.getElementById('modal-backdrop');
      if (!seen.modalAt && modal && !modal.hidden) seen.modalAt = Date.now() - t0;
    }, 15);

    tap(w1, btnByText(d1.getElementById('declare-bar'), '筆記用具'));
    await sleep(1500);
    clearInterval(watcher);
    check(seen.ghost >= 2, '質問が出る前に前半Aのゴーストが場に出る（実経路）');
    check(seen.stageAt > 0 && seen.modalAt > 0 && seen.stageAt < seen.modalAt,
      'ステージ（役名）がモーダルより先に表示される');
    check(seen.modalAt - seen.stageAt >= 250,
      'モーダルは②の表示が読める保持時間をおいてから出る（差 ' +
        (seen.modalAt - seen.stageAt) + 'ms）');
    var modal1 = d1.getElementById('modal-backdrop');
    check(modal1 && !modal1.hidden &&
      d1.getElementById('modal-title').textContent.indexOf('捨てるカード') >= 0,
      '完成効果の質問モーダルが出ている');

    // 質問待ちの間に document へ pointerdown しても待機中ゴーストは消えない
    d1.dispatchEvent(new w1.PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    await sleep(80);
    check(d1.querySelectorAll('#fx-layer .fx-ghost').length >= 2,
      '質問待ち中のタップで待機中ゴーストが消えない（スキップ保護）');

    // 回答する（カード選択→決定）
    var pickCard = d1.querySelector('#modal-body .card');
    tap(w1, pickCard);
    await sleep(150);
    tap(w1, btnByText(d1.getElementById('modal-actions'), '決定'));
    await sleep(2200);
    check(sc1.st.players[0].completed.some(function (r) { return r.patternId === 'stationery'; }),
      '回答後に完成が記録される');
    check(d1.querySelectorAll('#fx-layer .fx-ghost').length === 0,
      '後半Bが再生され、ゴーストが片付く');
    check(d1.getElementById('field-stage').hidden, 'ステージが閉じる');
    dom1.window.close();
  }

  // ===== シナリオ2：質問をやめたら宣言ごと巻き戻る =====
  console.log('=== シナリオ2：完成効果の質問をキャンセル（巻き戻し） ===');
  {
    var dom2 = await makeDom();
    var w2 = dom2.window, d2 = w2.document;
    var sc2 = setupDeclareScene(w2, { inject: ['鉛筆', '消しゴム', '傘'] });
    tap(w2, btnByText(d2, '山札から引く'));
    await sleep(600);
    var handBefore = sc2.st.players[0].hand.length;
    tap(w2, btnByText(d2.getElementById('declare-bar'), '筆記用具'));
    await sleep(1300);
    var cancelBtn = btnByText(d2.getElementById('modal-actions'), 'やめる');
    check(!!cancelBtn, '開示しない質問には「やめる」が出る（Q-21 の裏側）');
    tap(w2, cancelBtn);
    await sleep(400);
    check(sc2.st.players[0].completed.length === 0, 'キャンセルで完成は記録されない');
    check(sc2.st.players[0].hand.length === handBefore, '手札が宣言前の枚数に戻る');
    check(d2.querySelectorAll('#fx-layer .fx-ghost').length === 0,
      '前半Aのゴーストが巻き戻しで消える');
    check(d2.getElementById('field-stage').hidden, 'ステージが巻き戻しで閉じる');
    dom2.window.close();
  }

  // ===== シナリオ3：rackLayout の上限超過時圧縮 =====
  console.log('=== シナリオ3：手札ラック（上限以下は設計寸法・超過時のみ圧縮） ===');
  {
    var dom3 = await makeDom();
    var V3 = dom3.window.AgariView;
    var at16 = V3.rackLayout(860, 16, true, false);
    check(at16.cardH === 70 && at16.rows.join('+') === '8+8',
      '上限時（16枚・広幅）は設計寸法 50×70 のまま');
    var at18 = V3.rackLayout(860, 18, true, true);
    check(at18.cardH <= 64 && at18.rows.join('+') === '9+9',
      '上限超過時（18枚・広幅）は 46×64 上限に圧縮される');
    check(2 * at18.cardH + 4 + 8 + 2 <= 156 - 10,
      '超過時の内容高が G 区画に余白つきで収まる（' + (2 * at18.cardH + 14) + 'px）');
    var at18n = V3.rackLayout(370, 18, false, true);
    check(at18n.rows.reduce(function (a, b) { return a + b; }, 0) === 18 &&
      at18n.cardH <= 64, '狭幅の超過時も段構成と圧縮が保たれる');
    var at7 = V3.rackLayout(370, 7, false, false);
    check(at7.fan === true && at7.cardH === 104, '1段ファン（7枚以下）は不変');
    dom3.window.close();
  }

  // ===== シナリオ4：市場カード名の段階縮小（市場専用閾値） =====
  console.log('=== シナリオ4：市場名の nl クラス（5文字〜／7文字〜） ===');
  {
    var dom4 = await makeDom();
    var w4 = dom4.window, d4 = w4.document;
    var sc4 = setupDeclareScene(w4, { mainline: true, inject: [] });
    check(!!sc4 && !!sc4.st.market, '本線（市場あり）セッションを用意できる');
    var mIds = ['じゃがいも', 'ボウリング球', 'ボウリングピン'].map(function (nm) {
      return sc4.takeByName(nm);
    });
    check(mIds.every(function (id) { return id != null; }), '市場の検証カードを仕込める');
    sc4.st.market = mIds;
    sc4.V.render();
    var cards = d4.querySelectorAll('#market-cards .card');
    check(cards.length === 3, '市場の3枚が描画される');
    check(cards[0] && cards[0].classList.contains('nl-mid') && !cards[0].classList.contains('nl-long'),
      'じゃがいも（5文字）に nl-mid が付く');
    check(cards[1] && cards[1].classList.contains('nl-mid') && !cards[1].classList.contains('nl-long'),
      'ボウリング球（6文字）に nl-mid が付く');
    check(cards[2] && cards[2].classList.contains('nl-long'),
      'ボウリングピン（7文字）に nl-long が付く');
    dom4.window.close();
  }

  // ===== シナリオ5：設定画面（フェードの実経路／ランダムヒーロー） =====
  console.log('=== シナリオ5：デッキ列フェードとランダムヒーロー ===');
  {
    var dom5 = await makeDom();
    var w5 = dom5.window, d5 = w5.document;
    var wrap = d5.getElementById('opt-deck');
    check(!!wrap, 'パッケージ列がある');
    // 実レイアウトの代わりに寸法を差し込み、登録済みハンドラ（resize）
    // と画面遷移監視の実経路で .has-more が付け外しされるかを見る
    var dims = { scrollWidth: 800, clientWidth: 390, scrollLeft: 0 };
    ['scrollWidth', 'clientWidth', 'scrollLeft'].forEach(function (prop) {
      Object.defineProperty(wrap, prop, {
        configurable: true,
        get: function () { return dims[prop]; }
      });
    });
    w5.dispatchEvent(new w5.Event('resize'));
    await sleep(30);
    check(wrap.classList.contains('has-more'), 'はみ出しがある状態で .has-more が付く');
    dims.scrollLeft = 410; // scrollWidth - clientWidth = 410（末尾）
    w5.dispatchEvent(new w5.Event('resize'));
    await sleep(30);
    check(!wrap.classList.contains('has-more'), '末尾まで来ると .has-more が外れる');
    dims.scrollLeft = 0;
    w5.AgariView.showScreen('screen-setup');
    await sleep(150);
    check(wrap.classList.contains('has-more'),
      '設定画面の表示（data-screen 変化）でも再判定される');

    // ランダムヒーロー：コラージュが組まれ、デッキ選択で切り替わる
    var collage = d5.getElementById('hero-collage');
    var heroArt = d5.getElementById('hero-art');
    var deckBtns = wrap.querySelectorAll('.deck-card');
    tap(w5, deckBtns[0]); // ランダム（先頭）
    await sleep(60);
    check(collage && !collage.hidden, 'ランダム選択でコラージュが表示される');
    check(collage.querySelectorAll('.hc-img').length === 6,
      'コラージュは全6デッキの肖像で構成される');
    var mark = collage.querySelector('.hc-mark');
    check(!!mark && mark.textContent === '？', '中央に「？」紋章がある');
    check(heroArt && heroArt.hidden, 'ランダム時は単体ヒーロー絵が隠れる');
    var fanImgs = d5.querySelectorAll('#hero-fan .fan-card');
    check(fanImgs.length === 4 &&
      Array.prototype.some.call(fanImgs, function (im) { return im.src.indexOf('card-back') < 0; }),
      'ランダムの扇は裏面と他デッキの絵の混合になる');
    tap(w5, deckBtns[1]); // デッキ1
    await sleep(60);
    check(collage.hidden && !heroArt.hidden &&
      heroArt.src.indexOf('setup-scene-deck1') >= 0,
      'デッキ1選択で場面絵ヒーローに戻る');
    dom5.window.close();
  }

  console.log(failures.length ? ('FAILURES: ' + failures.length) : 'ALL OK');
  process.exit(failures.length ? 1 : 0);
})().catch(function (e) { console.error('ERR', e); process.exit(1); });
