import { describe, expect, it } from 'vitest';
import { CPU_POT_STAT_MAX, CPU_SPECIES_BASED_RATE, rollCpuPotential } from '../../src/core/game/cpuWorld.ts';
import { Mulberry32Rng } from '../../src/core/rng/seededRng.ts';

// 怪獣（生命力4・筋力5・知力1・頑丈さ4・精神力4・素早さ2・器用さ2・持久力2）
const KAIJU = [4, 5, 1, 4, 4, 2, 2, 2] as const;
// 鳥（2,3,2,2,3,5,4,3）
const BIRD = [2, 3, 2, 2, 3, 5, 4, 3] as const;

describe('CPU の潜在能力の振り直し（2026-12-16）', () => {
  it('8割が種族の配分を基準にし、2割が自由配分になる', () => {
    const rng = new Mulberry32Rng(2026);
    const N = 20000;
    let species = 0;
    for (let i = 0; i < N; i++) if (rollCpuPotential(rng, KAIJU, 1.25).pattern === 'species') species++;
    expect(species / N).toBeGreaterThan(CPU_SPECIES_BASED_RATE - 0.02);
    expect(species / N).toBeLessThan(CPU_SPECIES_BASED_RATE + 0.02);
  });

  it('どの能力も上限999を超えず、合計は従来の範囲（評価合計24×200×倍率×0.82〜1.12）に収まる', () => {
    const rng = new Mulberry32Rng(7);
    for (const mult of [1.05, 1.25, 1.4, 1.6]) {
      for (let i = 0; i < 2000; i++) {
        const { pot } = rollCpuPotential(rng, KAIJU, mult);
        expect(Math.max(...pot)).toBeLessThanOrEqual(CPU_POT_STAT_MAX);
        const sum = pot.reduce((a, b) => a + b, 0);
        expect(sum).toBeGreaterThanOrEqual(Math.min(4800 * mult * 0.82, CPU_POT_STAT_MAX * 8) - 1);
        expect(sum).toBeLessThanOrEqual(4800 * mult * 1.12 + 1);
      }
    }
  });

  it('種族の配分の個体は、得意な能力が苦手な能力より高い（揺らぎはあっても順序は崩れない）', () => {
    const rng = new Mulberry32Rng(11);
    let n = 0;
    while (n < 500) {
      const { pot, pattern } = rollCpuPotential(rng, BIRD, 1.05);
      if (pattern !== 'species') continue;
      n++;
      expect(pot[5]).toBeGreaterThan(pot[0]); // 素早さ5 > 生命力2
      expect(pot[6]).toBeGreaterThan(pot[2]); // 器用さ4 > 知力2
    }
  });

  it('同じ種族でも揺らぎで値が変わる', () => {
    const rng = new Mulberry32Rng(3);
    const a = rollCpuPotential(rng, BIRD, 1.05).pot;
    const b = rollCpuPotential(rng, BIRD, 1.05).pot;
    expect(a).not.toEqual(b);
  });
});
