import { describe, expect, it } from 'vitest';
import { BattleEngine } from '../../src/core/game/battleEngine.ts';
import { DIFFICULTY_EXTRA_DAYS, SKILLS, learnableSkills, skillById, skillLearnDays } from '../../src/core/game/skills.ts';
import fs from 'node:fs';
import path from 'node:path';

/** 2026-12-13 DEC-20261213-12：技の数（各属性 必殺技3以上・通常技5以上）と習得難易度 */
describe('技の一覧（DEC-20261213-12）', () => {
  it('各属性に属性の必殺技が3つ以上、属性の通常技が5つ以上ある', () => {
    for (let attr = 0; attr < 7; attr++) {
      const own = SKILLS.filter((k) => k.attrId === attr);
      expect(own.filter((k) => k.ultimate).length).toBeGreaterThanOrEqual(3);
      expect(own.filter((k) => !k.ultimate).length).toBeGreaterThanOrEqual(5);
    }
  });

  it('技の ID と名前はかぶらない', () => {
    expect(new Set(SKILLS.map((k) => k.id)).size).toBe(SKILLS.length);
    expect(new Set(SKILLS.map((k) => k.name)).size).toBe(SKILLS.length);
  });

  it('すべての技に習得難易度（★1〜5）があり、難しい技ほど習得の日数が長い', () => {
    for (const k of SKILLS) {
      expect(k.difficulty).toBeGreaterThanOrEqual(1);
      expect(k.difficulty).toBeLessThanOrEqual(5);
      expect(skillLearnDays(3, k.id)).toBe(3 + DIFFICULTY_EXTRA_DAYS[k.difficulty]);
    }
    expect(skillLearnDays(3, 1)).toBeLessThan(skillLearnDays(3, 108));
  });

  it('必殺技を覚えていない個体の代わりの必殺技は、今までどおり各属性の最初の必殺技（id 1x9）', () => {
    for (let attr = 0; attr < 7; attr++) {
      expect(learnableSkills(attr).find((k) => k.ultimate && k.attrId !== null)?.id).toBe(100 + attr * 10 + 9);
    }
  });

  it('追加した技（突進・速撃ちの必殺技、重い技）でも試合が最後まで進む', () => {
    const attributes = JSON.parse(fs.readFileSync(path.resolve('public/master/attributes.json'), 'utf8')).attributes;
    for (let attr = 0; attr < 7; attr++) {
      const base = 100 + attr * 10;
      const st: [number, number, number, number, number, number, number, number] = [300, 300, 300, 300, 300, 300, 300, 300];
      const a = { id: 'a', name: 'a', attrId: attr, speciesId: '00', stats: st, fatigue: 0, skillIds: [base + 3, base + 4, base + 5, 1, base + 7] };
      const bAttr = (attr + 1) % 7;
      const nb = 100 + bAttr * 10;
      const b = { id: 'b', name: 'b', attrId: bAttr, speciesId: '01', stats: st, fatigue: 0, skillIds: [2, 3, nb + 3, nb + 4, nb + 8] };
      const e = new BattleEngine(a, b, 7 + attr, attributes);
      let guard = 0;
      const used = new Set<number>();
      while (!e.isOver && guard++ < 2000) for (const ev of e.step(0.5)) if (ev.skillId !== undefined) used.add(ev.skillId);
      expect(e.isOver).toBe(true);
      expect(skillById(base + 5)).toBeDefined();
      expect(used.size).toBeGreaterThan(1);
    }
  });
});
