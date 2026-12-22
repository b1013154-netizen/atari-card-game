# ボタン素材化（先行修正）実装ノート

- 実施: 2026-12-22。ユーザー指摘「デッキ・スキン・図鑑などのボタンがエクセルやパワポで作ったみたいで没入感を損なう。ボタンの話だけでなく全体の話」への先行対応。全面再設計（P4）とは別に、現行画面のボタンの見た目だけを直した。
- 方針: 平らな単色＋細枠をやめ、魔法の決闘盤の世界の素材（石・金属）で作る。質感は CSS のみで表現（層グラデーション＋石目＋box-shadow の内側ライン）。レイアウト・寸法・配置は一切変えない。

## 質感の作り方（共通レシピ）

- 地: `linear-gradient(180deg, 上面の光 rgba(255,255,255,0.14)→42%で消える, …)` ＋石目 `repeating-linear-gradient(0deg, 白0.025/黒0.025 を 2px 刻み)`（プレイマットの織り目と同手法）＋本体の縦グラデーション、の3層。
- 縁の二重線・彫り込み: `box-shadow` の inset で作る — `inset 0 0 0 1px 暗色`（彫り込み線）、`inset 0 1px 0 白系`（上面の光）、`inset 0 -3px 5px 黒`（下面の影）、外側に `0 2px 5px rgba(0,0,0,0.4)`（落下影）。
- 役割分担:
  - 副ボタン（既定）: 石地（青灰グラデーション）＋銀縁 `#93a9bc`。
  - 主ボタン `.primary`: 濃い石地（茶系グラデーション）＋金縁 `#d9a83f`、文字は金寄りの `#ffeec2`。
  - 取消 `.cancel`: くすんだ石地（赤灰グラデーション）＋鈍い縁 `#8d7373`、主張を落とす。
  - 宣言 `.declare-btn`: 上がり・完成の緑（意味色）は維持し、同じ石レシピを緑で。
  - スペシャル `.special-chip` / 自選の選択中: スペシャルの紫（色の役割）は維持し、質感だけ重ねる。
  - 選択中（デッキ／モード／スペシャル自選）: 金縁＋温かい石地＋内側の金の滲み。従来の外側リング `0 0 0 1px` は選択の合図として維持。

## フォント

- ボタンラベルに Reggae One（Google Fonts、SIL OFL、ユーザーがゲーム内UIフォントとして決定済み）を適用。読み込みは index.html の `<link>`（preconnect＋`display=swap`）。
- 適用先: `button` 全般、`.segmented label`、`.mode-tile .tile-name`、`.special-pick .sp-name`、`.special-chip`（名前部分）。
- 適用しないもの（本文・データ表示として本文フォントに戻した／維持した）: `.deck-card .dc-meta`、`.special-chip small`、`.progress-summary` の中身、カード名・カード文・説明文全般。
- フォールバックは従来の本文スタック（Hiragino/Yu Gothic/Meiryo）。

## 変更ファイルとセレクタ

### web/index.html
- `<head>` に Google Fonts の preconnect 2行＋Reggae One の stylesheet link を追加（CSS読み込みより前）。

### web/css/base.css
- `button`（地・銀縁・内側ライン・text-shadow・フォント）、`button:hover`、`button.primary`／`:hover`（金縁＋濃い石地）、新設 `button.cancel`／`:hover`、`button.big` は従来どおり。
- 冒頭コメントの色の役割を実態に合わせて更新（橙→金縁＋濃い石地）。

### web/css/settings.css
- `.home-battle-btn`: box-shadow を「.primary の内側ライン＋大きな外影」に差し替え（寸法不変）。
- `.home-links button`: 背景を透過つき石グラデーションに。
- `.deck-card`／`:hover`／`.selected`、`.mode-tile`／`.checked,:has(input:checked)`、`.special-pick`／`.selected`: 石板レシピ。`.dc-meta` は本文フォントへ明示。`.tile-name`／`.sp-name` に Reggae One。
- `.segmented`（容器＝暗い石の溝＋内影）、`.segmented label`（Reggae One）、`label.checked,:has(input:checked)`（光を受ける石板）。
- `.switch`／`::after`／`:checked + .switch`: 溝と金属つまみの質感（寸法不変、ON色の琥珀系は維持）。
- `.setup-form .cta`: box-shadow を「.primary の内側ライン＋従来の外影」に差し替え。

### web/css/battle.css
- `.special-chip`／`small`／`.usable`: 紫の石レシピ＋フォント振り分け。使用可の金発光は維持。
- `.declare-btn`／`:hover`、`.declare-main`: 緑の石レシピ。主ボタンの発光枠 box-shadow に内側ラインを追加。
- `.card-info-btn`: 石色の放射グラデーション＋内側の光（寸法不変）。
- `.p-chip`: 石レシピ。
- `.end-turn-btn` と `[data-mode="cpu"]`／`["need"]`: 円形・68px・border 3px は維持し、中央の盛り上がり（放射グラデーション層）と内側二重リングを追加。`["ready"]` の発光 box-shadow にも内側リングを合成。

### web/css/components.css
- `.progress-summary`（〜980px）: 背景・枠を石レシピに。中身は進捗データのためフォントは本文のまま、text-shadow は無効化。min-height・padding・border幅は従来どおり。

### web/ui/ui-battle.js（クラス付与のみ・ロジック変更なし）
- 取消ボタンは CSS だけでは選択肢ボタンと区別できないため、「やめる」ボタンの生成4箇所に表示専用クラス `cancel` を付与:
  - 効果モードの「やめる」（bCancelE）、捨て札モードの「やめる」（bCancelD）: `h('button', 'cancel', 'やめる')`。
  - 発動確認モーダルの「やめる」、クエリモーダルの「やめる（取り消す）」: `modalButton(...)` の戻り値に `.classList.add('cancel')`。
- ハンドラ・状態遷移・文言は一切変更していない。

## 寸法を変えていないことの確認

- 方法: 編集前に読み取った各ファイル原文と、編集後の寸法プロパティ（width／height／min-height／padding／margin／border 幅／border-radius／font-size／gap）をセレクタ単位で突き合わせた。変更したのは background／border-color／box-shadow／color／font-family／text-shadow のみ。
- 代表値（編集前＝編集後）: `button` padding 7px 14px・border 1px・radius 8px・min-height 40px／`.deck-card`・`.mode-tile`・`.special-pick` border 2px・min-height 76px（pick は除く）／`.end-turn-btn` 68×68px・border 3px・padding 4px（〜980px の 60px 上書きは components.css 側で不変）／`.special-chip` min-height 48px・padding 5px 10px／`.declare-main` min-height 54px、`.action-bar button` 48px／`.segmented label` min-height 44px・padding 11px 6px／`.switch` 50×30px・つまみ 24px／`.progress-summary` min-height 40px・padding 5px 10px。
- 再設計3／P1 の寸法系検証（H01 の終了ボタン配置、gm-declare／gm-discard の帯域圧縮、ドロップ領域）は CSS の寸法値に依存するため、上記の不変をもって予算を壊していないことの根拠とする。components.css の圧縮メディアクエリ群には一切手を入れていない。
- 終了ボタンのラベルは Reggae One でも各行 span（「ターン」「終了」等）が内容幅 54px に収まる（全角かな 1em×3字＝39px 相当）ことを寸法から確認。

## 状態表現の維持

- 押せない: `button:disabled` の opacity 0.45 は従来どおり。
- 選択中: デッキ／モード／スペシャル自選は金（紫）リング＋地色変化を維持。セグメントは浮き上がり＋太字。
- リーチ・宣言パルス・ジャンルバッジ・ps-chip の状態色（completable／reach 等）: 一切変更していない（意味色は対象外）。
- 終了ボタンの data-mode（cpu／wait／need／ready）の色分けと発光は維持。

## 検証

- `npm test` 終了コード 0（全スイート合格、NG 0件）。変更前 baseline も exit 0 で、結果は同一。
- CSS の波括弧バランスを4ファイルとも確認（不一致なし）。
- 実機・実ブラウザでの見た目確認は未実施（この環境では不可）。フォントは CDN 読み込みのため、オフライン環境ではフォールバックフォントで表示される（レイアウト寸法はフォント非依存の固定値・min-height で担保）。

## 対象外（今回触っていない）

- パネル・盤面・バナー等のボタンでない要素の質感（P4 の全面再設計で扱う）。
- タイトルロゴ（画像化が決定済み）、ホームの絵、プレイマット。
- ジャンルバッジ、カード自体の見た目。
