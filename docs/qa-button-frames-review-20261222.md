# ボタン画像フレーム化 再レビュー結果（2026-12-22）

レビュー担当（実装とは別の文脈）。コードは変更していない。
検証方法: ライブサイト（P4公開時点）の CSS 4ファイルを取得して現行とセレクタ単位で機械比較、CSS 読解、HTML/JS のクラス・状態ロジック照合、アセットの PIL 実測、npm test の自己実行。実ブラウザ・実機での見た目確認はこの環境では不可（特に iOS Safari の border-image fill 描画は未検証）。

## 総合判定: 条件付き合格

コード上の欠陥は見つからなかった。寸法・適用箇所・状態表現・フォールバックは主張どおり。条件は実機でしか判定できない2件（下記）で、実装ノート側も推奨として挙げていた項目と、今回の読解で新たに数値化したテキスト収まりの観察帯。

## 項目別結果

### 1. 寸法・タップ領域: 合格
- P4公開時点（ライブサイト取得）と現行をセレクタ単位で機械比較し、対象ボタンの寸法プロパティ（width／height／min-height／font-size／flex）は全て一致: 対戦ボタン min(320px,84vw)×68px、石板 min-height 62px、CTA 100%×52px、スペシャル自選 min-height 52px、モーダル min-height 48px、結果 min-height 50px、ドック min-height 48px／font-size 15px、終了ボタン 68×68px（小画面 60px の上書きも一致）。
- 差分は新規の ::before 装飾レイヤー（.title-start::before、.end-turn-btn::before）のみで、ボタン箱の寸法には影響しない。box-sizing: border-box（base.css）のため border 幅・padding の内側変更で外寸は動かない。
- メダリオンのはみ出しを再計算: PC幅は高さ112%→76.2px、幅 88.1px、左右はみ出し ≒10.1px ≦ right 余白 12px。小画面は高さ106%→63.6px、幅 73.6px、はみ出し ≒6.8px ≦ right 8px。ノートの主張と一致。タップ判定は従来の 68px（小画面60px）の箱のまま。
- npm test の寸法系（ui-redesign3／ui-p1）は合格（項目5）。

### 2. フレーム適用の実在: 合格
主張する適用箇所は全て実ファイルで確認し、当て先の要素（index.html／ui-*.js のクラス）とも一致した:
- タイトル .title-start::before（主・方式B。要素は position:absolute で ::before の配置基準になる）、ホーム #home-battle＝button.primary.home-battle-btn（主・大）、.home-menu .home-slab ×3（副・小）、設定 .setup-form .cta.primary（主・大。#setup-back は form.setup-form 内で .menu-back-btn＝副・中）、スペシャル自選 #special-confirm（主・大）／#special-random・#special-back は .special-actions button:not(.primary)（副・中）、モーダル .modal-actions .primary／:not(.primary)（取消 .cancel は副＋saturate(0.45)）、ドック .action-bar button.primary（主・中）、詳細 .detail-use-btn.primary（主・中）、結果 .result-actions 主／副、終了ボタン .end-turn-btn::before（メダリオン・方式B）。
- 意味色の破壊なし: 宣言ボタンはクラスが declare-btn／declare-main／declare-chip で .primary を持たず、置き場も .declare-bar 側のため .action-bar button.primary にマッチしない。ジャンルバッジ、ps-chip、スペシャル棚チップ、選択タイル類にはフレーム規則が当たっていない。
- アセット実在: btn-primary.webp 1000×363／btn-sub.webp 1000×369／btn-round.webp 700×605（いずれも RGBA 透過）でノートと一致。

### 3. 状態判別: 合格
- disabled: フレーム化ボタンは opacity を 1 に戻し filter: grayscale(0.5) brightness(0.62) で減彩＋暗転（settings／components／battle の各 :disabled 規則を確認）。二重暗転の回避は指定どおり。#home-battle には disabled リセット規則がないが、JS で disabled にされる箇所がない（クリックで設定画面へ進むだけ）ため実害なし。
- 準備中の石板（.home-slab.soon）は opacity 0.55＋saturate(0.3) brightness(0.78) で押せない見た目を維持。
- 終了ボタンの data-mode: JS の renderEndTurnBtn を照合し、ready ⇔ enabled=true（disabled=false）のため、緑発光の :not(:disabled) 条件とちょうど一致する。need＝金の発光、cpu＝grayscale(0.55) brightness(0.7)、wait＝saturate(0.55) brightness(0.85) で、文字色の従来割当も維持。4状態は互いに判別可能。終了ボタンには全体の :disabled opacity 0.45 ではなく従来の 0.92 が残っている（フレーム側のリセット規則の対象外で正しい）。
- hover 発光・押下 1px 沈下は全適用ボタンに指定あり。終了ボタンは transform 競合を避けてラベル側を沈める指定になっている。

### 4. テキストの収まり: 合格（観察事項2件）
- slice の妥当性: PIL で宝石面を実測。btn-primary の面の上下は y ≒ 17.4%〜78.5%（閾値による読み）で、slice 上下18%（＝面の縁に一致）と矛盾しない。btn-round の暗色円盤は直径 ≒626px・中心 (350, 303)（中心はノートの (350, 302) と一致。ノートの「直径420px」は平坦部の読みで、ラベル 52px はどちらの読みでも暗色面の内側に収まる）。
- 終了ボタン「あと◯枚」: 1桁なら 4字×13px＝52px ≦ 内容幅 54px で収まる（ノートと一致）。2桁は現実の手札超過では起きにくく、起きても縦は2行分（≒33px）が宝石面に収まる。
- 観察事項A（ドック主ボタン）: 最長ラベル「確定してターンを終える」（11字×15px＝165px）は、ボタン幅 251px 以上で1行に収まる。実装側の PIL 検証幅 257px では内側 171px で余裕 6px。捨て札モードのドックは長い説明ラベル＋確定＋やめる の3要素 flex のため、実幅が 251px を割る帯域では2行折り返し→縦あふれ（内容高 28px に対し2行 ≒36px）の可能性がある。レイアウトエンジンなしでは確定できないため、実機確認条件に入れる。
- 観察事項B（スペシャル自選）: 「この5枚で開始」（7字×16px＝112px）はボタン幅 216px 以上で1行。.special-actions は flex-wrap: wrap のため狭幅では行が分かれて幅が確保されるが、コンテナ幅 ≒500〜600px の帯域では1行3ボタン並びのまま確定ボタンが ≒184px まで圧縮され、2行折り返しになり得る。ただしバー自体に固定高はなく行が高くなるだけで切り捨ては起きない。

### 5. npm test: 合格
- レビュー側で実行し終了コード 0。最終行「all P1 DOM checks OK」「all redesign3 DOM checks OK」を含み、全スイート合格。ログ中の WARNING 3件は既知の出典データ差異（WARNING の部分一致）で失敗ではない。テスト期待値の変更なしも主張どおり（テストファイルに触れた形跡なし）。

### 6. フォールバック: 合格
- 全フレーム規則に紺の放射グラデーション（#2b2e57→#10122a、宝石面に近い色）が background として下敷きされている。border-image の fill が無視される環境では中央 slice が描かれず、下のグラデーションが面として見えるだけで破綻しない構造。-webkit-border-image も併記されている。
- 終了ボタンは方式B（::before の background-image）のため fill 問題自体がなく、ベースの button:hover 背景が透けないよう hover 時 background: none が明示されている。

## 条件（実機確認事項）
1. iOS Safari 実機で border-image fill の描画（中央の宝石面が出るか）と、メダリオンはみ出しの見え方を確認する。
2. 実機（または狭幅）でドックの「確定してターンを終える」「山札から引く（◯枚）」が1行に収まるか、スペシャル自選の「この5枚で開始」が中幅帯（≒500〜600px）で折り返さないかを確認する。

## 備考
- 設定 CTA の border 幅は 11px／26px で、ノートの「大＝12px／28px」はホーム対戦ボタンの値。比率（≒2.3:1）は保たれており実害のない表記差として記録する。
- #home-battle の font-size が 16px 計算になる既存状態（ノートの観察事項）は今回も不変。フレーム化の範囲外として妥当。
