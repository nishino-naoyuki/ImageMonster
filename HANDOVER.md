# IMAMON（イマモン）開発引き継ぎ書（別PC再開用）

- **最終更新**: 2026-12-08
- **リポジトリ**: `https://github.com/nishino-naoyuki/ImageMonster`（非公開）
- **共有フォルダ**: OneDrive 同期フォルダ（本ファイルと同じリポジトリルート）
- **最新ゲーム仕様正本**: [docs/MonsterGame_Antigravity_v172.md](./docs/MonsterGame_Antigravity_v172.md)（v0.172）

---

## 1. 現在の到達状況（完了済み）

| フェーズ / 領域 | 状態 | 完了内容・検証結果 |
|---|---|---|
| **システム設計書** | **完了** | `docs/design/00_システム概要設計.md` 〜 `14_種族ビジュアル設計.md`（全15本）作成・ChatGPT設計レビュー8項目反映・v0.172/V19方式へ同期完了・絶対パス残存0件。 |
| **公式キービジュアル** | **完了** | 案B（ポラロイド写真＆多彩な種族）を [docs/design/assets/key_visual_official.jpg](./docs/design/assets/key_visual_official.jpg) として確定。 |
| **Phase 1（置換ゲート）：V19外見生成調整** | **完了** | 全25種族×7属性＝**175ボディ**の標準顔・配置調整、全25種族顔面どアップ中心線監査、`M40`上唇肌帯透過クリーンアップ、`17 有蹄類`ボディ正規化補正（`assets.json`）、新規鼻パーツ12種追加（`N09`〜`N20`、鼻計21種・全共通パーツ **158種**）、異種族6組相対値遺伝・シード再現テスト、ブラウザ実機検証すべて完了。 |
| **Phase 0：本編ローカル開発基盤構築** | **完了** | `Vite + TypeScript (strict) + Preact + Dexie.js + Vitest` で初期化完了。`src/core/`（型・DTO分離・Mulberry32 PRNG・6権威ポートIF・マスター検証・V19相対値遺伝）、`src/infra/`（Dexie.js DB・ローカル権威）、`src/appearance/`（2D Canvas合成）、`src/ui/App.tsx`、確定マスター配置（`public/master/`）を実装。<br>検証：`npm.cmd run typecheck`（0 errors）、`npm.cmd test`（**7/7 PASS**）、`npm.cmd run build`（gzip 9.10 KB）、`vite preview` ブラウザ実機検証（**21/21件 200 OK・エラー0件**）。 |

---

## 2. 厳守すべき確定方針・ルール

1. **参照正本と優先順位**:
   - 正本は `docs/MonsterGame_Antigravity_v172.md`（第0章・第3.5節・第6.3.4〜6.3.19節を最優先）。
   - 初回リリースの外見生成は **2D固定ボディ（175枚）＋共通顔パーツ（158種）のCanvas合成方式（V19）**。誕生時に画像生成AIを使用しない。
   - 顔パーツ標準位置は**種族単位のみ**（属性別標準値の作成禁止）。
   - CPUトレセンは**所持金・収支・経営破綻を持たない**（§6.3.19）。
   - 確定済みの計算式・係数・マスターデータ（`imamon_nicks_balanced.csv` 等）をユーザー承認なしに変更しない。
2. **設計レビュー確定原則（`REV-01`）**:
   - 大会参加日に通常トレーニングを実行しない（1日1主行動・`last_tx_id` による冪等性保証）。
   - 真の潜在能力・正確解放上限・安定度・残寿命・成長内部数値は `MonsterPublicViewDTO` で遮断しUIへ表示しない。
   - 容量削減を目的とした古いモンスターアーカイブの無断削除禁止（`Float32Array` 精度保持）。
   - 将来のサーバー権威化のため、6つの権威ポートIF（`src/core/ports/authorities.ts`）を維持する。
   - 本番CPU育成AI（真値非参照）完成後は、製品TSコードでの再シミュレーション（`TST-S02b`）を必須実施。
3. **保全ルール**:
   - `basedoc/` 配下の旧仕様書および `IMAMON_Antigravity_V19/` の原本素材は削除しない。
   - 秘密鍵・ユーザー写真・個人情報をGitにコミットしない（`.gitignore` 維持）。

---

## 3. 別PCでの起動・動作確認手順（Windows PowerShell / OneDrive 注意点）

> **重要（Windows PowerShell）**: ExecutionPolicy により `npm` が弾かれる場合は **`npm.cmd`** を使用してください。

```powershell
# 1. リポジトリルートで依存関係をロックファイル通りに同期（初回または package-lock.json 更新時）
npm.cmd ci

# 2. 型チェック・自動テスト・ビルド確認
npm.cmd run typecheck
npm.cmd test
npm.cmd run build

# 3. 本編アプリの動作確認（OneDrive同期ロック回避のため preview 推奨）
npm.cmd run preview -- --host 127.0.0.1 --port 4173
# -> ブラウザで http://127.0.0.1:4173/ を開く
```

- **OneDrive 環境の注意点（対策済み）**:
  - `vite.config.ts` にて `public/`・`basedoc/`・`IMAMON_Antigravity_V19/`・`docs/` をファイル監視（`server.watch.ignored`）から除外し、`/assets/appearance/*` を `IMAMON_Antigravity_V19/` から直接配信するミドルウェアを組み込み済みです。画像ファイルを `public/assets/` へ二重コピーしないでください。
- **V19 外見シミュレーターを単体起動したい場合**:
  - `IMAMON_Antigravity_V19/START_SIMULATOR.bat` を実行（Python未導入PCでも Node.js へ自動フォールバック対応済み）。

---

## 4. 次の作業計画：Phase 2（写真生成・個体データ・セーブ/ロード・日進行）

`docs/design/12_開発計画.md` の Phase 2 に従い、以下の小さな単位で実装→Vitest単体/結合テスト→ブラウザ確認を進めます。

| タスクID | 作業内容 | 完了条件 |
|---|---|---|
| `DEV-2-1` | **写真解析・初代モンスター生成**（`src/infra/photo/browserPhotoAnalyzer.ts` ＋ `src/core/photo/photoMonsterGenerator.ts`） | WebCrypto SHA-256（外見固定ソルト＋非外見派生ハッシュ）とCanvas色抽出で初代モンスターを生成。元画像バイナリは即破棄。同一写真で100%同一外見・種族・属性を再現（`TST-U01`）。 |
| `DEV-2-2` | **個体生成ロジック完成**（基本寿命6〜14年×体質倍率、成長タイプ `LIFE bit 16〜17`、安定度1〜5、誕生時潜在・初期実能力 `0.2P`、32bit因子マスク） | 単体テスト（bit31境界含む）全通過。 |
| `DEV-2-3` | **Dexie.js リポジトリ実装＆オートセーブ・ロード・手動バックアップ**（`src/infra/db/worldRepository.ts`） | 新規箱庭作成→個体保存→リロード復元で状態・外見・`rngState` が完全一致。複数セーブスロット（`worldId`）完全分離、破損時 `l_save_backups` 復旧（`TST-I03`）。 |
| `DEV-2-4` | **基本UI（`SCR-001`〜`SCR-004`, `SCR-006`）と日次進行の疎通** | 新規開始（47地区選択）→写真からモンスター誕生→ホーム画面で2D合成表示→詳細確認（隠しパラメータ非表示）→日進行（`lastTxId`冪等性付き）→オートセーブが一通り動作。 |

---

## 5. 別PCで新しいチャットを開始する際のコピペ用プロンプト

別PCで Antigravity の新しいチャットを開いたら、以下をそのまま貼り付けてください：

```text
リポジトリ直下の `HANDOVER.md` と `docs/design/12_開発計画.md`、`docs/design/13_未決事項・技術課題.md` を確認してください。
Phase 0（ローカル開発基盤）および V19 外見生成システムの調整は完了済みです。
まず `npm.cmd run typecheck` と `npm.cmd test` でこのPC上の環境が正常に動くことを確認し、問題なければ Phase 2（写真生成・個体データ・セーブ/ロード・日進行）の実装計画を提示して着手してください。
```
