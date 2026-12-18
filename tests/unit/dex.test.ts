import { describe, expect, it } from 'vitest';
import {
  DEX_MILESTONES,
  clearDexFresh,
  dexCompletedSpecies,
  dexKey,
  dexOf,
  dexOwnedCount,
  dexPhotoBoost,
  dexPhotoRareRate,
  dexTotal,
  markDexSeen,
  nextDexMilestone,
  syncDex
} from '../../src/core/game/dex.ts';
import type { ArchiveRecord, GameProgress } from '../../src/core/game/state.ts';
import type { MonsterEntity } from '../../src/core/types/monster.ts';
import type { WorldSnapshot } from '../../src/core/types/world.ts';

const SPECIES = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));

function mon(id: string, speciesId: string, attrId: number, extra: Partial<MonsterEntity> = {}): MonsterEntity {
  return {
    monsterId: id,
    centerId: 'P',
    name: id,
    speciesId,
    attrId,
    birthDay: 10,
    generation: 1,
    sireId: null,
    damId: null,
    appearance: { speciesId } as unknown as MonsterEntity['appearance'],
    ...extra
  } as MonsterEntity;
}

function archive(id: string, speciesId: string, attrId: number, birthDay: number): ArchiveRecord {
  return { monsterId: id, name: id, speciesId, attrId, sex: 0, birthDay, endDay: birthDay + 100, reason: '売却', generation: 1, career: {} as ArchiveRecord['career'], prizeTotal: 0 };
}

function snap(monsters: MonsterEntity[], archiveRecs: ArchiveRecord[] = [], dex?: GameProgress['dex']): WorldSnapshot & { progress: GameProgress } {
  return {
    meta: { currentDay: 500, playerMil: 1000 },
    playerCenter: { centerId: 'P' },
    monsters,
    progress: { archive: archiveRecs, ledger: [], dex }
  } as unknown as WorldSnapshot & { progress: GameProgress };
}

describe('モンスター図鑑', () => {
  it('全マスは 25種族 × 7属性 ＝ 175', () => {
    expect(dexTotal(SPECIES)).toBe(175);
    expect(DEX_MILESTONES[DEX_MILESTONES.length - 1]!.count).toBe(175);
  });

  it('自牧場の子とアーカイブを登録し、他牧場の子・無属性は数えない', () => {
    const s = snap(
      [mon('a', '05', 0), mon('b', '05', 1), mon('cpu', '06', 0, { centerId: 'X' }), mon('n', '07', 7)],
      [archive('old', '09', 3, 1)]
    );
    const out = syncDex(s);
    const dex = dexOf(out.progress);
    expect(Object.keys(dex.owned).sort()).toEqual([dexKey('05', 0), dexKey('05', 1), dexKey('09', 3)].sort());
    expect(dex.owned[dexKey('05', 0)]!.ap).toBeDefined();
    expect(dex.owned[dexKey('09', 3)]!.ap).toBeUndefined();
  });

  it('同じマスは初めての1体（誕生日の早い子）を残す', () => {
    const s = snap([mon('young', '05', 0, { birthDay: 300 })], [archive('elder', '05', 0, 5)]);
    const dex = dexOf(syncDex(s).progress);
    expect(dex.owned[dexKey('05', 0)]!.id).toBe('elder');
  });

  it('何度呼んでも変わらなければ同じオブジェクトを返す', () => {
    const once = syncDex(snap([mon('a', '05', 0)]));
    expect(syncDex(once)).toBe(once);
  });

  it('写真・配合・譲渡・購入を見分ける', () => {
    // 今日は500日目。写真の子は0歳で登録される
    const s = snap([mon('photo', '01', 0, { birthDay: 480 }), mon('bred', '01', 1, { sireId: 'photo', generation: 2 })]);
    s.progress.starterGift = { monsterId: 'gift', giver: 'x' };
    s.monsters.push(mon('gift', '01', 2, { birthDay: 480 }));
    s.monsters.push(mon('bought', '01', 3, { birthDay: 10 }));
    const dex = dexOf(syncDex(s).progress);
    expect(dex.owned[dexKey('01', 0)]!.via).toBe('photo');
    expect(dex.owned[dexKey('01', 1)]!.via).toBe('breed');
    expect(dex.owned[dexKey('01', 2)]!.via).toBe('gift');
    expect(dex.owned[dexKey('01', 3)]!.via).toBe('gift');
  });

  it('知らせの有無：announce=false では新しい登録を知らせない', () => {
    const quiet = syncDex(snap([mon('a', '05', 0)]), { announce: false });
    expect(dexOf(quiet.progress).fresh).toEqual([]);
    const loud = syncDex({ ...quiet, monsters: [...quiet.monsters, mon('b', '05', 1)] });
    expect(dexOf(loud.progress).fresh).toEqual([dexKey('05', 1)]);
    expect(dexOf(clearDexFresh(loud.progress)).fresh).toEqual([]);
  });

  it('節目に達すると MIL と写真の A 水準の割合が上がり、二重には受け取らない', () => {
    const monsters: MonsterEntity[] = [];
    for (let i = 0; i < 44; i++) monsters.push(mon(`m${i}`, SPECIES[Math.floor(i / 7)]!, i % 7));
    const out = syncDex(snap(monsters));
    const dex = dexOf(out.progress);
    expect(dexOwnedCount(dex)).toBe(44);
    expect(dex.rewards).toEqual([10, 44]);
    expect(dex.freshRewards).toEqual([10, 44]);
    expect(out.meta.playerMil).toBe(1000 + 5000 + 20000);
    expect(dexPhotoRareRate(dex)).toBe(0.08);
    expect(nextDexMilestone(dex)!.count).toBe(88);
    expect(syncDex(out)).toBe(out);
    // 7属性そろった種族（00〜05 の6種族）は因子ボーナス
    expect(dexCompletedSpecies(dex, SPECIES)).toEqual(['00', '01', '02', '03', '04', '05']);
    expect(dexPhotoBoost(dex, SPECIES).factorBonusBySpecies['05']).toBe(0.05);
    expect(dexPhotoBoost(dex, SPECIES).factorBonusBySpecies['06']).toBeUndefined();
  });

  it('大会に出ていた種族×属性を「見た」にする（初めて見た日を残す）', () => {
    const p = { archive: [], ledger: [] } as unknown as GameProgress;
    const a = markDexSeen(p, [{ speciesId: '05', attrId: 0 }, { speciesId: '06', attrId: 7 }], 100);
    expect(dexOf(a).seen).toEqual({ [dexKey('05', 0)]: 100 });
    const b = markDexSeen(a, [{ speciesId: '05', attrId: 0 }], 200);
    expect(b).toBe(a);
  });
});

describe('写真の子の能力の上限（牧場長のランク、DEC-20261218-03）', () => {
  it('E は 700（B+）、S は 750（A）で、1ランクごとに +10', async () => {
    const { photoPotCapOf } = await import('../../src/app/photoBirth.ts');
    const at = (rank: number | null) =>
      photoPotCapOf({ playerCenter: { centerId: 'P' }, staff: rank === null ? [] : [{ role: 2, status: 1, overallRank: rank }] } as unknown as WorldSnapshot);
    expect(at(null)).toBe(700);
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual([700, 710, 720, 730, 740, 750]);
  });
});

describe('写真技（DEC-20261218-04）', () => {
  it('属性ごとに1つあり、練習では覚えられず、通常技より強く必殺技より弱い', async () => {
    const { SKILLS, learnableSkills, photoSkillFor } = await import('../../src/core/game/skills.ts');
    for (let a = 0; a < 7; a++) {
      const k = photoSkillFor(a)!;
      expect(k.photoOnly).toBe(true);
      expect(k.attrId).toBe(a);
      expect(k.ultimate).toBe(false);
      expect(learnableSkills(a).some((x) => x.id === k.id)).toBe(false);
      const normals = SKILLS.filter((x) => !x.ultimate && !x.photoOnly).map((x) => x.power);
      const ults = SKILLS.filter((x) => x.ultimate).map((x) => x.power);
      expect(k.power).toBeGreaterThan(Math.max(...normals));
      expect(k.power).toBeLessThan(Math.min(...ults));
    }
  });
});
