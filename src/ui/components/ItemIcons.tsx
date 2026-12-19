/**
 * グッズ以外のアイテム画像（28_能力アップお守り・写真コイン・チケット画像プロンプト（Gemini用）.md）。
 * 画像は 512×512 の透過 PNG。小さく出すときは size で指定する。
 *
 * - 写真コイン … public/assets/ui/photo_coin.png（1枚）／photo_coin_pile.png（購入用の山）
 * - 能力アップお守り … public/assets/goods/birth_charm_{1,2,3}.png（普通・中等・上等。ライバル牧場の報酬、27_ライバル牧場仕様案.md §5）
 * - チケット … public/assets/ui/{week,train,breed}_ticket.png（時間進行・練習・交配。トークン制はまだ無い）
 *
 * お守りとチケットは、ゲームの仕組みが入ったときにここから使う。
 */

export const PHOTO_COIN_IMG = '/assets/ui/photo_coin.png';
export const PHOTO_COIN_PILE_IMG = '/assets/ui/photo_coin_pile.png';

/** 能力アップお守りの等級（1=普通・2=中等・3=上等） */
export type BirthCharmGrade = 1 | 2 | 3;
export const BIRTH_CHARM_NAME: Record<BirthCharmGrade, string> = { 1: '能力アップお守り（普通）', 2: '能力アップお守り（中等）', 3: '能力アップお守り（上等）' };
export function birthCharmImg(grade: BirthCharmGrade): string {
  return `/assets/goods/birth_charm_${grade}.png`;
}

/** チケットの種類（時間進行・練習・交配） */
export type TicketKind = 'week' | 'train' | 'breed';
export const TICKET_NAME: Record<TicketKind, string> = { week: '時間進行チケット', train: '練習チケット', breed: '交配チケット' };
export function ticketImg(kind: TicketKind): string {
  return `/assets/ui/${kind}_ticket.png`;
}

function ItemImg(props: { src: string; size: number; label?: string; class?: string }) {
  return (
    <img
      class={props.class}
      src={props.src}
      alt={props.label ?? ''}
      aria-hidden={props.label ? undefined : true}
      width={props.size}
      height={props.size}
      draggable={false}
      style={{ width: `${props.size}px`, height: `${props.size}px`, objectFit: 'contain', verticalAlign: 'middle', flex: 'none' }}
    />
  );
}

/** 写真コインの絵（枚数の横などに小さく出す） */
export function PhotoCoinIcon(props: { size?: number; label?: string; class?: string }) {
  return <ItemImg src={PHOTO_COIN_IMG} size={props.size ?? 28} label={props.label} class={props.class} />;
}

/** 写真コインの山（購入の画面用） */
export function PhotoCoinPileIcon(props: { size?: number; class?: string }) {
  return <ItemImg src={PHOTO_COIN_PILE_IMG} size={props.size ?? 120} class={props.class} />;
}

export function BirthCharmIcon(props: { grade: BirthCharmGrade; size?: number; withLabel?: boolean }) {
  return <ItemImg src={birthCharmImg(props.grade)} size={props.size ?? 48} label={props.withLabel ? BIRTH_CHARM_NAME[props.grade] : undefined} />;
}

export function TicketIcon(props: { kind: TicketKind; size?: number; withLabel?: boolean }) {
  return <ItemImg src={ticketImg(props.kind)} size={props.size ?? 40} label={props.withLabel ? TICKET_NAME[props.kind] : undefined} />;
}
