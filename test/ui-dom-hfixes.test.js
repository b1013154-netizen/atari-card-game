// UI再設計2フェーズ GPTレビュー高優先度指摘（UI-H01 / H02 / H04）と
// 小物（M04 / M06）の DOM 挙動の回帰テスト（jsdom）。
// 実行：node test/ui-dom-hfixes.test.js
//
// jsdom が見つからない環境ではスキップして正常終了する（読み込み先の
// 候補：通常の node_modules、または開発用スクラッチの node_modules）。
// 検証は QA が再現した方法に合わせる：実DOM＋実スクリプトで対戦を開始し、
// タップ（click イベント）を dispatch して挙動を観察する。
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

async function makeDom(innerWidth) {
  var dom = new JSDOM(html, {
    url: 'file://' + WEB + '/index.html',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  var w = dom.window;
  Object.defineProperty(w, 'innerWidth', { value: innerWidth, configurable: true });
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
function btnByText(root, text) {
  return Array.prototype.slice.call(root.querySelectorAll('button'))
    .filter(function (b) { return b.textContent.indexOf(text) >= 0; })[0] || null;
}
// セッションを直接作って対戦画面に入る（設定画面のランダムシードを介さない）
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
// 自分のドロー前（phase=draw, current=0）から始まるシードを探す
function findMyTurnSession(w, mode) {
  for (var seed = 1; seed <= 60; seed++) {
    var V = startSession(w, {
      mode: mode, deckId: 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal', seed: seed
    });
    var st = V.session.state;
    if (st.current === 0 && st.phase === 'draw') return V;
  }
  return null;
}
// モーダルが出ていたら機械的に答え切る
async function answerModal(w) {
  var d = w.document;
  for (var i = 0; i < 12; i++) {
    if (d.getElementById('modal-backdrop').hidden) return;
    var confirm = Array.prototype.slice.call(
      d.getElementById('modal-actions').querySelectorAll('button'))
      .filter(function (b) { return b.textContent.indexOf('決定') >= 0 && !b.disabled; })[0];
    if (confirm) { click(w, confirm); await sleep(60); continue; }
    var card = d.getElementById('modal-body').querySelector('.card');
    if (card) { click(w, card); await sleep(60); continue; }
    var rowBtn = d.getElementById('modal-body').querySelector('.row button');
    if (rowBtn) { click(w, rowBtn); await sleep(60); continue; }
    await sleep(60);
  }
}

(async function () {
  // ===== シナリオ1：H02 閲覧の分離 / M04 / M06 / H01スペシャル（フェーズ外） =====
  console.log('=== シナリオ1：H02・M04・M06・H01(スペシャル詳細) 幅390px ===');
  {
    var dom1 = await makeDom(390);
    var w1 = dom1.window, d1 = w1.document;
    var V1 = findMyTurnSession(w1, 'simple');
    check(!!V1, '自分のドロー前から始まるセッションを用意できる');
    var st1 = V1.session.state;

    // H02：ドロー前（phase=draw）に手札をタップ → 詳細が出る
    var firstCard = d1.querySelector('#my-hand .card');
    check(!!firstCard, '手札カードが描画される');
    click(w1, firstCard);
    check(!!(V1.detail && V1.detail.kind === 'card'),
      'H02: ドロー前でもタップで詳細が開く');
    check(d1.getElementById('detail-body').textContent.indexOf(st1.cards[V1.detail.instanceId]) >= 0,
      'H02: 詳細に対象カード名が出る');
    V1.closeCardDetail();

    // H02：実行中（CPUターン相当。busy=true で再描画）でもタップ詳細が開く
    V1.busy = true;
    V1.render();
    var card2 = d1.querySelectorAll('#my-hand .card')[1];
    click(w1, card2);
    check(!!(V1.detail && V1.detail.kind === 'card'),
      'H02: busy（CPUターン中）でもタップで詳細が開く');
    V1.closeCardDetail();
    V1.busy = false;
    V1.render();

    // M04：進捗サマリは「最も近い1件＋ほか◯件」で、チップが無言で隠れない
    var chips = d1.querySelectorAll('#progress-summary .ps-chip');
    var sumText = d1.getElementById('progress-summary').textContent;
    check(chips.length >= 1 && chips.length <= 2,
      'M04: サマリのチップは最大2つ（1件＋ほか）, got ' + chips.length);
    check(/ほか\d+件/.test(sumText), 'M04: 「ほか◯件」が明示される');

    // M06：closeSheet で data-open が残らない
    V1.openSheet('progress');
    check(d1.getElementById('game-side').getAttribute('data-open') === 'progress',
      'M06: openSheet で data-open が付く');
    V1.closeSheet();
    check(d1.getElementById('game-side').getAttribute('data-open') === null,
      'M06: closeSheet で data-open が残らない');

    // H01：行動フェーズ外でスペシャル本体をタップ → 詳細のみ。使用しない
    var spEntry = st1.players[0].specials[0];
    var chip = d1.querySelectorAll('#my-specials .special-chip')[0];
    click(w1, chip);
    check(!!(V1.detail && V1.detail.kind === 'special'), 'H01: スペシャル本体タップで詳細が開く');
    check(spEntry.used === false, 'H01: 本体タップでは使用されない');
    check(!d1.querySelector('#detail-body .detail-use-btn'),
      'H01: 行動フェーズ外では「使用する」ボタンが出ない');
    check(d1.getElementById('detail-body').textContent
      .indexOf('自分のターンの行動フェーズでのみ使えます') >= 0,
      'H01: 使えない理由が詳細に出る');
    dom1.window.close();
  }

  // ===== シナリオ2：H01 スペシャルの確定導線 / H04 実状態の表示 =====
  console.log('=== シナリオ2：H01(スペシャル確定)・H04 幅390px ===');
  {
    var dom2 = await makeDom(390);
    var w2 = dom2.window, d2 = w2.document;
    var V2 = null, st2 = null, usableIdx = -1;
    for (var seed2 = 1; seed2 <= 60 && !V2; seed2++) {
      var cand = startSession(w2, {
        mode: 'simple', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: seed2
      });
      var cst = cand.session.state;
      if (cst.current !== 0 || cst.phase !== 'draw') continue;
      click(w2, btnByText(d2.getElementById('action-bar'), '山札から引く'));
      await sleep(50);
      if (cst.phase !== 'action') continue;
      var idx = -1;
      cst.players[0].specials.forEach(function (e, i) {
        if (idx < 0 && w2.AgariUI.specialUsableForDisplay(cst, 0, e)) idx = i;
      });
      if (idx >= 0) { V2 = cand; st2 = cst; usableIdx = idx; }
    }
    check(!!V2, '使用可能なスペシャルがある局面を用意できる');
    if (V2) {
      var entry2 = st2.players[0].specials[usableIdx];
      var chip2 = d2.querySelectorAll('#my-specials .special-chip')[usableIdx];
      click(w2, chip2);
      check(entry2.used === false, 'H01: 使用可能でも本体タップでは消費しない');
      check(!!(V2.detail && V2.detail.kind === 'special'), 'H01: 詳細が開く');
      var useBtn = d2.querySelector('#detail-body .detail-use-btn');
      check(!!useBtn, 'H01: 使用可能なとき詳細内に「使用する」ボタンが出る');
      if (useBtn) {
        click(w2, useBtn);
        await answerModal(w2);
        await sleep(50);
        check(entry2.used === true, 'H01: 詳細内のボタンで確定すると使用される');
      }
    }
    dom2.window.close();
  }

  // ===== シナリオ3：H04 宣言後の捨て札トップと完成ストリップ =====
  console.log('=== シナリオ3：H04（実インスタンス・代用マーク） 幅390px ===');
  {
    var dom3 = await makeDom(390);
    var w3 = dom3.window, d3 = w3.document;
    var V3 = null, st3 = null;
    for (var seed3 = 1; seed3 <= 400 && !V3; seed3++) {
      var c3 = startSession(w3, {
        mode: 'simple', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: seed3
      });
      var s3 = c3.session.state;
      if (s3.current !== 0 || s3.phase !== 'draw') continue;
      c3.runAction({ type: 'draw', choice: 'deck' });
      if (s3.phase !== 'action' || c3.currentRunner) continue;
      var cand3 = w3.Agari.game.listLegalDeclarations(s3, 0)
        .filter(function (c) { return c.patternId === 'washoku'; })[0];
      if (!cand3) continue;
      c3.runAction({ type: 'declare', patternId: 'washoku', cardIds: cand3.cardIds });
      if (c3.currentRunner) continue;
      V3 = c3; st3 = s3;
    }
    check(!!V3, '和朝食を宣言できる局面を用意できる');
    if (V3) {
      // 完成ストリップは実カード（ご飯・味噌汁・焼き魚）の組
      var minis = d3.querySelectorAll('#my-completed .completed-set .set-mini');
      var titles = Array.prototype.map.call(minis, function (m) { return m.title; });
      check(minis.length === 3 && titles.indexOf('ご飯') >= 0 &&
        titles.indexOf('味噌汁') >= 0 && titles.indexOf('焼き魚') >= 0,
        'H04: 完成ストリップが実カードの組を表示, got ' + titles.join('/'));
      // 捨て札トップ：実インスタンスIDが詳細へ渡り、使用済み注記が出る
      var topId = st3.discardPile[st3.discardPile.length - 1];
      var topEl = d3.querySelector('#discard-top .card');
      check(!!topEl, 'H04: 捨て札トップが描画される');
      click(w3, topEl);
      check(!!(V3.detail && V3.detail.instanceId === topId),
        'H04: 捨て札トップの詳細に実インスタンスIDが渡る');
      check(w3.Agari.game.isSpentInstance(st3, topId) === true,
        'H04: 宣言直後の捨て札トップは使用済みインスタンス');
      check(d3.getElementById('detail-body').textContent.indexOf('使用済み') >= 0,
        'H04: 詳細に「使用済み」の注記が出る');
      // 代用完成：役定義にないカードで完成させた記録は「代用」マーク付きで実カード表示
      var dogId = Object.keys(st3.cards).filter(function (id) { return st3.cards[id] === '犬'; })[0];
      st3.players[0].completed.push({ patternId: 'washoku', cardIds: [dogId], baseScore: 300 });
      V3.render();
      var sub = d3.querySelector('#my-completed .set-mini.sub .mini-sub');
      check(!!sub && sub.textContent === '代用', 'H04: 代用カードに「代用」マークが付く');
      var subMini = d3.querySelector('#my-completed .set-mini.sub');
      check(!!subMini && subMini.title.indexOf('犬') >= 0,
        'H04: 代用の組には定義でなく実カード（犬）が出る');
    }
    dom3.window.close();
  }

  // ===== シナリオ4：H01 効果モードのドック表示と確定導線 =====
  console.log('=== シナリオ4：H01（効果モード） 幅390px ===');
  {
    var dom4 = await makeDom(390);
    var w4 = dom4.window, d4 = w4.document;
    var SAFE = ['draw', 'shield', 'points', 'scoreAdd', 'nextDrawPlus',
      'drawNoDeclare', 'barrier', 'infoBlock', 'standIn', 'drawReductionOpponent',
      'removeShieldOpponent', 'blockSpecialOpponent', 'extraReshuffle',
      'ooiri', 'trophy', 'vault', 'armPatternBonus'];
    var V4 = null, st4 = null, usableId = null, denyId = null;
    for (var seed4 = 1; seed4 <= 300 && !V4; seed4++) {
      var c4 = startSession(w4, {
        mode: 'simple', deckId: 'deck1', length: 'standard',
        choiceDraw: true, cpuLevel: 'normal', seed: seed4
      });
      var s4 = c4.session.state;
      if (s4.current !== 0 || s4.phase !== 'draw') continue;
      click(w4, btnByText(d4.getElementById('action-bar'), '山札から引く'));
      await sleep(30);
      if (s4.phase !== 'action') continue;
      var u = null, dn = null;
      s4.players[0].hand.forEach(function (id) {
        if (w4.AgariUI.cardEffectUsable(s4, 0, id)) {
          var eff = w4.Agari.game.cardEffectFor(s4, s4.cards[id]);
          if (!u && eff && SAFE.indexOf(eff.type) >= 0) u = id;
        } else if (!dn) dn = id;
      });
      if (u && dn) { V4 = c4; st4 = s4; usableId = u; denyId = dn; }
    }
    check(!!V4, '効果に使える/使えないカードがそろう局面を用意できる');
    if (V4) {
      click(w4, btnByText(d4.getElementById('action-bar'), 'カード効果を使う'));
      check(V4.pickMode === 'effect', 'H01: 効果モードに入る');
      // 使えないカード：消費せず、理由がドックに出る
      var denyEl = d4.querySelector('#my-hand .card[data-iid="' + denyId + '"]');
      click(w4, denyEl);
      check(st4.players[0].hand.indexOf(denyId) >= 0, 'H01: 使えないカードは消費しない');
      check(V4.pickMode === 'effect', 'H01: 理由表示後も効果モードが続く');
      var denyText = d4.getElementById('action-bar').textContent;
      check(denyText.indexOf(st4.cards[denyId]) >= 0 &&
        /(効果がありません|効果はありません|使用済み|使用済みです)/.test(denyText),
        'H01: 使えない理由がドックに出る, got: ' + denyText);
      // 使えるカード：1タップでは消費せず、ドックに名前と効果文が出る
      var useEl = d4.querySelector('#my-hand .card[data-iid="' + usableId + '"]');
      click(w4, useEl);
      check(st4.players[0].hand.indexOf(usableId) >= 0,
        'H01: 候補を1タップしただけでは消費しない');
      var pickText = d4.getElementById('action-bar').textContent;
      check(pickText.indexOf('選択中：' + st4.cards[usableId]) >= 0,
        'H01: ドックに対象カード名が出る');
      check(pickText.indexOf(V4.describeEffect(
        w4.Agari.game.cardEffectFor(st4, st4.cards[usableId]))) >= 0,
        'H01: ドックに効果文が出る');
      // ドックの確定ボタンで消費される
      var confirmBtn = btnByText(d4.getElementById('action-bar'), 'この効果を使う');
      check(!!confirmBtn, 'H01: ドックに確定ボタンが出る');
      if (confirmBtn) {
        click(w4, confirmBtn);
        await sleep(50);
        check(st4.players[0].hand.indexOf(usableId) < 0,
          'H01: ドックの確定で初めて消費される');
        check(d4.getElementById('modal-backdrop').hidden,
          'H01: 質問の出ない効果ではモーダルが開かない');
      }
    }
    dom4.window.close();
  }

  // ===== シナリオ5：H05 ラックの段数（実利用可能幅基準） =====
  console.log('=== シナリオ5：H05（ラック段数） ===');
  {
    var dom5a = await makeDom(1280);
    var w5a = dom5a.window, d5a = w5a.document;
    var V5a = findMyTurnSession(w5a, 'simple');
    var st5a = V5a.session.state;
    while (st5a.players[0].hand.length < 14) {
      st5a.players[0].hand.push(st5a.deck.pop());
    }
    V5a.render();
    check(d5a.querySelectorAll('#my-hand .rack-row').length === 2,
      'H05: 幅1280px（利用可能幅848px）では14枚は2段になる');
    dom5a.window.close();

    var dom5b = await makeDom(1600);
    var w5b = dom5b.window, d5b = w5b.document;
    var V5b = findMyTurnSession(w5b, 'simple');
    var st5b = V5b.session.state;
    while (st5b.players[0].hand.length < 14) {
      st5b.players[0].hand.push(st5b.deck.pop());
    }
    V5b.render();
    check(d5b.querySelectorAll('#my-hand .rack-row').length === 1,
      'H05: 幅1600px（利用可能幅1168px）では14枚が1段に収まる');
    var card5b = d5b.querySelector('#my-hand .card');
    check(!!card5b && card5b.style.width === '66px',
      'H05: 1段のときは従来どおり66px幅');
    dom5b.window.close();

    var dom5c = await makeDom(390);
    var w5c = dom5c.window, d5c = w5c.document;
    var V5c = findMyTurnSession(w5c, 'simple');
    var st5c = V5c.session.state;
    while (st5c.players[0].hand.length < 14) {
      st5c.players[0].hand.push(st5c.deck.pop());
    }
    V5c.render();
    var card5c = d5c.querySelector('#my-hand .card');
    check(d5c.querySelectorAll('#my-hand .rack-row').length === 2 &&
      !!card5c && card5c.style.width === '50px' && card5c.style.height === '70px',
      'H05: スマホ390px・14枚は従来どおり2段 50×70');
    dom5c.window.close();
  }

  console.log('=== result ===');
  if (failures.length) {
    console.log('FAILURES (' + failures.length + '):');
    failures.forEach(function (f) { console.log(' - ' + f); });
    process.exit(1);
  }
  console.log('all DOM H-fix checks OK');
})().catch(function (e) {
  console.error('DOMテスト異常: ' + (e && e.stack || e));
  process.exit(2);
});
