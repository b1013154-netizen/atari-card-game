// リーダー絵の差し替えマップ（ui-redesign2-spec 第8項）。
// 対戦画面の相手リーダー肖像は、ここで指定した「デッキ代表カード」の絵を
// 円形に切り抜いて暫定表示する。正式なリーダー絵が用意できたら、
// AgariLeaderArt に { デッキID: 画像URL } を入れるだけで差し替わる
// （art.js の AgariCardArt と同じ流儀）。URL指定が無いデッキは
// AgariLeaderCard のカード名 → AgariCardArt の順に解決し、絵が無い場合は
// カード名の頭文字メダリオンになる。
window.AgariLeaderArt = {
  // 例: "deck1": "art/leader/deck1.webp"
};
window.AgariLeaderCard = {
  deck1: 'サンタ',
  deck2: '勇者',
  deck3: '織田信長',
  deck4: '妖精',
  deck5: 'フェニックス',
  deck6: 'タカ'
};
