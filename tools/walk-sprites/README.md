# 散歩用の軽量スプライトを作り直す（DEC-20261213-13）

`public/sprites/walk_s/` は、ホーム画面で歩くモンスター（`src/ui/ranch/`）用に縮めた素材。
コマ割り素材（`public/sprites/frames_gpt/`）や共通顔パーツ（`IMAMON_Antigravity_V19/common/`）を差し替えたら作り直す。

必要なもの：Node.js と画像ライブラリ sharp（ゲーム本体の依存には入れていない）。

```powershell
mkdir $env:TEMP\walk-sprites; cd $env:TEMP\walk-sprites; npm init -y; npm install sharp
copy "<リポジトリ>\tools\walk-sprites\*.mjs" .
node conv.mjs "<リポジトリ>\public\sprites\frames_gpt" "<リポジトリ>\public\sprites\walk_s" 128
node prep2.mjs "<リポジトリ>"
```

（スクリプトは sharp を入れたフォルダにコピーしてから動かす。リポジトリの中から直接動かすと sharp が見つからない）

- `conv.mjs`：歩きシート（512px×8コマの PNG）を 1コマ128px の WebP にする
- `prep2.mjs`：共通顔パーツを 1/4 の WebP にし、ボディの不透明部分の外接矩形を測って `manifest.json` に書く
- 作り直したら、端末に保存された焼き済みシートを消すため `walkerSprites.ts` の `CACHE_NAME` の数字を1つ上げる
- 開発サーバーは public を監視していないので、作り直したあとは start-dev.bat を起動し直す
