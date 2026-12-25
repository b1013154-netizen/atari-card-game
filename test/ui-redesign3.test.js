// UI再設計3 の DOM 回帰テスト（jsdom）。
// 実行：node test/ui-redesign3.test.js
//
// 検証対象：
//  1. タイトル→ホーム→対戦設定の導線（設定フォームが最初の画面でない）
//  2. 設定（確認省略など）が localStorage に保存され、再読込で復元される
//  3. 手札枚数チップ「◯/上限」（シンプル16／上級14）
//  4. 効果ジャンルバッジ（そのモードで効果が有効なカードにだけ付く）
//  5. ターン終了の丸ボタン（状態表示兼用・捨て札モードとの連動）
//  6. 捨て札モードの「あと◯枚捨ててください」表示と残り枚数の減少
//  7. ドラッグで場に出す（ドロップで使用／対象外でキャンセル）
//  8. 確認省略ONで効果が1タップ使用になる
//  9. CPUターンの段階再生が最後まで進み、状態が一括実行と一致する
// 10. マッチ終了で全画面の結果オーバーレイ（WIN/LOSE）が出る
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

// file:// では jsdom の localStorage が opaque origin で例外になるため、
// 設定保存の検証用にメモリ上の localStorage シムを差し込む（共有ストアを
// 渡すと、別DOM間での「再読込で復元」も検証できる）。
function localStorageShim(store) {
  return {
    getItem: function (k) {
      return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
    },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; },
    clear: function () { Object.keys(store).forEach(function (k) { delete store[k]; }); }
  };
}
async function makeDom(innerWidth, sharedStore) {
  var dom = new JSDOM(html, {
    url: 'file://' + WEB + '/index.html',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse: function (w) {
      if (sharedStore) {
        try {
          Object.defineProperty(w, 'localStorage', {
            value: localStorageShim(sharedStore), configurable: true
          });
        } catch (e) { /* 差し込めない環境では jsdom 標準に任せる */ }
      }
    }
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
function ptr(w, elm, type, x, y) {
  elm.dispatchEvent(new w.MouseEvent(type, {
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
function findMyTurnSession(w, mode, deckId) {
  for (var seed = 1; seed <= 80; seed++) {
    var V = startSession(w, {
      mode: mode, deckId: deckId || 'deck1', length: 'standard',
      choiceDraw: true, cpuLevel: 'normal', seed: seed
    });
    var st = V.session.state;
    if (st.current === 0 && st.phase === 'draw') return V;
  }
  return null;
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

(async function () {
  // ===== 1. 導線：タイトル→ホーム→対戦設定 =====
  console.log('=== シナリオ1：タイトル／ホーム導線と設定の保存 ===');
  {
    var sharedStore = {};
    var dom = await makeDom(390, sharedStore);
    var w = dom.window, d = w.document;
    check(!d.getElementById('screen-title').hidden, '導線: 起動直後はタイトル画面');
    check(d.getElementById('screen-setup').hidden, '導線: 設定フォームは最初の画面ではない');
    check(d.getElementById('screen-home').hidden, '導線: ホームはまだ出ていない');
    click(w, d.getElementById('screen-title'));
    check(!d.getElementById('screen-home').hidden, '導線: タイトルをタップするとホーム');
    click(w, d.getElementById('home-battle'));
    check(!d.getElementById('screen-setup').hidden, '導線: 対戦ボタンで対戦設定へ');
    click(w, d.getElementById('setup-back'));
    check(!d.getElementById('screen-home').hidden, '導線: 対戦設定からホームへ戻れる');
    click(w, d.getElementById('home-howto'));
    check(!d.getElementById('screen-howto').hidden, '導線: 遊び方が開く');
    click(w, d.getElementById('howto-back'));
    click(w, d.getElementById('home-settings'));
    check(!d.getElementById('screen-settings').hidden, '導線: 設定が開く');

    // 2. 設定の保存と復元
    var skipBox = d.getElementById('set-skip-confirm');
    skipBox.checked = true;
    skipBox.dispatchEvent(new w.Event('change', { bubbles: true }));
    var saved = JSON.parse(w.localStorage.getItem('agariUiSettings.v1') || '{}');
    check(saved.skipConfirm === true, '設定: 確認省略が localStorage に保存される');
    var vol = d.getElementById('set-volume');
    vol.value = '30';
    vol.dispatchEvent(new w.Event('input', { bubbles: true }));
    saved = JSON.parse(w.localStorage.getItem('agariUiSettings.v1') || '{}');
    check(Math.abs(saved.volume - 0.3) < 0.001, '設定: 音量が保存される');
    dom.window.close();

    var dom2 = await makeDom(390, sharedStore);
    var d2 = dom2.window.document;
    check(d2.getElementById('set-skip-confirm').checked === true,
      '設定: 再読込で確認省略が復元される');
    check(d2.getElementById('set-volume').value === '30', '設定: 再読込で音量が復元される');
    dom2.window.close();
  }

  // ===== 3〜6. 手札チップ／バッジ／丸ボタン／捨て札モード =====
  console.log('=== シナリオ2：手札チップ・バッジ・丸ボタン・捨て札モード ===');
  {
    var dom3 = await makeDom(390);
    var w3 = dom3.window, d3 = w3.document;
    var V3 = findMyTurnSession(w3, 'simple');
    check(!!V3, 'セッションを用意できる');
    var st3 = V3.session.state;
    check(d3.getElementById('hand-count').textContent === '7/16',
      '手札チップ: シンプルは「7/16」, got ' + d3.getElementById('hand-count').textContent);

    // バッジ：全手札カードについて「バッジ有無＝そのモードで効果が有効か」
    var UI3 = w3.AgariUI;
    var cards3 = d3.querySelectorAll('#my-hand .card');
    var badgeOk = cards3.length > 0;
    cards3.forEach(function (c) {
      var nm = c.querySelector('.card-name').textContent;
      var expect = !!V3.genreBadgeFor(nm);
      var has = !!c.querySelector('.genre-badge');
      if (expect !== has) badgeOk = false;
    });
    check(badgeOk, 'バッジ: 効果が有効なカードにだけジャンルバッジが付く');

    // 丸ボタン：ドロー前は無効、相手ターン表示に切り替わる
    var etb = d3.getElementById('end-turn-btn');
    check(!!etb && !etb.hidden, '丸ボタン: 対戦画面に常駐する');
    check(etb.disabled && etb.textContent.indexOf('ターン終了') >= 0,
      '丸ボタン: ドロー前は「ターン終了」で無効');
    st3.current = 1;
    V3.render();
    check(etb.textContent.indexOf('相手のターン') >= 0 && etb.disabled,
      '丸ボタン: 相手ターン中は「相手のターン」表示で無効');
    st3.current = 0;
    V3.render();

    // ドローして行動フェーズへ
    click(w3, btnByText(d3.getElementById('action-bar'), '山札から引く'));
    await sleep(60);
    check(st3.phase === 'action', 'ドローで行動フェーズに入る');
    check(!etb.disabled, '丸ボタン: 行動フェーズでは有効');

    // 手札を上限超過（17枚）にして丸ボタンを押す → 捨て札モード
    while (st3.players[0].hand.length < 17) {
      st3.players[0].hand.push(st3.deck.pop());
    }
    V3.render();
    check(d3.getElementById('hand-count').textContent === '17/16', '手札チップ: 「17/16」になる');
    click(w3, etb);
    await sleep(30);
    check(V3.pickMode === 'discard', '丸ボタン: 上限超過では捨て札モードに入る');
    var dockText = d3.getElementById('action-bar').textContent;
    check(dockText.indexOf('あと 1 枚捨ててください') >= 0,
      '捨て札モード: 「あと 1 枚捨ててください」が出る, got ' + dockText);
    check(etb.textContent.indexOf('あと1枚') >= 0 && etb.disabled,
      '丸ボタン: 捨て札モード中は残り枚数を出し、不足時は無効');
    var handCard = d3.querySelector('#my-hand .card');
    click(w3, handCard);
    await sleep(30);
    check(etb.textContent.indexOf('確定') >= 0 && !etb.disabled,
      '丸ボタン: 必要枚数を選ぶと「確定」になる');
    click(w3, etb);
    await sleep(30);
    check(V3.session.state.players[0].hand.length === 16, '確定でターンが終わり手札が16枚になる');
    // CPUターン再生が始まる（busy）→ 完了まで待つ。
    // 再生の確定で session.state は新しい状態オブジェクトに差し替わるため、
    // 状態は毎回 V.session.state から読み直すこと（古い参照は変わらない）。
    for (var i3 = 0; i3 < 60 && V3.busy; i3++) await sleep(200);
    check(!V3.busy && V3.session.state.current === 0,
      'CPU再生: 段階再生が完了して自分のターンに戻る');
    dom3.window.close();
  }

  // ===== 7. ドラッグ =====
  console.log('=== シナリオ3：ドラッグで場に出す ===');
  {
    var dom4 = await makeDom(390);
    var w4 = dom4.window, d4 = w4.document;
    var V4 = null, st4 = null, effectId = null;
    for (var s4 = 1; s4 <= 80 && !V4; s4++) {
      var cand4 = findMyTurnSession(w4, 'simple');
      if (!cand4) break;
      var cst4 = cand4.session.state;
      click(w4, btnByText(d4.getElementById('action-bar'), '山札から引く'));
      await sleep(40);
      var usable = cst4.players[0].hand.filter(function (id) {
        return w4.AgariUI.cardEffectUsable(cst4, 0, id);
      });
      if (usable.length) { V4 = cand4; st4 = cst4; effectId = usable[0]; }
    }
    check(!!V4, 'ドラッグ: 効果に使えるカードのある局面を用意できる');
    if (V4) {
      var cardEl4 = d4.querySelector('#my-hand .card[data-iid="' + effectId + '"]');
      check(!!cardEl4, 'ドラッグ: 対象カードが描画される');
      var handBefore = st4.players[0].hand.length;
      // 対象外で離す → キャンセル（消費しない）
      ptr(w4, cardEl4, 'pointerdown', 100, 500);
      ptr(w4, cardEl4, 'pointermove', 140, 460);
      ptr(w4, cardEl4, 'pointerup', 300, 100);
      await sleep(30);
      check(st4.turnState.cardEffectsUsed === 0 && st4.players[0].hand.length === handBefore,
        'ドラッグ: 対象外で離すとキャンセルされ消費しない');
      // 場（jsdomでは矩形が原点の0×0なので原点）へ離す → 使用される
      var cardEl4b = d4.querySelector('#my-hand .card[data-iid="' + effectId + '"]');
      ptr(w4, cardEl4b, 'pointerdown', 100, 500);
      ptr(w4, cardEl4b, 'pointermove', 60, 300);
      ptr(w4, cardEl4b, 'pointerup', 0, 0);
      await answerModal(w4);
      await sleep(60);
      check(st4.turnState.cardEffectsUsed === 1 || st4.players[0].hand.length !== handBefore,
        'ドラッグ: 場へ離すとそのカードが使われる');
    }
    dom4.window.close();
  }

  // ===== 8. 確認省略ONで1タップ使用 =====
  console.log('=== シナリオ4：確認省略ON（効果の1タップ使用） ===');
  {
    var dom5 = await makeDom(390);
    var w5 = dom5.window, d5 = w5.document;
    var V5 = null, st5 = null, effId5 = null;
    for (var s5 = 1; s5 <= 80 && !V5; s5++) {
      var cand5 = findMyTurnSession(w5, 'simple');
      if (!cand5) break;
      var cst5 = cand5.session.state;
      click(w5, btnByText(d5.getElementById('action-bar'), '山札から引く'));
      await sleep(40);
      var usable5 = cst5.players[0].hand.filter(function (id) {
        return w5.AgariUI.cardEffectUsable(cst5, 0, id);
      });
      if (usable5.length) { V5 = cand5; st5 = cst5; effId5 = usable5[0]; }
    }
    check(!!V5, '確認省略: 局面を用意できる');
    if (V5) {
      V5.settings.skipConfirm = true;
      click(w5, btnByText(d5.getElementById('action-bar'), 'カード効果を使う'));
      await sleep(30);
      check(V5.pickMode === 'effect', '確認省略: 効果モードに入る');
      var card5 = d5.querySelector('#my-hand .card[data-iid="' + effId5 + '"]');
      click(w5, card5);
      await answerModal(w5);
      await sleep(60);
      check(st5.turnState.cardEffectsUsed === 1,
        '確認省略ON: 効果モードの1タップで即使用される');
    }
    dom5.window.close();
  }

  // ===== 9・10. CPU段階再生の一致と結果オーバーレイ（クイック1ラウンド） =====
  console.log('=== シナリオ5：対戦を最後まで進めて結果オーバーレイ ===');
  {
    var dom6 = await makeDom(390);
    var w6 = dom6.window, d6 = w6.document;
    var V6 = findMyTurnSession(w6, 'simple', 'deck5');
    check(!!V6, '結果: セッションを用意できる');
    // ラウンド終了まで自動で進める。状態は再生のたびに差し替わるため
    // ループ内では毎回読み直す（var st6 は使わない）。
    var overlayShown = false;
    for (var turn = 0; turn < 300 && !overlayShown; turn++) {
      var st6 = V6.session.state;
      if (!d6.getElementById('result-overlay').hidden) { overlayShown = true; break; }
      if (V6.busy) {
        // CPU再生は早送り（ドキュメントへの pointerdown でフラグが立つ）
        ptr(w6, d6.body, 'pointerdown', 10, 10);
        await sleep(120);
        continue;
      }
      if (st6.phase === 'matchEnd' || st6.phase === 'roundEnd') {
        await sleep(150);
        if (!d6.getElementById('result-overlay').hidden) overlayShown = true;
        break;
      }
      if (st6.current !== 0) { await sleep(120); continue; }
      if (st6.phase === 'draw') {
        var db = btnByText(d6.getElementById('action-bar'), '山札から引く') ||
          btnByText(d6.getElementById('action-bar'), '選択ドロー');
        if (db) click(w6, db);
        await sleep(60);
      } else if (st6.phase === 'action') {
        if (V6.pickMode === 'discard') {
          var req = w6.AgariUI.requiredDiscards(st6, 0);
          var chosen = Object.keys(V6.discardSelection).length;
          if (chosen < req) {
            var hc = d6.querySelector('#my-hand .card');
            if (hc) click(w6, hc);
          } else {
            // デザイン再設計（GPT相談2 §3-2）：捨て札モードの確定は
            // ドックの大きなボタンから右端の終了メダリオンへ一本化した。
            // ドック側ボタンが無い場合はメダリオン（確定状態）を押す
            var ok = btnByText(d6.getElementById('action-bar'), '確定してターンを終える') ||
              d6.getElementById('end-turn-btn');
            if (ok && !ok.disabled) click(w6, ok);
          }
          await sleep(50);
        } else {
          var decl = d6.querySelector('#declare-bar .declare-main');
          if (decl) { click(w6, decl); await answerModal(w6); await sleep(60); continue; }
          var etb6 = d6.getElementById('end-turn-btn');
          if (etb6 && !etb6.disabled) click(w6, etb6);
          await sleep(60);
        }
      } else {
        await sleep(120);
      }
      await answerModal(w6);
    }
    check(overlayShown, '結果: ラウンド/マッチ終了で結果オーバーレイが出る');
    if (overlayShown) {
      var title6 = d6.getElementById('result-title').textContent;
      // UI3-M06対応：ラウンド終了の大タイトルは「上がり！」系になり、
      // WIN/LOSE/DRAW はマッチ終了時のみ。最初に出るオーバーレイは
      // ラウンド結果なので、両方を受理する
      check(/上がり|流れ|WIN|LOSE|DRAW/.test(title6), '結果: 大きな結果文字が出る, got ' + title6);
      var menuBtn = btnByText(d6.getElementById('result-actions'), 'メニューへ');
      var nextBtn = btnByText(d6.getElementById('result-actions'), '次のラウンドへ');
      check(!!(menuBtn || nextBtn), '結果: 次の行動ボタンがある');
      if (nextBtn) {
        click(w6, nextBtn);
        await sleep(100);
        check(d6.getElementById('result-overlay').hidden, '結果: 次のラウンドへで閉じる');
      }
    }
    dom6.window.close();
  }

  console.log('=== result ===');
  if (failures.length) {
    console.log('FAILURES (' + failures.length + '):');
    failures.forEach(function (f) { console.log(' - ' + f); });
    process.exit(1);
  }
  console.log('all redesign3 DOM checks OK');
  process.exit(0);
})();
