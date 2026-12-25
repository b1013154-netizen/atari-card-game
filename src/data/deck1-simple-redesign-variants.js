// デッキ1 シンプル版効果再設計の「変種テーブル」（試作バリアント専用）。
// 仕様：~/workspace/card-game-design/simple-full-adoption-spec.md
// 正式採用仕様の設計判断（探索の枚数／交換・回収の見直し）を裏づける測定のため、
// 設計検証時点の試作テーブルから差分だけを変えた表を生成する。
// 注意：正本テーブル（deck1-simple-redesign.js）は 2026-12-24 の製品化で
// 確定版（交換＝中ドロー型・回収6種）に更新された。本ファイルの変種は
// 設計検証の測定（simple-full-adoption-sim.md）を再現するためのもので、
// build() 内でまず「試作時点の正本」へ巻き戻してから差分を適用する。
// なお変種 x2r1 は確定版そのものと一致する（製品化後の正本と等しい）。
// エンジンからは createMatchForTest 専用設定 config.simpleFx='redesign' かつ
// config.fxVariant=<キー> の場合にだけ参照される。製品用 createMatch からは
// 指定できない（game.js 側でエラーにする）。
(function (root) {
  'use strict';

  var base = null;
  if (typeof module !== 'undefined' && module.exports) {
    base = require('./deck1-simple-redesign.js');
  } else if (root.Agari && root.Agari.simpleRedesign) {
    base = root.Agari.simpleRedesign.deck1;
  }
  if (!base) throw new Error('deck1-simple-redesign-variants: base table not loaded');

  function cloneTable() {
    var t = {};
    Object.keys(base).forEach(function (name) {
      t[name] = { family: base[name].family, effect: base[name].effect };
    });
    // 設計検証時点の試作テーブルへ巻き戻す：確定版で回収へ移った
    // サンタ・ツリーを交換へ戻し、交換の効果を引き直し（draw n:1）に戻す。
    // これにより各変種は測定記録（simple-full-adoption-sim.md）と同一になる。
    ['サンタ', 'ツリー'].forEach(function (name) {
      if (t[name]) t[name] = { family: 'exchange', effect: { type: 'draw', n: 1 } };
    });
    Object.keys(t).forEach(function (name) {
      if (t[name].family === 'exchange') {
        t[name] = { family: 'exchange', effect: { type: 'draw', n: 1 } };
      }
    });
    return t;
  }
  function setFamilyEffect(t, family, effect) {
    Object.keys(t).forEach(function (name) {
      if (t[name].family === family) t[name] = { family: family, effect: effect };
    });
  }
  function moveToRecover(t, names) {
    names.forEach(function (name) {
      if (t[name]) t[name] = { family: 'recover', effect: { type: 'recover', mode: 'choice', usableOnly: true } };
    });
  }

  var SEARCH4 = { type: 'takeFromTop', n: 4 };                 // 探索：上5枚→上4枚
  var EXCHANGE_AS_SEARCH3 = { type: 'takeFromTop', n: 3 };     // 交換X1：軽い探索化
  var EXCHANGE_AS_CYCLE = { type: 'drawThenDiscard', draw: 2, discard: 1 }; // 交換X2：中ドロー型
  var RECOVER_PLUS = ['サンタ', 'ツリー'];                      // 回収R1：毎年戻ってくる2種を追加

  function build(opts) {
    var t = cloneTable();
    if (opts.search4) setFamilyEffect(t, 'search', SEARCH4);
    if (opts.exchange === 'search3') setFamilyEffect(t, 'exchange', EXCHANGE_AS_SEARCH3);
    if (opts.exchange === 'cycle') setFamilyEffect(t, 'exchange', EXCHANGE_AS_CYCLE);
    if (opts.recoverPlus) moveToRecover(t, RECOVER_PLUS);
    return t;
  }

  var variants = {
    s4: build({ search4: true }),
    x1: build({ exchange: 'search3' }),
    x2: build({ exchange: 'cycle' }),
    r1: build({ recoverPlus: true }),
    s4x1r1: build({ search4: true, exchange: 'search3', recoverPlus: true }),
    s4x2r1: build({ search4: true, exchange: 'cycle', recoverPlus: true }),
    x2r1: build({ exchange: 'cycle', recoverPlus: true })
  };

  root.Agari = root.Agari || {};
  root.Agari.simpleRedesignVariants = variants;
  if (typeof module !== 'undefined' && module.exports) module.exports = variants;
})(typeof globalThis !== 'undefined' ? globalThis : this);
