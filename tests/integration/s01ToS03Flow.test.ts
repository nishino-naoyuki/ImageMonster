import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  advanceDayAndSave,
  canDecideNewGame,
  findDistrict,
  formatHudDate,
  startNewGame,
  weekEventLabel
} from '../../src/app/gameSession.ts';
import type { CalendarMaster, RegionsDistrictsMaster } from '../../src/core/types/master.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';
import { loadWorldSnapshot } from '../../src/infra/db/worldRepository.ts';
import { S02B_REGION_SPOTS, S02C_REGION_MAPS } from '../../src/ui/layout/s02MapLayout.ts';
import { S03_FACILITY_LAYERS, facilityImage, S03_BACKGROUND } from '../../src/ui/layout/s03Layout.ts';

const PUBLIC = path.resolve('public');
const regions = JSON.parse(
  fs.readFileSync(path.join(PUBLIC, 'master/regions_districts.json'), 'utf8')
) as RegionsDistrictsMaster;
const calendar = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'master/calendar.json'), 'utf8')) as CalendarMaster;

function newDb() {
  return new ImamonDatabase(`imamon_flow_${Date.now()}_${Math.random().toString(36).slice(2)}`);
}

describe('S02 新規箱庭作成：入力条件と地図データ', () => {
  it('「これで決定！」はプレイヤー名・施設名・地区がそろったときだけ有効', () => {
    expect(canDecideNewGame(regions, {})).toBe(false);
    expect(canDecideNewGame(regions, { playerName: 'ナオ', centerName: '  ', districtId: 'D13' })).toBe(false);
    expect(canDecideNewGame(regions, { playerName: 'ナオ', centerName: 'イマモン牧場' })).toBe(false);
    expect(canDecideNewGame(regions, { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D99' })).toBe(false);
    expect(canDecideNewGame(regions, { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' })).toBe(true);
  });

  it('7地域・47地区のすべてに、全国マップの島と地域マップの地区の当たり判定がある', () => {
    expect(regions.regions).toHaveLength(7);
    const districtIds = regions.regions.flatMap((r) => r.districts.map((d) => d.id));
    expect(districtIds).toHaveLength(47);
    for (const r of regions.regions) {
      expect(S02B_REGION_SPOTS[r.id], r.id).toBeDefined();
      const map = S02C_REGION_MAPS[r.id];
      expect(map, r.id).toBeDefined();
      expect(fs.existsSync(path.join(PUBLIC, map!.image)), map!.image).toBe(true);
      expect(Object.keys(map!.districts).sort()).toEqual(r.districts.map((d) => d.id).sort());
    }
    expect(findDistrict(regions, 'D13')?.district.name).toBe('エドキア');
    expect(findDistrict(regions, 'D13')?.region.name).toBe('バンドリア');
  });
});

describe('S03 ホーム：素材', () => {
  it('下絵と、5施設×Lv1〜5 の画像がすべてある', () => {
    expect(fs.existsSync(path.join(PUBLIC, S03_BACKGROUND))).toBe(true);
    expect(S03_FACILITY_LAYERS).toHaveLength(5);
    for (const layer of S03_FACILITY_LAYERS) {
      for (let lv = 1; lv <= 5; lv++) {
        const file = facilityImage(layer.key, lv);
        expect(fs.existsSync(path.join(PUBLIC, file)), file).toBe(true);
      }
    }
  });
});

describe('S02 → S03：箱庭の作成・日送り・再開', () => {
  it('決定で箱庭を作って保存し、次の日へで1日ずつ進めて自動セーブし、読み直すと同じ日から再開できる', async () => {
    const db = newDb();
    const dayAuthority = new LocalDayAdvanceAuthority();
    const created = await startNewGame({
      db,
      regions,
      input: { playerName: ' ナオ ', centerName: 'イマモン牧場', districtId: 'D13' },
      seed: 20261211
    });
    // 1年目の4月1日から始まる
    expect(created.meta.currentDay).toBe(84);
    expect(created.playerCenter.name).toBe('イマモン牧場');
    expect(created.playerCenter.ownerName).toBe('ナオ');
    expect(created.playerCenter.areaId).toBe('D13');
    expect(created.playerCenter.districtName).toBe('エドキア');
    expect(created.facilities.trainingLv).toBe(1);
    expect(formatHudDate(created.meta.currentDay)).toBe('1年目 4月 第1週 1日目');

    let snap = created;
    const allEvents: string[] = [];
    for (let i = 0; i < 7; i++) {
      const out = await advanceDayAndSave({ db, snapshot: snap, dayAuthority, calendar });
      expect(out.applied).toBe(true);
      snap = out.snapshot;
      allEvents.push(...out.events);
    }
    expect(snap.meta.currentDay).toBe(91);
    expect(formatHudDate(91)).toBe('1年目 4月 第2週 1日目');
    expect(allEvents).toContain('第1年 4月 第2週 開始');

    // 同じ状態からの二重実行は拒否される（連打対策）
    const dup = await advanceDayAndSave({ db, snapshot: { ...snap, meta: { ...snap.meta, currentDay: 90 } }, dayAuthority });
    expect(dup.applied).toBe(false);

    db.close();
    const reopened = new ImamonDatabase(db.name);
    const loaded = await loadWorldSnapshot(reopened, created.meta.worldId);
    expect(loaded?.recoveredFromBackup).toBe(false);
    expect(loaded?.snapshot.meta.currentDay).toBe(91);
    expect(loaded?.snapshot.playerCenter.ownerName).toBe('ナオ');
    expect(loaded?.snapshot.meta.rngState).toBe(snap.meta.rngState);
  });

  it('週の初日には、カレンダーマスターにある今週の大会を出来事に出す', async () => {
    expect(weekEventLabel(calendar, 4)).toBe('月例地区大会');
    expect(weekEventLabel(calendar, 2)).toBeNull();

    const db = newDb();
    const dayAuthority = new LocalDayAdvanceAuthority();
    let snap = await startNewGame({
      db,
      regions,
      input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D01' },
      seed: 1
    });
    // 第4週の初日（21日目）の直前まで進める
    snap = { ...snap, meta: { ...snap.meta, currentDay: 20, lastTxId: `${snap.meta.worldId}:day:20` } };
    const out = await advanceDayAndSave({ db, snapshot: snap, dayAuthority, calendar });
    expect(out.dateInfo.weekOfYear).toBe(4);
    expect(out.events).toContain('今週の大会：月例地区大会');
  });
});
