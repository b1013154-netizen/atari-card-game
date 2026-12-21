// リーダー絵の差し替えマップ（ui-redesign2-spec 第8項）。
// AgariLeaderArt に { デッキID: 画像URL } を指定すると、その絵が相手
// リーダー肖像として円形切り抜きで表示される（art.js の AgariCardArt と
// 同じ流儀）。URL指定が無いデッキは AgariLeaderCard のカード名 →
// AgariCardArt の順に解決し、絵が無い場合はカード名の頭文字メダリオンになる。
// 2026-12-21: デッキ専用リーダーイラスト（生成画像を目視確認済み）を
// 全デッキに登録。画像実体は web/art/leaders/ に置き、サイト側で配信する
// （バイナリは GitHub に送れないため、リポジトリにはこの参照のみが入る）。
window.AgariLeaderArt = {
  deck1: 'art/leaders/daily-friend.webp',
  deck2: 'art/leaders/wizard-girl.webp',
  deck3: 'art/leaders/researcher.webp',
  deck4: 'art/leaders/trickster.webp',
  deck5: 'art/leaders/sporty-runner.webp',
  deck6: 'art/leaders/strategist.webp'
};
window.AgariLeaderCard = {
  deck1: 'サンタ',
  deck2: '勇者',
  deck3: '織田信長',
  deck4: '妖精',
  deck5: 'フェニックス',
  deck6: 'タカ'
};
