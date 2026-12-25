import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startNewGame } from '../../src/app/gameSession.ts';
import { grantStarterGift } from '../../src/app/starterGift.ts';
import { EVENT_RANDOM_RATE, GAME_EVENT_LIST, debugEventBlocker, nextGameEvent, requestDebugEvent, resolveGameEvent, type EventMasters } from '../../src/app/gameEvents.ts';
import { ensureProgress, type Snap } from '../../src/core/game/dayProcessor.ts';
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

/** 週の1日目（weekOfYear は 1〜50） */
const dayOf = (year: number, weekOfYear: number) => (year - 1) * 350 + (weekOfYear - 1) * 7;

let cached: Snap | null = null;
async function base(): Promise<Snap> {
  if (cached) return cached;
  const db = new ImamonDatabase(`imamon_ev_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  // 1月からの規則を見るテストなので、開始日（既定は4月1日）を1月1日にする
  const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 11, startDay: 0 });
  const s = ensureProgress(world, masters);
  const gifted = grantStarterGift(s, photoMasters).snapshot;
  // ゲーム開始イベント（G01）は別のテストで見る。ほかのテストでは済ませておく
  cached = { ...gifted, progress: { ...gifted.progress, eventLog: [{ k: 'G01', w: 0 }] } };
  return cached;
}
const at = (s: Snap, day: number, mil = 500000): Snap => ({ ...s, meta: { ...s.meta, currentDay: day, playerMil: mil } });

describe('ホームのイベント（第1弾）', () => {
  it('ゲームを始めると、譲ってもらった子を見せるイベント（G01）が最初に出て、済ませると初詣になる', async () => {
    const b = await base();
    const s: Snap = { ...b, progress: { ...b.progress, eventLog: [] } };
    const ev = nextGameEvent(s, masters);
    expect(ev?.id).toBe('G01');
    expect(ev?.monsterId).toBe(s.progress.starterGift?.monsterId);
    expect(ev?.text).toContain(s.progress.starterGift!.giver);
    const r = resolveGameEvent(s, masters, ev!, 'ok');
    expect(r.ok).toBe(true);
    if (r.ok) expect(nextGameEvent(r.snapshot, masters)?.id).toBe('S01');
  });

  it('1月は初詣が出て、引くとお年玉（または凶）になり、二度は出ない', async () => {
    const s = at(await base(), dayOf(2, 1));
    const ev = nextGameEvent(s, masters);
    expect(ev?.id).toBe('S01');
    const r = resolveGameEvent(s, masters, ev!, 'draw');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.meta.playerMil).toBeGreaterThanOrEqual(s.meta.playerMil);
    expect(r.message).toMatch(/おみくじ/);
    expect(nextGameEvent(r.snapshot, masters)?.id).not.toBe('S01');
  });

  it('4月はお花見で疲労が20減る', async () => {
    const b = await base();
    const s = at({ ...b, monsters: b.monsters.map((m) => ({ ...m, fatigue: 50 })) }, dayOf(2, 13));
    const ev = nextGameEvent(s, masters);
    expect(ev?.id).toBe('S02');
    const r = resolveGameEvent(s, masters, ev!, 'ok');
    expect(r.ok && r.snapshot.monsters.every((m) => m.lifeStage === 2 || m.fatigue === 30)).toBe(true);
  });

  it('夏合宿は選んだ現役だけ能力が伸び、1体ぶんの費用がかかる', async () => {
    const b = await base();
    // 7月第4週 = 1〜6月（4+4+4+4+4+5=25週）+ 4 = 29週目
    const s = at(b, dayOf(2, 29));
    const ev = nextGameEvent(s, masters);
    expect(ev?.id).toBe('S04');
    const active = s.monsters.find((m) => m.lifeStage === 1)!;
    expect(resolveGameEvent(s, masters, ev!, 'join', { monsterIds: [] }).ok).toBe(false);
    const r = resolveGameEvent(s, masters, ev!, 'join', { monsterIds: [active.monsterId] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.snapshot.monsters.find((m) => m.monsterId === active.monsterId)!;
    expect(after.currentStats.reduce((a, c) => a + c, 0)).toBeGreaterThan(active.currentStats.reduce((a, c) => a + c, 0));
    expect(r.snapshot.meta.playerMil).toBe(s.meta.playerMil - 15000);
  });

  it('2月の特別講習は能力1つを伸ばし、潜在を超えない', async () => {
    const b = await base();
    const s = at(b, dayOf(2, 6)); // 2月第2週
    const ev = nextGameEvent(s, masters);
    expect(ev?.id).toBe('T05');
    const m = s.monsters.find((x) => x.lifeStage === 1)!;
    const r = resolveGameEvent(s, masters, ev!, 'join', { monsterIds: [m.monsterId], stat: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.snapshot.monsters.find((x) => x.monsterId === m.monsterId)!;
    expect(after.currentStats[1]).toBeGreaterThan(m.currentStats[1]!);
    expect(after.currentStats[1]).toBeLessThanOrEqual(m.potentialStats[1]!);
  });

  it('12月最終週は年間表彰式が出る', async () => {
    const s = at({ ...(await base()), progress: { ...(await base()).progress, yearEndReviewYear: 2 } }, dayOf(2, 50));
    const ev = nextGameEvent(s, masters);
    expect(ev?.id).toBe('S09');
    expect(resolveGameEvent(s, masters, ev!, 'ok').ok).toBe(true);
  });

  it('ランダムイベントはおよそ決めた割合で起き、1週に1つまで・同じ週に2回は出ない', async () => {
    const b = await base();
    let hits = 0;
    let s = at(b, 0);
    // 固定イベントの無い 3・5・10・11月の週だけで数える
    const weeks = [9, 10, 11, 12, 17, 18, 19, 20, 38, 39, 40, 41, 42, 43, 44, 45];
    for (let y = 2; y <= 6; y++) {
      for (const w of weeks) {
        s = at(s, dayOf(y, w));
        const ev = nextGameEvent(s, masters);
        if (!ev) continue;
        // ランダム（R・M02・M05）のほか、この週に重なる固定・条件イベント（収穫祭・配合の記録・誕生日など、2026-12-20 追加）も出る
        expect(['R01', 'R02', 'R03', 'R04', 'R07', 'M02', 'M05', 'M06', 'M08', 'S07', 'K01']).toContain(ev.id);
        if (['R01', 'R02', 'R03', 'R04', 'R07', 'M02', 'M05'].includes(ev.id)) hits += 1;
        const choice = ev.choices.find((c) => !c.disabled && !c.pick)!;
        const r = resolveGameEvent(s, masters, ev, choice.id);
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        s = r.snapshot;
        expect(nextGameEvent(s, masters)).toBeNull();
      }
    }
    const rate = (hits / (weeks.length * 5)) * 100;
    expect(rate).toBeGreaterThan(EVENT_RANDOM_RATE / 3);
    expect(rate).toBeLessThan(EVENT_RANDOM_RATE * 2);
  });

  it('迷子のモンスターを引き取ると幼年が1体増える', async () => {
    const b = await base();
    // R01 が出る週を探す
    for (let y = 2; y <= 30; y++) {
      for (const w of [9, 10, 11, 12, 17, 18, 19, 20, 38, 39, 40, 41]) {
        const s = at(b, dayOf(y, w));
        const ev = nextGameEvent(s, masters);
        if (ev?.id !== 'R01') continue;
        const juv = s.monsters.filter((m) => m.lifeStage === 0).length;
        const r = resolveGameEvent(s, masters, ev, 'adopt');
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.snapshot.monsters.filter((m) => m.lifeStage === 0).length).toBe(juv + 1);
        return;
      }
    }
    throw new Error('迷子のモンスターが一度も出ませんでした');
  });

  it('デバッグで予約したイベントは時期に関係なくすぐ出て、済ませても本来の記録に残らない', async () => {
    const b = await base();
    for (const e of GAME_EVENT_LIST) {
      // 必要な子がいない（幼年がいない等）イベントは、デバッグ画面でも押せない
      if (debugEventBlocker(at(b, dayOf(2, 33)), e.id)) continue;
      const s = requestDebugEvent(at(b, dayOf(2, 33)), e.id);
      const ev = nextGameEvent(s, masters);
      expect(ev?.id).toBe(e.id);
      expect(ev?.key).toBe(`debug:${e.id}`);
      const choice = ev!.choices.find((c) => !c.disabled && !c.pick) ?? ev!.choices[0]!;
      const opts = choice.pick === 'actives' ? { monsterIds: [s.monsters.find((m) => m.lifeStage === 1)!.monsterId] } : choice.pick ? { monsterIds: [s.monsters.find((m) => m.lifeStage === 1)!.monsterId], stat: 0 } : {};
      const r = resolveGameEvent(s, masters, ev!, choice.id, opts);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.snapshot.progress.debugEvent).toBeUndefined();
      expect((r.snapshot.progress.eventLog ?? []).length).toBe((s.progress.eventLog ?? []).length);
    }
  });
});
