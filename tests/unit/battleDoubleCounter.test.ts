import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BattleEngine, type BattleEvent } from '../../src/core/game/battleEngine.ts';

/** 2026-12-15 ユーザー依頼：器用さが高いほどカウンターしやすい・器用さ800以上の「カウンターのカウンター」（威力4倍） */
const attributes = JSON.parse(fs.readFileSync(path.resolve('public/master/attributes.json'), 'utf8')).attributes;
type T8 = [number, number, number, number, number, number, number, number];
const fighter = (id: string, stats: T8) => ({ id, name: id, attrId: 0, speciesId: '00', stats, fatigue: 0, skillIds: [1, 2, 4, 8] });
const st = (dex: number, spd = 250): T8 => [250, 250, 250, 250, 250, spd, dex, 250];

function count(a: T8, b: T8, seeds = 120): { events: BattleEvent[] } {
  const events: BattleEvent[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const e = new BattleEngine(fighter('a', a), fighter('b', b), seed, attributes);
    while (!e.isOver) events.push(...e.step(0.5));
  }
  return { events };
}

describe('バトル：器用さとカウンターのカウンター（2026-12-15）', () => {
  it('器用さ800未満では「カウンターのカウンター」は起きない', () => {
    const { events } = count(st(790), st(790));
    expect(events.some((e) => e.counter === 'double')).toBe(false);
  });

  it('器用さ800以上では起き、威力はふつうのカウンターよりずっと大きい（4倍）', () => {
    const { events } = count(st(850), st(850));
    const dbl = events.filter((e) => e.counter === 'double');
    const read = events.filter((e) => e.counter === 'read');
    expect(dbl.length).toBeGreaterThan(0);
    const avg = (xs: BattleEvent[]) => xs.reduce((s, e) => s + (e.damage ?? 0), 0) / Math.max(1, xs.length);
    // 見切り（1.1倍）と比べて約3.6倍（4÷1.1）。会心のばらつきを見込んで3倍以上
    expect(avg(dbl)).toBeGreaterThan(avg(read) * 3);
    for (const e of dbl) expect(e.parriedId).toBeDefined();
  });

  it('素早さで上回るほど「カウンターのカウンター」が増える', () => {
    const even = count(st(900), st(250)).events.filter((e) => e.counter === 'double' && e.side === 0).length;
    const fast = count(st(900, 600), st(250, 200)).events.filter((e) => e.counter === 'double' && e.side === 0).length;
    expect(fast).toBeGreaterThan(even);
  });

  it('器用さが高い側ほど見切りカウンターを多く出す', () => {
    const { events } = count(st(700), st(100));
    const hi = events.filter((e) => e.counter === 'read' && e.side === 0).length;
    const lo = events.filter((e) => e.counter === 'read' && e.side === 1).length;
    expect(hi).toBeGreaterThan(lo);
  });
});
