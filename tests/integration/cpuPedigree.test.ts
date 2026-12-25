import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { damOptions, executeBreeding, pedigreeLookup, sireOptions } from '../../src/app/breeding.ts';
import { startNewGame } from '../../src/app/gameSession.ts';
import { ensureProgress, type GameMasters, type Snap } from '../../src/core/game/dayProcessor.ts';
import { build5GenAncestorSlots } from '../../src/core/genetics/pedigreeService.ts';
import { parseNicksCsv } from '../../src/core/master/masterValidator.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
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
const bm = { ...photoMasters, nicksMatrix: parseNicksCsv(fs.readFileSync(path.join(PUBLIC, 'master/imamon_nicks_balanced.csv'), 'utf8')) };

describe('CPU の種牡の血統（2026-12-20）', () => {
  it('他牧場の父には5代血統があり、毎回同じ。種付けした子の血統にも入る', async () => {
    const db = new ImamonDatabase(`imamon_cp_${Date.now()}`);
    const w = await startNewGame({ db, regions: masters.regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 7, startDay: 12 * 7 });
    const s0 = ensureProgress(w, masters);
    const sires = sireOptions(s0, bm, (id) => id).filter((x) => x.external);
    expect(sires.length).toBeGreaterThan(0);
    const sire = sires[0]!;
    expect(sire.monster.sireId).not.toBeNull();
    const slots = build5GenAncestorSlots(sire.monster.sireId, sire.monster.damId, pedigreeLookup(s0, [], sire.ancestors));
    expect(slots.filter((x) => x.entry).length).toBe(62);
    // 毎回同じ血統
    const again = sireOptions(s0, bm, (id) => id).find((x) => x.key === sire.key)!;
    expect(again.monster.sireId).toBe(sire.monster.sireId);
    expect(again.ancestors.map((a) => a.name)).toEqual(sire.ancestors.map((a) => a.name));
    // 自牧場のメスに種付けすると、子の父方の祖先も分かる
    // 自牧場の繁殖メスを1体用意する（CPU のメスを自牧場の子として借りる）
    const cpuDam = s0.progress.cpu.find((c) => c.sex === 1)!;
    const damMon = { ...sireOptions(s0, bm, (id) => id)[0]!.monster, monsterId: 'dam-1', name: 'ハハ', sex: 1 as const, lifeStage: 2 as const, sireId: null, damId: null, speciesId: cpuDam.speciesId, birthDay: s0.meta.currentDay - 900, lastBredDay: null };
    const rich: Snap = { ...s0, monsters: [damMon], meta: { ...s0.meta, playerMil: 10_000_000 } };
    const dam = damOptions(rich)[0]!.monster;
    const r = executeBreeding(rich, sire, dam, bm, 'コドモ', 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const child = r.child;
    const cs = build5GenAncestorSlots(child.sireId, child.damId, pedigreeLookup(r.snapshot));
    expect(cs.find((x) => x.slotIndex === 2)?.entry?.monsterId).toBe(sire.monster.sireId);
  }, 60000);
});
