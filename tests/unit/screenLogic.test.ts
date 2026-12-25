import { describe, expect, it } from 'vitest';
import { afterShopUpdate } from '../../src/app/worldFlow.ts';
import type { Snap } from '../../src/core/game/dayProcessor.ts';
import { acceptMediaOffer, declineMediaOffer, isMediaAccepted, recentBalance } from '../../src/core/game/management.ts';
import { isChampion } from '../../src/core/game/matchFlow.ts';
import { ageText, appraisalText, equippedGoodsId, weeksUntilCompetition } from '../../src/core/game/monsterView.ts';
import { PHOTO_COIN_COST } from '../../src/core/game/photoCoins.ts';
import { AMULET_GRADES, amuletStock, usableAmulet } from '../../src/core/game/rival.ts';
import { toggleSkillEquip } from '../../src/core/game/skillEquip.ts';
import { SKILLS } from '../../src/core/game/skills.ts';
import type { MediaOffer } from '../../src/core/game/state.ts';
import type { Placement } from '../../src/core/game/tournament.ts';
import { claimDailyGifts, payForPhotoBirth, payForWeek } from '../../src/core/game/wallet.ts';
import { WEEK_TICKET_COST, weekTicketsOf } from '../../src/core/game/weekTickets.ts';
import { choosePlan, forecastRestDays, planLabel, trainingComment, weekResultLines } from '../../src/core/game/weekPlan.ts';
import type { MonsterEntity } from '../../src/core/types/monster.ts';

/** 画面から切り離した計算（DEC-20261224-01） */
const mon = (extra: Record<string, unknown> = {}) =>
  ({ monsterId: 'a', lifeStage: 1, birthDay: 0, fatigue: 0, injuryDaysLeft: 0, constitution: 1, equippedSkillIds: [], currentStats: Array(8).fill(10), potentialStats: Array(8).fill(100), ...extra }) as unknown as MonsterEntity;
const snap = (progress: Record<string, unknown> = {}, monsters: MonsterEntity[] = [mon()]) =>
  ({ meta: { worldId: 'w', currentDay: 100, playerMil: 1000 }, monsters, progress: { plans: {}, goods: [], mediaOffers: [], ...progress } }) as unknown as Snap;

describe('写真コイン・時間進行チケット（課金の状態）', () => {
  const now = new Date(2026, 11, 24, 12);

  it('その日の分を配り、同じ日の2回目は何も変えない', () => {
    const first = claimDailyGifts(snap(), now);
    expect(first.coins).toBeGreaterThan(0);
    expect(first.tickets).toBeGreaterThan(0);
    expect(first.text).toMatch(/^今日の写真コインを.+と、時間進行チケットを.+もらいました$/);
    const again = claimDailyGifts(first.snapshot, now);
    expect(again.snapshot).toBe(first.snapshot);
    expect(again.text).toBeNull();
  });

  it('1週進めるとチケットが減り、足りなければ理由を返す', () => {
    const s = claimDailyGifts(snap(), now).snapshot;
    const paid = payForWeek(s);
    expect(paid.ok && weekTicketsOf(paid.snapshot.progress)).toBe(weekTicketsOf(s.progress) - WEEK_TICKET_COST);
    const empty = { ...s, progress: { ...s.progress, weekTickets: { ...s.progress.weekTickets!, balance: 0 } } } as Snap;
    const ng = payForWeek(empty);
    expect(ng.ok).toBe(false);
    if (!ng.ok) expect(ng.reason).toContain('時間進行チケットが足りません');
  });

  it('写真誕生はコインを使い、足りなければ null。持っていないお守りは使えない', () => {
    const s = snap({ photoCoins: { balance: PHOTO_COIN_COST, lastDate: '' } });
    const paid = payForPhotoBirth(s, null)!;
    expect(paid.progress.photoCoins!.balance).toBe(0);
    expect(payForPhotoBirth(paid, null)).toBeNull();
    const grade = AMULET_GRADES[0]!;
    expect(amuletStock(s.progress)[grade]).toBe(0);
    expect(usableAmulet(s.progress, grade)).toBeNull();
    expect(usableAmulet(undefined, grade)).toBeNull();
  });
});

describe('育成', () => {
  it('休ませる日数の見込み：休養・治療中は6日、疲れのない日の「おまかせ」は休みが少ない', () => {
    expect(forecastRestDays(mon(), { kind: 'rest' }, 1)).toBe(6);
    expect(forecastRestDays(mon({ injuryDaysLeft: 3 }), { kind: 'train', stat: 0, intensity: 2 }, 1)).toBe(6);
    expect(forecastRestDays(mon(), { kind: 'auto' }, 1)).toBeLessThan(3);
  });

  it('一言は、治療中 → 疲労 → 見込み → 幼年の鑑定 の順に決まる', () => {
    const auto = { kind: 'auto' } as const;
    expect(trainingComment(mon({ injuryDaysLeft: 3, fatigue: 90 }), auto, 1, '幼年')).toContain('あと3日');
    expect(trainingComment(mon({ fatigue: 70 }), auto, 1, '幼年')).toContain('かなり疲れています');
    expect(trainingComment(mon({ lifeStage: 0 }), { kind: 'rest' }, 1, '幼年の一言')).toBe('幼年の一言');
    expect(trainingComment(mon(), { kind: 'rest' }, 1, '')).toContain('調子は良さそう');
  });

  it('行動を選ぶとその子の予定だけが変わる', () => {
    const s = snap({ plans: { b: { kind: 'rest' } } });
    const next = choosePlan(s, 'a', { kind: 'auto' });
    expect(next.progress.plans).toEqual({ a: { kind: 'auto' }, b: { kind: 'rest' } });
    expect(s.progress.plans).toEqual({ b: { kind: 'rest' } });
    expect(planLabel({ kind: 'rest' })).toBe('休養');
  });

  it('1週間の結果をその子の分だけまとめる', () => {
    const act = (monsterId: string, extra: Record<string, unknown>) => ({ monsterId, text: '練習', fatigueAfter: 10, ...extra });
    const lines = weekResultLines(mon(), [
      { actions: [act('a', { gains: [1.25, 0, 0, 0, 0, 0, 0, 0] }), act('b', { gains: [9, 9, 9, 9, 9, 9, 9, 9] })] },
      { actions: [act('a', { text: '休養した', fatigueAfter: 3.6, injury: '捻挫' })] }
    ] as unknown as Parameters<typeof weekResultLines>[1]);
    expect(lines[0]).toMatch(/^能力アップ：\S+ \+1\.[23]$/);
    expect(lines).toContain('怪我：捻挫');
    expect(lines.at(-1)).toBe('休んだ日：1日　疲労：4');
    expect(weekResultLines(mon({ fatigue: 20 }), [])).toEqual(['能力は伸びませんでした', '休んだ日：0日　疲労：20']);
  });
});

describe('技の装備', () => {
  const normals = SKILLS.filter((x) => !x.ultimate).map((x) => x.id);
  const ults = SKILLS.filter((x) => x.ultimate).map((x) => x.id);
  const equip = (ids: number[], id: number) => toggleSkillEquip(snap({}, [mon({ equippedSkillIds: ids })]), 'a', id);

  it('通常技は4つまで、必殺技は1つで入れ替わり、並びの最後に置く', () => {
    const four = normals.slice(0, 4);
    expect(equip(four, normals[4]!).ok).toBe(false);
    const off = equip(four, four[0]!);
    expect(off.ok && off.snapshot.monsters[0]!.equippedSkillIds).toEqual(four.slice(1));
    const add = equip([normals[0]!, ults[0]!], normals[1]!);
    expect(add.ok && add.snapshot.monsters[0]!.equippedSkillIds).toEqual([normals[0], normals[1], ults[0]]);
    const swap = equip([normals[0]!, ults[0]!], ults[1]!);
    expect(swap.ok && swap.snapshot.monsters[0]!.equippedSkillIds).toEqual([normals[0], ults[1]]);
    expect(equip([], -1).ok).toBe(false);
  });
});

describe('経営・大会・表示の計算', () => {
  it('直近1か月だけの収支を出す', () => {
    const ledger = [{ day: 100, amount: 500 }, { day: 99, amount: -200 }, { day: 1, amount: 9999 }] as unknown as Parameters<typeof recentBalance>[0];
    expect(recentBalance(ledger, 100)).toEqual({ income: 500, expense: -200, net: 300 });
  });

  it('メディアの依頼を受ける・断る', () => {
    const o = { id: 'o1', monsterId: 'a' } as unknown as MediaOffer;
    const s = snap({ mediaOffers: [o] });
    expect(isMediaAccepted(s, o)).toBe(false);
    expect(isMediaAccepted(acceptMediaOffer(s, o), o)).toBe(true);
    expect(declineMediaOffer(s, 'o1').progress.mediaOffers).toEqual([]);
  });

  it('優勝は、総当たりは1位、勝ち抜きは優勝の帯', () => {
    const p = (place: number, band: number) => ({ place, band }) as unknown as Placement;
    expect(isChampion({ format: 'league' }, p(1, 9))).toBe(true);
    expect(isChampion({ format: 'league' }, p(2, 1))).toBe(false);
    expect(isChampion({ format: 'tournament' }, p(9, 1))).toBe(true);
  });

  it('年齢・現役になるまでの週・装備中のグッズ・鑑定', () => {
    expect(ageText(70, 0)).toMatch(/^0歳（生後\d+か月）$/);
    expect(ageText(700, 0)).toBe('2歳');
    expect(weeksUntilCompetition(10000, 0)).toBe(1);
    expect(equippedGoodsId([{ goodsId: 'g', equippedTo: 'a', durability: 0 }], 'a')).toBeNull();
    expect(equippedGoodsId([{ goodsId: 'g', equippedTo: 'a', durability: 1 }], 'a')).toBe('g');
    expect(appraisalText(mon(), 100)).toContain('まだまだこれから');
    expect(appraisalText(mon({ currentStats: Array(8).fill(95) }), 100)).toContain('ほぼ完成形');
  });

  it('案内の途中でなければ、SHOP での買い物は進行に影響しない', () => {
    const before = snap();
    const next = snap({ goods: [{ uid: 'u', goodsId: 'g', equippedTo: 'a', durability: 1 }] });
    expect(afterShopUpdate(before, next).progress.goods).toEqual(next.progress.goods);
  });
});
