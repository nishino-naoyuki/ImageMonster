import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BattleEngine, type BattleEvent } from '../../src/core/game/battleEngine.ts';
import { SKILLS, ultimateSkills } from '../../src/core/game/skills.ts';

/** 2026-12-13 DEC-20261213-09：技の準備・硬直、スキ狙い、咆哮、カウンターの構え、技の多様化 */
const attributes = JSON.parse(fs.readFileSync(path.resolve('public/master/attributes.json'), 'utf8')).attributes;
type T8 = [number, number, number, number, number, number, number, number];
const fighter = (id: string, stats: T8, skillIds: number[]) => ({ id, name: id, attrId: 0, speciesId: '00', stats, fatigue: 0, skillIds });
const EVEN: T8 = [250, 250, 250, 250, 250, 250, 250, 250];
// 能力の合計は同じ。遅い側は力と守り、速い側は素早さと器用さ
const SLOW: T8 = [300, 300, 200, 300, 250, 110, 200, 250];
const FAST: T8 = [240, 270, 200, 240, 240, 400, 330, 250];

function play(a: ReturnType<typeof fighter>, b: ReturnType<typeof fighter>, seed: number): { events: BattleEvent[]; winner: 0 | 1 } {
  const e = new BattleEngine(a, b, seed, attributes);
  const events: BattleEvent[] = [];
  while (!e.isOver) events.push(...e.step(0.5));
  return { events, winner: e.result!.winner };
}

describe('バトル：技の多様化・遅い個体の対抗手段（2026-12-13）', () => {
  it('すべての技に準備・硬直・ひるみ値・説明があり、必殺技は22（7属性×3＋ギガインパクト、DEC-20261213-12）＋種族の必殺技25（2026-12-20）', () => {
    for (const k of SKILLS) {
      expect(k.prep).toBeGreaterThanOrEqual(0);
      expect(k.recov).toBeGreaterThan(0);
      expect(k.flinch).toBeGreaterThanOrEqual(0);
      expect(k.desc.length).toBeGreaterThan(0);
    }
    expect(ultimateSkills().map((k) => k.name)).toHaveLength(22 + 25);
  });

  it('初期技（たいあたり・ひっかき）だけでも、たいあたりばかりにならない', () => {
    const use = { tackle: 0, scratch: 0 };
    for (let seed = 1; seed <= 40; seed++) {
      for (const ev of play(fighter('a', EVEN, [1, 2]), fighter('b', EVEN, [1, 2]), seed).events) {
        if (ev.type !== 'attack' && ev.type !== 'miss' && ev.type !== 'dodge') continue;
        if (ev.skillId === 1) use.tackle++;
        if (ev.skillId === 2) use.scratch++;
      }
    }
    expect(use.scratch / (use.tackle + use.scratch)).toBeGreaterThan(0.3);
  });

  it('咆哮でひるんだ相手は、ひるみの間は攻撃してこない', () => {
    let roars = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const { events } = play(fighter('slow', SLOW, [1, 4, 7, 2]), fighter('fast', FAST, [1, 2, 4, 5]), seed);
      for (const r of events.filter((e) => e.type === 'roar' && e.stunSec)) {
        roars++;
        const foe = (1 - r.side) as 0 | 1;
        const during = events.filter((e) => e.side === foe && e.t > r.t + 1e-6 && e.t < r.t + r.stunSec! - 1e-6 && (e.type === 'attack' || e.type === 'ultimate' || e.type === 'miss' || e.type === 'prep'));
        expect(during).toHaveLength(0);
      }
    }
    expect(roars).toBeGreaterThan(10);
  });

  it('カウンターの構え：近距離技で殴ってきた相手を受け流して反撃する。スキ狙い（スキあり）も起きる', () => {
    let stance = 0;
    let punish = 0;
    for (let seed = 1; seed <= 30; seed++) {
      for (const ev of play(fighter('slow', SLOW, [1, 4, 8, 2]), fighter('fast', FAST, [1, 2, 4, 5]), seed).events) {
        if (ev.counter === 'stance') {
          stance++;
          expect(ev.side).toBe(0);
          expect(ev.parried).toBeTruthy();
          expect(ev.damage!).toBeGreaterThan(0);
        }
        if (ev.counter === 'punish') punish++;
      }
    }
    expect(stance).toBeGreaterThan(10);
    expect(punish).toBeGreaterThan(30);
  });

  it('遅い個体は咆哮・カウンターを覚えると、素早い相手に勝ちやすくなる', () => {
    const rate = (skills: number[]) => {
      let w = 0;
      for (let seed = 1; seed <= 120; seed++) if (play(fighter('slow', SLOW, skills), fighter('fast', FAST, [1, 2, 4, 5]), seed).winner === 0) w++;
      return w / 120;
    };
    const plain = rate([1, 2, 4, 5]);
    const counterplay = rate([1, 4, 7, 8]);
    expect(counterplay).toBeGreaterThan(plain + 0.1);
  });
});
