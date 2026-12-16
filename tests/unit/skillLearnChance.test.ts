import { describe, expect, it } from 'vitest';
import { LEARN_CHANCE_MAX, LEARN_FAIL_BONUS, LEARN_TIER, SKILLS, skillLearnChance } from '../../src/core/game/skills.ts';

/** 習得難易度ごとの習得確率（DEC-20261213-14） */
describe('skill learn chance by difficulty', () => {
  it('uses the tier chance of each skill', () => {
    for (const k of SKILLS) expect(skillLearnChance(k.id)).toBeCloseTo(LEARN_TIER[k.difficulty].chance);
  });

  it('harder tiers are less likely', () => {
    const c = ([1, 2, 3, 4, 5] as const).map((d) => LEARN_TIER[d].chance);
    for (let i = 1; i < c.length; i++) expect(c[i]!).toBeLessThan(c[i - 1]!);
  });

  it('rises after each failure up to the cap', () => {
    const hard = SKILLS.find((k) => k.difficulty === 5) ?? SKILLS.reduce((a, b) => (b.difficulty > a.difficulty ? b : a));
    const base = LEARN_TIER[hard.difficulty].chance;
    expect(skillLearnChance(hard.id, 1)).toBeCloseTo(Math.min(LEARN_CHANCE_MAX, base + LEARN_FAIL_BONUS));
    expect(skillLearnChance(hard.id, 99)).toBe(LEARN_CHANCE_MAX);
  });
});
