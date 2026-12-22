// UI結合コア（DOM非依存）。ブラウザ画面（web/ui.js）と Node の結合テスト
// （test/ui-integration.test.js）の両方から使う、対戦の進行ロジック。
// エンジン（src/engine/）には一切手を入れず、公開APIだけで駆動する。
//
// プレイヤーの選択は decide コールバックで受ける。エンジンは同期的で、
// decide が例外を投げると applyAction が状態を巻き戻す。その性質を使い、
// 「質問が出たら一時停止し、回答を得てから同じアクションを最初から
// やり直す（過去の回答は順番に再生する）」方式で非同期な画面操作とつなぐ。
// エンジンは決定的（シード管理）なので、同じ回答列では同じ質問列が再現される。
(function (root) {
  'use strict';

  var G = root.Agari.game;
  var CPU = root.Agari.cpu;

  var HUMAN = 0;
  var CPU_PLAYER = 1;

  // 一時停止を表すマーカー（例外として投げ、applyAction の巻き戻しに乗せる）
  var SUSPEND = { agariUiSuspend: true };

  function isSuspend(e) { return e === SUSPEND; }

  // ===== セッション =====
  // opts: { mode:'simple'|'advanced', deckId, length:'quick'|'short'|'standard',
  //         choiceDraw:bool, cpuLevel:'weak'|'normal'|'strong', seed }
  // 戻り値の session.state がエンジンのゲーム状態そのもの。
  function createSession(opts) {
    var state = G.createMatch({
      mode: opts.mode || 'simple',
      deckId: opts.deckId || 'deck1',
      length: opts.length || 'standard',
      choiceDraw: opts.choiceDraw !== false,
      seed: opts.seed == null ? 1 : opts.seed
    });
    // levels[0] は「CPUターン中にプレイヤー側へ来た質問への自動応答」の
    // 判断レベルとして使う（'normal' 固定）。levels[1] が CPU の強さ。
    var levels = ['normal', opts.cpuLevel || 'normal'];
    var session = {
      state: state,
      levels: levels,
      human: HUMAN,
      cpu: CPU_PLAYER,
      cpuLevel: levels[1],
      // CPU側の質問（防御選択など）への回答器。state を掴むので生成は開始後。
      cpuDecide: CPU.makeDecide(state, levels),
      // CPUターン中に自動応答したプレイヤー側質問の記録（画面のログ表示用）
      autoNotes: []
    };
    return session;
  }

  // 上級版のスペシャル自選（setup フェイズのみ。エンジン側で検証される）
  function chooseSpecials(session, ids) {
    G.chooseSpecials(session.state, HUMAN, ids);
  }

  // 対戦開始（スペシャル確定 → 配札。Q-22 の開始順序）
  function startMatch(session) {
    G.startMatch(session.state);
  }

  // ===== アクション実行（一時停止つき） =====
  // 使い方：
  //   var runner = AgariUI.startAction(session, action);
  //   AgariUI.stepAction(session, runner);
  //   runner.query が立っていたら、その質問に AgariUI.answerAction(runner, answer)
  //   で答えてから stepAction をもう一度呼ぶ。runner.done で完了。
  //   runner.error が立っていたらルール違反などの失敗（状態は巻き戻し済み）。
  // 質問への回答をやめる（runner を捨てる）＝アクションのキャンセルになる。
  // ただし非公開情報を開示する質問（query.discloses）では、画面側で
  // キャンセルさせないこと（Q-21：開示後のキャンセル不可）。
  function startAction(session, action) {
    return { action: action, answers: [], done: false, error: null, query: null, queryHand: null };
  }

  function stepAction(session, runner) {
    var idx = 0;
    var decide = function (player, query) {
      if (player !== session.human) return session.cpuDecide(player, query);
      if (idx < runner.answers.length) return runner.answers[idx++];
      runner.query = query;
      // 質問が出た瞬間の手札を凍結して渡す。SUSPEND で巻き戻された後の
      // 状態では、効果解決中の手札（引いた直後など）と食い違うため、
      // 手札から選ぶ質問ではこちらを候補として使うこと。
      runner.queryHand = session.state.players[player].hand.slice();
      throw SUSPEND;
    };
    try {
      G.applyAction(session.state, runner.action, decide);
      runner.done = true;
      runner.query = null;
    } catch (e) {
      if (isSuspend(e)) {
        // runner.query に未回答の質問が入っている。状態は巻き戻し済み。
      } else {
        runner.done = true;
        runner.error = e;
        runner.query = null;
      }
    }
    return runner;
  }

  function answerAction(runner, answer) {
    runner.answers.push(answer);
    runner.query = null;
  }

  // ===== CPUターン =====
  // cpu.takeTurn は同期的に1ターン分を進める。CPUターン中にプレイヤー側へ
  // 質問が来る場合（防御方法の選択、捨てさせられるカードの選択、手札上限の
  // 整理）は、エンジンの takeTurn が同期的で割り込めないため、'normal'
  // レベルの判断で自動応答し、記録を session.autoNotes に残す
  // （画面側はこれをログに表示する）。
  function runCpuTurn(session) {
    var state = session.state;
    session.autoNotes = [];
    var decide = function (player, query) {
      var ans = session.cpuDecide(player, query);
      if (player === session.human) {
        session.autoNotes.push({ kind: query.kind, query: query, answer: ans });
      }
      return ans;
    };
    CPU.takeTurn(state, session.levels, decide);
    return session.autoNotes;
  }

  // ===== CPUターンの段階再生（UI再設計3 仕様3項） =====
  // CPUターンを1手ずつ画面に見せるため、まず現在の状態の複製の上で
  // takeTurn を丸ごと試行し（プレビュー）、成功したアクションごとに
  // 「その直後の状態の複製」をステップとして記録する。画面側はステップを
  // 順に session.state へ差し替えて描画し、最後の状態を本物として確定する。
  // 複製はエンジンの巻き戻し用複製と同じ方針：deckData と ModeConfig は
  // 共有の読み取り専用参照なので複製せず保持し、それ以外は深く複製する。
  // 乱数状態（{s} のプレーンオブジェクト）も複製に含まれるため、プレビューと
  // 確定後の続きは決定的に一致する。
  function cloneUiState(state) {
    var keepDeck = state.deckData;
    var keepMode = state.config && state.config.modeConfig;
    function cl(v) {
      if (v === keepDeck || v === keepMode) return v;
      if (Array.isArray(v)) return v.map(cl);
      if (v && typeof v === 'object') {
        var o = {};
        Object.keys(v).forEach(function (k) { o[k] = cl(v[k]); });
        return o;
      }
      return v;
    }
    return cl(state);
  }

  // プレビュー実行。戻り値：
  //   { steps: [{ action:{type,...}, state, notes:[...] }], finalState }
  // steps は「ドロー／スペシャル／宣言／カード効果／ターン終了」の
  // 成功したアクション単位。notes はそのアクション中に自動応答した
  // プレイヤー側質問の記録（従来の autoNotes と同じ形式）。
  // 失敗時は null（呼び出し側は従来の一括実行にフォールバックする）。
  function beginCpuTurnPlayback(session) {
    var preview = cloneUiState(session.state);
    var decideForPreview = CPU.makeDecide(preview, session.levels);
    var steps = [];
    var pendingNotes = [];
    var decide = function (player, query) {
      var ans = decideForPreview(player, query);
      if (player === session.human) {
        pendingNotes.push({ kind: query.kind, query: query, answer: ans });
      }
      return ans;
    };
    var origApply = G.applyAction;
    var recording = true;
    G.applyAction = function (st, action, dc) {
      var result;
      try {
        result = origApply.call(G, st, action, dc);
      } catch (e) {
        // 失敗したアクションは巻き戻されるため、その最中の自動応答も
        // 記録しない（takeTurn 側で握られる想定内違反を含む）
        pendingNotes = [];
        throw e;
      }
      if (recording && st === preview) {
        steps.push({
          action: {
            type: action.type,
            cardId: action.cardId != null ? action.cardId : null,
            specialId: action.specialId != null ? action.specialId : null,
            patternId: action.patternId != null ? action.patternId : null,
            choice: action.choice || null
          },
          state: cloneUiState(preview),
          notes: pendingNotes
        });
        pendingNotes = [];
      }
      return result;
    };
    try {
      CPU.takeTurn(preview, session.levels, decide);
    } catch (e) {
      G.applyAction = origApply;
      return null;
    }
    recording = false;
    G.applyAction = origApply;
    return { steps: steps, finalState: preview };
  }

  // ステップの状態をセッションへ差し替える。最終状態の確定時は、
  // 状態オブジェクトを掴んだままの cpuDecide を新しい状態で作り直す
  // （セッション生成時の cpuDecide は旧状態への参照のため）。
  function commitCpuStep(session, playback, index) {
    var isLast = index >= playback.steps.length - 1;
    session.state = isLast ? playback.finalState : playback.steps[index].state;
    if (isLast) {
      session.cpuDecide = CPU.makeDecide(session.state, session.levels);
    }
  }

  // ===== 画面表示・操作のための参照ヘルパー =====

  // このターンのドロー枚数（最低1枚。エンジンの draw と同じ計算）
  function drawCountFor(state, p) {
    var pl = state.players[p];
    var count = 2 + pl.nextDrawBonus + state.pendingDrawDelta[p];
    return count < 1 ? 1 : count;
  }

  // 選択ドロー（mixed）が今選べるか
  function canChoiceDraw(state, p) {
    return state.config.choiceDraw &&
      state.discardPile.length > 0 &&
      drawCountFor(state, p) >= 2;
  }

  // ターン終了に必要な破棄枚数（手札上限超過分＋追加整理分）。
  // 上限はモード別（シンプル16／上級14。エンジンの handLimit が正）。
  function requiredDiscards(state, p) {
    var pl = state.players[p];
    var extra = state.turnState ? state.turnState.cleanupExtra : 0;
    return Math.max(0, pl.hand.length - G.handLimit(state)) + extra;
  }

  // そのマッチの手札上限（表示用）
  function handLimit(state) {
    return G.handLimit(state);
  }

  // 効果系アクションの枠が残っているか（checkEffectFrame と同じ判定の参照版）
  function effectFrameAvailable(state, kind) {
    if (state.phase !== 'action' || !state.turnState) return false;
    var ts = state.turnState;
    if (kind === 'special' && ts.specialBlocked) return false;
    if (state.config.modeConfig.effectFrames === 'combined') {
      return ts.specialsUsed + ts.cardEffectsUsed < 1;
    }
    return kind === 'card' ? ts.cardEffectsUsed < 1 : ts.specialsUsed < 1;
  }

  // 手札のカードが今カード効果として使えるか（参照用。最終判定はエンジン）
  function cardEffectUsable(state, p, instanceId) {
    var pl = state.players[p];
    if (pl.hand.indexOf(instanceId) < 0) return false;
    if (G.isSpentInstance(state, instanceId)) return false;
    if (!effectFrameAvailable(state, 'card')) return false;
    return G.cardEffectFor(state, state.cards[instanceId]) !== null;
  }

  // スペシャルが今使えそうか（事前表示用の候補判定。確定判定はエンジン側）
  function specialUsableForDisplay(state, p, entry) {
    if (entry.used) return false;
    if (!effectFrameAvailable(state, 'special')) return false;
    var def = root.Agari.specials.byId[entry.id];
    if (!def) return false;
    try {
      return G.specialCandidateUsable(state, p, def);
    } catch (e) {
      return false;
    }
  }

  // デッキ一覧（設定画面用）
  function deckList() {
    return Object.keys(root.Agari.decks).map(function (id) {
      return { id: id, name: root.Agari.decks[id].name };
    });
  }

  // ランダムなデッキ選択。直近の履歴で同じデッキが3連続したら次は除外する
  // （spec-v3 第2項の軽い重み付け）。excludeIds は追加の除外（例：クイック
  // 不可のデッキ6）。rand は 0<=x<1 の乱数関数。
  function pickRandomDeck(history, excludeIds, rand) {
    var all = deckList().map(function (d) { return d.id; });
    var banned = {};
    (excludeIds || []).forEach(function (id) { banned[id] = true; });
    if (history.length >= 3) {
      var last = history[history.length - 1];
      if (history[history.length - 2] === last && history[history.length - 3] === last) {
        banned[last] = true;
      }
    }
    var pool = all.filter(function (id) { return !banned[id]; });
    if (pool.length === 0) pool = all;
    return pool[Math.floor(rand() * pool.length)];
  }

  var api = {
    HUMAN: HUMAN,
    CPU_PLAYER: CPU_PLAYER,
    createSession: createSession,
    chooseSpecials: chooseSpecials,
    startMatch: startMatch,
    startAction: startAction,
    stepAction: stepAction,
    answerAction: answerAction,
    runCpuTurn: runCpuTurn,
    beginCpuTurnPlayback: beginCpuTurnPlayback,
    commitCpuStep: commitCpuStep,
    drawCountFor: drawCountFor,
    canChoiceDraw: canChoiceDraw,
    requiredDiscards: requiredDiscards,
    handLimit: handLimit,
    effectFrameAvailable: effectFrameAvailable,
    cardEffectUsable: cardEffectUsable,
    specialUsableForDisplay: specialUsableForDisplay,
    deckList: deckList,
    pickRandomDeck: pickRandomDeck
  };
  root.Agari = root.Agari || {};
  root.AgariUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
