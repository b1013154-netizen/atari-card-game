// 対戦画面の寸法回帰テスト（右端・下端のはみ出し防止）。
// 実行：node test/ui-overflow-fix.test.js
//
// 経緯：実機幅（約390px）の実描画確認で、手札上限超過時の捨て札
// 選択状態で「確定／ターン終了」ボタン（終了メダリオン）が画面
// 右端で半分しか見えず、見える部分を押す必要があった。
// 実レイアウトエンジン（Chrome Headless Shell 390×844）で実測した
// 原因は、メダリオン自体の配置ではなく重なりだった：
//  - 場の下端に浮く文脈アクション帯（.context-actions）は内容が
//    増えると上へ伸び、捨て札モードの長い状態ラベル（不透明な
//    ピル）がメダリオンの中央を覆っていた（帯 z-15 ＞ 備品列
//    z-6）。メダリオンの実測 box は 308–376px で画面内だったが、
//    中心の要素はラベルで、タップも奪われていた。
//  - あわせて F区画の .f-sub（手札チップ＋統合バッジ＋ターン
//    状態）が 390px では行の予算（約162px）を超過し、ターン状態が
//    アイコン列の下へはみ出して画面端で切れていた。
//
// 対策（web/css/battle.css、web/ui/ui-battle.js）：
//  1. 文脈アクション帯の置き場を「左端のソケット列（46px）と
//     右端の備品列（78px）を除いた範囲の中央」に変更
//     （left: calc(50% - 20px)／max-width: calc(100% - 136px)）。
//     帯の左端は常に 48px、右端は備品列の左端より 10px 手前。
//  2. 備品列とソケット列の z-index を帯（15）より上の 16 にし、
//     盤の備品が常に前面（描画・タップ）になるよう保険をかける。
//  3. ターン状態は E区画（自分の完成帯）の右端へ移設し、
//     .f-sub と名前行には overflow:hidden＋省略（ellipsis）の
//     封じ込めを入れた。統合バッジは C-05 の決まりで「ラウンド・
//     完成数・累計点」の3要素を常設表示するため削れず、狭幅
//     （450px以下）ではバッジを2行に折り返して収める（span の
//     境界＝第2の「・」で必ず割る）。
//
// このテストは CSS の宣言値を読んで寸法を検算し、上記の配置が
// 崩れたら（数値が書き換わったら）失敗するようにする。jsdom は
// 使わない（幅の実測は再QAの実ブラウザ確認で行う）。
'use strict';

var fs = require('fs');
var path = require('path');

var failures = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok: ' + name); }
  else { failures++; console.log('  NG: ' + name + (detail ? ' — ' + detail : '')); }
}

var css = fs.readFileSync(path.join(__dirname, '..', 'web', 'css', 'battle.css'), 'utf8');
// コメントを除いてから規則を読む（コメント内の記号に引っ張られない）
var cssClean = css.replace(/\/\*[\s\S]*?\*\//g, '');

function ruleBody(selector) {
  // セレクタ直後の { ... } を返す（単純な規則のみを対象にする）
  var idx = cssClean.indexOf(selector + ' {');
  if (idx < 0) idx = cssClean.indexOf(selector + '{');
  if (idx < 0) return null;
  var start = cssClean.indexOf('{', idx);
  var end = cssClean.indexOf('}', start);
  return cssClean.slice(start + 1, end);
}
function decl(body, prop) {
  if (!body) return null;
  var m = body.match(new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+);'));
  return m ? m[1].trim() : null;
}
function px(v) { var m = /^(-?[\d.]+)px$/.exec(v || ''); return m ? parseFloat(m[1]) : null; }

// ===== 宣言値の取得 =====
var gameMain = ruleBody('.game-main');
var padM = /^\s*0\s+([\d.]+)px\s*$/.exec(decl(gameMain, 'padding') || '');
var mainPad = padM ? parseFloat(padM[1]) : null;

var supplies = ruleBody('.supplies');
var supRight = px(decl(supplies, 'right'));
var supWidth = px(decl(supplies, 'width'));
var supZ = parseInt(decl(supplies, 'z-index'), 10);

var sockets = ruleBody('.sp-sockets');
var sockLeft = px(decl(sockets, 'left'));
var sockWidth = px(decl(sockets, 'width'));
var sockZ = parseInt(decl(sockets, 'z-index'), 10);

function ruleBodyLast(selector) {
  var idx = cssClean.lastIndexOf(selector + ' {');
  if (idx < 0) idx = cssClean.lastIndexOf(selector + '{');
  if (idx < 0) return null;
  var start = cssClean.indexOf('{', idx);
  var end = cssClean.indexOf('}', start);
  return cssClean.slice(start + 1, end);
}
// メダリオンは高さ帯の圧縮（@media 内・62px）が基本規則（68px）より
// 前に書かれているため、基本規則は最後の出現を取る
var btn = ruleBodyLast('.end-turn-btn');
var btnW = px(decl(btn, 'width'));
var btnSmall = ruleBody('.end-turn-btn'); // 先に現れる＝圧縮帯の 62px
var btnSmallW = px(decl(btnSmall, 'width'));
var btnBefore = ruleBody('.end-turn-btn::before');
var beforeH = decl(btnBefore, 'height'); // '112%'
var beforeAR = decl(btnBefore, 'aspect-ratio'); // '700 / 605'

var ctx = ruleBody('.context-actions');
var ctxLeft = decl(ctx, 'left'); // 'calc(50% - 20px)'
var ctxMaxW = decl(ctx, 'max-width'); // 'calc(100% - 136px)'
var ctxZ = parseInt(decl(ctx, 'z-index'), 10);

console.log('宣言値: mainPad=' + mainPad + ' supplies(right=' + supRight + ',w=' + supWidth +
  ',z=' + supZ + ') sockets(left=' + sockLeft + ',w=' + sockWidth + ',z=' + sockZ +
  ') btn=' + btnW + ' ctx(left=' + ctxLeft + ',maxW=' + ctxMaxW + ',z=' + ctxZ + ')');

check('前提の宣言値がすべて読める', [mainPad, supRight, supWidth, supZ, sockLeft, sockWidth, sockZ, btnW, ctxZ].every(function (v) { return v != null && !isNaN(v); }) && !!ctxLeft && !!ctxMaxW);

var leftShiftM = /calc\(50% - ([\d.]+)px\)/.exec(ctxLeft || '');
var maxWM = /calc\(100% - ([\d.]+)px\)/.exec(ctxMaxW || '');
check('.context-actions の left が calc(50% - Npx) 形式', !!leftShiftM);
check('.context-actions の max-width が calc(100% - Npx) 形式', !!maxWM);
var shift = leftShiftM ? parseFloat(leftShiftM[1]) : NaN;
var reserve = maxWM ? parseFloat(maxWM[1]) : NaN;

// メダリオン画像（::before）の幅：高さ＝ボタン高×112%、幅＝高さ×(700/605)
var arM = /([\d.]+)\s*\/\s*([\d.]+)/.exec(beforeAR || '');
var hPct = parseFloat(beforeH) / 100;
function medallionRightOverhang(buttonW) {
  var h = buttonW * hPct;
  var w = h * (parseFloat(arM[1]) / parseFloat(arM[2]));
  return (w - buttonW) / 2; // 中央寄せなので片側のはみ出しは半分
}

// ===== 幅ごとの検算 =====
[320, 360, 390, 430].forEach(function (W) {
  var zone = W - mainPad * 2; // .game-main の内容幅＝各ゾーンの幅
  var supLeft = zone - supRight - supWidth;
  var supRightEdge = zone - supRight;
  // 帯：中心＝zone/2 − shift、最大幅＝zone − reserve
  var barRight = (zone / 2 - shift) + (zone - reserve) / 2;
  var barLeft = (zone / 2 - shift) - (zone - reserve) / 2;
  check(W + 'px: 帯の右端が備品列の左端より10px以上手前', supLeft - barRight >= 10,
    'gap=' + (supLeft - barRight).toFixed(2));
  check(W + 'px: 帯の左端がソケット列（右端' + (sockLeft + sockWidth) + 'px）より右', barLeft >= sockLeft + sockWidth + 2,
    'barLeft=' + barLeft.toFixed(2));
  // メダリオン本体と画像が画面内に収まる
  var btnLeft = supLeft + (supWidth - btnW) / 2;
  var btnRight = btnLeft + btnW;
  check(W + 'px: メダリオン本体が画面内', mainPad + btnRight <= W && mainPad + btnLeft >= 0,
    'btn=' + (mainPad + btnLeft).toFixed(1) + '..' + (mainPad + btnRight).toFixed(1));
  var imgRight = mainPad + btnRight + medallionRightOverhang(btnW);
  check(W + 'px: メダリオン画像（::before）が画面内', imgRight <= W,
    'imgRight=' + imgRight.toFixed(2));
  // 圧縮帯（高さ700px以下）ではボタンが 62px になる。その寸法でも
  // 画像が画面内に収まることを検算する
  if (btnSmallW && btnSmallW !== btnW) {
    var sLeft = supLeft + (supWidth - btnSmallW) / 2;
    var sRight = mainPad + sLeft + btnSmallW + medallionRightOverhang(btnSmallW);
    check(W + 'px: 圧縮帯のメダリオン画像（' + btnSmallW + 'px）が画面内', sRight <= W,
      'imgRight=' + sRight.toFixed(2));
  }
  check(W + 'px: 備品列の右端が画面内', mainPad + supRightEdge <= W);
});

// ===== 重なりの保険（z-index） =====
check('備品列の z-index が文脈アクション帯より上', supZ > ctxZ, supZ + ' vs ' + ctxZ);
check('ソケット列の z-index が文脈アクション帯より上', sockZ > ctxZ, sockZ + ' vs ' + ctxZ);

// ===== F区画・E区画の封じ込め =====
var fSub = ruleBody('.f-sub');
check('.f-sub に overflow:hidden（封じ込め）', decl(fSub, 'overflow') === 'hidden');
var nameRow = ruleBody('.leader-name-row');
check('.leader-name-row に overflow:hidden（封じ込め）', decl(nameRow, 'overflow') === 'hidden');
var turnState = ruleBody('.turn-state');
check('.turn-state が省略表示（ellipsis＋min-width:0）',
  decl(turnState, 'text-overflow') === 'ellipsis' && decl(turnState, 'min-width') === '0');
var zoneETurn = ruleBody('.zone-e .turn-state');
check('E区画のターン状態は右端寄せ（margin-left:auto）', decl(zoneETurn, 'margin-left') === 'auto');
var strip = ruleBody('.completed-strip');
check('.completed-strip に overflow:hidden（E区画内の封じ込め）', decl(strip, 'overflow') === 'hidden');
var badge = ruleBody('.match-badge');
check('.match-badge が縮小・省略可能（flex縮小＋ellipsis）',
  decl(badge, 'text-overflow') === 'ellipsis' && decl(badge, 'min-width') === '0');
var barLabel = ruleBody('.bar-label');
check('.bar-label の max-width は 100%（帯の幅を超えない）', decl(barLabel, 'max-width') === '100%');

// ターン状態の差し込み先が E区画であること（JS側）
var battleJs = fs.readFileSync(path.join(__dirname, '..', 'web', 'ui', 'ui-battle.js'), 'utf8');
var utsIdx = battleJs.indexOf('function updateTurnState');
var utsBody = utsIdx >= 0 ? battleJs.slice(utsIdx, utsIdx + 700) : '';
check('updateTurnState がターン状態を .zone-e へ差し込む', utsBody.indexOf("querySelector('.zone-e')") >= 0);
check('統合バッジが C-05 の3要素（ラウンド・完成・累計）を分けて表示する',
  utsBody.length >= 0 && battleJs.indexOf("'・完成 '") >= 0 &&
  battleJs.indexOf("'累計 ' + st.scores[0] + '点'") >= 0);
// 狭幅帯（450px以下）でバッジが2行に折り返る宣言があること
var narrowIdx = cssClean.indexOf('@media (max-width: 450px)');
var narrowBlock = narrowIdx >= 0 ? cssClean.slice(narrowIdx, narrowIdx + 600) : '';
check('狭幅帯（450px以下）で .match-badge が縦積み（flex-direction: column）で2行化する',
  narrowBlock.indexOf('.match-badge') >= 0 && narrowBlock.indexOf('flex-direction: column') >= 0);

// ===== 手札ラック（下端）の検算：上限超過時の2段が G 区画に収まる =====
// rackLayout は ui-common.js の実装を直接読んで評価する
var commonSrc = fs.readFileSync(path.join(__dirname, '..', 'web', 'ui', 'ui-common.js'), 'utf8');
check('ui-common.js に rackLayout がある', commonSrc.indexOf('function rackLayout') >= 0);
var rackLayout = null;
(function () {
  var start = commonSrc.indexOf('function rackLayout');
  var end = commonSrc.indexOf('\n  }', start);
  var fnSrc = commonSrc.slice(start, end + 4);
  rackLayout = new Function('return (' + fnSrc + ');')();
})();
[17, 18, 20].forEach(function (n) {
  var avail = 390 - mainPad * 2 - 4; // ラック内寸（padding 2px×2 を差し引いた実測相当）
  var lay = rackLayout(avail, n, false, true);
  var cols = Math.max.apply(null, lay.rows);
  var totalW = cols * lay.cardW + (cols - 1) * 3;
  var totalH = lay.cardH * lay.rows.length + (lay.rows.length - 1) * 4;
  check('ラック n=' + n + '（上限超過）: 幅 ' + totalW + 'px が内寸 ' + avail + 'px 内', totalW <= avail);
  check('ラック n=' + n + '（上限超過）: 内容高 ' + totalH + 'px が段エリア 144px 内', totalH <= 144);
});

if (failures) { console.log('\nNG ' + failures + ' 件'); process.exit(1); }
console.log('\nui-overflow-fix: all ok');
