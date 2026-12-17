# 16 コマ割りアニメ素材仕様（Gemini で作る場合）

2026-12-12 作成。切り絵アニメ（`src/proto2d/cutout/`）の保険として、コマ割りの絵をあとから足せるようにするための取り決めと、Gemini 用のプロンプトをまとめる。
今はまだゲームに読み込む処理は作っていない。この形式どおりに素材がそろったら、読み込み処理を足す。

---

## 1. 前提（今の絵の作り）

- モンスターの絵は「ボディ画像（800×800・背景透過）」＋「共通の顔パーツ（目・鼻・口・耳・角・とさか）」を実行時に重ねて作っている。
  - ボディ：`IMAMON_Antigravity_V19/bodies/{種族ID}/{種族ID}_{属性}.png`（例：`bodies/03/03_fire.png`）
  - ボディの顔の部分は **目・口の無いのっぺらぼうの肌色の板** になっている。個体ごとの顔はここへ重ねる。
- バトルでは **正面向きの絵** を左右反転して、左右どちら向きにも使っている。
- そのため、コマ割りの絵も次の3つを守る。
  1. **顔は描かない**（今と同じのっぺらぼうの板のまま）。顔パーツはゲーム側が各コマの顔の位置へ重ねる。
  2. **正面向き（やや斜め）のまま**、動きは **画面の右側（見ている人から見て右）** へ向けて出す。左向きはゲームが反転する。
  3. 属性ごとの色違いは、まず1属性（炎）で作り、色替えはあとで検討する。

## 2. 作る動き・コマ数・時間

バトル画面（`src/proto2d/motion.ts`）の動作の長さ・当たる時刻に合わせる。

| 動き（ファイル名の action） | 使う場面 | コマ数 | 全体の長さ | 区切り |
|---|---|---|---|---|
| `walk` 歩く | 試合中の移動 | 8 | 0.72 秒でくり返し | 1〜4：右足を上げて下ろす、5〜8：左足を上げて下ろす |
| `punch` 殴る | 物理技 | 6 | 0.8 秒 | 1〜2：溜め（右腕を引く）、3：当たる瞬間（0.3 秒）、4：打ち抜き、5〜6：戻り |
| `shoot` 撃つ | 遠距離技（特殊技） | 5 | 0.8 秒 | 1〜2：溜め（右手を引く）、3：撃つ瞬間（0.22 秒）、4：撃ったあと、5：戻り |
| `special` 必殺技 | 必殺技 | 8 | 1.9 秒 | 1〜4：両腕を頭の上へ上げて溜める（〜0.85 秒）、5〜6：両腕を相手の方へ突き出して放つ（〜1.4 秒）、7〜8：戻り |

最低限そろえるのは `walk`・`punch`・`special` の3つ。`shoot` が無いときは `special` の5〜6コマ目を短く使う。

## 3. ゲームに読み込む形式

### 3.1 置き場所とファイル名

```
public/sprites/frames/{種族ID}/{種族ID}_{属性}_{action}.png   … スプライトシート（下の形式）
public/sprites/frames/{種族ID}/{種族ID}.json                  … コマの情報（下の形式）
```

例：`public/sprites/frames/03/03_fire_punch.png`、`public/sprites/frames/03/03.json`

Gemini が出した元の画像（加工前）は `docs/image/frames_raw/{種族ID}/` に残す（やり直し用。ゲームでは読まない）。

### 3.2 スプライトシート（PNG）

- **1コマ 512×512 px**、**横一列** に左から順番に並べる（`walk` なら 4096×512）。
- **背景は透過**（RGBA の PNG）。
- 全コマで **足元の高さをそろえる**：足の裏が y = 490 px、体の中心が x = 256 px。
- キャラの大きさは今のボディ画像と同じ比率（800×800 のボディを 512×512 に縮めた大きさ）にそろえる。コマごとに大きさが変わらないようにする。
- 腕を突き出すコマでコマからはみ出しそうなら、キャラ全体を小さくせず、はみ出す部分だけ切れてよい（ゲーム側でエフェクトを重ねる）。

### 3.3 コマの情報（JSON）

```json
{
  "speciesId": "03",
  "cell": 512,
  "footY": 490,
  "centerX": 256,
  "actions": {
    "walk":    { "frames": 8, "durations": [0.09, 0.09, 0.09, 0.09, 0.09, 0.09, 0.09, 0.09], "loop": true },
    "punch":   { "frames": 6, "durations": [0.1, 0.1, 0.1, 0.15, 0.17, 0.18], "hitFrame": 2 },
    "shoot":   { "frames": 5, "durations": [0.11, 0.11, 0.14, 0.2, 0.24], "fireFrame": 2, "hand": [[0, 0], [0, 0], [470, 250], [470, 250], [0, 0]] },
    "special": { "frames": 8, "durations": [0.2, 0.2, 0.2, 0.25, 0.25, 0.3, 0.25, 0.25], "fireFrame": 4 }
  },
  "face": {
    "walk":    [[0, 0, 0], [0, -4, 2], "…コマ数ぶん"],
    "punch":   ["…"],
    "special": ["…"]
  }
}
```

- `durations` は各コマの表示時間（秒）。合計が2章の長さになるようにする。
- `hitFrame` / `fireFrame` は当たる・撃つコマの番号（0 始まり）。
- `hand` は弾やエフェクトを出す手の位置（コマ内の px）。
- `face` は **各コマの顔の板の位置ずれ**：`[横ずれpx, 縦ずれpx, 回転(度)]`。基準は1章のボディ画像の顔の位置を 512 px に縮めた位置。ゲームはこの値で顔パーツをずらして重ねる。
  顔の板は肌色の単色なので、色で探せば自動で測れる（測る小さなスクリプトは素材がそろってから作る）。

## 4. Gemini での作り方

### 4.1 手順

1. Gemini（画像生成ができるモデル）に、**参照画像として今のボディ画像を添付** する。例：`IMAMON_Antigravity_V19/bodies/03/03_fire.png`
2. 下のプロンプトを貼る。**1回の依頼で1つの動き（1本の横一列）** にする。全コマを1枚で頼むと崩れやすい。
3. Gemini は透明な背景を正しく出せないことが多いので、**背景はマゼンタ（#FF00FF）一色** で出させ、あとで透過にする。（緑の背景は草属性の色と重なるので使わない）
4. 出てきた画像を `docs/image/frames_raw/` に保存し、コマごとに切り分け → 512×512 にそろえる → 足元を y=490 に合わせる → 背景を透過、の順で加工して 3.2 の形式にする。
5. 気に入らないコマだけ、そのコマの説明を書いて1コマずつ作り直す（4.3 の「1コマ直し」）。

### 4.2 共通の前置き（毎回プロンプトの先頭に付ける）

```
You are making sprite animation frames for a 2D monster battle game.
The attached image is the official character design. Reproduce THIS EXACT character in every frame:
same proportions, same colors, same thick black outlines, same cel shading, same flat-color anime game style.
Do not redesign, do not add accessories, do not change the color palette.

Very important rules:
- The face area is an empty flat skin-colored plate with NO eyes, NO nose and NO mouth. Keep it blank in every frame, exactly like the reference. (Facial features are added later by the game.)
- Keep the character facing the viewer (front view, very slight 3/4 is OK). All attacks are directed toward the RIGHT side of the image.
- Background: solid flat magenta (#FF00FF) everywhere, no shadow on the ground, no gradient, no floor, no text, no frame numbers.
- Lay out the frames in ONE horizontal row, left to right, evenly spaced, each frame in an equal square cell.
- The character must be the same size in every frame, and the soles of the feet must be on the same horizontal line in every frame.
- No motion blur, no speed lines, no effects, no energy, no particles (effects are added by the game).
```

### 4.3 動きごとのプロンプト（前置きの後ろに付ける）

**歩く（walk・8コマ）**

```
Animation: WALK CYCLE in place, 8 frames, looping, front view.
Frame 1: standing, weight centered, both feet on the ground.
Frame 2: lifting its right leg (viewer's left) a little, body shifting weight to the other leg, tail swinging.
Frame 3: right leg lifted highest (knee up, foot about one third of the leg height off the ground), arms swinging naturally.
Frame 4: right leg coming down, about to land.
Frame 5: standing, weight centered (mirror of frame 1 timing).
Frame 6: lifting its left leg (viewer's right) a little.
Frame 7: left leg lifted highest, arms swinging the opposite way.
Frame 8: left leg coming down, about to land.
The body bobs up slightly when a leg is lifted. Head stays upright. The motion must loop smoothly from frame 8 back to frame 1.
```

**殴る（punch・6コマ）**

```
Animation: PUNCH, 6 frames, front view, the punch goes toward the RIGHT side of the image.
Frame 1: anticipation - crouches slightly, pulls the right-side arm (viewer's right) back and in toward the chest, fist clenched, body leaning slightly back to the left.
Frame 2: deeper anticipation - shoulders twisted, fist pulled back as far as possible, tail raised.
Frame 3: IMPACT - the right-side arm fully extended straight out horizontally to the right, fist at shoulder height, body leaning forward to the right, front foot stepping to the right, other arm pulled in as a guard.
Frame 4: follow-through - arm still extended, slight overshoot, body leaning forward.
Frame 5: recovering - arm coming back, body straightening.
Frame 6: back to the neutral standing pose of the reference image.
```

**撃つ（shoot・5コマ、無くてもよい）**

```
Animation: ENERGY SHOT with one hand, 5 frames, front view, shooting toward the RIGHT side of the image.
Frame 1: pulls the right-side hand (viewer's right) back beside the body, palm open, slight crouch.
Frame 2: hand pulled back further, body twisted, concentrating.
Frame 3: FIRE - the right-side arm thrust straight out to the right with the palm open facing right, body leaning toward the right.
Frame 4: arm still extended, slight recoil backward.
Frame 5: back to the neutral standing pose of the reference image.
Do not draw the energy ball itself.
```

**必殺技（special・8コマ）**

```
Animation: SPECIAL ATTACK, 8 frames, front view, the attack goes toward the RIGHT side of the image.
Frame 1: starts raising both arms, slight crouch.
Frame 2: both arms raised above the head, fists near each other above the head, as if gathering power.
Frame 3: same pose, crouching lower, knees bent, tail raised, body tense.
Frame 4: maximum charge - lowest crouch, arms still above the head, trembling tension.
Frame 5: RELEASE - both arms thrust forward together toward the right, palms facing right, body leaning forward, front foot stepping right.
Frame 6: arms still thrust out, slight recoil.
Frame 7: recovering, arms lowering.
Frame 8: back to the neutral standing pose of the reference image.
Do not draw any energy, beam or light - only the character's pose.
```

**1コマ直し（崩れたコマだけ作り直すとき）**

```
(共通の前置き) 
Make ONLY ONE frame, the character alone in a single square image.
Pose: <ここに 4.3 の該当コマの説明を1行で書く>
Match the size and foot position of the attached reference image exactly.
```

### 4.4 うまくいかないときの対処

- 顔に目や口を描いてしまう：前置きの「face area」の行を、プロンプトの最後にもう一度書く。
- コマごとに大きさ・色がずれる：参照画像に、前に作ってうまくいったコマも一緒に添付し「match the attached frames」と足す。
- 横一列に並ばない・コマ数が違う：「exactly N frames in one row, N equal square cells」と数を2回書く。
- どうしてもそろわない動き：その動きは切り絵（今の方式）のまま使い、コマ割りは作れた動きだけ差し替える。

## 5. ゲームへの組み込み（素材がそろってからやること）

- `src/proto2d/cutout/cutoutRig.ts` の `CUTOUT_RIGS` と同じように、種族ID → コマ割り素材の登録表を作る。
- 優先順は **コマ割り素材 → 切り絵の定義 → 今の1枚絵**。素材が無い動きは次の方式へ落とす。
- 体全体の踏み込み・のけぞり・白フラッシュ・残像は、今の `battleStage.ts` の処理をそのまま使う。
