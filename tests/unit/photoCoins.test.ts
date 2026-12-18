import { describe, expect, it } from 'vitest';
import {
  PHOTO_COIN_MAX,
  claimDailyPhotoCoin,
  localDateKey,
  photoCoinsOf,
  setPhotoCoins,
  spendPhotoCoin
} from '../../src/core/game/photoCoins.ts';
import type { GameProgress } from '../../src/core/game/state.ts';

// 写真コイン（DEC-20261218-06）：1回1枚・ログインした日に1枚・30枚まで
const snap = (photoCoins?: GameProgress['photoCoins']) => ({ progress: { photoCoins } as unknown as GameProgress });
const day1 = new Date(2026, 11, 18, 9, 0);
const day1Late = new Date(2026, 11, 18, 23, 59);
const day2 = new Date(2026, 11, 19, 0, 1);

describe('写真コイン', () => {
  it('記録が無いセーブ（新規・旧セーブ）は今日の1枚をもらって1枚になる', () => {
    const out = claimDailyPhotoCoin(snap(), day1);
    expect(out.granted).toBe(1);
    expect(photoCoinsOf(out.snapshot.progress)).toBe(1);
    expect(out.snapshot.progress.photoCoins?.lastClaimDate).toBe(localDateKey(day1));
  });

  it('同じ日に何度ログインしても1枚だけ', () => {
    const first = claimDailyPhotoCoin(snap(), day1).snapshot;
    const again = claimDailyPhotoCoin(first, day1Late);
    expect(again.granted).toBe(0);
    expect(again.snapshot).toBe(first);
  });

  it('次の日にはまた1枚もらえる（来なかった日の分はさかのぼらない）', () => {
    const s = snap({ balance: 3, lastClaimDate: '2026-12-01' });
    const out = claimDailyPhotoCoin(s, day2);
    expect(out.granted).toBe(1);
    expect(photoCoinsOf(out.snapshot.progress)).toBe(4);
  });

  it('持てるのは30枚まで。30枚のときはもらえない', () => {
    const out = claimDailyPhotoCoin(snap({ balance: PHOTO_COIN_MAX, lastClaimDate: '2026-12-17' }), day1);
    expect(out.granted).toBe(0);
    expect(photoCoinsOf(out.snapshot.progress)).toBe(PHOTO_COIN_MAX);
    const near = claimDailyPhotoCoin(snap({ balance: PHOTO_COIN_MAX - 1, lastClaimDate: '2026-12-17' }), day1);
    expect(photoCoinsOf(near.snapshot.progress)).toBe(PHOTO_COIN_MAX);
  });

  it('写真から誕生1回で1枚使う。0枚なら使えない', () => {
    const s = snap({ balance: 1, lastClaimDate: '2026-12-18' });
    const used = spendPhotoCoin(s);
    expect(used && photoCoinsOf(used.progress)).toBe(0);
    expect(spendPhotoCoin(used!)).toBeNull();
    expect(spendPhotoCoin(snap())).toBeNull();
  });

  it('デバッグの書きかえは 0〜30 に収める', () => {
    expect(photoCoinsOf(setPhotoCoins(snap(), 99).progress)).toBe(PHOTO_COIN_MAX);
    expect(photoCoinsOf(setPhotoCoins(snap(), -5).progress)).toBe(0);
  });
});
