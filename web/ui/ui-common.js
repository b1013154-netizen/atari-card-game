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

  // 3ファイル（ui-common / ui-battle / ui-setup）で共有する状態と関数の置き場。
  // 状態変数と、他ファイルから使う関数はすべてこのオブジェクトに載せる。
  var V = window.AgariView = {};
  V.G = window.Agari.game;
  V.UI = window.AgariUI;
  V.SP = window.Agari.specials;
  var G = V.G;
  var UI = V.UI;
  var SP = V.SP;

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
    if (!V.session) return '#9aa5ad';
    var def = V.session.state.deckData.cardEffects[name];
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
  // 状態は3ファイルで共有するため、個別の var ではなく共有オブジェクト
  // window.AgariView（このファイルで作成）のプロパティとして保持する。
  V.session = null;        // AgariUI のセッション
  V.lastConfig = null;     // 再戦用に保持する設定
  V.deckHistory = [];      // ランダムデッキの履歴（3連続除外用）
  V.busy = false;          // CPUターン実行中・モーダル表示中は入力を止める
  V.currentRunner = null;  // 実行中のアクション（一時停止つき）
  V.pickMode = null;       // null | 'effect' | 'discard'
  V.discardSelection = {}; // discard モードで選んだインスタンスID
  V.noticeText = '';       // アクションバーに出す一言メッセージ
  V.logShownCount = 0;     // エンジンログの表示済み件数
  V.selectedDeck = 'random'; // 設定画面で選んだデッキID（'random' または deckId）
  V.handSortMode = 'default'; // 手札の表示順：'default' | 'name' | 'pattern'
  V.effectPickId = null;   // 効果モードで1回タップして持ち上げ中のカード（2タップ確定）
  V.inspectId = null;      // 通常時に持ち上げて確認中のカード（表示専用）
  V.animEnabled = true;    // カード移動演出のオン/オフ（設定画面のトグル。第2次仕様6-7）
  V.detail = null;         // 詳細パネルの表示対象 {kind:'card',name,owner,instanceId} | {kind:'special',id}
  V.detailHover = false;   // 詳細がホバー由来か（タップで固定したものはホバー解除で閉じない）
  V.fxBefore = null;       // 演出用：アクション実行前のゾーンスナップショット
  V.fxHint = null;         // 演出用：直前アクションの手がかり {actor, type, choice}

  function showScreen(id) {
    ['screen-setup', 'screen-specials', 'screen-game'].forEach(function (s) {
      el(s).hidden = s !== id;
    });
    document.body.setAttribute('data-screen', id);
  }

  // ===== ログ =====
  function logLine(text, cls) {
    var box = el('game-log');
    var line = h('div', cls || '', text);
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }
  function syncEngineLog() {
    if (!V.session) return;
    var logs = V.session.state.log;
    while (V.logShownCount < logs.length) {
      var e = logs[V.logShownCount++];
      logLine('R' + e.round + '｜' + e.msg, '');
    }
  }
  function autoNoteText(note) {
    var st = V.session.state;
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
    if (opts.extraClass) {
      opts.extraClass.split(' ').forEach(function (c) { if (c) d.classList.add(c); });
    }
    if (opts.dataIid != null) d.setAttribute('data-iid', String(opts.dataIid));
    if (opts.onClick) {
      d.classList.add('clickable');
      d.addEventListener('click', opts.onClick);
    }
    // カードの隅に置く「詳細」ボタン（選択クリックと競合する場所用。
    // 第2次仕様7-2：モーダルの選択肢カード等）
    if (opts.infoName) {
      var info = h('button', 'card-info-btn', 'i');
      info.type = 'button';
      info.title = 'カード詳細';
      info.setAttribute('aria-label', opts.infoName + 'の詳細');
      info.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (V.showCardDetail) {
          V.showCardDetail(opts.infoName, { owner: opts.infoOwner != null ? opts.infoOwner : 0 });
        }
      });
      d.appendChild(info);
    }
    return d;
  }
  function miniCard(name) {
    return h('span', 'mini-card', name);
  }

  // ===== リーダー絵（第2次仕様 第8項） =====
  // 解決順：AgariLeaderArt の直接URL → AgariLeaderCard の代表カードの絵
  // （AgariCardArt）→ なし（頭文字メダリオンで表示）。
  function leaderCardName(deckId) {
    var map = window.AgariLeaderCard || {};
    return map[deckId] || null;
  }
  function leaderArtUrl(deckId) {
    var direct = window.AgariLeaderArt || {};
    if (direct[deckId]) return direct[deckId];
    var cardName = leaderCardName(deckId);
    var artMap = window.AgariCardArt || {};
    return (cardName && artMap[cardName]) || null;
  }

  // ===== カード詳細パネル用のデータ組み立て（第2次仕様 第7項） =====
  // そのカードが使われる役の一覧。status は patternStatus（対象プレイヤー視点）。
  function patternsForCard(st, name, p) {
    var status = G.patternStatus(st, p);
    var byId = {};
    status.forEach(function (s) { byId[s.patternId] = s; });
    var out = [];
    st.deckData.patterns.forEach(function (pat) {
      if (pat.cards.indexOf(name) < 0) return;
      out.push({ pat: pat, status: byId[pat.id] || null });
    });
    return out;
  }

  // 枚数の所在内訳（第2次仕様7-1）。所在不明＝総数−（自分の手札＋捨て札＋
  // 両者の完成に使われた分）。相手の手札の中身は数に混ざるだけで漏らさない。
  function cardCounts(st, name) {
    var total = 0, hand = 0, discard = 0, completed = 0;
    Object.keys(st.cards).forEach(function (id) {
      if (st.cards[id] === name) total++;
    });
    st.players[0].hand.forEach(function (id) { if (st.cards[id] === name) hand++; });
    st.discardPile.forEach(function (id) { if (st.cards[id] === name) discard++; });
    st.players.forEach(function (pl) {
      pl.completed.forEach(function (rec) {
        rec.cardIds.forEach(function (id) { if (st.cards[id] === name) completed++; });
      });
    });
    return {
      total: total, hand: hand, discard: discard, completed: completed,
      unknown: Math.max(0, total - hand - discard - completed)
    };
  }

  // モード解決済みの効果情報（第2次仕様7-1・S-08）。
  // resolved はエンジンの cardEffectFor（モード解決済み）そのもの。
  // simpleNote はシンプル版での置き換え／無効の明示文。
  function effectInfoFor(st, name) {
    var def = st.deckData.cardEffects[name] || null;
    var resolved = G.cardEffectFor(st, name);
    var simpleNote = '';
    if (st.config.mode === 'simple' && def) {
      if (def.simple === 'same') {
        simpleNote = 'シンプル版でもそのまま有効';
      } else if (def.simple) {
        simpleNote = 'シンプル版では別の効果に置き換わります（上級版：' +
          describeEffect(def.effect) + '）';
      } else {
        simpleNote = 'シンプル版では効果なし（上級版：' + describeEffect(def.effect) + '）';
      }
    }
    return { def: def, resolved: resolved, simpleNote: simpleNote };
  }

  // ===== 他ファイルへの共有 =====
  V.el = el;
  V.h = h;
  V.clear = clear;
  V.artColor = artColor;
  V.describeEffect = describeEffect;
  V.showScreen = showScreen;
  V.logLine = logLine;
  V.syncEngineLog = syncEngineLog;
  V.autoNoteText = autoNoteText;
  V.cardEl = cardEl;
  V.miniCard = miniCard;
  V.leaderCardName = leaderCardName;
  V.leaderArtUrl = leaderArtUrl;
  V.patternsForCard = patternsForCard;
  V.cardCounts = cardCounts;
  V.effectInfoFor = effectInfoFor;
})();
