import { describe, expect, it } from 'vitest';
import { CPU_OFFSPRING_KEEP, isMajorTitle, recordRemovedOffspring } from '../../src/core/game/cpuOffspringLog.ts';
import type { CpuMonster } from '../../src/core/game/state.ts';

const BIG = ['3年 春の地域大会 優勝'];
const kid = (id: string, sireId: string | undefined, wins: number, over: Partial<CpuMonster> = {}): CpuMonster =>
  ({ id, name: id, sex: 0, speciesId: '01', attrId: 0, birthDay: 0, lifespanDays: 5000, sireId, damId: 'm1', matches: wins + 5, wins, titles: BIG, ...over }) as unknown as CpuMonster;

describe('他牧場の産駒の記録（2026-12-21）', () => {
  it('地域大会以上の優勝：予選の優勝は入れない', () => {
    expect(isMajorTitle('3年 春の地域大会 優勝')).toBe(true);
    expect(isMajorTitle('3年 夏の全国大会 優勝')).toBe(true);
    expect(isMajorTitle('3年 世界大会 優勝')).toBe(true);
    expect(isMajorTitle('3年 夏の全国大会 地区予選 優勝')).toBe(false);
    expect(isMajorTitle('3年 冬 地域予選 優勝')).toBe(false);
    expect(isMajorTitle('地区大会 優勝（1）')).toBe(false);
  });
  it('地域大会以上で優勝した子だけ記録し、ほかは父ごとの数と勝敗の合計に足す。引退と寿命を分ける', () => {
    const r = recordRemovedOffspring([], {}, [kid('a', 's1', 3), kid('b', undefined, 9, { damId: undefined }), kid('c', 's1', 1, { lifespanDays: 101 }), kid('d', 's1', 2, { titles: [] })], new Set(['s1']), 100);
    expect(r.log.map((x) => [x.id, x.reason])).toEqual([
      ['a', '引退'],
      ['c', '死亡']
    ]);
    expect(r.stats).toEqual({ s1: { count: 1, matches: 7, wins: 2 } });
  });
  it('父がいなくなったら消す。上限からあふれた子は合計に回す', () => {
    const many = Array.from({ length: CPU_OFFSPRING_KEEP + 5 }, (_, i) => kid(`k${i}`, 's1', i));
    const r = recordRemovedOffspring([], {}, many, new Set(['s1']), 10);
    expect(r.log).toHaveLength(CPU_OFFSPRING_KEEP);
    expect(r.log.some((x) => x.id === 'k0')).toBe(false);
    expect(r.stats.s1?.count).toBe(5);
    const r2 = recordRemovedOffspring(r.log, r.stats, [kid('z', 's2', 1)], new Set(['s2']), 11);
    expect(r2.log.map((x) => x.id)).toEqual(['z']);
    expect(r2.stats).toEqual({});
  });
});
