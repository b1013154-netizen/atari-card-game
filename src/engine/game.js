// ルールエンジン（UIから分離した純粋なゲームロジック）。
// 仕様の正本：docs/spec-v3-two-modes.md（第2項 共通の土台／第3項 レビュー総意の直し／
// 第4項 モード差／第5項 実装への影響）、docs/scoring-v3-final.md（得点表・ボーナス）。
// 状態遷移は「アクションの適用」としてのみ行う（仕様v1 第10項の分離設計）。
// 乱数はシード管理（state.rng）で、同じ初期状態＋同じアクション列＋同じ選択列からは同じ結果になる。
//
// アクション：
//   { type:'draw', choice:'deck'|'mixed' }   … ドローフェイズ。mixed は選択ドローON時の
//                                               「山札1枚＋捨て札の一番上1枚」。OFF時は mixed を受け付けない。
//   { type:'declare', patternId, cardIds }   … 完成宣言（1ターン1回＋早送り等の追加分まで）
//   { type:'cardEffect', cardId }            … カード効果の発動（手札1枚を捨てて即解決）
//   { type:'special', specialId }            … スペシャル使用（専用枠、対戦中各1回）
//   { type:'endTurn', discards:[cardId] }    … 手札整理つきターン終了
// 効果解決中の選択（どれを取る／どれを捨てる等）は decide(playerIndex, query) コールバックで受ける。
// query.kind: pickFromTop / discardFromHand / pickFromDiscard / victimDiscard / giveCard /
//             searchPick / declareName / returnToBottom / copyTarget / pickOpponentPattern
// decide が無い場合はエンジン内乱数でランダムに選ぶ（テスト・CPUの既定動作）。
(function (root) {
  'use strict';

  var R = root.Agari.rng;
  var HAND_LIMIT = 14;
  var SHIELD_LIMIT = 3;

  // ===== ModeConfig（spec-v3 第5項）=====
  // モード差はこの設定オブジェクトで吸収する。選択ドローはモードではなくプレイヤー設定。
  var MODES = {
    simple: {
      cardEffectScope: 'light',     // シンプル版＝軽い効果のみ（対象はデータ側の simple フィールド）
      effectFrames: 'separate',     // 完成宣言・スペシャル・カード効果は別枠（spec-v3 #13）
      specialPool: 'simple',        // 候補10種からランダム配布（spec-v3 第4-3項）
      scoreDisplay: 'list',         // デッキ別得点表を一覧表示（表示のみの差。数値は共通）
      handLimit: 16                 // 手札上限（UI再設計3 仕様6項：実測で上限起因の
                                    // 強制捨てが主因と出たため、シンプル版のみ14→16）
    },
    advanced: {
      cardEffectScope: 'all',       // 全251枚が有効
      effectFrames: 'combined',     // スペシャル＋カード効果で合計1回まで（spec-v3 #13）
      specialPool: 'all',           // 候補から自選5枚
      scoreDisplay: 'perPattern',
      handLimit: 14                 // 手札上限（従来通り）
    }
  };

  // そのマッチの手札上限（モードで決まる。UI再設計3 仕様6項）。
  // HAND_LIMIT は上級版／既定値として残し、判定は必ずこちらを通す。
  function handLimitOf(state) {
    var mc = state && state.config && state.config.modeConfig;
    return (mc && mc.handLimit) || HAND_LIMIT;
  }

  // ラウンド数（spec-v3 第4-1項）。デッキ6のみ専用数値。
  function roundsFor(mode, length, deckId) {
    var heavy = deckId === 'deck6';
    if (mode === 'simple') {
      if (heavy) return length === 'short' ? 1 : 2;
      if (length === 'quick') return 1;
      return length === 'short' ? 2 : 3;
    }
    if (heavy) return length === 'short' ? 2 : 3;
    return length === 'short' ? 3 : 5;
  }

  function log(state, msg) {
    state.log.push({ turnSeq: state.turnSeq, round: state.round, msg: msg });
  }

  function opponentOf(p) { return 1 - p; }

  // ルール違反（想定された不正操作）とプログラム障害を区別するための例外（M-06）。
  // ルール違反は ruleError で投げ、データ不整合・未知の効果種別などの障害は
  // 通常の Error のままにする。呼び出し側は isRuleViolation で判別できる。
  function ruleError(msg) {
    var e = new Error(msg);
    e.name = 'RuleError';
    e.ruleViolation = true;
    return e;
  }

  function isRuleViolation(e) {
    return !!e && e.ruleViolation === true;
  }

  // 端数処理（改訂3 Q-08）：割合計算は、その計算をした時点で小数点以下を切り捨てる。
  // 10点単位への切り捨て（旧 floor10）は改訂3に反するため廃止（R-02）。

  // ===== マッチ生成 =====
  // config: { mode:'simple'|'advanced', choiceDraw:bool（既定true）, length:'quick'|'short'|'standard',
  //           deckId:'deck1', seed:number }
  // スペシャルは開始APIでは指定できない（常に候補プールからランダム配布。H-03）。
  // 上級版の自選は setup フェイズ専用の chooseSpecials で行う（R-04）。
  // 任意ラウンド数は製品機能にしない（Q-17）。自由設定はテスト専用API
  // createMatchForTest に分離した（R-09）。
  function createMatch(config) {
    config = config || {};
    if (config.rounds != null) {
      throw ruleError('createMatch: rounds is not a product option; use length ' +
        '(custom rounds are test-only: createMatchForTest)');
    }
    // 得点構造の差し替えは試作バリアント専用（恒久組み込みではない。
    // market-proto-spec.md 参照）。製品用APIからは指定できない。
    if (config.scoring != null) {
      throw ruleError('createMatch: scoring is a prototype-only option; ' +
        'use createMatchForTest');
    }
    // 全部入り（シンプル版効果の再設計・公開市場・汎用探索）は、正式採用仕様
    // （simple-full-adoption-spec.md）によりまずデッキ1・シンプル版の標準ルール
    // として製品化し、2026-12-24 の全デッキ展開（all-decks-redesign-spec.md、
    // レビュー条件つき承認済み）で全デッキへ広げた。製品用APIの受け付け範囲：
    // - simpleFx='redesign'：シンプル版のみ・全デッキ（再設計テーブルは
    //   デッキごとのファイルが正本。上級版の効果は従来のフル効果のまま
    //   であり、再設計テーブルは上級版に適用しない）。
    // - market／explore：全デッキ・両モード。
    // 範囲外の指定（上級版での simpleFx、未知の simpleFx 値）は従来どおり
    // エラーにする。個別の ON/OFF は設定画面の扱いであり、API は指定された
    // 設定をそのまま受ける（未指定＝従来ルール）。
    if (config.simpleFx != null) {
      var pMode = config.mode || 'simple';
      if (pMode !== 'simple') {
        throw ruleError('createMatch: simpleFx is a product option ' +
          'for simple mode only');
      }
      if (config.simpleFx !== 'redesign') {
        throw ruleError('createMatch: unknown simpleFx ' + config.simpleFx);
      }
    }
    // 正式採用仕様の設計検証用変種（simple-full-adoption-spec.md）も試作専用
    if (config.fxVariant != null || config.initialHand != null) {
      throw ruleError('createMatch: fxVariant/initialHand are prototype-only options; ' +
        'use createMatchForTest');
    }
    return buildMatch(config, false);
  }

  // テスト専用API：任意ラウンド数（1〜10）を許可する。製品UIからは呼ばない。
  function createMatchForTest(config) {
    return buildMatch(config || {}, true);
  }

  function buildMatch(config, allowCustomRounds) {
    var deckData = root.Agari.decks[config.deckId || 'deck1'];
    if (!deckData) throw new Error('unknown deck: ' + config.deckId);
    var mode = config.mode || 'simple';
    var modeConfig = MODES[mode];
    if (!modeConfig) throw new Error('unknown mode: ' + mode);
    if (config.specials != null) {
      throw ruleError('createMatch: specials cannot be specified here; use setSpecials');
    }
    // 再設計テーブルの未ロード・未知の指定は静かに無効化せずエラーにする
    // （測定条件の取り違えを防ぐため）。製品化後は createMatch 経由の指定にも
    // 同じ検証を適用する（モード範囲の制限は createMatch 側で行う）。
    if (config.simpleFx != null) {
      if (config.simpleFx !== 'redesign') {
        throw ruleError('createMatch: unknown simpleFx ' + config.simpleFx);
      }
      if (!root.Agari.simpleRedesign || !root.Agari.simpleRedesign[deckData.id]) {
        throw new Error('createMatch: simpleFx redesign table not loaded for ' + deckData.id);
      }
    }
    // 変種テーブル（simple-full-adoption-spec.md の設計検証用）：fxVariant は
    // simpleFx='redesign' とセットでのみ有効。未知のキーはエラーにする
    if (allowCustomRounds && config.fxVariant != null) {
      if (config.simpleFx !== 'redesign') {
        throw ruleError('createMatchForTest: fxVariant requires simpleFx redesign');
      }
      if (!root.Agari.simpleRedesignVariants || !root.Agari.simpleRedesignVariants[config.fxVariant]) {
        throw new Error('createMatchForTest: unknown fxVariant ' + config.fxVariant);
      }
    }
    if (allowCustomRounds && config.initialHand != null) {
      if (!Number.isInteger(config.initialHand) || config.initialHand < 1 || config.initialHand > 14) {
        throw ruleError('createMatchForTest: invalid initialHand ' + config.initialHand);
      }
    }
    // 入力検証（M-05）：不正なラウンド数と、モード／デッキ別に無効な試合長を拒否する
    var rounds;
    if (allowCustomRounds && config.rounds != null) {
      if (!Number.isInteger(config.rounds) || config.rounds < 1 || config.rounds > 10) {
        throw ruleError('createMatchForTest: invalid rounds ' + config.rounds);
      }
      rounds = config.rounds;
    } else {
      var length = config.length || 'standard';
      if (['quick', 'short', 'standard'].indexOf(length) < 0) {
        throw ruleError('createMatch: unknown length ' + length);
      }
      // クイックはシンプル版・通常デッキ専用（spec-v3 第4-1項に上級版とデッキ6の数値はない）
      if (length === 'quick' && (mode !== 'simple' || deckData.id === 'deck6')) {
        throw ruleError('createMatch: quick is not available for mode=' + mode + ' deck=' + deckData.id);
      }
      rounds = roundsFor(mode, length, deckData.id);
    }

    var state = {
      version: 1,
      config: {
        mode: mode,
        modeConfig: modeConfig,
        choiceDraw: config.choiceDraw !== false, // プレイヤー設定フラグ（既定ON。spec-v3 #28）
        roundsTotal: rounds,
        deckId: deckData.id,
        // 公開市場（market-proto-spec.md）：market=true で公開市場を有効化。
        // scoring={agariBonus, midRate} の得点構造の差し替えは試作バリアント
        // 専用（createMatchForTest でのみ指定可）のまま。
        // 2026-12-24 の製品化（simple-full-adoption-spec.md／ui-rebuild-design.md
        // §6-10）でデッキ1・シンプル版の製品オプションになり、同日の全デッキ
        // 展開（all-decks-redesign-spec.md）で全デッキ・両モードへ広げた。
        market: !!config.market,
        scoring: allowCustomRounds && config.scoring ? config.scoring : null,
        // シンプル版効果の再設計と汎用探索（simple-effects-redesign-spec.md）：
        // simpleFx='redesign' でシンプル版のカード効果を再設計テーブル
        // （src/data/deckN-simple-redesign.js。デッキごとのファイルが正本）
        // に差し替え、explore=true で汎用探索アクションを有効化する。
        // simpleFx はシンプル版のみ、explore は両モードで、createMatch から
        // 指定できる製品オプション（全デッキ展開済み）。未指定時は現行
        // ルールと完全に同一の挙動。
        simpleFx: config.simpleFx ? config.simpleFx : null,
        explore: !!config.explore,
        // 設計検証用変種（simple-full-adoption-spec.md）：fxVariant は再設計
        // テーブルの変種キー、initialHand は初期手札の上書き。どちらも
        // createMatchForTest 専用で、未指定時は従来どおりの挙動。
        fxVariant: allowCustomRounds && config.fxVariant ? config.fxVariant : null,
        initialHand: allowCustomRounds && config.initialHand ? config.initialHand : null
      },
      deckData: deckData,
      rng: R.createRng(config.seed == null ? 1 : config.seed),
      round: 1,
      firstPlayer: 0,
      current: 0,
      phase: 'draw', // draw -> action -> roundEnd / matchEnd
      turnSeq: 0,
      deck: [],
      discardPile: [],
      market: [],        // 公開市場のインスタンスID（市場有効時のみ使用）
      marketHistory: [], // 市場の取得履歴 {player, name}（公開情報）
      cards: {},          // instanceId -> カード名
      spentInstances: {}, // このラウンドに完成・効果へ使用済みのインスタンス（ラウンド全体で管理。R-01/Q-16）
      instanceSeq: 0,
      totalInstances: 0,  // コピー機で増えた分も含む総数（不変条件チェック用）
      reshuffled: false,
      extraReshuffleAvailable: false,
      extraReshuffleUsed: false,
      pendingFlow: false,
      pendingDrawDelta: [0, 0],
      players: [newPlayer(), newPlayer()],
      turnState: null,
      scores: [0, 0],
      agariCounts: [0, 0],
      lastSpecialUsedBy: [null, null],
      roundResult: null,
      matchResult: null,
      log: []
    };

    dealSpecials(state);
    // 開始順序（Q-22／R-04）：デッキ決定 → スペシャル選択・確定 → 初期手札配布 → 対戦開始。
    // createMatch の責務は「デッキ決定と setup 状態の生成」までで、初期手札は
    // まだ配らない。上級版の自選は setup フェイズの chooseSpecials で行い、
    // startMatch でスペシャルを確定して第1ラウンドの生成と配札を行う。
    state.phase = 'setup';
    return state;
  }

  // 対戦開始（Q-22／R-04）：スペシャルを確定し、第1ラウンドを生成して
  // 初期手札を配る。setup フェイズでのみ呼べる。
  function startMatch(state) {
    if (state.phase !== 'setup') throw ruleError('startMatch: match already started');
    startRound(state);
    log(state, '対戦開始');
    return state;
  }

  function newPlayer() {
    return {
      hand: [],
      completed: [],       // { patternId, cardIds, baseScore, addBonus, halved }
      // 使用済みインスタンスの正本は state.spentInstances（ラウンド全体。R-01）。
      // 以下2つは「誰が使ったか」のプレイヤー別記録として併せて保持する。
      effectUsedIds: [],   // このプレイヤーがカード効果で使ったインスタンス（H-02）
      completedCardIds: [],// このプレイヤーが完成へ充当したインスタンス
      shields: [],         // { temporary:bool, setTurnSeq:number }
      specials: [],        // { id, used }
      roundCardPoints: 0,  // カード効果「点数」の累計
      nextDrawBonus: 0,
      blockSpecialNextTurn: false,
      barrier: null,       // { setTurnSeq }
      flags: {},           // ラウンド中持続するスペシャル等のフラグ
      knowledge: []        // 情報系で得た情報（ラウンド中再確認できる。spec-v3 #23）
    };
  }

  // モードの候補プール（allowedIds の元）
  function specialPoolFor(state) {
    return state.config.modeConfig.specialPool === 'simple'
      ? root.Agari.specials.simplePool
      : root.Agari.specials.all;
  }

  // スペシャル配布の検証（H-03）：ちょうど5枚・重複なし・すべて候補プール内であること
  function validateSpecialSelection(ids, pool) {
    if (!Array.isArray(ids)) throw ruleError('specials: not an array');
    if (ids.length !== 5) throw ruleError('specials: expected 5 cards, got ' + ids.length);
    var allowed = {};
    pool.forEach(function (s) { allowed[s.id] = true; });
    var seen = {};
    ids.forEach(function (id) {
      if (seen[id]) throw ruleError('specials: duplicate ' + id);
      if (!allowed[id]) throw ruleError('specials: ' + id + ' is not in the mode pool');
      seen[id] = true;
    });
    return ids;
  }

  // 通常配布：候補プールからランダムに5枚。配る前に検証を通す（H-03）
  function dealSpecials(state) {
    var pool = specialPoolFor(state);
    var poolIds = pool.map(function (s) { return s.id; });
    for (var p = 0; p < 2; p++) {
      var ids = validateSpecialSelection(R.shuffle(state.rng, poolIds).slice(0, 5), pool);
      state.players[p].specials = ids.map(function (id) { return { id: id, used: false }; });
    }
  }

  // 製品API：上級版のスペシャル自選（R-04）。
  // setup フェイズの間だけ呼べる。シンプル版はランダム配布のみで自選は不可
  // （開始後の選び直しも setup が閉じるため不可）。
  function chooseSpecials(state, playerIndex, ids) {
    if (state.config.mode !== 'advanced') {
      throw ruleError('chooseSpecials: simple mode deals specials randomly');
    }
    if (state.phase !== 'setup') {
      throw ruleError('chooseSpecials: only allowed during the setup phase');
    }
    var checked = validateSpecialSelection(ids, specialPoolFor(state));
    state.players[playerIndex].specials = checked.map(function (id) { return { id: id, used: false }; });
  }

  // テスト専用API：スペシャルの強制配布（H-03で開始APIから分離。R-04で位置づけを明示）。
  // 製品UIからは呼ばない。上級版の自選は chooseSpecials（setup フェイズのみ）を使う。
  // provided: { 0:[id...], 1:[id...] }（片方だけでもよい）。
  // 検証は両方分を先に行い、不正なら例外を投げて状態を変えない。
  // 使用済みスペシャルがあるマッチでは呼べない（使用状態の巻き戻し防止）。
  function setSpecials(state, provided) {
    var usedAny = state.players.some(function (pl) {
      return pl.specials.some(function (s) { return s.used; });
    });
    if (usedAny) throw ruleError('setSpecials: specials already in use in this match');
    var pool = specialPoolFor(state);
    var checked = {};
    [0, 1].forEach(function (p) {
      if (provided && provided[p]) checked[p] = validateSpecialSelection(provided[p], pool);
    });
    Object.keys(checked).forEach(function (p) {
      state.players[p].specials = checked[p].map(function (id) { return { id: id, used: false }; });
    });
  }

  // ===== ラウンド開始 =====
  function startRound(state) {
    var deckData = state.deckData;
    state.cards = {}; // 前ラウンドのインスタンス情報を持ち越さない（L-01）
    state.spentInstances = {}; // 使用済み記録はラウンド単位（R-01）
    // 山札構築：通常カード各2枚／共有カード（複数パターンに属するカード）各3枚（spec-v3 第2項）
    var membership = {};
    deckData.patterns.forEach(function (pat) {
      pat.cards.forEach(function (name) { membership[name] = (membership[name] || 0) + 1; });
    });
    var instances = [];
    Object.keys(membership).forEach(function (name) {
      var copies = membership[name] >= 2 ? 3 : 2;
      for (var i = 0; i < copies; i++) {
        var id = 'i' + (++state.instanceSeq);
        state.cards[id] = name;
        instances.push(id);
      }
    });
    state.totalInstances = instances.length;
    state.deck = R.shuffle(state.rng, instances);
    state.discardPile = [];
    state.reshuffled = false;
    state.extraReshuffleAvailable = false;
    state.extraReshuffleUsed = false; // 延長戦の追加リシャッフルは両者合計で1ラウンド1回まで
    state.pendingFlow = false;
    state.pendingDrawDelta = [0, 0];
    state.lastSpecialUsedBy = [null, null];
    state.roundResult = null;

    for (var p = 0; p < 2; p++) {
      var pl = state.players[p];
      pl.hand = [];
      pl.completed = [];
      pl.effectUsedIds = [];
      pl.completedCardIds = [];
      pl.shields = [];
      pl.roundCardPoints = 0;
      pl.nextDrawBonus = 0;
      pl.blockSpecialNextTurn = false;
      pl.barrier = null;
      pl.flags = {};
      pl.knowledge = [];
    }
    // 配札（試作バリアント：config.initialHand 指定時はそちらを優先）
    var initialHand = state.config.initialHand || deckData.initialHand;
    for (var d = 0; d < initialHand; d++) {
      for (var q = 0; q < 2; q++) {
        state.players[q].hand.push(state.deck.pop());
      }
    }
    // 公開市場（試作バリアント）：配札後に山札の上から3枚を公開して場に置く
    state.market = [];
    state.marketHistory = [];
    if (state.config.market) {
      for (var mi = 0; mi < 3 && state.deck.length > 0; mi++) {
        state.market.push(state.deck.pop());
      }
    }
    state.firstPlayer = state.round % 2 === 1 ? 0 : 1; // ラウンドごとに入れ替え、第1ラウンドはプレイヤー先手
    state.current = state.firstPlayer;
    state.phase = 'draw';
    state.turnState = null;
    log(state, 'ラウンド' + state.round + '開始（先手：プレイヤー' + state.firstPlayer + '）');
  }

  function nextRound(state) {
    if (state.phase !== 'roundEnd') throw ruleError('nextRound: not roundEnd');
    state.round++;
    startRound(state);
  }

  // ===== 山札操作 =====
  // 山札が尽きたら捨て札リシャッフル（1ラウンド1回まで）。延長戦が有効なら追加1回。
  // どちらも使えない場合は流れ（pendingFlow）になる。
  function ensureDeck(state) {
    if (state.deck.length > 0) return true;
    if (state.discardPile.length === 0) { state.pendingFlow = true; return false; }
    if (!state.reshuffled) {
      state.reshuffled = true;
    } else if (state.extraReshuffleAvailable) {
      state.extraReshuffleAvailable = false;
      state.extraReshuffleUsed = true; // 追加リシャッフルは両者合計で1ラウンド1回まで
    } else {
      state.pendingFlow = true;
      return false;
    }
    state.deck = R.shuffle(state.rng, state.discardPile);
    state.discardPile = [];
    log(state, '捨て札をリシャッフルして山札に戻した');
    return true;
  }

  // n枚まで引く。実際に引けた枚数を返す。流れになった場合は pendingFlow が立つ。
  function drawCards(state, p, n) {
    var drawn = 0;
    for (var i = 0; i < n; i++) {
      if (!ensureDeck(state)) break;
      state.players[p].hand.push(state.deck.pop());
      drawn++;
    }
    return drawn;
  }

  function topCards(state, n) {
    // 山札の上n枚（引かずに見る）。足りなければある分だけ
    return state.deck.slice(Math.max(0, state.deck.length - n));
  }

  function removeFromDeck(state, instanceId) {
    var idx = state.deck.indexOf(instanceId);
    if (idx >= 0) state.deck.splice(idx, 1);
  }

  function moveHandToDiscard(state, p, instanceId) {
    var hand = state.players[p].hand;
    var idx = hand.indexOf(instanceId);
    if (idx < 0) return false;
    hand.splice(idx, 1);
    state.discardPile.push(instanceId);
    return true;
  }

  function namesOf(state, ids) {
    return ids.map(function (id) { return state.cards[id]; });
  }

  // 使用済みインスタンスの管理（R-01／Q-16）。
  // 完成・効果のどちらに使った物理カードも、そのラウンド中は「消費済み」として
  // ラウンド全体で一元管理する。所有者が変わっても（回収・交換等で相手の手札に
  // 移っても）再利用はできない。全ての判定経路はこの2関数を通すこと。
  function markSpent(state, instanceId) {
    state.spentInstances[instanceId] = true;
  }

  function isSpentInstance(state, instanceId) {
    return !!state.spentInstances[instanceId];
  }

  // ===== 選択コールバック =====
  function defaultDecide(state) {
    return function (player, query) {
      switch (query.kind) {
        case 'pickFromTop':
        case 'pickFromDiscard':
        case 'copyTarget':
          return R.pick(state.rng, query.cards);
        case 'discardFromHand':
        case 'victimDiscard': {
          var hand = state.players[player].hand.slice();
          var out = [];
          for (var i = 0; i < Math.min(query.count, hand.length); i++) {
            var id = R.pick(state.rng, hand);
            hand.splice(hand.indexOf(id), 1);
            out.push(id);
          }
          return out;
        }
        case 'giveCard':
          return R.pick(state.rng, state.players[player].hand);
        case 'returnToBottom':
          return R.pick(state.rng, state.players[player].hand);
        case 'searchPick':
        case 'declareName':
          return R.pick(state.rng, query.candidates);
        case 'pickOpponentPattern':
          return R.pick(state.rng, query.patterns);
        case 'chooseDefense':
          // 既定はシールド優先（カードを失わない受け方）
          return query.options.indexOf('shield') >= 0 ? 'shield' : 'standin';
        default:
          return null;
      }
    };
  }

  // キャンセルを表す例外（Q-21）。decide コールバックがこれを投げると
  // 「プレイヤーが選択をキャンセルした」として扱う。通常の例外（技術的
  // エラー）とは区別し、そちらは従来通り巻き戻しの対象になる。
  function cancelError(msg) {
    var e = new Error(msg || 'cancelled');
    e.name = 'CancelError';
    e.cancel = true;
    return e;
  }

  function isCancelError(e) {
    return !!e && (e.cancel === true || e.name === 'CancelError');
  }

  function ask(state, decide, player, query) {
    var ctx = state._actionCtx;
    // 非公開情報（山札の並び・相手の手札など）を開示するクエリは、発行した
    // 時点で開示済みとする（プレイヤーは候補を見てから判断するため）。
    if (ctx && query.discloses) ctx.disclosed = true;
    var fn = (ctx && ctx.useDefault) ? defaultDecide(state) : (decide || defaultDecide(state));
    try {
      return fn(player, query);
    } catch (e) {
      // 開示後のキャンセルは不可（Q-21／R-03-2）：キャンセルは受け付けず、
      // このアクションの残りの選択は既定の選択で解決して処理を完遂する。
      // 技術的エラー（キャンセル以外）はこの限りではなく、そのまま投げて
      // applyAction の巻き戻しに委ねる。
      if (ctx && ctx.disclosed && isCancelError(e)) {
        ctx.cancelRejected = true;
        ctx.useDefault = true;
        log(state, '情報開示後のためキャンセルは受け付けられなかった');
        return defaultDecide(state)(player, query);
      }
      throw e;
    }
  }

  // 選択コールバックの戻り値の共通検証（H-05）。
  // 配列であること／枚数がちょうど count であること／重複がないこと／
  // すべて候補（candidates）に含まれることを確認し、不正なら例外を投げる。
  // 呼び出し側は「検証 → 状態変更」の順にし、不正な選択では状態を変えないこと。
  function validateSelection(ids, candidates, count) {
    if (!Array.isArray(ids)) throw ruleError('selection: not an array');
    if (ids.length !== count) {
      throw ruleError('selection: expected ' + count + ' card(s), got ' + ids.length);
    }
    var cand = {};
    candidates.forEach(function (id) { cand[id] = true; });
    var seen = {};
    ids.forEach(function (id) {
      if (seen[id]) throw ruleError('selection: duplicate ' + id);
      if (!cand[id]) throw ruleError('selection: ' + id + ' is not a candidate');
      seen[id] = true;
    });
    return ids;
  }

  // 単一選択の共通検証（R-03-1）：1つを指定する全ての処理はこれを通す。
  // 戻り値が候補（candidates）に含まれなければ例外を投げる。不正な選択で
  // 別のカードを自動選択して処理を続けることはしない（例外は applyAction の
  // 巻き戻しで状態復元される）。candidates の要素はインスタンスIDでも
  // カード名でもよい（呼び出し側の候補集合と戻り値の型を一致させること）。
  function validateSingleSelection(id, candidates) {
    if (id == null || candidates.indexOf(id) < 0) {
      throw ruleError('selection: ' + id + ' is not a candidate');
    }
    return id;
  }

  // ===== シールド／結界 =====
  function addShields(state, p, n, temporary) {
    var pl = state.players[p];
    for (var i = 0; i < n && pl.shields.length < SHIELD_LIMIT; i++) {
      pl.shields.push({ temporary: !!temporary, setTurnSeq: state.turnSeq });
    }
  }

  function barrierActive(state, p) {
    var b = state.players[p].barrier;
    return !!b && state.turnSeq <= b.setTurnSeq + 1;
  }

  // 妨害効果の入口で通す共通の防御判定（H-08）。
  // 結界が有効な対象への妨害は種類を問わず不発になる。「受ける妨害」には
  // 手札破壊だけでなく、ドロー妨害・スペシャル使用禁止も含まれる（spec-v3 第3-6項）。
  // シールド等の消費を伴う受け方は disruptionGuard 側で扱う（こちらは結界のみ）。
  function barrierBlocksDisruption(state, target) {
    if (!barrierActive(state, target)) return false;
    log(state, '妨害は結界で防がれた');
    return true;
  }

  // シールドを1つ消費する（期限付きシールドから先に消費する）
  function consumeShield(pl) {
    var idx = pl.shields.findIndex(function (s) { return s.temporary; });
    pl.shields.splice(idx >= 0 ? idx : 0, 1);
  }

  // 妨害（相手の手札を捨てさせる系）への受け方を解決する。
  // 戻り値：'barrier' | 'shield' | 'standin' | 'none'
  // standin は「ランダムに捨てさせる」妨害専用（身代わり人形。シールドは消費されない。spec-v3 第3-6項）。
  // 受け方の優先（H-07、2026-12-19 決定）：
  //   結界が有効なら結界で無効化（自動）。
  //   身代わり人形とシールドの両方がある場合は、受ける側が decide の
  //   'chooseDefense' でどちらを使うか選ぶ。
  //   シールドのみなら自動でシールドを消費。身代わりのみなら身代わり
  //   （捨てるカードは受ける側が victimDiscard で選ぶ）。
  function disruptionGuard(state, target, isRandomDiscard, decide) {
    var pl = state.players[target];
    if (barrierActive(state, target)) return 'barrier';
    var canStandIn = isRandomDiscard && !!pl.flags.standIn;
    if (canStandIn && pl.shields.length > 0) {
      // 受け方の選択も単一選択の共通検証を通す（F-05）：候補外の値が返っても
      // シールドが暗黙に自動消費されることはない（不正なら例外→巻き戻し）。
      var choice = validateSingleSelection(
        ask(state, decide, target, { kind: 'chooseDefense', options: ['standin', 'shield'] }),
        ['standin', 'shield']);
      if (choice === 'standin') {
        pl.flags.standIn = false;
        return 'standin';
      }
      consumeShield(pl);
      return 'shield';
    }
    if (canStandIn) {
      pl.flags.standIn = false;
      return 'standin';
    }
    if (pl.shields.length > 0) {
      consumeShield(pl);
      return 'shield';
    }
    return 'none';
  }

  // 妨害で手札から捨てさせられたカードを保険証の記録対象にする（最初の1枚だけ。spec-v3 第3-6項）
  // 回収済み（insuranceClaimed）のラウンドでは再記録しない。
  function recordInsurance(state, target, instanceId) {
    var pl = state.players[target];
    if (pl.flags.insurance && !pl.flags.insuranceCard && !pl.flags.insuranceClaimed) {
      pl.flags.insuranceCard = instanceId;
    }
  }

  // 相手の手札からランダムにn枚捨てさせる（妨害の基本形）
  function discardOpponentRandom(state, actor, n, decide) {
    var target = opponentOf(actor);
    var guard = disruptionGuard(state, target, true, decide);
    if (guard === 'barrier' || guard === 'shield') {
      log(state, '妨害は' + (guard === 'barrier' ? '結界' : 'シールド') + 'で防がれた');
      return;
    }
    var hand = state.players[target].hand;
    var count = Math.min(n, hand.length);
    var victims = [];
    if (guard === 'standin') {
      // 身代わり人形：捨てるカードを受ける側が選ぶ
      victims = validateSelection(
        ask(state, decide, target, { kind: 'victimDiscard', count: count }),
        hand, count);
    } else {
      // 抽選したインスタンスは候補から除外する（同じカードを2回選んで
      // 2回目が失敗し、結果として1枚しか捨てない不具合の修正。H-01）
      var pool = hand.slice();
      for (var i = 0; i < count; i++) {
        victims.push(pool.splice(R.nextInt(state.rng, pool.length), 1)[0]);
      }
    }
    victims.forEach(function (id) {
      if (moveHandToDiscard(state, target, id)) recordInsurance(state, target, id);
    });
    if (victims.length) log(state, '相手の手札から' + victims.length + '枚捨てさせた');
  }

  // 相手に自分で選んでn枚捨てさせる（妨害・弱）
  function discardOpponentChosen(state, actor, n, decide) {
    var target = opponentOf(actor);
    var guard = disruptionGuard(state, target, false, decide);
    if (guard === 'barrier' || guard === 'shield') {
      log(state, '妨害は' + (guard === 'barrier' ? '結界' : 'シールド') + 'で防がれた');
      return;
    }
    var chosenCount = Math.min(n, state.players[target].hand.length);
    var victims = validateSelection(
      ask(state, decide, target, { kind: 'victimDiscard', count: chosenCount }),
      state.players[target].hand, chosenCount);
    victims.forEach(function (id) {
      if (moveHandToDiscard(state, target, id)) recordInsurance(state, target, id);
    });
  }

  // ドローフェイズの枚数を減らす妨害（信号機・落とし穴・停電の統一形）。
  // 結界では防げる（spec-v3 第3-6項で「受ける妨害」に含めると明記）。
  // シールドでも防げる（2026-12-19 決定。防いだ場合はシールドを1つ消費する）。
  function drawReductionOpponent(state, actor, n, decide) {
    var target = opponentOf(actor);
    var guard = disruptionGuard(state, target, false, decide);
    if (guard === 'barrier' || guard === 'shield') {
      log(state, 'ドロー妨害は' + (guard === 'barrier' ? '結界' : 'シールド') + 'で防がれた');
      return;
    }
    state.pendingDrawDelta[target] -= n;
    log(state, '相手の次のドローを' + n + '枚減らした');
  }

  // 効果解決で非アクティブプレイヤーの手札が上限を超えた場合の整理（H-04）。
  // 回転寿司（両者ドロー）等で相手の手札が増えたケースが対象で、
  // 効果解決直後に超過分をそのプレイヤー自身の選択で捨てさせる（2026-12-19 決定）。
  // アクティブプレイヤー側の超過は従来通りターン終了時の整理で扱う。
  function settleNonActiveHandLimit(state, actor, decide) {
    var target = opponentOf(actor);
    var pl = state.players[target];
    var excess = pl.hand.length - handLimitOf(state);
    if (excess <= 0) return;
    var ids = validateSelection(
      ask(state, decide, target, { kind: 'discardFromHand', count: excess }),
      pl.hand, excess);
    ids.forEach(function (id) { moveHandToDiscard(state, target, id); });
    log(state, '相手の手札が上限を超えたため' + excess + '枚整理させた');
  }

  // 情報系（相手対象）の無効化チェック（鍵付き日記。シールドでは情報系を防げない）
  function infoBlocked(state, target) {
    var pl = state.players[target];
    if (pl.flags.infoBlock) {
      pl.flags.infoBlock = false;
      log(state, '情報系効果は鍵付き日記で防がれた');
      return true;
    }
    return false;
  }

  // ===== 効果解決（完成効果・カード効果・スペシャルで共用） =====
  // context: { usedCardName } … conditionalSearch 等で使う
  function resolveEffect(state, actor, effect, context, decide) {
    if (!effect || state.pendingFlow) return;
    var pl = state.players[actor];
    var opp = opponentOf(actor);
    switch (effect.type) {
      case 'draw': {
        var drawN = effect.n;
        // nWhenBehind：完成パターン数が相手より少ない場合は枚数を切り替える
        // （ウサギとカメ。自分の完成数は、このパターンを完成させた直後の数で
        // 判定する＝宣言処理で completed へ追加済みの状態でここへ来る）
        if (effect.nWhenBehind && pl.completed.length < state.players[opp].completed.length) {
          drawN = effect.nWhenBehind;
        }
        drawCards(state, actor, drawN);
        break;
      }
      case 'drawBoth':
        drawCards(state, actor, effect.self);
        drawCards(state, opp, effect.opponent);
        break;
      case 'drawThenDiscard': {
        drawCards(state, actor, effect.draw);
        var cnt = Math.min(effect.discard, pl.hand.length);
        if (cnt > 0) {
          // 検証を通してから捨てる（不正な選択では1枚も捨てない。H-05）
          // 引いたカード（新たに獲得した情報）を見てから捨てる選択になるため、
          // この選択は開示を伴う（F-02／Q-21）。開示後のキャンセルは不可。
          var ids = validateSelection(
            ask(state, decide, actor, { kind: 'discardFromHand', count: cnt, discloses: true }),
            pl.hand, cnt);
          ids.forEach(function (id) { moveHandToDiscard(state, actor, id); });
        }
        break;
      }
      case 'drawReturnBottom': {
        drawCards(state, actor, effect.draw);
        if (pl.hand.length > 0) {
          // 引いたカード（新たに獲得した情報）を見てから戻すカードを選ぶため、
          // この選択は開示を伴う（F-02／Q-21）。開示後のキャンセルは不可。
          var back = validateSingleSelection(
            ask(state, decide, actor, { kind: 'returnToBottom', count: effect.back, discloses: true }),
            pl.hand);
          pl.hand.splice(pl.hand.indexOf(back), 1);
          state.deck.unshift(back);
        }
        break;
      }
      case 'drawExtraCleanup':
        drawCards(state, actor, effect.draw);
        state.turnState.cleanupExtra += effect.extraCleanup;
        break;
      case 'drawNoDeclare':
        drawCards(state, actor, effect.n);
        state.turnState.noDeclare = true;
        break;
      case 'nextDrawPlus':
        pl.nextDrawBonus += effect.n;
        break;
      case 'lastSpurt':
        drawCards(state, actor, state.round === state.config.roundsTotal ? 2 : 1);
        break;
      case 'peekTake': {
        // 上n枚を見て1枚取り、残りを山札の下に戻す（弱ドロー）
        if (!ensureDeck(state)) break;
        var top = topCards(state, effect.n);
        if (top.length === 0) break;
        var take = validateSingleSelection(
          ask(state, decide, actor, { kind: 'pickFromTop', cards: top, discloses: true }),
          top);
        top.forEach(function (id) { removeFromDeck(state, id); });
        top.forEach(function (id) { if (id !== take) state.deck.unshift(id); });
        pl.hand.push(take);
        break;
      }
      case 'takeFromTop': {
        if (!ensureDeck(state)) break;
        var top2 = topCards(state, effect.n);
        if (effect.matchHand) {
          // matchHand：自分の手札の使用可能なカードと同種のものだけを候補にする
          // （DNAの四塩基。カードの新規生成はせず、山札の実物から取る）
          var handNames = {};
          pl.hand.forEach(function (id) {
            if (!isSpentInstance(state, id)) handNames[state.cards[id]] = true;
          });
          top2 = top2.filter(function (id) { return !!handNames[state.cards[id]]; });
        }
        if (effect.usableOnly) {
          // usableOnly：消費済みの物理カードは候補から外す
          top2 = top2.filter(function (id) { return !isSpentInstance(state, id); });
        }
        if (top2.length === 0) break; // 該当なしは不発
        var pick = validateSingleSelection(
          ask(state, decide, actor, { kind: 'pickFromTop', cards: top2, discloses: true }),
          top2);
        removeFromDeck(state, pick);
        pl.hand.push(pick);
        break;
      }
      case 'conditionalSearch': {
        // 上n枚を見て、使ったカードが属するパターンの構成カードがあれば1枚取る（なければ戻す）
        if (!ensureDeck(state)) break;
        var top3 = topCards(state, effect.n);
        var allowed = {};
        state.deckData.patterns.forEach(function (pat) {
          if (pat.cards.indexOf(context.usedCardName) >= 0) {
            pat.cards.forEach(function (nm) { allowed[nm] = true; });
          }
        });
        var cands = top3.filter(function (id) { return allowed[state.cards[id]]; });
        if (cands.length > 0) {
          var pick3 = validateSingleSelection(
            ask(state, decide, actor, { kind: 'pickFromTop', cards: cands, discloses: true }),
            cands);
          removeFromDeck(state, pick3);
          pl.hand.push(pick3);
        }
        break;
      }
      case 'searchAnimal': {
        // 山札から動物カードを1枚探して手札に加え、残りをシャッフルする（v1細則「上から探す」型）
        var found = null;
        for (var i = state.deck.length - 1; i >= 0; i--) {
          if (state.deckData.animalCards.indexOf(state.cards[state.deck[i]]) >= 0) { found = state.deck[i]; break; }
        }
        if (found) {
          removeFromDeck(state, found);
          pl.hand.push(found);
          state.deck = R.shuffle(state.rng, state.deck);
        }
        break;
      }
      case 'searchAny': {
        var names = distinctDeckNames(state);
        if (names.length === 0) break;
        // 候補は山札の内容（存在するカード名の一覧）から作られ、その一覧自体が
        // 新たな情報になるため、この選択は開示を伴う（F-02／Q-21）
        var want = validateSingleSelection(
          ask(state, decide, actor, { kind: 'searchPick', candidates: names, discloses: true }),
          names);
        var inst = findInDeck(state, want);
        if (inst) {
          removeFromDeck(state, inst);
          pl.hand.push(inst);
          state.deck = R.shuffle(state.rng, state.deck);
        }
        break;
      }
      case 'searchDeckTop': {
        // 山札の上n枚の中からだけ探す（宅配便の範囲制限形。2026-12-19 決定で上10枚）
        if (!ensureDeck(state)) break;
        var topD = topCards(state, effect.n);
        if (topD.length === 0) break;
        var seenD2 = {};
        topD.forEach(function (id) { seenD2[state.cards[id]] = true; });
        var namesD = Object.keys(seenD2);
        // 上n枚の内訳は非公開情報なので、この選択は開示を伴う（Q-21）
        var wantD = validateSingleSelection(
          ask(state, decide, actor, { kind: 'searchPick', candidates: namesD, discloses: true }),
          namesD);
        var instD = null;
        for (var di = topD.length - 1; di >= 0; di--) {
          if (state.cards[topD[di]] === wantD) { instD = topD[di]; break; }
        }
        if (instD) {
          removeFromDeck(state, instD);
          pl.hand.push(instD);
          state.deck = R.shuffle(state.rng, state.deck);
        }
        break;
      }
      case 'searchMissingTop': {
        // 山札の上n枚の中から、不足している構成カードだけを探す（召喚陣の範囲制限形。上10枚）
        if (!ensureDeck(state)) break;
        var missingT = missingComponentNames(state, actor, true);
        if (missingT.length === 0) break;
        var topT = topCards(state, effect.n);
        var inTop = {};
        topT.forEach(function (id) {
          // 候補の生成も物理カードで見る（F-04）：消費済みの実物しかない
          // カード名は候補に入れない（取っても宣言に使えないため）
          if (isSpentInstance(state, id)) return;
          if (missingT.indexOf(state.cards[id]) >= 0) inTop[state.cards[id]] = true;
        });
        var namesT = Object.keys(inTop);
        if (namesT.length === 0) break;
        // 「上n枚に不足カードのどれがあるか」は非公開情報なので開示を伴う（Q-21）
        var wantT = validateSingleSelection(
          ask(state, decide, actor, { kind: 'searchPick', candidates: namesT, discloses: true }),
          namesT);
        var instT = null;
        for (var ti = topT.length - 1; ti >= 0; ti--) {
          // 取得対象も消費済みでない実物に限る（F-04）
          if (state.cards[topT[ti]] === wantT && !isSpentInstance(state, topT[ti])) { instT = topT[ti]; break; }
        }
        if (instT) {
          removeFromDeck(state, instT);
          pl.hand.push(instT);
          state.deck = R.shuffle(state.rng, state.deck);
        }
        break;
      }
      case 'searchTopNamed': {
        var names2 = distinctPatternCardNames(state);
        var want2 = validateSingleSelection(
          ask(state, decide, actor, { kind: 'declareName', candidates: names2 }),
          names2);
        var top4 = topCards(state, effect.n);
        var hit = null;
        for (var j = top4.length - 1; j >= 0; j--) {
          if (state.cards[top4[j]] === want2) { hit = top4[j]; break; }
        }
        if (hit) { removeFromDeck(state, hit); pl.hand.push(hit); }
        break;
      }
      case 'reserveTop': {
        var names3 = distinctDeckNames(state);
        if (names3.length === 0) break;
        // searchAny と同様、候補が山札の内容から作られるため開示を伴う（F-02／Q-21）
        var want3 = validateSingleSelection(
          ask(state, decide, actor, { kind: 'searchPick', candidates: names3, discloses: true }),
          names3);
        var inst3 = findInDeck(state, want3);
        if (inst3) { removeFromDeck(state, inst3); state.deck.push(inst3); }
        break;
      }
      case 'searchMissing': {
        var missing = missingComponentNames(state, actor, true);
        if (missing.length === 0) break;
        var want4 = validateSingleSelection(
          ask(state, decide, actor, { kind: 'searchPick', candidates: missing }),
          missing);
        var inst4 = findInDeck(state, want4);
        if (inst4) {
          removeFromDeck(state, inst4);
          pl.hand.push(inst4);
          state.deck = R.shuffle(state.rng, state.deck);
        }
        break;
      }
      case 'searchTopGenre': {
        if (!ensureDeck(state)) break;
        var top5 = topCards(state, effect.n);
        var genreCards = {};
        state.deckData.patterns.forEach(function (pat) {
          if (pat.genre === effect.genre) pat.cards.forEach(function (nm) { genreCards[nm] = true; });
        });
        var cands5 = top5.filter(function (id) { return genreCards[state.cards[id]]; });
        if (cands5.length > 0) {
          var pick5 = validateSingleSelection(
            ask(state, decide, actor, { kind: 'pickFromTop', cards: cands5, discloses: true }),
            cands5);
          removeFromDeck(state, pick5);
          pl.hand.push(pick5);
        } else {
          drawCards(state, actor, 1);
        }
        break;
      }
      case 'peekDeck': {
        var top6 = topCards(state, effect.n);
        pl.knowledge.push({ turnSeq: state.turnSeq, type: 'deckTop', cards: namesOf(state, top6) });
        break;
      }
      case 'peekOpponent': {
        if (infoBlocked(state, opp)) break;
        var oHand = state.players[opp].hand;
        if (oHand.length === 0) break;
        var seen = [];
        var pool = oHand.slice();
        for (var k = 0; k < Math.min(effect.n, pool.length); k++) {
          var idk = pool.splice(R.nextInt(state.rng, pool.length), 1)[0];
          seen.push(state.cards[idk]);
        }
        pl.knowledge.push({ turnSeq: state.turnSeq, type: 'opponentHandSample', cards: seen });
        break;
      }
      case 'peekOpponentHand': {
        if (infoBlocked(state, opp)) break;
        pl.knowledge.push({ turnSeq: state.turnSeq, type: 'opponentHand', cards: namesOf(state, state.players[opp].hand) });
        break;
      }
      case 'shield':
        addShields(state, actor, effect.n, effect.temporary);
        if (effect.drawAfter) drawCards(state, actor, effect.drawAfter);
        break;
      case 'shieldDraw':
        addShields(state, actor, effect.shields, false);
        drawCards(state, actor, effect.draw);
        break;
      case 'discardOpponentRandom':
        discardOpponentRandom(state, actor, effect.n, decide);
        break;
      case 'discardOpponentChosen':
        discardOpponentChosen(state, actor, effect.n, decide);
        break;
      case 'drawReductionOpponent':
        drawReductionOpponent(state, actor, effect.n, decide);
        break;
      case 'exchangeSelf': {
        var cnt2 = Math.min(effect.discard, pl.hand.length);
        var ids2 = cnt2 > 0 ? validateSelection(
          ask(state, decide, actor, { kind: 'discardFromHand', count: cnt2 }),
          pl.hand, cnt2) : [];
        var discarded = 0;
        ids2.forEach(function (id) { if (moveHandToDiscard(state, actor, id)) discarded++; });
        drawCards(state, actor, Math.min(effect.draw, discarded));
        break;
      }
      case 'swapWithOpponent': {
        var oHand2 = state.players[opp].hand;
        if (pl.hand.length === 0 || oHand2.length === 0) break; // 相手の手札0枚では発動しない（v1細則）
        var give = validateSingleSelection(
          ask(state, decide, actor, { kind: 'giveCard' }),
          pl.hand);
        var takeIdx = R.nextInt(state.rng, oHand2.length);
        var theirs = oHand2[takeIdx];
        pl.hand.splice(pl.hand.indexOf(give), 1);
        oHand2.splice(takeIdx, 1);
        pl.hand.push(theirs);
        oHand2.push(give);
        break;
      }
      case 'recover': {
        // 対象プール：捨て札全体からフィルターを通したもの
        // - usableOnly：消費済みの物理カードは対象外
        // - cardGroup 'person'：デッキデータの personCards（人物カード）だけが対象
        var pool = state.discardPile.filter(function (id) {
          if (effect.usableOnly && isSpentInstance(state, id)) return false;
          if (effect.cardGroup === 'person') {
            var persons = state.deckData.personCards || [];
            if (persons.indexOf(state.cards[id]) < 0) return false;
          }
          return true;
        });
        if (pool.length > 0) {
          var rid;
          if (effect.mode === 'choice') {
            rid = validateSingleSelection(
              ask(state, decide, actor, { kind: 'pickFromDiscard', cards: pool.slice() }),
              pool);
          } else {
            rid = R.pick(state.rng, pool);
          }
          state.discardPile.splice(state.discardPile.indexOf(rid), 1);
          pl.hand.push(rid);
        }
        // 回収対象がなければ回収のみ不発で、drawAfter のドローは実行する
        // （フェニックスの再生の確定形）
        if (effect.drawAfter) drawCards(state, actor, effect.drawAfter);
        break;
      }
      case 'recoverAny':
        resolveEffect(state, actor, { type: 'recover', mode: 'choice' }, context, decide);
        break;
      case 'points':
        pl.roundCardPoints += effect.n;
        log(state, 'カード効果で+' + effect.n + '点');
        break;
      case 'standIn':
        pl.flags.standIn = true;
        break;
      case 'infoBlock':
        pl.flags.infoBlock = true;
        break;
      case 'insurance':
        pl.flags.insurance = true;
        break;
      case 'barrier':
        pl.barrier = { setTurnSeq: state.turnSeq };
        break;
      case 'blockSpecialOpponent':
        // 渋滞も妨害：結界が有効なら使用禁止は適用されない（H-08）
        if (barrierBlocksDisruption(state, opp)) break;
        state.players[opp].blockSpecialNextTurn = true;
        break;
      case 'returnOpponentToDeck': {
        var target2 = opp;
        var guard2 = disruptionGuard(state, target2, false, decide);
        if (guard2 === 'barrier' || guard2 === 'shield') {
          log(state, '妨害は' + (guard2 === 'barrier' ? '結界' : 'シールド') + 'で防がれた');
          break;
        }
        var oHand3 = state.players[target2].hand;
        for (var m = 0; m < Math.min(effect.n, oHand3.length); m++) {
          var vid = oHand3[R.nextInt(state.rng, oHand3.length)];
          oHand3.splice(oHand3.indexOf(vid), 1);
          state.deck.push(vid);
        }
        state.deck = R.shuffle(state.rng, state.deck);
        break;
      }
      case 'removeShieldOpponent': {
        if (barrierBlocksDisruption(state, opp)) break;
        var osh = state.players[opp].shields;
        for (var s = 0; s < Math.min(effect.n, osh.length); s++) {
          var sidx = osh.findIndex(function (x) { return x.temporary; });
          osh.splice(sidx >= 0 ? sidx : 0, 1);
        }
        break;
      }
      case 'peekChooseDiscardOpponent': {
        var guard3 = disruptionGuard(state, opp, false, decide);
        if (guard3 === 'barrier' || guard3 === 'shield') {
          log(state, '妨害は' + (guard3 === 'barrier' ? '結界' : 'シールド') + 'で防がれた');
          break;
        }
        var oHand4 = state.players[opp].hand;
        if (oHand4.length === 0) break;
        var pool4 = oHand4.slice();
        var look = [];
        for (var q = 0; q < Math.min(effect.look, pool4.length); q++) {
          look.push(pool4.splice(R.nextInt(state.rng, pool4.length), 1)[0]);
        }
        pl.knowledge.push({ turnSeq: state.turnSeq, type: 'opponentHandSample', cards: namesOf(state, look) });
        // 相手の手札の内訳は非公開情報なので、この選択は開示を伴う（Q-21）
        var victim = validateSingleSelection(
          ask(state, decide, actor, { kind: 'pickFromTop', cards: look, discloses: true }),
          look);
        if (moveHandToDiscard(state, opp, victim)) recordInsurance(state, opp, victim);
        break;
      }
      case 'vault':
        pl.flags.vault = true;
        break;
      case 'ooiri':
        pl.flags.ooiri = true;
        break;
      case 'trophy':
        pl.flags.trophy = true;
        break;
      case 'pointCard':
        pl.flags.pointCard = { per: effect.per, max: effect.max, count: 0 };
        break;
      case 'armPatternBonus':
        state.turnState.armedBonus = { amount: effect.amount, minSize: effect.minSize };
        break;
      case 'halveOpponentPattern': {
        var oComp = state.players[opp].completed;
        if (oComp.length === 0) break;
        var compIds = oComp.map(function (r) { return r.patternId; });
        var targetRec = validateSingleSelection(
          ask(state, decide, actor, { kind: 'pickOpponentPattern', patterns: compIds }),
          compIds);
        var rec = oComp.filter(function (r) { return r.patternId === targetRec; })[0];
        rec.halved = true;
        log(state, 'どんでん返し：相手の「' + rec.patternId + '」の得点を半分にした');
        break;
      }
      case 'copyCard': {
        if (pl.hand.length === 0) break;
        var target5 = validateSingleSelection(
          ask(state, decide, actor, { kind: 'copyTarget', cards: pl.hand.slice() }),
          pl.hand);
        var nid = 'i' + (++state.instanceSeq);
        state.cards[nid] = state.cards[target5];
        state.totalInstances++;
        pl.hand.push(nid);
        log(state, 'コピー機：' + state.cards[nid] + 'を複製した');
        break;
      }
      case 'wildSubstitute':
        state.turnState.wildArmed = true;
        break;
      case 'joker':
        state.turnState.jokerArmed = true;
        break;
      case 'transform': {
        if (pl.hand.length === 0) break;
        // 捨てるカード（効果のコスト）を検証してから消費する（H-05）
        var dropped = validateSelection(
          ask(state, decide, actor, { kind: 'discardFromHand', count: 1 }),
          pl.hand, 1)[0];
        if (!moveHandToDiscard(state, actor, dropped)) break;
        var droppedName = state.cards[dropped];
        var allowedT = {};
        state.deckData.patterns.forEach(function (pat) {
          if (pat.cards.indexOf(droppedName) >= 0) {
            pat.cards.forEach(function (nm) { if (nm !== droppedName) allowedT[nm] = true; });
          }
        });
        if (!ensureDeck(state)) break;
        var top7 = topCards(state, effect.n);
        var cands7 = top7.filter(function (id) { return allowedT[state.cards[id]]; });
        if (cands7.length > 0) {
          var pick7 = validateSingleSelection(
            ask(state, decide, actor, { kind: 'pickFromTop', cards: cands7, discloses: true }),
            cands7);
          removeFromDeck(state, pick7);
          pl.hand.push(pick7);
        } else {
          drawCards(state, actor, 1);
        }
        break;
      }
      case 'mimic': {
        var srcId = state.lastSpecialUsedBy[opp];
        if (!srcId) break;
        var src = root.Agari.specials.byId[srcId];
        if (!src || src.effect.type === 'mimic') break; // 物まね芸人同士のコピーは不可
        // コピー元の使用条件もコピー側が満たす必要がある（H-06。special-cards-50.md の整理通り）
        if (!specialUsable(state, actor, src)) {
          log(state, '物まね芸人：コピー元の使用条件を満たしていないため不発');
          break;
        }
        resolveEffect(state, actor, src.effect, context, decide);
        break;
      }
      case 'rescueKey': {
        var target6 = null;
        state.deckData.patterns.forEach(function (pat) {
          if (pat.cards.length !== 2 || target6) return;
          var have = pat.cards.filter(function (nm) {
            return pl.hand.some(function (id) { return state.cards[id] === nm; });
          });
          if (have.length === 1) {
            target6 = pat.cards.filter(function (nm) { return nm !== have[0]; })[0];
          }
        });
        if (!target6) break;
        if (!ensureDeck(state)) break;
        var top8 = topCards(state, effect.n);
        var hit8 = null;
        for (var r = top8.length - 1; r >= 0; r--) {
          if (state.cards[top8[r]] === target6) { hit8 = top8[r]; break; }
        }
        if (hit8) { removeFromDeck(state, hit8); pl.hand.push(hit8); }
        else drawCards(state, actor, 1);
        break;
      }
      case 'extraDeclare':
        state.turnState.extraDeclarations += 1;
        break;
      case 'resetHand': {
        var count9 = pl.hand.length;
        pl.hand.slice().forEach(function (id) { moveHandToDiscard(state, actor, id); });
        drawCards(state, actor, count9);
        break;
      }
      case 'extraReshuffle':
        // 追加リシャッフルは両者合計で1ラウンド1回まで（2026-12-19 決定）。
        // 既に実行済みのラウンドでは、延長戦を使っても再設定できない。
        if (state.extraReshuffleUsed) {
          log(state, '延長戦：このラウンドの追加リシャッフルは使用済みのため不発');
          break;
        }
        state.extraReshuffleAvailable = true;
        break;
      default:
        throw new Error('unknown effect type: ' + effect.type);
    }
  }

  function distinctDeckNames(state) {
    var seen = {};
    state.deck.forEach(function (id) { seen[state.cards[id]] = true; });
    return Object.keys(seen);
  }

  function distinctPatternCardNames(state) {
    var seen = {};
    state.deckData.patterns.forEach(function (pat) {
      pat.cards.forEach(function (nm) { seen[nm] = true; });
    });
    return Object.keys(seen);
  }

  function findInDeck(state, name) {
    for (var i = state.deck.length - 1; i >= 0; i--) {
      if (state.cards[state.deck[i]] === name) return state.deck[i];
    }
    return null;
  }

  // 手札にあるパターンの不足構成カード名一覧。
  // requireProgress=true の場合は「構成カードを1枚以上持っているパターン」に限る（召喚陣）。
  // 使用済みインスタンス（R-01）は宣言に使えないため「持っている」数には数えない
  // （召喚陣の不足カード判定もこの基準に統一する）。
  // 候補からの除外（R-08）：
  //   - 完成済みパターン（同じパターンは1ラウンド1回までなので狙う意味がない）
  //   - 全コピーが消費済みで、手札の外に使用可能なコピーが残っていないカード
  //     （サーチで取りに行っても使える実物が存在しない）
  function missingComponentNames(state, p, requireProgress) {
    var pl = state.players[p];
    var handNames = {};
    pl.hand.forEach(function (id) {
      if (isSpentInstance(state, id)) return;
      handNames[state.cards[id]] = (handNames[state.cards[id]] || 0) + 1;
    });
    var totalCount = {}, spentCount = {};
    Object.keys(state.cards).forEach(function (id) {
      var nm = state.cards[id];
      totalCount[nm] = (totalCount[nm] || 0) + 1;
      if (isSpentInstance(state, id)) spentCount[nm] = (spentCount[nm] || 0) + 1;
    });
    var out = {};
    state.deckData.patterns.forEach(function (pat) {
      if (pl.completed.some(function (r) { return r.patternId === pat.id; })) return;
      var haveAny = pat.cards.some(function (nm) { return handNames[nm] > 0; });
      if (requireProgress && !haveAny) return;
      pat.cards.forEach(function (nm) {
        if (handNames[nm]) return;
        var usableOutside = (totalCount[nm] || 0) - (spentCount[nm] || 0) - (handNames[nm] || 0);
        if (usableOutside <= 0) return;
        out[nm] = true;
      });
    });
    return Object.keys(out);
  }

  // ===== 完成宣言の照合 =====
  function multisetOf(arr) {
    var m = {};
    arr.forEach(function (x) { m[x] = (m[x] || 0) + 1; });
    return m;
  }

  function multisetEqual(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(function (k) { return a[k] === b[k]; });
  }

  // 宣言の検証。戻り値 { ok, useJoker, useWild }
  // - 通常：構成カードと完全一致
  // - オールマイティ券（jokerArmed）：構成カードが1枚分欠けた状態で完成できる
  // - 何にでもなる粘土（wildArmed）：手札の1枚を任意の構成カード1枚分として扱える
  // 共有カードは「1枚は同時に1パターンにのみ充当」が前提で、インスタンス単位で照合するため
  // 同じ物理カードを2パターンに二重充当することは構造的にできない。
  // 同じパターンは同一プレイヤーにつき1ラウンド1回まで（2026-12-19 決定。上がりは異なる3パターン）。
  // このラウンドに使用済みのインスタンス（完成・効果のどちらで使ったか、誰が
  // 使ったかを問わない。R-01/Q-16）は、回収して手札に戻っていても宣言には使えない（H-02）。
  function matchDeclaration(state, p, pattern, cardIds) {
    var pl = state.players[p];
    if (pl.completed.some(function (r) { return r.patternId === pattern.id; })) return { ok: false };
    var handSet = {};
    pl.hand.forEach(function (id) { handSet[id] = true; });
    var seen = {};
    for (var i = 0; i < cardIds.length; i++) {
      if (!handSet[cardIds[i]] || seen[cardIds[i]]) return { ok: false };
      if (isSpentInstance(state, cardIds[i])) return { ok: false };
      seen[cardIds[i]] = true;
    }
    var provided = multisetOf(namesOf(state, cardIds));
    var needed = multisetOf(pattern.cards);
    if (multisetEqual(provided, needed)) return { ok: true, useJoker: false, useWild: false };

    var ts = state.turnState;
    if (ts.jokerArmed && cardIds.length === pattern.cards.length - 1) {
      // 不足がちょうど1枚分だけか
      var rest = Object.assign({}, needed);
      Object.keys(provided).forEach(function (k) { rest[k] = (rest[k] || 0) - provided[k]; });
      var missingTotal = 0, negative = false;
      Object.keys(rest).forEach(function (k) {
        if (rest[k] < 0) negative = true;
        if (rest[k] > 0) missingTotal += rest[k];
      });
      if (!negative && missingTotal === 1) return { ok: true, useJoker: true, useWild: false };
    }
    if (ts.wildArmed && cardIds.length === pattern.cards.length) {
      var rest2 = Object.assign({}, needed);
      Object.keys(provided).forEach(function (k) { rest2[k] = (rest2[k] || 0) - provided[k]; });
      var miss = 0, extra = 0;
      Object.keys(rest2).forEach(function (k) {
        if (rest2[k] > 0) miss += rest2[k];
        if (rest2[k] < 0) extra -= rest2[k];
      });
      if (miss === 1 && extra === 1) return { ok: true, useJoker: false, useWild: true };
    }
    return { ok: false };
  }

  function findPattern(state, patternId) {
    return state.deckData.patterns.filter(function (x) { return x.id === patternId; })[0] || null;
  }

  // ===== アクション適用 =====
  // アクションの原子性（R-03）：適用前に状態を複製し、例外が発生したら
  // 手札・山札・使用回数・完成数・乱数状態を含めてアクション前の状態へ戻す。
  // 効果解決中の選択キャンセル（Q-18）もこの仕組みで実現する：選択が確定する
  // 前であれば、decide コールバックが例外を投げることで状態と乱数を巻き戻せる。
  // deckData と ModeConfig は共有の読み取り専用参照なので複製せず保持する。
  function cloneForRollback(state, v) {
    if (v === state.deckData || v === MODES.simple || v === MODES.advanced) return v;
    if (Array.isArray(v)) {
      return v.map(function (x) { return cloneForRollback(state, x); });
    }
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { o[k] = cloneForRollback(state, v[k]); });
      return o;
    }
    return v;
  }

  function snapshotState(state) {
    var snap = {};
    Object.keys(state).forEach(function (k) { snap[k] = cloneForRollback(state, state[k]); });
    return snap;
  }

  function restoreState(state, snap) {
    Object.keys(state).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(snap, k)) delete state[k];
    });
    Object.keys(snap).forEach(function (k) { state[k] = snap[k]; });
  }

  function applyAction(state, action, decide) {
    var snap = snapshotState(state);
    // アクション中の選択コンテキスト（Q-21／R-03-2）：
    // 非公開情報を開示するクエリを発行したかどうかと、開示後キャンセルが
    // 拒否されたかどうかを記録する。スナップショットには含めない
    // （巻き戻し時は restoreState がこのキーを消す）。
    state._actionCtx = { disclosed: false, cancelRejected: false, useDefault: false };
    try {
      var result = applyActionInternal(state, action, decide);
      delete state._actionCtx;
      return result;
    } catch (e) {
      restoreState(state, snap);
      throw e;
    }
  }

  function applyActionInternal(state, action, decide) {
    if (state.phase === 'matchEnd' || state.phase === 'roundEnd') {
      throw ruleError('round/match already ended');
    }
    var p = state.current;
    var pl = state.players[p];
    switch (action.type) {
      case 'draw': {
        // setup 中はドローできない（対戦開始は startMatch で行う。Q-22／R-04）
        if (state.phase !== 'draw') throw ruleError('draw: not in draw phase');
        var wantMixed = state.config.choiceDraw && action.choice === 'mixed';
        if (action.choice === 'mixed' && !state.config.choiceDraw) {
          throw ruleError('draw: choice draw is OFF');
        }
        // 公開市場ドロー（試作バリアント。market-proto-spec.md 第2-2項）：
        // 引ける枚数のうち1枚を、市場の公開カードへの置き換えとして定義する。
        var wantMarket = state.config.market && action.choice === 'market';
        if (action.choice === 'market' && !state.config.market) {
          throw ruleError('draw: market is not enabled in this match');
        }
        var count = 2 + pl.nextDrawBonus + state.pendingDrawDelta[p];
        if (count < 1) count = 1; // 減らされても最低1枚は引ける（spec-v3 第3-3項4）
        // ドロー妨害で1枚しか引けない場合は選択ドローを使えない（2026-12-19 決定）。
        // 状態を変える前に検証する。
        if (wantMixed && count < 2) {
          throw ruleError('draw: choice draw is unavailable when only 1 card is drawn');
        }
        var marketIdx = -1;
        if (wantMarket) {
          if (count < 2) {
            throw ruleError('draw: market draw is unavailable when only 1 card is drawn');
          }
          marketIdx = state.market.indexOf(action.marketCardId);
          if (marketIdx < 0) throw ruleError('draw: card is not in the market');
        }
        beginTurn(state, p);
        pl.nextDrawBonus = 0;
        state.pendingDrawDelta[p] = 0;
        if (wantMarket) {
          var takenId = state.market.splice(marketIdx, 1)[0];
          pl.hand.push(takenId);
          state.marketHistory.push({ player: p, name: state.cards[takenId] });
          log(state, '公開市場から「' + state.cards[takenId] + '」を獲得した');
          drawCards(state, p, count - 1);
          // 取られた分は即座に山札から補充する。補充自体ではリシャッフルを
          // 起こさない（山札がちょうど尽きた時は市場が一時的に2枚になる。
          // 次の通常ドロー側の処理でリシャッフル／流れが従来どおり判定される）
          if (!state.pendingFlow && state.market.length < 3 && state.deck.length > 0) {
            state.market.push(state.deck.pop());
          }
        } else if (wantMixed && state.discardPile.length > 0 && count >= 1) {
          pl.hand.push(state.discardPile.pop()); // 捨て札の一番上
          drawCards(state, p, count - 1);
        } else {
          drawCards(state, p, count);
        }
        state.phase = 'action';
        if (state.pendingFlow) endRound(state, null);
        return state;
      }
      case 'declare': {
        if (state.phase !== 'action') throw ruleError('declare: not in action phase');
        var ts = state.turnState;
        if (ts.noDeclare) throw ruleError('declare: blocked this turn');
        if (ts.declarationsUsed >= 1 + ts.extraDeclarations) throw ruleError('declare: already used this turn');
        var pattern = findPattern(state, action.patternId);
        if (!pattern) throw ruleError('declare: unknown pattern ' + action.patternId);
        var match = matchDeclaration(state, p, pattern, action.cardIds);
        if (!match.ok) throw ruleError('declare: cards do not complete the pattern');
        if (match.useJoker) ts.jokerArmed = false;
        if (match.useWild) ts.wildArmed = false;
        action.cardIds.forEach(function (id) {
          moveHandToDiscard(state, p, id);
          markSpent(state, id); // 消費済みとしてラウンド全体で管理する（R-01/Q-16）
          pl.completedCardIds.push(id); // プレイヤー別の充当記録
        });
        var rec = {
          patternId: pattern.id,
          cardIds: action.cardIds.slice(),
          baseScore: pattern.score,
          addBonus: 0,
          halved: false
        };
        pl.completed.push(rec);
        ts.declarationsUsed++;
        // ポイントカード：使用後の完成のたびに貯まる（上限まで）
        if (pl.flags.pointCard && pl.flags.pointCard.count < pl.flags.pointCard.max) {
          pl.flags.pointCard.count++;
        }
        log(state, '「' + pattern.name + '」を完成させた（' + pl.completed.length + 'つ目）');
        // 効果解決（点数追加だけは記録への加算として処理する）
        if (pattern.effect && pattern.effect.type === 'scoreAdd') {
          rec.addBonus += pattern.effect.n;
        } else if (pattern.effect) {
          resolveEffect(state, p, pattern.effect, {}, decide);
        }
        // 金メダル／大物狙いの武装ボーナス
        if (ts.armedBonus && pattern.cards.length >= ts.armedBonus.minSize) {
          rec.addBonus += ts.armedBonus.amount;
          ts.armedBonus = null;
        }
        settleNonActiveHandLimit(state, p, decide);
        if (pl.completed.length >= 3) {
          // 3つ目の効果解決中に山札が尽きて流れ条件に触れても、上がりを優先する（2026-12-19 決定）
          endRound(state, p);
        } else if (state.pendingFlow) {
          endRound(state, null);
        }
        return state;
      }
      case 'cardEffect': {
        if (state.phase !== 'action') throw ruleError('cardEffect: not in action phase');
        checkEffectFrame(state, 'card');
        var instId = action.cardId;
        if (pl.hand.indexOf(instId) < 0) throw ruleError('cardEffect: card not in hand');
        // 使用済みのインスタンスは、回収して戻ってきても同じラウンドでは再発動できない（H-02）。
        // 判定はラウンド全体の消費済み管理で行う（相手が使ったインスタンスも同様。R-01/Q-16）。
        if (isSpentInstance(state, instId)) {
          throw ruleError('cardEffect: this instance was already used this round');
        }
        var cardName = state.cards[instId];
        var def = state.deckData.cardEffects[cardName];
        if (!def) throw ruleError('cardEffect: no effect defined for ' + cardName);
        var effect = cardEffectFor(state, cardName);
        if (!effect) throw ruleError('cardEffect: not available in simple mode');
        moveHandToDiscard(state, p, instId); // 使ったカードは捨てる（使い切り）
        markSpent(state, instId); // 消費済みとしてラウンド全体で管理する（R-01/Q-16）
        pl.effectUsedIds.push(instId); // プレイヤー別の使用記録（H-02）
        state.turnState.cardEffectsUsed++;
        log(state, 'カード効果を使った：' + cardName);
        resolveEffect(state, p, effect, { usedCardName: cardName }, decide);
        settleNonActiveHandLimit(state, p, decide);
        if (state.pendingFlow) endRound(state, null);
        return state;
      }
      case 'explore': {
        // 汎用探索（試作バリアント専用。simple-effects-redesign-spec.md 第4項）：
        // 任意の手札1枚を消費し、山札の上3枚から1枚を選ぶ。個別カード効果と
        // 共通の1ターン1回枠（checkEffectFrame の 'card' 枠）を使う。
        if (!state.config.explore) throw ruleError('explore: not enabled in this match');
        if (state.phase !== 'action') throw ruleError('explore: not in action phase');
        checkEffectFrame(state, 'card');
        var exId = action.cardId;
        if (pl.hand.indexOf(exId) < 0) throw ruleError('explore: card not in hand');
        if (isSpentInstance(state, exId)) {
          throw ruleError('explore: this instance was already used this round');
        }
        var exName = state.cards[exId];
        moveHandToDiscard(state, p, exId); // 使ったカードは捨てる（使い切り）
        markSpent(state, exId); // 消費済みとしてラウンド全体で管理する（R-01/Q-16）
        pl.effectUsedIds.push(exId);
        state.turnState.cardEffectsUsed++;
        log(state, '汎用探索を使った：' + exName);
        resolveEffect(state, p, { type: 'peekTake', n: 3 }, { usedCardName: exName }, decide);
        settleNonActiveHandLimit(state, p, decide);
        if (state.pendingFlow) endRound(state, null);
        return state;
      }
      case 'special': {
        if (state.phase !== 'action') throw ruleError('special: not in action phase');
        if (state.turnState.specialBlocked) throw ruleError('special: blocked this turn');
        checkEffectFrame(state, 'special');
        var entry = pl.specials.filter(function (s) { return s.id === action.specialId; })[0];
        if (!entry) throw ruleError('special: not in dedicated frame');
        if (entry.used) throw ruleError('special: already used this match');
        var sdef = root.Agari.specials.byId[action.specialId];
        if (!sdef) throw ruleError('special: unknown ' + action.specialId);
        if (!specialUsable(state, p, sdef)) throw ruleError('special: condition not met');
        entry.used = true;
        state.turnState.specialsUsed++;
        state.lastSpecialUsedBy[p] = sdef.id;
        log(state, 'スペシャルを使った：' + sdef.name);
        resolveEffect(state, p, sdef.effect, {}, decide);
        settleNonActiveHandLimit(state, p, decide);
        if (state.pendingFlow) endRound(state, null);
        return state;
      }
      case 'endTurn': {
        if (state.phase !== 'action') throw ruleError('endTurn: not in action phase');
        var discards = action.discards || [];
        var limit = handLimitOf(state);
        var required = Math.max(0, pl.hand.length - limit) + state.turnState.cleanupExtra;
        if (discards.length < required) {
          throw ruleError('endTurn: must discard at least ' + required + ' card(s)');
        }
        if (pl.hand.length - discards.length > limit) {
          throw ruleError('endTurn: hand exceeds limit ' + limit);
        }
        var seenD = {};
        discards.forEach(function (id) {
          if (seenD[id] || pl.hand.indexOf(id) < 0) throw ruleError('endTurn: invalid discard ' + id);
          seenD[id] = true;
        });
        discards.forEach(function (id) { moveHandToDiscard(state, p, id); });
        state.current = opponentOf(p);
        state.turnSeq++;
        state.phase = 'draw';
        state.turnState = null;
        return state;
      }
      default:
        throw ruleError('unknown action: ' + action.type);
    }
  }

  function checkEffectFrame(state, kind) {
    var ts = state.turnState;
    var frames = state.config.modeConfig.effectFrames;
    if (frames === 'combined') {
      // 上級版：スペシャル＋カード効果で合計1回まで
      if (ts.specialsUsed + ts.cardEffectsUsed >= 1) {
        throw ruleError('effect frame exhausted (combined)');
      }
    } else {
      // シンプル版：別枠
      if (kind === 'card' && ts.cardEffectsUsed >= 1) throw ruleError('card effect already used this turn');
      if (kind === 'special' && ts.specialsUsed >= 1) throw ruleError('special already used this turn');
    }
  }

  function beginTurn(state, p) {
    var pl = state.players[p];
    // 期限付きシールドは次の自分のターン開始時に消える
    pl.shields = pl.shields.filter(function (s) {
      return !(s.temporary && s.setTurnSeq < state.turnSeq);
    });
    // 保険証（再設計。2026-12-19 決定）：妨害で捨てさせられた最初の1枚は、
    // ラウンド終了時ではなく「次の自分のターン開始時」に手札へ回収する。
    // 記録時点から所在が変わっている場合は、捨て札にある場合のみ戻す。
    // 回収の機会は1ラウンドに1回だけ（戻した後に再度記録はしない）。
    // 回収の時点で手札が上限（モード別の手札上限）に達している場合は回収できない（R-06）。
    // その場合も再試行はせず、その場で終了する（Q-20）：対象カードは
    // 捨て札に残り、記録は消費される（次のターン開始時に持ち越さない）。
    if (pl.flags.insuranceCard) {
      var insIdx = state.discardPile.indexOf(pl.flags.insuranceCard);
      if (insIdx >= 0 && pl.hand.length < handLimitOf(state)) {
        state.discardPile.splice(insIdx, 1);
        pl.hand.push(pl.flags.insuranceCard);
        log(state, '保険証：捨てさせられたカードが手札に戻った');
      } else if (insIdx >= 0) {
        log(state, '保険証：手札が上限のため回収できなかった（回収機会はこのターン開始時のみ）');
      }
      pl.flags.insuranceClaimed = true;
      pl.flags.insuranceCard = null;
    }
    state.turnState = {
      declarationsUsed: 0,
      extraDeclarations: 0,
      noDeclare: false,
      specialsUsed: 0,
      cardEffectsUsed: 0,
      cleanupExtra: 0,
      specialBlocked: !!pl.blockSpecialNextTurn,
      armedBonus: null,
      wildArmed: false,
      jokerArmed: false
    };
    pl.blockSpecialNextTurn = false;
  }

  // 効果の対象が存在しない場合は使えない（M-03）。
  // 判定は2段階に分ける（R-08）：
  //   stage='candidate' … 候補判定。公開情報（捨て札・完成実績・スコア・枚数）と
  //     自分の手札だけで判定し、非公開情報（山札の中身・並び）には依存しない。
  //     CPUの使用判断とUIの事前表示はこちらを使う。
  //   stage='final' … 確定判定。使用時点の実状態で判定する（山札の上10枚に
  //     対象があるか等）。applyAction の検証はこちらを使う。
  function effectTargetExists(state, p, effect, stage) {
    if (!effect) return true;
    switch (effect.type) {
      case 'recover': {
        if (state.discardPile.length === 0) return false;
        if (!effect.usableOnly && !effect.cardGroup) return true;
        // フィルター（usableOnly／人物カード）を通る対象が残っているか。
        // 捨て札は公開情報なので候補判定でも使える。
        return state.discardPile.some(function (id) {
          if (effect.usableOnly && isSpentInstance(state, id)) return false;
          if (effect.cardGroup === 'person') {
            var persons = state.deckData.personCards || [];
            if (persons.indexOf(state.cards[id]) < 0) return false;
          }
          return true;
        });
      }
      case 'recoverAny':
        return state.discardPile.length > 0;
      case 'searchAny':
      case 'searchDeckTop':
        return state.deck.length > 0;
      case 'searchMissing':
        return state.deck.length > 0 && missingComponentNames(state, p, true).length > 0;
      case 'searchMissingTop': {
        // 召喚陣（Q-19／R-08）：候補判定では上10枚を覗かず、「不足カードが
        // あり、山札が空でない」ことだけを見る。確定判定でのみ、使用操作の
        // 時点で山札の上10枚に対象があるかを確認する。
        // UIは確定判定を事前の使用可否表示に使わないこと。
        if (state.deck.length === 0) return false;
        var missingTop = missingComponentNames(state, p, true);
        if (missingTop.length === 0) return false;
        if (stage !== 'final') return true;
        // 確定判定はカード名だけでなく物理カードで見る（F-04）：
        // 上10枚に対象名のカードがあっても、その実物が消費済みなら使えない。
        return topCards(state, effect.n || 10).some(function (id) {
          return missingTop.indexOf(state.cards[id]) >= 0 && !isSpentInstance(state, id);
        });
      }
      case 'searchAnimal': {
        if (stage === 'final') {
          return state.deck.some(function (id) {
            return state.deckData.animalCards.indexOf(state.cards[id]) >= 0;
          });
        }
        // 候補判定：捨て札と自分の手札に無い動物カードが残っていれば、
        // 山札に残っている可能性を否定できないため候補に残す。
        var accounted = {};
        state.discardPile.forEach(function (id) { accounted[id] = true; });
        state.players[p].hand.forEach(function (id) { accounted[id] = true; });
        return Object.keys(state.cards).some(function (id) {
          return !accounted[id] &&
            state.deckData.animalCards.indexOf(state.cards[id]) >= 0;
        });
      }
      case 'halveOpponentPattern':
        return state.players[opponentOf(p)].completed.length > 0;
      default:
        return true;
    }
  }

  // スペシャルの使用条件（special-cards-50.md の条件付きカード）。
  // 2段階判定（R-08）：specialCandidateUsable は公開情報のみの候補判定
  // （CPU・UIの事前判断用）、specialUsable は使用時点の確定判定
  // （applyAction の検証用）。物まね芸人のコピー元判定も同じ段階で再帰する。
  function specialUsableInternal(state, p, sdef, stage) {
    var pl = state.players[p];
    var opp = state.players[opponentOf(p)];
    // 物まね芸人（R-07）：コピー元の使用条件をコピー側が満たさない場合は、
    // 消費せずに使用自体を拒否する（解決側の不発処理は保険として残す）。
    // 物まね芸人同士のコピーもここで弾く。
    if (sdef.effect && sdef.effect.type === 'mimic') {
      var srcIdM = state.lastSpecialUsedBy[opponentOf(p)];
      if (!srcIdM) return false;
      var srcM = root.Agari.specials.byId[srcIdM];
      if (!srcM || (srcM.effect && srcM.effect.type === 'mimic')) return false;
      if (!specialUsableInternal(state, p, srcM, stage)) return false;
    }
    // 大食い選手権は「このターン完成宣言できない」が代償のため、
    // 完成宣言した後では使えない（M-02）
    if (sdef.effect && sdef.effect.type === 'drawNoDeclare' &&
        state.turnState && state.turnState.declarationsUsed > 0) {
      return false;
    }
    if (!effectTargetExists(state, p, sdef.effect, stage)) return false;
    switch (sdef.usableWhen) {
      case 'losing':
        return state.scores[p] < state.scores[opponentOf(p)];
      case 'opponentReach':
        return opp.completed.length === 2;
      case 'behindOnPatterns':
        return pl.completed.length < opp.completed.length;
      case 'noCompletion':
        return pl.completed.length === 0;
      case 'finalRound':
        return state.round === state.config.roundsTotal;
      case 'donden':
        // 得点差の条件に加え、半減する対象（相手の完成パターン）が要る（M-03）
        return opp.completed.length > 0 &&
          state.scores[opponentOf(p)] - state.scores[p] >= state.deckData.dondenThreshold;
      case 'opponentUsedSpecial':
        return !!state.lastSpecialUsedBy[opponentOf(p)];
      case 'rescueKeyReady': {
        return state.deckData.patterns.some(function (pat) {
          if (pat.cards.length !== 2) return false;
          var have = pat.cards.filter(function (nm) {
            return pl.hand.some(function (id) { return state.cards[id] === nm; });
          });
          return have.length === 1;
        });
      }
      default:
        return true;
    }
  }

  // 確定判定（使用時点）：applyAction の検証と、解決側の再確認はこちらを使う
  function specialUsable(state, p, sdef) {
    return specialUsableInternal(state, p, sdef, 'final');
  }

  // 候補判定（公開情報のみ）：CPUの使用判断とUIの事前表示はこちらを使う
  function specialCandidateUsable(state, p, sdef) {
    return specialUsableInternal(state, p, sdef, 'candidate');
  }

  // ===== 得点計算・ラウンド終了 =====
  // 計算順（2026-12-19 決定）：
  //   1. 基礎点：パターンの素点（どんでん返しの半減はここで基礎点に適用する）
  //   2. パターン加点：点数追加・金メダル等の加算と、ポイントカードの累積分を足す
  //   3. 割合加点：金庫の+10%を、1+2のパターン点合計に掛ける
  //   4. 小計：3にカード効果の点数を加える
  //   5. 上がった側は上がりボーナス（優勝トロフィーで2倍、大入り袋で+30%）を最後に足す。
  //      上がれなかった側・流れ時は、上がりボーナス以外の小計全体に途中点50%を適用する。
  // 端数処理（改訂3 Q-08／R-02）：割合計算はその都度、小数点以下を切り捨てる
  // （例：250点の半減＝125点、250点への金庫+10%＝+25点、125点の途中点50%＝62点）。
  function computeRoundScore(state, p, agariPlayer) {
    var pl = state.players[p];
    var patternSum = 0;
    pl.completed.forEach(function (rec) {
      // 1. 基礎点（半減は素のパターン点にだけ掛け、小数点以下切り捨て）
      var base = rec.halved ? Math.floor(rec.baseScore / 2) : rec.baseScore;
      // 2. パターン加点
      patternSum += base + rec.addBonus;
    });
    if (pl.flags.pointCard) {
      patternSum += pl.flags.pointCard.per * pl.flags.pointCard.count;
    }
    if (pl.flags.vault) {
      // 3. 割合加点（金庫：完成パターン点合計の+10%。小数点以下切り捨て）
      patternSum += Math.floor(patternSum * 0.1);
    }
    // 4. 小計
    var subtotal = patternSum + pl.roundCardPoints;
    // 試作バリアント（market-proto-spec.md 第4項）：config.scoring が指定された
    // 場合だけ基礎ボーナスと途中点倍率を差し替える。未指定時は現行値と同一。
    var scoring = state.config.scoring;
    if (agariPlayer === p) {
      // 5. 上がりボーナス
      var bonus = scoring && scoring.agariBonus != null ? scoring.agariBonus : state.deckData.agariBonus;
      var baseBonus = bonus;
      if (pl.flags.trophy) bonus *= 2;
      if (pl.flags.ooiri) bonus += Math.floor(baseBonus * 0.3); // 大入り袋：ボーナスの+30%（小数点以下切り捨て）
      return { patternSum: patternSum, subtotal: subtotal, bonus: bonus, total: subtotal + bonus };
    }
    // 上がれなかった側・流れ時：途中点（現行は50%。小数点以下切り捨て）
    var midRate = scoring && scoring.midRate != null ? scoring.midRate : 0.5;
    var half = Math.floor(subtotal * midRate);
    return { patternSum: patternSum, subtotal: subtotal, bonus: 0, total: half };
  }

  function endRound(state, agariPlayer) {
    var s0 = computeRoundScore(state, 0, agariPlayer);
    var s1 = computeRoundScore(state, 1, agariPlayer);
    state.scores[0] += s0.total;
    state.scores[1] += s1.total;
    if (agariPlayer !== null) state.agariCounts[agariPlayer]++;
    state.roundResult = {
      round: state.round,
      agariPlayer: agariPlayer, // null は流れ
      scores: [s0, s1]
    };
    log(state, agariPlayer === null
      ? 'ラウンド' + state.round + 'は流れ'
      : 'プレイヤー' + agariPlayer + 'が上がった');
    state.pendingFlow = false;
    if (state.round >= state.config.roundsTotal) {
      state.phase = 'matchEnd';
      state.matchResult = computeMatchResult(state);
    } else {
      state.phase = 'roundEnd';
    }
  }

  function computeMatchResult(state) {
    var winner = null;
    if (state.scores[0] !== state.scores[1]) {
      winner = state.scores[0] > state.scores[1] ? 0 : 1;
    } else if (state.agariCounts[0] !== state.agariCounts[1]) {
      winner = state.agariCounts[0] > state.agariCounts[1] ? 0 : 1;
    }
    return {
      winner: winner, // null は引き分け
      scores: state.scores.slice(),
      agariCounts: state.agariCounts.slice()
    };
  }

  // ===== 参照用ヘルパー（UI・CPU共用） =====
  // 回収手段が自分に残っているか（完成可否の判定用）。
  // 未使用の回収系スペシャル／手札の使用可能な回収系カードがあれば確実に残っている。
  // それらが無くても、所在不明ゾーンに使用可能な回収系カードが残っている
  // 可能性を否定できない間は「残っている」とみなす（楽観側に倒し、
  // 完成不可は確定した場合だけに使う）。
  // counts は patternStatus が数えた物理枚数の集計（消費済みを分離済み）。
  function hasRecoverAccess(state, p, counts) {
    var pl = state.players[p];
    var hasSpecial = pl.specials.some(function (s) {
      if (s.used) return false;
      var def = root.Agari.specials.byId[s.id];
      return def && (def.effect.type === 'recover' || def.effect.type === 'recoverAny');
    });
    if (hasSpecial) return true;
    var recoverNames = Object.keys(state.deckData.cardEffects).filter(function (nm) {
      var eff = cardEffectFor(state, nm);
      return eff && eff.type === 'recover';
    });
    for (var i = 0; i < recoverNames.length; i++) {
      if ((counts.handEligible[recoverNames[i]] || 0) > 0) return true;
    }
    for (var j = 0; j < recoverNames.length; j++) {
      var nm = recoverNames[j];
      // 使用可能なコピーが所在不明ゾーンに残っている可能性。
      // 集計は patternStatus と共通（使用可能な分だけを数える）：
      // 使用可能総数 − 自分の手札の使用可能分 − 捨て札の使用可能分。
      // 消費済み総数と手札・捨て札の全数を別々に引くと、捨て札にある
      // 消費済みカードを二重に差し引いてしまう（F-03）。
      var usableUnknown = (counts.total[nm] || 0) - (counts.spent[nm] || 0) -
        (counts.handEligible[nm] || 0) - (counts.discardUsable[nm] || 0);
      if (usableUnknown > 0) return true;
    }
    return false;
  }

  // パターンごとの進捗。公開情報＋自分の手札だけで計算する（相手の手札は使わない）。
  // have/missing は「宣言に使えるインスタンス」（使用済みを除く）で数える（H-02／R-01）。
  // availability は完成可否の段階表示（2026-12-19 決定。R-12で完了済みを分離）：
  //   'completed'   … 完成済み（同じパターンは1ラウンド1回まで）
  //   'completable' … 完成可能（今すぐ宣言できる）
  //   'hard'        … 入手困難（引くだけでは足りず、回収・代替手段が必要）
  //   'impossible'  … 完成不可（回収・代替手段を含めても足りないことが確定した場合のみ）
  //   'open'        … 通常の進行中（段階表示の対象外。「あと◯枚」表示を使う）
  // 完成不可の判定（R-05）：回収・代替手段として、捨て札のリシャッフル（未使用の
  // 延長戦を含む）、回収系スペシャル／カード効果、選択ドロー（繰り返し拾って
  // 掘り進められるため、必要カードが一番上でなくても捨て札の使用可能な分は
  // 見込む）、コピー機（手札にある同名カードの複製）、オールマイティ券・粘土
  // （不足1枚分の代替）をすべて見込む。残り枚数は消費済みインスタンスを
  // 除外して数え直す。厳密に不能と確定できない場合は 'hard' に倒す。
  // 相手の手札の中身や山札の並びなど非公開情報は使わない（所在不明ゾーンは
  // 「山札＋相手の手札」の合算として扱う）。
  // 上級版では各パターンに breakdown（不足カードごとの残り枚数内訳：
  // 所在不明ゾーン／捨て札／自分の手札の使用可能分）を付ける（R-05）。
  function patternStatus(state, p) {
    var pl = state.players[p];
    var eligibleNames = namesOf(state, pl.hand.filter(function (id) { return !isSpentInstance(state, id); }));
    // 物理枚数の集計（R-05）：消費済みインスタンスは使用可能な残り枚数に
    // 数えない。総数は state.cards の実インスタンス数で数えるため、
    // コピー機で生成された分も正しく反映される。
    var counts = { total: {}, spent: {}, handAll: {}, handEligible: {}, discardAll: {}, discardUsable: {} };
    Object.keys(state.cards).forEach(function (id) {
      var nm = state.cards[id];
      counts.total[nm] = (counts.total[nm] || 0) + 1;
      if (isSpentInstance(state, id)) counts.spent[nm] = (counts.spent[nm] || 0) + 1;
    });
    state.discardPile.forEach(function (id) {
      var nm = state.cards[id];
      counts.discardAll[nm] = (counts.discardAll[nm] || 0) + 1;
      if (!isSpentInstance(state, id)) counts.discardUsable[nm] = (counts.discardUsable[nm] || 0) + 1;
    });
    pl.hand.forEach(function (id) {
      var nm = state.cards[id];
      counts.handAll[nm] = (counts.handAll[nm] || 0) + 1;
      if (!isSpentInstance(state, id)) counts.handEligible[nm] = (counts.handEligible[nm] || 0) + 1;
    });
    // リシャッフルで捨て札を戻せるか（未使用の延長戦による追加リシャッフルも含む）
    var reshufflePossible = !state.reshuffled || state.extraReshuffleAvailable ||
      pl.specials.some(function (s) { return !s.used && s.id === 'enchosen'; });
    var recoveryPossible = reshufflePossible ||
      hasRecoverAccess(state, p, counts);
    // コピー機：手札にある同名カードを複製できる（未使用の場合）
    var hasCopyMachine = pl.specials.some(function (s) {
      if (s.used) return false;
      var def = root.Agari.specials.byId[s.id];
      return def && def.effect.type === 'copyCard';
    });
    // 代替手段（オールマイティ券・粘土）：パターン全体で不足1枚分まで代替できる
    var hasSubstitute = pl.specials.some(function (s) {
      if (s.used) return false;
      var def = root.Agari.specials.byId[s.id];
      return def && (def.effect.type === 'wildSubstitute' || def.effect.type === 'joker');
    }) || !!(state.turnState && state.current === p &&
      (state.turnState.wildArmed || state.turnState.jokerArmed));
    var advanced = state.config.mode === 'advanced';
    return state.deckData.patterns.map(function (pat) {
      var rest = pat.cards.slice();
      var have = [];
      eligibleNames.forEach(function (nm) {
        var i = rest.indexOf(nm);
        if (i >= 0) { rest.splice(i, 1); have.push(nm); }
      });
      var completedCount = pl.completed.filter(function (r) { return r.patternId === pat.id; }).length;
      var availability;
      var breakdown = null;
      if (completedCount > 0) {
        availability = 'completed'; // 完成済みは完成不可とは別分類（R-12）
      } else if (rest.length === 0) {
        availability = 'completable';
      } else {
        var need = multisetOf(rest);
        var shortfall = 0, hard = false;
        breakdown = [];
        Object.keys(need).forEach(function (nm) {
          // 所在不明ゾーン（山札＋相手の手札）のうち使用可能な分だけを数える。
          // 消費済みインスタンスは、どのゾーンにあっても算入しない（R-05）。
          var handSpent = (counts.handAll[nm] || 0) - (counts.handEligible[nm] || 0);
          var discardSpent = (counts.discardAll[nm] || 0) - (counts.discardUsable[nm] || 0);
          var unknownAll = (counts.total[nm] || 0) - (counts.handAll[nm] || 0) - (counts.discardAll[nm] || 0);
          var spentUnknown = (counts.spent[nm] || 0) - handSpent - discardSpent;
          var usableUnknown = Math.max(0, unknownAll - spentUnknown);
          // 捨て札から取れる分：回収・リシャッフル手段がある場合は使用可能な
          // 捨て札の全数。選択ドローONの場合は、繰り返し拾って掘り進められる
          // ため、一番上でなくても完成不可にはしない（R-05）。選択ドローOFFで
          // 回収手段も無い場合は捨て札からは取れない。
          var fromDiscard = (recoveryPossible || state.config.choiceDraw)
            ? (counts.discardUsable[nm] || 0) : 0;
          var copyBonus = (hasCopyMachine && (counts.handEligible[nm] || 0) > 0) ? 1 : 0;
          var obtainable = usableUnknown + fromDiscard + copyBonus;
          if (obtainable < need[nm]) shortfall += need[nm] - obtainable;
          else if (usableUnknown + copyBonus < need[nm]) hard = true;
          breakdown.push({
            name: nm,
            need: need[nm],
            unknown: usableUnknown,
            discard: counts.discardUsable[nm] || 0,
            inHand: counts.handEligible[nm] || 0
          });
        });
        if (shortfall > 0) {
          // 不足が合計1枚分だけで代替手段が残っていれば、不能とは確定できない
          availability = (shortfall === 1 && hasSubstitute) ? 'hard' : 'impossible';
        } else {
          availability = hard ? 'hard' : 'open';
        }
      }
      var entry = {
        patternId: pat.id,
        name: pat.name,
        score: pat.score,
        have: have,
        missing: rest,
        completable: rest.length === 0 && completedCount === 0,
        completedCount: completedCount,
        availability: availability
      };
      if (advanced) entry.breakdown = breakdown;
      return entry;
    });
  }

  // 必要カード名の並びに対して、対象インスタンスから割り当てを1つ作る
  function allocateInstances(state, neededNames, eligibleIds) {
    var used = {};
    var ids = [];
    for (var i = 0; i < neededNames.length; i++) {
      var nm = neededNames[i];
      var chosen = null;
      for (var j = 0; j < eligibleIds.length; j++) {
        if (!used[eligibleIds[j]] && state.cards[eligibleIds[j]] === nm) { chosen = eligibleIds[j]; break; }
      }
      if (chosen === null) return null;
      used[chosen] = true;
      ids.push(chosen);
    }
    return ids;
  }

  // 宣言に使えるインスタンス（使用済みを除いた手札。判定はラウンド全体の管理で統一。R-01）
  function declarationEligibleIds(state, p) {
    var pl = state.players[p];
    return pl.hand.filter(function (id) { return !isSpentInstance(state, id); });
  }

  // 完成可能なパターンについて、宣言に使うインスタンスの割り当てを1つ返す。
  // 共有カードの二重充当はインスタンス単位の消費で防ぐ。
  // 同じパターンを完了済みの場合は null（1ラウンド1回まで）。
  function findDeclaration(state, p, patternId) {
    var pl = state.players[p];
    var pattern = findPattern(state, patternId);
    if (!pattern) return null;
    if (pl.completed.some(function (r) { return r.patternId === patternId; })) return null;
    return allocateInstances(state, pattern.cards, declarationEligibleIds(state, p));
  }

  // 合法な完成宣言の候補を全て列挙する（C-01。CPUとUIの共用）。
  // 戻り値：[{ patternId, cardIds, usesJoker, usesWild, score }]
  // 粘土（ワイルド）／オールマイティ券（ジョーカー）が武装されている場合は、
  // それらを使う候補も含める。同一パターンの2回目と使用済みインスタンスは含めない。
  // フェイズ・手番・残り宣言回数の検証（R-10）：宣言できる状態でなければ空配列を返す
  // （相手のターン・宣言済みで回数を使い切った後・ラウンド終了後など）。
  function listLegalDeclarations(state, p) {
    if (state.phase !== 'action' || state.current !== p) return [];
    var tsCheck = state.turnState;
    if (!tsCheck || tsCheck.noDeclare ||
        tsCheck.declarationsUsed >= 1 + tsCheck.extraDeclarations) return [];
    var pl = state.players[p];
    var eligible = declarationEligibleIds(state, p);
    var ts = state.turnState;
    var out = [];
    state.deckData.patterns.forEach(function (pattern) {
      if (pl.completed.some(function (r) { return r.patternId === pattern.id; })) return;
      var plain = allocateInstances(state, pattern.cards, eligible);
      if (plain) {
        out.push({ patternId: pattern.id, cardIds: plain, usesJoker: false, usesWild: false, score: pattern.score });
        return;
      }
      if (!ts) return;
      var i, reduced, key, ids;
      if (ts.jokerArmed) {
        // 構成カードが1枚分欠けた状態で完成できる組み合わせを探す
        var triedJ = {};
        for (i = 0; i < pattern.cards.length; i++) {
          reduced = pattern.cards.slice();
          reduced.splice(i, 1);
          key = reduced.slice().sort().join('|');
          if (triedJ[key]) continue;
          triedJ[key] = true;
          ids = allocateInstances(state, reduced, eligible);
          if (ids) {
            out.push({ patternId: pattern.id, cardIds: ids, usesJoker: true, usesWild: false, score: pattern.score });
            return;
          }
        }
      }
      if (ts.wildArmed) {
        // 手札の1枚を任意の構成カード1枚分として扱う組み合わせを探す
        var triedW = {};
        for (i = 0; i < pattern.cards.length; i++) {
          reduced = pattern.cards.slice();
          reduced.splice(i, 1);
          key = reduced.slice().sort().join('|');
          if (triedW[key]) continue;
          triedW[key] = true;
          ids = allocateInstances(state, reduced, eligible);
          if (!ids) continue;
          var usedW = {};
          ids.forEach(function (id) { usedW[id] = true; });
          var substitute = null;
          for (var m = 0; m < eligible.length; m++) {
            if (!usedW[eligible[m]]) { substitute = eligible[m]; break; }
          }
          if (substitute !== null) {
            out.push({ patternId: pattern.id, cardIds: ids.concat([substitute]), usesJoker: false, usesWild: true, score: pattern.score });
            return;
          }
        }
      }
    });
    return out;
  }

  // そのマッチの設定で実際に有効なカード個別効果を返す（なければ null）。
  // cardEffectFor（CPU・UI向け）と applyAction の cardEffect 検証で共用する。
  function cardEffectFor(state, cardName) {
    var def = state.deckData.cardEffects[cardName];
    if (!def) return null;
    if (state.config.mode === 'simple') {
      // 再設計テーブル（simple-effects-redesign-spec.md／正式採用仕様で確定版に
      // 更新）が指定されたマッチでは、シンプル版の効果はテーブル側を正とする。
      if (state.config.simpleFx === 'redesign') {
        var table = root.Agari.simpleRedesign && root.Agari.simpleRedesign[state.config.deckId];
        // 設計検証用変種（simple-full-adoption-spec.md）：fxVariant 指定時は
        // 変種テーブルを正とする
        if (state.config.fxVariant) {
          table = root.Agari.simpleRedesignVariants && root.Agari.simpleRedesignVariants[state.config.fxVariant];
        }
        var entry = table && table[cardName];
        return entry ? entry.effect : null;
      }
      if (def.simple === 'same') return def.effect;
      if (def.simple) return def.simple;
      return null;
    }
    return def.effect;
  }

  var api = {
    MODES: MODES,
    HAND_LIMIT: HAND_LIMIT,
    handLimit: handLimitOf,
    SHIELD_LIMIT: SHIELD_LIMIT,
    roundsFor: roundsFor,
    createMatch: createMatch,
    createMatchForTest: createMatchForTest,
    startMatch: startMatch,
    nextRound: nextRound,
    applyAction: applyAction,
    patternStatus: patternStatus,
    findDeclaration: findDeclaration,
    listLegalDeclarations: listLegalDeclarations,
    cardEffectFor: cardEffectFor,
    specialUsable: specialUsable,
    specialCandidateUsable: specialCandidateUsable,
    validateSingleSelection: validateSingleSelection,
    cancelError: cancelError,
    isCancelError: isCancelError,
    barrierActive: barrierActive,
    isRuleViolation: isRuleViolation,
    isSpentInstance: isSpentInstance,
    validateSelection: validateSelection,
    chooseSpecials: chooseSpecials,
    setSpecials: setSpecials,
    computeRoundScore: computeRoundScore,
    computeMatchResult: computeMatchResult
  };
  root.Agari = root.Agari || {};
  root.Agari.game = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
