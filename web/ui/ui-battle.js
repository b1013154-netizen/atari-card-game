// あがりカードゲーム 画面（DOM担当）：対戦画面の描画・進捗・アクションとモーダル・結果表示。
// 共有状態と共有関数は ui-common.js が作る window.AgariView 経由で受け渡す。
// 読み込み順：ui-common.js → ui-battle.js → ui-setup.js
(function () {
  'use strict';

  var V = window.AgariView;
  var G = V.G;
  var UI = V.UI;
  var SP = V.SP;
  var el = V.el;
  var h = V.h;
  var clear = V.clear;
  var describeEffect = V.describeEffect;
  var showScreen = V.showScreen;
  var logLine = V.logLine;
  var syncEngineLog = V.syncEngineLog;
  var autoNoteText = V.autoNoteText;
  var cardEl = V.cardEl;
  var miniCard = V.miniCard;

  // ===== 対戦画面の描画 =====
  // 第2次仕様 第3項：対面構造（上＝相手リーダー帯／中央＝テーブル／下＝自分）。
  // ゾーンの箱は廃止し、全面プレイマットの上に要素を置く（S-03）。
  function render() {
    if (!V.session) return;
    var st = V.session.state;
    var me = st.players[0];
    var opp = st.players[1];

    // ラウンド／対戦の終了局面では、進行中のドラッグを安全に解除する
    // （P1/F-01：状態が変わった後のドロップで誤動作させない）
    if (V.dragState && (st.phase === 'roundEnd' || st.phase === 'matchEnd' ||
        st.phase === 'setup')) {
      cancelDrag();
    }

    // ステータスバー：ラウンド・デッキ・モード（スコアはリーダー帯へ移設）
    var bar = el('match-bar');
    clear(bar);
    bar.appendChild(h('span', 'sub-info', 'R' + st.round + '/' + st.config.roundsTotal));
    bar.appendChild(h('span', 'sub-info',
      '上がり ' + st.agariCounts[0] + '-' + st.agariCounts[1] + '／' +
      st.deckData.name + '／' + (st.config.mode === 'simple' ? 'シンプル版' : '上級版')));

    // 相手リーダー帯（S-01/S-02）：肖像＋累計スコアを対で見せる
    renderLeaderPortrait(el('opp-leader'), st);
    el('opp-score').textContent = st.scores[1] + '点';
    el('opp-status').textContent =
      '完成 ' + opp.completed.length + 'つ' +
      (opp.shields.length ? '／シールド×' + opp.shields.length : '') +
      (G.barrierActive(st, 1) ? '／結界' : '');
    var oppHand = el('opp-hand');
    clear(oppHand);
    for (var i = 0; i < opp.hand.length; i++) {
      oppHand.appendChild(h('span', 'back-sliver'));
    }
    oppHand.appendChild(h('span', 'backs-count', String(opp.hand.length)));
    renderCompletedStrip(el('opp-completed'), opp, 1);
    // スペシャル残りは完成ストリップ行の右端に表示する（リーダー帯は2行に
    // 収めるための移設。QA欠陥1対応）
    var oppLeft = opp.specials.filter(function (s) { return !s.used; }).length;
    el('opp-specials').textContent = 'スペシャル残り ' + oppLeft + '枚（非公開）';

    // 中央：ターン帯＋山札（束の見た目）・捨て札を1か所に集約
    el('deck-count').textContent = st.deck.length + '';
    var deckVisual = el('deck-visual');
    if (deckVisual) deckVisual.classList.toggle('deck-empty', st.deck.length === 0);
    var dt = el('discard-top');
    clear(dt);
    if (st.discardPile.length) {
      var topId = st.discardPile[st.discardPile.length - 1];
      var topName = st.cards[topId];
      var topSpent = G.isSpentInstance(st, topId);
      // UI-H04：名前だけでなく実インスタンスIDと使用済み状態を詳細へ渡す
      // （使用済みなら詳細に「使用済み」の注記が出る）。PCホバーも統一（H02）
      var topCard = cardEl(topName, {
        spent: topSpent,
        note: topSpent ? '使用済' : null,
        onClick: function () { showCardDetail(topName, { owner: 0, instanceId: topId }); }
      });
      if (fxHiddenActive('discard:' + topId)) topCard.style.visibility = 'hidden';
      attachDetailHover(topCard, topName, 0, topId);
      dt.appendChild(topCard);
    } else {
      dt.appendChild(h('span', 'mini-card none', 'なし'));
    }
    var banner = el('turn-banner');
    banner.textContent =
      st.phase === 'matchEnd' ? '対戦終了' :
      st.phase === 'roundEnd' ? 'ラウンド終了' :
      st.current === 0 ? 'あなたのターン' : 'CPUのターン';
    banner.className = 'turn-banner' +
      (st.phase === 'draw' || st.phase === 'action'
        ? (st.current === 0 ? ' my-turn' : ' cpu-turn') : '');

    // 自分のリーダー帯：肖像＋累計スコア＋状態
    renderMyPortrait(el('my-leader'));
    el('my-score').textContent = st.scores[0] + '点';
    el('my-status').textContent =
      '手札 ' + me.hand.length + '枚／完成 ' + me.completed.length + 'つ' +
      (me.shields.length ? '／シールド×' + me.shields.length : '') +
      (G.barrierActive(st, 0) ? '／結界が有効' : '');
    // 手札枚数チップ「◯/上限」（UI再設計3 仕様4項）。上限はモード別
    var hc = el('hand-count');
    if (hc) hc.textContent = me.hand.length + '/' + UI.handLimit(st);
    renderCompletedStrip(el('my-completed'), me, 0);
    renderMySpecials();
    renderHand();
    renderActions();
    renderProgress();
    renderEndTurnBtn();
    // 詳細パネルは開いたままアクションが解決されることがあるため、毎回
    // 最新の状態で組み直す（開いていないときは案内文になる。QA軽微指摘1）
    buildDetail();
    maybeTurnFlash(st);
    maybeDeclareCutin(st);
  }

  // 宣言可能への遷移でカットインを出す（UI再設計3 仕様3項）。
  // 自分の行動フェーズで、宣言候補が「無い→有る」に変わった瞬間だけ。
  // CPU再生中（busy）や相手ターンでは出さない。
  function maybeDeclareCutin(st) {
    var declarable = !V.busy && st.current === 0 && st.phase === 'action' &&
      G.listLegalDeclarations(st, 0).length > 0;
    if (declarable && !V.wasDeclarable) {
      V.declarePulse = true;
      // renderActions はこの関数より先に走るため、遷移した描画では
      // ボタン生成時に declarePulse がまだ立っていない。生成済みの
      // 主ボタンへ直接クラスを足し、同じ描画でパルスを始める（D-02）
      var dm = document.querySelector('#declare-bar .declare-main');
      if (dm) dm.classList.add('declare-pulse');
      showCutin('宣言できる！');
      if (window.AgariSound) window.AgariSound.play('reach');
    }
    if (!declarable) V.declarePulse = false;
    V.wasDeclarable = declarable;
  }
  var cutinTimer = null;
  function showCutin(text) {
    var node = el('cutin-banner');
    if (!node) return;
    node.querySelector('.cutin-text').textContent = text;
    node.hidden = false;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
    clearTimeout(cutinTimer);
    cutinTimer = setTimeout(function () {
      node.hidden = true;
      node.classList.remove('show');
    }, 1100);
  }

  // リーチ状態（あと1枚で完成）の役と、その役の手札側カードの集合
  // （UI再設計3 仕様3項）。完成不可と確定した役はリーチに含めない。
  function reachInfo(st, p) {
    var status = G.patternStatus(st, p);
    var patternIds = {};
    var haveNames = {};
    status.forEach(function (s) {
      if (s.completedCount > 0) return;
      if (s.missing.length !== 1) return;
      if (s.availability === 'impossible') return;
      patternIds[s.patternId] = true;
      s.have.forEach(function (nm) { haveNames[nm] = true; });
    });
    return { patternIds: patternIds, haveNames: haveNames };
  }

  // リーダー肖像（第2次仕様 第8項）：leader-art.js の差し替えマップで解決し、
  // 暫定はデッキ代表カード絵の円形切り抜き。絵が無ければ頭文字メダリオン。
  function renderLeaderPortrait(node, st) {
    if (!node) return;
    clear(node);
    var url = V.leaderArtUrl(st.deckData.id);
    var cardName = V.leaderCardName(st.deckData.id);
    if (url) {
      var img = document.createElement('img');
      img.src = url;
      img.alt = cardName || 'リーダー';
      node.appendChild(img);
    } else {
      node.appendChild(h('span', 'leader-initial', (cardName || 'CPU').charAt(0)));
    }
  }
  function renderMyPortrait(node) {
    if (!node) return;
    clear(node);
    node.appendChild(h('span', 'leader-initial', 'あ'));
  }

  // 完成パターンを「実カードの組」でテーブル上に置く（第2次仕様3-1）。
  // 表示は実際に充当された rec.cardIds が正（UI-H04）。役定義の構成と
  // 異なるカード（ジョーカー・粘土等の代用）には「代用」マークを付け、
  // 本来の構成は役の詳細側（進捗パネル・詳細パネル）で見せる。
  // ミニカードはタップ／PCホバーで詳細パネルを開く（7-2＋UI-H02）。
  function renderCompletedStrip(node, pl, owner) {
    clear(node);
    var st = V.session.state;
    if (!pl.completed.length) {
      node.appendChild(h('span', 'strip-none', 'まだなし'));
      return;
    }
    pl.completed.forEach(function (rec) {
      var pat = st.deckData.patterns.filter(function (x) { return x.id === rec.patternId; })[0];
      var set = h('div', 'completed-set');
      rec.cardIds.forEach(function (id, idx) {
        var nm = st.cards[id];
        var isSub = !!pat && pat.cards.indexOf(nm) < 0;
        var mini = h('div', 'set-mini');
        var artMap = window.AgariCardArt || {};
        if (artMap[nm]) {
          var img = document.createElement('img');
          img.src = artMap[nm];
          img.alt = nm;
          img.draggable = false;
          mini.appendChild(img);
        } else {
          mini.appendChild(h('span', 'mini-initial', nm.charAt(0)));
        }
        if (isSub) {
          mini.classList.add('sub');
          mini.appendChild(h('span', 'mini-sub', '代用'));
        }
        mini.title = nm + (isSub ? '（代用）' : '');
        mini.addEventListener('click', function () {
          showCardDetail(nm, { owner: owner, instanceId: id });
        });
        attachDetailHover(mini, nm, owner, id);
        // 演出の着地点になっている間は実カードを隠す（UI-M02）
        if (fxHiddenActive('mini:' + owner + ':' + rec.patternId + ':' + idx)) {
          mini.style.visibility = 'hidden';
        }
        set.appendChild(mini);
      });
      var label = (pat ? pat.name : rec.patternId) + ' ' + rec.baseScore + '点' +
        (rec.addBonus ? '+' + rec.addBonus : '') + (rec.halved ? '・半減' : '');
      set.appendChild(h('span', 'set-label', label));
      node.appendChild(set);
    });
  }

  function renderMySpecials() {
    var st = V.session.state;
    var node = el('my-specials');
    clear(node);
    st.players[0].specials.forEach(function (entry) {
      var def = SP.byId[entry.id];
      var chip = h('span', 'special-chip' + (entry.used ? ' used' : ''),
        def ? def.name : entry.id);
      chip.appendChild(h('small', '', entry.used ? '使用済み' :
        describeEffect(def ? def.effect : null)));
      // 詳細ボタン（第2次仕様7-2：スペシャル棚も詳細の対象。使用クリックとは分離）
      var infoBtn = h('span', 'chip-info', 'i');
      infoBtn.title = 'スペシャル詳細';
      infoBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        showSpecialDetail(entry);
      });
      chip.appendChild(infoBtn);
      // UI-H01：本体タップでは即使用しない。詳細を開き、詳細内の
      // 「使用する」ボタンで確定する（誤操作で消費しないため）。
      // ただし確認省略ONのときは、本体タップでそのまま使う
      // （UI再設計3 仕様2項。使えないスペシャルは従来通り詳細で理由を見る）。
      if (specialUsableNow(st, entry)) chip.classList.add('usable');
      else chip.classList.add('plain');
      chip.classList.add('clickable');
      chip.addEventListener('click', function () {
        if (V.settings.skipConfirm && specialUsableNow(st, entry)) {
          runAction({ type: 'special', specialId: entry.id });
          return;
        }
        showSpecialDetail(entry);
      });
      node.appendChild(chip);
      node.appendChild(document.createTextNode(' '));
    });
  }

  // 手札の表示順（表示専用。エンジンの手札配列そのものは変えない。仕様5項）
  function sortedHandIds(st) {
    var ids = st.players[0].hand.slice();
    if (V.handSortMode === 'name') {
      ids.sort(function (a, b) {
        return st.cards[a] < st.cards[b] ? -1 : st.cards[a] > st.cards[b] ? 1 : 0;
      });
    } else if (V.handSortMode === 'pattern') {
      // パターン関連順：どれかのパターンの「手札にある」カードを先に、
      // その中では最も不足の少ないパターン順、同順位は名前順。
      var status = G.patternStatus(st, 0);
      var rank = {};
      status.forEach(function (s) {
        s.have.forEach(function (nm) {
          if (rank[nm] == null || s.missing.length < rank[nm]) rank[nm] = s.missing.length;
        });
      });
      ids.sort(function (a, b) {
        var ra = rank[st.cards[a]] == null ? 999 : rank[st.cards[a]];
        var rb = rank[st.cards[b]] == null ? 999 : rank[st.cards[b]];
        if (ra !== rb) return ra - rb;
        return st.cards[a] < st.cards[b] ? -1 : st.cards[a] > st.cards[b] ? 1 : 0;
      });
    }
    return ids;
  }

  // 手札ラック（第2次仕様 第5項）：麻雀牌式に全カードを重ねず並べる。
  // 適応型2段：7枚以下は1段（大きく）、8〜14枚は2段。カード実寸は
  // コンテナ実測幅から計算し、全カードの絵と名前が常時判読できる幅を保つ。
  // 段数と実寸の決定は V.rackLayout（ui-common.js）に寄せ、広い画面でも
  // 66×92で1段に収まらない幅では2段にする（UI-H05：実利用可能幅が基準。
  // clientWidth が取れない環境では、広い画面＝画面幅−432px（QA検算の
  // レイアウト控除）、狭い画面＝画面幅−14px（メイン列とラックのpadding）
  // で見積もる）。
  function renderHand() {
    var st = V.session.state;
    var node = el('my-hand');
    clear(node);
    // 完成宣言に使えるカードのハイライト用（仕様P-04）
    var declareCards = {};
    if (!V.busy && st.current === 0 && st.phase === 'action' && !V.pickMode) {
      G.listLegalDeclarations(st, 0).forEach(function (c) {
        c.cardIds.forEach(function (id) { declareCards[id] = true; });
      });
    }
    var ids = sortedHandIds(st);
    var reach = reachInfo(st, 0);
    var n = ids.length;
    var wide = window.innerWidth > 980;
    // clientWidth はラックの横padding（2px×2）を含むため、そのぶんを差し
    // 引いて実際の行幅で計算する（QA軽微指摘3：閾値ちょうどで余裕ゼロの解消）
    var avail = node.clientWidth ? node.clientWidth - 4
      : (wide ? Math.max(200, window.innerWidth - 432)
              : Math.max(200, window.innerWidth - 14));
    var layout = V.rackLayout(avail, n, wide);
    var cardW = layout.cardW, cardH = layout.cardH;
    var rows = [];
    var pos = 0;
    layout.rows.forEach(function (count) {
      rows.push(ids.slice(pos, pos + count));
      pos += count;
    });
    if (!rows.length) rows = [[]];
    node.classList.toggle('rack-2row', rows.length === 2);
    // 進行操作（効果・捨て札の選択）ができるのは自分の行動フェーズだけ。
    // 詳細の閲覧はそれと分離し、手番・フェーズ・実行中を問わず許可する
    // （UI-H02：ドロー前・配札直後・CPUターン中でもタップで見れる）。
    var canOperate = !V.busy && st.current === 0 && st.phase === 'action';
    rows.forEach(function (rowIds) {
      var row = h('div', 'rack-row');
      rowIds.forEach(function (id) {
        var name = st.cards[id];
        var spent = G.isSpentInstance(st, id);
        var opts = { spent: spent, note: spent ? '使用済み' : null, dataIid: id };
        if (declareCards[id]) opts.extraClass = 'declare-hint';
        // リーチ役の手札側カードは光らせる（UI再設計3 仕様3項）
        if (reach.haveNames[name]) {
          opts.extraClass = (opts.extraClass ? opts.extraClass + ' ' : '') + 'reach-glow';
        }
        // 捨て札モードでは対象の手札全体を光らせる（仕様4項）
        if (canOperate && V.pickMode === 'discard') {
          opts.extraClass = (opts.extraClass ? opts.extraClass + ' ' : '') + 'discard-target';
        }
        if (canOperate && V.pickMode === 'effect') {
          if (UI.cardEffectUsable(st, 0, id)) {
            // 1回目のタップで持ち上げ、ドックに名前と効果文を出す
            // （UI-H01）。確定はドックの「この効果を使う」ボタンだけ。
            // 選択中のカードの再タップは即発動にせず選択解除にする
            // （P1/F-03：詳細を再確認するつもりの2タップ目で効果が
            // 発動してしまう事故の廃止。GPT F-03 の「再タップ即発動は
            // 廃止」に対応）。
            // 確認省略ONのときは1タップで即使用する（UI再設計3 仕様2項。
            // ただし開示型の効果は runAction 側で発動確認が入る）。
            if (V.effectPickId === id) opts.selected = true;
            opts.onClick = function () {
              if (V.settings.skipConfirm) {
                V.pickMode = null;
                V.effectPickId = null;
                V.effectDenyId = null;
                V.inspectId = null;
                runAction({ type: 'cardEffect', cardId: id });
              } else if (V.effectPickId === id) {
                V.effectPickId = null;
                showCardDetail(name, { owner: 0, instanceId: id, silent: true });
                render();
              } else {
                V.effectPickId = id;
                V.effectDenyId = null;
                showCardDetail(name, { owner: 0, instanceId: id, silent: true });
                render();
              }
            };
          } else {
            // 使えないカード：消費はせず、理由をドックに表示する（UI-H01）
            if (V.effectDenyId === id) opts.extraClass = (opts.extraClass ? opts.extraClass + ' ' : '') + 'inspected';
            opts.onClick = function () {
              V.effectPickId = null;
              V.effectDenyId = id;
              showCardDetail(name, { owner: 0, instanceId: id, silent: true });
              render();
            };
          }
        } else if (canOperate && V.pickMode === 'discard') {
          opts.selected = !!V.discardSelection[id];
          opts.onClick = function () {
            if (V.discardSelection[id]) delete V.discardSelection[id];
            else V.discardSelection[id] = true;
            showCardDetail(name, { owner: 0, instanceId: id, silent: true });
            render();
          };
        } else if (!V.pickMode) {
          // 閲覧専用：1タップで詳細パネルを開く（第2次仕様7-2＋UI-H02）
          if (V.inspectId === id) opts.extraClass = (opts.extraClass ? opts.extraClass + ' ' : '') + 'inspected';
          opts.onClick = function () {
            V.inspectId = V.inspectId === id ? null : id;
            if (V.inspectId === id) showCardDetail(name, { owner: 0, instanceId: id });
            else closeCardDetail();
            render();
          };
        }
        var d = cardEl(name, opts);
        if (name.length >= 11) d.classList.add('nl-long');
        else if (name.length >= 8) d.classList.add('nl-mid');
        if (cardW >= 60) d.classList.add('rack-lg');
        d.style.width = cardW + 'px';
        d.style.height = cardH + 'px';
        // 演出の着地点になっている間は実カードを隠す（UI-M02）
        if (fxHiddenActive('hand:' + id)) d.style.visibility = 'hidden';
        attachDetailHover(d, name, 0, id);
        // ドラッグ操作（UI再設計3 仕様2項）：自分の行動フェーズで、
        // 捨て札モード以外のときに場へドラッグできる
        if (canOperate && V.pickMode !== 'discard') {
          d.classList.add('draggable');
          attachDrag(d, id);
        }
        row.appendChild(d);
      });
      node.appendChild(row);
    });
    var sortBtn = el('hand-sort');
    if (sortBtn) {
      sortBtn.textContent = '並び替え：' +
        (V.handSortMode === 'name' ? '名前順' : V.handSortMode === 'pattern' ? 'パターン関連順' : 'そのまま');
    }
  }

  // ===== ドラッグ操作（UI再設計3 仕様2項＋P1/F-01・F-02で構造改善） =====
  // Pointer Events でタッチ／マウス共通に扱う。一定距離を超えたら
  // ドラッグ開始とし、カードの複製（ゴースト）がポインタに追随する。
  // ドラッグ中に出る広いドロップ領域（#drop-area）の上で離すと
  // 文脈に合った行動に入り、対象外で離すとキャンセルして手札に戻る。
  //
  // P1での作り替え（調査A-1の構造欠陥への対応）：
  // 旧実装はキャプチャとリスナーをカード要素自身に付けていたため、
  // ドラッグ中の render()（演出復帰タイマー等）で要素が作り直される
  // とキャプチャが解放され、pointerup が届かず dragState が残留して
  // その対戦中ずっとドラッグ不能になった。新しい構造は：
  // - リスナーは document に付け、キャプチャは再描画で消えない固定
  //   レイヤー（#drag-layer）に取る。対象はDOM要素でなく物理
  //   カードIDで管理し、ゴーストも #drag-layer 内に置く
  // - ドラッグ中の手札ラック再描画は「保留しない」方式を選んだ。
  //   リスナー・ゴースト・状態のどれもラック内に無いため、再描画
  //   されてもドラッグは壊れない（保留方式は演出復帰の遅延や
  //   状態不整合の温床になるため採らない）。代わりにドロップ時点で
  //   対象カードの存在と操作の合法性を再検証する
  // - pointercancel / lostpointercapture / 画面回転（resize）/
  //   ウィンドウの blur / タブ非表示 / ラウンド終了でも、必ず
  //   finishDrag(null) で状態を解除する
  var DRAG_THRESHOLD = 12; // ドラッグ開始とみなす移動量（マンハッタン距離）
  function dragLayer() { return el('drag-layer'); }

  function attachDrag(elm, id) {
    elm.addEventListener('pointerdown', function (ev) {
      if (V.busy || V.currentRunner || V.dragState) return;
      if (ev.button != null && ev.button !== 0) return;
      var rect = elm.getBoundingClientRect();
      var drag = {
        id: id,
        pointerId: ev.pointerId,
        startX: ev.clientX, startY: ev.clientY,
        active: false,
        ghost: null,
        // 要素が作り直されてもゴーストを作れるよう、見た目と寸法は
        // pointerdown 時点で控える
        snapshot: elm.cloneNode(true),
        width: rect.width, height: rect.height,
        area: null
      };
      V.dragState = drag;
      var layer = dragLayer();
      if (layer && ev.pointerId != null && layer.setPointerCapture) {
        try { layer.setPointerCapture(ev.pointerId); }
        catch (e) { /* 取れなくても document のリスナーで追える */ }
      }
      document.addEventListener('pointermove', onDragMove);
      document.addEventListener('pointerup', onDragUp);
      document.addEventListener('pointercancel', onDragCancel);
      if (layer) layer.addEventListener('lostpointercapture', onDragLostCapture);
    });
  }

  function onDragMove(ev) {
    var drag = V.dragState;
    if (!drag || ev.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.abs(ev.clientX - drag.startX) +
          Math.abs(ev.clientY - drag.startY) < DRAG_THRESHOLD) return;
      activateDrag(drag);
    }
    if (drag.ghost) {
      drag.ghost.style.left = (ev.clientX - drag.width / 2) + 'px';
      drag.ghost.style.top = (ev.clientY - drag.height * 0.7) + 'px';
    }
    var inside = pointInDragArea(drag, ev.clientX, ev.clientY);
    var area = el('drop-area');
    if (area) area.classList.toggle('hot', inside);
    var zone = el('drop-zone');
    if (zone) zone.classList.toggle('drop-hot', inside);
  }

  function activateDrag(drag) {
    drag.active = true;
    drag.area = computeDropArea();
    var g = drag.snapshot;
    g.classList.add('drag-ghost');
    g.style.width = drag.width + 'px';
    g.style.height = drag.height + 'px';
    var layer = dragLayer();
    if (layer) layer.appendChild(g);
    else document.body.appendChild(g);
    drag.ghost = g;
    showDropArea(drag.area);
    var zone = el('drop-zone');
    if (zone) zone.classList.add('drop-ready');
  }

  // ドロップ領域（P1/F-02）：中央ゾーンの矩形を土台に、縦は画面の
  // 約32%まで広げる（ゾーン自体が既にそれ以上ならそのまま使う）。
  // 矩形が取れない環境（幅・高さとも0）ではゾーン矩形そのものに
  // 縮退する（従来の判定と一致させるための劣化動作）。
  function computeDropArea() {
    var zone = el('drop-zone');
    var zr = zone && zone.getBoundingClientRect
      ? zone.getBoundingClientRect() : null;
    if (!zr) return null;
    if (!zr.width && !zr.height) {
      return { left: zr.left, top: zr.top, right: zr.right, bottom: zr.bottom };
    }
    var vw = window.innerWidth || zr.right;
    var vh = window.innerHeight || zr.bottom;
    var cy = (zr.top + zr.bottom) / 2;
    var targetH = Math.max(zr.height, Math.round(vh * 0.32));
    var top = cy - targetH / 2;
    var bottom = cy + targetH / 2;
    if (bottom > vh - 6) { top -= bottom - (vh - 6); bottom = vh - 6; }
    if (top < 6) top = 6;
    return {
      left: Math.max(6, zr.left - 8), top: top,
      right: Math.min(vw - 6, zr.right + 8), bottom: bottom
    };
  }
  function showDropArea(area) {
    var node = el('drop-area');
    if (!node || !area) return;
    node.style.left = area.left + 'px';
    node.style.top = area.top + 'px';
    node.style.width = (area.right - area.left) + 'px';
    node.style.height = (area.bottom - area.top) + 'px';
    node.classList.remove('hot');
    node.hidden = false;
  }
  function hideDropArea() {
    var node = el('drop-area');
    if (node) { node.hidden = true; node.classList.remove('hot'); }
  }
  function pointInDragArea(drag, x, y) {
    var a = drag.area;
    if (!a) return false;
    return x >= a.left && x <= a.right && y >= a.top && y <= a.bottom;
  }

  function onDragUp(ev) {
    var drag = V.dragState;
    if (!drag || ev.pointerId !== drag.pointerId) return;
    finishDrag(ev);
  }
  function onDragCancel(ev) {
    var drag = V.dragState;
    if (!drag) return;
    if (ev.pointerId != null && drag.pointerId != null &&
        ev.pointerId !== drag.pointerId) return;
    finishDrag(null);
  }
  function onDragLostCapture() {
    if (V.dragState) finishDrag(null);
  }

  // ドラッグの終了処理。up が null のときはキャンセル（手札に戻る）。
  // どの経路でも必ずリスナー・ゴースト・領域表示・dragState を
  // 片付ける（残留させないことが F-01 の要）。
  function finishDrag(up) {
    var drag = V.dragState;
    if (!drag) return;
    document.removeEventListener('pointermove', onDragMove);
    document.removeEventListener('pointerup', onDragUp);
    document.removeEventListener('pointercancel', onDragCancel);
    var layer = dragLayer();
    if (layer) layer.removeEventListener('lostpointercapture', onDragLostCapture);
    if (drag.ghost && drag.ghost.parentNode) {
      drag.ghost.parentNode.removeChild(drag.ghost);
    }
    hideDropArea();
    var zone = el('drop-zone');
    if (zone) zone.classList.remove('drop-ready', 'drop-hot');
    V.dragState = null;
    if (!drag.active) return; // ただのタップ（クリック処理に任せる）
    V.suppressClickUntil = Date.now() + 400;
    if (!up) return; // キャンセル：何も起きない
    if (!pointInDragArea(drag, up.clientX, up.clientY)) return; // 領域外＝キャンセル
    // ドロップ時点の再検証（F-01）：ドラッグ中に状態が変わって
    // いたら出さずにキャンセルする
    if (!V.session || V.busy || V.currentRunner) return;
    var st = V.session.state;
    if (st.current !== 0 || st.phase !== 'action') return;
    if (st.players[0].hand.indexOf(drag.id) < 0) return;
    dropCardToField(drag.id);
  }
  // 外部要因からの安全な解除（回転・タブ切替・ラウンド終了など）
  function cancelDrag() {
    if (V.dragState) finishDrag(null);
  }
  window.addEventListener('resize', cancelDrag);
  window.addEventListener('blur', cancelDrag);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) cancelDrag();
  });

  // 場へドロップしたカードの行動（UI再設計3 仕様2項＋UI3-H02で
  // タップ経路と統一）。ドロップで選べる行動をまず列挙し、
  // 「どの行動をするか」の選択は確認省略の設定でも省略しない：
  // - 行動が複数ある（宣言候補が複数／宣言と効果の両方が可能）
  //   → 選択シートで候補を列挙し、プレイヤーに選ばせる
  // - 行動が1つだけ
  //   → 確認省略ONなら即実行、OFFなら選択シートで行動内容を示して
  //     確定させる（タップ経路の確定手順に相当）
  // - 行動が無い → 理由を出して手札に戻す
  // 効果モード中のドロップは、そのカードの効果使用だけが行動になる
  // （タップ経路でモード中にタップするのと同じ扱い）。
  function dropCardToField(id) {
    var st = V.session.state;
    if (V.busy || st.current !== 0 || st.phase !== 'action') return;
    var name = st.cards[id];
    if (V.pickMode === 'discard') return; // 捨て札モードではドラッグ自体が付かない（保険）
    var actions = [];
    if (V.pickMode === 'effect') {
      if (!UI.cardEffectUsable(st, 0, id)) {
        // 使えないカード：消費はせず、理由をドックに表示する（UI-H01）
        V.effectPickId = null;
        V.effectDenyId = id;
        showCardDetail(name, { owner: 0, instanceId: id, silent: true });
        render();
        return;
      }
      actions.push({ kind: 'effect' });
    } else {
      G.listLegalDeclarations(st, 0).filter(function (c) {
        return c.cardIds.indexOf(id) >= 0;
      }).forEach(function (c) { actions.push({ kind: 'declare', candidate: c }); });
      if (UI.cardEffectUsable(st, 0, id)) actions.push({ kind: 'effect' });
    }
    if (!actions.length) {
      V.noticeText = name + ' は今は場に出せません（' + effectDenyReason(st, id) + '）';
      V.inspectId = id;
      showCardDetail(name, { owner: 0, instanceId: id, silent: true });
      render();
      return;
    }
    if (actions.length === 1 && V.settings.skipConfirm) {
      // 確認を経ていない即実行（P1/F-03：開示型の効果なら runAction
      // 側で発動確認が入る）
      executeDropAction(id, actions[0], false);
      return;
    }
    showDropChoice(id, actions);
  }

  // ドロップで確定した行動の実行（宣言／効果で、タップ経路の
  // runAction 呼び出しと揃える）。explicit は「選択シートで行動を
  // 明示的に選んだ」場合に true（P1/F-03 の発動確認を二重に出さない）
  function executeDropAction(id, action, explicit) {
    if (action.kind === 'declare') {
      V.inspectId = null;
      runAction({
        type: 'declare', patternId: action.candidate.patternId,
        cardIds: action.candidate.cardIds
      });
    } else {
      V.pickMode = null;
      V.effectPickId = null;
      V.effectDenyId = null;
      V.inspectId = null;
      runAction({ type: 'cardEffect', cardId: id }, { explicit: !!explicit });
    }
  }

  // ドロップしたカードの選択肢提示（UI3-H02）：タップ経路と同じ
  // 「候補そのものを選ぶ」行為を、モーダル（〜980px ではボトム
  // シート）で出す。キャンセルするとカードは手札に戻る（何も起きない）
  function showDropChoice(id, actions) {
    var st = V.session.state;
    var name = st.cards[id];
    openModal(name + ' をどう使いますか？');
    var row = h('div', 'row');
    actions.forEach(function (a) {
      var label;
      if (a.kind === 'declare') {
        var c = a.candidate;
        var pat = st.deckData.patterns.filter(function (x) { return x.id === c.patternId; })[0];
        label = '完成宣言：' + (pat ? pat.name : c.patternId) + '（' + c.score + '点）' +
          (c.usesJoker ? '［ジョーカー使用］' : '') + (c.usesWild ? '［粘土使用］' : '');
      } else {
        label = 'カード効果を使う：' + describeEffect(G.cardEffectFor(st, name));
      }
      var b = h('button', '', label);
      b.addEventListener('click', function () {
        closeModal();
        executeDropAction(id, a, true);
      });
      row.appendChild(b);
    });
    el('modal-body').appendChild(row);
    modalButton('手札に戻す', false, function () { closeModal(); render(); });
  }

  // 効果モードで使えないカードの理由（UI-H01）。最終判定はエンジン側で、
  // ここは表示用の切り分け（使えるかは UI.cardEffectUsable が前提）。
  function effectDenyReason(st, id) {
    if (G.isSpentInstance(st, id)) {
      return '使用済みのカードは、このラウンドは効果に使えません';
    }
    if (!UI.effectFrameAvailable(st, 'card')) {
      return 'このターンのカード効果は使用済みです';
    }
    var def = st.deckData.cardEffects[st.cards[id]];
    if (st.config.mode === 'simple' && def && !def.simple) {
      return 'シンプル版では効果がありません';
    }
    return 'このカードには効果がありません';
  }

  // スペシャルが今使えない理由（UI-H01）。使用可否の事前判定は
  // UI.specialUsableForDisplay（確定判定はエンジン側）。
  function specialDenyReason(st, entry) {
    if (entry.used) return '使用済み（この対戦ではもう使えません）';
    if (V.busy || st.current !== 0 || st.phase !== 'action') {
      return '自分のターンの行動フェーズでのみ使えます';
    }
    if (!UI.effectFrameAvailable(st, 'special')) {
      return 'このターンの効果枠は使用済みです';
    }
    return '今は使える条件を満たしていません';
  }
  // スペシャルが詳細内のボタンから今すぐ使える状態か（UI-H01）
  function specialUsableNow(st, entry) {
    return !!entry && !entry.used && !V.busy && st.current === 0 &&
      st.phase === 'action' && UI.specialUsableForDisplay(st, 0, entry);
  }

  function renderActions() {
    var st = V.session.state;
    var bar = el('action-bar');
    clear(bar);
    var dbar = el('declare-bar');
    clear(dbar);
    var dock = el('action-dock');
    if (dock) dock.classList.remove('has-declare');
    // 宣言時／捨て札モード時のレイアウト圧縮は .game-main のクラスで
    // 伝える（:has 非対応端末でも効かせるため。components.css の
    // .gm-declare／.gm-discard ルール参照）
    var gm = document.querySelector('.game-main');
    if (gm) { gm.classList.remove('gm-declare'); gm.classList.remove('gm-discard'); }
    if (V.noticeText) bar.appendChild(h('span', 'notice', V.noticeText));
    if (V.busy || !V.session) return;

    if (st.phase === 'draw' && st.current === 0) {
      var bDeck = h('button', 'primary', '山札から引く（' + UI.drawCountFor(st, 0) + '枚）');
      bDeck.addEventListener('click', function () {
        runAction({ type: 'draw', choice: 'deck' });
      });
      bar.appendChild(bDeck);
      if (st.config.choiceDraw) {
        var bMix = h('button', '', '選択ドロー（捨て札の上＋山札）');
        if (UI.canChoiceDraw(st, 0)) {
          bMix.addEventListener('click', function () {
            runAction({ type: 'draw', choice: 'mixed' });
          });
        } else {
          bMix.disabled = true;
          bMix.title = st.discardPile.length === 0 ? '捨て札がありません' :
            'ドロー妨害で1枚しか引けないターンは選択ドローを使えません';
        }
        bar.appendChild(bMix);
      }
      return;
    }
    if (st.phase !== 'action' || st.current !== 0) return;

    if (V.pickMode === 'effect') {
      // UI-H01：確定前に、対象カードの名前と効果文をドック内に出す。
      // 候補を切り替えただけでは消費しない（確定はこのドックの
      // 「この効果を使う」ボタンだけ。選択中カードの再タップは
      // 選択解除。P1/F-03）。
      if (V.effectPickId != null) {
        var pickName = st.cards[V.effectPickId];
        var pickEff = G.cardEffectFor(st, pickName);
        bar.appendChild(h('span', 'bar-label',
          '選択中：' + pickName + '（' + describeEffect(pickEff) + '）'));
        var bUse = h('button', 'primary', 'この効果を使う');
        bUse.addEventListener('click', function () {
          var id = V.effectPickId;
          V.pickMode = null;
          V.effectPickId = null;
          V.effectDenyId = null;
          V.inspectId = null;
          // ドックのボタンは効果文を見たうえでの明示的な確定操作
          // （P1/F-03：開示型でも追加の発動確認は出さない）
          runAction({ type: 'cardEffect', cardId: id }, { explicit: true });
        });
        bar.appendChild(bUse);
      } else if (V.effectDenyId != null) {
        bar.appendChild(h('span', 'bar-label',
          st.cards[V.effectDenyId] + '：' + effectDenyReason(st, V.effectDenyId)));
      } else {
        bar.appendChild(h('span', 'bar-label',
          V.settings.skipConfirm
            ? 'カード効果に使うカードを手札からタップしてください（タップで即使用します）'
            : 'カード効果に使うカードを手札から選んでください'));
      }
      var bCancelE = h('button', 'cancel', 'やめる');
      bCancelE.addEventListener('click', function () {
        V.pickMode = null; V.effectPickId = null; V.effectDenyId = null; render();
      });
      bar.appendChild(bCancelE);
      return;
    }
    if (V.pickMode === 'discard') {
      // 捨て札モード中は宣言時と同じ帯域圧縮を効かせる（D-01対応）
      if (gm) gm.classList.add('gm-discard');
      var required = UI.requiredDiscards(st, 0);
      var chosen = Object.keys(V.discardSelection).length;
      // 捨て札の要否と残り枚数を明示する（UI再設計3 仕様4項）：
      // 必要がある時は「あと◯枚捨ててください」、無い時は任意であることと
      // 「そのまま終われる」ことを出す。丸ボタン側にも同じ残りが出る。
      bar.appendChild(h('span', 'bar-label discard-status',
        required > 0
          ? '手札が上限を超えています。あと ' + (required - chosen) + ' 枚捨ててください' +
            '（' + chosen + '枚選択中／必要 ' + required + ' 枚）'
          : '捨てるカードを選んでください（任意：選ばなくてもそのまま終われます）' +
            '（' + chosen + '枚選択中）'));
      var bOk = h('button', 'primary', '確定してターンを終える');
      bOk.disabled = chosen < required;
      bOk.addEventListener('click', function () {
        var ids = Object.keys(V.discardSelection);
        V.pickMode = null;
        V.discardSelection = {};
        runAction({ type: 'endTurn', discards: ids });
      });
      bar.appendChild(bOk);
      var bCancelD = h('button', 'cancel', 'やめる');
      bCancelD.addEventListener('click', function () {
        V.pickMode = null; V.discardSelection = {}; render();
      });
      bar.appendChild(bCancelD);
      return;
    }

    // 通常のアクション
    // 選択中のカードの明示（UI再設計3 仕様2項）：タップで持ち上げた
    // カードは、ドックに「選択中：名前（効果文）」を常時出す
    if (V.inspectId != null && st.players[0].hand.indexOf(V.inspectId) >= 0) {
      var selName = st.cards[V.inspectId];
      var selEff = G.cardEffectFor(st, selName);
      bar.appendChild(h('span', 'bar-label sel-label',
        '選択中：' + selName + '（' + (selEff ? describeEffect(selEff) : '効果なし') + '）'));
    }
    var anyEffect = st.players[0].hand.some(function (id) {
      return UI.cardEffectUsable(st, 0, id);
    });
    var bEff = h('button', '', 'カード効果を使う');
    bEff.disabled = !anyEffect;
    if (!UI.effectFrameAvailable(st, 'card')) bEff.title = 'このターンのカード効果は使用済みです';
    bEff.addEventListener('click', function () {
      V.pickMode = 'effect'; V.effectPickId = null; V.effectDenyId = null; V.inspectId = null; render();
    });
    bar.appendChild(bEff);

    // ターン終了は右端の丸ボタンが主役（UI再設計3 仕様2項）。ドック側には
    // 「捨てるカードを選んでから終える」導線だけを残す。捨てる必要が
    // 無い場合は任意であることを明示する（仕様4項）。
    var requiredNow = UI.requiredDiscards(st, 0);
    var bEnd = h('button', '', requiredNow > 0
      ? 'ターンを終える（' + requiredNow + '枚捨てる）'
      : 'カードを捨てて終える（任意）');
    bEnd.addEventListener('click', function () {
      V.pickMode = 'discard';
      V.discardSelection = {};
      V.inspectId = null;
      render();
    });
    bar.appendChild(bEnd);

    // 完成宣言の候補：宣言できる瞬間はドックの主役にする（仕様4-2⑦）。
    // 最も点数の高い候補を主ボタンに、残りは横スクロールのチップ列に。
    var candidates = G.listLegalDeclarations(st, 0).slice();
    if (candidates.length) {
      if (dock) dock.classList.add('has-declare');
      if (gm) gm.classList.add('gm-declare');
      candidates.sort(function (a, b) { return b.score - a.score; });
      candidates.forEach(function (c, i) {
        var pat = st.deckData.patterns.filter(function (x) { return x.id === c.patternId; })[0];
        var label = (i === 0 ? '完成宣言：' : '') +
          (pat ? pat.name : c.patternId) + '（' + c.score + '点）' +
          (c.usesJoker ? '［ジョーカー使用］' : '') + (c.usesWild ? '［粘土使用］' : '');
        var b = h('button', 'declare-btn ' + (i === 0 ? 'declare-main' : 'declare-chip') +
          (i === 0 && V.declarePulse ? ' declare-pulse' : ''), label);
        b.addEventListener('click', function () {
          V.inspectId = null;
          runAction({ type: 'declare', patternId: c.patternId, cardIds: c.cardIds });
        });
        dbar.appendChild(b);
      });
    }
  }

  // ===== ターン終了の丸ボタン（UI再設計3 仕様2項） =====
  // 画面右端に常駐する丸ボタン。自分のターンは「ターン終了」、相手
  // ターン中は「相手のターン」に変わる状態表示兼用（ハースストーン式）。
  // 捨て札モード中は残り枚数／確定ボタンになる（仕様4項）。
  function renderEndTurnBtn() {
    var btn = el('end-turn-btn');
    if (!btn) return;
    var label = btn.querySelector('.et-label');
    var st = V.session ? V.session.state : null;
    if (!st || st.phase === 'roundEnd' || st.phase === 'matchEnd' || st.phase === 'setup') {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    // ラベルは行の配列で持ち、意図した2行表示にする（UI3-H01）。
    // 行 span の連結が textContent になるため、表示文字列自体は
    // 「ターン終了」「相手のターン」のまま変わらない
    var lines = ['ターン', '終了'];
    var enabled = false;
    var mode = '';
    if (st.current === 1) {
      lines = ['相手の', 'ターン'];
      mode = 'cpu';
    } else if (st.phase === 'draw') {
      mode = 'wait';
    } else if (V.pickMode === 'discard') {
      var required = UI.requiredDiscards(st, 0);
      var chosen = Object.keys(V.discardSelection).length;
      if (required > chosen) { lines = ['あと' + (required - chosen) + '枚']; mode = 'need'; }
      else { lines = ['確定']; enabled = true; mode = 'ready'; }
    } else if (V.pickMode === 'effect') {
      mode = 'wait';
    } else if (!V.busy && !V.currentRunner) {
      enabled = true;
      mode = 'ready';
    }
    if (label) {
      clear(label);
      lines.forEach(function (t) { label.appendChild(h('span', 'et-line', t)); });
    }
    btn.disabled = !enabled;
    btn.setAttribute('data-mode', mode);
  }

  function onEndTurnBtn() {
    var st = V.session ? V.session.state : null;
    if (!st || V.busy || V.currentRunner) return;
    if (st.current !== 0 || st.phase !== 'action') return;
    if (V.pickMode === 'discard') {
      // 必要枚数がそろっている時だけ確定できる（不足時はボタンが無効）
      var required = UI.requiredDiscards(st, 0);
      var ids = Object.keys(V.discardSelection);
      if (ids.length < required) return;
      V.pickMode = null;
      V.discardSelection = {};
      runAction({ type: 'endTurn', discards: ids });
      return;
    }
    if (V.pickMode) return;
    // 捨てる必要がある時は、まず捨て札モードに入って要否を見せる。
    // 必要が無い時はそのまま終える（仕様4項：「そのまま終われます」）。
    if (UI.requiredDiscards(st, 0) > 0) {
      V.pickMode = 'discard';
      V.discardSelection = {};
      V.inspectId = null;
      render();
      return;
    }
    runAction({ type: 'endTurn', discards: [] });
  }
  var endTurnBtnEl = el('end-turn-btn');
  if (endTurnBtnEl) endTurnBtnEl.addEventListener('click', onEndTurnBtn);

  // 進捗の近さ順：完成可能→あと1枚→あと2枚…→完成済み（仕様4-3）
  function sortByCloseness(status) {
    return status.slice().sort(function (a, b) {
      var ka = a.completedCount > 0 ? 1000 : a.missing.length;
      var kb = b.completedCount > 0 ? 1000 : b.missing.length;
      if (ka !== kb) return ka - kb;
      return b.score - a.score;
    });
  }

  function renderProgress() {
    var st = V.session.state;
    var node = el('progress-panel');
    clear(node);
    var advanced = st.config.mode === 'advanced';
    node.appendChild(h('p', 'hint', advanced
      ? '上級版：パターンごとの個別得点と、残り枚数の内訳を表示します'
      : 'シンプル版：このデッキの得点表（全パターンの点数）を一覧表示します'));
    var status = sortByCloseness(G.patternStatus(st, 0));
    renderProgressSummary(status);
    status.forEach(function (s) {
      var pat = st.deckData.patterns.filter(function (x) { return x.id === s.patternId; })[0];
      var row = h('div', 'pattern-row');
      var head = h('div', 'p-head');
      var nameSpan = h('span', 'p-name', s.name);
      // リーチ（あと1枚）の役は行ごと光らせ、バッジも付ける（仕様3項）
      var isReach = s.completedCount === 0 && s.missing.length === 1 &&
        s.availability !== 'impossible';
      if (isReach) {
        row.classList.add('reach-row');
        nameSpan.appendChild(h('span', 'badge reach', 'リーチ'));
      }
      if (s.availability === 'completable') nameSpan.appendChild(h('span', 'badge completable', '完成可能'));
      else if (s.availability === 'hard') nameSpan.appendChild(h('span', 'badge hard', '入手困難'));
      else if (s.availability === 'impossible') nameSpan.appendChild(h('span', 'badge impossible', '完成不可'));
      else if (s.availability === 'completed') nameSpan.appendChild(h('span', 'badge completed', '完成済み'));
      head.appendChild(nameSpan);
      head.appendChild(h('span', 'p-score', s.score + '点'));
      row.appendChild(head);
      var cards = h('div', 'p-cards');
      if (s.completedCount > 0) {
        cards.appendChild(h('span', 'p-have', '完成済み'));
      } else if (s.missing.length === 0) {
        cards.appendChild(h('span', 'p-have', '手札がそろっています。完成宣言できます'));
      } else {
        cards.appendChild(h('span', '', 'あと' + s.missing.length + '枚：'));
        cards.appendChild(h('span', 'p-missing', s.missing.join('、')));
        if (s.have.length) {
          cards.appendChild(h('span', '', '　（手札にある：'));
          cards.appendChild(h('span', 'p-have', s.have.join('、')));
          cards.appendChild(h('span', '', '）'));
        }
      }
      row.appendChild(cards);
      if (pat && pat.effect) {
        row.appendChild(h('div', 'p-cards', '完成効果：' + describeEffect(pat.effect)));
      }
      if (pat) {
        // 構成カードのチップから詳細パネルへ辿れる（第2次仕様7-2）
        var chips = h('div', 'p-chips');
        chips.appendChild(h('span', 'p-chips-label', '構成：'));
        var seenNames = {};
        pat.cards.forEach(function (nm) {
          if (seenNames[nm]) return;
          seenNames[nm] = true;
          var chip = h('button', 'p-chip', nm);
          chip.type = 'button';
          chip.addEventListener('click', function () {
            showCardDetail(nm, { owner: 0 });
          });
          attachDetailHover(chip, nm, 0, null);
          chips.appendChild(chip);
        });
        row.appendChild(chips);
      }
      if (advanced && s.breakdown && s.breakdown.length) {
        // 内訳はシート内でのみ展開表示（常時表示しない。仕様4-3）
        var details = h('details', 'breakdown-details');
        details.appendChild(h('summary', '', '残り枚数の内訳'));
        var table = h('table', 'breakdown');
        var thead = h('tr', '');
        ['不足カード', '必要', '所在不明', '捨て札', '手札'].forEach(function (t) {
          thead.appendChild(h('th', '', t));
        });
        table.appendChild(thead);
        s.breakdown.forEach(function (b) {
          var tr = h('tr', '');
          tr.appendChild(h('td', '', b.name));
          tr.appendChild(h('td', '', String(b.need)));
          tr.appendChild(h('td', '', String(b.unknown)));
          tr.appendChild(h('td', '', String(b.discard)));
          tr.appendChild(h('td', '', String(b.inHand)));
          table.appendChild(tr);
        });
        details.appendChild(table);
        row.appendChild(details);
      }
      node.appendChild(row);
    });
  }

  // 進捗サマリ帯（④）：いちばん近いパターンを常時1行で（仕様4-2④）。
  // UI-M04：後続候補が無言で隠れないよう、最も近い1件だけを出し、
  // 残りは「ほか◯件」と明示する（全件はタップで進捗シートに開く）。
  function renderProgressSummary(sortedStatus) {
    var band = el('progress-summary');
    if (!band) return;
    clear(band);
    band.appendChild(h('span', 'ps-label', '進捗'));
    var items = [];
    sortedStatus.forEach(function (s) {
      if (s.completedCount > 0) items.push({ cls: 'ps-chip done', text: s.name + ' 完成' });
      else if (s.missing.length === 0) items.push({ cls: 'ps-chip completable', text: s.name + ' 完成可能！' });
      else if (s.missing.length === 1 && s.availability !== 'impossible') items.push({ cls: 'ps-chip reach', text: s.name + ' リーチ！' });
      else if (s.availability !== 'impossible') items.push({ cls: 'ps-chip', text: s.name + ' あと' + s.missing.length + '枚' });
    });
    if (!items.length) {
      band.appendChild(h('span', 'ps-chip', 'タップで全パターンを表示'));
      return;
    }
    band.appendChild(h('span', items[0].cls, items[0].text));
    if (items.length > 1) {
      band.appendChild(h('span', 'ps-chip ps-more', 'ほか' + (items.length - 1) + '件'));
    }
  }

  // ===== 進捗・ログのシート開閉（縦画面。広い画面では常設カラム） =====
  function openSheet(which) {
    var side = el('game-side');
    if (!side) return;
    side.setAttribute('data-open', which);
    side.classList.add('open');
    el('sheet-backdrop').hidden = false;
  }
  function closeSheet() {
    var side = el('game-side');
    if (!side) return;
    side.classList.remove('open');
    // UI-M06：開いていたシート種別（data-open）も残さず落とす
    side.removeAttribute('data-open');
    el('sheet-backdrop').hidden = true;
  }

  // ===== カード詳細パネル（第2次仕様 第7項） =====
  // PC：ホバー250msで表示（S-05）。スマホ：1タップで開くシート（S-06）。
  // 広い画面では右カラム上部の詳細レーンに常時表示（S-07）。
  var hoverTimer = null;
  function hoverCapable() {
    return !!(window.matchMedia &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  }
  function narrowViewport() {
    return !!(window.matchMedia &&
      window.matchMedia('(max-width: 980px)').matches);
  }
  function attachDetailHover(elm, name, owner, instanceId) {
    if (!hoverCapable()) return;
    elm.addEventListener('mouseenter', function () {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(function () {
        showCardDetail(name, { owner: owner, instanceId: instanceId, hover: true });
      }, 250);
    });
    elm.addEventListener('mouseleave', function () {
      clearTimeout(hoverTimer);
      if (V.detailHover) closeCardDetail();
    });
  }

  function showCardDetail(name, opts) {
    opts = opts || {};
    // タップで固定した詳細はホバーで上書きしない
    if (opts.hover && V.detail && !V.detailHover) return;
    V.detail = {
      kind: 'card', name: name,
      owner: opts.owner != null ? opts.owner : 0,
      instanceId: opts.instanceId != null ? opts.instanceId : null
    };
    V.detailHover = !!opts.hover;
    buildDetail();
    presentDetail(opts);
  }
  function showSpecialDetail(entry) {
    V.detail = { kind: 'special', id: entry.id, used: entry.used };
    V.detailHover = false;
    buildDetail();
    presentDetail();
  }
  function presentDetail(opts) {
    var side = el('game-side');
    if (side && V.busy) side.classList.add('detail-above-modal');
    var panel = el('card-detail');
    if (panel) panel.classList.add('has-detail');
    // silent（選択モード中のタップ）ではシートを開かず内容だけ差し替える。
    // 開いてしまうと、確定の2タップ目がシートに遮られるため。
    if (narrowViewport() && !(opts && opts.silent)) openSheet('detail');
  }
  function closeCardDetail() {
    V.detail = null;
    V.detailHover = false;
    var panel = el('card-detail');
    if (panel) panel.classList.remove('has-detail');
    var side = el('game-side');
    if (side) side.classList.remove('detail-above-modal');
    buildDetail();
    if (narrowViewport() && side && side.getAttribute('data-open') === 'detail') {
      closeSheet();
    }
  }

  function buildDetail() {
    var body = el('detail-body');
    if (!body) return;
    clear(body);
    var st = V.session ? V.session.state : null;
    if (!V.detail || !st) {
      body.appendChild(h('p', 'hint',
        'カードにカーソルを当てる／タップすると、効果と使われる役を表示します'));
      return;
    }
    if (V.detail.kind === 'special') {
      var def = SP.byId[V.detail.id];
      body.appendChild(h('div', 'detail-name', def ? def.name : V.detail.id));
      var secS = h('div', 'detail-sec');
      secS.appendChild(h('h4', '', '効果'));
      secS.appendChild(h('p', '', describeEffect(def ? def.effect : null)));
      // 使用状態は開いた時点の控えでなく、現在の棚の実状態で判定する
      var entry = st.players[0].specials.filter(function (s) {
        return s.id === V.detail.id;
      })[0];
      var usedNow = entry ? entry.used : V.detail.used;
      secS.appendChild(h('p', 'detail-note', usedNow
        ? '使用済み（この対戦ではもう使えません）'
        : '未使用（対戦中に1回だけ使えます）'));
      body.appendChild(secS);
      // UI-H01：使用の確定はこのボタンだけ。使えない場合は理由を示す
      if (entry && specialUsableNow(st, entry)) {
        var secUse = h('div', 'detail-sec');
        var bUseSp = h('button', 'primary detail-use-btn', '使用する');
        bUseSp.type = 'button';
        bUseSp.addEventListener('click', function () {
          var id = entry.id;
          closeCardDetail();
          // 詳細で効果文を見たうえでの明示的な確定操作（P1/F-03：
          // 開示型でも追加の発動確認は出さない）
          runAction({ type: 'special', specialId: id }, { explicit: true });
        });
        secUse.appendChild(bUseSp);
        body.appendChild(secUse);
      } else if (entry && !usedNow) {
        var secWhy = h('div', 'detail-sec');
        secWhy.appendChild(h('p', 'detail-note', specialDenyReason(st, entry)));
        body.appendChild(secWhy);
      }
      return;
    }
    var name = V.detail.name;
    var owner = V.detail.owner;
    var head = h('div', 'detail-head');
    head.appendChild(cardEl(name, { extraClass: 'detail-card' }));
    var headInfo = h('div', 'detail-head-info');
    headInfo.appendChild(h('div', 'detail-name', name));
    if (V.detail.instanceId != null && G.isSpentInstance(st, V.detail.instanceId)) {
      headInfo.appendChild(h('p', 'detail-note warn',
        '使用済み：このラウンドは完成にも効果にも使えません'));
    }
    head.appendChild(headInfo);
    body.appendChild(head);

    // 効果（モード解決済み。シンプル版の置き換え／無効を明示。S-08）
    var info = V.effectInfoFor(st, name);
    var secE = h('div', 'detail-sec');
    secE.appendChild(h('h4', '', 'カード効果'));
    secE.appendChild(h('p', '', info.resolved
      ? describeEffect(info.resolved)
      : '効果なし（パターンの構成カードとして使います）'));
    if (info.simpleNote) secE.appendChild(h('p', 'detail-note', info.simpleNote));
    body.appendChild(secE);

    // 使われる役の一覧（7-1）。相手のカードでは手札由来の進捗は出さない
    var secP = h('div', 'detail-sec');
    secP.appendChild(h('h4', '', '使われる役'));
    var list = V.patternsForCard(st, name, owner);
    if (!list.length) {
      secP.appendChild(h('p', '', 'このデッキの役には使われません'));
    }
    list.forEach(function (item) {
      var pat = item.pat;
      var s = item.status;
      var row = h('div', 'detail-pattern');
      var top = h('div', 'detail-pattern-top');
      top.appendChild(h('span', 'dp-name', pat.name));
      top.appendChild(h('span', 'dp-score', pat.score + '点'));
      row.appendChild(top);
      var need = pat.cards.filter(function (c) { return c === name; }).length;
      var line = '必要 ' + pat.cards.length + '枚（このカード×' + need + '）';
      if (s && s.completedCount > 0) {
        line += '／' + (owner === 1 ? '相手は' : 'あなたは') + '完成済み';
      } else if (owner === 0 && s) {
        line += '／手札に ' + s.have.length + '/' + pat.cards.length +
          '（あと' + s.missing.length + '枚）';
        if (s.availability === 'completable') line += '・完成可能';
        else if (s.availability === 'hard') line += '・入手困難';
        else if (s.availability === 'impossible') line += '・完成不可';
      } else if (s) {
        line += '／相手は未完成';
      }
      row.appendChild(h('div', 'dp-line', line));
      if (pat.effect) {
        row.appendChild(h('div', 'dp-line', '完成効果：' + describeEffect(pat.effect)));
      }
      secP.appendChild(row);
    });
    body.appendChild(secP);

    // 枚数の所在内訳（自分のカードのときだけ。7-1）
    if (owner === 0) {
      var counts = V.cardCounts(st, name);
      var secC = h('div', 'detail-sec');
      secC.appendChild(h('h4', '', '枚数'));
      secC.appendChild(h('p', 'detail-counts',
        'デッキ内 ' + counts.total + '枚／手札 ' + counts.hand +
        '／捨て札（使用可能） ' + counts.discard + '／消費済み ' + counts.completed +
        '／所在不明 ' + counts.unknown));
      body.appendChild(secC);
    }
  }

  // ===== 演出（第2次仕様 第6項） =====
  // 実行前スナップショットと完了後 render の diff で対象を特定し、
  // 実要素の矩形間をゴーストが飛ぶ。エンジンと ui-core には触れない。
  function fxEnabled() {
    if (!V.animEnabled) return false;
    if (window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return true;
  }
  function snapshotState(st) {
    if (!st) return null;
    // 自分の手札カードの実矩形も控える（UI3-H03）：行動後の再描画では
    // 発生源のカード要素が失われるため、捨て札・完成宣言のゴーストは
    // このスナップショット時点の矩形から飛ばす
    var handRects = {};
    var handNode = el('my-hand');
    if (handNode) {
      handNode.querySelectorAll('[data-iid]').forEach(function (n) {
        var r = rectOf(n);
        if (r) handRects[n.getAttribute('data-iid')] = r;
      });
    }
    return {
      myHand: st.players[0].hand.slice(),
      myHandRects: handRects,
      oppHand: st.players[1].hand.length,
      discardTop: st.discardPile.length ? st.discardPile[st.discardPile.length - 1] : null,
      myCompleted: st.players[0].completed.map(function (r) { return r.patternId; }),
      oppCompleted: st.players[1].completed.map(function (r) { return r.patternId; }),
      oppSpecialsUsed: st.players[1].specials.filter(function (s) { return s.used; }).length
    };
  }
  // ゴーストの開始矩形（UI3-H03）：自分のカードは行動前スナップ
  // ショットの実矩形を使う。相手のカード（裏向きで実矩形が無い）と、
  // 矩形が取れなかった自分のカードは、そのプレイヤーの手札ゾーンの
  // 位置にカード実寸（山札の表示寸法。取れなければ 66×92）の矩形を
  // 置く。ラック全体の矩形は使わない（横長の帯が飛ぶ問題の修正）
  function ghostFromRect(before, cardId, owner) {
    if (owner === 0 && before.myHandRects && before.myHandRects[cardId]) {
      return before.myHandRects[cardId];
    }
    var zone = rectOf(el(owner === 0 ? 'my-hand' : 'opp-hand'));
    if (!zone) return null;
    var size = rectOf(el('deck-visual')) || { width: 66, height: 92 };
    return {
      left: zone.left,
      top: zone.top + Math.max(0, (zone.height - size.height) / 2),
      width: size.width, height: size.height
    };
  }
  function rectOf(node) {
    if (!node || !node.getBoundingClientRect) return null;
    var r = node.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  // ===== 着地点の実カードの一時非表示（UI-M02） =====
  // ゴースト飛行中は着地点の実カードを隠し、同じカードが二重に見える
  // 時間をなくす。キーは 'hand:<id>' / 'discard:<id>' /
  // 'mini:<owner>:<patternId>:<idx>'、値は表示を戻す時刻（到着時刻）。
  // render 側がこの表を見て隠すため、飛行中の再描画でも隠れたままに
  // なる。到着後は復帰タイマーが render し直して表示を戻し、スキップ
  // （clearGhosts）ではその場で即時表示に戻す。
  var fxHidden = {};
  var fxRestoreTimer = null;
  function fxHiddenActive(key) {
    return fxHidden[key] != null && fxHidden[key] > Date.now();
  }
  function fxHide(key, ms) {
    var until = Date.now() + ms;
    if (!fxHidden[key] || fxHidden[key] < until) fxHidden[key] = until;
    scheduleFxRestore();
  }
  function scheduleFxRestore() {
    if (fxRestoreTimer) return;
    fxRestoreTimer = setTimeout(function () {
      fxRestoreTimer = null;
      var now = Date.now();
      var changed = false;
      Object.keys(fxHidden).forEach(function (k) {
        if (fxHidden[k] <= now) { delete fxHidden[k]; changed = true; }
      });
      if (Object.keys(fxHidden).length) scheduleFxRestore();
      if (changed && V.session) render();
    }, 420);
  }
  function fxUnhideAll() {
    fxHidden = {};
    if (fxRestoreTimer) { clearTimeout(fxRestoreTimer); fxRestoreTimer = null; }
    // 再描画を待たず、その場で3つのゾーンの実カードを表示に戻す
    ['my-hand', 'discard-top', 'my-completed', 'opp-completed'].forEach(function (id) {
      var zone = el(id);
      if (!zone) return;
      zone.querySelectorAll('[style]').forEach(function (n) {
        if (n.style && n.style.visibility === 'hidden') n.style.visibility = '';
      });
    });
  }

  var activeGhosts = [];
  var ghostSkipHandler = null;
  function clearGhosts() {
    activeGhosts.forEach(function (g) {
      if (g.parentNode) g.parentNode.removeChild(g);
    });
    activeGhosts = [];
    if (ghostSkipHandler) {
      document.removeEventListener('pointerdown', ghostSkipHandler, true);
      ghostSkipHandler = null;
    }
    fxUnhideAll();
  }
  function spawnGhost(fromRect, toRect, faceName, delay) {
    var layer = el('fx-layer');
    if (!layer || !fromRect || !toRect) return;
    var g = h('div', 'fx-ghost' + (faceName ? '' : ' back'));
    if (faceName) {
      var artMap = window.AgariCardArt || {};
      if (artMap[faceName]) {
        var img = document.createElement('img');
        img.src = artMap[faceName];
        img.alt = faceName;
        g.appendChild(img);
      } else {
        g.appendChild(h('span', 'ghost-initial', faceName.charAt(0)));
      }
      g.appendChild(h('span', 'ghost-name', faceName));
    }
    g.style.left = fromRect.left + 'px';
    g.style.top = fromRect.top + 'px';
    g.style.width = fromRect.width + 'px';
    g.style.height = fromRect.height + 'px';
    layer.appendChild(g);
    activeGhosts.push(g);
    var start = function () {
      g.style.left = toRect.left + 'px';
      g.style.top = toRect.top + 'px';
      g.style.width = toRect.width + 'px';
      g.style.height = toRect.height + 'px';
    };
    setTimeout(function () {
      if (window.requestAnimationFrame) window.requestAnimationFrame(start);
      else start();
    }, delay);
    // 除去は transition（0.38s）の完了＝到着と同時に揃える（QA軽微指摘2）
    setTimeout(function () {
      if (g.parentNode) g.parentNode.removeChild(g);
      var i = activeGhosts.indexOf(g);
      if (i >= 0) activeGhosts.splice(i, 1);
      if (!activeGhosts.length && ghostSkipHandler) {
        document.removeEventListener('pointerdown', ghostSkipHandler, true);
        ghostSkipHandler = null;
      }
    }, delay + 380);
  }
  function runGhostJobs(jobs) {
    if (!jobs.length) return;
    // 1枚380ms＋ずらし。全体が約1.4秒を超えないようずらしを圧縮（6-2）
    var stagger = Math.min(90, Math.max(0, (1400 - 380) / jobs.length));
    jobs.forEach(function (job, i) {
      if (job.from && job.to) {
        var delay = Math.round(i * stagger);
        // 着地点の実カードは到着まで隠す（UI-M02）
        if (job.hideKey) {
          fxHide(job.hideKey, delay + 380);
          if (job.hideEl) job.hideEl.style.visibility = 'hidden';
        }
        spawnGhost(job.from, job.to, job.face, delay);
      }
    });
    if (!ghostSkipHandler) {
      ghostSkipHandler = function () { clearGhosts(); };
      document.addEventListener('pointerdown', ghostSkipHandler, true);
    }
  }
  function playFx(before, hint) {
    if (!before || !V.session || !fxEnabled()) return;
    var st = V.session.state;
    var after = snapshotState(st);
    var deckRect = rectOf(el('deck-visual'));
    var discardRect = rectOf(el('discard-pile'));
    var jobs = [];
    // 自分の手札に増えたカード（ドロー・回収・交換など）
    var beforeSet = {};
    before.myHand.forEach(function (id) { beforeSet[id] = true; });
    after.myHand.forEach(function (id) {
      if (beforeSet[id]) return;
      var target = el('my-hand').querySelector('[data-iid="' + id + '"]');
      var to = rectOf(target);
      if (!to) return;
      var from = deckRect;
      // 選択ドローで拾った1枚は捨て札から飛ぶ（6-3）
      if (hint && hint.type === 'draw' && hint.choice === 'mixed' &&
          id === before.discardTop) {
        from = discardRect || deckRect;
      }
      jobs.push({ from: from, to: to, face: st.cards[id], hideKey: 'hand:' + id, hideEl: target });
    });
    // 相手のドローは裏向きで飛ぶ（6-4）
    var oppGain = after.oppHand - before.oppHand;
    if (oppGain > 0) {
      var oppRect = rectOf(el('opp-hand'));
      for (var i = 0; i < Math.min(oppGain, 4); i++) {
        jobs.push({ from: deckRect, to: oppRect, face: null });
      }
    }
    // 捨て札の一番上の変化（ドローで拾った変化は除く）。
    // 開始矩形は捨てられた実カードの矩形（UI3-H03）：自分の手札に
    // あったカードはスナップショットの実矩形、相手のカードや矩形が
    // 取れない場合は相手／自分のゾーン位置のカード実寸にする
    if (after.discardTop && after.discardTop !== before.discardTop &&
        !(hint && hint.type === 'draw')) {
      var wasMine = before.myHand.indexOf(after.discardTop) >= 0;
      var fromOwner = wasMine ? 0 :
        (hint && hint.actor === 'cpu' ? 1 : 0);
      var dtCard = el('discard-top').querySelector('.card');
      jobs.push({
        from: ghostFromRect(before, after.discardTop, fromOwner),
        to: discardRect, face: st.cards[after.discardTop],
        hideKey: 'discard:' + after.discardTop, hideEl: dtCard
      });
    }
    // 完成宣言：実際に充当されたカードが完成組へ飛ぶ（6-5＋UI-H04：
    // 役定義でなく rec.cardIds が正。代用カードも実カードで飛ばす）。
    // 相手は吹き出しも出す
    [['myCompleted', 0], ['oppCompleted', 1]].forEach(function (pair) {
      var key = pair[0], owner = pair[1];
      after[key].forEach(function (pid) {
        if (before[key].indexOf(pid) >= 0) return;
        var rec = st.players[owner].completed.filter(function (r) {
          return r.patternId === pid;
        })[0];
        if (!rec) return;
        var stripNode = el(owner === 0 ? 'my-completed' : 'opp-completed');
        var to = rectOf(stripNode);
        // 着地点のミニ（組は completed の並び順で描かれる）
        var recIdx = st.players[owner].completed.indexOf(rec);
        var sets = stripNode ? stripNode.querySelectorAll('.completed-set') : [];
        var setEl = recIdx >= 0 ? sets[recIdx] : null;
        var minis = setEl ? setEl.querySelectorAll('.set-mini') : [];
        rec.cardIds.forEach(function (cid, idx) {
          var mini = minis[idx] || null;
          jobs.push({
            // 開始矩形は充当カード1枚ごとの実矩形（UI3-H03）
            from: ghostFromRect(before, cid, owner),
            to: rectOf(mini) || to, face: st.cards[cid],
            hideKey: 'mini:' + owner + ':' + pid + ':' + idx, hideEl: mini
          });
        });
        if (owner === 1) showBubble('完成宣言！');
      });
    });
    if (after.oppSpecialsUsed > before.oppSpecialsUsed) showBubble('スペシャル！');
    runGhostJobs(jobs);
  }
  // ラウンド開始の配布（6-6）：全手札が山札から飛ぶ
  function playDealFx() {
    if (!V.session || !fxEnabled()) return;
    var st = V.session.state;
    var deckRect = rectOf(el('deck-visual'));
    var jobs = [];
    st.players[0].hand.forEach(function (id) {
      var target = el('my-hand').querySelector('[data-iid="' + id + '"]');
      var to = rectOf(target);
      if (to) jobs.push({
        from: deckRect, to: to, face: st.cards[id],
        hideKey: 'hand:' + id, hideEl: target
      });
    });
    var oppRect = rectOf(el('opp-hand'));
    for (var i = 0; i < Math.min(st.players[1].hand.length, 5); i++) {
      jobs.push({ from: deckRect, to: oppRect, face: null });
    }
    runGhostJobs(jobs);
  }

  // ===== ターン開始フラッシュ（S-09）と相手の吹き出し（8-3） =====
  var lastTurnKey = null;
  var flashTimer = null;
  function maybeTurnFlash(st) {
    var key = st.round + '/' + st.current + '/' + st.phase;
    if (key === lastTurnKey) return;
    var hadPrev = lastTurnKey !== null;
    lastTurnKey = key;
    if (!hadPrev || st.phase !== 'draw') return;
    showTurnFlash(st.current === 0 ? 'あなたのターン' : 'CPUのターン');
  }
  function showTurnFlash(text) {
    var node = el('turn-flash');
    if (!node) return;
    node.querySelector('.flash-text').textContent = text;
    node.hidden = false;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () {
      node.hidden = true;
      node.classList.remove('show');
    }, 1000);
  }
  var bubbleTimer = null;
  function showBubble(text) {
    var b = el('opp-bubble');
    if (!b) return;
    b.textContent = text;
    b.hidden = false;
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(function () { b.hidden = true; }, 2400);
  }

  // ===== アクション実行とモーダル =====
  // opts.explicit：プレイヤーが効果文を見たうえで明示的に確定操作を
  // 済ませた経路（ドックの「この効果を使う」、スペシャル詳細の
  // 「使用する」、ドロップの選択シート）かどうか。P1/F-03 の発動
  // 確認は、明示的な確定を経ていない経路でのみ差し込む。
  function runAction(action, opts) {
    if (V.busy || V.currentRunner) return;
    opts = opts || {};
    // 覗き見系（クエリ無しで非公開情報を見る効果）は、解決の途中に
    // 開示点が無いため、実行開始前に発動確認を出す（P1/F-03）
    var peek = !opts.explicit ? peekEffectOf(action) : null;
    if (peek) {
      showActivationConfirm(action, peek, function () {
        runAction(action, { explicit: true });
      });
      return;
    }
    V.noticeText = '';
    V.inspectId = null;
    V.fxBefore = snapshotState(V.session.state);
    V.fxHint = { actor: 'me', type: action.type, choice: action.choice };
    V.currentRunner = UI.startAction(V.session, action);
    V.currentRunner.explicitActivation = !!opts.explicit;
    V.currentRunner.gatePassed = false;
    stepRunner();
  }

  // クエリ無しで非公開情報を見る効果（エンジンが knowledge に記録
  // する種類）。これらは質問モーダルの形で開示点を挟めないため、
  // 種類で判定して実行前に確認する。それ以外の開示（山札の上から
  // 選ぶ等）は全てエンジンが discloses 付きのクエリとして出すので、
  // stepRunner 側のゲートで一元的に扱う（静的な種類リストに
  // 依存しない）。
  var PEEK_EFFECT_TYPES = { peekDeck: true, peekOpponent: true, peekOpponentHand: true };
  function peekEffectOf(action) {
    var st = V.session && V.session.state;
    if (!st) return null;
    if (action.type === 'cardEffect') {
      var nm = st.cards[action.cardId];
      var eff = nm ? G.cardEffectFor(st, nm) : null;
      return eff && PEEK_EFFECT_TYPES[eff.type]
        ? { name: nm, effect: eff } : null;
    }
    if (action.type === 'special') {
      var def = SP.byId[action.specialId];
      return def && def.effect && PEEK_EFFECT_TYPES[def.effect.type]
        ? { name: def.name, effect: def.effect } : null;
    }
    return null;
  }

  // 発動確認（P1/F-03）：非公開情報の開示が始まる前に、「効果を
  // 使う」こと自体を明示的に確定させる。ここで出すのは対象の名前と
  // 効果文（公開情報）だけで、開示内容は一切出さない。キャンセル
  // すると runner は捨てられ、カード・山札・乱数は実行前のままに
  // なる（エンジンの巻き戻しによる）。確認省略ONでも省略しない。
  function showActivationConfirm(action, info, onConfirm) {
    openModal('効果を使用しますか？');
    var body = el('modal-body');
    body.appendChild(h('p', '', info.name + '：' + describeEffect(info.effect)));
    body.appendChild(h('p', '', action.type === 'special'
      ? '使うと、このスペシャルは消費されます（対戦中に1回だけ使えます）。'
      : '使うと、このカードは消費されます。'));
    body.appendChild(h('p', '',
      'この効果では、山札や相手の手札などの非公開情報を見ます。見たあとは取り消せません。'));
    modalButton('効果を使う', true, function () {
      closeModal();
      onConfirm();
    });
    modalButton('やめる', false, function () {
      closeModal();
      if (V.currentRunner) { V.currentRunner = null; V.fxBefore = null; }
      render();
    }).classList.add('cancel');
  }

  // この runner の次のクエリの前に発動確認を挟むべきか（P1/F-03）。
  // 条件：カード効果／スペシャルで、明示的な確定を経ておらず、
  // 次のクエリが非公開情報を開示する（discloses）もの。ゲートは
  // クエリの内容を表示する前に出すため、この時点ではまだ何も
  // 開示されていない。開示後のキャンセル不可（Q-21）は、ゲートを
  // 通過した後のクエリ側で従来どおり維持される。
  function needsActivationGate(runner) {
    if (runner.explicitActivation || runner.gatePassed) return false;
    var t = runner.action.type;
    if (t !== 'cardEffect' && t !== 'special') return false;
    return !!(runner.query && runner.query.discloses);
  }
  function activationInfoOf(runner) {
    var st = V.session.state;
    if (runner.action.type === 'cardEffect') {
      var nm = st.cards[runner.action.cardId];
      return { name: nm, effect: nm ? G.cardEffectFor(st, nm) : null };
    }
    var def = SP.byId[runner.action.specialId];
    return {
      name: def ? def.name : runner.action.specialId,
      effect: def ? def.effect : null
    };
  }

  function stepRunner() {
    UI.stepAction(V.session, V.currentRunner);
    var runner = V.currentRunner;
    if (runner.error) {
      V.currentRunner = null;
      V.fxBefore = null;
      var e = runner.error;
      V.noticeText = G.isRuleViolation(e) ? ('できませんでした：' + e.message) :
        ('エラー：' + (e && e.message ? e.message : String(e)));
      render();
      postAction();
      return;
    }
    if (runner.query) {
      if (needsActivationGate(runner)) {
        showActivationConfirm(runner.action, activationInfoOf(runner), function () {
          runner.gatePassed = true;
          presentQuery(runner);
        });
        return;
      }
      presentQuery(runner);
      return;
    }
    if (runner.done) {
      var doneAction = runner.action;
      V.currentRunner = null;
      render();
      playFx(V.fxBefore, V.fxHint);
      V.fxBefore = null;
      presentPlayerAction(doneAction);
      postAction();
    }
  }

  // runner の保留中クエリをモーダルで提示する（発動確認ゲートの
  // 有無によらず、提示そのものは従来どおり）
  function presentQuery(runner) {
    showQueryModal(runner.query, runner.queryHand, function (answer) {
      UI.answerAction(runner, answer);
      stepRunner();
    }, function () {
      // キャンセル：runner を捨てる（状態は巻き戻し済み）
      V.currentRunner = null;
      V.fxBefore = null;
      render();
    });
  }

  // プレイヤーの行動の見せ方（音と効果演出。仕様3項・5項）
  function presentPlayerAction(action) {
    var st = V.session.state;
    var S = window.AgariSound;
    switch (action.type) {
      case 'draw':
        if (S) S.play('draw');
        break;
      case 'cardEffect': {
        var nm = st.cards[action.cardId];
        var eff = nm ? G.cardEffectFor(st, nm) : null;
        if (S) { S.play('play'); if (eff) S.play('effect'); }
        if (nm) showEffectBanner(nm, describeEffect(eff), 'カード効果');
        break;
      }
      case 'special': {
        var def = SP.byId[action.specialId];
        if (S) S.play('effect');
        if (def) showEffectBanner(def.name, describeEffect(def.effect), 'スペシャル', true);
        break;
      }
      case 'declare':
        if (S) S.play('declare');
        break;
      case 'endTurn':
        if (S) S.play('turnend');
        break;
    }
  }

  function postAction() {
    syncEngineLog();
    render();
    var st = V.session.state;
    if (st.phase === 'roundEnd') { showRoundResult(); return; }
    if (st.phase === 'matchEnd') { showMatchResult(); return; }
    maybeCpuTurn();
  }

  // ===== CPUターンの段階再生（UI再設計3 仕様3項） =====
  // 一括処理をやめ、ui-core のプレビューで得たステップ（ドロー／
  // スペシャル／宣言／カード効果／ターン終了）を1手ずつ、状態を
  // 差し替えながら見せる。1手600〜900ms目安。再生中に画面をタップ
  // すると早送り（残りの間隔を短縮）する。プレビューが作れない場合は
  // 従来の一括実行にフォールバックする。
  function maybeCpuTurn() {
    var st = V.session.state;
    if (!st || st.phase !== 'draw' || st.current !== 1 || V.busy) return;
    V.busy = true;
    render();
    setTimeout(function () {
      var playback = null;
      try { playback = UI.beginCpuTurnPlayback(V.session); } catch (e) { playback = null; }
      if (!playback || !playback.steps.length) {
        var before = snapshotState(V.session.state);
        var notes = UI.runCpuTurn(V.session);
        notes.forEach(function (n) { logLine(autoNoteText(n), 'log-auto'); });
        V.busy = false;
        render();
        playFx(before, { actor: 'cpu' });
        postAction();
        return;
      }
      V.cpuPlayback = { playback: playback, index: 0 };
      V.cpuFastForward = false;
      playCpuStep(snapshotState(V.session.state));
    }, 650);
  }

  function playCpuStep(prevSnapshot) {
    var cp = V.cpuPlayback;
    if (!cp) return;
    var playback = cp.playback;
    if (cp.index >= playback.steps.length) {
      V.cpuPlayback = null;
      V.cpuFastForward = false;
      V.busy = false;
      postAction();
      return;
    }
    var step = playback.steps[cp.index];
    UI.commitCpuStep(V.session, playback, cp.index);
    step.notes.forEach(function (n) { logLine(autoNoteText(n), 'log-auto'); });
    syncEngineLog();
    render();
    playFx(prevSnapshot, { actor: 'cpu', type: step.action.type, choice: step.action.choice });
    presentCpuStep(step);
    cp.index++;
    var base = step.action.type === 'draw' ? 750 : 850;
    var delay = V.cpuFastForward ? 80 : base;
    cp.timer = setTimeout(function () {
      playCpuStep(snapshotState(V.session.state));
    }, delay);
  }

  // CPUの1手の見せ方（音と効果演出。仕様3項・5項）
  function presentCpuStep(step) {
    var st = V.session.state;
    var S = window.AgariSound;
    switch (step.action.type) {
      case 'draw':
        if (S) S.play('draw');
        break;
      case 'cardEffect': {
        var nm = step.action.cardId != null ? st.cards[step.action.cardId] : '';
        var eff = nm ? G.cardEffectFor(st, nm) : null;
        if (S) { S.play('play'); if (eff) S.play('effect'); }
        if (nm) showEffectBanner(nm, describeEffect(eff), 'CPUのカード効果');
        break;
      }
      case 'special': {
        var def = SP.byId[step.action.specialId];
        if (S) S.play('effect');
        if (def) showEffectBanner(def.name, describeEffect(def.effect), 'CPUのスペシャル', true);
        break;
      }
      case 'declare':
        if (S) S.play('declare');
        break;
      case 'endTurn':
        if (S) S.play('turnend');
        break;
    }
  }

  // 再生中の画面タップで早送り（ゴースト演出のタップスキップと共存させる）
  document.addEventListener('pointerdown', function () {
    if (V.cpuPlayback) V.cpuFastForward = true;
  }, true);

  // ===== 効果演出（UI再設計3 仕様3項） =====
  // 効果が解決した時、そのカードを中央に拡大し、効果文バナーを短く出す。
  var effectBannerTimer = null;
  function showEffectBanner(name, text, sub, isSpecial) {
    var node = el('effect-banner');
    if (!node) return;
    clear(node);
    if (!isSpecial) {
      var visual = cardEl(name, { extraClass: 'effect-banner-card', badge: false });
      node.appendChild(visual);
    }
    var cap = h('div', 'effect-banner-cap');
    if (sub) cap.appendChild(h('div', 'effect-banner-sub', sub));
    cap.appendChild(h('div', 'effect-banner-name', name));
    cap.appendChild(h('div', 'effect-banner-text', text || ''));
    node.appendChild(cap);
    node.hidden = false;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
    clearTimeout(effectBannerTimer);
    effectBannerTimer = setTimeout(function () {
      node.hidden = true;
      node.classList.remove('show');
    }, 1050);
  }

  // --- モーダルの土台 ---
  function openModal(title) {
    el('modal-title').textContent = title;
    clear(el('modal-body'));
    clear(el('modal-actions'));
    el('modal-backdrop').hidden = false;
    V.busy = true;
  }
  function closeModal() {
    el('modal-backdrop').hidden = true;
    V.busy = false;
    var side = el('game-side');
    if (side) side.classList.remove('detail-above-modal');
  }
  function modalButton(label, primary, onClick) {
    var b = h('button', primary ? 'primary' : '', label);
    b.addEventListener('click', onClick);
    el('modal-actions').appendChild(b);
    return b;
  }

  // decide の質問をモーダルで提示する。
  // queryHand は質問が出た瞬間の手札（巻き戻し後の表示とは別。ui-core が凍結）。
  // onAnswer(answer) が回答、onCancel はキャンセル時（開示クエリでは出さない）。
  function showQueryModal(query, queryHand, onAnswer, onCancel) {
    var st = V.session.state;
    var myHand = queryHand || st.players[0].hand;
    var finish = function (ans) { closeModal(); onAnswer(ans); };
    var cancelable = !query.discloses;
    var addCancel = function () {
      if (!cancelable) return;
      modalButton('やめる（取り消す）', false, function () { closeModal(); onCancel(); }).classList.add('cancel');
    };
    var pickOneCard = function (title, ids) {
      openModal(title);
      var row = h('div', 'card-row');
      ids.forEach(function (id) {
        row.appendChild(cardEl(st.cards[id], {
          infoName: st.cards[id],
          onClick: function () { finish(id); }
        }));
      });
      el('modal-body').appendChild(row);
      addCancel();
    };
    var pickCountCards = function (title, count) {
      openModal(title);
      var selected = {};
      var row = h('div', 'card-row');
      var confirmBtn = null;
      var redraw = function () {
        clear(row);
        myHand.forEach(function (id) {
          row.appendChild(cardEl(st.cards[id], {
            selected: !!selected[id],
            spent: G.isSpentInstance(st, id),
            infoName: st.cards[id],
            onClick: function () {
              if (selected[id]) delete selected[id];
              else if (Object.keys(selected).length < count) selected[id] = true;
              redraw();
              if (confirmBtn) confirmBtn.disabled = Object.keys(selected).length !== count;
            }
          }));
        });
      };
      redraw();
      el('modal-body').appendChild(row);
      confirmBtn = modalButton('決定（' + count + '枚）', true, function () {
        finish(Object.keys(selected));
      });
      confirmBtn.disabled = true;
      addCancel();
    };
    var pickOneName = function (title, names) {
      openModal(title);
      var row = h('div', 'row');
      names.forEach(function (nm) {
        var b = h('button', '', nm);
        b.addEventListener('click', function () { finish(nm); });
        row.appendChild(b);
      });
      el('modal-body').appendChild(row);
      addCancel();
    };

    switch (query.kind) {
      case 'pickFromTop':
        pickOneCard('山札の上から取るカードを1枚選んでください', query.cards);
        break;
      case 'pickFromDiscard':
        pickOneCard('捨て札から取るカードを1枚選んでください', query.cards);
        break;
      case 'copyTarget':
        pickOneCard('複製するカードを1枚選んでください', query.cards);
        break;
      case 'discardFromHand':
        pickCountCards('手札から捨てるカードを' + query.count + '枚選んでください', query.count);
        break;
      case 'victimDiscard':
        pickCountCards('捨てさせられるカードを' + query.count + '枚選んでください', query.count);
        break;
      case 'giveCard':
        pickOneCard('相手に渡すカードを1枚選んでください', myHand);
        break;
      case 'returnToBottom':
        pickOneCard('山札の下に戻すカードを1枚選んでください', myHand);
        break;
      case 'searchPick':
        pickOneName('取るカードを選んでください', query.candidates);
        break;
      case 'declareName':
        pickOneName('名前を宣言してください', query.candidates);
        break;
      case 'pickOpponentPattern': {
        openModal('対象にする、相手の完成パターンを選んでください');
        var row2 = h('div', 'row');
        query.patterns.forEach(function (pid) {
          var rec = st.players[1].completed.filter(function (r) { return r.patternId === pid; })[0];
          var pat = st.deckData.patterns.filter(function (x) { return x.id === pid; })[0];
          var label = (pat ? pat.name : pid) + (rec ? '（' + rec.baseScore + '点）' : '');
          var b = h('button', '', label);
          b.addEventListener('click', function () { finish(pid); });
          row2.appendChild(b);
        });
        el('modal-body').appendChild(row2);
        addCancel();
        break;
      }
      case 'chooseDefense': {
        openModal('妨害の受け方を選んでください');
        var row3 = h('div', 'row');
        query.options.forEach(function (opt) {
          var label = opt === 'shield' ? 'シールドで防ぐ（カードは失わない）' :
            '身代わり人形で受ける（捨てるカードを自分で選ぶ）';
          var b = h('button', '', label);
          b.addEventListener('click', function () { finish(opt); });
          row3.appendChild(b);
        });
        el('modal-body').appendChild(row3);
        addCancel();
        break;
      }
      default:
        // 未知の質問種別は既定の進め方に倒さず、取り消して報告する
        openModal('選択が必要です');
        el('modal-body').appendChild(h('p', '', '未対応の選択（' + query.kind + '）が発生しました。アクションを取り消します。'));
        modalButton('取り消す', true, function () { closeModal(); onCancel(); });
        break;
    }
  }

  // ===== ラウンド結果・対戦結果 =====
  function scoreRows(st, p) {
    var s = st.roundResult.scores[p];
    var pl = st.players[p];
    var lines = [];
    pl.completed.forEach(function (rec) {
      var pat = st.deckData.patterns.filter(function (x) { return x.id === rec.patternId; })[0];
      lines.push((pat ? pat.name : rec.patternId) + '：' + rec.baseScore + '点' +
        (rec.addBonus ? '＋加点' + rec.addBonus : '') + (rec.halved ? '（半減）' : ''));
    });
    if (pl.roundCardPoints) lines.push('カード効果の点数：' + pl.roundCardPoints + '点');
    return { lines: lines, s: s };
  }

  // ===== 勝敗演出（UI再設計3 仕様3項） =====
  // ラウンド終了時とマッチ終了時に、全画面の結果オーバーレイを出す：
  // 大きな結果文字＋スコア内訳＋次の行動ボタン、の2段構え。
  // 結果文字はラウンド＝「上がり！」系、マッチ＝WIN／LOSE／DRAW と
  // 使い分ける（UI3-M06）
  function openResultOverlay(titleText, titleClass, soundName) {
    var overlay = el('result-overlay');
    var title = el('result-title');
    var body = el('result-body');
    var actions = el('result-actions');
    clear(body);
    clear(actions);
    title.textContent = titleText;
    title.className = 'result-title ' + titleClass;
    overlay.hidden = false;
    overlay.classList.remove('show');
    void overlay.offsetWidth;
    overlay.classList.add('show');
    V.busy = true;
    if (soundName && window.AgariSound) window.AgariSound.play(soundName);
    return { body: body, actions: actions };
  }
  function closeResultOverlay() {
    var overlay = el('result-overlay');
    if (overlay) {
      overlay.hidden = true;
      overlay.classList.remove('show');
    }
    V.busy = false;
  }
  function resultButton(actions, label, primary, onClick) {
    var b = h('button', primary ? 'primary' : '', label);
    b.addEventListener('click', onClick);
    actions.appendChild(b);
    return b;
  }

  function showRoundResult() {
    var st = V.session.state;
    var rr = st.roundResult;
    // 大タイトルは「上がり」系にする（UI3-M06）：WIN/LOSE/DRAW は
    // マッチ終了時のみ。ラウンドの勝ちを WIN と出すと試合の勝敗と
    // 誤認されるため。色のクラス（win=金／lose=灰）は見た目の割当
    // としてそのまま使う。音も勝敗音でなく宣言音に寄せる
    var titleText = rr.agariPlayer === null ? '流れ' :
      (rr.agariPlayer === 0 ? '上がり！' : '相手が上がり！');
    var titleClass = rr.agariPlayer === null ? 'draw' :
      (rr.agariPlayer === 0 ? 'win' : 'lose');
    var parts = openResultOverlay(titleText, titleClass,
      rr.agariPlayer === null ? null : 'declare');
    var body = parts.body;
    body.appendChild(h('p', 'result-sub',
      'ラウンド' + rr.round + '：' +
      (rr.agariPlayer === null ? '上がりなし（流れ）' :
        (rr.agariPlayer === 0 ? 'あなたが上がりました！' : 'CPUが上がりました'))));
    [0, 1].forEach(function (p) {
      var r = scoreRows(st, p);
      var sec = h('div', 'result-sec');
      sec.appendChild(h('h4', '', p === 0 ? 'あなた' : 'CPU'));
      if (r.lines.length) {
        var ul = h('ul', '');
        r.lines.forEach(function (t) { ul.appendChild(h('li', '', t)); });
        sec.appendChild(ul);
      } else {
        sec.appendChild(h('p', '', '完成パターンなし'));
      }
      sec.appendChild(h('p', '',
        'パターン点 ' + r.s.patternSum + '点 ／ 小計 ' + r.s.subtotal + '点' +
        (rr.agariPlayer === p ? ' ／ 上がりボーナス ' + r.s.bonus + '点' : ' ／ 途中点50%') +
        ' → このラウンド ' + r.s.total + '点'));
      sec.appendChild(h('p', '', '累計：' + st.scores[p] + '点'));
      body.appendChild(sec);
    });
    resultButton(parts.actions, '次のラウンドへ', true, function () {
      closeResultOverlay();
      G.nextRound(V.session.state);
      syncEngineLog();
      render();
      playDealFx();
      maybeCpuTurn();
    });
  }

  function showMatchResult() {
    var st = V.session.state;
    var mr = st.matchResult;
    var titleText = mr.winner === null ? 'DRAW' : (mr.winner === 0 ? 'WIN' : 'LOSE');
    var titleClass = mr.winner === null ? 'draw' : (mr.winner === 0 ? 'win' : 'lose');
    var parts = openResultOverlay(titleText, titleClass,
      mr.winner === null ? null : (mr.winner === 0 ? 'win' : 'lose'));
    var body = parts.body;
    body.appendChild(h('p', 'result-sub',
      mr.winner === null ? '引き分け' : (mr.winner === 0 ? 'あなたの勝ち！' : 'CPUの勝ち')));
    var table = h('table', 'score-table');
    var tr1 = h('tr', '');
    tr1.appendChild(h('th', '', ''));
    tr1.appendChild(h('th', '', '合計点'));
    tr1.appendChild(h('th', '', '上がり回数'));
    table.appendChild(tr1);
    [0, 1].forEach(function (p) {
      var tr = h('tr', '');
      tr.appendChild(h('td', '', p === 0 ? 'あなた' : 'CPU'));
      tr.appendChild(h('td', '', String(mr.scores[p])));
      tr.appendChild(h('td', '', String(mr.agariCounts[p])));
      table.appendChild(tr);
    });
    body.appendChild(table);
    resultButton(parts.actions, 'もう一度（同じ設定）', true, function () {
      closeResultOverlay();
      V.startFlow(V.lastConfig);
    });
    resultButton(parts.actions, 'メニューへ', false, function () {
      closeResultOverlay();
      V.session = null;
      showScreen('screen-home');
    });
  }

  // ===== ui-setup.js への共有 =====
  V.render = render;
  V.runAction = runAction;
  V.maybeCpuTurn = maybeCpuTurn;
  V.openSheet = openSheet;
  V.closeSheet = closeSheet;
  V.showCardDetail = showCardDetail;
  V.showSpecialDetail = showSpecialDetail;
  V.closeCardDetail = closeCardDetail;
  V.playDealFx = playDealFx;
  V.showEffectBanner = showEffectBanner;
  V.dropCardToField = dropCardToField;
  V.cancelDrag = cancelDrag;
  V.renderEndTurnBtn = renderEndTurnBtn;
  V.onEndTurnBtn = onEndTurnBtn;
})();
