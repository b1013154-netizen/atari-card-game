# ボタン素材化（先行修正）納品前レビュー

- 実施: 2026-12-22。レビュー担当は実装担当と別の文脈。
- 対象: ~/workspace/agari-card-game/ のボタン素材化変更（CSS 4ファイル＋index.html＋ui-battle.js のクラス付与）。
- 実装ノート: ~/workspace/card-game-design/button-style-notes.md
- 検証方法: ローカルに git が無いため、編集前 baseline は公開サイト（ボタン変更前の P1 デプロイ版、https://atari-card-game.pages.dev）の CSS 4ファイル全量と ui-battle.js を取得し、現行ファイルとセレクタ単位で突き合わせた。実ブラウザでの見た目確認はこの環境では不可のため、判定は CSS 読解・寸法突き合わせ・テスト実行の範囲。

## 総合判定: 合格（無条件）

実装側の主張は全項目で裏付けが取れた。寸法は baseline と完全一致、JS 変更は cancel クラス付与4箇所のみ、意味色は色相・役割レベルで維持、フォントの適用範囲とフォールバックも宣言どおり。npm test はレビュー側の実行でも終了コード 0。

## 項目別結果

### 1. 寸法不変の検証: 合格
baseline（公開サイトの変更前ファイル）と現行を全セレクタで突き合わせ、寸法プロパティ（padding／border幅／min-height／width／height／font-size／margin／border-radius／gap）に差分なし。代表例:
- base.css `button`: padding 7px 14px・border 1px・radius 8px・min-height 40px・font-size 14px、`button.big` 16px／10px 22px — 一致。
- settings.css: `.home-battle-btn`（min(320px,84vw)×68px・24px・radius 14px）、`.home-links button`（44px／8px 22px）、`.deck-card`（132px・min-height 76px・border 2px・padding 10px 12px）、`.mode-tile`（border 2px・padding 12px・min-height 76px）、`.segmented`（border 1px）／`label`（padding 11px 6px・min-height 44px・border-left 1px）、`.switch`（50×30px）／`::after`（24px・top/left 3px・checked left 23px）、`.setup-form .cta`（height 52px・margin-top 6px）、`.special-pick`（border 2px・padding 10px 12px） — 全て一致。
- battle.css: `.special-chip`（min-height 48px・padding 5px 10px・border 1px・font-size 13px）、`.declare-btn`（min-height 48px）、`.declare-main`（min-height 54px）、`.card-info-btn`（20×20px・padding 0）、`.p-chip`（min-height 30px・padding 3px 9px・border 1px）、`.end-turn-btn`（68×68px・min-height 68px・padding 4px・border 3px） — 一致。
- components.css: 変更は ≤980px の `.progress-summary` のみ（min-height 40px・padding 5px 10px・border 1px は一致）。帯域圧縮メディアクエリ群（≤720px／≤640px／gm-declare／721–840px／721–900px）は baseline と全値一致し、未介入を確認。

### 2. JS変更の範囲: 合格
- 現行 ui-battle.js の cancel クラス付与は主張どおり4箇所のみ: 効果モード「やめる」（840行）、捨て札モード「やめる」（870行）、発動確認モーダル「やめる」（1721行）、クエリモーダル「やめる（取り消す）」（1986行）。
- baseline 側に `classList.add('cancel')` と `h('button', 'cancel'` は存在せず、baseline の該当行は `h('button', '', 'やめる')` で、現行は第2引数が 'cancel' に変わっただけ。ハンドラ・文言は現行コードの読解でも従来どおり。
- src/ は本変更の時間帯に更新されたファイルなし（無変更）。

### 3. 意味色の不変: 合格
- ジャンルバッジ `.genre-badge`、状態バッジ `.badge.*`、`.ps-chip.completable/.done/.reach`、リーチ発光 `.card.reach-glow`／`reachPulse`、宣言パルス `declarePulse` は baseline と同一文面。
- 宣言 `.declare-btn` の緑は維持（中間色は baseline の #2e6b46 そのもの。border は #57b87c＝宣言主ボタンの発光枠と同じ既存の意味色グリーンに統一）。
- スペシャル `.special-chip` の紫は維持（地は #4a3566 を中心とする紫グラデーション、small の #cdbcf0 は不変）。usable の金枠＋発光も baseline の外側項を保持。
- 終了ボタン data-mode（cpu／wait／need／ready）の色分けと ready の発光は baseline の色を保持し、内側リングの追加のみ。
- 観察（欠陥ではない）: 選択中リングと主ボタンの基調が baseline の橙 #d98d3a／#b96a1e から金 #d9a83f 系へ統一されている。実装ノートと base.css 冒頭コメントで明示された設計意図（主ボタン＝濃い石地＋金縁）どおりで、選択の判別手段（外側リング＋地色変化）は保持されている。

### 4. 状態判別: 合格
- 押せない: `button:disabled` opacity 0.45、`.end-turn-btn:disabled` opacity 0.92、`.segmented label:has(input:disabled)` opacity 0.4 — baseline から不変。
- 選択中: デッキ／モードは金縁＋外側リング＋温かい石地、スペシャル自選は紫リング、セグメントは浮き上がり＋太字、スイッチ ON は琥珀グラデーション — いずれも非選択状態と CSS 上で明確に区別できる。
- hover は全ボタン種別に明るい側のグラデーション差分あり。コントラストが落ちて判別不能になった状態は読解範囲でなし。

### 5. フォント適用範囲: 合格
- Reggae One の指定は base.css の `button`、battle.css の `.special-chip`、settings.css の `.tile-name`／`.segmented label`／`.sp-name` のみ。JS 側の参照なし。デッキ名（`.dc-name`）は deck-card が `<button>` 要素のため button ルールから継承され、ノートの宣言と一致。
- 漏れなし: `.dc-meta`／`.tile-feature`／`.sp-desc`／`.special-chip small`／`.progress-summary` は本文フォントを明示。カード名・カード文（`.card` 系）、説明文、数値表示（`.leader-score`／`.p-score`／`.backs-count`／`.hand-count` 等）はボタンでも名前系ラベルでもなく本文フォントのまま。
- フォールバック: 全ての Reggae One 指定に本文スタック（Hiragino／Yu Gothic／Meiryo）が後置され、CDN 読み込みは `display=swap`。CDN 失敗時もフォールバックで表示される。
- 終了ボタン2行ラベルは Reggae One でも収まる（13px×3字≒39px ≦ 内容幅54px、≤980px 帯でも 12px×3字≒36px ≦ 46px）ことを寸法から確認。

### 6. npm test: 合格
レビュー側で `npm test` を実行し、終了コード 0（全スイート合格、最終表示「all P1 DOM checks OK」）を確認。実装側の主張（変更前 baseline と同一結果）と矛盾なし。

## 制約・残件
- 実ブラウザ／実機での見た目（質感の最終印象、Reggae One 実フォントでのラベル折り返し）はこの環境では確認できない。寸法がフォント非依存の固定値・min-height で担保されているため、崩壊リスクは低いと判断するが、公開後の実機確認は従来どおり推奨。
- baseline は公開サイトの P1 デプロイ版を使用した。ボタン変更と無関係な差分が混ざる余地はない（P1 公開後に CSS／ui-battle.js へ入った変更は本件のみ、という経緯と突き合わせ結果が整合）。
