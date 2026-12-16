import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { initCpuWorld } from '../../src/core/game/cpuWorld.ts';
import { cpuTrainerIdOf, cpuTrainerOf, cpuTrainerPortraitPath, cpuTrainerSex, listCpuTrainers, summarizeCpuTrainers } from '../../src/core/game/cpuTrainers.ts';
import { cpuTrainerLook, lookKey, trainerPrompt } from '../../src/app/cpuTrainerLook.ts';
import { Mulberry32Rng } from '../../src/core/rng/seededRng.ts';
import type { RegionsDistrictsMaster, SpeciesDef } from '../../src/core/types/master.ts';

const load = (f: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/master', f), 'utf8'));
const regions = load('regions_districts.json') as RegionsDistrictsMaster;
const speciesJson = load('species.json');
const species = (Array.isArray(speciesJson) ? speciesJson : speciesJson.species) as SpeciesDef[];

/** DEC-20261213-17：記録室の全国トレーナー一覧 */
describe('CPU トレーナー（DEC-20261213-17）', () => {
  const { cpu } = initCpuWorld({ rng: new Mulberry32Rng(42), regions, species, today: 0 });

  it('全地区にトレーナーがいて、同じ箱庭なら同じ名前・ランクになる', () => {
    const a = listCpuTrainers(regions, 'world-1');
    const b = listCpuTrainers(regions, 'world-1');
    expect(a).toEqual(b);
    const districts = new Set(a.map((t) => t.district));
    expect(districts.size).toBe(regions.regions.reduce((n, r) => n + r.districts.length, 0));
    expect(new Set(a.map((t) => t.id)).size).toBe(a.length);
  });

  it('強豪区分ほどランクが高い（弱小 E/D・強豪 A/S）', () => {
    for (const t of listCpuTrainers(regions, 'world-1')) {
      if (t.tier === 0) expect(t.rank).toBeLessThanOrEqual(1);
      if (t.tier === 3) expect(t.rank).toBeGreaterThanOrEqual(4);
    }
  });

  it('引退していない個体はすべてどこかのトレーナーに入り、現役と幼年に分かれる', () => {
    const list = summarizeCpuTrainers({ cpu, regions, worldSeed: 'world-1', today: 0, absWeek: 0 });
    const ids = new Set(list.map((t) => t.id));
    const living = cpu.filter((c) => !c.retired);
    for (const c of living) expect(ids.has(cpuTrainerIdOf(c, regions))).toBe(true);
    const counted = list.reduce((n, t) => n + t.actives.length + t.juveniles.length, 0);
    expect(counted).toBe(living.length);
    const c0 = living[0]!;
    const t0 = cpuTrainerOf(c0, regions, 'world-1');
    expect(t0.district).toBe(c0.district);
    expect(t0.tier).toBe(c0.tier);
  });

  it('一人ずつの立ち絵（DEC-20261214-02）：男女・見た目・絵のパスは ID だけで決まり、箱庭が変わっても同じ', () => {
    const a = listCpuTrainers(regions, 'world-1');
    const b = listCpuTrainers(regions, 'world-2');
    const male = new Set(['健', '翔', '大輔', '拓海', '蓮', '悠斗', '亮', '誠', '剛', '大和', '颯太', '浩二', '修', '陸', '隼人', '勇気']);
    for (const [i, t] of a.entries()) {
      expect(b[i]!.id).toBe(t.id);
      expect(b[i]!.sex).toBe(t.sex);
      expect(t.sex).toBe(cpuTrainerSex(t.id));
      // 名前の「名」が男女と食い違わない
      expect(male.has(t.name.split(' ')[1]!)).toBe(t.sex === 'm');
    }
    const t0 = a[0]!;
    expect(cpuTrainerPortraitPath(t0.id)).toBe(`/assets/trainers/${t0.id}.png`);
    expect(cpuTrainerLook(t0.id, 'north')).toEqual(cpuTrainerLook(t0.id, 'north'));
    expect(cpuTrainerLook(t0.id, 'north').sex).toBe(t0.sex);
    expect(trainerPrompt(cpuTrainerLook(t0.id, 'north'))).toContain(t0.sex === 'm' ? '男性' : '女性');
    // 見た目の組み合わせはほとんど重ならない（重なった分は生成スクリプトがずらす）
    const keys = new Set(a.map((t) => lookKey(cpuTrainerLook(t.id, 'temperate'))));
    expect(keys.size).toBeGreaterThan(a.length * 0.95);
  });
});
