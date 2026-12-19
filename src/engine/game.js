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
      scoreDisplay: 'list'          // デッキ別得点表を一覧表示（表示のみの差。数値は共通）
    },
    advanced: {
      cardEffectScope: 'all',       // 全251枚が有効
      effectFrames: 'combined',     // スペシャル＋カード効果で合計1回まで（spec-v3 #13）
      specialPool: 'all',           // 候補から自選5枚
      scoreDisplay: 'perPattern'
    }
  };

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

  function floor10(x) { return Math.floor(x / 10) * 10; }

  // ===== マッチ生成 =====
  // config: { mode:'simple'|'advanced', choiceDraw:bool（既定true）, rounds:number | length:'quick'|'short'|'standard',
  //           deckId:'deck1', seed:number }
  // スペシャルは開始APIでは指定できない（常に候補プールからランダム配布。H-03）。
  // 自選・強制配布は開始後に setSpecials（検証つき）で行う。
  function createMatch(config) {
    config = config || {};
    var deckData = root.Agari.decks[config.deckId || 'deck1'];
    if (!deckData) throw new Error('unknown deck: ' + config.deckId);
    var mode = config.mode || 'simple';
    var modeConfig = MODES[mode];
    if (!modeConfig) throw new Error('unknown mode: ' + mode);
    if (config.specials != null) {
      throw ruleError('createMatch: specials cannot be specified here; use setSpecials');
    }
    // 入力検証（M-05）：不正なラウンド数と、モード／デッキ別に無効な試合長を拒否する
    var rounds;
    if (config.rounds != null) {
      // TODO: 上限10は暫定の安全ガード（正本の試合長は最大5ラウンド）。
      // カスタムラウンド数を正式に認めるかは仕様確認待ち。
      if (!Number.isInteger(config.rounds) || config.rounds < 1 || config.rounds > 10) {
        throw ruleError('createMatch: invalid rounds ' + config.rounds);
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
        deckId: deckData.id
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
      cards: {},          // instanceId -> カード名
      instanceSeq: 0,
      totalInstances: 0,  // コピー機で増えた分も含む総数（不変条件チェック用）
      reshuffled: false,
      extraReshuffleAvailable: false,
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
    startRound(state);
    return state;
  }

  function newPlayer() {
    return {
      hand: [],
      completed: [],       // { patternId, cardIds, baseScore, addBonus, halved }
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

  // 検証つきのスペシャル差し替え（H-03）。
  // 通常のマッチ開始（createMatch）は外部指定を受け付けず常にランダム配布とし、
  // 上級版UIの自選やテスト用の強制配布は、開始APIと分けたこの関数経由でのみ行う。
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
    state.pendingFlow = false;
    state.pendingDrawDelta = [0, 0];
    state.lastSpecialUsedBy = [null, null];
    state.roundResult = null;

    for (var p = 0; p < 2; p++) {
      var pl = state.players[p];
      pl.hand = [];
      pl.completed = [];
      pl.shields = [];
      pl.roundCardPoints = 0;
      pl.nextDrawBonus = 0;
      pl.blockSpecialNextTurn = false;
      pl.barrier = null;
      pl.flags = {};
      pl.knowledge = [];
    }
    // 配札
    for (var d = 0; d < deckData.initialHand; d++) {
      for (var q = 0; q < 2; q++) {
        state.players[q].hand.push(state.deck.pop());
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
        default:
          return null;
      }
    };
  }

  function ask(state, decide, player, query) {
    var fn = decide || defaultDecide(state);
    return fn(player, query);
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

  // 妨害（相手の手札を捨てさせる系）への受け方を解決する。
  // 戻り値：'barrier' | 'shield' | 'standin' | 'none'
  // standin は「ランダムに捨てさせる」妨害専用（身代わり人形。シールドは消費されない。spec-v3 第3-6項）。
  function disruptionGuard(state, target, isRandomDiscard) {
    var pl = state.players[target];
    if (barrierActive(state, target)) return 'barrier';
    if (isRandomDiscard && pl.flags.standIn) {
      pl.flags.standIn = false;
      return 'standin';
    }
    if (pl.shields.length > 0) {
      // 期限付きシールドから先に消費する
      var idx = pl.shields.findIndex(function (s) { return s.temporary; });
      pl.shields.splice(idx >= 0 ? idx : 0, 1);
      return 'shield';
    }
    return 'none';
  }

  // 妨害で手札から捨てさせられたカードを保険証の記録対象にする（最初の1枚だけ。spec-v3 第3-6項）
  function recordInsurance(state, target, instanceId) {
    var pl = state.players[target];
    if (pl.flags.insurance && !pl.flags.insuranceCard) {
      pl.flags.insuranceCard = instanceId;
    }
  }

  // 相手の手札からランダムにn枚捨てさせる（妨害の基本形）
  function discardOpponentRandom(state, actor, n, decide) {
    var target = opponentOf(actor);
    var guard = disruptionGuard(state, target, true);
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
    var guard = disruptionGuard(state, target, false);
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
  // TODO: シールドで防げるかは未確定（special-cards-50.md の申し送り事項）。
  // 結界では防げる（spec-v3 第3-6項で「受ける妨害」に含めると明記）ため、結界のみチェックする。
  function drawReductionOpponent(state, actor, n) {
    var target = opponentOf(actor);
    if (barrierBlocksDisruption(state, target)) return;
    state.pendingDrawDelta[target] -= n;
    log(state, '相手の次のドローを' + n + '枚減らした');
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
      case 'draw':
        drawCards(state, actor, effect.n);
        break;
      case 'drawBoth':
        drawCards(state, actor, effect.self);
        drawCards(state, opp, effect.opponent);
        break;
      case 'drawThenDiscard': {
        drawCards(state, actor, effect.draw);
        var cnt = Math.min(effect.discard, pl.hand.length);
        if (cnt > 0) {
          // 検証を通してから捨てる（不正な選択では1枚も捨てない。H-05）
          var ids = validateSelection(
            ask(state, decide, actor, { kind: 'discardFromHand', count: cnt }),
            pl.hand, cnt);
          ids.forEach(function (id) { moveHandToDiscard(state, actor, id); });
        }
        break;
      }
      case 'drawReturnBottom': {
        drawCards(state, actor, effect.draw);
        if (pl.hand.length > 0) {
          var back = ask(state, decide, actor, { kind: 'returnToBottom', count: effect.back });
          if (back && pl.hand.indexOf(back) >= 0) {
            pl.hand.splice(pl.hand.indexOf(back), 1);
            state.deck.unshift(back);
          }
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
        var take = ask(state, decide, actor, { kind: 'pickFromTop', cards: top });
        if (top.indexOf(take) < 0) take = top[top.length - 1];
        top.forEach(function (id) { removeFromDeck(state, id); });
        top.forEach(function (id) { if (id !== take) state.deck.unshift(id); });
        pl.hand.push(take);
        break;
      }
      case 'takeFromTop': {
        if (!ensureDeck(state)) break;
        var top2 = topCards(state, effect.n);
        if (top2.length === 0) break;
        var pick = ask(state, decide, actor, { kind: 'pickFromTop', cards: top2 });
        if (top2.indexOf(pick) < 0) pick = top2[top2.length - 1];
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
          var pick3 = ask(state, decide, actor, { kind: 'pickFromTop', cards: cands });
          if (cands.indexOf(pick3) < 0) pick3 = cands[0];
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
        var want = ask(state, decide, actor, { kind: 'searchPick', candidates: names });
        var inst = findInDeck(state, want);
        if (inst) {
          removeFromDeck(state, inst);
          pl.hand.push(inst);
          state.deck = R.shuffle(state.rng, state.deck);
        }
        break;
      }
      case 'searchTopNamed': {
        var names2 = distinctPatternCardNames(state);
        var want2 = ask(state, decide, actor, { kind: 'declareName', candidates: names2 });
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
        var want3 = ask(state, decide, actor, { kind: 'searchPick', candidates: names3 });
        var inst3 = findInDeck(state, want3);
        if (inst3) { removeFromDeck(state, inst3); state.deck.push(inst3); }
        break;
      }
      case 'searchMissing': {
        var missing = missingComponentNames(state, actor, true);
        if (missing.length === 0) break;
        var want4 = ask(state, decide, actor, { kind: 'searchPick', candidates: missing });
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
          var pick5 = ask(state, decide, actor, { kind: 'pickFromTop', cards: cands5 });
          if (cands5.indexOf(pick5) < 0) pick5 = cands5[0];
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
        drawReductionOpponent(state, actor, effect.n);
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
        var give = ask(state, decide, actor, { kind: 'giveCard' });
        if (pl.hand.indexOf(give) < 0) give = pl.hand[0];
        var takeIdx = R.nextInt(state.rng, oHand2.length);
        var theirs = oHand2[takeIdx];
        pl.hand.splice(pl.hand.indexOf(give), 1);
        oHand2.splice(takeIdx, 1);
        pl.hand.push(theirs);
        oHand2.push(give);
        break;
      }
      case 'recover': {
        if (state.discardPile.length === 0) break;
        var rid;
        if (effect.mode === 'choice') {
          rid = ask(state, decide, actor, { kind: 'pickFromDiscard', cards: state.discardPile.slice() });
          if (state.discardPile.indexOf(rid) < 0) rid = state.discardPile[state.discardPile.length - 1];
        } else {
          rid = R.pick(state.rng, state.discardPile);
        }
        state.discardPile.splice(state.discardPile.indexOf(rid), 1);
        pl.hand.push(rid);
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
        var guard2 = disruptionGuard(state, target2, false);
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
        var guard3 = disruptionGuard(state, opp, false);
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
        var victim = ask(state, decide, actor, { kind: 'pickFromTop', cards: look });
        if (look.indexOf(victim) < 0) victim = look[0];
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
        var targetRec = ask(state, decide, actor, { kind: 'pickOpponentPattern', patterns: oComp.map(function (r) { return r.patternId; }) });
        var rec = oComp.filter(function (r) { return r.patternId === targetRec; })[0] || oComp[oComp.length - 1];
        rec.halved = true;
        log(state, 'どんでん返し：相手の「' + rec.patternId + '」の得点を半分にした');
        break;
      }
      case 'copyCard': {
        if (pl.hand.length === 0) break;
        var target5 = ask(state, decide, actor, { kind: 'copyTarget', cards: pl.hand.slice() });
        if (pl.hand.indexOf(target5) < 0) target5 = pl.hand[0];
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
          var pick7 = ask(state, decide, actor, { kind: 'pickFromTop', cards: cands7 });
          if (cands7.indexOf(pick7) < 0) pick7 = cands7[0];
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
        if (!src || src.effect.type === 'mimic') break;
        // TODO: コピーした効果の使用条件（R系等）を自分が満たす必要があるかは
        // special-cards-50.md の整理（満たさなければ使えない）に合わせ、usableWhen の再判定は
        // 使用可否チェック側で行う。ここでは効果だけを解決する。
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
  function missingComponentNames(state, p, requireProgress) {
    var pl = state.players[p];
    var handNames = {};
    pl.hand.forEach(function (id) { handNames[state.cards[id]] = (handNames[state.cards[id]] || 0) + 1; });
    var out = {};
    state.deckData.patterns.forEach(function (pat) {
      var haveAny = pat.cards.some(function (nm) { return handNames[nm] > 0; });
      if (requireProgress && !haveAny) return;
      pat.cards.forEach(function (nm) { if (!handNames[nm]) out[nm] = true; });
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
  // TODO: 同じパターンを同じラウンドで2回完成できるかは正本で未定義。現状は許可している
  // （コピー数が2〜3枚のため自然に回数が限られる）。設計確認が必要。
  function matchDeclaration(state, p, pattern, cardIds) {
    var pl = state.players[p];
    var handSet = {};
    pl.hand.forEach(function (id) { handSet[id] = true; });
    var seen = {};
    for (var i = 0; i < cardIds.length; i++) {
      if (!handSet[cardIds[i]] || seen[cardIds[i]]) return { ok: false };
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
  function applyAction(state, action, decide) {
    if (state.phase === 'matchEnd' || state.phase === 'roundEnd') {
      throw ruleError('round/match already ended');
    }
    var p = state.current;
    var pl = state.players[p];
    switch (action.type) {
      case 'draw': {
        if (state.phase !== 'draw') throw ruleError('draw: not in draw phase');
        beginTurn(state, p);
        var wantMixed = state.config.choiceDraw && action.choice === 'mixed';
        if (action.choice === 'mixed' && !state.config.choiceDraw) {
          throw ruleError('draw: choice draw is OFF');
        }
        var count = 2 + pl.nextDrawBonus + state.pendingDrawDelta[p];
        pl.nextDrawBonus = 0;
        state.pendingDrawDelta[p] = 0;
        if (count < 1) count = 1; // 減らされても最低1枚は引ける（spec-v3 第3-3項4）
        if (wantMixed && state.discardPile.length > 0 && count >= 1) {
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
        action.cardIds.forEach(function (id) { moveHandToDiscard(state, p, id); });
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
        if (pl.completed.length >= 3) {
          // TODO: 3つ目の効果解決中に山札が尽きて流れ条件に触れた場合の優先順位は正本で未定義。
          // ここでは「上がりが先に成立した」として上がりを優先している。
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
        var cardName = state.cards[instId];
        var def = state.deckData.cardEffects[cardName];
        if (!def) throw ruleError('cardEffect: no effect defined for ' + cardName);
        var effect = null;
        if (state.config.mode === 'simple') {
          if (def.simple === 'same') effect = def.effect;
          else if (def.simple) effect = def.simple;
          else throw ruleError('cardEffect: not available in simple mode');
        } else {
          effect = def.effect;
        }
        moveHandToDiscard(state, p, instId); // 使ったカードは捨てる（使い切り）
        state.turnState.cardEffectsUsed++;
        log(state, 'カード効果を使った：' + cardName);
        resolveEffect(state, p, effect, { usedCardName: cardName }, decide);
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
        if (state.pendingFlow) endRound(state, null);
        return state;
      }
      case 'endTurn': {
        if (state.phase !== 'action') throw ruleError('endTurn: not in action phase');
        var discards = action.discards || [];
        var required = Math.max(0, pl.hand.length - HAND_LIMIT) + state.turnState.cleanupExtra;
        if (discards.length < required) {
          throw ruleError('endTurn: must discard at least ' + required + ' card(s)');
        }
        if (pl.hand.length - discards.length > HAND_LIMIT) {
          throw ruleError('endTurn: hand exceeds limit ' + HAND_LIMIT);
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

  // スペシャルの使用条件（special-cards-50.md の条件付きカード）
  function specialUsable(state, p, sdef) {
    var pl = state.players[p];
    var opp = state.players[opponentOf(p)];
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
        return state.scores[opponentOf(p)] - state.scores[p] >= state.deckData.dondenThreshold;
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

  // ===== 得点計算・ラウンド終了 =====
  function computeRoundScore(state, p, agariPlayer) {
    var pl = state.players[p];
    var patternSum = 0;
    pl.completed.forEach(function (rec) {
      // どんでん返し：半減は素のパターン点にだけ掛け、加算系はその後に足す
      var base = rec.halved ? floor10(rec.baseScore / 2) : rec.baseScore;
      patternSum += base + rec.addBonus;
    });
    if (pl.flags.vault) {
      // 金庫（v3割合型）：そのラウンドの完成パターン点合計の+10%
      // TODO: +10%の対象に点数追加・金メダル等の加算分を含むか、途中点50%との適用順は正本で未定義。
      // ここでは加算分を含む合計に掛け、途中点はその後に計算している。
      patternSum += floor10(patternSum * 0.1);
    }
    var subtotal = patternSum + pl.roundCardPoints;
    if (pl.flags.pointCard) {
      subtotal += pl.flags.pointCard.per * pl.flags.pointCard.count;
    }
    if (agariPlayer === p) {
      var bonus = state.deckData.agariBonus;
      var baseBonus = bonus;
      if (pl.flags.trophy) bonus *= 2;
      if (pl.flags.ooiri) bonus += Math.floor(baseBonus * 0.3); // 大入り袋：ボーナスの+30%（v3割合型）
      return { patternSum: patternSum, subtotal: subtotal, bonus: bonus, total: subtotal + bonus };
    }
    // 上がれなかった側・流れ時：途中点50%（10点未満切り捨て）
    // TODO: 途中点50%の対象にカード効果の点数・ポイントカード・金庫分を含むかは正本で未定義。
    // ここでは小計全体に50%を掛けている。
    var half = floor10(subtotal / 2);
    return { patternSum: patternSum, subtotal: subtotal, bonus: 0, total: half };
  }

  function endRound(state, agariPlayer) {
    // 保険証：妨害で捨てさせられた最初の1枚がラウンド終了時に手札に戻る（spec-v3 第3-6項）
    // TODO: 戻るカードの所在がリセット効果等で変わった場合の処理順は実装前に細則として
    // 固定するとされている。ここでは「捨て札にある場合のみ戻す」としている。
    var insuranceReturns = [null, null];
    for (var p = 0; p < 2; p++) {
      var pl = state.players[p];
      if (pl.flags.insuranceCard) {
        var idx = state.discardPile.indexOf(pl.flags.insuranceCard);
        if (idx >= 0) {
          state.discardPile.splice(idx, 1);
          pl.hand.push(pl.flags.insuranceCard);
          insuranceReturns[p] = pl.flags.insuranceCard;
        }
      }
    }
    var s0 = computeRoundScore(state, 0, agariPlayer);
    var s1 = computeRoundScore(state, 1, agariPlayer);
    state.scores[0] += s0.total;
    state.scores[1] += s1.total;
    if (agariPlayer !== null) state.agariCounts[agariPlayer]++;
    state.roundResult = {
      round: state.round,
      agariPlayer: agariPlayer, // null は流れ
      scores: [s0, s1],
      insuranceReturns: insuranceReturns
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
  // パターンごとの進捗。公開情報＋自分の手札だけで計算する（相手の手札は使わない）。
  function patternStatus(state, p) {
    var pl = state.players[p];
    var handNames = namesOf(state, pl.hand);
    return state.deckData.patterns.map(function (pat) {
      var rest = pat.cards.slice();
      var have = [];
      handNames.forEach(function (nm) {
        var i = rest.indexOf(nm);
        if (i >= 0) { rest.splice(i, 1); have.push(nm); }
      });
      return {
        patternId: pat.id,
        name: pat.name,
        score: pat.score,
        have: have,
        missing: rest,
        completable: rest.length === 0,
        completedCount: pl.completed.filter(function (r) { return r.patternId === pat.id; }).length
      };
    });
  }

  // 完成可能なパターンについて、宣言に使うインスタンスの割り当てを1つ返す。
  // 共有カードの二重充当はインスタンス単位の消費で防ぐ。非共有カードを優先して充てる。
  function findDeclaration(state, p, patternId) {
    var pl = state.players[p];
    var pattern = findPattern(state, patternId);
    if (!pattern) return null;
    var membership = {};
    state.deckData.patterns.forEach(function (pat) {
      pat.cards.forEach(function (nm) { membership[nm] = (membership[nm] || 0) + 1; });
    });
    var used = {};
    var ids = [];
    for (var i = 0; i < pattern.cards.length; i++) {
      var nm = pattern.cards[i];
      var cands = pl.hand.filter(function (id) {
        return !used[id] && state.cards[id] === nm;
      });
      if (cands.length === 0) return null;
      // そのパターン専用に近いインスタンスから使う（共有の温存は呼び出し側の判断材料として
      // ここでは単純に先頭を取る。高度な割り当てはCPU側で行う）
      var chosen = cands[0];
      used[chosen] = true;
      ids.push(chosen);
    }
    return ids;
  }

  function cardEffectFor(state, cardName) {
    var def = state.deckData.cardEffects[cardName];
    if (!def) return null;
    if (state.config.mode === 'simple') {
      if (def.simple === 'same') return def.effect;
      if (def.simple) return def.simple;
      return null;
    }
    return def.effect;
  }

  var api = {
    MODES: MODES,
    HAND_LIMIT: HAND_LIMIT,
    SHIELD_LIMIT: SHIELD_LIMIT,
    roundsFor: roundsFor,
    createMatch: createMatch,
    nextRound: nextRound,
    applyAction: applyAction,
    patternStatus: patternStatus,
    findDeclaration: findDeclaration,
    cardEffectFor: cardEffectFor,
    specialUsable: specialUsable,
    barrierActive: barrierActive,
    isRuleViolation: isRuleViolation,
    validateSelection: validateSelection,
    setSpecials: setSpecials,
    computeRoundScore: computeRoundScore
  };
  root.Agari = root.Agari || {};
  root.Agari.game = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
