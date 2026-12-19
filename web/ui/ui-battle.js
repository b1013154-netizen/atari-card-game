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
  function render() {
    if (!V.session) return;
    var st = V.session.state;
    var me = st.players[0];
    var opp = st.players[1];

    // ステータスバー（①）：ラウンド・スコア差を大きな数字で（仕様4-2①）
    var bar = el('match-bar');
    clear(bar);
    bar.appendChild(h('span', 'sub-info', 'R' + st.round + '/' + st.config.roundsTotal));
    var scoreSpan = h('span', 'score-main');
    scoreSpan.appendChild(document.createTextNode('あなた '));
    scoreSpan.appendChild(h('span', 'num', String(st.scores[0])));
    scoreSpan.appendChild(document.createTextNode(' − '));
    scoreSpan.appendChild(h('span', 'num', String(st.scores[1])));
    scoreSpan.appendChild(document.createTextNode(' CPU'));
    bar.appendChild(scoreSpan);
    bar.appendChild(h('span', 'sub-info',
      '上がり ' + st.agariCounts[0] + '-' + st.agariCounts[1] + '／' +
      st.deckData.name + '／' + (st.config.mode === 'simple' ? 'シンプル版' : '上級版')));

    // 相手（②）：裏向きは細い帯＋枚数バッジに圧縮（仕様4-2②）
    el('opp-status').textContent =
      '手札 ' + opp.hand.length + '枚／完成 ' + opp.completed.length + 'つ' +
      (opp.shields.length ? '／シールド×' + opp.shields.length : '') +
      (G.barrierActive(st, 1) ? '／結界' : '');
    var oppHand = el('opp-hand');
    clear(oppHand);
    for (var i = 0; i < opp.hand.length; i++) {
      oppHand.appendChild(h('span', 'back-sliver'));
    }
    oppHand.appendChild(h('span', 'backs-count', String(opp.hand.length)));
    renderCompleted(el('opp-completed'), opp);
    var oppSp = el('opp-specials');
    clear(oppSp);
    var oppLeft = opp.specials.filter(function (s) { return !s.used; }).length;
    oppSp.appendChild(h('span', '', 'スペシャル残り ' + oppLeft + ' 枚（非公開）'));

    // 中央（③）：ターン帯＋山札・捨て札を1か所に集約
    el('deck-count').textContent = st.deck.length + '';
    var dt = el('discard-top');
    clear(dt);
    if (st.discardPile.length) {
      dt.appendChild(cardEl(st.cards[st.discardPile[st.discardPile.length - 1]], {}));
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

    // 自分
    el('my-status').textContent =
      '手札 ' + me.hand.length + '枚／完成 ' + me.completed.length + 'つ' +
      (me.shields.length ? '／シールド×' + me.shields.length : '') +
      (G.barrierActive(st, 0) ? '／結界が有効' : '');
    renderCompleted(el('my-completed'), me);
    renderMySpecials();
    renderHand();
    renderActions();
    renderProgress();
  }

  function renderCompleted(node, pl) {
    clear(node);
    var st = V.session.state;
    if (!pl.completed.length) {
      node.appendChild(h('span', '', 'まだなし'));
      return;
    }
    pl.completed.forEach(function (rec) {
      var pat = st.deckData.patterns.filter(function (x) { return x.id === rec.patternId; })[0];
      var label = (pat ? pat.name : rec.patternId) + '（' + rec.baseScore + '点' +
        (rec.addBonus ? '+' + rec.addBonus : '') + (rec.halved ? '・半減' : '') + '）';
      node.appendChild(miniCard(label));
      node.appendChild(document.createTextNode(' '));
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
      if (!entry.used && !V.busy && st.current === 0 && st.phase === 'action' &&
          UI.specialUsableForDisplay(st, 0, entry)) {
        chip.classList.add('usable');
        chip.addEventListener('click', function () {
          runAction({ type: 'special', specialId: entry.id });
        });
      } else {
        chip.classList.add('plain');
      }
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
    var cardEls = [];
    ids.forEach(function (id, idx) {
      var name = st.cards[id];
      var spent = G.isSpentInstance(st, id);
      var opts = { spent: spent, note: spent ? '使用済み' : null };
      if (declareCards[id]) opts.extraClass = 'declare-hint';
      if (!V.busy && st.current === 0 && st.phase === 'action') {
        if (V.pickMode === 'effect' && UI.cardEffectUsable(st, 0, id)) {
          // 2タップ確定：1回目で持ち上げ、同じカードの2回目で確定（仕様P-02）
          if (V.effectPickId === id) opts.selected = true;
          opts.onClick = function () {
            if (V.effectPickId === id) {
              V.pickMode = null;
              V.effectPickId = null;
              V.inspectId = null;
              runAction({ type: 'cardEffect', cardId: id });
            } else {
              V.effectPickId = id;
              render();
            }
          };
        } else if (V.pickMode === 'discard') {
          opts.selected = !!V.discardSelection[id];
          opts.onClick = function () {
            if (V.discardSelection[id]) delete V.discardSelection[id];
            else V.discardSelection[id] = true;
            render();
          };
        } else if (!V.pickMode) {
          // 通常時：タップで持ち上げて大きく確認する（表示専用）
          if (V.inspectId === id) opts.extraClass = (opts.extraClass ? opts.extraClass + ' ' : '') + 'inspected';
          opts.onClick = function () {
            V.inspectId = V.inspectId === id ? null : id;
            render();
          };
        }
      }
      var d = cardEl(name, opts);
      // 縦書き名前帯に全文が収まるよう、名前の長さで文字サイズを切り替える（css/battle.css の帯設計）
      if (name.length >= 11) d.classList.add('nl-long');
      else if (name.length >= 8) d.classList.add('nl-mid');
      d.style.zIndex = String(idx + 1);
      if (opts.selected || V.inspectId === id) d.style.zIndex = '60';
      node.appendChild(d);
      cardEls.push(d);
    });
    // 1行に収めるための重なり量を実測幅から決める（仕様4-2⑥）
    // .hand-row は gap: 0（css/battle.css）のため、行総幅はカード幅と marginLeft のみで決まる。
    // 重なり時は行総幅がちょうど avail になるよう、ピッチの余りを先頭側へ1pxずつ配る
    // （単純な四捨五入だと総幅が avail を超え、最終カードの右端がはみ出す。QA項目B）
    if (cardEls.length > 1) {
      var avail = node.clientWidth || 360;
      var cardW = cardEls[0].offsetWidth || 66;
      var n = cardEls.length;
      var natural = cardW * n + 6 * (n - 1);
      cardEls.forEach(function (d, i) {
        if (i === 0) return;
        if (natural <= avail) {
          d.style.marginLeft = '6px';
        } else {
          var span = avail - cardW;
          var base = Math.floor(span / (n - 1));
          if (base < 16) base = 16;
          var rem = span - base * (n - 1);
          if (rem < 0) rem = 0;
          var pitch = base + (i <= rem ? 1 : 0);
          d.style.marginLeft = String(pitch - cardW) + 'px';
        }
      });
    }
    var sortBtn = el('hand-sort');
    if (sortBtn) {
      sortBtn.textContent = '並び替え：' +
        (V.handSortMode === 'name' ? '名前順' : V.handSortMode === 'pattern' ? 'パターン関連順' : 'そのまま');
    }
  }

  function renderActions() {
    var st = V.session.state;
    var bar = el('action-bar');
    clear(bar);
    var dbar = el('declare-bar');
    clear(dbar);
    var dock = el('action-dock');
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
      return;
    }
    if (st.phase !== 'action' || st.current !== 0) return;

    if (V.pickMode === 'effect') {
      bar.appendChild(h('span', 'bar-label', V.effectPickId
        ? 'もう一度同じカードをタップすると確定します'
        : 'カード効果に使うカードを手札から選んでください'));
      var bCancelE = h('button', '', 'やめる');
      bCancelE.addEventListener('click', function () {
        V.pickMode = null; V.effectPickId = null; render();
      });
      bar.appendChild(bCancelE);
      return;
    }
    if (V.pickMode === 'discard') {
      var required = UI.requiredDiscards(st, 0);
      var chosen = Object.keys(V.discardSelection).length;
      bar.appendChild(h('span', 'bar-label',
        '捨てるカードを選んでください：' + chosen + '枚選択中' +
        (required > 0 ? '（最低 ' + required + ' 枚）' : '（任意）')));
      var bOk = h('button', 'primary', '確定してターンを終える');
      bOk.disabled = chosen < required;
      bOk.addEventListener('click', function () {
        var ids = Object.keys(V.discardSelection);
        V.pickMode = null;
        V.discardSelection = {};
        runAction({ type: 'endTurn', discards: ids });
      });
      bar.appendChild(bOk);
      var bCancelD = h('button', '', 'やめる');
      bCancelD.addEventListener('click', function () {
        V.pickMode = null; V.discardSelection = {}; render();
      });
      bar.appendChild(bCancelD);
      return;
    }

    // 通常のアクション
    var anyEffect = st.players[0].hand.some(function (id) {
      return UI.cardEffectUsable(st, 0, id);
    });
    var bEff = h('button', '', 'カード効果を使う');
    bEff.disabled = !anyEffect;
    if (!UI.effectFrameAvailable(st, 'card')) bEff.title = 'このターンのカード効果は使用済みです';
    bEff.addEventListener('click', function () {
      V.pickMode = 'effect'; V.effectPickId = null; V.inspectId = null; render();
    });
    bar.appendChild(bEff);

    var bEnd = h('button', '', 'ターンを終える');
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
      candidates.sort(function (a, b) { return b.score - a.score; });
      candidates.forEach(function (c, i) {
        var pat = st.deckData.patterns.filter(function (x) { return x.id === c.patternId; })[0];
        var label = (i === 0 ? '完成宣言：' : '') +
          (pat ? pat.name : c.patternId) + '（' + c.score + '点）' +
          (c.usesJoker ? '［ジョーカー使用］' : '') + (c.usesWild ? '［粘土使用］' : '');
        var b = h('button', 'declare-btn ' + (i === 0 ? 'declare-main' : 'declare-chip'), label);
        b.addEventListener('click', function () {
          V.inspectId = null;
          runAction({ type: 'declare', patternId: c.patternId, cardIds: c.cardIds });
        });
        dbar.appendChild(b);
      });
    }
  }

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

  // 進捗サマリ帯（④）：いちばん近いパターン最大3件を常時1行で（仕様4-2④）
  function renderProgressSummary(sortedStatus) {
    var band = el('progress-summary');
    if (!band) return;
    clear(band);
    band.appendChild(h('span', 'ps-label', '進捗'));
    var shown = 0;
    sortedStatus.forEach(function (s) {
      if (shown >= 3) return;
      if (s.completedCount > 0) {
        band.appendChild(h('span', 'ps-chip done', s.name + ' 完成'));
        shown++;
      } else if (s.missing.length === 0) {
        band.appendChild(h('span', 'ps-chip completable', s.name + ' 完成可能！'));
        shown++;
      } else if (s.availability !== 'impossible') {
        band.appendChild(h('span', 'ps-chip', s.name + ' あと' + s.missing.length + '枚'));
        shown++;
      }
    });
    if (!shown) band.appendChild(h('span', 'ps-chip', 'タップで全パターンを表示'));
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
    el('sheet-backdrop').hidden = true;
  }

  // ===== アクション実行とモーダル =====
  function runAction(action) {
    if (V.busy || V.currentRunner) return;
    V.noticeText = '';
    V.inspectId = null;
    V.currentRunner = UI.startAction(V.session, action);
    stepRunner();
  }

  function stepRunner() {
    UI.stepAction(V.session, V.currentRunner);
    var runner = V.currentRunner;
    if (runner.error) {
      V.currentRunner = null;
      var e = runner.error;
      V.noticeText = G.isRuleViolation(e) ? ('できませんでした：' + e.message) :
        ('エラー：' + (e && e.message ? e.message : String(e)));
      render();
      postAction();
      return;
    }
    if (runner.query) {
      showQueryModal(runner.query, runner.queryHand, function (answer) {
        UI.answerAction(runner, answer);
        stepRunner();
      }, function () {
        // キャンセル：runner を捨てる（状態は巻き戻し済み）
        V.currentRunner = null;
        render();
      });
      return;
    }
    if (runner.done) {
      V.currentRunner = null;
      render();
      postAction();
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

  function maybeCpuTurn() {
    var st = V.session.state;
    if (!st || st.phase !== 'draw' || st.current !== 1 || V.busy) return;
    V.busy = true;
    render();
    setTimeout(function () {
      var notes = UI.runCpuTurn(V.session);
      notes.forEach(function (n) { logLine(autoNoteText(n), 'log-auto'); });
      V.busy = false;
      postAction();
    }, 650);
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
      modalButton('やめる（取り消す）', false, function () { closeModal(); onCancel(); });
    };
    var pickOneCard = function (title, ids) {
      openModal(title);
      var row = h('div', 'card-row');
      ids.forEach(function (id) {
        row.appendChild(cardEl(st.cards[id], {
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

  function showRoundResult() {
    var st = V.session.state;
    var rr = st.roundResult;
    openModal('ラウンド' + rr.round + ' の結果');
    var body = el('modal-body');
    body.appendChild(h('p', 'result-big', rr.agariPlayer === null ? '流れ（上がりなし）' :
      (rr.agariPlayer === 0 ? 'あなたが上がりました！' : 'CPUが上がりました')));
    [0, 1].forEach(function (p) {
      var r = scoreRows(st, p);
      var sec = h('div', '');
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
    modalButton('次のラウンドへ', true, function () {
      closeModal();
      G.nextRound(V.session.state);
      syncEngineLog();
      render();
      maybeCpuTurn();
    });
  }

  function showMatchResult() {
    var st = V.session.state;
    var mr = st.matchResult;
    openModal('対戦結果');
    var body = el('modal-body');
    body.appendChild(h('p', 'result-big',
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
    modalButton('もう一度（同じ設定）', true, function () {
      closeModal();
      V.startFlow(V.lastConfig);
    });
    modalButton('設定に戻る', false, function () {
      closeModal();
      V.session = null;
      showScreen('screen-setup');
    });
  }

  // ===== ui-setup.js への共有 =====
  V.render = render;
  V.runAction = runAction;
  V.maybeCpuTurn = maybeCpuTurn;
  V.openSheet = openSheet;
  V.closeSheet = closeSheet;
})();
