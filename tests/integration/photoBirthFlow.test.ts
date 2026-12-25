import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { advanceDayAndSave, startNewGame } from '../../src/app/gameSession.ts';
import {
  JUVENILE_SLOT_MAX,
  MAIN_PHOTO_BIRTH_OPTIONS,
  MONSTER_NAME_MAX,
  countJuveniles,
  createPhotoBirthCandidate,
  hasFreeJuvenileSlot,
  isRareBirth,
  registerPhotoBirth,
  suggestMonsterName,
  validateMonsterName
} from '../../src/app/photoBirth.ts';
import { build5GenAncestorSlots } from '../../src/core/genetics/pedigreeService.ts';
import { sha256Hex } from '../../src/core/photo/hashUtils.ts';
import { analyzeRgbaPixels, type PhotoAnalysisResult } from '../../src/core/photo/photoAnalyzerCore.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import type { RegionsDistrictsMaster } from '../../src/core/types/master.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';
import { ancestorNameFor } from '../../src/core/game/names.ts';
import {
  exportWorldBackupJson,
  importWorldBackupJson,
  loadWorldSnapshot
} from '../../src/infra/db/worldRepository.ts';

const PUBLIC = path.resolve('public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));
const regions = readJson('master/regions_districts.json') as RegionsDistrictsMaster;
const masters: PhotoMonsterMasters = {
  species: readJson('master/species.json').species,
  attributes: readJson('master/attributes.json').attributes,
  speciesDefaults: readJson('master/appearance/species_defaults.json').speciesDefaults,
  speciesLayouts: readJson('master/appearance/face_layouts.json').speciesLayouts,
  commonParts: readJson('master/appearance/common_parts.json').parts,
  partCompatibility: readJson('master/appearance/part_compatibility.json')
};
const bodies = readJson('master/appearance/assets.json').bodies as { speciesId: string; element: string }[];

function newDb() {
  return new ImamonDatabase(`imamon_s04_${Date.now()}_${Math.random().toString(36).slice(2)}`);
}

/** 単色の「写真」を作って解析する（ブラウザの代わりに純粋関数で解析） */
function fakePhoto(r: number, g: number, b: number, salt: string): PhotoAnalysisResult {
  const w = 16;
  const h = 16;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  const bytes = new TextEncoder().encode(`${salt}:${r},${g},${b}`);
  const { color, impression } = analyzeRgbaPixels(rgba, w, h);
  return { photoHashHex: sha256Hex(bytes), byteLength: bytes.length, color, impression };
}

async function newWorld(db: ImamonDatabase) {
  return startNewGame({
    db,
    regions,
    input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' },
    seed: 20261212
  });
}

describe('S04 写真誕生：誕生候補の生成', () => {
  it('本編ルール（7属性・プロト1/256・ずれ幅standard・種族適合パーツ）で生成する', () => {
    expect(MAIN_PHOTO_BIRTH_OPTIONS).toMatchObject({
      allowNeutralAttribute: false,
      enableProto1In256: true,
      deviationPreset: 'standard',
      partSelectionMode: 'compatible'
    });
  });

  it('同じ写真なら外見・種族・属性は同じで、能力などの個体差は誕生ごとに変わる', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const photo = fakePhoto(230, 50, 40, 'same-photo');
    const a = createPhotoBirthCandidate({ analysis: photo, snapshot: world, masters, birthUtcMs: 1_000 });
    const b = createPhotoBirthCandidate({ analysis: photo, snapshot: world, masters, birthUtcMs: 2_000 });
    expect(a.monster.speciesId).toBe(b.monster.speciesId);
    expect(a.monster.attrId).toBe(b.monster.attrId);
    expect(a.monster.appearance).toEqual(b.monster.appearance);
    expect(a.monster.monsterId).not.toBe(b.monster.monsterId);
    expect(a.monster.potentialStats).not.toEqual(b.monster.potentialStats);
  });

  it('写真誕生は幼年・初代で、無属性は出ず、外見の画像（種族×属性のボディ）がある', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const colors: [number, number, number][] = [
      [230, 50, 40],
      [30, 140, 235],
      [40, 200, 60],
      [250, 220, 30],
      [140, 100, 60],
      [250, 250, 240],
      [30, 20, 50],
      [128, 128, 128]
    ];
    for (let i = 0; i < 40; i++) {
      const [r, g, b] = colors[i % colors.length]!;
      const c = createPhotoBirthCandidate({
        analysis: fakePhoto(r, g, b, `photo-${i}`),
        snapshot: world,
        masters,
        birthUtcMs: 10_000 + i
      });
      const m = c.monster;
      expect(m.lifeStage).toBe(0);
      expect(m.generation).toBe(1);
      expect(m.birthDay).toBe(world.meta.currentDay);
      expect(m.centerId).toBe(world.playerCenter.centerId);
      expect(m.attrId).toBeGreaterThanOrEqual(0);
      expect(m.attrId).toBeLessThanOrEqual(6);
      const sp = parseInt(m.speciesId, 10);
      expect(sp <= 17 || sp === 24, m.speciesId).toBe(true);
      expect(
        bodies.some((bd) => bd.speciesId === m.appearance.speciesId && bd.element === m.appearance.element),
        `${m.appearance.speciesId}/${m.appearance.element}`
      ).toBe(true);
      // 仮の名前は種族名
      expect(m.name).toBe(masters.species.find((s) => s.id === m.speciesId)!.name);
    }
  });

  it('擬似5代血統（62枠）が付き、父母は候補の sireId / damId でたどれる', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const c = createPhotoBirthCandidate({ analysis: fakePhoto(30, 140, 235, 'ped'), snapshot: world, masters });
    expect(c.ancestors).toHaveLength(62);
    const byId = new Map(c.ancestors.map((a) => [a.monsterId, a]));
    expect(byId.get(c.monster.sireId!)).toBeDefined();
    expect(byId.get(c.monster.damId!)).toBeDefined();
    const slots = build5GenAncestorSlots(c.monster.sireId, c.monster.damId, (id) => byId.get(id));
    expect(slots.filter((s) => s.entry).length).toBe(62);
  });
});

describe('S04 写真誕生：レア判定', () => {
  it('プロト強制のときだけレア扱い。通常の写真誕生はレアにならない', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const photo = fakePhoto(230, 50, 40, 'rare-check');
    const forced = createPhotoBirthCandidate({ analysis: photo, snapshot: world, masters, forceProto: true });
    expect(forced.isProto).toBe(true);
    expect(forced.monster.speciesId).toBe('24');
    expect(isRareBirth(forced, masters.species)).toBe(true);
    let rare = 0;
    for (let i = 0; i < 300; i++) {
      const c = createPhotoBirthCandidate({ analysis: fakePhoto(i % 255, 90, 40, `n-${i}`), snapshot: world, masters });
      if (isRareBirth(c, masters.species)) rare++;
    }
    expect(rare).toBeLessThanOrEqual(8); // 1/256 なので300回で多くても数回
  });
});

describe('S04 写真誕生：名前', () => {
  it('空欄と長すぎる名前は登録できない', () => {
    expect(validateMonsterName('   ')).not.toBeNull();
    expect(validateMonsterName('あ'.repeat(MONSTER_NAME_MAX + 1))).not.toBeNull();
    expect(validateMonsterName('あ'.repeat(MONSTER_NAME_MAX))).toBeNull();
    expect(validateMonsterName(' ボルケン ')).toBeNull();
  });

  it('「おまかせ」の名前は登録できる長さのカタカナ', () => {
    for (let seed = 1; seed < 200; seed++) {
      const n = suggestMonsterName(seed);
      expect(validateMonsterName(n), n).toBeNull();
      expect(n).toMatch(/^[ァ-ヶー]+$/);
    }
  });
});

describe('S04 → S03：幼年枠への登録と保存', () => {
  it('登録すると幼年枠に入って保存され、読み直しても個体と擬似血統が残る。日付は進まない', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const c = createPhotoBirthCandidate({ analysis: fakePhoto(230, 50, 40, 'reg'), snapshot: world, masters });
    const saved = await registerPhotoBirth({ db, snapshot: world, candidate: c, name: ' ボルケン ', masters });

    expect(countJuveniles(saved)).toBe(1);
    expect(saved.meta.currentDay).toBe(world.meta.currentDay);
    expect(saved.meta.playerMil).toBe(world.meta.playerMil);
    const m = saved.monsters[0]!;
    expect(m.name).toBe('ボルケン');
    expect(m.appearance).toEqual(c.monster.appearance);
    expect(m.potentialStats).toEqual(c.monster.potentialStats);
    // 確定名で作り直しても血統の中身（ID・種族・属性）は同じ
    expect(saved.pedigreeAncestors!.map((a) => [a.monsterId, a.speciesId, a.attrId])).toEqual(
      c.ancestors.map((a) => [a.monsterId, a.speciesId, a.attrId])
    );
    // 祖先の名前は「〇〇の父」ではなく、祖先の ID から作る架空の名前（2026-12-20）
    expect(saved.pedigreeAncestors![0]!.name).toBe(ancestorNameFor(saved.pedigreeAncestors![0]!.monsterId));
    expect(saved.pedigreeAncestors![0]!.name).not.toMatch(/の[父母]+$/);

    const loaded = await loadWorldSnapshot(db, world.meta.worldId);
    expect(loaded?.recoveredFromBackup).toBe(false);
    expect(loaded?.snapshot.monsters.map((x) => x.name)).toEqual(['ボルケン']);
    expect(loaded?.snapshot.pedigreeAncestors).toHaveLength(62);

    // 日送りしても個体と血統は残る
    const out = await advanceDayAndSave({ db, snapshot: loaded!.snapshot, dayAuthority: new LocalDayAdvanceAuthority() });
    expect(out.applied).toBe(true);
    const reloaded = await loadWorldSnapshot(db, world.meta.worldId);
    expect(reloaded?.snapshot.monsters).toHaveLength(1);
    expect(reloaded?.snapshot.pedigreeAncestors).toHaveLength(62);
  });

  it('幼年枠は3体まで。4体目は登録できない', async () => {
    const db = newDb();
    let world = await newWorld(db);
    for (let i = 0; i < JUVENILE_SLOT_MAX; i++) {
      expect(hasFreeJuvenileSlot(world)).toBe(true);
      const c = createPhotoBirthCandidate({
        analysis: fakePhoto(40 * i, 120, 200, `slot-${i}`),
        snapshot: world,
        masters,
        birthUtcMs: 5_000 + i
      });
      world = await registerPhotoBirth({ db, snapshot: world, candidate: c, name: `イマモ${i}`, masters });
    }
    expect(countJuveniles(world)).toBe(3);
    expect(hasFreeJuvenileSlot(world)).toBe(false);
    const extra = createPhotoBirthCandidate({ analysis: fakePhoto(1, 2, 3, 'extra'), snapshot: world, masters });
    await expect(
      registerPhotoBirth({ db, snapshot: world, candidate: extra, name: 'あふれ', masters })
    ).rejects.toThrow(/幼年枠がいっぱい/);
    const loaded = await loadWorldSnapshot(db, world.meta.worldId);
    expect(loaded?.snapshot.monsters).toHaveLength(3);
    expect(loaded?.snapshot.pedigreeAncestors).toHaveLength(62 * 3);
  });

  it('同じ候補を二重に登録しない', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const c = createPhotoBirthCandidate({ analysis: fakePhoto(9, 9, 9, 'dup'), snapshot: world, masters });
    const saved = await registerPhotoBirth({ db, snapshot: world, candidate: c, name: 'ダブル', masters });
    await expect(registerPhotoBirth({ db, snapshot: saved, candidate: c, name: 'ダブル', masters })).rejects.toThrow();
  });

  it('擬似血統のないセーブ（旧セーブ）はこれまでどおり読み込める', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const loaded = await loadWorldSnapshot(db, world.meta.worldId);
    expect(loaded?.recoveredFromBackup).toBe(false);
    expect(loaded?.snapshot.pedigreeAncestors).toBeUndefined();
  });

  it('バックアップJSONの書き出し・読み込みで擬似血統も引き継がれる', async () => {
    const db = newDb();
    const world = await newWorld(db);
    const c = createPhotoBirthCandidate({ analysis: fakePhoto(200, 30, 200, 'bk'), snapshot: world, masters });
    await registerPhotoBirth({ db, snapshot: world, candidate: c, name: 'バック', masters });
    const json = await exportWorldBackupJson(db, world.meta.worldId);
    const imported = await importWorldBackupJson(db, json, true);
    expect(imported.monsters).toHaveLength(1);
    expect(imported.pedigreeAncestors).toHaveLength(62);
    const loaded = await loadWorldSnapshot(db, imported.meta.worldId);
    expect(loaded?.snapshot.pedigreeAncestors).toHaveLength(62);
  });
});
