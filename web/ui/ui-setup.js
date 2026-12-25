// アワセリア 画面（DOM担当）：開始フロー・スペシャル自選・設定画面・初期化（起動処理）。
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
  // シンプル版の開始には、そのデッキの再設計テーブル（src/data/
  // deckN-simple-redesign.js の登録）が要る。スクリプトタグの取得が
  // 1つでも失敗すると（配信直後の伝播遅延・一時的な通信失敗など）
  // そのデッキだけ未登録のままページが開き、createMatch が
  // 「simpleFx redesign table not loaded」で落ちて対戦が始まらない
  // （2026-12-24 実描画QAの欠陥A。再読み込みで直るのはこのため）。
  // 開始時に登録を検証し、無ければその場でスクリプトを読み直して
  // から再試行する。それでも駄目なら、エンジンの生のエラー文では
  // なく再読み込みを促す文言を出す。
  function redesignTableReady(deckId) {
    return !!(window.Agari && window.Agari.simpleRedesign &&
      window.Agari.simpleRedesign[deckId]);
  }
  function loadRedesignScript(deckId) {
    return new Promise(function (resolve) {
      var sc = document.createElement('script');
      sc.src = '../src/data/' + deckId + '-simple-redesign.js';
      sc.onload = function () { resolve(redesignTableReady(deckId)); };
      sc.onerror = function () { resolve(false); };
      document.head.appendChild(sc);
    });
  }
  var startPending = false; // 読み直し中の二重開始を防ぐ
  function startFlow(cfg) {
    if (startPending) return;
    V.lastConfig = cfg;
    V.animEnabled = V.settings.fxSpeed !== 'minimal';
    V.settings.choiceDraw = cfg.choiceDraw !== false;
    V.saveSettings();
    var deckId = cfg.deckId;
    if (deckId === 'random') {
      var exclude = cfg.length === 'quick' ? ['deck6'] : [];
      deckId = UI.pickRandomDeck(V.deckHistory, exclude, Math.random);
    }
    V.deckHistory.push(deckId);
    if (cfg.mode === 'simple' && !redesignTableReady(deckId)) {
      startPending = true;
      loadRedesignScript(deckId).then(function (ok) {
        startPending = false;
        if (!ok) {
          showSetupError('カード効果データの読み込みに失敗しました。' +
            'ページを再読み込みしてからお試しください。');
          showScreen('screen-setup');
          return;
        }
        beginMatch(cfg, deckId);
      });
      return;
    }
    beginMatch(cfg, deckId);
  }

  function beginMatch(cfg, deckId) {
    var seed = Math.floor(Math.random() * 1000000000);
    try {
      // 旧対戦のCPU進行管理（管理オブジェクト・障害記録）を破棄
      // してから新しい対戦を作る（接続変更：旧対戦の残骸が新対戦
      // へ干渉しない）
      if (V.resetCpuManagement) V.resetCpuManagement();
      // ターン交代の合図の状態（交代検出の履歴・待ちフラッシュ）
      // も前対戦から持ち越さない
      if (V.resetTurnSignal) V.resetTurnSignal();
      // mainline：全部入りの本線統合（ui-rebuild-design §6-10）。
      // 全デッキが対象で、モードごとの設定の内訳は ui-core 側が決める
      V.session = UI.createSession({
        mode: cfg.mode, deckId: deckId, length: cfg.length,
        choiceDraw: cfg.choiceDraw, cpuLevel: cfg.cpuLevel, seed: seed,
        mainline: true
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
      // スペシャルにもジャンル（系統）の表示を持たせる（GPT相談2
      // §3-4：スペシャル＝紫金枠＋ジャンルアイコンと意味色）
      var genre = V.specialGenreFor(def);
      var head = h('span', 'sp-head');
      var gChip = h('span', 'sp-genre', genre.mark);
      gChip.style.background = genre.color;
      gChip.title = genre.label;
      head.appendChild(gChip);
      head.appendChild(h('span', 'sp-name', def.name));
      label.appendChild(head);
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
    // 選んだ5枚を上部の「自分の棚」プレビューに並べる（仕様4-5）。
    // 充填枠はミニカード面（系統の仮絵＋名前）で見せる（GPT相談2
    // §3-1：スペシャルはカードとして扱う。対戦画面の棚と揃える）
    var preview = el('special-shelf-preview');
    if (preview) {
      clear(preview);
      var chosen = SP.all.filter(function (def) { return specialSelection[def.id]; });
      for (var i = 0; i < 5; i++) {
        var slot = h('span', 'shelf-slot' + (chosen[i] ? ' filled' : ''));
        if (chosen[i]) {
          var g = V.specialGenreFor(chosen[i]);
          var sArt = h('span', 'slot-art', g.mark);
          sArt.style.background = g.color;
          sArt.title = g.label;
          slot.appendChild(sArt);
          slot.appendChild(h('span', 'slot-name', chosen[i].name));
        } else {
          slot.textContent = '（空き）';
        }
        preview.appendChild(slot);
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

  // 選択中デッキのヒーロー表示（静止画準拠）：額縁にリーダー絵、
  // 前に代表カード（そのデッキの最初のパターンの構成カード）を扇状に
  function deckEntry(id) {
    var list = [{ id: 'random', name: 'ランダム' }].concat(UI.deckList());
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0];
  }
  // デッキの代表カード（表示専用・静止画準拠）：そのデッキを象徴する
  // 実在カード4枚。旧方式は「最初のパターンの構成カード」だったため、
  // デッキ1では和朝食の3枚（ご飯・味噌汁・焼き魚）しか出ず、静止画の
  // ご飯・いぬ・ねこ・かさ にならなかった（QA再レビュー欠陥3）。
  // ここに挙げた名前は全て AgariCardArt に絵があることを確認済み。
  var REP_CARDS = {
    deck1: ['ご飯', '犬', '猫', '傘'],
    deck2: ['杖', '剣', '水晶玉', '魔法陣'],
    deck3: ['織田信長', '近藤勇', '豊臣秀吉', '徳川家康'],
    deck4: ['犬', '虹', '傘', 'パンダ'],
    deck5: ['フェニックス', '鉛筆', 'ボウリング球', 'ウサギ'],
    deck6: ['ご飯', '草', '国語', 'アメリカ']
  };
  function fanCardSrcs(deckId) {
    var artMap = window.AgariCardArt || {};
    if (deckId === 'random') {
      // ランダムの扇は「裏向き1枚＋他デッキの代表カード」の混合にし、
      // 裏面だけが並ぶ仮の姿に見えないようにする（コラージュと対）
      var mix = ['art/card-back.webp'];
      ['杖', 'パンダ', 'フェニックス'].forEach(function (nm) {
        if (artMap[nm]) mix.push(artMap[nm]);
      });
      return mix;
    }
    if (!window.Agari.decks[deckId]) {
      return ['art/card-back.webp', 'art/card-back.webp', 'art/card-back.webp'];
    }
    var rep = (REP_CARDS[deckId] || []).map(function (nm) { return artMap[nm]; })
      .filter(function (src) { return !!src; });
    if (rep.length) return rep;
    var pat = window.Agari.decks[deckId].patterns[0];
    var srcs = [];
    (pat ? pat.cards : []).forEach(function (nm) {
      if (srcs.length < 4 && artMap[nm] && srcs.indexOf(artMap[nm]) < 0) srcs.push(artMap[nm]);
    });
    return srcs.length ? srcs : ['art/card-back.webp'];
  }
  // ヒーローの場面絵（再構築 rev.2 §4・判断点E(2)）：制作範囲はデッキ1
  // のみ。デッキ2〜6は同じ彫金フレームにリーダー肖像を暫定表示し、
  // ランダムは全デッキ肖像のコラージュを出す（画面上に暫定表記は
  // 出さない）
  var HERO_SCENES = { deck1: 'art/setup-scene-deck1.webp' };
  // ランダム専用ヒーロー：全デッキのリーダー肖像を帯状に並べた
  // コラージュ＋中央の「？」紋章（既存素材のみで構成。第1ラウンドの
  // 「大きなカード裏面＋小さい裏面」では他デッキの肖像画と並んで
  // 浮いて見えたための作り替え。再QA 実描画指摘）
  function buildHeroCollage(node) {
    var leaders = window.AgariLeaderArt || {};
    UI.deckList().forEach(function (d) {
      if (!leaders[d.id]) return;
      var img = document.createElement('img');
      img.src = leaders[d.id];
      img.alt = '';
      img.className = 'hc-img';
      node.appendChild(img);
    });
    var veil = document.createElement('div');
    veil.className = 'hc-veil';
    node.appendChild(veil);
    var mark = document.createElement('div');
    mark.className = 'hc-mark';
    mark.textContent = '？';
    node.appendChild(mark);
  }
  function updateSetupHero() {
    var id = V.selectedDeck;
    var entry = deckEntry(id);
    var art = el('hero-art');
    var collage = el('hero-collage');
    if (id === 'random') {
      if (art) art.hidden = true;
      if (collage) {
        collage.hidden = false;
        if (!collage.childElementCount) buildHeroCollage(collage);
      }
    } else {
      if (collage) collage.hidden = true;
      if (art) {
        art.hidden = false;
        art.src = HERO_SCENES[id] || (window.AgariLeaderArt || {})[id] ||
          'art/card-back.webp';
        art.alt = entry.name;
      }
    }
    var nameNode = el('hero-name');
    if (nameNode) nameNode.textContent = entry.name;
    var metaNode = el('hero-meta');
    if (metaNode) {
      var meta = '';
      if (id !== 'random' && window.Agari.decks[id]) {
        meta = window.Agari.decks[id].patterns.length + 'パターン';
      }
      metaNode.textContent = (meta ? meta + '／' : '') + (DECK_FEATURES[id] || '');
    }
    var fan = el('hero-fan');
    if (fan) {
      clear(fan);
      fanCardSrcs(id).forEach(function (src, i, arr) {
        var img = document.createElement('img');
        img.src = src;
        img.alt = '';
        img.className = 'fan-card fan-' + i + ' fan-n' + arr.length;
        fan.appendChild(img);
      });
    }
  }

  // 全部入り注記（対戦設定）：全部入りが全デッキへ展開されたため
  // （all-decks-redesign-spec.md）、デッキを問わずモードで出し分ける。
  // シンプル版は全部入り注記（再設計効果・公開市場・汎用探索）、
  // 上級版は公開市場・汎用探索が有効である旨の注記（効果は上級版の
  // フル効果のまま）。全部入りは標準ルールとして組み込まれているが、
  // 画面のどこにも表示が無いと「全部入り版が消えた」ように見える
  // ため、常時1行で明示する（再構築 rev.2 §6-9 S-11 の一般化）
  function updateFullsetNote() {
    var note = el('fullset-note');
    if (!note) return;
    var modeNode = document.querySelector('input[name="mode"]:checked');
    var mode = modeNode ? modeNode.value : 'simple';
    var badge = note.querySelector('.fullset-badge');
    var text = note.querySelector('.fullset-text');
    if (mode === 'simple') {
      if (badge) badge.textContent = '全部入り';
      if (text) text.textContent =
        'シンプル版は全部入りルール（公開市場・汎用探索・全カードに効果）です';
    } else {
      if (badge) badge.textContent = '市場・探索';
      if (text) text.textContent =
        '上級版でも公開市場・汎用探索が有効です（カード効果は上級版のまま）';
    }
    note.hidden = false;
  }
  V.updateFullsetNote = updateFullsetNote;

  // ホームの「選択中のデッキ」プラーク（静止画準拠）
  function renderHomePlaque() {
    var nameNode = el('plaque-name');
    if (!nameNode) return;
    var id = V.selectedDeck;
    nameNode.textContent = deckEntry(id).name;
    var thumbs = el('plaque-thumbs');
    if (!thumbs) return;
    clear(thumbs);
    var srcs = id === 'random'
      ? ['art/card-back.webp']
      : fanCardSrcs(id).slice(0, 3);
    srcs.forEach(function (src) {
      var img = document.createElement('img');
      img.src = src;
      img.alt = '';
      thumbs.appendChild(img);
    });
  }
  V.renderHomePlaque = renderHomePlaque;

  function buildDeckCards() {
    var wrap = el('opt-deck');
    clear(wrap);
    var entries = [{ id: 'random', name: 'ランダム' }].concat(UI.deckList());
    entries.forEach(function (d) {
      var b = h('button', 'deck-card' + (d.id === V.selectedDeck ? ' selected' : ''));
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', d.id === V.selectedDeck ? 'true' : 'false');
      // 「絵のある箱」サムネイル（P4）：各デッキのリーダー絵、ランダムはカード裏面
      var art = h('span', 'dc-art');
      var artSrc = d.id === 'random' ? 'art/card-back.webp' :
        (window.AgariLeaderArt || {})[d.id];
      if (artSrc) art.style.backgroundImage = "url('" + artSrc + "')";
      b.appendChild(art);
      b.appendChild(h('span', 'dc-name', d.name));
      var meta = '';
      if (d.id !== 'random' && window.Agari.decks[d.id]) {
        meta = window.Agari.decks[d.id].patterns.length + 'パターン';
      }
      var feat = DECK_FEATURES[d.id] || '';
      b.appendChild(h('span', 'dc-meta', (meta ? meta + '／' : '') + feat));
      b.addEventListener('click', function () {
        V.selectedDeck = d.id;
        // 選択を端末に保存する（再読み込み・再訪でも保持される）
        V.settings.deckId = d.id;
        V.saveSettings();
        wrap.querySelectorAll('.deck-card').forEach(function (c) {
          c.classList.remove('selected');
          c.setAttribute('aria-checked', 'false');
        });
        b.classList.add('selected');
        b.setAttribute('aria-checked', 'true');
        refreshLengthNote();
        updateSetupHero();
        updateFullsetNote();
      });
      wrap.appendChild(b);
    });
    updateSetupHero();
    updatePackageRowCue();
  }

  // パッケージ列の見切れ表示（§4）：まだ先がある間だけ右端フェード
  // （.has-more）を付け、末尾まで来たら外す。スクロールとリサイズ、
  // 列の再構築に追随する。
  // 第1ラウンドの実装は列の構築時（＝設定画面がまだ hidden で
  // clientWidth が 0 の時点）にだけ判定していたため、実ブラウザでは
  // 「続きなし」と誤判定したまま二度と再判定されず、フェードが
  // 一度も出なかった（再QA 実描画指摘）。対策として、(1) 寸法が
  // 取れない間は rAF で取り直し、(2) 画面遷移（body[data-screen]
  // の変化）を監視して設定画面が表示されるたびに再判定する
  function updatePackageRowCue() {
    var wrap = el('opt-deck');
    if (!wrap) return;
    if (!wrap.clientWidth) {
      if ((updatePackageRowCue._retries || 0) < 40) {
        updatePackageRowCue._retries = (updatePackageRowCue._retries || 0) + 1;
        if (window.requestAnimationFrame) {
          window.requestAnimationFrame(updatePackageRowCue);
        }
      }
      return;
    }
    updatePackageRowCue._retries = 0;
    var more = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 4;
    wrap.classList.toggle('has-more', more);
  }
  (function () {
    var wrap = el('opt-deck');
    if (!wrap || wrap.dataset.cueBound) return;
    wrap.dataset.cueBound = '1';
    wrap.addEventListener('scroll', updatePackageRowCue, { passive: true });
    window.addEventListener('resize', updatePackageRowCue);
    if (window.MutationObserver) {
      new MutationObserver(function () {
        if (document.body.getAttribute('data-screen') === 'screen-setup') {
          if (window.requestAnimationFrame) {
            window.requestAnimationFrame(updatePackageRowCue);
          } else {
            updatePackageRowCue();
          }
        }
      }).observe(document.body, {
        attributes: true, attributeFilter: ['data-screen']
      });
    }
  })();

  // ホームの「選択中のデッキ」プラークを、ホーム画面が表示される
  // たびに保存済みの選択（V.selectedDeck）へ合わせ直す。従来は
  // 初期表示と設定画面の「戻る」クリックでしか再描画されず、対戦
  // 終了後やメニュー離脱でホームに戻ると、保持されたデッキと
  // プラーク表示が食い違った（例：設定ではデッキ2保持なのに
  // ホーム表示は「ランダム」）
  (function () {
    if (!window.MutationObserver) return;
    new MutationObserver(function () {
      if (document.body.getAttribute('data-screen') === 'screen-home') {
        renderHomePlaque();
      }
    }).observe(document.body, {
      attributes: true, attributeFilter: ['data-screen']
    });
  })();

  function init() {
    buildDeckCards();
    ['mode', 'cpu', 'length'].forEach(function (name) {
      document.querySelectorAll('input[name="' + name + '"]').forEach(function (r) {
        r.addEventListener('change', function () {
          syncRadioClasses(name);
          if (name === 'mode') { refreshLengthNote(); updateFullsetNote(); }
          // 選択を端末に保存する（タイルの巡回もこの change を経由する）
          if (name === 'mode') V.settings.mode = r.value;
          if (name === 'cpu') V.settings.cpuLevel = r.value;
          if (name === 'length') V.settings.length = r.value;
          V.saveSettings();
        });
      });
      syncRadioClasses(name);
    });
    refreshLengthNote();
    updateFullsetNote();

    el('setup-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      showSetupError('');
      startFlow({
        deckId: V.selectedDeck,
        mode: document.querySelector('input[name="mode"]:checked').value,
        cpuLevel: document.querySelector('input[name="cpu"]:checked').value,
        length: document.querySelector('input[name="length"]:checked').value,
        choiceDraw: el('opt-choice-draw').checked
      });
    });

    // ===== 画面遷移（タイトル→ホーム→対戦設定／遊び方／設定） =====
    el('screen-title').addEventListener('click', function () {
      if (window.AgariSound) window.AgariSound.play('tap');
      showScreen('screen-home');
    });
    el('home-battle').addEventListener('click', function () { showScreen('screen-setup'); });
    // デッキ石板も対戦設定へ（デッキ選択は対戦設定の先頭にある）
    el('home-deck').addEventListener('click', function () { showScreen('screen-setup'); });
    // 選択中デッキのプラークも対戦設定へ
    el('home-deck-plaque').addEventListener('click', function () { showScreen('screen-setup'); });
    renderHomePlaque();
    el('home-howto').addEventListener('click', function () { showScreen('screen-howto'); });
    el('home-settings').addEventListener('click', function () {
      syncSettingsControls();
      showScreen('screen-settings');
    });
    el('howto-back').addEventListener('click', function () { showScreen('screen-home'); });
    el('settings-back').addEventListener('click', function () { showScreen('screen-home'); });
    el('setup-back').addEventListener('click', function () {
      renderHomePlaque();
      showScreen('screen-home');
    });

    // ===== 設定（localStorage保存。ui-common の V.settings が正） =====
    // 設定画面（screen-settings）と対戦中の一時停止シート（B-38）は
    // 同じ V.settings を編集する。片方で変えたらもう片方の表示も
    // syncSettingsControls で合わせる。
    el('opt-choice-draw').checked = V.settings.choiceDraw !== false;
    function applyFxSpeed(v) {
      V.settings.fxSpeed = v;
      V.settings.animation = v !== 'minimal';
      V.animEnabled = v !== 'minimal';
    }
    function syncSettingsControls() {
      var pairs = [
        ['set-skip-confirm', 'pause-skip-confirm', !!V.settings.skipConfirm, 'checked'],
        ['set-muted', 'pause-muted', !!V.settings.muted, 'checked'],
        ['set-speed', 'pause-speed', V.settings.fxSpeed || 'normal', 'value'],
        ['set-volume', 'pause-volume',
          String(Math.round((V.settings.volume == null ? 0.8 : V.settings.volume) * 100)), 'value']
      ];
      pairs.forEach(function (p) {
        [p[0], p[1]].forEach(function (id) {
          var node = el(id);
          if (node) node[p[3]] = p[2];
        });
      });
    }
    V.syncSettingsControls = syncSettingsControls;
    function bindSettingsControls(ids, kind) {
      var node = el(ids);
      if (!node) return;
      if (kind === 'skip') {
        node.addEventListener('change', function () {
          V.settings.skipConfirm = node.checked; V.saveSettings(); syncSettingsControls();
        });
      } else if (kind === 'speed') {
        // 演出速度（再構築 rev.2 §8 の新設設定）：3段階。通常／高速／最小限。
        // リロード後も保持され（localStorage）、対戦中の演出に反映される
        node.addEventListener('change', function () {
          applyFxSpeed(node.value);
          V.saveSettings(); syncSettingsControls();
        });
      } else if (kind === 'mute') {
        node.addEventListener('change', function () {
          V.settings.muted = node.checked; V.saveSettings(); syncSettingsControls();
        });
      } else if (kind === 'volume') {
        node.addEventListener('input', function () {
          V.settings.volume = Number(node.value) / 100; V.saveSettings(); syncSettingsControls();
        });
      }
    }
    bindSettingsControls('set-skip-confirm', 'skip');
    bindSettingsControls('pause-skip-confirm', 'skip');
    bindSettingsControls('set-speed', 'speed');
    bindSettingsControls('pause-speed', 'speed');
    bindSettingsControls('set-muted', 'mute');
    bindSettingsControls('pause-muted', 'mute');
    bindSettingsControls('set-volume', 'volume');
    bindSettingsControls('pause-volume', 'volume');
    syncSettingsControls();
    // 音量・ミュートの初期値をサウンド側へ反映する
    V.saveSettings();

    // ===== 設定タイル（再構築 rev.2 §4）：値タイルのタップで実ラジオを
    // 巡回させる。選択ドローはスイッチタイル（ON/OFF表示） =====
    var CPU_LABELS = { weak: '弱い', normal: 'ふつう', strong: '強い' };
    var LENGTH_LABELS = { quick: 'クイック', short: '短め', standard: '標準' };
    function cycleRadio(name, labels, valId) {
      var radios = Array.prototype.slice.call(
        document.querySelectorAll('input[name="' + name + '"]'));
      var idx = radios.findIndex(function (r) { return r.checked; });
      for (var step = 1; step <= radios.length; step++) {
        var next = radios[(idx + step) % radios.length];
        if (!next.disabled) {
          next.checked = true;
          next.dispatchEvent(new Event('change', { bubbles: true }));
          break;
        }
      }
      var cur = document.querySelector('input[name="' + name + '"]:checked');
      var valNode = el(valId);
      if (valNode && cur) valNode.textContent = labels[cur.value] || cur.value;
    }
    var tileCpu = el('tile-cpu');
    if (tileCpu) tileCpu.addEventListener('click', function () {
      cycleRadio('cpu', CPU_LABELS, 'tile-cpu-val');
    });
    var tileLength = el('tile-length');
    if (tileLength) tileLength.addEventListener('click', function () {
      cycleRadio('length', LENGTH_LABELS, 'tile-length-val');
    });
    var choiceBox = el('opt-choice-draw');
    var choiceVal = el('tile-choice-val');
    if (choiceBox && choiceVal) {
      var syncChoice = function () { choiceVal.textContent = choiceBox.checked ? 'ON' : 'OFF'; };
      choiceBox.addEventListener('change', syncChoice);
      syncChoice();
    }
    // 試合長タイルの表示は refreshLengthNote の自動切替（クイック不可→
    // 標準）にも追随させる
    var lengthRadios = document.querySelectorAll('input[name="length"]');
    lengthRadios.forEach(function (r) {
      r.addEventListener('change', function () {
        var cur = document.querySelector('input[name="length"]:checked');
        var v = el('tile-length-val');
        if (v && cur) v.textContent = LENGTH_LABELS[cur.value] || cur.value;
      });
    });

    // ===== 対戦設定の復元（端末保存から） =====
    // モード・CPU・試合長のラジオを前回の選択に戻す。change を発火
    // させることで、見た目の同期・注記・タイルの値表示まで既存の
    // 伝播に乗せる。デッキは V.selectedDeck を ui-common が復元済みで、
    // buildDeckCards がそれを初期選択として描いている。クイックが
    // 選べない組み合わせ（上級版・デッキ6）では refreshLengthNote が
    // 標準へ倒すので、その結果も含めて画面と保存値が一致する。
    (function restoreSetupSelections() {
      // 保存値は信用しない：セレクタ文字列に値を埋め込まず、実在する
      // ラジオを走査して value が一致するものだけを適用する。実在する
      // ラジオの値集合がそのままホワイトリストになるため、改ざん・破損
      // した保存値（引用符や角括弧を含む文字列等）でも例外にならず、
      // 値域外の値は単に無視される（S-01 対策）。
      function applyRadio(name, value) {
        if (!value) return;
        var radios = document.querySelectorAll('input[name="' + name + '"]');
        var r = null;
        for (var i = 0; i < radios.length; i++) {
          if (radios[i].value === value) { r = radios[i]; break; }
        }
        if (!r) return;
        if (!r.checked) {
          r.checked = true;
          r.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      applyRadio('mode', V.settings.mode);
      applyRadio('cpu', V.settings.cpuLevel);
      applyRadio('length', V.settings.length);
      var cpuVal = el('tile-cpu-val');
      var curCpu = document.querySelector('input[name="cpu"]:checked');
      if (cpuVal && curCpu) cpuVal.textContent = CPU_LABELS[curCpu.value] || curCpu.value;
      var lenVal = el('tile-length-val');
      var curLen = document.querySelector('input[name="length"]:checked');
      if (lenVal && curLen) lenVal.textContent = LENGTH_LABELS[curLen.value] || curLen.value;
      refreshLengthNote();
      updateFullsetNote();
      // refreshLengthNote がクイック不可の組み合わせを標準へ倒した
      // 場合など、実際にチェックされている値を保存値へ書き戻して
      // 画面と保存を一致させる
      ['mode', 'cpu', 'length'].forEach(function (name) {
        var cur = document.querySelector('input[name="' + name + '"]:checked');
        if (!cur) return;
        if (name === 'mode') V.settings.mode = cur.value;
        if (name === 'cpu') V.settings.cpuLevel = cur.value;
        if (name === 'length') V.settings.length = cur.value;
      });
      V.saveSettings();
    })();

    // 進捗・ログのシート開閉と、手札の並び替え
    el('progress-summary').addEventListener('click', function () { V.openSheet('progress'); });
    el('log-open').addEventListener('click', function () { V.openSheet('log'); });
    el('progress-close').addEventListener('click', V.closeSheet);
    el('log-close').addEventListener('click', V.closeSheet);
    el('detail-close').addEventListener('click', function () {
      if (V.closeCardDetail) V.closeCardDetail();
    });
    el('sheet-backdrop').addEventListener('click', V.closeSheet);
    // 一時停止シート（対戦メニュー。管理表 B-37／B-38）
    el('menu-open').addEventListener('click', function () { V.openPauseMenu(); });
    el('pause-close').addEventListener('click', function () { V.closePauseMenu(); });
    el('pause-resume').addEventListener('click', function () { V.closePauseMenu(); });
    el('pause-backdrop').addEventListener('click', function () { V.closePauseMenu(); });
    el('pause-quit').addEventListener('click', function () { V.showPauseConfirm(true); });
    el('pause-quit-no').addEventListener('click', function () { V.showPauseConfirm(false); });
    el('pause-quit-yes').addEventListener('click', function () { V.quitToHome(); });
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
