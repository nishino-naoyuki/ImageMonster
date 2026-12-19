import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startNewGame } from '../../src/app/gameSession.ts';
import { grantStarterGift } from '../../src/app/starterGift.ts';
import { nextGameEvent, requestDebugEvent, resolveGameEvent, type EventMasters } from '../../src/app/gameEvents.ts';
import { RIVAL_DEBUG_PRESETS, debugResetRival, debugSetRivalTally, debugStartDecider, debugStartRival } from '../../src/app/rivalDebug.ts';
import { ensureProgress, type Snap } from '../../src/core/game/dayProcessor.ts';
import { sellMonster } from '../../src/core/game/roster.ts';
import {
  RIVALS,
  amuletStock,
  applyAmuletToPotential,
  compareRates,
  consumeAmulet,
  healRivalPair,
  isProtectedDelegate,
  judgeRivalYear,
  needsDecider,
  recordDeciderBout,
  rivalMarkOf,
  rivalState,
  type RivalYear
} from '../../src/core/game/rival.ts';
import type { StatTuple8 } from '../../src/core/types/monster.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import type { CalendarMaster, RegionsDistrictsMaster } from '../../src/core/types/master.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';

const PUBLIC = path.resolve('public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));
const regions = readJson('master/regions_districts.json') as RegionsDistrictsMaster;
const calendar = readJson('master/calendar.json') as CalendarMaster;
const photoMasters: PhotoMonsterMasters = {
  species: readJson('master/species.json').species,
  attributes: readJson('master/attributes.json').attributes,
  speciesDefaults: readJson('master/appearance/species_defaults.json').speciesDefaults,
  speciesLayouts: readJson('master/appearance/face_layouts.json').speciesLayouts,
  commonParts: readJson('master/appearance/common_parts.json').parts,
  partCompatibility: readJson('master/appearance/part_compatibility.json')
};
const masters: EventMasters = { calendar, regions, ...photoMasters };
const dayOf = (year: number, weekOfYear: number) => (year - 1) * 350 + (weekOfYear - 1) * 7;

let cached: Snap | null = null;
async function base(): Promise<Snap> {
  if (cached) return cached;
  const db = new ImamonDatabase(`imamon_rv_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 11, startDay: 0 });
  const s = ensureProgress(world, masters);
  const gifted = grantStarterGift(s, photoMasters).snapshot;
  cached = { ...gifted, progress: { ...gifted.progress, eventLog: [{ k: 'G01', w: 0 }, { k: 'S01:1', w: 0 }] } };
  return cached;
}
const at = (s: Snap, day: number): Snap => ({ ...s, meta: { ...s.meta, currentDay: day, playerMil: 500000 } });
const done = (s: Snap, ...keys: string[]): Snap => ({ ...s, progress: { ...s.progress, eventLog: [...(s.progress.eventLog ?? []), ...keys.map((k) => ({ k, w: 0 }))] } });

/** 2年目の1月にライバル宣言を受けたところ */
async function declared(): Promise<{ s: Snap; delegateId: string }> {
  const b = done(await base(), 'T12', 'S01:2');
  const s = at(b, dayOf(2, 1));
  const ev = nextGameEvent(s, masters);
  expect(ev?.id).toBe('T01');
  const del = s.monsters.find((m) => m.lifeStage === 1)!;
  const r = resolveGameEvent(s, masters, ev!, 'accept', { monsterIds: [del.monsterId] });
  if (!r.ok) throw new Error(r.error);
  return { s: r.snapshot, delegateId: del.monsterId };
}

describe('ライバル牧場', () => {
  it('ライバルは10人で、後ろほど強い', () => {
    expect(RIVALS).toHaveLength(10);
    for (let i = 1; i < RIVALS.length; i++) expect(RIVALS[i]!.baseTotal).toBeGreaterThan(RIVALS[i - 1]!.baseTotal);
  });

  it('予告（T12）が済むまでは宣言（T01）は出ない', async () => {
    const s = at(done(await base(), 'S01:2'), dayOf(2, 1));
    expect(nextGameEvent(s, masters)?.id).not.toBe('T01');
  });

  it('1年目の12月、年間表彰式のあとに予告が出る', async () => {
    const s = at(done(await base(), 'S09:1'), dayOf(1, 50) + 6);
    expect(nextGameEvent(s, masters)?.id).toBe('T12');
  });

  it('宣言で代表を選ぶと、1人目のライバルとエースが現れ、代表は売れない', async () => {
    const { s, delegateId } = await declared();
    const st = rivalState(s.progress);
    expect(st.current?.rivalId).toBe(RIVALS[0]!.id);
    expect(st.current?.delegateId).toBe(delegateId);
    const ace = s.progress.cpu.find((c) => c.id === st.current?.aceId);
    expect(ace?.rivalId).toBe(RIVALS[0]!.id);
    // エースは、ライバルに選ばれた全国のトレーナー（同じ地区・同じ区分）の担当になる
    expect(ace?.trainerId).toMatch(/^tr-D13-1-/);
    expect(rivalMarkOf(s.progress, delegateId)).toBe('delegate');
    expect(rivalMarkOf(s.progress, ace!.id)).toBe('rival');
    expect(isProtectedDelegate(s.progress, delegateId, s.meta.currentDay)).toBe(true);
    const sold = sellMonster(s, delegateId, photoMasters.species, ['D13']);
    expect(sold.ok).toBe(false);
  });

  it('全員参加の大会の週には大会前のイベント（T13）が出て、代表のけがが治る', async () => {
    const { s, delegateId } = await declared();
    const week = done(at(s, dayOf(2, 11)), 'T01:2');
    const hurt: Snap = { ...week, monsters: week.monsters.map((m) => (m.monsterId === delegateId ? { ...m, injuryDaysLeft: 5, fatigue: 120 } : m)) };
    expect(nextGameEvent(hurt, masters)?.id).toBe('T13');
    const healed = healRivalPair(hurt).snapshot.monsters.find((m) => m.monsterId === delegateId)!;
    expect(healed.injuryDaysLeft).toBe(0);
    expect(healed.fatigue).toBeLessThan(100);
  });

  it('勝率は掛け算で比べ、同じなら決着戦（先に2本）になる', () => {
    expect(compareRates({ n: 4, v: 3 }, { n: 8, v: 5 })).toBe(1);
    expect(compareRates({ n: 2, v: 1 }, { n: 4, v: 2 })).toBe(0);
    expect(compareRates({ n: 0, v: 0 }, { n: 0, v: 0 })).toBe(0);
    const c = { player: { n: 2, v: 1 }, rival: { n: 2, v: 1 } } as RivalYear;
    expect(judgeRivalYear(c)).toBe('decider');
    expect(judgeRivalYear({ ...c, decider: { bouts: ['p', 'r', 'p'], done: true } })).toBe('win');
    expect(judgeRivalYear({ ...c, decider: { bouts: ['r', 'r'], done: true } })).toBe('lose');
  });

  it('同率なら12月に決着戦、勝てば結果発表でお守りがもらえ、次のライバルに進む', async () => {
    const { s } = await declared();
    const st = rivalState(s.progress);
    const even: Snap = { ...s, progress: { ...s.progress, rival: { ...st, current: { ...st.current!, player: { n: 4, v: 2 }, rival: { n: 4, v: 2 } } } } };
    let d = done(at(even, dayOf(2, 50) + 6), 'T01:2', 'S09:2');
    const t15 = nextGameEvent(d, masters);
    expect(t15?.id).toBe('T15');
    const r = resolveGameEvent(d, masters, t15!, t15!.choices[0]!.id);
    if (!r.ok) throw new Error(r.error);
    d = r.snapshot;
    expect(needsDecider(d.progress)).toBe(true);
    d = { ...d, progress: recordDeciderBout(recordDeciderBout(d.progress, 'p'), 'p') };
    expect(needsDecider(d.progress)).toBe(false);
    const t09 = nextGameEvent(d, masters);
    expect(t09?.id).toBe('T09');
    const f = resolveGameEvent(d, masters, t09!, t09!.choices[0]!.id);
    if (!f.ok) throw new Error(f.error);
    expect(rivalState(f.snapshot.progress).step).toBe(1);
    expect(amuletStock(f.snapshot.progress).normal).toBe(1);
    expect(rivalState(f.snapshot.progress).defeated[RIVALS[0]!.id]).toBe(2);
  });

  it('お守りは能力の限界を上げ、使うと減る', () => {
    const pot = [100, 200, 300, 400, 500, 600, 700, 990] as unknown as StatTuple8;
    const up = applyAmuletToPotential(pot, 'high');
    expect(up[0]).toBe(112);
    expect(up[7]).toBe(999);
    const p = { amulets: { normal: 1, mid: 0, high: 0 } } as Parameters<typeof consumeAmulet>[0];
    expect(consumeAmulet(p, 'mid')).toBeNull();
    expect(amuletStock(consumeAmulet(p, 'normal')!).normal).toBe(0);
  });

  it('デバッグ：段を選んで対決を始め、勝ちにして結果発表を出すと打倒になる', async () => {
    const b = at(await base(), dayOf(3, 20));
    const del = b.monsters.find((m) => m.lifeStage === 1)!;
    let s = debugStartRival(b, { step: 3, delegateId: del.monsterId, regions, species: photoMasters.species });
    expect(rivalState(s.progress).current?.rivalId).toBe(RIVALS[3]!.id);
    expect(Object.keys(rivalState(s.progress).defeated)).toHaveLength(3);
    s = debugSetRivalTally(s, RIVAL_DEBUG_PRESETS.win.player, RIVAL_DEBUG_PRESETS.win.rival);
    for (const id of ['T13', 'T14'] as const) {
      const d = requestDebugEvent(s, id);
      const ev = nextGameEvent(d, masters)!;
      expect(ev.id).toBe(id);
      const r = resolveGameEvent(d, masters, ev, ev.choices[0]!.id);
      expect(r.ok).toBe(true);
    }
    const d = requestDebugEvent(s, 'T09');
    const ev = nextGameEvent(d, masters)!;
    const r = resolveGameEvent(d, masters, ev, ev.choices[0]!.id);
    if (!r.ok) throw new Error(r.error);
    expect(rivalState(r.snapshot.progress).step).toBe(4);
    expect(amuletStock(r.snapshot.progress).mid).toBe(2);
  });

  it('デバッグ：決着戦を始められ、記録を消すと予告からやり直しになる', async () => {
    const b = at(await base(), dayOf(2, 20));
    const del = b.monsters.find((m) => m.lifeStage === 1)!;
    const s = debugStartDecider(debugStartRival(b, { step: 0, delegateId: del.monsterId, regions, species: photoMasters.species }));
    expect(needsDecider(s.progress)).toBe(true);
    const r = debugResetRival(s);
    expect(rivalState(r.progress).current).toBeNull();
    expect(r.progress.cpu.some((c) => c.rivalId)).toBe(false);
    expect((r.progress.eventLog ?? []).some((e) => e.k === 'T12')).toBe(false);
  });
});
