import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseNicksCsv } from '../../src/core/master/masterValidator.ts';
import { sha256Hex } from '../../src/core/photo/hashUtils.ts';
import { analyzeRgbaPixels } from '../../src/core/photo/photoAnalyzerCore.ts';
import {
  generateMonsterFromPhoto,
  type PhotoMonsterMasters
} from '../../src/core/photo/photoMonsterGenerator.ts';
import { Mulberry32Rng } from '../../src/core/rng/seededRng.ts';
import { advanceOneDay } from '../../src/core/world/dayAdvanceService.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';
import {
  createNewWorld,
  DexiePedigreeResolver,
  DexieWorldRepository,
  exportWorldBackupJson,
  importWorldBackupJson,
  listWorldSummaries,
  loadWorldSnapshot,
  saveWorldSnapshot
} from '../../src/infra/db/worldRepository.ts';

const PUBLIC_MASTER = path.resolve('public/master');

function loadPhotoMasters(): PhotoMonsterMasters {
  return {
    species: JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'species.json'), 'utf8')).species,
    attributes: JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'attributes.json'), 'utf8')).attributes,
    speciesDefaults: JSON.parse(
      fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/species_defaults.json'), 'utf8')
    ).speciesDefaults,
    speciesLayouts: JSON.parse(
      fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/face_layouts.json'), 'utf8')
    ).speciesLayouts,
    commonParts: JSON.parse(
      fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/common_parts.json'), 'utf8')
    ).parts,
    partCompatibility: JSON.parse(
      fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/part_compatibility.json'), 'utf8')
    )
  };
}

describe('Phase 2 Integration: Dexie Save/Load, Backup Recovery, Slot Isolation & Day Advance (TST-I03)', () => {
  const masters = loadPhotoMasters();

  it('persists world & monster, restores identical state and rngState across reload, and enforces txId idempotency', async () => {
    const dbName = `imamon_test_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const db = new ImamonDatabase(dbName);
    const dayAuth = new LocalDayAdvanceAuthority();

    const initial = await createNewWorld({
      startDay: 0,
      db,
      slotName: 'テスト箱庭A',
      centerName: 'エドキア牧場',
      areaId: 'D13',
      districtName: 'エドキア',
      seed: 987654321
    });

    const rgba = new Uint8Array(64).fill(210);
    const { color, impression } = analyzeRgbaPixels(rgba, 4, 4);
    const mon = generateMonsterFromPhoto({
      analysis: { photoHashHex: sha256Hex(rgba), byteLength: 64, color, impression },
      context: {
        worldId: initial.meta.worldId,
        centerId: initial.playerCenter.centerId,
        monsterId: 'm-test-1',
        name: 'テスト1号',
        birthDay: 0,
        birthUtcMs: 1700000001000
      },
      masters,
      options: { allowNeutralAttribute: false }
    }).monster;

    const withMonster = await saveWorldSnapshot(db, { ...initial, monsters: [mon] }, true);

    // 1日進行
    const day1 = await advanceOneDay({
      meta: withMonster.meta,
      monsters: withMonster.monsters,
      dayAuthority: dayAuth
    });
    expect(day1.applied).toBe(true);
    expect(day1.nextMeta.currentDay).toBe(1);

    // 同一日（currentDay=0→1）の重複実行は txId 冪等性により拒否される（中断・再試行シミュレート）
    const dupDay1 = await advanceOneDay({
      meta: withMonster.meta,
      monsters: withMonster.monsters,
      dayAuthority: dayAuth
    });
    expect(dupDay1.applied).toBe(false);

    const savedDay1 = await saveWorldSnapshot(
      db,
      {
        ...withMonster,
        meta: day1.nextMeta,
        monsters: day1.nextMonsters
      },
      true
    );

    // DB再インスタンス化（ブラウザリロード相当）で完全一致復元
    db.close();
    const dbReloaded = new ImamonDatabase(dbName);
    const loaded = await loadWorldSnapshot(dbReloaded, initial.meta.worldId);
    expect(loaded).not.toBeNull();
    expect(loaded!.recoveredFromBackup).toBe(false);
    expect(loaded!.snapshot.meta.currentDay).toBe(1);
    expect(loaded!.snapshot.meta.rngState).toBe(savedDay1.meta.rngState);
    expect(loaded!.snapshot.monsters[0]!.appearance).toEqual(mon.appearance);

    // 復元された rngState から次の乱数が一致すること
    const rngExpected = new Mulberry32Rng(savedDay1.meta.rngState);
    const rngRestored = new Mulberry32Rng(loaded!.snapshot.meta.rngState);
    expect(rngRestored.nextFloat()).toBe(rngExpected.nextFloat());

    await dbReloaded.delete();
  });

  it('recovers automatically from l_save_backups when primary world data is corrupted', async () => {
    const dbName = `imamon_corrupt_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const db = new ImamonDatabase(dbName);

    const world = await createNewWorld({
      db,
      slotName: '破損復旧テスト',
      centerName: 'ナニヴァ牧場',
      areaId: 'D27',
      districtName: 'ナニヴァ',
      seed: 12345
    });

    // 主テーブルの所持金をチェックサム未更新のまま不正書き換え（破損状態をシミュレート）
    await db.p_worlds.update(world.meta.worldId, { playerMil: 999999999 });

    const recovered = await loadWorldSnapshot(db, world.meta.worldId);
    expect(recovered).not.toBeNull();
    expect(recovered!.recoveredFromBackup).toBe(true);
    expect(recovered!.snapshot.meta.playerMil).toBe(150000);

    await db.delete();
  });

  it('isolates multiple save slots (worldId) and supports JSON export/import & archive Float32 pedigree', async () => {
    const dbName = `imamon_multi_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const db = new ImamonDatabase(dbName);

    const w1 = await createNewWorld({
      db,
      slotName: 'スロット1',
      centerName: 'エゾリア牧場',
      areaId: 'D01',
      districtName: 'エゾリア',
      seed: 111
    });
    const w2 = await createNewWorld({
      db,
      slotName: 'スロット2',
      centerName: 'リュシール牧場',
      areaId: 'D47',
      districtName: 'リュシール',
      seed: 222
    });

    const summaries = await listWorldSummaries(db);
    expect(summaries.length).toBe(2);

    const exportedJson = await exportWorldBackupJson(db, w1.meta.worldId);
    const imported = await importWorldBackupJson(db, exportedJson, true);
    expect(imported.meta.worldId).not.toBe(w1.meta.worldId);
    expect(imported.meta.worldId).not.toBe(w2.meta.worldId);
    expect((await listWorldSummaries(db)).length).toBe(3);

    // アーカイブ移行後も Float32 精度を保持して血統参照できること
    const rgba = new Uint8Array(64).fill(90);
    const { color, impression } = analyzeRgbaPixels(rgba, 4, 4);
    const parent = generateMonsterFromPhoto({
      analysis: { photoHashHex: sha256Hex(rgba), byteLength: 64, color, impression },
      context: {
        worldId: w2.meta.worldId,
        centerId: w2.playerCenter.centerId,
        monsterId: 'arch-p1',
        name: 'アーカイブ親',
        birthDay: 0,
        birthUtcMs: 555
      },
      masters
    }).monster;

    const repo = new DexieWorldRepository(db);
    await db.p_monsters.put(parent);
    await repo.archiveMonster(w2.meta.worldId, parent, 3500);

    const resolver = new DexiePedigreeResolver(db);
    const node = await resolver.getPedigreeNode(w2.meta.worldId, 'arch-p1');
    expect(node).not.toBeNull();
    expect(node!.isArchived).toBe(true);
    expect(node!.potentialStats).toBeInstanceOf(Float32Array);
    expect(node!.potentialStats[0]).toBeCloseTo(parent.potentialStats[0]!, 3);

    // 念のため nicks CSV 読み込みもエラーなし
    const nicks = parseNicksCsv(
      fs.readFileSync(path.join(PUBLIC_MASTER, 'imamon_nicks_balanced.csv'), 'utf8')
    );
    expect(nicks.lineages.length).toBe(25);

    await db.delete();
  });
});
