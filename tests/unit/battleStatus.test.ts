import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BattleEngine, type BattleEvent } from '../../src/core/game/battleEngine.ts';
import { SKILLS, type StatusKind } from '../../src/core/game/skills.ts';

/** 2026-12-13 DEC-20261213-10：状態異常6種（正本 §4・09 §4.1） */
const attributes = JSON.parse(fs.readFileSync(path.resolve('public/master/attributes.json'), 'utf8')).attributes;
type T8 = [number, number, number, number, number, number, number, number];
const EVEN: T8 = [250, 250, 250, 250, 250, 250, 250, 250];
const fighter = (id: string, attrId: number, speciesId: string, skillIds: number[]) => ({ id, name: id, attrId, speciesId, stats: EVEN, fatigue: 0, skillIds });

function events(a: ReturnType<typeof fighter>, b: ReturnType<typeof fighter>, seed: number): { evs: BattleEvent[]; views: { t: number; st: [StatusKind[], StatusKind[]] }[] } {
  const e = new BattleEngine(a, b, seed, attributes);
  const evs: BattleEvent[] = [];
  const views: { t: number; st: [StatusKind[], StatusKind[]] }[] = [];
  while (!e.isOver) {
    evs.push(...e.step(0.1));
    views.push({ t: e.t, st: e.view().status });
  }
  return { evs, views };
}

describe('バトル：状態異常（2026-12-13）', () => {
  it('属性技の追加効果：炎→やけど・草→毒・雷→麻痺・光→混乱・闇→恐怖、水と地はなし', () => {
    const want: Record<number, StatusKind | undefined> = { 0: 'burn', 1: undefined, 2: 'poison', 3: 'para', 4: undefined, 5: 'conf', 6: 'fear' };
    for (const k of SKILLS.filter((x) => x.attrId !== null)) expect(k.status?.kind).toBe(want[k.attrId!]);
  });

  it('属性技・種族の特性で状態異常にかかり、いつかは治る。同じ枠は重ならず、行動系は（4−2.5x）〜10秒・混乱は（6−3.5x）〜20秒（DEC-20261213-16・19、DEC-20261214-06）', () => {
    const seen = new Set<StatusKind>();
    const cases: [number, string][] = [[0, '00'], [2, '00'], [3, '00'], [5, '00'], [6, '00'], [1, '07'], [1, '09']];
    for (const [attrId, sp] of cases) {
      for (let seed = 1; seed <= 6; seed++) {
        const { evs, views } = events(fighter('a', attrId, sp, [1, 100 + attrId * 10 + 1, 100 + attrId * 10 + 2]), fighter('b', 1, '00', [1, 2]), seed);
        for (const ev of evs) if (ev.type === 'status' && ev.side === 1) seen.add(ev.status!);
        for (const v of views) expect(v.st[1].filter((k) => k === 'poison' || k === 'burn').length).toBeLessThanOrEqual(1);
        // 行動系は「必ず続く秒数」（能力250なら x＝250/650）は続き、10秒を超えて続かない
        const x = 250 / 650;
        for (const ev of evs.filter((x) => x.type === 'status' && x.side === 1 && !['poison', 'burn'].includes(x.status!))) {
          const end = evs.find((x) => x.type === 'statusEnd' && x.side === 1 && x.status === ev.status && x.t > ev.t);
          if (end) {
            const conf = ev.status === 'conf';
            expect(end.t - ev.t).toBeLessThanOrEqual(conf ? 20.01 : 10.01);
            expect(end.t - ev.t).toBeGreaterThanOrEqual((conf ? 6 - 3.5 * x : 4 - 2.5 * x) - 0.11);
          }
        }
      }
    }
    expect([...seen].sort()).toEqual(['bind', 'burn', 'conf', 'fear', 'para', 'poison']);
  });

  it('恐怖のあいだは攻撃してこない・拘束のあいだは動かない・軟体は拘束されない', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { evs } = events(fighter('a', 6, '00', [1, 161, 162]), fighter('b', 1, '00', [1, 2]), seed);
      for (const f of evs.filter((x) => x.type === 'status' && x.status === 'fear' && x.side === 1)) {
        const end = evs.find((x) => x.type === 'statusEnd' && x.side === 1 && x.status === 'fear' && x.t > f.t)?.t ?? Infinity;
        expect(evs.filter((x) => x.side === 1 && x.t > f.t && x.t < end && (x.type === 'attack' || x.type === 'prep' || x.type === 'miss'))).toHaveLength(0);
      }
      const soft = events(fighter('a', 1, '09', [1, 2]), fighter('b', 1, '08', [1, 2]), seed);
      expect(soft.evs.some((x) => x.type === 'status' && x.status === 'bind')).toBe(false);
    }
  });

  it('麻痺：しびれているあいだは、その場から動かず技も出さない（v2）', () => {
    let freezes = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const e = new BattleEngine(fighter('a', 3, '00', [1, 131, 132]), fighter('b', 1, '00', [1, 2, 3]), seed, attributes);
      let until = -1;
      let pos: [number, number] | null = null;
      while (!e.isOver) {
        for (const ev of e.step(0.1)) {
          if (ev.type === 'statusAct' && ev.status === 'para' && ev.side === 1) {
            freezes++;
            until = ev.t + 1.3;
            pos = [...e.view().pos[1]] as [number, number];
          }
          if (ev.side === 1 && ev.t < until && (ev.type === 'attack' || ev.type === 'prep' || ev.type === 'miss')) throw new Error('しびれ中に攻撃した');
        }
        // ノックバックで押されることはあるので、自分から歩いていない（移動中でない）ことを見る
        if (pos && e.t < until) expect(e.view().moving[1]).toBe(false);
      }
    }
    expect(freezes).toBeGreaterThan(5);
  });

  it('精神力が高いと状態異常にかかりにくい（拘束だけは筋力）（DEC-20261214-05）', () => {
    const withStats = (stats: T8) => ({ ...fighter('b', 1, '00', [1, 2]), stats });
    const rate = (stats: T8, kind: StatusKind) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = new BattleEngine(fighter('a', 5, '00', [1, 2]), withStats(stats), 7, attributes) as any;
      let n = 0;
      for (let i = 0; i < 4000; i++) {
        e.sides[1].actSt = null;
        e.sides[1].dmgSt = null;
        const evs: BattleEvent[] = [];
        e.inflict(0, kind, 0.5, evs);
        if (evs.length) n++;
      }
      return n / 4000;
    };
    const lowSpirit: T8 = [250, 250, 250, 250, 50, 250, 250, 250];
    const highSpirit: T8 = [250, 250, 250, 250, 900, 250, 250, 250];
    for (const kind of ['conf', 'fear', 'para', 'poison'] as StatusKind[]) {
      // 0.5 ×（1 − 0.6×s/(s+600)）：精神力50で約0.48、900で約0.32
      expect(rate(lowSpirit, kind)).toBeGreaterThan(0.44);
      expect(rate(highSpirit, kind)).toBeLessThan(0.36);
    }
    // 拘束は精神力ではなく筋力で耐える
    expect(Math.abs(rate(lowSpirit, 'bind') - rate(highSpirit, 'bind'))).toBeLessThan(0.04);
    expect(rate([250, 900, 250, 250, 250, 250, 250, 250], 'bind')).toBeLessThan(0.36);
  });

  it('精神力が高いほど状態異常が早く治る（恐怖：精神力50で平均9秒以上、900で平均4秒以下）（DEC-20261214-06）', () => {
    const avg = (spirit: number) => {
      const stats: T8 = [250, 250, 250, 250, spirit, 250, 250, 250];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = new BattleEngine(fighter('a', 6, '00', [1, 2]), { ...fighter('b', 1, '00', [1, 2]), stats }, 3, attributes) as any;
      let total = 0;
      const n = 400;
      for (let i = 0; i < n; i++) {
        e.sides[1].actSt = null;
        e.sides[1].actImmuneUntil = 0;
        e.t = 0;
        e.inflict(0, 'fear', 1, []);
        while (e.sides[1].actSt) {
          e.t += 0.1;
          e.statusTick(0.1, []);
        }
        total += e.t;
      }
      return total / n;
    };
    expect(avg(50)).toBeGreaterThan(9);
    expect(avg(900)).toBeLessThan(4);
  });
});
