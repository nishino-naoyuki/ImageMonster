/**
 * 箱庭を開いてからの流れの決まり（App.tsx から切り離したもの）。画面と保存先には依存しない。
 */
import { ensureProgress, enteredIds, type GameMasters, type Snap } from '../core/game/dayProcessor.ts';
import { hasDexNews, syncDex } from '../core/game/dex.ts';
import { activeMonsters } from '../core/game/monsterView.ts';
import { weekInfo } from '../core/game/tournament.ts';
import { isOpeningActive, isTutorialActive, startTutorial, tutorialAct, tutorialHoldsDamOffer, tutorialHoldsHomeEvents, withOpening } from '../core/game/tutorial.ts';
import { claimDailyGifts } from '../core/game/wallet.ts';
import type { BreedingMasters } from '../core/genetics/breedingService.ts';
import type { CalendarMaster } from '../core/types/master.ts';
import type { WorldSnapshot } from '../core/types/world.ts';
import { needsDamOffer } from './damOffer.ts';
import { nextGameEvent, type GameEvent } from './gameEvents.ts';
import { grantStarterGift } from './starterGift.ts';
import { needsEntry } from './tournamentEntry.ts';
import { needsYearEndReview } from './yearEndReview.ts';

export type WorldMasters = BreedingMasters & Pick<GameMasters, 'calendar' | 'regions'>;

/** 日送りに渡すマスター。breeding は CPU 牧場の種付けで、プレイヤーと同じ配合の計算をするため（DEC-20261220-16） */
export function gameMastersOf(m: WorldMasters): GameMasters {
  return { calendar: m.calendar, regions: m.regions, species: m.species, attributes: m.attributes, breeding: m };
}

/**
 * 読み込んだ箱庭を、遊べる状態にする（進行データ・譲ってもらう現役・チュートリアル・図鑑・今日の配りもの）。
 * changed が true なら保存が要る。
 */
export function openWorld(w: WorldSnapshot, masters: WorldMasters, opts: { newGame: boolean; now: Date }): { snapshot: Snap; giftText: string | null; changed: boolean } {
  const had = Boolean(w.progress);
  const ensured = ensureProgress(w, gameMastersOf(masters));
  // ゲーム開始イベント：現役モンスターを譲ってもらう（DEC-20261212-19）
  const gift = grantStarterGift(ensured, masters);
  // チュートリアルは新規ゲームの開始時にだけ始める。その前に牧場長のオープニング（イマモンの説明）を出す（2026-12-19）
  const started = opts.newGame ? withOpening(startTutorial(gift.snapshot)) : gift.snapshot;
  // 図鑑：旧セーブ・新規ゲームは今いる子とアーカイブをまとめて登録する（知らせは出さない、DEC-20261218-02）
  const synced = syncDex(started, { announce: Boolean(started.progress.dex) });
  // 写真コイン（DEC-20261218-06）と時間進行チケット（2026-12-20）：ログインした日に配る
  const daily = claimDailyGifts(synced, opts.now);
  return { snapshot: daily.snapshot, giftText: daily.text, changed: !had || daily.snapshot !== ensured };
}

/** ホームに重ねて出すもの。1つずつ、この順で出す */
export type HomeOverlay = { kind: 'damOffer' } | { kind: 'yearEnd' } | { kind: 'event'; event: GameEvent } | { kind: 'dexNews' };

export function homeOverlayOf(s: Snap, masters: WorldMasters): HomeOverlay | null {
  // オープニング（牧場長の説明）の間は、イベント（ベテランからの贈りものも）を出さない
  if (isOpeningActive(s.progress.tutorial)) return null;
  if (!tutorialHoldsDamOffer(s) && needsDamOffer(s)) return { kind: 'damOffer' };
  if (needsYearEndReview(s)) return { kind: 'yearEnd' };
  const event = nextGameEvent(s, masters);
  // 案内の最初の週は、開始イベント（G01）とデバッグで出したイベントだけ出す
  if (event && event.id !== 'G01' && !s.progress.debugEvent && tutorialHoldsHomeEvents(s)) return null;
  if (event) return { kind: 'event', event };
  // 図鑑に新しく登録した子・節目の報酬の知らせ（DEC-20261218-02）。案内の途中は出さない
  if (hasDexNews(s.progress) && !isTutorialActive(s.progress.tutorial)) return { kind: 'dexNews' };
  return null;
}

/** 今週の大会に登録が要るのに、まだ誰も登録していないか（現役がいるときだけ） */
export function isEntryMissing(s: Snap, calendar: CalendarMaster): boolean {
  const w = weekInfo(calendar, s.meta.currentDay);
  return activeMonsters(s).length > 0 && needsEntry(w) && enteredIds(s.progress, w.absWeek).length === 0;
}

/** SHOP での変更に合わせて、チュートリアルの「グッズを買う」「装備する」を済ませる（2026-12-20） */
export function afterShopUpdate(before: Snap, next: Snap): Snap {
  const bought = next.progress.goods.length > before.progress.goods.length;
  const equipped = next.progress.goods.some((g) => g.equippedTo && !before.progress.goods.some((o) => o.uid === g.uid && o.equippedTo === g.equippedTo));
  const t1 = bought ? tutorialAct(next, 'buyGoods') : next;
  return equipped ? tutorialAct(t1, 'equipGoods') : t1;
}
