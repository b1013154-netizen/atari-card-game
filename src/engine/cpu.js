// CPU思考（弱い／普通／強い の3段階。spec-v3 #20、仕様v1 第7項）。
// CPUに渡すのは「自分の手札＋公開情報（捨て札・完成実績・スコア）」だけ。
// 相手の手札の中身は一切使わない（仕様v1 完成条件 #10）。
// 強さの違いは「狙いの精度」「効果の使い方」「相手への反応」で作る：
//   弱い … 完成可能でも約30%で見落とす。効果・スペシャルは低確率でランダムに使う。
//   普通 … 完成可能なら必ず完成。あと1枚のパターンを優先。基本的な効果の使い方をする。
//   強い … 点数と残り枚数で狙いを評価し、公開情報（捨て札にある不足カード等）も使う。
//          リーチ対応の妨害、早送り＋複数完成、コピー機での共有カード複製なども行う。
(function (root) {
  'use strict';

  var G = root.Agari.game;
  var R = root.Agari.rng;

  // ルール違反（使用条件が解決直前に変わった等、想定された却下）は想定内として握るが、
  // プログラム障害は握りつぶさずに投げ直し、テスト失敗として表面化させる（M-06）。
  function rethrowUnlessRuleViolation(e) {
    if (!G.isRuleViolation(e)) throw e;
  }

  function membershipMap(state) {
    var m = {};
    state.deckData.patterns.forEach(function (pat) {
      pat.cards.forEach(function (nm) { m[nm] = (m[nm] || 0) + 1; });
    });
    return m;
  }

  // カードの保持価値（大きいほど捨てたくない）。自分の手札と公開情報だけで計算する。
  // 使用済みインスタンス（R-01）は宣言にも効果にも使えないため保持価値は最低にする（R-11）。
  // 完成済みパターンは狙い・保持の評価から除外する（R-11）。
  function cardValue(state, p, instanceId, membership) {
    if (G.isSpentInstance(state, instanceId)) return 0;
    var name = state.cards[instanceId];
    var status = G.patternStatus(state, p);
    var best = -Infinity;
    status.forEach(function (st) {
      if (st.completedCount > 0) return;
      var pat = state.deckData.patterns.filter(function (x) { return x.id === st.patternId; })[0];
      if (pat.cards.indexOf(name) < 0) return;
      var v = 0;
      if (st.completable) v += 100;
      v += (6 - st.missing.length) * 10;         // 完成に近いパターンの部品ほど価値が高い
      v += st.score / 50;                        // 高得点パターンの部品を少し優先
      if (v > best) best = v;
    });
    if (best === -Infinity) best = 0;
    if ((membership[name] || 0) >= 2) best += 3; // 共有カードは乗り換えの軸なので少し温存
    return best;
  }

  function sortedByValue(state, p, ids, membership) {
    return ids.slice().sort(function (a, b) {
      return cardValue(state, p, a, membership) - cardValue(state, p, b, membership);
    });
  }

  // 狙いの評価：最も完成に近いパターン（同点なら高得点）。
  // 完成済みパターンと、完成不可と確定したパターンは狙いから除外する（R-11）。
  function bestTarget(state, p) {
    var status = G.patternStatus(state, p);
    var best = null;
    status.forEach(function (st) {
      if (st.completedCount > 0) return;
      if (st.availability === 'impossible') return;
      if (!best ||
          st.missing.length < best.missing.length ||
          (st.missing.length === best.missing.length && st.score > best.score)) {
        best = st;
      }
    });
    return best;
  }

  function isNeededCard(state, p, name) {
    var status = G.patternStatus(state, p);
    return status.some(function (st) {
      return st.completedCount === 0 && st.availability !== 'impossible' &&
        st.missing.indexOf(name) >= 0 && st.missing.length <= 2;
    });
  }

  // ===== decide プロバイダ（効果解決中の選択） =====
  function makeDecide(state, levels) {
    return function (player, query) {
      var level = levels[player];
      var membership = membershipMap(state);
      var pl = state.players[player];
      switch (query.kind) {
        case 'pickFromTop': {
          // 消費済みインスタンスは取得しない（R-11）。候補は物理カードIDで判定する
          var usableTop = query.cards.filter(function (id) { return !G.isSpentInstance(state, id); });
          var poolTop = usableTop.length ? usableTop : query.cards;
          if (level === 'weak') return R.pick(state.rng, poolTop);
          // 自分の狙いに必要なカードを優先
          var bestPick = null, bestVal = -Infinity;
          poolTop.forEach(function (id) {
            var v = cardValue(state, player, id, membership);
            if (isNeededCard(state, player, state.cards[id])) v += 50;
            if (v > bestVal) { bestVal = v; bestPick = id; }
          });
          return bestPick;
        }
        case 'pickFromDiscard': {
          // 消費済みインスタンスは回収しない（R-11）
          var usableDis = query.cards.filter(function (id) { return !G.isSpentInstance(state, id); });
          var poolDis = usableDis.length ? usableDis : query.cards;
          if (level === 'weak') return R.pick(state.rng, poolDis);
          var bestD = null, bestDV = -Infinity;
          poolDis.forEach(function (id) {
            var v = cardValue(state, player, id, membership);
            if (isNeededCard(state, player, state.cards[id])) v += 50;
            if (v > bestDV) { bestDV = v; bestD = id; }
          });
          return bestD;
        }
        case 'discardFromHand':
        case 'victimDiscard': {
          var sorted = sortedByValue(state, player, pl.hand, membership);
          return sorted.slice(0, Math.min(query.count, sorted.length));
        }
        case 'giveCard': {
          var s2 = sortedByValue(state, player, pl.hand, membership);
          return s2[0];
        }
        case 'returnToBottom': {
          var s3 = sortedByValue(state, player, pl.hand, membership);
          return s3[0];
        }
        case 'copyTarget': {
          // 共有カード（複数パターンに属する）を優先して複製する
          var bestC = null, bestCV = -Infinity;
          pl.hand.forEach(function (id) {
            var v = (membership[state.cards[id]] || 0) * 10 + cardValue(state, player, id, membership);
            if (v > bestCV) { bestCV = v; bestC = id; }
          });
          return bestC;
        }
        case 'searchPick':
        case 'declareName': {
          if (level === 'weak') return R.pick(state.rng, query.candidates);
          var target = bestTarget(state, player);
          if (target) {
            var hit = query.candidates.filter(function (nm) { return target.missing.indexOf(nm) >= 0; });
            if (hit.length) return hit[0];
          }
          // どのパターンの不足分でも良いものがあればそれを
          var anyHit = query.candidates.filter(function (nm) { return isNeededCard(state, player, nm); });
          return anyHit.length ? anyHit[0] : query.candidates[0];
        }
        case 'pickOpponentPattern': {
          var opp = state.players[1 - player];
          var bestP = null, bestPV = -Infinity;
          opp.completed.forEach(function (rec) {
            if (rec.baseScore > bestPV) { bestPV = rec.baseScore; bestP = rec.patternId; }
          });
          return bestP;
        }
        case 'chooseDefense': {
          // 身代わり人形とシールドの両方がある時の受け方の選択（H-07）。
          // 弱い：ランダム。それ以外：カードを失わないシールドを優先する。
          if (level === 'weak') return R.pick(state.rng, query.options);
          return query.options.indexOf('shield') >= 0 ? 'shield' : 'standin';
        }
        default:
          return null;
      }
    };
  }

  // ===== 効果・スペシャルを使うかの判断 =====
  function effectFrameAvailable(state, kind) {
    var ts = state.turnState;
    if (!ts) return false;
    if (state.config.modeConfig.effectFrames === 'combined') {
      return ts.specialsUsed + ts.cardEffectsUsed < 1;
    }
    return kind === 'card' ? ts.cardEffectsUsed < 1 : ts.specialsUsed < 1;
  }

  // そのカードが「死に札」かどうか（試作バリアントの汎用探索・交換の判断に使う）：
  // 未完成かつ完成可能なパターンのうち、そのカードが手札側の構成カードとして
  // 数えられ、不足が3枚以内であるものが1つもないカード。今の狙いのどれにも
  // 噛んでいないため、消費しても狙いが遠のくことはない、という見積もり。
  function isDeadCard(state, p, instanceId) {
    var name = state.cards[instanceId];
    var status = G.patternStatus(state, p);
    return !status.some(function (st) {
      if (st.completedCount > 0 || st.availability === 'impossible') return false;
      var pat = state.deckData.patterns.filter(function (x) { return x.id === st.patternId; })[0];
      if (!pat || pat.cards.indexOf(name) < 0) return false;
      if (st.missing.indexOf(name) >= 0) return false; // 手札側に数えられていない
      return st.missing.length <= 3;
    });
  }

  // そのカードが「完成間近のパターンの部品」かどうか（効果で捨ててよいかの判断に使う）
  function isPrecious(state, p, instanceId) {
    var name = state.cards[instanceId];
    var status = G.patternStatus(state, p);
    return status.some(function (st) {
      if (st.completedCount > 0) return false;
      var pat = state.deckData.patterns.filter(function (x) { return x.id === st.patternId; })[0];
      return pat.cards.indexOf(name) >= 0 && st.missing.length <= 1;
    });
  }

  function chooseCardEffect(state, p, level) {
    var pl = state.players[p];
    // 使用済みインスタンスは効果候補から除外する（R-11。エンジン側でも拒否される）
    var usable = pl.hand.filter(function (id) {
      return !G.isSpentInstance(state, id) &&
        G.cardEffectFor(state, state.cards[id]) !== null;
    });
    if (usable.length === 0) return null;
    var nonPrecious = usable.filter(function (id) { return !isPrecious(state, p, id); });

    if (level === 'weak') {
      if (R.next(state.rng) >= 0.25) return null;
      var poolW = nonPrecious.length ? nonPrecious : usable;
      return R.pick(state.rng, poolW);
    }

    var opp = state.players[1 - p];
    var target = bestTarget(state, p);
    // 試作バリアント（simple-effects-redesign-spec.md 第5項）：再設計条件でのみ
    // 追加分岐を有効にする。現行条件のCPU挙動は一切変えない。
    var redesign = state.config.simpleFx === 'redesign';
    var pickByType = function (types, pool) {
      var found = pool.filter(function (id) {
        var eff = G.cardEffectFor(state, state.cards[id]);
        return eff && types.indexOf(eff.type) >= 0;
      });
      return found.length ? found[0] : null;
    };

    // 強い：捨て札に不足カードがあれば回収を使う
    // （消費済みインスタンスは物理IDで除外する。R-11）
    // 再設計条件では普通でも使う（回収が4種しかなく、温存判断の中心になるため）
    if ((level === 'strong' || redesign) && target) {
      var inDiscard = state.discardPile.some(function (id) {
        return !G.isSpentInstance(state, id) && target.missing.indexOf(state.cards[id]) >= 0;
      });
      if (inDiscard) {
        var rec = pickByType(['recover'], nonPrecious);
        if (rec) return rec;
      }
    }
    // 相手がリーチ（完成2つ）なら妨害を使う
    if (opp.completed.length === 2) {
      var dis = pickByType(['discardOpponentRandom', 'discardOpponentChosen'], nonPrecious);
      if (dis) return dis;
    }
    // 再設計：狙いの不足が2枚以内なら探索（上5枚）で取りに行く
    if (redesign && target && target.missing.length <= 2) {
      var acq2 = pickByType(['takeFromTop'], nonPrecious);
      if (acq2) return acq2;
    }
    // 手札が多くない時はドロー系で回す
    // 再設計では上限16枚に合わせて閾値を11枚に緩め、増加（2枚）を優先する。
    // 再設計の交換（中ドロー型＝drawThenDiscard）はこの汎用ドロー枠では
    // 拾わず、下記の専用分岐でのみ使う（正式採用仕様 第5項）。
    if (pl.hand.length <= (redesign ? 11 : 9)) {
      var dr = null;
      if (redesign) {
        var big = nonPrecious.filter(function (id) {
          var e2 = G.cardEffectFor(state, state.cards[id]);
          return e2 && e2.type === 'draw' && e2.n >= 2;
        });
        if (big.length) dr = big[0];
      }
      if (!dr) dr = pickByType(redesign ? ['draw', 'peekTake'] : ['draw', 'drawThenDiscard', 'peekTake'], nonPrecious);
      if (dr) return dr;
    }
    // 強い：あと1枚の時は獲得系で取りに行く
    if (level === 'strong' && target && target.missing.length === 1) {
      var acq = pickByType(['takeFromTop', 'conditionalSearch'], nonPrecious);
      if (acq) return acq;
    }
    // 相手が1つ完成していて自軍にシールドが無ければ防御を使う
    if (opp.completed.length >= 1 && pl.shields.length === 0) {
      var sh = pickByType(['shield'], nonPrecious);
      if (sh) return sh;
    }
    // 再設計：交換（中ドロー型＝2枚引いて、その後1枚捨てる）の専用分岐
    // （正式採用仕様 第5項）。ここまでの優先手（回収・妨害・探索・増加・
    // 防御）が無い時に限り、手札に死に札がある場合に使う。使うカードは
    // 交換カード自身が死に札ならそれを優先し、そうでなければ手札の
    // 交換カードを使う（引いた後の「捨てる1枚」は解決時の decide が
    // 保持価値の最も低いカードを選ぶため、死に札があればそれが落ちる）。
    // 温存価値のあるカードしか無い手札では使わない。
    if (redesign) {
      var exc = nonPrecious.filter(function (id) {
        var e3 = G.cardEffectFor(state, state.cards[id]);
        return e3 && e3.type === 'drawThenDiscard';
      });
      if (exc.length) {
        var hasDead = pl.hand.some(function (id) {
          return !G.isSpentInstance(state, id) && !isPrecious(state, p, id) &&
            isDeadCard(state, p, id);
        });
        if (hasDead) {
          var deadExc = exc.filter(function (id) { return isDeadCard(state, p, id); });
          return deadExc.length ? deadExc[0] : exc[0];
        }
      }
    }
    return null;
  }

  // ===== 汎用探索の判断（試作バリアント。simple-effects-redesign-spec.md 第4・5項） =====
  // 個別効果と共通の1ターン1回枠を使うため、枠が空いている時だけ候補になる。
  // 使うのは「狙いがあり、手札に死に札がある」時だけ（常時使用にはしない）。
  function chooseExplore(state, p, level) {
    if (!state.config.explore) return null;
    if (!effectFrameAvailable(state, 'card')) return null;
    var pl = state.players[p];
    var usable = pl.hand.filter(function (id) { return !G.isSpentInstance(state, id); });
    if (usable.length === 0) return null;
    var target = bestTarget(state, p);
    if (!target || target.missing.length < 1) return null;
    var dead = usable.filter(function (id) {
      return isDeadCard(state, p, id) && !isPrecious(state, p, id);
    });
    if (dead.length === 0) return null;
    if (level === 'weak') {
      if (R.next(state.rng) >= 0.25) return null;
      return R.pick(state.rng, dead);
    }
    var membership = membershipMap(state);
    var sorted = sortedByValue(state, p, dead, membership);
    return sorted[0];
  }

  function chooseSpecial(state, p, level, phase) {
    var pl = state.players[p];
    var avail = pl.specials.filter(function (s) {
      if (s.used) return false;
      var def = root.Agari.specials.byId[s.id];
      // CPUの使用判断は公開情報のみの候補判定で行う（R-08）。
      // 確定判定は applyAction 側が使用時点で検証する。
      return def && G.specialCandidateUsable(state, p, def);
    });
    if (avail.length === 0) return null;
    var byType = function (types) {
      var f = avail.filter(function (s) {
        return types.indexOf(root.Agari.specials.byId[s.id].effect.type) >= 0;
      });
      return f.length ? f[0].id : null;
    };

    if (level === 'weak') {
      if (R.next(state.rng) >= 0.15) return null;
      return R.pick(state.rng, avail).id;
    }

    var opp = state.players[1 - p];
    var status = G.patternStatus(state, p);
    var completable = status.filter(function (st) { return st.completable; });
    var target = bestTarget(state, p);

    if (phase === 'pre') {
      // 宣言前に使うもの
      if (completable.length >= 2) {
        var ff = byType(['extraDeclare']);
        if (ff) return ff;
      }
      if (level === 'strong' && completable.length >= 1) {
        var armed = avail.filter(function (s) {
          var e = root.Agari.specials.byId[s.id].effect;
          return e.type === 'armPatternBonus' &&
            completable.some(function (st) {
              var pat = state.deckData.patterns.filter(function (x) { return x.id === st.patternId; })[0];
              return pat.cards.length >= e.minSize;
            });
        });
        if (armed.length) return armed[0].id;
      }
      if (level === 'strong') {
        // 共有カードの複製：そのカードが属するパターンが2つとも狙える時
        var cp = byType(['copyCard']);
        if (cp) {
          var membership = membershipMap(state);
          var hasShared = pl.hand.some(function (id) { return (membership[state.cards[id]] || 0) >= 2; });
          if (hasShared && target && target.missing.length <= 2) return cp;
        }
        var wd = byType(['wildSubstitute', 'joker']);
        if (wd && target && target.missing.length === 1) return wd;
      }
      // 得点系の仕込みは早めに使う
      var early = byType(['pointCard', 'trophy', 'ooiri', 'vault']);
      if (early) {
        var defE = root.Agari.specials.byId[early];
        if (defE.effect.type !== 'vault' || pl.completed.length >= 1) return early;
      }
      return null;
    }

    // phase === 'post'：宣言後・効果後に使うもの
    if (opp.completed.length === 2) {
      var dis2 = byType(['discardOpponentRandom', 'peekChooseDiscardOpponent', 'returnOpponentToDeck']);
      if (dis2) return dis2;
      var bar = byType(['barrier']);
      if (bar) return bar;
    }
    if (target && target.missing.length === 1) {
      var inDiscard2 = state.discardPile.some(function (id) {
        return !G.isSpentInstance(state, id) && target.missing.indexOf(state.cards[id]) >= 0;
      });
      if (inDiscard2) {
        var tm = byType(['recoverAny']);
        if (tm) return tm;
      }
      var mg = byType(['takeFromTop', 'searchDeckTop', 'searchMissingTop', 'rescueKey']);
      if (mg) return mg;
    }
    if (pl.hand.length <= 5) {
      var dr2 = byType(['draw', 'drawBoth', 'drawReturnBottom', 'lastSpurt']);
      if (dr2) return dr2;
    }
    if (opp.completed.length >= 1 && pl.shields.length === 0) {
      var sh2 = byType(['shield', 'shieldDraw']);
      if (sh2) return sh2;
    }
    if (level === 'strong') {
      // 手札の使えるカードが少ない時は大掃除で入れ替える
      var useful = pl.hand.filter(function (id) { return isNeededCard(state, p, state.cards[id]); });
      if (pl.hand.length >= 6 && useful.length <= 2) {
        var rs = byType(['resetHand']);
        if (rs) return rs;
      }
    }
    return null;
  }

  // ===== 公開市場の判断（試作バリアント。market-proto-spec.md 第3項） =====
  // 市場ON（state.config.market）のマッチでのみ呼ばれる。評価は自分の手札と
  // 公開情報（市場のカード・相手の完成実績・市場の取得履歴）だけで行う。

  // 自分にとっての価値：未完成かつ完成不可でないパターンの不足分に入っているか
  function marketOwnScore(state, p, name) {
    var status = G.patternStatus(state, p);
    var best = 0;
    status.forEach(function (st) {
      if (st.completedCount > 0 || st.availability === 'impossible') return;
      if (st.missing.indexOf(name) < 0) return;
      var s;
      if (st.missing.length === 1) s = 1000;                       // そのカードで完成する
      else if (st.missing.length === 2) s = 300 + st.score / 10;   // あと2枚のうちの1枚
      else s = 100 + (6 - st.missing.length) * 10 + st.score / 50; // それ以外
      if (s > best) best = s;
    });
    return best;
  }

  // 相手への妨害価値（公開情報のみ）：相手が市場から取ったカードと同じ
  // パターンに属するカードは、相手の狙いの続きである可能性が高い。
  function marketDenialScore(state, p, name) {
    var opp = 1 - p;
    var taken = (state.marketHistory || []).filter(function (h) { return h.player === opp; })
      .map(function (h) { return h.name; });
    if (taken.length === 0) return 0;
    var oppDone = {};
    state.players[opp].completed.forEach(function (r) { oppDone[r.patternId] = true; });
    var reach = state.players[opp].completed.length >= 2;
    var best = 0;
    state.deckData.patterns.forEach(function (pat) {
      if (oppDone[pat.id]) return;
      if (pat.cards.indexOf(name) < 0) return;
      var shares = taken.some(function (nm) { return pat.cards.indexOf(nm) >= 0; });
      if (!shares) return;
      var s = reach ? 260 : 150;
      if (s > best) best = s;
    });
    return best;
  }

  // 市場から取るべきカードがあればそのインスタンスID、なければ null を返す
  function chooseMarketCard(state, p, level) {
    var cands = (state.market || []).filter(function (id) { return !G.isSpentInstance(state, id); });
    if (cands.length === 0) return null;
    if (level === 'weak') {
      // 弱い：自分の不足カード（あと3枚以内）があれば低確率で取る
      var pool = cands.filter(function (id) { return isNeededCard(state, p, state.cards[id]); });
      if (pool.length && R.next(state.rng) < 0.25) return R.pick(state.rng, pool);
      return null;
    }
    var best = null, bestScore = -1;
    cands.forEach(function (id) {
      var s = marketOwnScore(state, p, state.cards[id]);
      if (level === 'strong') s = Math.max(s, marketDenialScore(state, p, state.cards[id]));
      if (s > bestScore) { bestScore = s; best = id; }
    });
    return bestScore >= 200 ? best : null;
  }

  // ===== 1ターンの実行 =====
  function takeTurn(state, levels, decide) {
    var p = state.current;
    var level = levels[p];
    var rng = state.rng;

    // ドロー（選択ドローON時は捨て札の一番上が必要カードなら拾う。
    // ドロー妨害で1枚しか引けない時は選択ドローを使えないため、その場合は山札から引く）
    // 公開市場（試作バリアント）が有効な場合は、市場の判断を先に行う。
    var choice = 'deck';
    var marketCardId = null;
    var drawCount = 2 + state.players[p].nextDrawBonus + state.pendingDrawDelta[p];
    if (state.config.market && drawCount >= 2) {
      marketCardId = chooseMarketCard(state, p, level);
      if (marketCardId) choice = 'market';
    }
    if (choice === 'deck' && state.config.choiceDraw && state.discardPile.length > 0 && drawCount >= 2) {
      var topId = state.discardPile[state.discardPile.length - 1];
      var topName = state.cards[topId];
      // 捨て札の一番上が消費済みインスタンスなら、名前が必要カードでも拾わない（R-11）
      var topUsable = !G.isSpentInstance(state, topId);
      if (level === 'weak') {
        if (topUsable && R.next(rng) < 0.3) choice = 'mixed';
      } else if (topUsable && isNeededCard(state, p, topName)) {
        choice = 'mixed';
      }
    }
    if (choice === 'market') {
      G.applyAction(state, { type: 'draw', choice: 'market', marketCardId: marketCardId }, decide);
    } else {
      G.applyAction(state, { type: 'draw', choice: choice }, decide);
    }
    if (state.phase !== 'action') return;

    var skipDeclare = level === 'weak' && R.next(rng) < 0.3; // 弱い：約30%で完成を見落とす

    var trySpecial = function (phase) {
      if (!effectFrameAvailable(state, 'special')) return;
      var sid = chooseSpecial(state, p, level, phase);
      if (sid) {
        try { G.applyAction(state, { type: 'special', specialId: sid }, decide); }
        catch (e) { rethrowUnlessRuleViolation(e); /* ルール違反なら無理に使わない */ }
      }
    };
    var tryCardEffect = function () {
      if (!effectFrameAvailable(state, 'card')) return;
      var cid = chooseCardEffect(state, p, level);
      if (cid) {
        try { G.applyAction(state, { type: 'cardEffect', cardId: cid }, decide); }
        catch (e) { rethrowUnlessRuleViolation(e); /* 同上 */ }
      }
    };
    var tryExplore = function () {
      if (!state.config.explore) return;
      if (!effectFrameAvailable(state, 'card')) return;
      var xid = chooseExplore(state, p, level);
      if (xid) {
        try { G.applyAction(state, { type: 'explore', cardId: xid }, decide); }
        catch (e) { rethrowUnlessRuleViolation(e); /* 同上 */ }
      }
    };
    var declareLoop = function () {
      var guard = 0;
      while (state.phase === 'action' && guard++ < 4) {
        var ts = state.turnState;
        if (!ts || ts.noDeclare || ts.declarationsUsed >= 1 + ts.extraDeclarations) return;
        if (skipDeclare) return;
        // 合法な宣言候補はエンジン側の共通関数で列挙する（C-01）。
        // 粘土・オールマイティ券を使う候補もここに含まれる。
        var candidates = G.listLegalDeclarations(state, p);
        if (candidates.length === 0) return;
        candidates.sort(function (a, b) { return b.score - a.score; });
        var chosen = level === 'weak'
          ? R.pick(rng, candidates)
          : candidates[0];
        try { G.applyAction(state, { type: 'declare', patternId: chosen.patternId, cardIds: chosen.cardIds }, decide); }
        catch (e) { rethrowUnlessRuleViolation(e); return; }
      }
    };

    trySpecial('pre');
    if (state.phase !== 'action') return;
    declareLoop();
    if (state.phase !== 'action') return;
    tryCardEffect();
    if (state.phase !== 'action') return;
    declareLoop();
    if (state.phase !== 'action') return;
    tryExplore();
    if (state.phase !== 'action') return;
    declareLoop();
    if (state.phase !== 'action') return;
    trySpecial('post');
    if (state.phase !== 'action') return;
    declareLoop();
    if (state.phase !== 'action') return;

    // 手札整理つきターン終了
    var pl = state.players[p];
    var required = Math.max(0, pl.hand.length - G.handLimit(state)) + state.turnState.cleanupExtra;
    var discards = [];
    if (required > 0) {
      var membership = membershipMap(state);
      var sorted = sortedByValue(state, p, pl.hand, membership);
      discards = sorted.slice(0, Math.min(required, sorted.length));
    }
    G.applyAction(state, { type: 'endTurn', discards: discards }, decide);
  }

  var api = {
    makeDecide: makeDecide,
    takeTurn: takeTurn,
    bestTarget: bestTarget,
    cardValue: cardValue
  };
  root.Agari = root.Agari || {};
  root.Agari.cpu = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
