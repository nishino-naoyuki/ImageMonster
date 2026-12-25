/**
 * 時間進行チケット（2026-12-20 ユーザーの依頼「週を進めるごとに減っていくチケットの残りをトップ画面に表示してほしい」）。
 * 設計書の原本（MonsterGame_Antigravity_v172 §1.0・§2035）の「24時間ごとに無料配布、時間進行で消費」に合わせた【仮決め】。
 * - 「次の週へ」1回（1週）で WEEK_TICKET_COST 枚使う。足りないと週を進められない
 * - ログインした日（端末の日付）に WEEK_TICKET_DAILY 枚もらえる。来なかった日の分はさかのぼらない
 * - 持てるのは WEEK_TICKET_MAX 枚まで（ログインでもらう分はここで止まる）
 * - 購入はまだ無い（課金は時間進行チケットだけにする方針：00_システム概要設計 SYS-001-05）
 *
 * 写真コイン（photoCoins.ts）と同じ作り。いまは端末のセーブ（箱庭ごと）に持つ。公開するときはサーバーの台帳へ移す。
 */
import { localDateKey } from './photoCoins.ts';
import type { GameProgress } from './state.ts';

/** 1週進めるのに使う枚数 */
export const WEEK_TICKET_COST = 1;
/** ログインした日にもらえる枚数 */
export const WEEK_TICKET_DAILY = 30;
/** 持てる上限（持ち越しの上限） */
export const WEEK_TICKET_MAX = 150;

export interface WeekTicketState {
  balance: number;
  /** 最後にログインの分をもらった日（端末の日付 YYYY-MM-DD） */
  lastClaimDate: string;
}

type WithProgress<T> = T & { progress: GameProgress };

export function weekTicketsOf(progress: GameProgress | undefined): number {
  return progress?.weekTickets?.balance ?? 0;
}

/** 今の枚数で1週進められるか */
export function canSpendWeekTicket(progress: GameProgress | undefined): boolean {
  return weekTicketsOf(progress) >= WEEK_TICKET_COST;
}

/**
 * ログインの分を配る。今日まだもらっていなければ +WEEK_TICKET_DAILY（上限まで）。
 * 旧セーブ・新規ゲーム（チケットの記録が無い）は 0 枚から始めて、今日の分を配る。
 */
export function claimDailyWeekTickets<T>(snap: WithProgress<T>, now: Date): { snapshot: WithProgress<T>; granted: number } {
  const today = localDateKey(now);
  const cur = snap.progress.weekTickets;
  if (cur && cur.lastClaimDate === today) return { snapshot: snap, granted: 0 };
  const before = cur?.balance ?? 0;
  const balance = Math.max(before, Math.min(WEEK_TICKET_MAX, before + WEEK_TICKET_DAILY));
  return {
    snapshot: { ...snap, progress: { ...snap.progress, weekTickets: { balance, lastClaimDate: today } } },
    granted: balance - before
  };
}

/** 1週分のチケットを使う。足りなければ null */
export function spendWeekTicket<T>(snap: WithProgress<T>): WithProgress<T> | null {
  const cur = snap.progress.weekTickets;
  if (!cur || cur.balance < WEEK_TICKET_COST) return null;
  return { ...snap, progress: { ...snap.progress, weekTickets: { ...cur, balance: cur.balance - WEEK_TICKET_COST } } };
}

/** デバッグ用：枚数を書きかえる（0〜999。上限を超えて持たせてテストできる） */
export function setWeekTickets<T>(snap: WithProgress<T>, balance: number): WithProgress<T> {
  const cur = snap.progress.weekTickets;
  const b = Math.max(0, Math.min(999, Math.floor(Number.isFinite(balance) ? balance : 0)));
  return { ...snap, progress: { ...snap.progress, weekTickets: { balance: b, lastClaimDate: cur?.lastClaimDate ?? '' } } };
}
