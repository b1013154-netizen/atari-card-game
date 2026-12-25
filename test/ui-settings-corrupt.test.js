// 保存値（localStorage: agariUiSettings.v1）の異常系テスト。
// 実行：node test/ui-settings-corrupt.test.js
//
// 検証内容（単体レビュー M-6／セキュリティレビュー S-01 の回帰）:
//  C-1 破損JSON（JSON.parse が失敗する文字列）でも初期化が完了し、
//      既定の選択で起動する
//  C-2 型違いの値（数値・オブジェクト・配列）でも例外なく、実在する
//      ラジオの値へ修復される
//  C-3 セレクタを壊す文字列（S-01 の実証値 a"b][ 等）でも初期化が
//      止まらず、修復された値が保存へ書き戻される
//  C-4 値域外の文字列（存在しないモード名等）は無視され、実在する
//      ラジオの値に倒れる
//  C-5 __proto__ キーを含む保存値でもプロトタイプ汚染が起きず、
//      同居する正常な値は通常どおり復元される
//  C-6 正常な保存値はそのまま復元される（対照）
//
// ローカル HTTP サーバーで web/ と src/ を配信して読み込む。
// jsdom が見つからない環境では、警告を大きく表示してスキップする
// （無言で素通りすると「合格」に見えてしまうため）。
'use strict';

var jsdomMod = null;
// jsdom の解決候補：通常の node_modules → 環境変数 AGARI_JSDOM_PATH →
// リポジトリ相対（<workspace>/qa-scratch/node_modules/jsdom）。
// 公開リポジトリに内部の絶対パスを残さないため、相対解決に寄せている。
var JSDOM_CANDIDATES = ['jsdom'];
if (process.env.AGARI_JSDOM_PATH) JSDOM_CANDIDATES.push(process.env.AGARI_JSDOM_PATH);
JSDOM_CANDIDATES.push(require('path').join(__dirname, '..', '..', 'qa-scratch', 'node_modules', 'jsdom'));
JSDOM_CANDIDATES.forEach(function (p) {
  if (jsdomMod) return;
  try { jsdomMod = require(p); } catch (e) { /* 次の候補へ */ }
});
if (!jsdomMod) {
  // スキップを無言で素通りさせない。npm test が exit 0 でも、この
  // ファイルの検証は一切実行されていないことを目立つ形で警告する。
  console.error('');
  console.error('============================================================');
  console.error('【警告】jsdom が見つからないため DOM 回帰テストをスキップしました');
  console.error('  ファイル: ' + __filename);
  console.error('  このファイルの検証は一切実行されていません。jsdom のある');
  console.error('  環境か、AGARI_JSDOM_PATH の指定で再実行してください。');
  console.error('============================================================');
  process.exit(0);
}
var JSDOM = jsdomMod.JSDOM;
var VirtualConsole = jsdomMod.VirtualConsole;

var fs = require('fs');
var path = require('path');
var http = require('http');
var ROOT = path.join(__dirname, '..');
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

async function waitFor(fn, timeoutMs) {
  var t0 = Date.now();
  for (;;) {
    var v = fn();
    if (v) return v;
    if (Date.now() - t0 >= timeoutMs) return null;
    await sleep(50);
  }
}

var failures = [];
function check(cond, label) {
  console.log((cond ? '  OK  ' : '  NG  ') + label);
  if (!cond) failures.push(label);
}

var MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.txt': 'text/plain', '.json': 'application/json'
};
var server = http.createServer(function (req, res) {
  var urlPath = decodeURIComponent(req.url.split('?')[0]);
  var file = path.join(ROOT, urlPath);
  if (file.indexOf(ROOT) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

var VALID = {
  mode: ['simple', 'advanced'],
  cpuLevel: ['weak', 'normal', 'strong'],
  length: ['quick', 'short', 'standard']
};
var KEY_OF = { mode: 'mode', cpu: 'cpuLevel', length: 'length' };

// 保存値を仕込んでページを読み込み、初期化後の状態を返す。
async function loadWithSaved(baseUrl, payload) {
  var html = await new Promise(function (resolve, reject) {
    http.get(baseUrl + '/web/index.html', function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    }).on('error', reject);
  });
  var errors = [];
  var vc = new VirtualConsole();
  vc.on('jsdomError', function (e) {
    errors.push(String((e.detail && e.detail.message) || e.message || e));
  });
  var dom = new JSDOM(html, {
    url: baseUrl + '/web/index.html',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse: function (window) {
      if (payload != null) {
        try { window.localStorage.setItem('agariUiSettings.v1', payload); } catch (e) { /* 仕込み失敗は後段の検証で現れる */ }
      }
      window.addEventListener('error', function (ev) {
        errors.push(String(ev.message || (ev.error && ev.error.message) || 'error'));
      });
    }
  });
  var w = dom.window;
  await new Promise(function (res) {
    if (w.document.readyState === 'complete') res();
    else w.addEventListener('load', res);
  });
  await waitFor(function () { return w.AgariView && w.AgariView.settings; }, 20000);
  await sleep(100);
  return { dom: dom, w: w, errors: errors };
}

function checkedValue(w, name) {
  var r = w.document.querySelector('input[name="' + name + '"]:checked');
  return r ? r.value : null;
}

// セレクタ例外など、初期化を止める種類のエラーが無いこと。
function checkNoFatalError(errors, label) {
  var fatal = errors.filter(function (m) {
    return /Invalid selector|SyntaxError|querySelector/i.test(m);
  });
  check(fatal.length === 0, label + '（検出エラー: ' + (fatal.join(' / ') || 'なし') + '）');
}

// mode/cpu/length がすべて値域内かつ、実際にチェックされている
// ラジオと一致していること（＝検証付き復元が働いた状態）。
function checkRepaired(ctx, label) {
  var w = ctx.w, V = w.AgariView;
  check(!!V && !!V.settings, label + '：AgariView.settings が初期化されている');
  if (!V || !V.settings) return;
  ['mode', 'cpu', 'length'].forEach(function (name) {
    var key = KEY_OF[name];
    var v = V.settings[key];
    check(VALID[key].indexOf(v) >= 0 && v === checkedValue(w, name),
      label + '：' + key + ' が実在するラジオの値に修復されている（実値: ' + String(v) + '）');
  });
  // 書き戻された保存値も値域内に直っていること
  var raw = w.localStorage.getItem('agariUiSettings.v1');
  var parsed = null;
  try { parsed = JSON.parse(raw); } catch (e) { /* 下の check で落ちる */ }
  check(!!parsed && VALID.mode.indexOf(parsed.mode) >= 0 &&
    VALID.cpuLevel.indexOf(parsed.cpuLevel) >= 0 &&
    VALID.length.indexOf(parsed.length) >= 0,
    label + '：保存へ書き戻された値も値域内である');
}

(async function main() {
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;
  try {
    // C-1：破損JSON
    var c1 = await loadWithSaved(baseUrl, '{not-json');
    checkNoFatalError(c1.errors, 'C-1：破損JSONで初期化が止まらない');
    checkRepaired(c1, 'C-1');
    c1.dom.window.close();

    // C-2：型違いの値
    var c2 = await loadWithSaved(baseUrl, JSON.stringify({
      mode: 123, cpuLevel: { x: 1 }, length: ['standard'], deckId: 42, volume: 'loud'
    }));
    checkNoFatalError(c2.errors, 'C-2：型違いの値で初期化が止まらない');
    checkRepaired(c2, 'C-2');
    c2.dom.window.close();

    // C-3：セレクタを壊す文字列（S-01 実証値）
    var c3 = await loadWithSaved(baseUrl, JSON.stringify({
      mode: 'a"b][', cpuLevel: 'x"]', length: '"}'
    }));
    checkNoFatalError(c3.errors, 'C-3：セレクタを壊す保存値でも初期化が止まらない');
    checkRepaired(c3, 'C-3');
    c3.dom.window.close();

    // C-4：値域外の文字列
    var c4 = await loadWithSaved(baseUrl, JSON.stringify({
      mode: 'expert', cpuLevel: 'god', length: 'endless'
    }));
    checkNoFatalError(c4.errors, 'C-4：値域外の文字列で初期化が止まらない');
    checkRepaired(c4, 'C-4');
    c4.dom.window.close();

    // C-5：__proto__ を含む保存値
    var c5 = await loadWithSaved(baseUrl,
      '{"__proto__":{"polluted":"yes"},"mode":"advanced","cpuLevel":"strong"}');
    checkNoFatalError(c5.errors, 'C-5：__proto__ を含む保存値で初期化が止まらない');
    var polluted = 'eval不可';
    try { polluted = c5.w.eval('typeof ({}).polluted'); } catch (e) { /* 判定不能なら下で落とす */ }
    check(polluted === 'undefined', 'C-5：プロトタイプ汚染が起きていない（実値: ' + String(polluted) + '）');
    check(c5.w.AgariView.settings.mode === 'advanced' &&
      checkedValue(c5.w, 'mode') === 'advanced',
      'C-5：同居する正常な値（mode=advanced）は復元される');
    c5.dom.window.close();

    // C-6：正常な保存値（対照）
    var c6 = await loadWithSaved(baseUrl, JSON.stringify({
      mode: 'advanced', cpuLevel: 'strong', length: 'short'
    }));
    checkNoFatalError(c6.errors, 'C-6：正常な保存値で初期化が止まらない');
    check(c6.w.AgariView.settings.mode === 'advanced' &&
      c6.w.AgariView.settings.cpuLevel === 'strong' &&
      c6.w.AgariView.settings.length === 'short' &&
      checkedValue(c6.w, 'mode') === 'advanced' &&
      checkedValue(c6.w, 'cpu') === 'strong' &&
      checkedValue(c6.w, 'length') === 'short',
      'C-6：正常な保存値がそのまま復元される');
    c6.dom.window.close();
  } finally {
    server.close();
  }
  console.log(failures.length ? ('\n失敗 ' + failures.length + ' 件') : '\n全項目 OK');
  process.exit(failures.length ? 1 : 0);
})().catch(function (e) {
  console.error('テスト実行中に例外:', e);
  process.exit(1);
});
