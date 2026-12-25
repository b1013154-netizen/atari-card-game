// アワセリア 試作比較ビルドの配線（web/compare.html 専用）。
// 通常ビルド（index.html）では読み込まれない。このファイルの役割は：
// - 試作条件（現行ルール／効果再設計／全部入り）の切替を持つ
// - セッション生成時に、条件に応じた試作設定（proto）を ui-core の
//   createSession へ渡す（エンジンの製品用 createMatch の制限は
//   緩めない。試作設定は createMatchForTest 経由でのみ有効になる）
// - 対象をデッキ1・シンプル版に固定する（試作の測定条件）
// - 対戦中は条件バッジで「いまの条件」を常時明示する
(function () {
  'use strict';

  var V = window.AgariView;
  var UI = V.UI;

  var COND_KEY = 'agariCompareCond.v1';
  var CONDITIONS = {
    a: {
      label: '現行ルール',
      proto: null,
      desc: 'いま公開されているシンプル版そのままです（カード効果は26種のみ／公開市場・汎用探索なし）。'
    },
    c: {
      label: '効果再設計',
      proto: { simpleFx: 'redesign' },
      desc: 'デッキ1の全61種に効果を持たせた再設計版です（増加・探索・交換・回収・防御・妨害の6系統）。公開市場・汎用探索はありません。'
    },
    f: {
      label: '全部入り（再設計＋市場＋探索）',
      proto: { simpleFx: 'redesign', market: true, explore: true },
      desc: '効果再設計に、公開市場（場の3枚から1枚選んで取れる）と汎用探索（手札1枚を消費して山札の上3枚から1枚選ぶ）を加えた全部入りです。'
    }
  };

  function currentCondition() {
    var checked = document.querySelector('input[name="compare-cond"]:checked');
    var v = checked ? checked.value : 'a';
    return CONDITIONS[v] ? v : 'a';
  }

  // ===== セッション生成の差し替え =====
  // ui-setup.js は V.UI（= window.AgariUI）オブジェクト経由で
  // createSession を呼ぶため、同じオブジェクトのプロパティを
  // 包装すれば全導線（初回・再戦）に効く。包装側でデッキ1・
  // シンプル版へ固定し、条件の proto を注入する。
  var origCreateSession = UI.createSession;
  UI.createSession = function (opts) {
    var cond = currentCondition();
    var next = {};
    Object.keys(opts || {}).forEach(function (k) { next[k] = opts[k]; });
    next.deckId = 'deck1';
    next.mode = 'simple';
    if (CONDITIONS[cond].proto) next.proto = CONDITIONS[cond].proto;
    else delete next.proto;
    var session = origCreateSession(next);
    var badge = document.getElementById('compare-badge');
    if (badge) {
      badge.textContent = '試作条件：' + CONDITIONS[cond].label;
      badge.hidden = false;
    }
    return session;
  };

  // ===== 初期化（ui-setup.js の init の後に動く） =====
  function syncCondClasses() {
    document.querySelectorAll('input[name="compare-cond"]').forEach(function (r) {
      var label = r.closest('label');
      if (label) label.classList.toggle('checked', r.checked);
    });
    var desc = document.getElementById('compare-cond-desc');
    if (desc) desc.textContent = CONDITIONS[currentCondition()].desc;
  }

  function init() {
    // 条件の保存値（端末内のみ）を復元する
    try {
      var saved = window.localStorage && window.localStorage.getItem(COND_KEY);
      if (saved && CONDITIONS[saved]) {
        var radio = document.querySelector(
          'input[name="compare-cond"][value="' + saved + '"]');
        if (radio) radio.checked = true;
      }
    } catch (e) { /* 保存が無ければ既定（現行ルール）で続行 */ }
    document.querySelectorAll('input[name="compare-cond"]').forEach(function (r) {
      r.addEventListener('change', function () {
        syncCondClasses();
        try {
          if (window.localStorage) window.localStorage.setItem(COND_KEY, currentCondition());
        } catch (e) { /* 保存できなくても切替自体は有効 */ }
      });
    });
    syncCondClasses();

    // デッキはデッキ1に固定（試作の測定対象）。デッキ1のカードを
    // 実際にクリックして選択状態・ヒーロー表示まで通常導線で揃え、
    // 他デッキのカードは無効化する。
    var deck1Name = window.Agari.decks.deck1.name;
    document.querySelectorAll('#opt-deck .deck-card').forEach(function (b) {
      var nameNode = b.querySelector('.dc-name');
      var isDeck1 = nameNode && nameNode.textContent === deck1Name;
      if (isDeck1) {
        if (!b.classList.contains('selected')) b.click();
      } else {
        b.disabled = true;
        b.style.opacity = '0.45';
        b.title = '試作比較ビルドではデッキ1専用です';
      }
    });
    if (V.renderHomePlaque) V.renderHomePlaque();

    // モードはシンプル版に固定（上級版ラジオを無効化し、シンプル版
    // の選択を change イベントで通常導線に同期させる）
    var adv = document.querySelector('input[name="mode"][value="advanced"]');
    var simple = document.querySelector('input[name="mode"][value="simple"]');
    if (adv) {
      adv.disabled = true;
      var advLabel = adv.closest('label');
      if (advLabel) {
        advLabel.style.opacity = '0.45';
        advLabel.title = '試作比較ビルドではシンプル版専用です';
      }
    }
    if (simple && !simple.checked) {
      simple.checked = true;
      simple.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
