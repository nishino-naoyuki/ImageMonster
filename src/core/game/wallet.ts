/**
 * 写真コイン・時間進行チケットの「配る・使う」をまとめたもの（将来の課金の状態にあたる部分）。
 * 残高の持ち方と枚数は photoCoins.ts・weekTickets.ts。画面と保存先に依存しないので、公開するときはサーバーでも同じ計算を使える。
 * いまの残高は端末のセーブの中にあるので、改ざんは防げない。サーバーの台帳（ITokenAuthority）へ移すときは、ここを入れ替える。
 */
import type { Snap } from './dayProcessor.ts';
import { PHOTO_COIN_MAX, claimDailyPhotoCoin, photoCoinsOf, spendPhotoCoin } from './photoCoins.ts';
import { consumeAmulet, type AmuletGrade } from './rival.ts';
import { WEEK_TICKET_COST, WEEK_TICKET_DAILY, WEEK_TICKET_MAX, claimDailyWeekTickets, spendWeekTicket, weekTicketsOf } from './weekTickets.ts';

export interface DailyGift {
  /** 何も配らなかったときは、渡したものと同じ参照 */
  snapshot: Snap;
  coins: number;
  tickets: number;
  /** もらったものの知らせ。何ももらっていなければ null */
  text: string | null;
}

/** ログインした日の分（写真コインと時間進行チケット）を配る。同じ日に2回呼んでも1回分だけ */
export function claimDailyGifts(s: Snap, now: Date): DailyGift {
  const coin = claimDailyPhotoCoin(s, now);
  const ticket = claimDailyWeekTickets(coin.snapshot, now);
  const snapshot = ticket.snapshot;
  const parts: string[] = [];
  if (coin.granted > 0) parts.push(`写真コインを${coin.granted}枚（${photoCoinsOf(snapshot.progress)} / ${PHOTO_COIN_MAX}枚）`);
  if (ticket.granted > 0) parts.push(`時間進行チケットを${ticket.granted}枚（${weekTicketsOf(snapshot.progress)} / ${WEEK_TICKET_MAX}枚）`);
  return { snapshot, coins: coin.granted, tickets: ticket.granted, text: parts.length ? `今日の${parts.join('と、')}もらいました` : null };
}

/** 1週進めるチケットを払う。足りなければ理由を返す */
export function payForWeek(s: Snap): { ok: true; snapshot: Snap } | { ok: false; reason: string } {
  const paid = spendWeekTicket(s);
  if (!paid) return { ok: false, reason: `時間進行チケットが足りません（1週に${WEEK_TICKET_COST}枚。毎日ゲームを開くと${WEEK_TICKET_DAILY}枚もらえます）` };
  return { ok: true, snapshot: paid };
}

/** 写真から誕生1回分のコインを払う。能力アップお守りも一緒に使う（docs/design/27 §5）。コインが足りなければ null */
export function payForPhotoBirth(s: Snap, amulet: AmuletGrade | null): Snap | null {
  const paid = spendPhotoCoin(s);
  if (!paid) return null;
  return amulet ? { ...paid, progress: consumeAmulet(paid.progress, amulet) ?? paid.progress } : paid;
}
