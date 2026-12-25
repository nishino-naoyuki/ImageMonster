import { describe, expect, it } from 'vitest';
import { careerOf, offspringOf, offspringSummary } from '../../src/app/parentInfo.ts';
import type { Snap } from '../../src/core/game/dayProcessor.ts';
import type { MonsterEntity } from '../../src/core/types/monster.ts';

const mon = (id: string, sireId: string | null, damId: string | null, birthDay: number): MonsterEntity =>
  ({ monsterId: id, name: id, sex: 0, lifeStage: 1, speciesId: '01', attrId: 0, sireId, damId, birthDay, appearance: {}, totalPrizeMil: 500 }) as unknown as MonsterEntity;
const career = (titles: string[]) => ({ matches: 10, wins: 7, titles, best: titles[0] ?? null, bestScore: 0, progenyPt: 0 });

// 父 S（他牧場）× 母 D（自牧場）の子：A（自牧場）・B（売却して他牧場で走っている）・C（死亡）。X は架空の祖先
const snap = {
  monsters: [mon('D', null, null, 0), mon('A', 'S', 'D', 700)],
  pedigreeAncestors: [
    { monsterId: 'B', name: 'B', sireId: 'S', damId: 'D', speciesId: '02', attrId: 1 },
    { monsterId: 'C', name: 'C', sireId: 'S', damId: 'D', speciesId: '03', attrId: 2 },
    { monsterId: 'X', name: 'X', sireId: 'S', damId: 'Y', speciesId: '04', attrId: 3 },
    { monsterId: 'S', name: 'エスパパ', sireId: null, damId: null, speciesId: '01', attrId: 0 }
  ],
  progress: {
    careers: { A: career(['地区大会 優勝']) },
    archive: [
      { monsterId: 'B', name: 'B', speciesId: '02', attrId: 1, sex: 1, birthDay: 350, endDay: 800, reason: '売却', generation: 2, career: career([]), prizeTotal: 100 },
      { monsterId: 'C', name: 'C', speciesId: '03', attrId: 2, sex: 0, birthDay: 0, endDay: 900, reason: '死亡', generation: 2, career: career(['春の大会 優勝']), prizeTotal: 300 }
    ],
    cpu: [{ id: 'B', name: 'B', matches: 30, wins: 20, titles: ['全国大会 優勝'] }],
    pregnancies: [{ damId: 'D', sireId: 'S' }]
  }
} as unknown as Snap;

describe('父母の実績と産駒（2026-12-20）', () => {
  it('子は新しい順。売却した子は移籍先の成績、架空の祖先は入れない', () => {
    const r = offspringOf(snap, 'S');
    expect(r.rows.map((x) => x.id)).toEqual(['A', 'B', 'C']);
    expect(r.unborn).toBe(1);
    expect(r.rows[0]!.partnerName).toBe('D');
    expect(r.rows[1]!.career?.titles).toEqual(['全国大会 優勝']);
    expect(r.rows[2]!.place).toBe('死亡');
    expect(offspringOf(snap, 'D').rows[0]!.partnerName).toBe('エスパパ');
  });
  it('自牧場の子の成績には賞金も入る', () => {
    expect(careerOf(snap, 'A')).toMatchObject({ matches: 10, wins: 7, prize: 500 });
    expect(careerOf(snap, 'nobody')).toBeNull();
  });
  it('他牧場の子も入る：箱庭にいる子・いなくなった子の記録・出産待ち（2026-12-21）', () => {
    const s2 = {
      ...snap,
      meta: { currentDay: 1000 },
      progress: {
        ...snap.progress,
        cpu: [
          ...snap.progress.cpu,
          { id: 'cpu-9', name: 'クモン', sex: 1, speciesId: '05', attrId: 4, birthDay: 800, sireId: 'S', damId: 'cpu-m1', retired: false, district: 'd1', tier: 1, matches: 4, wins: 3, titles: [] },
          { id: 'cpu-m1', name: 'ハハモン', sex: 1, speciesId: '05', attrId: 4, birthDay: 0, retired: true, district: 'd1', tier: 1, matches: 0, wins: 0, titles: [] }
        ],
        cpuOffspringLog: [{ id: 'cpu-5', name: 'ムカシ', sex: 0, speciesId: '06', attrId: 5, birthDay: 100, sireId: 'S', damId: 'cpu-m1', matches: 40, wins: 30, titles: ['全国大会 優勝'], endDay: 2000, reason: '引退' }],
        cpuPregnancies: [{ dueDay: 3000, child: { sireId: 'S', damId: 'cpu-m1' } }],
        cpuOffspringStats: { S: { count: 3, matches: 30, wins: 10 } }
      }
    } as unknown as Snap;
    const r = offspringOf(s2, 'S', { ranchOf: () => 'どこかの牧場' });
    expect(r.rows.map((x) => x.id)).toEqual(['cpu-9', 'A', 'B', 'cpu-5', 'C']);
    expect(r.unborn).toBe(2);
    const kumon = r.rows[0]!;
    expect(kumon).toMatchObject({ place: '他牧場', ranch: 'どこかの牧場', partnerName: 'ハハモン', gone: null });
    expect(kumon.career).toMatchObject({ matches: 4, wins: 3 });
    expect(r.rows[3]).toMatchObject({ place: '他牧場', gone: '引退', partnerName: 'ハハモン' });
    expect(r.rows[3]!.career?.titles).toEqual(['全国大会 優勝']);
    // 合計：A 10戦7勝・B 30戦20勝・cpu-9 4戦3勝・cpu-5 40戦30勝・C 10戦7勝＋記録を残さない3体 30戦10勝
    const sum = offspringSummary(r);
    expect(sum).toMatchObject({ total: 8, own: 3, other: 5, matches: 124, wins: 77 });
    // 一覧は地域大会以上で優勝した子だけ（A の「地区大会 優勝」・C の「春の大会 優勝」は入らない）
    expect(sum.featured.map((x) => x.id)).toEqual(['B', 'cpu-5']);
  });
});

describe('架空の祖先の名前（2026-12-20）', () => {
  it('ID から毎回同じカタカナの名前。旧セーブの「〇〇の父」は読み替える', async () => {
    const { ancestorNameFor, displayAncestorName } = await import('../../src/core/game/names.ts');
    expect(ancestorNameFor('m-1-A3')).toBe(ancestorNameFor('m-1-A3'));
    expect(ancestorNameFor('m-1-A3')).toMatch(/^[ァ-ヴー]+$/);
    expect(displayAncestorName('m-1-A3', 'ボモンの父母')).toBe(ancestorNameFor('m-1-A3'));
    expect(displayAncestorName('m-2', 'ミルリーフ')).toBe('ミルリーフ');
  });
});
