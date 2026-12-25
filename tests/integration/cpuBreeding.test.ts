import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cpuPedigree, cpuToMonster, sireOptions } from '../../src/app/breeding.ts';
import { startNewGame } from '../../src/app/gameSession.ts';
import { advanceWorldYears } from '../../src/app/worldAdvance.ts';
import { calibrateCpuChildPot, estimateRetirementsByRanch, potRatio, runCpuBreeding } from '../../src/core/game/cpuBreeding.ts';
import { ranchPlaceOf } from '../../src/core/game/cpuTrainers.ts';
import { CPU_STALLION_TARGET, isCpuMare, isCpuStallion } from '../../src/core/game/cpuWorld.ts';
import { ensureProgress, type GameMasters } from '../../src/core/game/dayProcessor.ts';
import { parseNicksCsv } from '../../src/core/master/masterValidator.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import type { StatTuple8 } from '../../src/core/types/monster.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';

const PUBLIC = path.resolve('public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));
const pm: PhotoMonsterMasters = {
  species: readJson('master/species.json').species,
  attributes: readJson('master/attributes.json').attributes,
  speciesDefaults: readJson('master/appearance/species_defaults.json').speciesDefaults,
  speciesLayouts: readJson('master/appearance/face_layouts.json').speciesLayouts,
  commonParts: readJson('master/appearance/common_parts.json').parts,
  partCompatibility: readJson('master/appearance/part_compatibility.json')
};
const bm = { ...pm, nicksMatrix: parseNicksCsv(fs.readFileSync(path.join(PUBLIC, 'master/imamon_nicks_balanced.csv'), 'utf8')) };
const masters: GameMasters = { calendar: readJson('master/calendar.json'), regions: readJson('master/regions_districts.json'), species: pm.species, attributes: pm.attributes, breeding: bm };

async function newWorld(seed: number) {
  const db = new ImamonDatabase(`imamon_cb_${seed}_${Date.now()}`);
  const w = await startNewGame({ db, regions: masters.regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed });
  return ensureProgress(w, masters);
}

describe('CPU 牧場の種付け（DEC-20261220-16）', () => {
  it('新しい箱庭には繁殖オス約100体と、牧場ごとの繁殖メスがいる', async () => {
    const s = await newWorld(11);
    expect(s.progress.cpu.filter(isCpuStallion).length).toBe(CPU_STALLION_TARGET);
    const mares = s.progress.cpu.filter(isCpuMare);
    expect(mares.length).toBeGreaterThan(500);
    for (const m of mares.slice(0, 50)) expect(ranchPlaceOf(m.trainerId!)?.tier).toBe(m.tier);
  }, 60000);

  it('12月に引退する数だけ、その牧場の母と全国の父で種付けし、子は翌年3月にその牧場で生まれる', async () => {
    const s = await newWorld(12);
    const day = s.meta.currentDay;
    const counts = estimateRetirementsByRanch(s.progress.cpu, day, masters.regions);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(100);
    const r = runCpuBreeding({ cpu: s.progress.cpu, seq: s.progress.cpuSeq, day, worldId: s.meta.worldId, rngSeed: 1, regions: masters.regions, species: masters.species, breeding: bm, ancestors: [] });
    expect(r.bred).toBe(total);
    expect(r.byRanch).toEqual(counts);
    const byId = new Map(r.cpu.map((c) => [c.id, c]));
    for (const p of r.pregnancies) {
      const c = p.child;
      expect(c.birthDay).toBe(p.dueDay);
      expect(ranchPlaceOf(c.trainerId!)).toEqual({ district: c.district, tier: c.tier });
      const sire = byId.get(c.sireId!)!;
      const dam = byId.get(c.damId!)!;
      expect(isCpuStallion(sire)).toBe(true);
      expect(isCpuMare(dam) && dam.trainerId === c.trainerId).toBe(true);
      expect(dam.lastBredDay).toBe(day);
      expect(Math.max(...c.pot)).toBeLessThanOrEqual(999);
    }
    // 1つの母は年1回だけ
    const damIds = r.pregnancies.map((p) => p.child.damId);
    expect(new Set(damIds).size).toBe(damIds.length);
    // 親の記録が残る
    expect(r.ancestors.length).toBeGreaterThan(0);
  }, 120000);

  it('1年進めると、3月に生まれた子は親を持ち、交配画面の父の血統にも親が入る。父の一覧は30体で切らない', async () => {
    const s0 = await newWorld(13);
    const out = await advanceWorldYears({ snapshot: s0, masters, years: 1, yieldToUi: () => Promise.resolve(), onProgress: () => {} });
    const s = out.snapshot;
    expect(s.progress.cpuBreedYear).toBe(Math.floor(s0.meta.currentDay / 350));
    expect((s.progress.cpuPregnancies ?? []).length).toBe(0);
    const born = s.progress.cpu.filter((c) => c.sireId);
    expect(born.length).toBeGreaterThan(100);
    const child = born[0]!;
    const ped = cpuPedigree(cpuToMonster(child, s, bm), s, bm);
    expect(ped.ancestors.map((a) => a.monsterId)).toContain(child.sireId);
    expect(sireOptions(s, bm, (id) => id).filter((x) => x.external).length).toBeGreaterThan(30);
  }, 180000);

  it('子の潜在の調整：区分が上ほど強く、上限999を超えない', () => {
    const sp = pm.species[0]!;
    const pot = sp.tendency.map((t) => t * 200 * 1.1) as StatTuple8;
    const ratios = ([0, 1, 2, 3] as const).map((t) => potRatio(calibrateCpuChildPot(pot, sp, t), sp));
    expect(ratios[0]!).toBeLessThan(ratios[1]!);
    expect(ratios[2]!).toBeLessThan(ratios[3]!);
    expect(Math.max(...calibrateCpuChildPot(pot, sp, 3))).toBeLessThanOrEqual(999);
  });
});
