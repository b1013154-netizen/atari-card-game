// アワセリア 画面（DOM担当）：対戦画面の描画・進捗・アクションとモーダル・結果表示。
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
  // このラウンドの獲得点チップ：メインの得点表示（st.scores）は
  // マッチ累計で、ラウンド終了時に一括加算される仕様のため、完成
  // してもメイン表示が動かず「0点のまま」に見えた（実描画指摘）。
  // エンジンの計算（computeRoundScore の小計）をそのまま使い、
  // ラウンド内の小計をチップで常時見せる。加算タイミングそのものは
  // 変えず、チップの title で「ラウンド終了時に加算」と明示する。
  var lastRoundSubtotal = [null, null];
  function renderRoundChip(id, p) {
    var node = el(id);
    if (!node) return;
    var st = V.session.state;
    var inRound = st.phase === 'draw' || st.phase === 'action';
    var sub = 0;
    if (inRound && G.computeRoundScore) {
      try { sub = G.computeRoundScore(st, p, null).subtotal; }
      catch (e) { sub = 0; }
    }
    if (!inRound || sub <= 0) {
      node.hidden = true;
      lastRoundSubtotal[p] = inRound ? sub : null;
      return;
    }
    node.hidden = false;
    node.textContent = '+' + sub;
    node.title = 'このラウンドで獲得した点（' + sub + '点）。' +
      'ラウンド終了時に合計点へ加算されます' +
      '（上がれなかった場合は途中点として半分になります）';
    node.classList.toggle('bump',
      lastRoundSubtotal[p] != null && sub > lastRoundSubtotal[p]);
    lastRoundSubtotal[p] = sub;
  }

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

    // F区画の統合バッジ（管理表 B-02 の統合先。再構築 rev.2 §6-2・§6-9）：
    // ラウンド・完成数・累計点を分けて常設表示する。上がり回数
    // （agariCounts）は「そのラウンドの完成数」と誤読されるため
    // ここには出さず、結果画面の戦績表だけに留める（GPT C-05）
    var bar = el('match-bar');
    clear(bar);
    // 表示は2つの span に分ける：狭幅（450px以下）ではバッジ内で
    // 2つの span を縦積みにし、第2の「・」の位置で必ず2行に割る
    // ため（battle.css の狭幅帯）。連結した textContent は従来どおり
    // 「R{n}/{総}・完成 {n}/3役・累計 {点}」になる（C-05／PA-1）
    bar.appendChild(h('span', '',
      'R' + st.round + '/' + st.config.roundsTotal +
      '・完成 ' + me.completed.length + '/3役・'));
    bar.appendChild(h('span', '', '累計 ' + st.scores[0] + '点'));
    bar.title = st.deckData.name + '／' + (st.config.mode === 'simple' ? 'シンプル版' : '上級版') +
      '／CPUの完成 ' + opp.completed.length + '/3役';

    // A区画（相手）：肖像メダリオン＋スペシャル縦ミニ列＋得点プラーク＋紋章
    renderLeaderPortrait(el('opp-leader'), st);
    el('opp-score').textContent = st.scores[1] + '点';
    renderRoundChip('opp-round-score', 1);
    el('opp-status').textContent =
      (opp.shields.length ? 'シールド×' + opp.shields.length : '') +
      (G.barrierActive(st, 1) ? '結界' : '');
    var oppHand = el('opp-hand');
    clear(oppHand);
    for (var i = 0; i < opp.hand.length; i++) {
      oppHand.appendChild(h('span', 'back-sliver'));
    }
    oppHand.appendChild(h('span', 'backs-count', String(opp.hand.length)));
    renderCrests(el('opp-crests'), opp.completed.length, 1);
    el('opp-crests').title = completedTitle(opp, st, 'CPU');
    // 相手の完成カードの組は A 区画に常設しない（紋章で数を示し、
    // 実カードの組は結果画面の戦績表で両者分を見せる。再構築 rev.2 §5・§6-1）
    renderOppSpecials(opp);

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
    renderMarket(st);
    // ターンバナー（管理表 B-10）は廃止（再構築 rev.2 §6-9）。ターンの
    // 切り替わりはターン開始フラッシュと終了メダリオンの状態で伝える

    // F区画（自分）：肖像＋累計スコア＋状態
    renderMyPortrait(el('my-leader'));
    el('my-score').textContent = st.scores[0] + '点';
    renderRoundChip('my-round-score', 0);
    el('my-status').textContent =
      (me.shields.length ? 'シールド×' + me.shields.length : '') +
      (G.barrierActive(st, 0) ? '結界' : '');
    // 手札枚数チップ「◯/上限」（UI再設計3 仕様4項）。上限はモード別。
    // 上限超過時は警告色にする（GPT相談2 §3-2：通常時の操作系は
    // この枚数表示と終了ボタンだけ。超過の異常は色で伝える）
    var hc = el('hand-count');
    if (hc) {
      hc.textContent = me.hand.length + '/' + UI.handLimit(st);
      hc.classList.toggle('over', me.hand.length > UI.handLimit(st));
    }
    renderCrests(el('my-crests'), me.completed.length, 0);
    el('my-crests').title = completedTitle(me, st, 'あなた');
    renderCompletedStrip(el('my-completed'), me, 0);
    updateCompletionNote();
    updateTurnState(st);
    renderMySpecials();
    renderHand();
    renderActions();
    renderProgress();
    renderEndTurnBtn();
    updateReachPulse(st);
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
      var cur = el('cutin-banner');
      if (cur) { cur.hidden = true; cur.classList.remove('show'); }
    }, 1100);
  }

  // リーチへの遷移で場の魔法陣を1回だけ弱く光らせる（再構築 rev.2 §8：
  // 常時点滅はしない。以後は進捗プラークの不足カードの点灯だけが残る）
  function updateReachPulse(st) {
    var info = reachInfo(st, 0);
    var key = Object.keys(info.patternIds).sort().join(',');
    var prev = V.lastReachKey;
    V.lastReachKey = key;
    if (prev == null || prev === key) return;
    var fresh = key.split(',').filter(function (id) {
      return id && prev.split(',').indexOf(id) < 0;
    });
    if (!fresh.length) return;
    var zone = el('drop-zone');
    if (!zone || !fxEnabled()) return;
    zone.classList.remove('field-pulse-once');
    void zone.offsetWidth;
    zone.classList.add('field-pulse-once');
    setTimeout(function () { zone.classList.remove('field-pulse-once'); }, 500);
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
    // プレイヤー側の肖像は魔法使いの女の子（静止画の対戦画面準拠）
    var img = document.createElement('img');
    img.src = 'art/leaders/wizard-girl.webp';
    img.alt = 'あなた';
    node.appendChild(img);
  }

  // 役完成の紋章スロット（design-rules §5 対戦）：3つの円形ソケットに、
  // 完成した役の数だけ金紋章が入る。未完成は暗いソケット＋紋章の影。
  // feedback3-4：相手側も同じ renderCrests で埋まる実装だったが、
  // 「埋まったか」が小さい紋章の色だけでは読み取りづらく、相手側で
  // 機能しているか利用者が確認できなかった。対策として (1) 完成数
  // 「n/3」の数値ラベルを紋章列の右に常設する（両者共通）、
  // (2) 新しく埋まった紋章にだけ短時間のパルスを付ける、
  // (3) 紋章列の title に完成済み役名＋得点の一覧を出す。
  var crestPrevCounts = { 0: null, 1: null };
  var crestFilledAt = { 0: 0, 1: 0 };
  function renderCrests(node, completedCount, owner) {
    if (!node) return;
    clear(node);
    var justIdx = -1;
    if (owner === 0 || owner === 1) {
      var prev = crestPrevCounts[owner];
      if (prev != null && completedCount > prev) {
        crestFilledAt[owner] = Date.now();
      }
      if (completedCount < (prev || 0)) crestFilledAt[owner] = 0; // 新ラウンドでリセット
      crestPrevCounts[owner] = completedCount;
      if (completedCount > 0 && Date.now() - crestFilledAt[owner] < 3000) {
        justIdx = completedCount - 1;
      }
    }
    for (var i = 0; i < 3; i++) {
      var slot = h('span', 'crest-slot' + (i < completedCount ? ' filled' : '') +
        (i === justIdx ? ' just-filled' : ''));
      var img = document.createElement('img');
      img.src = 'art/crest.webp';
      img.alt = i < completedCount ? '完成した役の紋章' : '';
      slot.appendChild(img);
      node.appendChild(slot);
    }
    node.appendChild(h('span', 'crest-count', completedCount + '/3'));
  }
  // 紋章列の title（完成済みの役名＋得点。ホバー／長押しで一覧できる）
  function completedTitle(pl, st, who) {
    if (!pl.completed.length) return who + 'はまだ完成していません（0/3）';
    var parts = pl.completed.map(function (rec) {
      var pat = st.deckData.patterns.filter(function (x) { return x.id === rec.patternId; })[0];
      return (pat ? pat.name : rec.patternId) + ' ' + rec.baseScore + '点';
    });
    return who + 'の完成（' + pl.completed.length + '/3）：' + parts.join('、');
  }

  // 直近の完成の常設サマリー（feedback3-3）。完成演出（寄せ→役名→
  // 点数→紋章収納）は約0.9〜1.1秒で消えるため、一瞬目を離すと
  // 「誰が・何の役を・何点で」完成させたか分からなかった。演出の
  // 流れは変えず、最後の完成1件を盤の場の上端に帯として残す
  // （次の完成かラウンド終了まで）。記録は状態の確定時点に
  // recordCompletions で更新し（GPT C-02）、表示は render のたびに
  // ここで同期する。
  var lastCompletion = null; // {session, owner, name, scoreLabel, count, round}
  function updateCompletionNote() {
    var node = el('completion-note');
    if (!node) return;
    var st = V.session && V.session.state;
    var rec = lastCompletion;
    if (!st || !rec || rec.session !== V.session || rec.round !== st.round ||
        (st.phase !== 'draw' && st.phase !== 'action')) {
      node.hidden = true;
      return;
    }
    node.hidden = false;
    node.textContent = (rec.owner === 0 ? 'あなた' : 'CPU') + 'が完成：『' +
      rec.name + '』' + rec.scoreLabel + '（完成 ' + rec.count + '/3）';
    node.classList.toggle('cpu', rec.owner === 1);
  }

  // ターン状態の常設表示（GPTフェーズ末レビュー UI指摘・高）：
  // 手番とフェイズはフラッシュ（約1秒で消える）だけに依存せず、
  // 小さく常設する。フラッシュを見逃しても「いま誰の番で、何を
  // すればいいか」が常に読める。要素は初回 render 時に JS で生成
  // して E区画（自分の完成帯）の右端へ差し込む。当初は F区画の
  // .f-sub（統合バッジと同じ行）に置いていたが、390px幅では
  // 肖像＋アイコン3個に挟まれた f-info が約162pxしかなく、チップ＋
  // バッジだけで行の予算を使い切り、ターン状態が幅0に潰れて
  // 画面端へはみ出していた（実測で判明）。E区画は完成ミニ束の
  // 右側に空きがあり、完成が増えたらミニ束側が優先で縮む
  // （.completed-strip と .turn-state の flex 縮小配分）。
  function turnStateText(st) {
    if (!st) return '';
    if (st.phase === 'roundEnd') return 'ラウンド終了';
    if (st.phase === 'matchEnd') return '対戦終了';
    if (st.phase !== 'draw' && st.phase !== 'action') return '';
    if (st.current === 1) return '相手のターン／CPUが行動中';
    if (st.phase === 'draw') return 'あなたのターン／カードを引いてください';
    var ts = st.turnState;
    var tac = 0, dec = 0;
    if (ts) {
      // 戦術行動の残り枠：上級版は合算枠（combined）、シンプル版は
      // カード効果・探索の枠（スペシャルは別枠。checkEffectFrame と同じ）
      tac = st.config.modeConfig.effectFrames === 'combined'
        ? Math.max(0, 1 - ts.specialsUsed - ts.cardEffectsUsed)
        : Math.max(0, 1 - ts.cardEffectsUsed);
      dec = ts.noDeclare ? 0 :
        Math.max(0, 1 + ts.extraDeclarations - ts.declarationsUsed);
    }
    return 'あなたのターン／戦術行動：あと' + tac + '回・宣言：あと' + dec + '回';
  }
  function updateTurnState(st) {
    var zone = document.querySelector('.zone-e');
    if (!zone) return;
    var node = el('turn-state');
    if (!node) {
      node = h('span', 'turn-state');
      node.id = 'turn-state';
      zone.appendChild(node);
    } else if (node.parentNode !== zone) {
      zone.appendChild(node);
    }
    var text = turnStateText(st);
    node.hidden = !text;
    if (text && node.textContent !== text) node.textContent = text;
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
      // E 区画は高さ40pxの記録帯（再構築 rev.2 §6-1）：ラベルは得点だけに
      // 絞り、役名と構成は組の title と結果画面の戦績表で見せる
      var label = rec.baseScore + '点' +
        (rec.addBonus ? '+' + rec.addBonus : '') + (rec.halved ? '・半減' : '');
      set.title = (pat ? pat.name : rec.patternId) + '（' + label + '）';
      set.appendChild(h('span', 'set-label', label));
      node.appendChild(set);
    });
  }

  // 公開市場（再構築 rev.2 §6-3：盤と一体の市場壇）。壇（#market-altar）
  // は常設し、市場カードは壇素材の窪みに嵌る位置（CSSの nth-child 座標、
  // 素材実測に基づく）に置く。市場が無効なマッチでは壇に蓋をし、
  // レイアウトは変えない（閉じた壇。観点 B-10）。
  // 自分のドローフェイズでは、カードのタップ＝その1枚＋山札から
  // 残り枚数を引く「市場ドロー」（選択シートを経由しない。§6-4）。
  // それ以外の場面ではタップで詳細を開く（市場は公開情報）。
  function renderMarket(st) {
    var box = el('market-cards');
    if (!box) return;
    var altar = el('market-altar');
    var lid = el('market-lid');
    var row = el('market-row'); // 試作比較ビルド側の旧置き場（互換用）
    if (!st.config.market) {
      if (altar) altar.classList.add('closed');
      if (lid) lid.hidden = false;
      if (row) row.hidden = true;
      clear(box);
      return;
    }
    if (altar) altar.classList.remove('closed');
    if (lid) lid.hidden = true;
    if (row) row.hidden = false;
    clear(box);
    var canTake = !V.busy && st.current === 0 && st.phase === 'draw' &&
      UI.drawCountFor(st, 0) >= 2;
    st.market.forEach(function (id) {
      var name = st.cards[id];
      var spent = G.isSpentInstance(st, id);
      var card = cardEl(name, {
        spent: spent,
        note: spent ? '使用済' : null,
        infoName: name,
        onClick: function () {
          if (canTake) {
            runAction({ type: 'draw', choice: 'market', marketCardId: id });
          } else {
            showCardDetail(name, { owner: 0, instanceId: id });
          }
        }
      });
      if (canTake) card.classList.add('market-takeable');
      // 名前の段階縮小（市場専用の閾値）：壇のカードは58px幅で
      // 名前帯の内寸が約52pxしかない。手札用の閾値（8文字〜）では
      // 5文字の「じゃがいも」（10px×5＝50px、フォントの実寸次第で
      // 52pxを超える）が折り返して2行目が壇の下端に掛かっていた
      // （再QA 実描画指摘）。市場は5文字〜・7文字〜の2段で縮小し、
      // 7文字までを1行に収める（8px／7px。CSS側と対）
      if (name.length >= 7) card.classList.add('nl-long');
      else if (name.length >= 5) card.classList.add('nl-mid');
      if (fxHiddenActive('market:' + id)) card.style.visibility = 'hidden';
      box.appendChild(card);
    });
    var hint = el('market-hint');
    if (hint) {
      hint.textContent =
        st.phase === 'draw' && st.current === 0
          ? (canTake
              ? 'ドロー：タップでこの1枚＋山札' + (UI.drawCountFor(st, 0) - 1) + '枚'
              : 'このターンは1枚しか引けないため市場は使えません')
          : 'ドローのときに1枚取れます（取られた分はすぐ補充されます）';
    }
  }

  // 相手のスペシャル：肖像の右縁に沿った縦のミニ列（再構築 rev.2 §6-2）。
  // 裏向きミニカード（14×20px）を縦ピッチ8pxで重ね、合計52px。
  // 残数バッジは列の最下部のミニカードに重ねて表示する（R-1 の定義）。
  // 使用済みはその1枚だけ暗転する。中身は表示しない（非公開のまま）。
  function renderOppSpecials(opp) {
    var node = el('opp-specials');
    if (!node) return;
    clear(node);
    opp.specials.forEach(function (s, i) {
      var mini = h('span', 'sp-mini-back' + (s.used ? ' used' : ''));
      mini.style.top = (i * 8) + 'px';
      node.appendChild(mini);
    });
    var left = opp.specials.filter(function (s) { return !s.used; }).length;
    node.appendChild(h('span', 'osp-count', '残' + left));
    node.title = '相手のスペシャル（残り' + left + '枚）';
  }

  function renderMySpecials() {
    var st = V.session.state;
    var node = el('my-specials');
    clear(node);
    st.players[0].specials.forEach(function (entry) {
      var def = SP.byId[entry.id];
      // 左端の縦ソケット列（再構築 rev.2 §6-5）：ソケットは系統の宝石
      // 紋章（系統色＋モチーフ文字）を持つ 44×44px の部品とし、実カード
      // （紫金枠の横型カード）はタップで場の中央に拡大表示する
      // （詳細シートの先頭。発動時は中央演出バナー）。
      // 状態：使える＝金の縁＋弱い光／使用済み＝暗転＋斜めの蓋／
      // それ以外＝通常。ソケット全体がタップ対象。
      var genre = V.specialGenreFor(def);
      var usable = specialUsableNow(st, entry);
      var chip = h('button', 'special-chip sp-socket' +
        (entry.used ? ' used' : usable ? ' usable' : ' plain'));
      chip.type = 'button';
      chip.dataset.sid = entry.id;
      var gem = h('span', 'sp-gem');
      gem.style.setProperty('--spc', genre.color);
      gem.appendChild(h('span', 'sp-gem-mark', genre.mark));
      chip.appendChild(gem);
      chip.appendChild(h('span', 'sp-socket-name', def ? def.name : entry.id));
      chip.title = (def ? def.name : entry.id) + '（' + genre.label + '）' +
        (entry.used ? '：使用済み' : '');
      chip.setAttribute('aria-label', chip.title);
      // UI-H01：本体タップでは即使用しない。詳細を開き、詳細内の
      // 「使用する」ボタンで確定する（誤操作で消費しないため）。
      // ただし確認省略ONのときは、本体タップでそのまま使う
      // （UI再設計3 仕様2項。使えないスペシャルは従来通り詳細で理由を見る）。
      chip.addEventListener('click', function () {
        if (V.settings.skipConfirm && specialUsableNow(st, entry)) {
          runAction({ type: 'special', specialId: entry.id });
          return;
        }
        showSpecialDetail(entry);
      });
      node.appendChild(chip);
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
    // 上限超過時（捨て札選択中など）はラック側で一段圧縮し、2段目の
    // 名前帯まで画面内に収める（rackLayout の overLimit 参照）
    var layout = V.rackLayout(avail, n, wide, n > UI.handLimit(st));
    var cardW = layout.cardW, cardH = layout.cardH;
    var rows = [];
    var pos = 0;
    layout.rows.forEach(function (count) {
      rows.push(ids.slice(pos, pos + count));
      pos += count;
    });
    if (!rows.length) rows = [[]];
    node.classList.toggle('rack-2row', rows.length === 2);
    node.classList.toggle('rack-fan', !!layout.fan);
    // 進行操作（効果・捨て札の選択）ができるのは自分の行動フェーズだけ。
    // 詳細の閲覧はそれと分離し、手番・フェーズ・実行中を問わず許可する
    // （UI-H02：ドロー前・配札直後・CPUターン中でもタップで見れる）。
    var canOperate = !V.busy && st.current === 0 && st.phase === 'action';
    rows.forEach(function (rowIds) {
      var row = h('div', 'rack-row' + (layout.fan ? ' fan-row' : ''));
      rowIds.forEach(function (id, idxInRow) {
        var name = st.cards[id];
        var spent = G.isSpentInstance(st, id);
        var opts = { spent: spent, note: spent ? '使用済み' : null, dataIid: id };
        // 選択モード中はタップ＝選択に一本化し、詳細は別導線にする
        // （実描画指摘：タップで詳細が開く競合で効果を発動できなかった）。
        // カード隅の「i」ボタンが詳細シートを開く専用導線になる
        if (V.pickMode) {
          opts.infoName = name;
          opts.infoInstanceId = id;
        }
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
        } else if (canOperate && V.pickMode === 'explore') {
          // 汎用探索モード（試作）：効果モードと同じ2タップ作法。
          // 1タップ目は消費候補の持ち上げ（消費しない）、確定は
          // ドックの「このカードで探索する」だけ。再タップは解除。
          if (!spent && UI.effectFrameAvailable(st, 'card')) {
            if (V.explorePickId === id) opts.selected = true;
            opts.onClick = function () {
              if (V.explorePickId === id) {
                V.explorePickId = null;
              } else {
                V.explorePickId = id;
                V.exploreDenyId = null;
              }
              showCardDetail(name, { owner: 0, instanceId: id, silent: true });
              render();
            };
          } else {
            if (V.exploreDenyId === id) opts.extraClass = (opts.extraClass ? opts.extraClass + ' ' : '') + 'inspected';
            opts.onClick = function () {
              V.explorePickId = null;
              V.exploreDenyId = id;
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
        if (layout.fan) {
          // 1段ファン（再構築 rev.2 §6-8）：見える帯（ピッチぶん）だけが
          // 次のカードに重ならず、帯そのものがタップ範囲になる。
          // 選択中・確認中・ドラッグ対象のカードは最前面に出す
          if (idxInRow > 0) d.style.marginLeft = (layout.pitch - cardW) + 'px';
          var front = id === V.inspectId || id === V.effectPickId ||
            id === V.explorePickId || id === V.effectDenyId ||
            id === V.exploreDenyId || !!opts.selected ||
            (V.dragState && V.dragState.id === id);
          d.style.zIndex = front ? 40 : (idxInRow + 1);
          if (front) d.classList.add('fan-front');
        }
        // 演出の着地点になっている間は実カードを隠す（UI-M02）
        if (fxHiddenActive('hand:' + id)) d.style.visibility = 'hidden';
        attachDetailHover(d, name, 0, id);
        // ドラッグ操作（UI再設計3 仕様2項）：自分の行動フェーズで、
        // 捨て札モード以外のときに場へドラッグできる。汎用探索モード
        // （試作）も、ドロップ先の解釈が無いためドラッグ対象外にする。
        // 効果モードも対象外にする：ドラッグ基盤の pointerdown が
        // タップと競合し、わずかなブレでドラッグ扱いになって後続の
        // クリック（＝選択）が抑止され、効果を選べなくなる事故が
        // 実描画で確認されたため。選択モード中はタップ＝選択に統一
        // し、場へ出す操作はモードを抜けてから行う（探索と同作法）
        if (canOperate && V.pickMode !== 'discard' && V.pickMode !== 'explore' &&
            V.pickMode !== 'effect') {
          d.classList.add('draggable');
          attachDrag(d, id);
        }
        row.appendChild(d);
      });
      node.appendChild(row);
    });
    var sortBtn = el('hand-sort');
    if (sortBtn) {
      // F区画の系統5アイコン（再構築 rev.2 §6-2）：表示はアイコン＋短い
      // 現在値、完全なモード名は title に出す
      var modeShort = V.handSortMode === 'name' ? '名前' :
        V.handSortMode === 'pattern' ? '役' : '標準';
      var modeEl = sortBtn.querySelector('.sort-mode');
      if (modeEl) modeEl.textContent = modeShort;
      else sortBtn.textContent = '並び替え：' + modeShort;
      sortBtn.title = '並び替え：' +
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
    // 捨て札の上では捨て札側を光らせる（捨てる場所の明示。モード中は除く）
    var dp = el('discard-pile');
    if (dp) dp.classList.toggle('drop-hot',
      !V.pickMode && pointInDiscardPile(ev.clientX, ev.clientY));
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

  // 捨て札の上へのドロップ判定（GPT相談2 §3-2：ドラッグで捨てる）。
  // 矩形が取れない環境（jsdom等、幅・高さとも0）では対象にしない
  // ＝従来の「場へ出す」ドロップ判定を一切変えない（劣化動作）。
  function pointInDiscardPile(x, y) {
    var r = rectOf(el('discard-pile'));
    if (!r) return false;
    return x >= r.left && x <= r.left + r.width &&
           y >= r.top && y <= r.top + r.height;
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
    var dpEnd = el('discard-pile');
    if (dpEnd) dpEnd.classList.remove('drop-hot');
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
    // 捨て札の上に落としたら「捨てる」：捨て札モードへ入り、その
    // カードを選択済みにする（GPT相談2 §3-2。実際に捨てるのは
    // ターン終了時で、確定までは取り消せる）
    if (!V.pickMode && pointInDiscardPile(up.clientX, up.clientY)) {
      enterDiscardMode(drag.id);
      return;
    }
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

  // 汎用探索モードで使えないカードの理由（試作）。消費の可否は
  // 最終的にエンジンが判定するが、表示用に切り分ける。
  function exploreDenyReason(st, id) {
    if (G.isSpentInstance(st, id)) {
      return '使用済みのカードは、このラウンドは探索にも使えません';
    }
    if (!UI.effectFrameAvailable(st, 'card')) {
      return 'カード効果と共通の枠のため、このターンはもう使えません';
    }
    return 'このカードは探索に使えません';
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
  // スペシャルが「いつ使えるか」の一文（詳細用）。使えない理由
  // （specialDenyReason）と対で出し、開いたタイミングが悪くても
  // 次に使える場面が分かるようにする。
  function specialTimingNote(st, entry) {
    if (V.busy || st.current !== 0 || st.phase !== 'action') {
      return '使えるタイミング：自分のターンの行動フェーズです。';
    }
    if (!UI.effectFrameAvailable(st, 'special')) {
      return '使えるタイミング：次の自分のターン（そのターンの効果枠が空いているとき）です。';
    }
    return '使えるタイミング：発動条件がそろった、自分のターンの行動フェーズです。';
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
    // ドックは廃止し、文脈アクションは場の下端に浮く（再構築 rev.2
    // §6-6）。レイアウト寸法は固定予算で確定しているため、旧ドックの
    // 状態クラス（.gm-declare 等）による帯域圧縮も廃止した
    var dock = el('action-dock'); // 試作比較ビルド側の旧置き場（互換用）
    if (dock) dock.classList.remove('has-declare');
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
      if (st.config.market) {
        // 公開市場（試作）：取る操作は市場カード自体のタップで行う。
        // ここでは選べること（と、選べない理由）だけを明示する。
        bar.appendChild(h('span', 'bar-label',
          UI.drawCountFor(st, 0) >= 2
            ? '公開市場のカードをタップすると、その1枚＋山札' +
              (UI.drawCountFor(st, 0) - 1) + '枚を引けます'
            : 'このターンは1枚しか引けないため、公開市場は使えません'));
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
      // 詳細は別導線（タップ＝選択と競合させない）：選択中／理由表示中の
      // カードの詳細シートをこのボタンで開く。カード隅の「i」ボタンでも
      // 開ける
      var detailIdE = V.effectPickId != null ? V.effectPickId : V.effectDenyId;
      if (detailIdE != null) {
        var bDetailE = h('button', '', '詳細を見る');
        (function (did) {
          bDetailE.addEventListener('click', function () {
            showCardDetail(st.cards[did], { owner: 0, instanceId: did });
          });
        })(detailIdE);
        bar.appendChild(bDetailE);
      }
      var bCancelE = h('button', 'cancel', 'やめる');
      bCancelE.addEventListener('click', function () {
        V.pickMode = null; V.effectPickId = null; V.effectDenyId = null; render();
      });
      bar.appendChild(bCancelE);
      return;
    }
    if (V.pickMode === 'explore') {
      // 汎用探索（試作。simple-effects-redesign-spec.md 第4項）：手札
      // 1枚を消費して山札の上3枚から1枚選ぶ。個別カード効果と共通の
      // 1ターン1回枠を使うことを、選択中表示と確定ボタンで明示する。
      // 効果モードと同じ作法で、1タップ目は持ち上げ（消費しない）、
      // 確定はドックのボタンだけ。再タップは選択解除。
      if (V.explorePickId != null) {
        bar.appendChild(h('span', 'bar-label',
          '選択中：' + st.cards[V.explorePickId] +
          ' を消費して、山札の上3枚から1枚選びます（カード効果と共通で1ターン1回まで）'));
        var bExplore = h('button', 'primary', 'このカードで探索する');
        bExplore.addEventListener('click', function () {
          var id = V.explorePickId;
          V.pickMode = null;
          V.explorePickId = null;
          V.exploreDenyId = null;
          V.inspectId = null;
          // 消費するカードと内容を見たうえでの明示的な確定操作
          runAction({ type: 'explore', cardId: id }, { explicit: true });
        });
        bar.appendChild(bExplore);
      } else if (V.exploreDenyId != null) {
        bar.appendChild(h('span', 'bar-label',
          st.cards[V.exploreDenyId] + '：' + exploreDenyReason(st, V.exploreDenyId)));
      } else {
        bar.appendChild(h('span', 'bar-label',
          '探索に使う（消費する）カードを手札から選んでください'));
      }
      // 詳細は別導線（効果モードと同じ作法）
      var detailIdX = V.explorePickId != null ? V.explorePickId : V.exploreDenyId;
      if (detailIdX != null) {
        var bDetailX = h('button', '', '詳細を見る');
        (function (did) {
          bDetailX.addEventListener('click', function () {
            showCardDetail(st.cards[did], { owner: 0, instanceId: did });
          });
        })(detailIdX);
        bar.appendChild(bDetailX);
      }
      var bCancelX = h('button', 'cancel', 'やめる');
      bCancelX.addEventListener('click', function () {
        V.pickMode = null; V.explorePickId = null; V.exploreDenyId = null; render();
      });
      bar.appendChild(bCancelX);
      return;
    }
    if (V.pickMode === 'discard') {
      var required = UI.requiredDiscards(st, 0);
      var chosen = Object.keys(V.discardSelection).length;
      // GPT相談2 §3-2：捨てる必要がある場合だけ入る選択モード。確定は
      // ドックの大きなボタンではなく右端の終了メダリオンに一本化する
      // （必要枚数を満たすとメダリオンが「確定」に点灯する。確定する
      // までは「やめる」で取消可能）。
      // 捨て札の要否と残り枚数を明示する（UI再設計3 仕様4項）：
      // 必要がある時は「あと◯枚捨ててください」、無い時は任意であることと
      // 「そのまま終われる」ことを出す。丸ボタン側にも同じ残りが出る。
      bar.appendChild(h('span', 'bar-label discard-status',
        (required > 0
          ? '手札が上限を超えています。あと ' + (required - chosen) + ' 枚捨ててください' +
            '（' + chosen + '枚選択中／必要 ' + required + ' 枚）'
          : '捨てるカードを選んでください（任意：選ばなくてもそのまま終われます）' +
            '（' + chosen + '枚選択中）') +
        (chosen >= required ? '：右の「確定」でターンを終えます' : '')));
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
      V.pickMode = 'effect'; V.effectPickId = null; V.effectDenyId = null; V.inspectId = null;
      // 詳細シートが開いたままだと、モード中のタップ（silent な内容
      // 差し替え）が「詳細が開いただけ」に見え、確定ボタンに気づけない。
      // モードへ入る時点でシートを閉じ、詳細はモード内の別導線で開く
      closeCardDetail();
      render();
    });
    bar.appendChild(bEff);

    // 汎用探索（試作ビルドのみ。st.config.explore が立つマッチでのみ
    // 出す）：どのカードでも「1枚消費して山札の上3枚から1枚選ぶ」
    // 使い道を持たせる。個別カード効果と共通の1ターン1回枠なので、
    // 枠を使い切ったターンは効果ボタンと一緒に無効になる。
    if (st.config.explore) {
      var anyExplore = st.players[0].hand.some(function (id) {
        return !G.isSpentInstance(st, id);
      });
      // 文言は設計 §6-6 の定義（「探索する」）に合わせる。説明は
      // title とモード内の案内文が担う（静的QA 軽微指摘への対応）
      var bExploreEntry = h('button', '', '探索する');
      bExploreEntry.disabled = !(anyExplore && UI.effectFrameAvailable(st, 'card'));
      bExploreEntry.title = !UI.effectFrameAvailable(st, 'card')
        ? 'カード効果と共通の枠のため、このターンはもう使えません'
        : '手札1枚を消費して、山札の上3枚から1枚選びます（カード効果と共通で1ターン1回まで）';
      bExploreEntry.addEventListener('click', function () {
        V.pickMode = 'explore'; V.explorePickId = null; V.exploreDenyId = null; V.inspectId = null;
        closeCardDetail();
        render();
      });
      bar.appendChild(bExploreEntry);
    }

    // ターン終了は右端の丸ボタンが主役（UI再設計3 仕様2項）。
    // GPT相談2 §3-2：ドック側の大きな「カードを捨てて終える」ボタンは
    // 廃止し、通常時は手札枚数チップ（◯/上限）と終了メダリオンだけを
    // 操作系とする。捨て札はカード詳細の「このカードを捨てる」か
    // ドラッグ（捨て札の上へ）から入る。上限超過時は、その旨と
    // 「終了ボタンから捨てるカードを選ぶ」案内だけを出す。
    var requiredNow = UI.requiredDiscards(st, 0);
    if (requiredNow > 0) {
      bar.appendChild(h('span', 'bar-label discard-status',
        '手札が上限を超えています。あと ' + requiredNow + ' 枚捨てる必要があります' +
        '（右の終了ボタンを押すと、捨てるカードを選べます）'));
    }

    // 完成宣言の候補：宣言できる瞬間はドックの主役にする（仕様4-2⑦）。
    // 最も点数の高い候補を主ボタンに、残りは横スクロールのチップ列に。
    var candidates = G.listLegalDeclarations(st, 0).slice();
    if (candidates.length) {
      if (dock) dock.classList.add('has-declare');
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
    // ターンの切り替わりはメダリオンの回転で伝える（再構築 rev.2 §8：
    // ターンバナーは置かない）。所有者が変わった時だけ1回転させる
    var ownerKey = st.phase + '/' + st.current;
    if (V.lastEtOwner != null && V.lastEtOwner !== ownerKey) {
      btn.classList.remove('et-spin');
      void btn.offsetWidth;
      btn.classList.add('et-spin');
    }
    V.lastEtOwner = ownerKey;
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

  // 山札タップドロー（再構築 rev.2 §6-4・観点 F-08）：山札そのものの
  // タップがドローの第一導線。文脈アクションのピルと同じ選択肢集合を
  // 提示し、選択肢が1つだけのときはシートを出さず即実行する。
  // 市場カード自体のタップは市場ドローの直接指定（シートを経由しない）。
  var deckPileEl = el('deck-pile');
  if (deckPileEl) deckPileEl.addEventListener('click', function () {
    if (!V.session || V.busy || V.currentRunner) return;
    var st = V.session.state;
    if (st.current !== 0 || st.phase !== 'draw') return;
    var choices = [{ kind: 'deck', label: '山札から引く（' + UI.drawCountFor(st, 0) + '枚）' }];
    if (st.config.market && UI.drawCountFor(st, 0) >= 2) {
      choices.push({ kind: 'market', label: '公開市場から取る（1枚＋山札）' });
    }
    if (UI.canChoiceDraw(st, 0)) {
      choices.push({ kind: 'mixed', label: '選択ドロー（捨て札の上＋山札）' });
    }
    if (choices.length <= 1) {
      runAction({ type: 'draw', choice: 'deck' });
      return;
    }
    openModal('ドローの方法');
    var row = h('div', 'row');
    choices.forEach(function (c) {
      var b = h('button', '', c.label);
      b.addEventListener('click', function () {
        closeModal();
        if (c.kind === 'market') {
          V.noticeText = '公開市場のカードをタップしてください';
          var altar = el('market-altar');
          if (altar) {
            altar.classList.add('market-attn');
            setTimeout(function () { altar.classList.remove('market-attn'); }, 1400);
          }
          render();
        } else {
          runAction({ type: 'draw', choice: c.kind });
        }
      });
      row.appendChild(b);
    });
    el('modal-body').appendChild(row);
    modalButton('やめる', false, function () { closeModal(); render(); }).classList.add('cancel');
  });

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
    // デッキ名・モードは進捗シートの見出しに出す（管理表 B-02 の統合先。
    // 再構築 rev.2 §6-9）
    node.appendChild(h('p', 'progress-head',
      st.deckData.name + '／' + (st.config.mode === 'simple' ? 'シンプル版' : '上級版') +
      '／R' + st.round + '/' + st.config.roundsTotal));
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
      // 進捗は文字リストでなく構成カードの絵で示す（GPT 2-4／design-rules §5）：
      // 所持＝フルカラー＋金縁、不足＝暗転シルエット＋「？」。
      // 絵タップで詳細パネルへ辿れる（第2次仕様7-2の導線は維持）
      if (pat) {
        var pics = h('div', 'p-pics');
        var havePool = {};
        s.have.forEach(function (nm) { havePool[nm] = (havePool[nm] || 0) + 1; });
        pat.cards.forEach(function (nm) {
          var has = (havePool[nm] || 0) > 0;
          if (has) havePool[nm]--;
          var mini = h('button', 'p-mini ' + (has ? 'have' : 'miss'));
          mini.type = 'button';
          mini.title = nm + (has ? '（手札にある）' : '（まだない）');
          var artBox = h('span', 'p-mini-art');
          var artMap = window.AgariCardArt || {};
          if (artMap[nm]) {
            var img = document.createElement('img');
            img.src = artMap[nm];
            img.alt = nm;
            img.draggable = false;
            artBox.appendChild(img);
          } else {
            artBox.appendChild(h('span', 'mini-initial', nm.charAt(0)));
          }
          mini.appendChild(artBox);
          mini.appendChild(h('span', 'p-mini-name', nm));
          if (!has) mini.appendChild(h('span', 'p-mini-q', '？'));
          mini.addEventListener('click', function () {
            showCardDetail(nm, { owner: 0 });
          });
          attachDetailHover(mini, nm, 0, null);
          pics.appendChild(mini);
        });
        row.appendChild(pics);
      }
      var cards = h('div', 'p-cards');
      if (s.completedCount > 0) {
        cards.appendChild(h('span', 'p-have', '完成済み'));
      } else if (s.missing.length === 0) {
        cards.appendChild(h('span', 'p-have', '手札がそろっています。完成宣言できます'));
      } else {
        cards.appendChild(h('span', '', 'あと' + s.missing.length + '枚'));
      }
      row.appendChild(cards);
      if (pat && pat.effect) {
        row.appendChild(h('div', 'p-cards', '完成効果：' + describeEffect(pat.effect)));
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
  // 静止画準拠：盤上の進捗は文字ピルでなく構成カードの絵で示す
  // （所持＝フルカラー＋金縁、不足＝暗転＋「？」）。状態チップは
  // 「リーチ！／あと◯枚」等の短い状態だけに分離する
  // （QA再レビュー欠陥4：絵表示がシート内にしか無かった）。
  function renderProgressSummary(sortedStatus) {
    var band = el('progress-summary');
    if (!band) return;
    clear(band);
    band.appendChild(h('span', 'ps-label', '進捗'));
    var items = [];
    sortedStatus.forEach(function (s) {
      if (s.completedCount > 0) items.push({ s: s, cls: 'ps-chip done', text: '完成' });
      else if (s.missing.length === 0) items.push({ s: s, cls: 'ps-chip completable', text: '完成可能！' });
      else if (s.missing.length === 1 && s.availability !== 'impossible') items.push({ s: s, cls: 'ps-chip reach', text: 'リーチ！' });
      else if (s.availability !== 'impossible') items.push({ s: s, cls: 'ps-chip', text: 'あと' + s.missing.length + '枚' });
    });
    if (!items.length) {
      band.appendChild(h('span', 'ps-chip', 'タップで全パターンを表示'));
      return;
    }
    var top = items[0];
    band.appendChild(h('span', 'ps-name', top.s.name));
    // 進捗プラークには役名＋点数＋構成カードの絵を出す（再構築 rev.2 §6-1 B区画）
    band.appendChild(h('span', 'ps-score', top.s.score + '点'));
    // 構成カードのミニ絵（シート内の .p-pics と同じ have/miss 判定）
    var st = V.session && V.session.state;
    var pat = st && st.deckData.patterns.filter(function (x) { return x.id === top.s.patternId; })[0];
    if (pat) {
      var pics = h('span', 'ps-pics');
      var havePool = {};
      top.s.have.forEach(function (nm) { havePool[nm] = (havePool[nm] || 0) + 1; });
      var artMap = window.AgariCardArt || {};
      var isReachTop = top.s.missing.length === 1 && top.s.availability !== 'impossible';
      pat.cards.forEach(function (nm) {
        var has = (havePool[nm] || 0) > 0;
        if (has) havePool[nm]--;
        var pic = h('span', 'ps-pic ' + (has ? 'have' : 'miss') +
          (!has && isReachTop ? ' reach-lit' : ''));
        pic.title = nm + (has ? '（手札にある）' : '（まだない）');
        if (artMap[nm]) {
          var img = document.createElement('img');
          img.src = artMap[nm];
          img.alt = nm;
          img.draggable = false;
          pic.appendChild(img);
        } else {
          pic.appendChild(h('span', 'ps-pic-q', nm.charAt(0)));
        }
        if (!has && artMap[nm]) pic.appendChild(h('span', 'ps-pic-q', '？'));
        pics.appendChild(pic);
      });
      band.appendChild(pics);
    }
    band.appendChild(h('span', top.cls, top.text));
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
    // ホバー由来のときは、ドロワーが開いていれば内容だけ差し替える
    // （PC幅でホバーのたびにドロワーが開閉しないようにする）。
    // 詳細・進捗・ログは全幅で右ドロワーのシートに統一（再構築 rev.2 §6-7）
    if (opts && opts.silent) return;
    if (opts && opts.hover) {
      if (side && side.getAttribute('data-open') === 'detail') return;
      if (side && side.classList.contains('open')) openSheet('detail');
      return;
    }
    openSheet('detail');
  }
  function closeCardDetail() {
    V.detail = null;
    V.detailHover = false;
    var panel = el('card-detail');
    if (panel) panel.classList.remove('has-detail');
    var side = el('game-side');
    if (side) side.classList.remove('detail-above-modal');
    buildDetail();
    if (side && side.getAttribute('data-open') === 'detail') {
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
      // 使用状態は開いた時点の控えでなく、現在の棚の実状態で判定する
      var entry = st.players[0].specials.filter(function (s) {
        return s.id === V.detail.id;
      })[0];
      var usedNow = entry ? entry.used : V.detail.used;
      // 詳細は「拡大したカード」として見せる：発動演出バナーと同じ
      // 拡大版（.sp-large）のカード面そのものを先頭に置く。右パネル
      // の小さな棚カードの見た目のまま済ませない。
      if (def) {
        var spVisual = h('div', 'detail-sp-visual');
        spVisual.appendChild(V.specialCardEl(def, {
          large: true, tag: 'div', used: usedNow
        }));
        body.appendChild(spVisual);
      } else {
        body.appendChild(h('div', 'detail-name', V.detail.id));
      }
      var secS = h('div', 'detail-sec');
      secS.appendChild(h('h4', '', '効果'));
      secS.appendChild(h('p', '', describeEffect(def ? def.effect : null)));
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
        // 使えないタイミングで開いた場合は、理由だけでなく「いつ
        // 使えるか」が分かる一文も出す
        secWhy.appendChild(h('p', 'detail-note', specialTimingNote(st, entry)));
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

    // 任意の捨て札の入口（GPT相談2 §3-2）：自分の行動フェーズで手札に
    // あるカードは、詳細から捨て札モードへ入れる（ドラッグの代替導線）。
    // 効果モード中は出さない（モード競合を防ぐ）。捨て札モード中は
    // このカードの選択／解除として働く。実際に捨てるのはターン終了時
    // で、確定までは取り消せる（従来の捨て札モードと同じ規則）。
    if (owner === 0 && V.detail.instanceId != null && st.current === 0 &&
        st.phase === 'action' && !V.busy &&
        st.players[0].hand.indexOf(V.detail.instanceId) >= 0 &&
        V.pickMode !== 'effect') {
      var iidD = V.detail.instanceId;
      var secD = h('div', 'detail-sec');
      var bDiscard = h('button', 'detail-discard-btn',
        V.pickMode === 'discard'
          ? (V.discardSelection[iidD]
              ? 'このカードの選択を外す' : 'このカードを捨てる対象に加える')
          : 'このカードを捨てる');
      bDiscard.type = 'button';
      bDiscard.addEventListener('click', function () {
        if (V.pickMode === 'discard') {
          if (V.discardSelection[iidD]) delete V.discardSelection[iidD];
          else V.discardSelection[iidD] = true;
          closeCardDetail();
          render();
        } else {
          enterDiscardMode(iidD);
        }
      });
      secD.appendChild(bDiscard);
      secD.appendChild(h('p', 'detail-note',
        '選んだカードはターン終了時に捨てます。確定するまでは取り消せます'));
      body.appendChild(secD);
    }
  }

  // 捨て札モードへ入る（任意の捨て札の入口を一本化する）。
  // preselectId を渡すと、そのカードを選択済みにして始める。
  function enterDiscardMode(preselectId) {
    V.pickMode = 'discard';
    V.discardSelection = {};
    if (preselectId != null) V.discardSelection[preselectId] = true;
    V.inspectId = null;
    V.effectPickId = null;
    V.effectDenyId = null;
    closeCardDetail();
    render();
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
      oppSpecialsUsed: st.players[1].specials.filter(function (s) { return s.used; }).length,
      market: st.market ? st.market.slice() : [],
      myPoints: st.players[0].roundCardPoints,
      oppPoints: st.players[1].roundCardPoints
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
    // 固定420msのポーリングだと、ゴースト到着後も最大で約420ms
    // 実カードが隠れたままになり、市場の補充スロットが「空枠」に
    // 見える時間が伸びる（実描画指摘）。次に切れる期限に合わせて
    // タイマーを張り、到着とほぼ同時に表示を戻す
    var now = Date.now();
    var next = Infinity;
    Object.keys(fxHidden).forEach(function (k) {
      if (fxHidden[k] < next) next = fxHidden[k];
    });
    if (next === Infinity) return;
    fxRestoreTimer = setTimeout(function () {
      fxRestoreTimer = null;
      var now2 = Date.now();
      var changed = false;
      Object.keys(fxHidden).forEach(function (k) {
        if (fxHidden[k] <= now2) { delete fxHidden[k]; changed = true; }
      });
      if (Object.keys(fxHidden).length) scheduleFxRestore();
      if (changed && V.session) render();
    }, Math.max(0, next - now + 20));
  }
  function fxUnhideAll() {
    fxHidden = {};
    if (fxRestoreTimer) { clearTimeout(fxRestoreTimer); fxRestoreTimer = null; }
    // 再描画を待たず、その場で各ゾーンの実カードを表示に戻す
    ['my-hand', 'discard-top', 'my-completed', 'market-cards'].forEach(function (id) {
      var zone = el(id);
      if (!zone) return;
      zone.querySelectorAll('[style]').forEach(function (n) {
        if (n.style && n.style.visibility === 'hidden') n.style.visibility = '';
      });
    });
  }

  var activeGhosts = [];
  var ghostSkipHandler = null;
  // 完成効果の質問待ち（前半Aを再生済みで後半Bを保留している間）は、
  // タップでの演出スキップを受け付けない。質問モーダルへの操作
  // （カード選択・決定ボタン）も document への pointerdown として
  // 届くため、ここでゴーストを消してしまうと、回答後に再開する
  // 後半Bが外れた要素を動かすだけになり、実ブラウザでは「回答後は
  // 演出なしで最終状態に戻った」ように見える（再QA 実描画指摘）。
  // completionFxPending は後方で宣言されるが、呼び出し時点では
  // 初期化済み（var の巻き上げ＋初期化はスクリプト評価時に完了）
  function completionPrePlayActive() {
    return !!(completionFxPending && !completionFxPending.phaseBStarted);
  }
  function fxSkipGhosts() {
    if (completionPrePlayActive()) return;
    clearGhosts();
  }
  function fxSkipAll() {
    if (completionPrePlayActive()) return;
    clearGhosts();
    hideFieldStage();
  }
  // ゴーストの移動開始：初期位置を描画させてから（強制リフロー）
  // 目標位置を入れることで、rAF が回らない環境（背面・遮蔽された
  // タブ、描画負荷が高い場面）でも CSS transition がその場で始まる。
  // rAF 経由の開始だと、フレームが進む前にモーダルが開いて
  // 「演出が流れなかった」ように見える（再QA 実描画指摘）
  function startGhostMove(ghost, target) {
    void ghost.offsetWidth;
    ghost.style.left = target.left + 'px';
    ghost.style.top = target.top + 'px';
    ghost.style.width = target.width + 'px';
    ghost.style.height = target.height + 'px';
  }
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
    // 演出速度（再構築 rev.2 §8）：高速では移動時間を0.5倍にする
    var dur = Math.round(380 * V.fxFactor());
    g.style.transitionDuration = dur + 'ms';
    layer.appendChild(g);
    activeGhosts.push(g);
    setTimeout(function () { startGhostMove(g, toRect); }, delay);
    // 除去は transition の完了＝到着と同時に揃える（QA軽微指摘2）
    setTimeout(function () {
      if (g.parentNode) g.parentNode.removeChild(g);
      var i = activeGhosts.indexOf(g);
      if (i >= 0) activeGhosts.splice(i, 1);
      if (!activeGhosts.length && ghostSkipHandler) {
        document.removeEventListener('pointerdown', ghostSkipHandler, true);
        ghostSkipHandler = null;
      }
    }, delay + dur);
  }
  function runGhostJobs(jobs) {
    if (!jobs.length) return;
    // 1枚380ms（演出速度で倍率）＋ずらし。全体が約1.4秒を超えないよう
    // ずらしを圧縮（6-2）
    var dur = Math.round(380 * V.fxFactor());
    var stagger = Math.min(90, Math.max(0, (1400 - 380) / jobs.length)) * V.fxFactor();
    jobs.forEach(function (job, i) {
      if (job.from && job.to) {
        var delay = Math.round(i * stagger);
        // 着地点の実カードは到着まで隠す（UI-M02）
        if (job.hideKey) {
          fxHide(job.hideKey, delay + dur);
          if (job.hideEl) job.hideEl.style.visibility = 'hidden';
        }
        spawnGhost(job.from, job.to, job.face, delay);
      }
    });
    if (!ghostSkipHandler) {
      ghostSkipHandler = fxSkipGhosts;
      document.addEventListener('pointerdown', ghostSkipHandler, true);
    }
  }
  // 完成演出（再構築 rev.2 §8 の最優先演出・競合原則(3)への対応で
  // 前半A／後半Bに分割した）：
  //   前半A：①構成カードが場の中央の魔法陣に集まる → ②魔法陣が光り、
  //     役名と得点の数え上げが出る
  //   後半B：③得点チップがプラークへ飛ぶ → ④完成カードが紋章
  //     スロットへ縮んで収まる
  // 通常は A の直後に B を続ける。宣言の解決中に完成効果の質問が出る
  // 場合は、A を質問の前に再生してタイムラインを止め（原則(1)）、
  // 質問を②のタイミングで出し（原則(3)）、回答して解決が完了した
  // ところで playFx 経由で B を再開する（原則(2)）。質問をキャンセル
  // したら A を巻き戻す（cancelCompletionFxPrePlay）。
  //
  // 時間配分（通常時・係数1。D-01 の合格帯 0.9〜1.1秒に収める）：
  //   ①飛行 240ms＋ずらし 50ms/枚（最後の到着＝240＋50×(n−1)）
  //   ②最後の到着と同時（役名＋数え上げ 280ms）
  //   ③②から +280ms（チップ飛行は ④と並行）
  //   ④③から +120ms に開始し 190ms で縮小、+210ms で片付け
  //   合計：2枚役 900ms／3枚役 950ms／5枚役 1,050ms。
  //   旧配分（250＋60n＋300＋300＋220）は 1.19〜1.43秒で帯超過だった。
  // 質問を挟む場合（効果あり）の提示時間は、前半A（到着＋②の保持
  // 350ms）＋効果の結果提示＋後半B（約330ms）で構成し、§8 の
  // 効果あり帯 1.4〜1.9秒に収める（思考時間は含めない）。
  // CPU側の完成も同じ手順で場の上半分を使って見せる。
  var stageTimer = null;
  var completionFxPending = null;
  function completionFxPhaseA(owner, rec, before, opts) {
    opts = opts || {};
    var st = V.session.state;
    var zone = el('drop-zone');
    var zr = rectOf(zone);
    if (!zr) return null;
    var factor = V.fxFactor();
    var cardW = 58, cardH = 82;
    var n = rec.cardIds.length;
    var totalW = n * cardW + (n - 1) * 4;
    var cx = zr.left + zr.width / 2;
    var cy = zr.top + (owner === 1 ? zr.height * 0.30 : zr.height * 0.52);
    var ghosts = [];
    rec.cardIds.forEach(function (cid, i) {
      var from = ghostFromRect(before, cid, owner);
      if (!from) return;
      var to = {
        left: cx - totalW / 2 + i * (cardW + 4),
        top: cy - cardH / 2, width: cardW, height: cardH
      };
      var layer = el('fx-layer');
      var g = h('div', 'fx-ghost');
      var artMap = window.AgariCardArt || {};
      var nm = st.cards[cid];
      if (artMap[nm]) {
        var img = document.createElement('img');
        img.src = artMap[nm];
        img.alt = nm;
        g.appendChild(img);
      } else {
        g.appendChild(h('span', 'ghost-initial', nm.charAt(0)));
      }
      g.appendChild(h('span', 'ghost-name', nm));
      g.style.left = from.left + 'px';
      g.style.top = from.top + 'px';
      g.style.width = from.width + 'px';
      g.style.height = from.height + 'px';
      g.style.transitionDuration = Math.round(240 * factor) + 'ms';
      layer.appendChild(g);
      activeGhosts.push(g);
      ghosts.push(g);
      (function (ghost, target, delay) {
        setTimeout(function () { startGhostMove(ghost, target); }, delay);
      })(g, to, Math.round(i * 50 * factor));
    });
    var handle = {
      owner: owner, patternId: rec.patternId, cardIds: rec.cardIds.slice(),
      ghosts: ghosts, cx: cx, cy: cy, zone: zone, timers: [],
      stageAt: Math.round((240 + (n - 1) * 50) * factor),
      phaseBStarted: false
    };
    // ②役名表示＋魔法陣の発光（最後のカードの到着と同時）
    handle.timers.push(setTimeout(function () {
      zone.classList.add('field-lit');
      var pat = st.deckData.patterns.filter(function (x) { return x.id === rec.patternId; })[0];
      // 質問待ち（paused）ではステージを出したままにし、後半Bの
      // 片付けで閉じる。通常再生では③④の終わりに合わせて閉じる
      showFieldStage(pat ? pat.name : rec.patternId, rec.baseScore,
        opts.paused ? 0 : Math.round(610 * factor));
    }, handle.stageAt));
    if (!opts.paused) {
      // タップでのスキップは通常再生のときだけ付ける。質問待ち中に
      // 付けると、モーダルのクリックで演出が消えてしまう。なお
      // ハンドラ自体は fxSkipAll が質問待ちを判定して無効化する
      // ため、過去の演出で登録済みのハンドラが残っていても、
      // 待機中のゴーストはモーダル操作では消えない
      if (!ghostSkipHandler) {
        ghostSkipHandler = fxSkipAll;
        document.addEventListener('pointerdown', ghostSkipHandler, true);
      }
      handle.timers.push(setTimeout(function () {
        completionFxPhaseB(handle, rec);
      }, handle.stageAt + Math.round(280 * factor)));
    }
    return handle;
  }
  function completionFxPhaseB(handle, rec) {
    var st = V.session.state;
    var factor = V.fxFactor();
    var owner = handle.owner;
    handle.phaseBStarted = true;
    // 質問待ちで先送りしていたタップスキップを、再開側で付ける
    // （phaseBStarted が立ったので fxSkipAll の保護は外れる）
    if (!ghostSkipHandler) {
      ghostSkipHandler = fxSkipAll;
      document.addEventListener('pointerdown', ghostSkipHandler, true);
    }
    // 質問前に隠した手札側の実カードの非表示指定を解く（解決後の
    // 状態では対象カードは手札に無いため、指定だけ掃除する）
    handle.cardIds.forEach(function (cid) { delete fxHidden['hand:' + cid]; });
    // ③得点チップ→プラークへ
    flyScoreChip(owner, rec.baseScore, handle.cx, handle.cy);
    // ④紋章スロットへ縮んで収まる（③の飛行と少し重ねて始める）
    handle.timers.push(setTimeout(function () {
      var crestBox = el(owner === 0 ? 'my-crests' : 'opp-crests');
      var cr = rectOf(crestBox);
      var idx = Math.min(2, st.players[owner].completed.indexOf(rec));
      var target = cr ? {
        left: cr.left + idx * 41 + 3, top: cr.top + 3, width: 30, height: 30
      } : null;
      handle.ghosts.forEach(function (g) {
        g.style.transitionDuration = Math.round(190 * factor) + 'ms';
        if (target) {
          g.style.left = target.left + 'px';
          g.style.top = target.top + 'px';
          g.style.width = target.width + 'px';
          g.style.height = target.height + 'px';
          g.style.opacity = '0.4';
        }
      });
      handle.timers.push(setTimeout(function () {
        handle.ghosts.forEach(function (g) {
          if (g.parentNode) g.parentNode.removeChild(g);
          var i = activeGhosts.indexOf(g);
          if (i >= 0) activeGhosts.splice(i, 1);
        });
        handle.zone.classList.remove('field-lit');
        hideFieldStage();
        if (completionFxPending === handle) completionFxPending = null;
      }, Math.round(210 * factor)));
    }, Math.round(120 * factor)));
  }
  function playCompletionFx(owner, rec, before) {
    completionFxPhaseA(owner, rec, before, {});
  }
  // 質問前の前半Aの巻き戻し（質問のキャンセル・エラー時）：ゴーストと
  // ステージを消し、手札の実カードの非表示を戻す。状態はエンジン側で
  // 巻き戻し済みのため、見た目も解決前の姿に戻す
  function cancelCompletionFxPrePlay() {
    var handle = completionFxPending;
    if (!handle) return;
    completionFxPending = null;
    handle.timers.forEach(function (t) { clearTimeout(t); });
    handle.ghosts.forEach(function (g) {
      if (g.parentNode) g.parentNode.removeChild(g);
      var i = activeGhosts.indexOf(g);
      if (i >= 0) activeGhosts.splice(i, 1);
    });
    handle.zone.classList.remove('field-lit');
    hideFieldStage();
    fxUnhideAll();
  }
  // 演出の完了通知と独立した期限の、どちらが先でも後続を1回だけ
  // 実行する（GPT横展開 S-04）。演出側が後続を呼ばなければ質問が
  // 永久に出ない、という「完了待ちで止まる」構造への対策。
  // startVisual(finish) は演出を開始し、所定のタイミングで finish
  // を呼ぶ。期限（timeoutMs）を過ぎても finish が来なければ、
  // こちらから onContinue を実行する。startVisual の例外でも
  // finish する。
  function runVisualWithDeadline(startVisual, onContinue, timeoutMs) {
    var done = false;
    var timer = setTimeout(function () { finish(); }, timeoutMs);
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      onContinue();
    }
    try { startVisual(finish); } catch (e) {
      console.error('演出の開始で例外:', e);
      finish();
    }
    return finish;
  }
  // 宣言の解決中に最初の質問が出たら、前半Aを質問の前に再生し、
  // ②のタイミングで質問を出す（§8 競合原則(3)）。前半Aを再生した
  // 場合は true を返し、質問の提示はここで予約する。条件を満たさ
  // ない場合は false を返し、呼び出し側が従来どおり即時に質問を出す
  function maybePrePlayCompletionFx(runner) {
    if (runner.action.type !== 'declare') return false;
    if (runner.answers.length !== 0) return false; // 最初の質問のときだけ
    if (runner.completionFxPrePlayed || completionFxPending) return false;
    if (!fxEnabled()) return false;
    var st = V.session.state;
    var pat = st.deckData.patterns.filter(function (x) {
      return x.id === runner.action.patternId;
    })[0];
    if (!pat) return false;
    // 解決前の状態は巻き戻し済みで完成記録がまだ無いため、演出用の
    // 記録はアクションの指定（役・充当カード・素点）から組む
    var rec = {
      patternId: runner.action.patternId,
      cardIds: runner.action.cardIds.slice(),
      baseScore: pat.score
    };
    var handle = completionFxPhaseA(0, rec, V.fxBefore, { paused: true });
    if (!handle) return false;
    runner.completionFxPrePlayed = true;
    completionFxPending = handle;
    // 解決前の手札に残っている実カードは、ゴーストが場にいる間
    // 隠す（UI-M02 の作法を質問待ちにも広げる）
    rec.cardIds.forEach(function (cid) {
      fxHide('hand:' + cid, 10 * 60 * 1000);
      var handNode = el('my-hand');
      var node = handNode ? handNode.querySelector('[data-iid="' + cid + '"]') : null;
      if (node) node.style.visibility = 'hidden';
    });
    render();
    // 質問は②（役名表示）の後・③の前に出す（§8 競合原則(3)）。
    // 第1ラウンドでは②が出るのと同時（stageAt）にモーダルを出し
    // ていたため、①の飛行（約240ms）と②が知覚できる前に画面が
    // モーダルに覆われ、実ブラウザでは「演出より先に質問が出た」
    // ように見えた。②の数え上げ（280ms）が終わるまで＋読むための
    // 余白を保持時間として置き、その後に出す。保持時間は演出の
    // 提示時間の一部であり、回答までの思考時間とは別に数える
    var holdMs = Math.round(350 * V.fxFactor());
    var session = V.session;
    // 質問の提示は、演出側の通知（stageAt＋保持時間）と独立した
    // 期限のうち早い方で必ず行う（runVisualWithDeadline）。期限は
    // 実際の演出尺（②の提示＋保持350ms）に余白を持たせた値で、
    // 演出の内部タイマーが失われても質問が永久に出ないことはない。
    var deadlineMs = handle.stageAt + holdMs + 1500;
    runVisualWithDeadline(function (finish) {
      setTimeout(finish, handle.stageAt + holdMs);
    }, function () {
      if (V.session === session && V.currentRunner === runner && runner.query) {
        presentQuery(runner);
      }
    }, deadlineMs);
    return true;
  }
  function showFieldStage(name, score, hideMs) {
    var stage = el('field-stage');
    if (!stage) return;
    stage.querySelector('.fs-name').textContent = name;
    var fs = stage.querySelector('.fs-score');
    fs.textContent = '';
    stage.hidden = false;
    stage.classList.remove('show');
    void stage.offsetWidth;
    stage.classList.add('show');
    // 得点の数え上げ（280ms：③の開始タイミングと揃える）
    var factor = V.fxFactor();
    var dur = Math.max(120, Math.round(280 * factor));
    var t0 = Date.now();
    var tick = function () {
      var k = Math.min(1, (Date.now() - t0) / dur);
      fs.textContent = '+' + Math.round(score * k) + '点';
      if (k < 1) setTimeout(tick, 30);
    };
    tick();
    clearTimeout(stageTimer);
    // hideMs が 0 のときは自動で閉じない（後半Bの片付けで閉じる）
    if (hideMs) stageTimer = setTimeout(hideFieldStage, hideMs);
  }
  function hideFieldStage() {
    var stage = el('field-stage');
    if (stage) { stage.hidden = true; stage.classList.remove('show'); }
    var zone = el('drop-zone');
    if (zone) zone.classList.remove('field-lit');
  }
  // 得点チップ：場の中央から得点プラークへ飛ぶ小さな金数字
  function flyScoreChip(owner, points, fromX, fromY) {
    var layer = el('fx-layer');
    var plaque = el(owner === 0 ? 'my-score' : 'opp-score');
    var pr = rectOf(plaque);
    if (!layer || !pr) return;
    var chip = h('div', 'fx-score', '+' + points);
    chip.style.left = (fromX - 24) + 'px';
    chip.style.top = (fromY - 12) + 'px';
    layer.appendChild(chip);
    var dur = Math.round(300 * V.fxFactor());
    chip.style.transitionDuration = dur + 'ms';
    setTimeout(function () {
      var start = function () {
        chip.style.left = (pr.left + pr.width / 2 - 24) + 'px';
        chip.style.top = pr.top + 'px';
        chip.style.opacity = '0.25';
        chip.style.transform = 'scale(0.7)';
      };
      if (window.requestAnimationFrame) window.requestAnimationFrame(start);
      else start();
    }, 20);
    setTimeout(function () {
      if (chip.parentNode) chip.parentNode.removeChild(chip);
    }, dur + 60);
  }

  // 完成の記録（GPT C-02）：直近の完成サマリー（lastCompletion）の
  // 更新は playFx の中ではなく、状態が確定した時点でここで行う。
  // playFx は演出オフ／最小設定（fxEnabled でない）ときに早期 return
  // するため、記録まで演出側に置くと常設サマリー帯が更新されなく
  // なる。サマリーは演出ではなく対戦履歴なので、確定時点の
  // スナップショット差分から記録し、表示は render の
  // updateCompletionNote が担う。呼び出し側：プレイヤーは
  // stepRunner の完了分岐、CPU は playCpuStep の確定直後。
  function recordCompletions(before) {
    if (!before || !V.session) return;
    var st = V.session.state;
    var after = snapshotState(st);
    var recorded = false;
    [['myCompleted', 0], ['oppCompleted', 1]].forEach(function (pair) {
      var key = pair[0], owner = pair[1];
      after[key].forEach(function (pid) {
        if (before[key].indexOf(pid) >= 0) return;
        var rec = st.players[owner].completed.filter(function (r) {
          return r.patternId === pid;
        })[0];
        if (!rec) return;
        var patC = st.deckData.patterns.filter(function (x) {
          return x.id === rec.patternId;
        })[0];
        lastCompletion = {
          session: V.session, owner: owner,
          name: patC ? patC.name : rec.patternId,
          scoreLabel: rec.baseScore + '点' +
            (rec.addBonus ? '+' + rec.addBonus : '') +
            (rec.halved ? '・半減' : ''),
          count: st.players[owner].completed.length,
          round: st.round
        };
        recorded = true;
      });
    });
    if (recorded) updateCompletionNote();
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
      // 市場ドローで取った1枚は市場のスロットから飛ぶ（再構築 rev.2 §8）
      if (hint && hint.type === 'draw' && hint.choice === 'market') {
        var mIdx = before.market.indexOf(id);
        var mCards = el('market-cards');
        var mEl = mIdx >= 0 && mCards ? mCards.children[mIdx] : null;
        var mRect = rectOf(mEl);
        if (mRect) from = mRect;
      }
      jobs.push({ from: from, to: to, face: st.cards[id], hideKey: 'hand:' + id, hideEl: target });
    });
    // 市場の補充：新しい市場カードが山札から飛んでスロットに嵌る（§8）
    if (st.config.market && before.market.length) {
      var marketBox = el('market-cards');
      after.market.forEach(function (id, i) {
        if (before.market.indexOf(id) >= 0) return;
        var mEl2 = marketBox ? marketBox.children[i] : null;
        var mTo = rectOf(mEl2);
        if (mTo) {
          jobs.push({ from: deckRect, to: mTo, face: st.cards[id], hideKey: 'market:' + id, hideEl: mEl2 });
        }
      });
    }
    // 点数系の途中点が増えたら、得点チップを得点プラークへ飛ばす（§8 系統別演出：点数）
    [['myPoints', 0], ['oppPoints', 1]].forEach(function (pair) {
      var delta = (after[pair[0]] || 0) - (before[pair[0]] || 0);
      if (delta > 0) {
        var zr2 = rectOf(el('drop-zone'));
        if (zr2) flyScoreChip(pair[1], delta, zr2.left + zr2.width / 2, zr2.top + zr2.height / 2);
      }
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
    // 完成宣言：再構築 rev.2 §8 の完成演出（場の中央への集合→役名→
    // 得点→紋章収納）を最優先で出す。演出対象の組については従来の
    // 「完成組へ直接飛ぶ」ジョブは作らない（二重表示の防止）。
    // 充当カードは rec.cardIds が正（UI-H04。代用カードも実カードで飛ばす）。
    // 相手は吹き出しも出す
    [['myCompleted', 0], ['oppCompleted', 1]].forEach(function (pair) {
      var key = pair[0], owner = pair[1];
      after[key].forEach(function (pid) {
        if (before[key].indexOf(pid) >= 0) return;
        var rec = st.players[owner].completed.filter(function (r) {
          return r.patternId === pid;
        })[0];
        if (!rec) return;
        // 直近の完成サマリーの記録は recordCompletions（状態の確定
        // 時点）へ分離した（GPT C-02）。ここは演出だけを担う
        if (owner === 0 && completionFxPending &&
            completionFxPending.patternId === pid) {
          // 完成効果の質問の前に前半Aを再生済み：後半B（③④）だけを
          // 再開する（§8 競合原則(2)(3)）
          completionFxPhaseB(completionFxPending, rec);
        } else {
          playCompletionFx(owner, rec, before);
        }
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

  // ===== ターン交代の合図（フラッシュ＋ログ行）と相手の吹き出し（8-3） =====
  // 合図は2段構えにする（2026-12-25 ターン交代の合図欠落の修正）：
  //  (1) ログ行は交代の検出と同時に残す。フラッシュと違い残り
  //      続けるため、合図を見逃しても手番を後から確認できる。
  //  (2) フラッシュは一過性（約1秒）なので、効果バナー等の提示が
  //      終わってから出す（順序保証）。提示系の要素は z-index が
  //      フラッシュ（75）より上（バナー77／カットイン76）で画面
  //      中央を覆うため、重ねて出すと表示窓が削られ、特にCPUの
  //      最後の行動がスペシャル使用のとき（バナー950ms＞ステップ
  //      間隔850ms）は「ターンが止まった」ように見えた。
  var lastTurnKey = null;
  var flashTimer = null;
  var pendingTurnFlash = null;   // 提示の終了待ちのフラッシュ
                                 // {text, session, round, current}
  var turnFlashWaitTimer = null; // 提示の終了を待つポーリング
  var turnFlashWaitStart = 0;    // 待ち始め（提示側の消灯タイマーが
                                 // 失われた場合の上限判定に使う）
  var TURN_FLASH_WAIT_LIMIT_MS = 3000;
  function maybeTurnFlash(st) {
    var key = st.round + '/' + st.current + '/' + st.phase;
    if (key === lastTurnKey) return;
    var hadPrev = lastTurnKey !== null;
    lastTurnKey = key;
    if (!hadPrev || st.phase !== 'draw') return;
    var text = st.current === 0 ? 'あなたのターン' : 'CPUのターン';
    logLine('R' + st.round + '｜' + text, 'log-turn');
    queueTurnFlash(text, st);
  }
  // 画面中央を覆う提示系が1つでも出ている間はフラッシュを出さない
  function turnSignalBlocked() {
    var ids = ['effect-banner', 'field-stage', 'cutin-banner'];
    for (var i = 0; i < ids.length; i++) {
      var n = el(ids[i]);
      if (n && !n.hidden) return true;
    }
    return false;
  }
  function queueTurnFlash(text, st) {
    if (pendingTurnFlash == null) turnFlashWaitStart = Date.now();
    // 合図は「いつの・誰のターンか」と一緒に持つ。待ちの間に次の
    // 交代が来たら最新の合図へ差し替える
    pendingTurnFlash = {
      text: text, session: V.session,
      round: st ? st.round : null, current: st ? st.current : null
    };
    if (turnFlashWaitTimer !== null) return;
    var tryShow = function () {
      turnFlashWaitTimer = null;
      if (pendingTurnFlash == null) return;
      if (!V.session) { pendingTurnFlash = null; return; }
      // 表示の時点で、合図が指すセッション・ラウンド・手番が
      // 現在と一致しているか検証する。待ちの間に手番が進んでいた
      // 場合、古い合図（例：既に終わったターンの「あなたのターン」）
      // は破棄する（GPTフェーズ末レビュー UI指摘・高）
      var cur = V.session.state;
      if (pendingTurnFlash.session !== V.session ||
          pendingTurnFlash.round !== cur.round ||
          pendingTurnFlash.current !== cur.current) {
        pendingTurnFlash = null;
        return;
      }
      if (turnSignalBlocked() &&
          Date.now() - turnFlashWaitStart < TURN_FLASH_WAIT_LIMIT_MS) {
        turnFlashWaitTimer = setTimeout(tryShow, 80);
        return;
      }
      var t = pendingTurnFlash.text;
      pendingTurnFlash = null;
      showTurnFlash(t);
    };
    tryShow();
  }
  // 対戦の開始・離脱時に呼ぶ：交代検出の履歴と、待ち・表示中の
  // フラッシュをすべて畳む（前対戦の合図が新対戦へ漏れない）
  function resetTurnSignal() {
    lastTurnKey = null;
    pendingTurnFlash = null;
    if (turnFlashWaitTimer !== null) {
      clearTimeout(turnFlashWaitTimer);
      turnFlashWaitTimer = null;
    }
    if (flashTimer !== null) { clearTimeout(flashTimer); flashTimer = null; }
    var node = el('turn-flash');
    if (node) { node.hidden = true; node.classList.remove('show'); }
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
      var cur = el('turn-flash');
      if (cur) { cur.hidden = true; cur.classList.remove('show'); }
    }, 1000);
  }
  var bubbleTimer = null;
  function showBubble(text) {
    var b = el('opp-bubble');
    if (!b) return;
    b.textContent = text;
    b.hidden = false;
    clearTimeout(bubbleTimer);
    // 発火時に現行要素を取り直してから隠す（GPT横展開 S-12：
    // タイマーが古い要素参照を掴んだままになる構造への対策）
    bubbleTimer = setTimeout(function () {
      var cur = el('opp-bubble');
      if (cur) cur.hidden = true;
    }, 2400);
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
    V.currentRunner.stage = 'executing';
    syncBusy();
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
    // 回答コールバックは1回だけ有効（連打・二重発火で onConfirm が
    // 2回走り、アクションが二重適用されるのを防ぐ。S-02）
    var handled = false;
    modalButton('効果を使う', true, function () {
      if (handled) return;
      handled = true;
      closeModal();
      onConfirm();
    });
    modalButton('やめる', false, function () {
      if (handled) return;
      handled = true;
      closeModal();
      if (V.currentRunner) {
        V.currentRunner.stage = 'cancelled';
        V.currentRunner = null;
        V.fxBefore = null;
      }
      syncBusy();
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
    var runner = V.currentRunner;
    if (!runner) return;
    runner.stage = 'executing';
    UI.stepAction(V.session, runner);
    if (runner.error) {
      runner.stage = 'failed';
      cancelCompletionFxPrePlay();
      V.currentRunner = null;
      V.fxBefore = null;
      syncBusy();
      var e = runner.error;
      V.noticeText = G.isRuleViolation(e) ? ('できませんでした：' + e.message) :
        ('エラー：' + (e && e.message ? e.message : String(e)));
      safeCpuVisual('player.errorRender', render);
      postAction();
      return;
    }
    if (runner.query) {
      if (needsActivationGate(runner)) {
        runner.stage = 'awaitingActivation';
        try {
          showActivationConfirm(runner.action, activationInfoOf(runner), function () {
            runner.gatePassed = true;
            presentQuery(runner);
          });
        } catch (gateErr) {
          handleRunnerFailure(runner, gateErr);
        }
        return;
      }
      // 宣言の完成効果の質問は、完成演出の②の後・③の前に挟む
      // （§8 競合原則(3)）。前半Aを先に再生した場合は、質問の提示は
      // そちらで予約される
      var prePlayed;
      try {
        prePlayed = maybePrePlayCompletionFx(runner);
      } catch (fxErr) {
        handleRunnerFailure(runner, fxErr);
        return;
      }
      if (prePlayed) return;
      presentQuery(runner);
      return;
    }
    if (runner.done) {
      runner.stage = 'completed';
      var doneAction = runner.action;
      V.currentRunner = null;
      syncBusy();
      // 状態はここで確定済み。以後の表示系（描画・演出・提示）は
      // CPU側と同じ原則で個別に守り、例外が出ても進行処理
      // （postAction）へ必ず到達させる（GPT C-01：途中の例外で
      // postAction に届かず、CPU手番なのに maybeCpuTurn が呼ばれ
      // ない本物の進行停止が起こりうる経路を塞ぐ）
      safeCpuVisual('player.record', function () {
        recordCompletions(V.fxBefore);
      });
      safeCpuVisual('player.render', render);
      safeCpuVisual('player.fx', function () {
        playFx(V.fxBefore, V.fxHint);
      });
      // 前半Aを再生したのに後半Bへ繋がらなかった場合（演出が無効に
      // 切り替わった等）は、ゴーストを場に残さず巻き戻す
      if (completionFxPending && !completionFxPending.phaseBStarted) {
        safeCpuVisual('player.fxCancel', function () {
          cancelCompletionFxPrePlay();
          render();
        });
      }
      V.fxBefore = null;
      safeCpuVisual('player.present', function () {
        presentPlayerAction(doneAction);
      });
      postAction();
    }
  }

  // runner の技術的失敗（通常のユーザー取消と分ける。S-01／S-02）：
  // 状態はエンジンの巻き戻しで解決前のため、runner を破棄して
  // 理由を知らせる。黙って固まった状態にはしない。
  function handleRunnerFailure(runner, err) {
    console.error('アクションの実行で技術的な問題が発生しました:', err);
    runner.stage = 'failed';
    cancelCompletionFxPrePlay();
    if (V.currentRunner === runner) V.currentRunner = null;
    V.fxBefore = null;
    syncBusy();
    V.noticeText = '問題が発生したため、アクションを取り消しました：' +
      (err && err.message ? err.message : String(err));
    safeCpuVisual('player.failureRender', render);
    postAction();
  }

  // 候補が空の質問は回答不能（取消も回答もできないモーダルになる）
  // ため、モーダル自体を出さない（GPT横展開：空の質問の禁止）。
  function queryCandidatesEmpty(query) {
    if (!query) return true;
    if (query.cards && query.cards.length === 0) return true;
    if (query.candidates && query.candidates.length === 0) return true;
    if (query.patterns && query.patterns.length === 0) return true;
    if (query.options && query.options.length === 0) return true;
    return false;
  }

  // runner の保留中クエリをモーダルで提示する（発動確認ゲートの
  // 有無によらず、提示そのものは従来どおり）。
  // 取消可否は「現在の質問の discloses」だけでは判断しない（Q-21
  // 横展開）：このアクションで一度でも開示系の質問を提示していたら
  // （runner.disclosedEver）、以降の質問は内容が非開示でも取消不可。
  // 判定はモーダルを閉じる前に行う（閉じてからだと、禁止された
  // 取消でモーダルだけ閉じて runner が残る）。
  // 回答・取消コールバックは handled と同一性チェックで守り、
  // 二重適用と旧セッションへの干渉を防ぐ（S-02／T-17）。
  function presentQuery(runner) {
    if (V.currentRunner !== runner || runner.done || !runner.query) return;
    if (queryCandidatesEmpty(runner.query)) {
      handleRunnerFailure(runner, new Error(
        '選択肢が空の質問が発生しました（' + runner.query.kind + '）'));
      return;
    }
    runner.stage = 'awaitingAnswer';
    var session = V.session;
    var handled = false;
    var isCurrent = function () {
      return !handled && V.session === session && V.currentRunner === runner;
    };
    var cancellable = !(runner.disclosedEver || runner.query.discloses);
    // 質問の提示と回答処理は無保護にしない（GPT C-03）。モーダル
    // 構築や回答後の再実行で例外が出たら、通常の取消ではなく
    // 技術エラーとして handleRunnerFailure へ流し、対戦を無言で
    // 止めない。Q-21（開示後の取消禁止）は cancellable の判定を
    // 従来どおり維持し、この保護では変えない
    try {
      showQueryModal(runner.query, runner.queryHand, function (answer) {
        if (!isCurrent()) return;
        handled = true;
        try {
          UI.answerAction(runner, answer);
          stepRunner();
        } catch (ansErr) {
          handleRunnerFailure(runner, ansErr);
        }
      }, function () {
        if (!isCurrent()) return;
        handled = true;
        // キャンセル：runner を捨てる（状態は巻き戻し済み）。
        // 質問前に再生した完成演出の前半も巻き戻す
        runner.stage = 'cancelled';
        cancelCompletionFxPrePlay();
        V.currentRunner = null;
        V.fxBefore = null;
        syncBusy();
        safeCpuVisual('query.cancelRender', render);
      }, {
        cancellable: cancellable,
        onFail: function (err) {
          if (!isCurrent()) return;
          handled = true;
          handleRunnerFailure(runner, err);
        }
      });
    } catch (modalErr) {
      handleRunnerFailure(runner, modalErr);
    }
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
        if (def) showEffectBanner(def.name, describeEffect(def.effect), 'スペシャル', def);
        break;
      }
      case 'explore': {
        // 汎用探索（試作）：消費したカードを拡大して見せる
        var exNm = st.cards[action.cardId];
        if (S) S.play('effect');
        if (exNm) showEffectBanner(exNm, '山札の上3枚から1枚選んだ', '汎用探索');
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
    // 描画・ログの例外があっても進行分岐（結果表示／CPU開始）へ
    // 必ず到達するよう、表示系は個別に守る（GPT技術レビュー接続変更）
    safeCpuVisual('postAction.log', syncEngineLog);
    var rendered = safeCpuVisual('postAction.render', render);
    if (!V.session) return;
    var st = V.session.state;
    if (st.phase === 'roundEnd') { showRoundResult(); return; }
    if (st.phase === 'matchEnd') { showMatchResult(); return; }
    if (st.current === 1) { maybeCpuTurn(); return; }
    if (!rendered) {
      // 人間の手番で描画が失敗した場合は、黙って固まったように
      // 見せない：1回だけ描き直し、それでも駄目なら独立した
      // エラー表示を出す（対戦状態そのものは正しいので、CPU側の
      // failCpuTurn とは分け、続行禁止にはしない）
      if (!safeCpuVisual('postAction.render.retry', render)) {
        showCpuFailureNotice(new Error('画面の描画に失敗しました'));
      }
    }
  }

  // ===== CPUターンの進行管理（2026-12-24 GPT技術レビュー反映） =====
  // 設計原則：「ゲーム進行を演出に依存させない」「進行状態の管理者を
  // 一つにする」「異常状態を正常終了として扱わない」。
  //
  // 旧方式（ステップごとのタイマー連鎖＋ウォッチドッグ回復）は廃止
  // した。連鎖は「次タイマーを張る前に例外が出る／タイマーが失われ
  // る」と進行そのものが消え、ウォッチドッグの回復分岐にも穴が
  // あった（current=1・phase='action'・再生なし・busy=false では
  // どの分岐も発火しない。F-01／F-03）。
  //
  // 新方式：進行の正本は単一の管理オブジェクト cpuJob のみ。
  // 100ms のポンプ（setInterval）が dueAt を見てステップを進める
  // ため、個別のタイマーが失われても進行は止まらない。プレビュー
  // がターン終了状態に到達しない等の異常は、適当にターンを終わら
  // せず failCpuTurn で明示エラーにする（F-02）。プレビュー失敗時
  // に実状態へ直接実行する一括フォールバックは廃止した（F-03補足）。
  var cpuJob = null;          // CPU進行の唯一の正本
  var cpuPumpTimer = null;
  var cpuFaultSession = null; // failCpuTurn したセッション（続行禁止）
  var CPU_PUMP_MS = 100;

  function ownsCpuJob(cp) {
    return !!cp && cpuJob === cp && V.session === cp.session;
  }
  // 表示系の失敗を進行から切り離すための共通ガード（F-04）。
  // 描画・演出・ログ・音の例外はここで記録だけして、進行は続ける。
  function safeCpuVisual(label, fn) {
    try { fn(); return true; } catch (e) {
      console.error('[CPU visual] ' + label, e);
      return false;
    }
  }
  function startCpuPump() {
    if (cpuPumpTimer !== null) return;
    cpuPumpTimer = setInterval(cpuPumpTick, CPU_PUMP_MS);
  }
  function stopCpuPump() {
    if (cpuPumpTimer !== null) { clearInterval(cpuPumpTimer); cpuPumpTimer = null; }
  }
  function cancelCpuJob() {
    cpuJob = null;
    V.cpuPlayback = null;
    V.cpuFastForward = false;
    stopCpuPump();
    syncBusy();
  }
  // 互換用：次のステップ用タイマーは登録せず、実行予定時刻だけを持つ
  function scheduleCpuStepTimer(cp, delay) {
    if (!ownsCpuJob(cp)) return;
    cp.dueAt = performance.now() + Math.max(0, Number(delay) || 0);
  }
  // 入力ロック V.busy の導出（修正④の部分導入）：CPU進行・runner・
  // モーダル・障害セッションのいずれかがある間だけ立てる。書き込み
  // はこの関数と、結果オーバーレイの開閉（従来どおり明示）に限る。
  function syncBusy() {
    V.busy = !!(ownsCpuJob(cpuJob) || V.currentRunner || V.modalOpen ||
      (V.session && cpuFaultSession === V.session));
  }

  // CPUターンの開始。進行管理のないCPU手番が残っている状態は、
  // 黙って放置せず明示エラーにする（F-01）。
  function maybeCpuTurn() {
    var session = V.session;
    if (!session) return;
    if (cpuFaultSession === session) return; // 障害が起きた対戦は再開しない
    if (cpuJob && cpuJob.session === session) return; // 正当な管理者が進行中
    if (cpuJob) cancelCpuJob(); // 旧セッションの残骸は破棄する
    var st = session.state;
    if (!st || st.current !== 1) return;
    if (st.phase === 'roundEnd' || st.phase === 'matchEnd') return;
    if (st.phase !== 'draw') {
      failCpuTurn(session, new Error(
        'CPUの手番が行動フェーズのまま、進行管理なしで残っています（phase=' + st.phase + '）'));
      return;
    }
    var modal = el('modal-backdrop');
    if (V.currentRunner || (modal && !modal.hidden)) {
      failCpuTurn(session, new Error(
        'CPUターンの開始時に、プレイヤー側の実行（runner／モーダル）が残っています'));
      return;
    }
    var cp = {
      session: session, playback: null, stage: 'planning',
      index: 0, dueAt: performance.now() + 650, inTick: false
    };
    cpuJob = cp;
    V.cpuPlayback = cp;
    syncBusy();
    startCpuPump();
    safeCpuVisual('cpuStart.render', render);
  }

  // 進行処理（ポンプ）。100ms ごとに呼ばれ、dueAt に達した仕事だけ
  // を進める。一時停止シート表示中は見送る（閉じれば dueAt から再開
  // する）。V.cpuPlayback が描画側の都合で消されても、正本（cpuJob）
  // から毎回復元する。
  function cpuPumpTick() {
    var cp = cpuJob;
    if (!cp) { stopCpuPump(); return; }
    if (!ownsCpuJob(cp)) { cancelCpuJob(); return; }
    if (cp.inTick) return;
    V.cpuPlayback = cp;
    syncBusy();
    if (V.pauseMenuOpen) return;
    if (!V.cpuFastForward && performance.now() < cp.dueAt) return;
    cp.inTick = true;
    try {
      if (cp.stage === 'planning') {
        var playback = UI.beginCpuTurnPlayback(cp.session);
        if (!playback || !playback.steps.length ||
            !UI.isCpuTurnEnded(playback.finalState)) {
          throw new Error('CPUターンのプレビューがターン終了状態に到達していません');
        }
        cp.playback = playback;
        cp.stage = 'playback';
        cp.dueAt = performance.now();
        console.debug('[CPU] planned: ' +
          playback.steps.map(function (s) { return s.action.type; }).join(',') +
          ' -> current=' + playback.finalState.current +
          ' phase=' + playback.finalState.phase);
      } else if (cp.stage === 'playback') {
        playCpuStep(cp);
      } else if (cp.stage === 'finishing') {
        finishCpuTurnFromPlayback(cp);
      } else {
        throw new Error('unknown cpu stage: ' + cp.stage);
      }
    } catch (e) {
      if (ownsCpuJob(cp)) {
        if (cp.playback && UI.isCpuTurnEnded(cp.playback.finalState)) {
          // 正当な最終状態があるなら、そこへ進めて完了させる
          try { finishCpuTurnFromPlayback(cp); }
          catch (e2) { failCpuTurn(cp.session, e2); }
        } else {
          failCpuTurn(cp.session, e);
        }
      }
    } finally {
      cp.inTick = false;
    }
  }

  // 1ステップの確定と提示。状態の確定（commitCpuStep）を先に行い、
  // インデックスと進行時刻を確定させてから、表示系をすべて個別に
  // 守って実行する（表示の失敗で同じステップが再適用されない。F-04）
  function playCpuStep(cp) {
    var playback = cp.playback;
    if (cp.index >= playback.steps.length) { cp.stage = 'finishing'; return; }
    var step = playback.steps[cp.index];
    var prevSnapshot = null;
    safeCpuVisual('cpuStep.snapshot', function () {
      prevSnapshot = snapshotState(cp.session.state);
    });
    UI.commitCpuStep(cp.session, playback, cp.index);
    cp.index++;
    // 完成の記録は演出（playFx）から分離し、確定時点で残す（C-02）
    safeCpuVisual('cpuStep.record', function () {
      recordCompletions(prevSnapshot);
    });
    safeCpuVisual('cpuStep.notes', function () {
      step.notes.forEach(function (n) { logLine(autoNoteText(n), 'log-auto'); });
    });
    safeCpuVisual('cpuStep.log', syncEngineLog);
    safeCpuVisual('cpuStep.render', render);
    safeCpuVisual('cpuStep.fx', function () {
      playFx(prevSnapshot, { actor: 'cpu', type: step.action.type, choice: step.action.choice });
    });
    safeCpuVisual('cpuStep.present', function () { presentCpuStep(step); });
    if (!ownsCpuJob(cp)) return;
    if (cp.index >= playback.steps.length) {
      cp.stage = 'finishing';
      cp.dueAt = performance.now();
      return;
    }
    var base = step.action.type === 'draw' ? 750 : 850;
    // 演出速度：高速ではステップ間隔も0.5倍、最小限では結果表示を
    // 優先して短くする（再構築 rev.2 §8・観点 D-08）
    if (V.settings.fxSpeed === 'minimal') base = 160;
    else base = Math.round(base * V.fxFactor());
    var delay = V.cpuFastForward ? 80 : base;
    if (!isFinite(delay) || delay < 0) delay = 160;
    scheduleCpuStepTimer(cp, delay);
  }

  // 正常終了：最終状態を確定し、実状態がターン終了状態であることを
  // 確認してから管理を畳み、後処理（結果表示／次の手番）へ進む。
  function finishCpuTurnFromPlayback(cp) {
    var playback = cp && cp.playback;
    if (!playback || !UI.isCpuTurnEnded(playback.finalState)) {
      throw new Error('finishCpuTurnFromPlayback: 正当な最終状態がありません');
    }
    var session = cp.session;
    // 途中回復時も含め、最終ステップを確定して最終状態へ進める
    UI.commitCpuStep(session, playback, playback.steps.length - 1);
    if (!UI.isCpuTurnEnded(session.state)) {
      throw new Error('finishCpuTurnFromPlayback: 実状態がターン終了状態に到達していません');
    }
    cancelCpuJob();
    try { postAction(); } catch (e) { failCpuTurn(session, e); }
  }

  // 回復不能な異常：正当な最終状態がないのに適当にターンを終わら
  // せることはしない（カード効果の二重適用やルール違反を避ける）。
  // 対戦の続行を禁止し、通常モーダルとは独立したエラー表示を出す。
  function failCpuTurn(session, err) {
    if (!session || V.session !== session) return;
    if (cpuFaultSession === session) return;
    console.error('CPUターンの進行に問題が発生しました:', err);
    cancelCpuJob();
    cpuFaultSession = session;
    syncBusy(); // 障害セッションのため busy は立ったままになる
    V.noticeText = '対戦の進行に問題が発生しました。ホームに戻って再試行してください。';
    safeCpuVisual('cpuFail.render', render);
    showCpuFailureNotice(err);
  }
  // CPU進行の障害専用の全面表示（通常モーダルの基盤が壊れていても
  // 出せるよう、モーダルとは独立に組み立てる）
  function showCpuFailureNotice(err) {
    var old = el('cpu-failure-notice');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var panel = h('div', 'cpu-failure-notice');
    panel.id = 'cpu-failure-notice';
    panel.setAttribute('role', 'alertdialog');
    panel.appendChild(h('p', 'cpu-failure-title', '対戦の進行に問題が発生しました'));
    panel.appendChild(h('p', 'cpu-failure-text',
      'この対戦は続行できません。ホームに戻って、もう一度お試しください。' +
      (err && err.message ? '（' + err.message + '）' : '')));
    var btn = h('button', 'primary', 'ホームに戻る');
    btn.type = 'button';
    btn.addEventListener('click', function () {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      quitToHome();
    });
    panel.appendChild(btn);
    document.body.appendChild(panel);
  }
  // 新規対戦の開始時に呼ぶ：旧対戦のCPU管理をすべて破棄する
  // （旧対戦のタイマー・管理オブジェクトが新対戦へ干渉しない）
  function resetCpuManagement() {
    cancelCpuJob();
    cpuFaultSession = null;
    syncBusy();
  }
  // 背面タブではタイマーが強く抑制されうるため、可視に戻った時に
  // ポンプを即座に回す
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) cpuPumpTick();
  });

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
        if (def) showEffectBanner(def.name, describeEffect(def.effect), 'CPUのスペシャル', def);
        break;
      }
      case 'explore': {
        // 汎用探索（試作）：CPUが消費したカードを拡大して見せる
        var exNm2 = step.action.cardId != null ? st.cards[step.action.cardId] : '';
        if (S) S.play('effect');
        if (exNm2) showEffectBanner(exNm2, '山札の上3枚から1枚選んだ', 'CPUの汎用探索');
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

  // 再生中の画面タップで早送り（ゴースト演出のタップスキップと共存させる）。
  // 早送りはフラグの変更だけを行い、再生関数を直接呼ばない（接続変更）。
  // モーダル質問の表示中は早送りを受け付けない（§8 競合原則(5)・§6-6）。
  // 一時停止シートが開いている間も受け付けない（再生自体が止まっている）
  document.addEventListener('pointerdown', function () {
    var backdrop = el('modal-backdrop');
    if (backdrop && !backdrop.hidden) return;
    if (V.pauseMenuOpen) return;
    if (V.cpuPlayback) V.cpuFastForward = true;
  }, true);
  // ===== 一時停止シート（対戦メニュー。管理表 B-37／B-38） =====
  // F区画右端のメニューボタン（系統5アイコン）から開く「対戦中の
  // 設定メニュー」。CPU進行はポンプ側が pauseMenuOpen を見て見送る
  // だけなので、シート側は表示の管理だけを行う（旧方式のタイマー
  // 切り・再開フラグ操作は廃止。GPT技術レビュー修正③）。
  // 質問モーダルの表示中はモーダルが画面を覆うためこのシートには
  // 届かず、runner の一時停止とは競合しない。
  function openPauseMenu() {
    if (!V.session || V.pauseMenuOpen) return;
    var overlay = el('result-overlay');
    if (overlay && !overlay.hidden) return; // 結果表示中はそちらの導線を使う
    var modal = el('modal-backdrop');
    if (modal && !modal.hidden) return;
    try {
      showPauseConfirm(false);
      if (V.syncSettingsControls) V.syncSettingsControls();
      el('pause-backdrop').hidden = false;
      el('pause-sheet').classList.add('open');
      // 表示が成功してからフラグを立てる（途中で例外が出た場合に
      // 「開いているはず」という不整合を残さない）
      V.pauseMenuOpen = true;
    } catch (e) {
      var bd = el('pause-backdrop');
      if (bd) bd.hidden = true;
      var sh = el('pause-sheet');
      if (sh) sh.classList.remove('open');
      V.pauseMenuOpen = false;
      console.error('一時停止シートの表示で例外:', e);
    }
  }
  function closePauseMenu() {
    if (!V.pauseMenuOpen) return;
    try {
      el('pause-backdrop').hidden = true;
      el('pause-sheet').classList.remove('open');
      showPauseConfirm(false);
    } catch (e) {
      console.error('一時停止シートを閉じる処理で例外:', e);
    } finally {
      V.pauseMenuOpen = false;
      // 閉じた直後にポンプが即ステップを進めないよう、少しだけ
      // 実行予定時刻を先送りする
      if (cpuJob) cpuJob.dueAt = performance.now() + 350;
    }
  }
  // シート内の確認表示（誤タップで試合を失わないための1段確認）
  function showPauseConfirm(show) {
    var main = el('pause-main');
    var conf = el('pause-confirm');
    if (main) main.hidden = !!show;
    if (conf) conf.hidden = !show;
  }
  // 対戦をやめてホームに戻る。セッション破棄は結果画面の「ホームへ」
  // と同じ作法（V.session = null ＋ 画面遷移）を土台に、進行中の
  // 再生・演出・入力状態をすべて止めてから行う
  function quitToHome() {
    // CPU進行の管理は、セッションを破棄する前に必ず畳む（接続変更）
    cancelCpuJob();
    var failure = el('cpu-failure-notice');
    if (failure && failure.parentNode) failure.parentNode.removeChild(failure);
    // 進行中の演出を片付ける（完了済み・再生中のどちらでも安全な順序で）
    if (completionFxPending) cancelCompletionFxPrePlay();
    clearGhosts();
    fxUnhideAll();
    hideFieldStage();
    var banner = el('effect-banner');
    if (banner) {
      clearTimeout(effectBannerTimer);
      banner.hidden = true;
      banner.classList.remove('show');
    }
    var cutin = el('cutin-banner');
    if (cutin) { clearTimeout(cutinTimer); cutin.hidden = true; }
    // ターン交代の合図（待ち・表示中のフラッシュ）も畳む
    resetTurnSignal();
    if (V.dragState) cancelDrag();
    closeSheet();
    var modal = el('modal-backdrop');
    if (modal && !modal.hidden) closeModal();
    closeResultOverlay();
    // シートを閉じる（CPU進行は破棄済みなので再開処理は走らない）
    closePauseMenu();
    V.currentRunner = null;
    V.pickMode = null;
    V.discardSelection = {};
    V.effectPickId = null;
    V.effectDenyId = null;
    V.explorePickId = null;
    V.exploreDenyId = null;
    V.inspectId = null;
    V.detail = null;
    V.detailHover = false;
    V.session = null;
    syncBusy(); // セッション破棄後のロック状態を導出し直す
    showScreen('screen-home');
  }

  // ===== 効果演出（UI再設計3 仕様3項） =====
  // 効果が解決した時、そのカードを中央に拡大し、効果文バナーを短く出す。
  var effectBannerTimer = null;
  // specialDef を渡すと、スペシャル専用の拡大カード（紫金枠）を中央に
  // 出す（GPT相談2 §3-1：発動確定時はカードが中央へ移動し専用演出を
  // する）。通常カードは従来どおりカード面を拡大する。
  function showEffectBanner(name, text, sub, specialDef) {
    var node = el('effect-banner');
    if (!node) return;
    clear(node);
    if (specialDef) {
      node.appendChild(V.specialCardEl(specialDef, { large: true, tag: 'div' }));
    } else {
      var visual = cardEl(name, { extraClass: 'effect-banner-card', badge: false });
      node.appendChild(visual);
    }
    // 系統別の見せ方（再構築 rev.2 §8）：系統色のリングと系統名を付け、
    // 系統ごとの盤面側の反応（山札の発光・相手側の揺れ）を添える
    var stNow = V.session && V.session.state;
    var fam = null;
    if (specialDef) {
      fam = V.specialGenreFor(specialDef);
    } else if (stNow) {
      var b = V.genreBadgeFor(name);
      if (b) fam = b;
      var re = V.redesignEntryFor(stNow, name);
      if (re && V.REDESIGN_BADGES[re.family]) {
        var rb2 = V.REDESIGN_BADGES[re.family];
        fam = { mark: rb2.mark, label: rb2.label, color: rb2.color };
      }
    }
    if (fam) {
      node.setAttribute('data-fam-color', fam.color);
      var ring = h('div', 'effect-fam-ring', fam.mark);
      ring.style.setProperty('--fam', fam.color);
      ring.title = '系統：' + fam.label;
      node.appendChild(ring);
      if (fam.label === 'ドロー' || fam.label === '増加') {
        var dv = el('deck-visual');
        if (dv) {
          dv.classList.add('pile-glow');
          setTimeout(function () { dv.classList.remove('pile-glow'); }, 750);
        }
      }
      if (fam.label === '妨害') {
        var za = document.querySelector('.zone-a');
        if (za) {
          za.classList.add('shake');
          setTimeout(function () { za.classList.remove('shake'); }, 350);
        }
      }
      if (fam.label === '防御') {
        var za2 = document.querySelector('.zone-a');
        if (za2 && sub && sub.indexOf('CPU') >= 0) { /* 相手の防御は相手側に出る */ }
        var myL = el('my-leader');
        if (myL && (!sub || sub.indexOf('CPU') < 0)) {
          myL.classList.add('shield-flash');
          setTimeout(function () { myL.classList.remove('shield-flash'); }, 700);
        }
      }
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
    // 表示時間は §8 の効果発動の目安に合わせる：通常 500〜800ms、
    // スペシャルは〜1,000ms（旧 1,050ms は目安超過。静的QA軽微指摘）
    var bannerMs = V.settings.fxSpeed === 'minimal' ? 450 :
      Math.round((specialDef ? 950 : 750) * V.fxFactor());
    effectBannerTimer = setTimeout(function () {
      var cur = el('effect-banner');
      if (cur) { cur.hidden = true; cur.classList.remove('show'); }
    }, bannerMs);
  }

  // --- モーダルの土台 ---
  // V.busy はモーダルとCPU進行で共用する単一フラグではなく、
  // syncBusy() で状態から導出する（修正④の部分導入）。モーダル側は
  // V.modalOpen の設定と導出の更新だけを行う。
  function openModal(title) {
    el('modal-title').textContent = title;
    clear(el('modal-body'));
    clear(el('modal-actions'));
    el('modal-backdrop').hidden = false;
    V.modalOpen = true;
    syncBusy();
  }
  function closeModal() {
    el('modal-backdrop').hidden = true;
    V.modalOpen = false;
    syncBusy();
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
  // onAnswer(answer) が回答、onCancel はキャンセル時。
  // opts.cancellable：取消ボタンを出すか。呼び出し側（presentQuery）が
  // runner.disclosedEver を含めて判定した結果を受け取る（未指定時は
  // 従来どおり query.discloses のみで判断）。取消の許可判定はここで
  // ボタンの有無として確定し、モーダルを閉じた後に覆らない。
  // opts.onFail(err)：取消不可のまま処理できない事態（未知の質問
  // 種別など）で、通常取消と分けて技術的失敗として扱うための経路。
  function showQueryModal(query, queryHand, onAnswer, onCancel, opts) {
    opts = opts || {};
    var st = V.session.state;
    var myHand = queryHand || st.players[0].hand;
    var finish = function (ans) { closeModal(); onAnswer(ans); };
    var cancelable = opts.cancellable != null ? !!opts.cancellable : !query.discloses;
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
        // 未知の質問種別は既定の進め方に倒さない。取消できる場合は
        // 従来どおり取り消して報告し、取消不可（開示済み）の場合は
        // Q-21 を破る取消ボタンを出さず、技術的失敗として扱う
        openModal('選択が必要です');
        if (cancelable) {
          el('modal-body').appendChild(h('p', '', '未対応の選択（' + query.kind + '）が発生しました。アクションを取り消します。'));
          modalButton('取り消す', true, function () { closeModal(); onCancel(); });
        } else {
          el('modal-body').appendChild(h('p', '', '未対応の選択（' + query.kind + '）が発生しました。このアクションは取り消せないため、対戦を中断します。'));
          modalButton('対戦を中断する', true, function () {
            closeModal();
            if (opts.onFail) {
              opts.onFail(new Error('未対応の質問種別です（' + query.kind + '）'));
            } else {
              onCancel();
            }
          });
        }
        break;
    }
    appendModalHandStrip(query, myHand);
  }

  // サーチ系などの選択モーダルに「自分の手札」を併記する
  // （feedback3-2）。探索（pickFromTop）・検索（searchPick）等の
  // モーダルは画面全体を覆うため、自分の手札が見えず「何を持って
  // いるか」と見比べながら選べなかった。選択肢そのものが手札の
  // 質問（discardFromHand 等）は対象外（選択肢が手札表示を兼ねる）。
  // 表示する手札は queryHand（質問が出た瞬間に凍結された手札）で、
  // 候補の判断に使うべき時点の手札と一致させる。
  var MODAL_HAND_KINDS = {
    pickFromTop: true, pickFromDiscard: true, copyTarget: true,
    searchPick: true, declareName: true, pickOpponentPattern: true,
    chooseDefense: true
  };
  function appendModalHandStrip(query, myHand) {
    if (!MODAL_HAND_KINDS[query.kind]) return;
    var st = V.session && V.session.state;
    if (!st || !myHand) return;
    var box = el('modal-body');
    if (!box) return;
    var strip = h('div', 'modal-hand');
    strip.appendChild(h('div', 'modal-hand-label',
      '自分の手札（' + myHand.length + '枚）'));
    var row = h('div', 'modal-hand-row');
    myHand.forEach(function (id) {
      var name = st.cards[id];
      if (name == null) return;
      var spent = G.isSpentInstance(st, id);
      var chip = h('span', 'mh-chip' + (spent ? ' spent' : ''));
      var badge = V.genreBadgeFor(name);
      if (badge) {
        var bEl = h('span', 'mh-badge', badge.mark);
        bEl.style.background = badge.color;
        chip.appendChild(bEl);
      }
      chip.appendChild(document.createTextNode(name + (spent ? '（使用済み）' : '')));
      chip.title = name + (badge ? '（効果：' + badge.label + '）' : '') +
        (spent ? '（このラウンドは完成・効果に使えません）' : '');
      row.appendChild(chip);
    });
    strip.appendChild(row);
    box.appendChild(strip);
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

  // 戦績表（再構築 rev.2 §5）：完成役を「紋章＋役名＋構成カードのミニ絵
  // ＋得点」の記録行で両プレイヤー分出す。文字だけの内訳にしない。
  function buildRecordRows(st, p) {
    var wrap = h('div', 'result-records');
    var pl = st.players[p];
    var head = h('div', 'rec-player-head');
    head.appendChild(h('span', '', p === 0 ? 'あなた' : 'CPU'));
    head.appendChild(h('span', 'rec-player-score', '累計 ' + st.scores[p] + '点'));
    wrap.appendChild(head);
    if (!pl.completed.length) {
      wrap.appendChild(h('p', 'rec-none', '完成パターンなし'));
      return wrap;
    }
    pl.completed.forEach(function (rec) {
      var pat = st.deckData.patterns.filter(function (x) { return x.id === rec.patternId; })[0];
      var row = h('div', 'rec-row');
      var crest = h('span', 'rec-crest');
      var img = document.createElement('img');
      img.src = 'art/crest.webp';
      img.alt = '';
      crest.appendChild(img);
      row.appendChild(crest);
      var minis = h('span', 'rec-minis');
      rec.cardIds.forEach(function (id) {
        var nm = st.cards[id];
        var mini = h('span', 'set-mini');
        var artMap = window.AgariCardArt || {};
        if (artMap[nm]) {
          var im = document.createElement('img');
          im.src = artMap[nm];
          im.alt = nm;
          im.draggable = false;
          mini.appendChild(im);
        } else {
          mini.appendChild(h('span', 'mini-initial', nm.charAt(0)));
        }
        if (pat && pat.cards.indexOf(nm) < 0) {
          mini.classList.add('sub');
          mini.appendChild(h('span', 'mini-sub', '代用'));
        }
        mini.title = nm;
        minis.appendChild(mini);
      });
      row.appendChild(minis);
      row.appendChild(h('span', 'rec-name', pat ? pat.name : rec.patternId));
      row.appendChild(h('span', 'rec-score',
        rec.baseScore + '点' + (rec.addBonus ? '+' + rec.addBonus : '') +
        (rec.halved ? '（半減）' : '')));
      wrap.appendChild(row);
    });
    if (pl.roundCardPoints) {
      wrap.appendChild(h('p', 'rec-none', 'カード効果の点数：' + pl.roundCardPoints + '点'));
    }
    return wrap;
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
    // 結果の雰囲気（GPT相談2 §2）：勝利は金の光、敗北は静かな青灰色、
    // 引き分け・流れは中立。オーバーレイ自体の色調で分ける
    overlay.classList.remove('tone-win', 'tone-lose', 'tone-draw');
    overlay.classList.add('tone-' + titleClass);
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
      // 完成役はミニ絵つきの戦績表で見せる（再構築 rev.2 §5）
      sec.appendChild(buildRecordRows(st, p));
      sec.appendChild(h('p', '',
        'パターン点 ' + r.s.patternSum + '点 ／ 小計 ' + r.s.subtotal + '点' +
        (rr.agariPlayer === p ? ' ／ 上がりボーナス ' + r.s.bonus + '点' : ' ／ 途中点50%') +
        ' → このラウンド ' + r.s.total + '点'));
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
    // 最終ラウンドの完成役も戦績表で見せる（再構築 rev.2 §5）
    var recSec = h('div', 'result-sec');
    recSec.appendChild(h('h4', '', '最終ラウンドの完成役'));
    recSec.appendChild(buildRecordRows(st, 0));
    recSec.appendChild(buildRecordRows(st, 1));
    body.appendChild(recSec);
    resultButton(parts.actions, '次の対戦', true, function () {
      closeResultOverlay();
      V.startFlow(V.lastConfig);
    });
    var homeBtn = resultButton(parts.actions, 'ホームへ', false, function () {
      closeResultOverlay();
      V.session = null;
      showScreen('screen-home');
    });
    homeBtn.classList.add('sys6-btn');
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
  V.openPauseMenu = openPauseMenu;
  V.closePauseMenu = closePauseMenu;
  V.showPauseConfirm = showPauseConfirm;
  V.quitToHome = quitToHome;
  // CPU進行の恒久対策の回帰テスト用（ポンプを任意のタイミングで
  // 回す／管理オブジェクトを見る／進行を畳む／演出期限ガード単体）
  V.resetCpuManagement = resetCpuManagement;
  V.resetTurnSignal = resetTurnSignal;
  V._cpuPumpTick = cpuPumpTick;
  V._getCpuJob = function () { return cpuJob; };
  V._cancelCpuJob = cancelCpuJob;
  V._runVisualWithDeadline = runVisualWithDeadline;
})();
