import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BattleEngine, type FighterInput } from '../../src/core/game/battleEngine';

// DEC-20261213-18：戦い方の賢さ（トレーナーの腕）と、遅い側の突進・ガード前進
const attributes = JSON.parse(fs.readFileSync(path.resolve('public/master/attributes.json'), 'utf8')).attributes;
const E = [250, 250, 250, 250, 250, 250, 250, 250] as FighterInput['stats'];
const SLOW = [290, 290, 200, 290, 250, 160, 220, 250] as FighterInput['stats'];
const FAST = [240, 260, 220, 240, 240, 320, 300, 250] as FighterInput['stats'];
const f = (id: string, stats: FighterInput['stats'], skillIds: number[], tactics: number): FighterInput =>
  ({ id, name: id, attrId: 1, speciesId: '00', stats, fatigue: 0, skillIds, tactics }) as FighterInput;

/** x が勝つ率（左右を入れ替えて平均） */
function rate(x: FighterInput, y: FighterInput, n = 40): number {
  let w = 0;
  for (let seed = 1; seed <= n; seed++) {
    if (new BattleEngine(x, y, seed, attributes).runToEnd().winner === 0) w++;
    if (new BattleEngine(y, x, seed + 1000, attributes).runToEnd().winner === 1) w++;
  }
  return w / (2 * n);
}

describe('戦い方の賢さ', () => {
  it('同じ能力なら、賢い側が勝ち越す', () => {
    expect(rate(f('a', E, [1, 2, 3, 111], 0.9), f('b', E, [1, 2, 3, 111], 0.1))).toBeGreaterThan(0.55);
  }, 60000);
  it('遅い側も、ほうこうと突進で遠距離の速い相手に勝ち目がある', () => {
    expect(rate(f('s', SLOW, [1, 4, 7, 8], 0.9), f('f', FAST, [1, 2, 3, 111], 0.1))).toBeGreaterThan(0.35);
  }, 60000);
});
