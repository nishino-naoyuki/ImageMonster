import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { advanceWeekAndSave, startNewGame } from '../../src/app/gameSession.ts';
import { grantStarterGift } from '../../src/app/starterGift.ts';
import { advanceWorldYears } from '../../src/app/worldAdvance.ts';
import { ensureProgress, type GameMasters } from '../../src/core/game/dayProcessor.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import { dayToCalendarDate } from '../../src/core/types/world.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';

const PUBLIC = path.resolve('public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));
const photoMasters: PhotoMonsterMasters = {
  species: readJson('master/species.json').species,
  attributes: readJson('master/attributes.json').attributes,
  speciesDefaults: readJson('master/appearance/species_defaults.json').speciesDefaults,
  speciesLayouts: readJson('master/appearance/face_layouts.json').speciesLayouts,
  commonParts: readJson('master/appearance/common_parts.json').parts,
  partCompatibility: readJson('master/appearance/part_compatibility.json')
};
const masters: GameMasters = { calendar: readJson('master/calendar.json'), regions: readJson('master/regions_districts.json'), species: photoMasters.species, attributes: photoMasters.attributes };
const noWait = () => Promise.resolve();

describe('デバッグ：世界だけ進める（2026-12-20）', () => {
  it('世界は指定の年数進み、自牧場はそのまま。そのあと普通に週を進められる', async () => {
    const db = new ImamonDatabase(`imamon_wa_${Date.now()}`);
    const w = await startNewGame({ db, regions: masters.regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 7 });
    const s0 = grantStarterGift(ensureProgress(w, masters), photoMasters).snapshot;
    const before = s0.monsters.map((m) => ({ id: m.monsterId, age: s0.meta.currentDay - m.birthDay, stats: m.currentStats.join() }));
    const cpuIds0 = new Set(s0.progress.cpu.map((c) => c.id));
    let calls = 0;
    const out = await advanceWorldYears({ snapshot: s0, masters, years: 2, yieldToUi: noWait, onProgress: () => (calls += 1) });
    const s = out.snapshot;
    expect(out.stopped).toBe(false);
    expect(s.meta.currentDay).toBe(s0.meta.currentDay + 700);
    expect(dayToCalendarDate(s.meta.currentDay).year).toBe(dayToCalendarDate(s0.meta.currentDay).year + 2);
    expect(calls).toBe(100);
    // 自牧場はそのまま（年齢・能力・お金）
    expect(s.meta.playerMil).toBe(s0.meta.playerMil);
    expect(s.monsters.map((m) => ({ id: m.monsterId, age: s.meta.currentDay - m.birthDay, stats: m.currentStats.join() }))).toEqual(before);
    // 世界は進んでいる（CPU が入れかわり、大会の成績が付いている）
    const fresh = s.progress.cpu.filter((c) => !cpuIds0.has(c.id)).length;
    expect(fresh).toBeGreaterThan(100);
    expect(s.progress.cpu.some((c) => c.hist.length > 0)).toBe(true);
    // 続きから週を進められる
    const next = await advanceWeekAndSave({ db, snapshot: s, dayAuthority: new LocalDayAdvanceAuthority(), calendar: masters.calendar, masters });
    expect(next.applied).toBe(true);
    expect(next.snapshot.meta.currentDay).toBeGreaterThan(s.meta.currentDay);
  }, 120000);

  it('止めると、その週までで終える', async () => {
    const db = new ImamonDatabase(`imamon_wa2_${Date.now()}`);
    const w = await startNewGame({ db, regions: masters.regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 8 });
    const s0 = ensureProgress(w, masters);
    let weeks = 0;
    const out = await advanceWorldYears({ snapshot: s0, masters, years: 5, yieldToUi: noWait, onProgress: () => (weeks += 1), shouldStop: () => weeks >= 3 });
    expect(out.stopped).toBe(true);
    expect(out.days).toBe(21);
    expect(out.snapshot.meta.currentDay).toBe(s0.meta.currentDay + 21);
  }, 60000);
});
