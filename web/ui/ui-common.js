// アワセリア 画面（DOM担当）。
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

  // 効果ジャンルのバッジ（UI再設計3 仕様4項）。系統（system）ごとに
  // 1文字の記号と色で区別する。表示するのは「そのモードで実際に効果が
  // 有効なカード」だけ（G.cardEffectFor がモード解決済みの効果を返すので、
  // それが null のカード＝シンプル版で効果なし等には付けない）。
  var GENRE_BADGES = {
    draw:     { mark: '引', label: 'ドロー' },
    acquire:  { mark: '獲', label: '選んで獲得' },
    info:     { mark: '情', label: '情報' },
    defense:  { mark: '盾', label: '防御' },
    disrupt:  { mark: '妨', label: '妨害' },
    exchange: { mark: '換', label: '交換・整理' },
    recover:  { mark: '回', label: '回収' },
    points:   { mark: '点', label: '点数' }
  };
  // 試作バリアント（効果再設計）の系統バッジ。再設計テーブル
  // （src/data/deck1-simple-redesign.js）の family を、バッジの記号・
  // 名称・色へ対応づける。再設計マッチ（state.config.simpleFx ===
  // 'redesign'）でのみ使われ、通常マッチの表示には一切影響しない。
  var REDESIGN_BADGES = {
    draw:     { mark: '引', label: '増加',   color: SYSTEM_COLORS.draw },
    search:   { mark: '探', label: '探索',   color: SYSTEM_COLORS.acquire },
    exchange: { mark: '換', label: '交換',   color: SYSTEM_COLORS.exchange },
    recover:  { mark: '回', label: '回収',   color: SYSTEM_COLORS.recover },
    defense:  { mark: '盾', label: '防御',   color: SYSTEM_COLORS.defense },
    disrupt:  { mark: '妨', label: '妨害',   color: SYSTEM_COLORS.disrupt }
  };
  // そのマッチが効果再設計の試作マッチなら、カードの再設計エントリ
  // （{family, effect}）を返す。通常マッチでは常に null。
  function redesignEntryFor(st, name) {
    if (!st || !st.config || st.config.simpleFx !== 'redesign') return null;
    var table = window.Agari.simpleRedesign && window.Agari.simpleRedesign[st.config.deckId];
    return (table && table[name]) || null;
  }
  function genreBadgeFor(name) {
    if (!V.session) return null;
    var st = V.session.state;
    if (!G.cardEffectFor(st, name)) return null;
    var re = redesignEntryFor(st, name);
    if (re) {
      var rb = REDESIGN_BADGES[re.family];
      if (rb) return { sys: 'redesign-' + re.family, mark: rb.mark, label: rb.label, color: rb.color };
    }
    var def = st.deckData.cardEffects[name];
    var sys = def && def.system;
    var g = sys && GENRE_BADGES[sys];
    if (!g) return null;
    return { sys: sys, mark: g.mark, label: g.label, color: SYSTEM_COLORS[sys] };
  }
  function artColor(name) {
    if (!V.session) return '#9aa5ad';
    var def = V.session.state.deckData.cardEffects[name];
    return (def && SYSTEM_COLORS[def.system]) || '#9aa5ad';
  }

  // スペシャルの効果系統（ジャンル）表示（GPT相談2 §3-1・§3-4）。
  // スペシャルは通常カードと別体系のデータ（src/data/specials.js の
  // system）を持つため、専用の表で引く。色はカード効果の系統色と
  // 意味を揃え（引く＝橙、防御＝緑、妨害＝赤、点数＝金…）、スペシャル
  // 専用系統（探索・逆転・万能）だけを追加色で区別する。
  var SPECIAL_GENRES = {
    draw:     { mark: '引', label: 'ドロー', color: '#d98a2b' },
    search:   { mark: '探', label: '探索',   color: '#3f7fb8' },
    defense:  { mark: '盾', label: '防御',   color: '#3d9c78' },
    disrupt:  { mark: '妨', label: '妨害',   color: '#c6503c' },
    comeback: { mark: '逆', label: '逆転',   color: '#b04a6a' },
    points:   { mark: '点', label: '点数',   color: '#c2a437' },
    wild:     { mark: '万', label: '万能',   color: '#7a4fd0' },
    info:     { mark: '情', label: '情報',   color: '#6f5fc0' },
    recover:  { mark: '回', label: '回収',   color: '#5da24a' },
    other:    { mark: '他', label: 'その他', color: '#8a7f63' }
  };
  function specialGenreFor(def) {
    var g = def && SPECIAL_GENRES[def.system];
    return g ? { sys: def.system, mark: g.mark, label: g.label, color: g.color }
             : { sys: 'other', mark: '他', label: 'その他', color: '#8a7f63' };
  }

  // スペシャルカードの部品（GPT相談2 §3-1：効果文チップ形式を廃止し、
  // 専用スロットに置かれた「実カード」として扱う）。紫・金系の専用枠に
  // ジャンル共通の仮絵（系統色の絵面＋系統の1文字）を持ち、名前と
  // 効果文をカード面に載せる。状態は opts で渡す：
  //   used   … 使用済み（暗転＋「使用済み」スタンプ）
  //   usable … 今使える（金の縁＋弱い光。棚でのみ意味を持つ）
  //   large  … 発動演出バナー用の拡大版
  //   tag    … 'button'（棚用。既定）／'div'（演出表示用）
  // クラス名 special-chip は高さ帯別圧縮（components.css）が対象に
  // しているため、カード化後も併記して寸法設計を引き継ぐ。
  function specialCardEl(def, opts) {
    opts = opts || {};
    var genre = specialGenreFor(def);
    var root = h(opts.tag === 'div' ? 'div' : 'button',
      'special-chip special-card' +
      (opts.used ? ' used' : '') +
      (opts.usable ? ' usable' : ' plain') +
      (opts.large ? ' sp-large' : ''));
    if (opts.tag !== 'div') root.type = 'button';
    var art = h('span', 'sp-art');
    art.style.setProperty('--spc', genre.color);
    art.appendChild(h('span', 'sp-art-mark', genre.mark));
    root.appendChild(art);
    var main = h('span', 'sp-main');
    main.appendChild(h('span', 'sp-name', def ? def.name : (opts.fallbackName || '')));
    // 拡大表示（詳細・発動バナー）では、効果文に「効果」の見出しラベルを
    // 付けてカード面の体裁にする（手札カード詳細の見出し構成に揃える）
    if (opts.large) main.appendChild(h('span', 'sp-desc-label', '効果'));
    main.appendChild(h('span', 'sp-desc', describeEffect(def ? def.effect : null)));
    root.appendChild(main);
    var genreTag = h('span', 'sp-genre-tag', genre.label);
    genreTag.style.color = genre.color;
    root.appendChild(genreTag);
    if (opts.used) root.appendChild(h('span', 'sp-used-stamp', '使用済み'));
    root.title = (def ? def.name : '') + '（' + genre.label + '）';
    return root;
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
  V.effectDenyId = null;   // 効果モードでタップされたが使えないカード（理由をドックに出す。UI-H01）
  V.explorePickId = null;  // 汎用探索モードで消費候補に持ち上げ中のカード（試作ビルドのみ）
  V.exploreDenyId = null;  // 汎用探索モードでタップされたが使えないカード（理由をドックに出す）
  V.inspectId = null;      // 通常時に持ち上げて確認中のカード（表示専用）
  V.animEnabled = true;    // カード移動演出のオン/オフ（設定画面のトグル。第2次仕様6-7）
  V.detail = null;         // 詳細パネルの表示対象 {kind:'card',name,owner,instanceId} | {kind:'special',id}
  V.detailHover = false;   // 詳細がホバー由来か（タップで固定したものはホバー解除で閉じない）
  V.fxBefore = null;       // 演出用：アクション実行前のゾーンスナップショット
  V.fxHint = null;         // 演出用：直前アクションの手がかり {actor, type, choice}
  V.dragState = null;      // ドラッグ中の情報 {id, pointerId, startX, startY, active, ghost, area}（P1：document リスナー＋固定レイヤー方式）
  V.suppressClickUntil = 0; // ドラッグ直後のクリック抑止（時刻）
  V.cpuPlayback = null;    // CPUターンの段階再生の管理オブジェクト（正本は ui-battle の cpuJob）
  V.cpuFastForward = false; // CPU再生の早送りフラグ（画面タップで立つ）
  V.modalOpen = false;     // 質問モーダル表示中か（V.busy の導出に使う）
  V.pauseMenuOpen = false; // 一時停止シート（対戦メニュー）を開いているか
  V.cpuTurnDeferred = false; // CPUターン開始待ちの間にメニューが開かれ、開始を先送りしたか
  V.wasDeclarable = false; // 宣言可能への遷移検出（カットインバナー用）
  V.declarePulse = false;  // 宣言ボタン発光パルスの対象かどうか

  // ===== 端末に保存する設定（UI再設計3 仕様1・2・5項） =====
  // localStorage の 'agariUiSettings.v1' に保存する。保存できない環境
  // （プライベートモード等）ではメモリ上の値だけで続行する。
  var SETTINGS_KEY = 'agariUiSettings.v1';
  V.settings = {
    skipConfirm: false,   // 確認を省略（宣言・スペシャル・効果の2段階確認をしない）
    animation: true,      // カード移動演出（旧トグル。fxSpeed への移行元として残す）
    fxSpeed: null,        // 演出速度：'normal' | 'fast' | 'minimal'（再構築 rev.2 §8 の新設設定）
    volume: 0.8,          // 音量 0..1
    muted: false,         // ミュート
    choiceDraw: true,     // 選択ドロー（対戦設定の初期値として保持）
    // 対戦設定の選択保持（2026-12-24 軽微欠陥の修正）：デッキとモード等は
    // メモリ上の V.selectedDeck とラジオの初期値でしか保持されておらず、
    // 再読み込み（や、ホームに戻って設定画面を開き直す導線）で初期値の
    // ランダム／シンプル版に戻って見えた。既存の設定保存に相乗りさせ、
    // 起動時に復元する。
    deckId: 'random',     // 対戦設定で選んだデッキ（'random' または deckId）
    mode: 'simple',       // 'simple' | 'advanced'
    cpuLevel: 'normal',   // 'weak' | 'normal' | 'strong'
    length: 'standard'    // 'quick' | 'short' | 'standard'
  };
  (function loadSettings() {
    try {
      var raw = window.localStorage && window.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      Object.keys(V.settings).forEach(function (k) {
        if (saved && saved[k] != null) V.settings[k] = saved[k];
      });
    } catch (e) { /* 保存値が壊れていたら既定値で続行 */ }
  })();
  // 保存済みのデッキ選択を V.selectedDeck へ復元する（ui-setup の
  // buildDeckCards がこの値を初期選択として描く）。未知の値は既定に倒す
  if (V.settings.deckId !== 'random' &&
      !(window.Agari && window.Agari.decks && window.Agari.decks[V.settings.deckId])) {
    V.settings.deckId = 'random';
  }
  V.selectedDeck = V.settings.deckId;
  // 演出速度の確定（再構築 rev.2 §8）：保存値があればそれを使い、
  // 無ければ旧トグル（animation=false → 最小限）から移行する。
  // 端末の reduced-motion が有効で保存値が無い場合は「最小限」を既定にする。
  (function initFxSpeed() {
    if (V.settings.fxSpeed !== 'normal' && V.settings.fxSpeed !== 'fast' &&
        V.settings.fxSpeed !== 'minimal') {
      if (V.settings.animation === false) {
        V.settings.fxSpeed = 'minimal';
      } else if (window.matchMedia &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        V.settings.fxSpeed = 'minimal';
      } else {
        V.settings.fxSpeed = 'normal';
      }
    }
    V.animEnabled = V.settings.fxSpeed !== 'minimal';
  })();
  // 演出の時間倍率（高速=0.5倍）。最小限では fxEnabled() 自体が false になる
  function fxFactor() {
    return V.settings.fxSpeed === 'fast' ? 0.5 : 1;
  }
  V.fxFactor = fxFactor;
  function saveSettings() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(V.settings));
      }
    } catch (e) { /* 保存できなくても動作は続ける */ }
    if (window.AgariSound) {
      window.AgariSound.setVolume(V.settings.volume);
      window.AgariSound.setMuted(V.settings.muted);
    }
  }
  V.saveSettings = saveSettings;

  var ALL_SCREENS = ['screen-title', 'screen-home', 'screen-howto',
    'screen-settings', 'screen-setup', 'screen-specials', 'screen-game'];
  function showScreen(id) {
    ALL_SCREENS.forEach(function (s) {
      var node = el(s);
      if (node) node.hidden = s !== id;
    });
    document.body.setAttribute('data-screen', id);
    // BGM：タイトル／メニュー系は bgm-title、対戦中は bgm-battle
    if (window.AgariSound) {
      window.AgariSound.bgm(id === 'screen-game' ? 'bgm-battle' : 'bgm-title');
    }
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
      // ネイティブの画像ドラッグ／長押しコールアウトがポインタ操作を
      // 奪わないようにする（P1/F-01・調査A-2）
      img.draggable = false;
      art.appendChild(img);
    } else {
      art.appendChild(h('span', 'art-initial', name.charAt(0)));
    }
    d.appendChild(art);
    d.appendChild(h('div', 'card-name', name));
    // 効果ジャンルバッジ（UI再設計3 仕様4項）：opts.badge === false の
    // ときだけ付けない。既定では、そのモードで効果が有効なカードに付く
    if (opts.badge !== false) {
      var badge = genreBadgeFor(name);
      if (badge) {
        var bEl = h('span', 'genre-badge', badge.mark);
        bEl.style.background = badge.color;
        bEl.title = '効果：' + badge.label;
        bEl.setAttribute('aria-label', '効果ジャンル：' + badge.label);
        d.appendChild(bEl);
      }
    }
    if (opts.note) d.appendChild(h('div', 'card-note', opts.note));
    if (opts.spent) d.classList.add('spent');
    if (opts.selected) d.classList.add('selected');
    if (opts.extraClass) {
      opts.extraClass.split(' ').forEach(function (c) { if (c) d.classList.add(c); });
    }
    if (opts.dataIid != null) d.setAttribute('data-iid', String(opts.dataIid));
    if (opts.onClick) {
      d.classList.add('clickable');
      d.addEventListener('click', function (ev) {
        // ドラッグ直後のクリックはドラッグの余波として捨てる
        if (Date.now() < V.suppressClickUntil) return;
        opts.onClick(ev);
      });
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
          V.showCardDetail(opts.infoName, {
            owner: opts.infoOwner != null ? opts.infoOwner : 0,
            instanceId: opts.infoInstanceId != null ? opts.infoInstanceId : null
          });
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

  // 枚数の所在内訳（第2次仕様7-1、UI-H03で分類を是正）。
  // 物理インスタンス単位で、重複しない4分類に振り分ける：
  //   hand      … 自分の手札にある分
  //   discard   … 捨て札にある使用可能な分（消費済みは除く）
  //   completed … 公開済みの消費済み分（捨て札にある消費済み、および
  //               両者の完成記録 rec.cardIds に載っている消費済み）
  //   unknown   … 所在不明（上記のどれでもない分。相手の手札・山札など）
  // 旧実装は「捨て札の全数」と「完成に使われた分」を別々に数えていたため、
  // 完成に使ったカード（同一インスタンスが捨て札にも完成記録にも存在する）
  // を二重に差し引き、所在不明がその分だけ少なく出ていた。
  // 優先順位は hand → discard（使用可能）→ completed（公開済みの消費済み）
  // → unknown。消費済みでも自分の手札に戻ってきた分は hand に数える
  // （所在としては手札が事実。消費済みかどうかは詳細の注記で別途示す）。
  // 相手の手札の中身は unknown の数に混ざるだけで漏らさない。
  function cardCounts(st, name) {
    var total = 0, hand = 0, discard = 0, completed = 0, unknown = 0;
    var handSet = {}, discardSet = {}, completedSet = {};
    st.players[0].hand.forEach(function (id) { handSet[id] = true; });
    st.discardPile.forEach(function (id) { discardSet[id] = true; });
    st.players.forEach(function (pl) {
      pl.completed.forEach(function (rec) {
        rec.cardIds.forEach(function (id) { completedSet[id] = true; });
      });
    });
    Object.keys(st.cards).forEach(function (id) {
      if (st.cards[id] !== name) return;
      total++;
      var spent = G.isSpentInstance(st, id);
      if (handSet[id]) hand++;
      else if (discardSet[id] && !spent) discard++;
      else if (spent && (discardSet[id] || completedSet[id])) completed++;
      else unknown++;
    });
    return {
      total: total, hand: hand, discard: discard, completed: completed,
      unknown: unknown
    };
  }

  // 手札ラックの段数とカード実寸（第2次仕様 第5項、UI-H05で実幅基準化）。
  // avail はラックの実利用可能幅（内寸）。戻り値 { rows:[段ごとの枚数],
  // cardW, cardH }。renderHand がこの結果どおりに並べる。
  // - 狭い画面（スマホ等）：7枚以下は1段（最大74×104）、8枚以上は2段
  //   （最大50×70）。従来どおり。
  // - 広い画面：標準寸法66×92で1段に収まる場合だけ1段。収まらない幅では
  //   2段にする（UI-H05：従来は画面幅980px超で常に66px固定・1段だったため、
  //   ラック幅が 66×14＋間隔39＝963px に足りないノートPC幅ではみ出していた。
  //   広い画面の利用可能幅は QA 検算どおり「画面幅−432px」が目安）。
  // - 上限超過時（overLimit。捨て札選択中など）：2段の寸法は上限時と
  //   同じ計算だが、内容高が G 区画 156px に対して余白 2px しかなく、
  //   実ブラウザでは2段目の名前帯が画面下端に張り付いて見切れた
  //   （再QA 実描画指摘）。超過時のみカードを 46×64 上限に圧縮し、
  //   内容高 142px（余白14px）を確保する。上限以下（n≦上限）の
  //   寸法は設計どおり一切変えない。
  function rackLayout(avail, n, wide, overLimit) {
    var GAP = 3;
    if (n <= 0) {
      return wide ? { rows: [0], cardW: 66, cardH: 92 }
                  : { rows: [0], cardW: 74, cardH: 104 };
    }
    if (wide) {
      var need = 66 * n + GAP * (n - 1);
      if (need <= avail) return { rows: [n], cardW: 66, cardH: 92 };
      var prW = Math.ceil(n / 2);
      // 2段時はスマホ時と同じ最大寸法（50×70）に留める（再構築 rev.2
      // §6-8「カードの最大寸法はスマホ時と同じに留める」）。66px の
      // まま2段にすると 92×2＋段間が G 区画（156px）を超え、2段目の
      // 名前帯が画面下端で見切れる（再QA 実描画指摘）
      var wW = Math.min(50, Math.floor((avail - GAP * (prW - 1)) / prW));
      if (overLimit) wW = Math.min(wW, 46);
      return { rows: [prW, n - prW], cardW: wW, cardH: Math.round(wW * 1.4) };
    }
    if (n <= 7) {
      // 1段モード＝重なりファン（再構築 rev.2 §6-8）：カードは固定
      // 74×104px で、見える帯の幅（ピッチ）がタップ幅になる。
      // pitch = clamp(44, floor((avail−74)/(n−1)), 74)。n=1 は単独中央。
      var pitch = n <= 1 ? 74
        : Math.max(44, Math.min(74, Math.floor((avail - 74) / (n - 1))));
      return { rows: [n], cardW: 74, cardH: 104, fan: true, pitch: pitch };
    }
    var pr = Math.ceil(n / 2);
    var w2 = Math.min(50, Math.floor((avail - GAP * (pr - 1)) / pr));
    if (overLimit) w2 = Math.min(w2, 46);
    return { rows: [pr, n - pr], cardW: w2, cardH: Math.round(w2 * 1.4) };
  }

  // モード解決済みの効果情報（第2次仕様7-1・S-08）。
  // resolved はエンジンの cardEffectFor（モード解決済み）そのもの。
  // simpleNote はシンプル版での置き換え／無効の明示文。
  function effectInfoFor(st, name) {
    var def = st.deckData.cardEffects[name] || null;
    var resolved = G.cardEffectFor(st, name);
    var simpleNote = '';
    var re = redesignEntryFor(st, name);
    if (re) {
      // 効果再設計（正式採用仕様で本線化済み）：シンプル版の効果は
      // 再設計テーブルが正本。通常のシンプル版向け注記（「効果なし」
      // 等）は実態と食い違うため、再設計マッチではこちらに差し替える。
      var rb = REDESIGN_BADGES[re.family];
      simpleNote = 'シンプル版の効果は再設計版です（系統：' +
        (rb ? rb.label : re.family) + '）';
    } else if (st.config.mode === 'simple' && def) {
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
  V.specialGenreFor = specialGenreFor;
  V.specialCardEl = specialCardEl;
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
  V.rackLayout = rackLayout;
  V.effectInfoFor = effectInfoFor;
  V.genreBadgeFor = genreBadgeFor;
  V.GENRE_BADGES = GENRE_BADGES;
  V.redesignEntryFor = redesignEntryFor;
  V.REDESIGN_BADGES = REDESIGN_BADGES;
})();
