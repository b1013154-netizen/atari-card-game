// あがりカードゲーム 画面（DOM担当）：開始フロー・スペシャル自選・設定画面・初期化（起動処理）。
// 共有状態と共有関数は ui-common.js が作る window.AgariView 経由で受け渡す。
// 読み込み順：ui-common.js → ui-battle.js → ui-setup.js
(function () {
  'use strict';

  var V = window.AgariView;
  var UI = V.UI;
  var SP = V.SP;
  var el = V.el;
  var h = V.h;
  var clear = V.clear;
  var describeEffect = V.describeEffect;
  var showScreen = V.showScreen;
  var syncEngineLog = V.syncEngineLog;

  // ===== 開始フロー =====
  function startFlow(cfg) {
    V.lastConfig = cfg;
    V.animEnabled = cfg.animation !== false;
    var deckId = cfg.deckId;
    if (deckId === 'random') {
      var exclude = cfg.length === 'quick' ? ['deck6'] : [];
      deckId = UI.pickRandomDeck(V.deckHistory, exclude, Math.random);
    }
    V.deckHistory.push(deckId);
    var seed = Math.floor(Math.random() * 1000000000);
    try {
      V.session = UI.createSession({
        mode: cfg.mode, deckId: deckId, length: cfg.length,
        choiceDraw: cfg.choiceDraw, cpuLevel: cfg.cpuLevel, seed: seed
      });
    } catch (e) {
      showSetupError(e.message);
      showScreen('screen-setup');
      return;
    }
    V.logShownCount = 0;
    clear(el('game-log'));
    if (cfg.mode === 'advanced') {
      renderSpecialPool();
      showScreen('screen-specials');
    } else {
      UI.startMatch(V.session);
      enterGame();
    }
  }

  function enterGame() {
    showScreen('screen-game');
    syncEngineLog();
    V.render();
    if (V.playDealFx) V.playDealFx();
    V.maybeCpuTurn();
  }

  // ===== スペシャル自選（上級版） =====
  var specialSelection = {};
  function renderSpecialPool() {
    specialSelection = {};
    var pool = el('special-pool');
    clear(pool);
    SP.all.forEach(function (def) {
      var label = h('label', 'special-pick');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = def.id;
      cb.addEventListener('change', function () {
        if (cb.checked) specialSelection[def.id] = true;
        else delete specialSelection[def.id];
        syncSpecialPickClasses();
        updateSpecialCount();
      });
      label.appendChild(cb);
      label.appendChild(h('span', 'sp-name', def.name));
      label.appendChild(h('span', 'sp-desc', describeEffect(def.effect)));
      pool.appendChild(label);
    });
    updateSpecialCount();
  }
  function syncSpecialPickClasses() {
    el('special-pool').querySelectorAll('.special-pick').forEach(function (label) {
      var cb = label.querySelector('input[type="checkbox"]');
      label.classList.toggle('selected', !!(cb && cb.checked));
    });
  }
  function updateSpecialCount() {
    var n = Object.keys(specialSelection).length;
    el('special-count').textContent = '（現在 ' + n + ' / 5 枚）';
    el('special-confirm').disabled = n !== 5;
    // 選んだ5枚を上部の「自分の棚」プレビューに並べる（仕様4-5）
    var preview = el('special-shelf-preview');
    if (preview) {
      clear(preview);
      var chosen = SP.all.filter(function (def) { return specialSelection[def.id]; });
      for (var i = 0; i < 5; i++) {
        preview.appendChild(h('span', 'shelf-slot' + (chosen[i] ? ' filled' : ''),
          chosen[i] ? chosen[i].name : '（空き）'));
      }
    }
  }

  // ===== 設定画面 =====
  function showSetupError(msg) {
    var e = el('setup-error');
    e.textContent = msg;
    e.hidden = !msg;
  }
  function refreshLengthNote() {
    var mode = document.querySelector('input[name="mode"]:checked').value;
    var deck = V.selectedDeck;
    var quickRadio = document.querySelector('input[name="length"][value="quick"]');
    var quickOk = mode === 'simple' && deck !== 'deck6';
    quickRadio.disabled = !quickOk;
    if (!quickOk && quickRadio.checked) {
      document.querySelector('input[name="length"][value="standard"]').checked = true;
      syncRadioClasses('length');
    }
    el('length-note').textContent = quickOk ? '' :
      'クイックはシンプル版・通常デッキ（デッキ6以外）でのみ選べます。';
  }

  // ラジオの選択状態をラベルの見た目（.checked）に同期する
  function syncRadioClasses(name) {
    document.querySelectorAll('input[name="' + name + '"]').forEach(function (r) {
      var label = r.closest('label');
      if (label) label.classList.toggle('checked', r.checked);
    });
  }

  // デッキカードの「一言特徴」（表示専用）
  var DECK_FEATURES = {
    random: '対戦ごとに自動で決定',
    deck1: '日常の組み合わせ中心',
    deck2: '魔法と冒険の世界',
    deck3: '歴史・クイズ系の組',
    deck4: '混合ミックス',
    deck5: '2枚パターンだけ・速い',
    deck6: '4〜5枚の大物だけ・重い'
  };

  function buildDeckCards() {
    var wrap = el('opt-deck');
    clear(wrap);
    var entries = [{ id: 'random', name: 'ランダム' }].concat(UI.deckList());
    entries.forEach(function (d) {
      var b = h('button', 'deck-card' + (d.id === V.selectedDeck ? ' selected' : ''));
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', d.id === V.selectedDeck ? 'true' : 'false');
      b.appendChild(h('span', 'dc-name', d.name));
      var meta = '';
      if (d.id !== 'random' && window.Agari.decks[d.id]) {
        meta = window.Agari.decks[d.id].patterns.length + 'パターン';
      }
      var feat = DECK_FEATURES[d.id] || '';
      b.appendChild(h('span', 'dc-meta', (meta ? meta + '／' : '') + feat));
      b.addEventListener('click', function () {
        V.selectedDeck = d.id;
        wrap.querySelectorAll('.deck-card').forEach(function (c) {
          c.classList.remove('selected');
          c.setAttribute('aria-checked', 'false');
        });
        b.classList.add('selected');
        b.setAttribute('aria-checked', 'true');
        refreshLengthNote();
      });
      wrap.appendChild(b);
    });
  }

  function init() {
    buildDeckCards();
    ['mode', 'cpu', 'length'].forEach(function (name) {
      document.querySelectorAll('input[name="' + name + '"]').forEach(function (r) {
        r.addEventListener('change', function () {
          syncRadioClasses(name);
          if (name === 'mode') refreshLengthNote();
        });
      });
      syncRadioClasses(name);
    });
    refreshLengthNote();

    el('setup-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      showSetupError('');
      startFlow({
        deckId: V.selectedDeck,
        mode: document.querySelector('input[name="mode"]:checked').value,
        cpuLevel: document.querySelector('input[name="cpu"]:checked').value,
        length: document.querySelector('input[name="length"]:checked').value,
        choiceDraw: el('opt-choice-draw').checked,
        animation: el('opt-animation').checked
      });
    });

    // 進捗・ログのシート開閉と、手札の並び替え
    el('progress-summary').addEventListener('click', function () { V.openSheet('progress'); });
    el('log-open').addEventListener('click', function () { V.openSheet('log'); });
    el('progress-close').addEventListener('click', V.closeSheet);
    el('log-close').addEventListener('click', V.closeSheet);
    el('detail-close').addEventListener('click', function () {
      if (V.closeCardDetail) V.closeCardDetail();
    });
    el('sheet-backdrop').addEventListener('click', V.closeSheet);
    el('hand-sort').addEventListener('click', function () {
      V.handSortMode = V.handSortMode === 'default' ? 'name' :
        V.handSortMode === 'name' ? 'pattern' : 'default';
      V.render();
    });
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (!V.session) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(V.render, 150);
    });

    el('special-random').addEventListener('click', function () {
      var ids = SP.all.map(function (s) { return s.id; });
      for (var i = ids.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
      }
      specialSelection = {};
      ids.slice(0, 5).forEach(function (id) { specialSelection[id] = true; });
      var boxes = el('special-pool').querySelectorAll('input[type="checkbox"]');
      boxes.forEach(function (cb) { cb.checked = !!specialSelection[cb.value]; });
      syncSpecialPickClasses();
      updateSpecialCount();
    });
    el('special-confirm').addEventListener('click', function () {
      var err = el('special-error');
      try {
        UI.chooseSpecials(V.session, Object.keys(specialSelection));
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        return;
      }
      err.hidden = true;
      UI.startMatch(V.session);
      enterGame();
    });
    el('special-back').addEventListener('click', function () {
      V.session = null;
      showScreen('screen-setup');
    });
  }

  document.addEventListener('DOMContentLoaded', init);
  // ===== ui-battle.js への共有 =====
  V.startFlow = startFlow;
})();
