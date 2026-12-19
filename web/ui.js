// あがりカードゲーム 画面（DOM担当）。
// 進行ロジックは web/ui-core.js（AgariUI）に寄せ、ここは表示と入力だけを持つ。
// エンジン（src/engine/）には触らず、公開APIと AgariUI 経由で駆動する。
//
// カードイラスト：window.AgariCardArt に { カード名: 画像URL } を入れると
// その画像が表示され、無いカードは色分けプレースホルダになる。
// デッキ1のシート画像がファイルとして取得できたら、切り分けた画像を
// このマップに登録するだけで差し替えられる。
(function () {
  'use strict';

  var G = window.Agari.game;
  var UI = window.AgariUI;
  var SP = window.Agari.specials;

  // ===== 小物 =====
  function el(id) { return document.getElementById(id); }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  // カード効果の系統ごとの色（プレースホルダの色分け）
  var SYSTEM_COLORS = {
    draw: '#d98a2b', disrupt: '#c6503c', acquire: '#3f7fb8', info: '#6f5fc0',
    defense: '#3d9c78', exchange: '#9a68ad', recover: '#5da24a', points: '#c2a437'
  };
  function artColor(name) {
    if (!session) return '#9aa5ad';
    var def = session.state.deckData.cardEffects[name];
    return (def && SYSTEM_COLORS[def.system]) || '#9aa5ad';
  }

  // 効果オブジェクトの短い説明文
  function describeEffect(eff) {
    if (!eff) return '';
    switch (eff.type) {
      case 'draw': return eff.n + '枚引く';
      case 'drawThenDiscard': return eff.draw + '枚引いて' + eff.discard + '枚捨てる';
      case 'peekTake': return '山札の上' + eff.n + '枚から1枚取る';
      case 'takeFromTop': return '山札の上' + eff.n + '枚から1枚取る';
      case 'conditionalSearch': return '山札の上' + eff.n + '枚から、属するパターンのカードがあれば1枚取る';
      case 'peekDeck': return '山札の上' + eff.n + '枚を見る';
      case 'peekOpponent': return '相手の手札を' + eff.n + '枚見る';
      case 'peekOpponentHand': return '相手の手札を全部見る';
      case 'shield': return 'シールド' + eff.n + 'つ';
      case 'discardOpponentRandom': return '相手の手札をランダムに' + eff.n + '枚捨てさせる';
      case 'discardOpponentChosen': return '相手に手札' + eff.n + '枚を選んで捨てさせる';
      case 'exchangeSelf': return '手札' + eff.discard + '枚を捨てて' + eff.draw + '枚引く';
      case 'recover': return '捨て札から1枚回収する';
      case 'recoverAny': return '捨て札から好きな1枚を回収する';
      case 'points': return eff.n + '点';
      case 'searchAnimal': return '山札から動物カードを1枚手札に加える';
      case 'swapWithOpponent': return '相手と手札のカードを1枚交換する';
      case 'drawReductionOpponent': return '相手の次のドローを' + eff.n + '枚減らす';
      case 'scoreAdd': return '完成点に+' + eff.n + '点';
      case 'drawBoth': return '自分は' + eff.self + '枚、相手は' + eff.opponent + '枚引く';
      case 'drawReturnBottom': return eff.draw + '枚引いて' + eff.back + '枚を山札の下に戻す';
      case 'drawExtraCleanup': return eff.draw + '枚引く（ターン終了時に追加で' + eff.extraCleanup + '枚捨てる）';
      case 'nextDrawPlus': return '次のドローが+' + eff.n + '枚';
      case 'drawNoDeclare': return eff.n + '枚引く（このターンは完成宣言できない）';
      case 'searchDeckTop': return '山札の上' + eff.n + '枚から好きなカードを1枚取る';
      case 'searchMissingTop': return '山札の上' + eff.n + '枚から不足カードを1枚取る';
      case 'searchTopNamed': return '山札の上' + eff.n + '枚から指定したカードを取る';
      case 'searchTopGenre': return '山札の上' + eff.n + '枚から探して1枚取る';
      case 'reserveTop': return '山札の上の1枚を予約する';
      case 'standIn': return '捨てさせられる時、捨てるカードを自分で選べる';
      case 'infoBlock': return '相手の情報系の効果を防ぐ';
      case 'insurance': return '捨てさせられた最初の1枚が、次の自分のターン開始時に戻る';
      case 'barrier': return '次の自分のターンまで、受ける妨害をすべて無効にする';
      case 'blockSpecialOpponent': return '相手は次のターン、スペシャルを使えない';
      case 'returnOpponentToDeck': return '相手の手札' + eff.n + '枚を山札に戻させる';
      case 'removeShieldOpponent': return '相手のシールドを' + eff.n + 'つ外す';
      case 'peekChooseDiscardOpponent': return '相手の手札' + eff.look + '枚を見て、1枚捨てさせる';
      case 'shieldDraw': return 'シールド' + eff.shields + 'つと' + eff.draw + '枚ドロー';
      case 'lastSpurt': return '手札が少ないほど多く引ける';
      case 'halveOpponentPattern': return '相手の完成パターン1つを半減させる';
      case 'vault': return 'そのラウンドの完成パターン点合計が+10%';
      case 'armPatternBonus': return '次に完成させたパターンに+' + eff.amount + '点';
      case 'ooiri': return '上がりボーナスが+30%';
      case 'pointCard': return '使用後の完成のたびに' + eff.per + '点（最大' + eff.max + '回）';
      case 'trophy': return '上がりボーナスが2倍';
      case 'extraDeclare': return 'このターン、完成宣言がもう1回できる';
      case 'resetHand': return '手札を全部捨てて、同じ枚数だけ引き直す';
      case 'copyCard': return '手札のカードを1枚複製する';
      case 'wildSubstitute': return '手札の1枚を、どのカードとしても使えるようにする';
      case 'transform': return '手札1枚を、山札の上' + eff.n + '枚のどれかと交換する';
      case 'joker': return 'パターンの不足1枚を肩代わりする';
      case 'mimic': return '相手が直前に使ったスペシャルをコピーする';
      case 'rescueKey': return '山札の上' + eff.n + '枚から不足カードがあれば取る';
      case 'extraReshuffle': return 'このラウンド、追加でもう1回リシャッフルできる';
      default: return '効果：' + eff.type;
    }
  }

  // ===== 画面の状態 =====
  var session = null;        // AgariUI のセッション
  var lastConfig = null;     // 再戦用に保持する設定
  var deckHistory = [];      // ランダムデッキの履歴（3連続除外用）
  var busy = false;          // CPUターン実行中・モーダル表示中は入力を止める
  var currentRunner = null;  // 実行中のアクション（一時停止つき）
  var pickMode = null;       // null | 'effect' | 'discard'
  var discardSelection = {}; // discard モードで選んだインスタンスID
  var noticeText = '';       // アクションバーに出す一言メッセージ
  var logShownCount = 0;     // エンジンログの表示済み件数

  function showScreen(id) {
    ['screen-setup', 'screen-specials', 'screen-game'].forEach(function (s) {
      el(s).hidden = s !== id;
    });
  }

  // ===== ログ =====
  function logLine(text, cls) {
    var box = el('game-log');
    var line = h('div', cls || '', text);
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }
  function syncEngineLog() {
    if (!session) return;
    var logs = session.state.log;
    while (logShownCount < logs.length) {
      var e = logs[logShownCount++];
      logLine('R' + e.round + '｜' + e.msg, '');
    }
  }
  function autoNoteText(note) {
    var st = session.state;
    var names = function (ids) {
      return (ids || []).map(function (id) { return st.cards[id] || id; }).join('、');
    };
    switch (note.kind) {
      case 'chooseDefense':
        return '（自動）あなたの防御方法として「' +
          (note.answer === 'shield' ? 'シールドで防ぐ' : '身代わり人形で受ける') + '」が選ばれました';
      case 'victimDiscard':
        return '（自動）あなたは捨てさせられるカードとして「' + names(note.answer) + '」を選びました';
      case 'discardFromHand':
        return '（自動）手札整理で「' + names(note.answer) + '」を捨てました';
      case 'giveCard':
        return '（自動）交換で渡すカードとして「' + (st.cards[note.answer] || '') + '」を選びました';
      default:
        return '（自動）あなたの選択が自動で行われました';
    }
  }

  // ===== カード表示 =====
  function cardEl(name, opts) {
    opts = opts || {};
    var d = h('div', 'card');
    d.style.setProperty('--art', artColor(name));
    var art = h('div', 'card-art');
    var artMap = window.AgariCardArt || {};
    if (artMap[name]) {
      var img = document.createElement('img');
      img.src = artMap[name];
      img.alt = name;
      art.appendChild(img);
    } else {
      art.appendChild(h('span', 'art-initial', name.charAt(0)));
    }
    d.appendChild(art);
    d.appendChild(h('div', 'card-name', name));
    if (opts.note) d.appendChild(h('div', 'card-note', opts.note));
    if (opts.spent) d.classList.add('spent');
    if (opts.selected) d.classList.add('selected');
    if (opts.onClick) {
      d.classList.add('clickable');
      d.addEventListener('click', opts.onClick);
    }
    return d;
  }
  function miniCard(name) {
    return h('span', 'mini-card', name);
  }

  // ===== 対戦画面の描画 =====
  function render() {
    if (!session) return;
    var st = session.state;
    var me = st.players[0];
    var opp = st.players[1];

    // 対戦バー
    var bar = el('match-bar');
    clear(bar);
    bar.appendChild(h('span', '', 'デッキ：' + st.deckData.name));
    bar.appendChild(h('span', '', st.config.mode === 'simple' ? 'シンプル版' : '上級版'));
    bar.appendChild(h('span', '', 'ラウンド ' + st.round + ' / ' + st.config.roundsTotal));
    bar.appendChild(h('span', '', 'スコア　あなた ' + st.scores[0] + ' - ' + st.scores[1] + ' CPU'));
    bar.appendChild(h('span', '', '上がり　あなた ' + st.agariCounts[0] + ' - ' + st.agariCounts[1] + ' CPU'));

    // 相手
    el('opp-status').textContent =
      '手札 ' + opp.hand.length + '枚／完成 ' + opp.completed.length + 'つ' +
      (opp.shields.length ? '／シールド×' + opp.shields.length : '') +
      (G.barrierActive(st, 1) ? '／結界' : '');
    var oppHand = el('opp-hand');
    clear(oppHand);
    for (var i = 0; i < opp.hand.length; i++) {
      oppHand.appendChild(h('div', 'card back', '？'));
    }
    renderCompleted(el('opp-completed'), opp);
    var oppSp = el('opp-specials');
    clear(oppSp);
    var oppLeft = opp.specials.filter(function (s) { return !s.used; }).length;
    oppSp.appendChild(h('span', '', '残り ' + oppLeft + ' 枚（内容は非公開）'));

    // 中央
    el('deck-count').textContent = st.deck.length + ' 枚';
    var dt = el('discard-top');
    clear(dt);
    if (st.discardPile.length) {
      dt.appendChild(cardEl(st.cards[st.discardPile[st.discardPile.length - 1]], {}));
    } else {
      dt.appendChild(h('span', 'mini-card none', 'なし'));
    }
    el('turn-banner').textContent =
      st.phase === 'matchEnd' ? '対戦終了' :
      st.phase === 'roundEnd' ? 'ラウンド終了' :
      st.current === 0 ? 'あなたのターン' : 'CPUのターン';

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
    var st = session.state;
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
    var st = session.state;
    var node = el('my-specials');
    clear(node);
    st.players[0].specials.forEach(function (entry) {
      var def = SP.byId[entry.id];
      var chip = h('span', 'special-chip' + (entry.used ? ' used' : ''),
        def ? def.name : entry.id);
      chip.appendChild(h('small', '', entry.used ? '使用済み' :
        describeEffect(def ? def.effect : null)));
      if (!entry.used && !busy && st.current === 0 && st.phase === 'action' &&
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

  function renderHand() {
    var st = session.state;
    var node = el('my-hand');
    clear(node);
    st.players[0].hand.forEach(function (id) {
      var name = st.cards[id];
      var spent = G.isSpentInstance(st, id);
      var opts = { spent: spent, note: spent ? '使用済み' : null };
      if (!busy && st.current === 0 && st.phase === 'action') {
        if (pickMode === 'effect' && UI.cardEffectUsable(st, 0, id)) {
          opts.onClick = function () {
            pickMode = null;
            runAction({ type: 'cardEffect', cardId: id });
          };
        } else if (pickMode === 'discard') {
          opts.selected = !!discardSelection[id];
          opts.onClick = function () {
            if (discardSelection[id]) delete discardSelection[id];
            else discardSelection[id] = true;
            render();
          };
        }
      }
      node.appendChild(cardEl(name, opts));
    });
  }

  function renderActions() {
    var st = session.state;
    var bar = el('action-bar');
    clear(bar);
    var dbar = el('declare-bar');
    clear(dbar);
    if (noticeText) bar.appendChild(h('span', 'notice', noticeText));
    if (busy || !session) return;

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

    if (pickMode === 'effect') {
      bar.appendChild(h('span', 'bar-label', 'カード効果に使うカードを手札から選んでください'));
      var bCancelE = h('button', '', 'やめる');
      bCancelE.addEventListener('click', function () { pickMode = null; render(); });
      bar.appendChild(bCancelE);
      return;
    }
    if (pickMode === 'discard') {
      var required = UI.requiredDiscards(st, 0);
      var chosen = Object.keys(discardSelection).length;
      bar.appendChild(h('span', 'bar-label',
        '捨てるカードを選んでください：' + chosen + '枚選択中' +
        (required > 0 ? '（最低 ' + required + ' 枚）' : '（任意）')));
      var bOk = h('button', 'primary', '確定してターンを終える');
      bOk.disabled = chosen < required;
      bOk.addEventListener('click', function () {
        var ids = Object.keys(discardSelection);
        pickMode = null;
        discardSelection = {};
        runAction({ type: 'endTurn', discards: ids });
      });
      bar.appendChild(bOk);
      var bCancelD = h('button', '', 'やめる');
      bCancelD.addEventListener('click', function () {
        pickMode = null; discardSelection = {}; render();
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
    bEff.addEventListener('click', function () { pickMode = 'effect'; render(); });
    bar.appendChild(bEff);

    var bEnd = h('button', '', 'ターンを終える');
    bEnd.addEventListener('click', function () {
      pickMode = 'discard';
      discardSelection = {};
      render();
    });
    bar.appendChild(bEnd);

    // 完成宣言の候補
    var candidates = G.listLegalDeclarations(st, 0);
    if (candidates.length) {
      dbar.appendChild(h('span', 'bar-label', '完成宣言：'));
      candidates.forEach(function (c) {
        var pat = st.deckData.patterns.filter(function (x) { return x.id === c.patternId; })[0];
        var label = (pat ? pat.name : c.patternId) + '（' + c.score + '点）' +
          (c.usesJoker ? '［ジョーカー使用］' : '') + (c.usesWild ? '［粘土使用］' : '');
        var b = h('button', 'declare-btn', label);
        b.addEventListener('click', function () {
          runAction({ type: 'declare', patternId: c.patternId, cardIds: c.cardIds });
        });
        dbar.appendChild(b);
      });
    }
  }

  function renderProgress() {
    var st = session.state;
    var node = el('progress-panel');
    clear(node);
    var advanced = st.config.mode === 'advanced';
    node.appendChild(h('p', 'hint', advanced
      ? '上級版：パターンごとの個別得点と、残り枚数の内訳を表示します'
      : 'シンプル版：このデッキの得点表（全パターンの点数）を一覧表示します'));
    var status = G.patternStatus(st, 0);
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
        row.appendChild(table);
      }
      node.appendChild(row);
    });
  }

  // ===== アクション実行とモーダル =====
  function runAction(action) {
    if (busy || currentRunner) return;
    noticeText = '';
    currentRunner = UI.startAction(session, action);
    stepRunner();
  }

  function stepRunner() {
    UI.stepAction(session, currentRunner);
    var runner = currentRunner;
    if (runner.error) {
      currentRunner = null;
      var e = runner.error;
      noticeText = G.isRuleViolation(e) ? ('できませんでした：' + e.message) :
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
        currentRunner = null;
        render();
      });
      return;
    }
    if (runner.done) {
      currentRunner = null;
      render();
      postAction();
    }
  }

  function postAction() {
    syncEngineLog();
    render();
    var st = session.state;
    if (st.phase === 'roundEnd') { showRoundResult(); return; }
    if (st.phase === 'matchEnd') { showMatchResult(); return; }
    maybeCpuTurn();
  }

  function maybeCpuTurn() {
    var st = session.state;
    if (!st || st.phase !== 'draw' || st.current !== 1 || busy) return;
    busy = true;
    render();
    setTimeout(function () {
      var notes = UI.runCpuTurn(session);
      notes.forEach(function (n) { logLine(autoNoteText(n), 'log-auto'); });
      busy = false;
      postAction();
    }, 650);
  }

  // --- モーダルの土台 ---
  function openModal(title) {
    el('modal-title').textContent = title;
    clear(el('modal-body'));
    clear(el('modal-actions'));
    el('modal-backdrop').hidden = false;
    busy = true;
  }
  function closeModal() {
    el('modal-backdrop').hidden = true;
    busy = false;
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
    var st = session.state;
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
    var st = session.state;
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
      G.nextRound(session.state);
      syncEngineLog();
      render();
      maybeCpuTurn();
    });
  }

  function showMatchResult() {
    var st = session.state;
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
      startFlow(lastConfig);
    });
    modalButton('設定に戻る', false, function () {
      closeModal();
      session = null;
      showScreen('screen-setup');
    });
  }

  // ===== 開始フロー =====
  function startFlow(cfg) {
    lastConfig = cfg;
    var deckId = cfg.deckId;
    if (deckId === 'random') {
      var exclude = cfg.length === 'quick' ? ['deck6'] : [];
      deckId = UI.pickRandomDeck(deckHistory, exclude, Math.random);
    }
    deckHistory.push(deckId);
    var seed = Math.floor(Math.random() * 1000000000);
    try {
      session = UI.createSession({
        mode: cfg.mode, deckId: deckId, length: cfg.length,
        choiceDraw: cfg.choiceDraw, cpuLevel: cfg.cpuLevel, seed: seed
      });
    } catch (e) {
      showSetupError(e.message);
      showScreen('screen-setup');
      return;
    }
    logShownCount = 0;
    clear(el('game-log'));
    if (cfg.mode === 'advanced') {
      renderSpecialPool();
      showScreen('screen-specials');
    } else {
      UI.startMatch(session);
      enterGame();
    }
  }

  function enterGame() {
    showScreen('screen-game');
    syncEngineLog();
    render();
    maybeCpuTurn();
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
        updateSpecialCount();
      });
      label.appendChild(cb);
      label.appendChild(h('span', '', def.name));
      label.appendChild(h('span', 'sp-desc', describeEffect(def.effect)));
      pool.appendChild(label);
    });
    updateSpecialCount();
  }
  function updateSpecialCount() {
    var n = Object.keys(specialSelection).length;
    el('special-count').textContent = '（現在 ' + n + ' / 5 枚）';
    el('special-confirm').disabled = n !== 5;
  }

  // ===== 設定画面 =====
  function showSetupError(msg) {
    var e = el('setup-error');
    e.textContent = msg;
    e.hidden = !msg;
  }
  function refreshLengthNote() {
    var mode = document.querySelector('input[name="mode"]:checked').value;
    var deck = el('opt-deck').value;
    var quickRadio = document.querySelector('input[name="length"][value="quick"]');
    var quickOk = mode === 'simple' && deck !== 'deck6';
    quickRadio.disabled = !quickOk;
    if (!quickOk && quickRadio.checked) {
      document.querySelector('input[name="length"][value="standard"]').checked = true;
    }
    el('length-note').textContent = quickOk ? '' :
      'クイックはシンプル版・通常デッキ（デッキ6以外）でのみ選べます。';
  }

  function init() {
    var deckSel = el('opt-deck');
    var optRandom = document.createElement('option');
    optRandom.value = 'random';
    optRandom.textContent = 'ランダム';
    deckSel.appendChild(optRandom);
    UI.deckList().forEach(function (d) {
      var o = document.createElement('option');
      o.value = d.id;
      o.textContent = d.name;
      deckSel.appendChild(o);
    });
    deckSel.addEventListener('change', refreshLengthNote);
    document.querySelectorAll('input[name="mode"]').forEach(function (r) {
      r.addEventListener('change', refreshLengthNote);
    });
    refreshLengthNote();

    el('setup-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      showSetupError('');
      startFlow({
        deckId: el('opt-deck').value,
        mode: document.querySelector('input[name="mode"]:checked').value,
        cpuLevel: document.querySelector('input[name="cpu"]:checked').value,
        length: document.querySelector('input[name="length"]:checked').value,
        choiceDraw: el('opt-choice-draw').checked
      });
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
      updateSpecialCount();
    });
    el('special-confirm').addEventListener('click', function () {
      var err = el('special-error');
      try {
        UI.chooseSpecials(session, Object.keys(specialSelection));
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        return;
      }
      err.hidden = true;
      UI.startMatch(session);
      enterGame();
    });
    el('special-back').addEventListener('click', function () {
      session = null;
      showScreen('screen-setup');
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
