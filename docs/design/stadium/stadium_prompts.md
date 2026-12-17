# スタジアム背景画像の仕様と Gemini 用プロンプト

作成：2026-12-12（DEC-20261212-46）　対象：バトル画面（`src/proto2d/battleStage.ts`）

## 1. 画像の仕様

| 項目 | 値 |
|---|---|
| サイズ | **1920×1080（16:9）推奨**。16:9 ならほかの大きさでもよい（中央合わせで拡大縮小） |
| 形式 | PNG または JPG |
| 置き場所 | `public/stadium/` |
| 描かれ方 | 画面（1280×720）より上下左右 5％ずつ大きく引き伸ばして描く。**画像の外周 約5％（左右 約64px・上下 約36px、1920×1080 換算）は画面に出ない**（カメラのゆれ・寄り用の余白） |
| 視点 | 斜め上から見下ろす（俯角 約20°）。リングは横長の楕円に見える（縦÷横 ≒ 0.34） |
| 遠近 | 手前ほど大きい。モンスターは手前で約1.3倍、奥で約0.75倍 |
| カメラの動き | 大きなダメージのときに最大1.3倍まで寄る・最大40px ゆれる |

### 画面の配置（1920×1080 の画像上の座標。`stadium_layout_guide.png` を参照）

| 場所 | 範囲 | 画像に描くもの |
|---|---|---|
| リングの砂の床 | 中心 (960, 701)、横 278〜1642、縦 469〜933 の楕円 | 平らで何も置かない床 |
| モンスターが動ける範囲 | 中心 (960, 701)、横 319〜1601、縦 483〜919 の楕円 | この中を2体が動く |
| リングの外周（石の縁） | 横 183〜1737、縦 428〜1034 の楕円 | 縁・段差 |
| 上の体力表示（UI） | 縦 0〜310、横 114〜714 と 1205〜1805 | **細かいものを置かない**（隠れる） |
| 下の指示ボタン（UI） | 縦 930〜1012、横いっぱい | 同上 |
| 左下の実況ログ（UI） | 横 114〜605、縦 758〜916 | 同上 |
| 背景の見せ場 | 縦 0〜470 の中央（横 700〜1200）と、リングの奥の観客席 | 照明・観客・大型ビジョンなど |

## 2. 2種類の作り方とファイル名

- **背景だけ（おすすめ）**：`<名前>.png`。ゲームが画像の上に**石の円形リングを描き重ねる**ので、リングの位置が多少ずれても問題ない。画像のリング部分（下の約60％）はほとんど隠れ、**上の観客席・照明・空と左右の端が見える**。
- **リングまで描き込んだ画像**：`<名前>_full.png`。リングを描き重ねない。画像のリングが上の座標に合っていないと、モンスターがリングの外を歩いて見えるので、ガイド画像と重ねて確認してから使う。

**`public/stadium/stadiums.json` に画像ごとの「リングの床の位置」（画像 px の楕円）を書くと、その画像はリングまで描いた画像として扱い、床がゲームのリングにぴったり重なるように自動で位置・大きさを合わせる**（2026-12-12 に作った12枚はこの方法で設定済み）。新しい画像に差し替えたときは、この数値も測り直す。

`_full` があればそちらを優先する。画像が無い大会は、今の絵で描いた夜のスタジアムになる。

| 大会 | ファイル名 | 無いときに使う画像 |
|---|---|---|
| 通常の地区大会 ランクG〜A | `district_g` 〜 `district_a` | `district` |
| 月例の地区大会 | `district_monthly` | `district` |
| 地区予選（夏・冬） | `qualifier` | `district` |
| 地域大会 | `regional` | `national` |
| 全国大会 | `national` | — |
| 世界大会 | `world` | `national` |

## 3. Gemini への頼み方

1. `stadium_layout_guide.png` を添付する（配置の参考として）。
2. 下の「共通の指示」＋「大会ごとの指示」を続けて貼る。
3. 出てきた画像を 1920×1080 に合わせ（違う比率なら16:9に切り抜く）、`public/stadium/` に置いてブラウザを再読み込みする。

英語の方が Gemini の画像生成は安定するため、プロンプトは英語にしている（日本語訳を併記）。

### 共通の指示（毎回この後ろに大会ごとの指示を付ける）

```
Create a 16:9 landscape background image, 1920x1080 pixels, for a 2D monster battle game.
Use the attached layout guide only for composition; do not copy its colors, text or boxes.

Scene: an EMPTY battle arena seen from an elevated camera (about 20 degrees looking down), wide-angle, centered and symmetrical.
In the lower center there is a large, flat, circular fighting ring. Because of the camera angle it appears as a wide ellipse:
its center is at about x=960, y=700; it spans roughly x=280 to x=1640 and y=470 to y=930. The ring floor is flat, clean and uncluttered.
Behind the ring (upper half of the image) are spectator stands, lights and the atmosphere of the venue described below.

Style: cel-shaded Japanese anime / cartoon style, bold dark outlines, vivid saturated colors, clean flat shading, high contrast,
matching cute 2D monster characters. Strong sense of depth.

Rules:
- No characters, no monsters, no people in the foreground, no fighters on the ring (crowd in the stands is fine, small and simplified).
- No text, no letters, no numbers, no logos, no watermarks, no UI elements, no real-world national flags.
- Keep the top-left and top-right corners (where the game shows health bars) simple and slightly darker.
- Keep the bottom strip (bottom 15%) simple; the game shows buttons there.
- Keep the outer 5% of the image unimportant (it may be cropped).
```
（訳：2Dモンスター対戦ゲーム用の16:9・1920×1080の背景。添付のレイアウトガイドは構図の参考のみ。誰もいない闘技場を約20°見下ろす広角・左右対称の視点。下中央に平らな円形リング（楕円に見える。中心 x960,y700、横280〜1640・縦470〜930）。上半分に観客席・照明。アニメ調セルルック、太い輪郭線、鮮やかな色。人物・文字・ロゴ・UI・実在の国旗は描かない。左上と右上の角・下15％・外周5％は簡素に。）

### 大会ごとの指示

格が上がるほど、会場が大きく・明るく・豪華になるようにしている。

**通常の地区大会 ランクG（`district_g`）— 村の手作り会場**
```
Venue: a tiny countryside village arena on a grassy field at late afternoon. The ring is a simple dirt circle edged with rope and wooden stakes.
A few low wooden benches with a handful of villagers, a small wooden fence, hand-made cloth bunting, rice fields and soft green hills in the background, warm orange sunset sky.
Humble, cozy and rustic. Small scale.
```
**ランクF（`district_f`）— 町の広場**
```
Venue: a small town square arena at sunset. The ring is packed earth edged with old stone blocks.
Small wooden bleachers with a modest crowd, paper lanterns strung on poles, a few market stalls, town rooftops in the background. Warm, friendly, festival-like but small.
```
**ランクE（`district_e`）— 小さな屋外グラウンド**
```
Venue: a small outdoor sports ground at dusk. The ring is a sand circle with a concrete edge.
Low concrete step seating on one side with a moderate crowd, two simple floodlight poles just turned on, chain-link fence, purple-orange dusk sky.
```
**ランクD（`district_d`）— 地方の中規模スタジアム**
```
Venue: a mid-sized regional open-air stadium in early evening. The ring is a sand floor with a stone rim.
Curved concrete stands about half full, four floodlight towers casting beams, colorful plain banners (no text) hanging on the railings, deep blue evening sky with first stars.
```
**ランクC（`district_c`）— 屋根付きスタンドの夜のスタジアム**
```
Venue: a night stadium with a covered grandstand. The ring is a polished stone ring with a sand floor and a glowing white border line.
Packed stands under a metal roof, many floodlights, light beams through slight haze, team-colored plain flags waving (no text), dark navy night sky.
```
**ランクB（`district_b`）— 大きなアリーナ**
```
Venue: a large modern arena at night. The ring is a stone platform with a sand floor and blue LED lights along its rim.
Tall tiered stands full of cheering spectators with glow sticks, moving spotlights, a giant blank video screen above the stands (no text or image on it), light haze, small sparkles of camera flashes.
```
**ランクA（`district_a`）— 地区の頂点の大スタジアム**
```
Venue: the most prestigious district stadium, grand and glamorous at night. The ring is a white marble ring with gold trim and a sand floor.
Huge packed stands, dramatic crossing spotlights, golden decorations and tall pillars with flames, confetti in the air, banners in red and gold (no text), cinematic lighting.
```
**月例の地区大会（`district_monthly`）— お祭りの会場**
```
Venue: a Japanese summer-festival themed arena at night. The ring is a sand circle edged with straw bales like a sumo ring.
Rows of red paper lanterns, festival food stalls, a wooden yagura tower with drums in the background, fireworks in the night sky, cheerful crowd in yukata (small, simplified).
```
**地区予選（`qualifier`）— 緊張感のある予選会場**
```
Venue: a serious qualifier stadium at night with a tense, dramatic mood. The ring is dark stone with a sand floor and a red glowing rim.
Stands filled with spectators, red and black plain hanging banners (no text), strong white spotlights focused on the ring from above, dark stormy sky with distant lightning.
```
**地域大会（`regional`）— 地方代表が集う大会場**
```
Venue: a large regional championship stadium at night. The ring is a stone ring with a sand floor and orange light strips along the rim.
Big stadium bowl with packed stands, many floodlight towers, large plain banners in several bright colors (no text), fireworks bursting high above, energetic atmosphere.
```
**全国大会（`national`）— 全国の頂点を決める巨大ドーム**
```
Venue: a gigantic national championship dome stadium at night, the biggest stage in the country. The ring is a gleaming white and gold ring with a sand floor and a glowing golden rim.
Enormous sold-out stands rising high, a huge lit dome roof with a ring of lights, many sweeping spotlights, golden confetti, fireworks, giant blank video screens (no text or images), epic and majestic.
```
**世界大会（`world`）— 世界の頂点を決める未来的アリーナ**
```
Venue: a futuristic world championship mega-arena, larger than anything else, at night. The ring is a high-tech circular platform with a sand floor and a rainbow-glowing rim.
Colossal stands full of spectators from all over the world waving plain colorful flags (no real national flags, no text), holographic light rings floating above the arena, laser beams, aurora-like lights in the night sky, a giant golden trophy sculpture far in the background. Spectacular and awe-inspiring.
```

## 4. うまくいかないとき

- **文字が入ってしまう**：「Absolutely no text or letters anywhere.」を足す。それでも入る場合は画像編集で消す。
- **人物がリングに立つ**：「The ring must be completely empty.」を足す。
- **リングが正面から見た丸になる**：「The ring looks like a wide flat ellipse because the camera looks down at about 20 degrees.」を足す。背景だけの使い方（`_full` なし）ならリングの形は気にしなくてよい。
- **比率が16:9にならない**：生成後に1920×1080へ切り抜く（左右・上下の中央合わせ）。
