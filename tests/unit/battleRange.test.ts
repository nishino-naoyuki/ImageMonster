import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ARENA_R, BattleEngine, moveSpeed } from '../../src/core/game/battleEngine.ts';
import { SKILLS } from '../../src/core/game/skills.ts';

const attributes = JSON.parse(fs.readFileSync(path.resolve('public/master/attributes.json'), 'utf8')).attributes;
const fighter = (id: string, skillIds: number[]) => ({ id, name: id, attrId: 0, speciesId: '00', stats: [250, 250, 250, 250, 250, 250, 250, 250] as [number, number, number, number, number, number, number, number], fatigue: 0, skillIds });

describe('バトル：円形リングと技の射程（2026-12-12）', () => {
  it('すべての技に最大射程・最適射程があり、最適射程は最大射程以内', () => {
    for (const k of SKILLS) {
      expect(k.maxRange).toBeGreaterThan(0);
      expect(k.optRange).toBeLessThanOrEqual(k.maxRange);
    }
  });

  it('技は最大射程の内側でだけ出る・2体はリングの外に出ない・平面を動く', () => {
    const maxById = new Map(SKILLS.map((k) => [k.id, k.maxRange]));
    const e = new BattleEngine(fighter('a', [1, 2, 3, 6]), fighter('b', [1, 2, 4, 5]), 123, attributes);
    const ys = new Set<number>();
    while (!e.isOver) {
      for (const ev of e.step(0.5)) {
        if ((ev.type === 'attack' || ev.type === 'miss' || ev.type === 'ultimate') && ev.skillId !== undefined) {
          expect(ev.gap!).toBeLessThanOrEqual(maxById.get(ev.skillId)! + 1e-6);
        }
      }
      const v = e.view();
      for (const p of v.pos) {
        expect(Math.hypot(p[0], p[1])).toBeLessThanOrEqual(ARENA_R + 1e-6);
        ys.add(Math.round(p[1]));
      }
    }
    // 横一直線ではなく、奥行き方向にも動いている
    expect(ys.size).toBeGreaterThan(3);
  });

  it('v2.3：必殺技を覚えていなくても試合中に必殺技（ギガインパクト）を使う', () => {
    let ults = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const e = new BattleEngine(fighter('a', [1, 2]), fighter('b', [1, 2]), seed, attributes);
      while (!e.isOver) for (const ev of e.step(0.5)) if (ev.type === 'ultimate') ults++;
    }
    expect(ults).toBeGreaterThanOrEqual(10);
  });

  it('v2.3：移動の速さは素早さに比例する', () => {
    expect(moveSpeed(400) / moveSpeed(200)).toBeCloseTo(2, 5);
    expect(moveSpeed(100)).toBeCloseTo(1.25, 5);
  });
});
