/**
 * 写真コイン（DEC-20261218-06）。写真から誕生（S04）は1回ごとにコインを1枚使う。
 * - ログインした日（ゲームを開いて牧場を読み込んだ日・端末の日付）に1枚もらえる。来なかった日の分はさかのぼらない
 * - 余ったコインは次の日に持ち越せるが、持てるのは30枚まで（ログインでもらう分はここで止まる）
 * - 購入はまだ無い。価格は未定（PHOTO_COIN_PRICE_YEN に入れると、写真誕生の画面に価格が出る）
 *
 * いまは端末のセーブ（箱庭ごと）に持つ。公開するときはサーバーの台帳（ITokenAuthority）へ移す。
 */
import type { GameProgress } from './state.ts';

/** 写真から誕生1回に使う枚数 */
export const PHOTO_COIN_COST = 1;
/** ログインした日にもらえる枚数 */
export const PHOTO_COIN_DAILY = 1;
/** 持てる上限（持ち越しの上限） */
export const PHOTO_COIN_MAX = 30;
/** 購入価格（円）。未定のあいだは null（購入ボタンは「準備中」） */
export const PHOTO_COIN_PRICE_YEN: number | null = null;

export interface PhotoCoinState {
  balance: number;
  /** 最後にログインの1枚をもらった日（端末の日付 YYYY-MM-DD） */
  lastClaimDate: string;
}

type WithProgress<T> = T & { progress: GameProgress };

/** 端末の日付（ローカル時刻）を YYYY-MM-DD で */
export function localDateKey(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function photoCoinsOf(progress: GameProgress | undefined): number {
  return progress?.photoCoins?.balance ?? 0;
}

/**
 * ログインの1枚を配る。今日まだもらっていなければ +1（上限30）。
 * 旧セーブ・新規ゲーム（コインの記録が無い）は 0 枚から始めて、今日の1枚を配る。
 * もらえる日でも上限に達していれば増えない（その日はもらったことにする）。
 */
export function claimDailyPhotoCoin<T>(snap: WithProgress<T>, now: Date): { snapshot: WithProgress<T>; granted: number } {
  const today = localDateKey(now);
  const cur = snap.progress.photoCoins;
  if (cur && cur.lastClaimDate === today) return { snapshot: snap, granted: 0 };
  const before = cur?.balance ?? 0;
  const balance = Math.min(PHOTO_COIN_MAX, before + PHOTO_COIN_DAILY);
  const photoCoins: PhotoCoinState = { balance: Math.max(before, balance), lastClaimDate: today };
  return {
    snapshot: { ...snap, progress: { ...snap.progress, photoCoins } },
    granted: Math.max(0, photoCoins.balance - before)
  };
}

/** 写真から誕生1回分のコインを使う。足りなければ null */
export function spendPhotoCoin<T>(snap: WithProgress<T>): WithProgress<T> | null {
  const cur = snap.progress.photoCoins;
  if (!cur || cur.balance < PHOTO_COIN_COST) return null;
  return { ...snap, progress: { ...snap.progress, photoCoins: { ...cur, balance: cur.balance - PHOTO_COIN_COST } } };
}

/** デバッグ用：枚数を書きかえる（0〜上限） */
export function setPhotoCoins<T>(snap: WithProgress<T>, balance: number): WithProgress<T> {
  const cur = snap.progress.photoCoins;
  const b = Math.max(0, Math.min(PHOTO_COIN_MAX, Math.floor(Number.isFinite(balance) ? balance : 0)));
  return { ...snap, progress: { ...snap.progress, photoCoins: { balance: b, lastClaimDate: cur?.lastClaimDate ?? '' } } };
}
