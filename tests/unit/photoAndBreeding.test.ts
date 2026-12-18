import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  breedMonsters,
  computeConstitutionDistributionPct,
  previewBreedingPair,
  type BreedingMasters
} from '../../src/core/genetics/breedingService.ts';
import {
  build5GenAncestorSlots,
  checkForbiddenRelationship,
  detectInbreedingCrosses,
  evaluatePairNicks,
  evaluateRareSpeciesRecipes,
  monsterToPedigreeEntry,
  resolvePaternalLineage,
  type PedigreeEntry
} from '../../src/core/genetics/pedigreeService.ts';
import { generateSyntheticPedigree } from '../../src/core/genetics/syntheticPedigree.ts';
import { parseNicksCsv } from '../../src/core/master/masterValidator.ts';
import { sha256Hex } from '../../src/core/photo/hashUtils.ts';
import { analyzeRgbaPixels } from '../../src/core/photo/photoAnalyzerCore.ts';
import { generateMonsterFromPhoto } from '../../src/core/photo/photoMonsterGenerator.ts';
import { Mulberry32Rng } from '../../src/core/rng/seededRng.ts';

const PUBLIC_MASTER = path.resolve('public/master');

function loadMasters(): BreedingMasters {
  const species = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'species.json'), 'utf8')).species;
  const attributes = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'attributes.json'), 'utf8')).attributes;
  const nicksMatrix = parseNicksCsv(
    fs.readFileSync(path.join(PUBLIC_MASTER, 'imamon_nicks_balanced.csv'), 'utf8')
  );
  const speciesDefaults = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/species_defaults.json'), 'utf8')
  ).speciesDefaults;
  const speciesLayouts = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/face_layouts.json'), 'utf8')
  ).speciesLayouts;
  const commonParts = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/common_parts.json'), 'utf8')
  ).parts;
  const partCompatibility = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/part_compatibility.json'), 'utf8')
  );
  return {
    species,
    attributes,
    nicksMatrix,
    speciesDefaults,
    speciesLayouts,
    commonParts,
    partCompatibility
  };
}

describe('Photo Hash, Color Analysis & Initial Monster Generation (TST-U01)', () => {
  const masters = loadMasters();

  it('matches Node crypto SHA-256 and changes digest on 1-byte mutation', () => {
    const dataA = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90]);
    const dataB = new Uint8Array([10, 20, 30, 40, 51, 60, 70, 80, 90]);
    const expectedA = crypto.createHash('sha256').update(dataA).digest('hex');

    expect(sha256Hex(dataA)).toBe(expectedA);
    expect(sha256Hex(dataA)).not.toBe(sha256Hex(dataB));
  });

  it('maps dominant pixel colors to attributes and reproduces 100% identical appearance across timestamps', () => {
    const rgbaBlue = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 256; i++) {
      rgbaBlue[i * 4] = 20;
      rgbaBlue[i * 4 + 1] = 120;
      rgbaBlue[i * 4 + 2] = 240;
      rgbaBlue[i * 4 + 3] = 255;
    }
    const { color, impression } = analyzeRgbaPixels(rgbaBlue, 16, 16);
    expect(color.recommendedColoredAttrId).toBe(1); // 水

    const analysis = {
      photoHashHex: sha256Hex(rgbaBlue),
      byteLength: rgbaBlue.byteLength,
      color,
      impression
    };

    const birthA = generateMonsterFromPhoto({
      analysis,
      context: {
        worldId: 'w1',
        centerId: 'c1',
        monsterId: 'm-1',
        name: 'A',
        birthDay: 0,
        birthUtcMs: 1700000000000
      },
      masters
    });
    const birthASameAll = generateMonsterFromPhoto({
      analysis,
      context: {
        worldId: 'w1',
        centerId: 'c1',
        monsterId: 'm-1',
        name: 'A',
        birthDay: 0,
        birthUtcMs: 1700000000000
      },
      masters
    });
    const birthBDiffTime = generateMonsterFromPhoto({
      analysis,
      context: {
        worldId: 'w1',
        centerId: 'c1',
        monsterId: 'm-2',
        name: 'B',
        birthDay: 1,
        birthUtcMs: 1700000999999
      },
      masters
    });

    // 全入力同一なら完全一致
    expect(birthA.monster).toEqual(birthASameAll.monster);
    // 時刻・IDが異なっても外見・種族・属性は100%一致
    expect(birthA.monster.speciesId).toBe(birthBDiffTime.monster.speciesId);
    expect(birthA.monster.attrId).toBe(birthBDiffTime.monster.attrId);
    expect(birthA.monster.appearance).toEqual(birthBDiffTime.monster.appearance);
    // 非外見個体特性は派生ハッシュにより変化
    expect(birthA.monster.potentialStats).not.toEqual(birthBDiffTime.monster.potentialStats);
  });
});

describe('5-Gen Pedigree, Lineage, Nicks, Inbreeding & Rare Recipes (TST-U03..U05)', () => {
  const masters = loadMasters();

  it('resolves paternal 5-gen lineage 5:4:3:3:3 with closest-generation tie-breaker (§5.5: 鳥2+ゴーレム3=9対9→鳥系)', () => {
    const mk = (id: string, spId: string, sireId: string | null): PedigreeEntry => ({
      monsterId: id,
      name: id,
      sireId,
      damId: null,
      speciesId: spId,
      speciesNumId: parseInt(spId, 10),
      attrId: 0,
      lineageId: parseInt(spId, 10),
      potentialStats: [600, 600, 600, 600, 600, 600, 600, 600],
      growthParams: [24, 12, 60, 60, 1],
      stability: 3,
      constitution: 2,
      factorMask32: 0
    });

    const g5 = mk('g5', '06', null); // ゴーレム (3pt)
    const g4 = mk('g4', '06', 'g5'); // ゴーレム (3pt)
    const g3 = mk('g3', '06', 'g4'); // ゴーレム (3pt) => 計9pt
    const g2 = mk('g2', '01', 'g3'); // 鳥 (4pt)
    const g1 = mk('g1', '01', 'g2'); // 鳥 (5pt) => 計9pt（近い世代優先で鳥系=1）
    const dam = mk('dam', '02', null);

    const map = new Map([g5, g4, g3, g2, g1, dam].map((e) => [e.monsterId, e]));
    const slots = build5GenAncestorSlots('g1', 'dam', (id) => map.get(id));
    const res = resolvePaternalLineage(slots, 0);
    expect(res.pointsBySpecies[1]).toBe(9);
    expect(res.pointsBySpecies[6]).toBe(9);
    expect(res.lineageId).toBe(1); // 鳥系
  });

  it('evaluates single, double (with unordered duplicate check), and reverse nicks (§5.6, §6.3.18)', () => {
    // 怪獣系(0) × 鳥系(1) = 正, サル系(3) × 犬系(4) = 正 -> ダブルニックス
    const dbl = evaluatePairNicks({
      fatherLineageId: 0,
      motherLineageId: 1,
      paternalGrandfatherLineageId: 3,
      maternalGrandfatherLineageId: 4,
      nicksMatrix: masters.nicksMatrix
    });
    expect(dbl.category).toBe('double');

    // 祖父同士が 鳥系(1)×怪獣系(0) で父母の組と順不同同一 -> シングル止まり
    const dupPair = evaluatePairNicks({
      fatherLineageId: 0,
      motherLineageId: 1,
      paternalGrandfatherLineageId: 1,
      maternalGrandfatherLineageId: 0,
      nicksMatrix: masters.nicksMatrix
    });
    expect(dupPair.category).toBe('single');

    // 怪獣系(0) × ゴーレム系(6) = 逆ニックス
    const rev = evaluatePairNicks({
      fatherLineageId: 0,
      motherLineageId: 6,
      paternalGrandfatherLineageId: 3,
      maternalGrandfatherLineageId: 4,
      nicksMatrix: masters.nicksMatrix
    });
    expect(rev.category).toBe('reverse');
  });

  it('forbids 1x2 and 1x3 direct lineage while permitting 2x2 siblings & deduplicating shared ancestor subtrees (§5.4)', () => {
    const rgba = new Uint8Array(64).fill(200);
    const { color, impression } = analyzeRgbaPixels(rgba, 4, 4);
    const analysis = { photoHashHex: sha256Hex(rgba), byteLength: 64, color, impression };

    const grandSire = {
      ...generateMonsterFromPhoto({
        analysis,
        context: { worldId: 'w', centerId: 'c', monsterId: 'gs', name: 'GS', birthDay: 0, birthUtcMs: 1 },
        masters
      }).monster,
      sex: 0 as const
    };
    const grandDam = {
      ...generateMonsterFromPhoto({
        analysis,
        context: { worldId: 'w', centerId: 'c', monsterId: 'gd', name: 'GD', birthDay: 0, birthUtcMs: 2 },
        masters
      }).monster,
      sex: 1 as const
    };

    const map = new Map<string, PedigreeEntry>([
      ['gs', monsterToPedigreeEntry(grandSire)],
      ['gd', monsterToPedigreeEntry(grandDam)]
    ]);
    const lookup = (id: string) => map.get(id);

    const bro = {
      ...breedMonsters({
        father: grandSire,
        mother: grandDam,
        childContext: { worldId: 'w', centerId: 'c', monsterId: 'bro', name: 'Bro', birthDay: 1, birthUtcMs: 3 },
        lookup,
        masters,
        rng: new Mulberry32Rng(10)
      }).child,
      sex: 0 as const
    };
    const sis = {
      ...breedMonsters({
        father: grandSire,
        mother: grandDam,
        childContext: { worldId: 'w', centerId: 'c', monsterId: 'sis', name: 'Sis', birthDay: 1, birthUtcMs: 4 },
        lookup,
        masters,
        rng: new Mulberry32Rng(20)
      }).child,
      sex: 1 as const
    };
    map.set('bro', monsterToPedigreeEntry(bro));
    map.set('sis', monsterToPedigreeEntry(sis));

    // 1x2 親子は禁止
    expect(checkForbiddenRelationship('gs', 'sis', lookup).forbidden).toBe(true);
    // 2x2 兄弟は許可（近交係数 25% = 0.25）
    expect(checkForbiddenRelationship('bro', 'sis', lookup).forbidden).toBe(false);
    const slots2x2 = build5GenAncestorSlots('bro', 'sis', lookup);
    const inb2x2 = detectInbreedingCrosses(slots2x2);
    expect(inb2x2.totalCoi).toBeCloseTo(0.25, 4);
    expect(inb2x2.tableRank).toBe(8);

    // 2x2 兄弟では非常に健康(index 4)・健康(index 3)の基本確率0%が親体質補正後も0%のまま維持される
    const probs = computeConstitutionDistributionPct(8, 4, 4);
    expect(probs[4]).toBe(0);
    expect(probs[3]).toBe(0);
  });

  it('satisfies and triggers rare species recipe (機獣 2代: 機械×犬) and clamps potential within 70%..130% (§3.4, §6.3.17 B)', () => {
    const rgba = new Uint8Array(64).fill(128);
    const { color, impression } = analyzeRgbaPixels(rgba, 4, 4);
    const analysis = { photoHashHex: sha256Hex(rgba), byteLength: 64, color, impression };
    const mkFounder = (id: string, spId: string, sex: 0 | 1) => {
      const m = generateMonsterFromPhoto({
        analysis,
        context: { worldId: 'w', centerId: 'c', monsterId: id, name: id, birthDay: 0, birthUtcMs: id.length },
        masters
      }).monster;
      return { ...m, sex, speciesId: spId, lineageId: parseInt(spId, 10) };
    };

    const patGf = mkFounder('pgf', '12', 0); // 機械
    const patGm = mkFounder('pgm', '02', 1);
    const matGf = mkFounder('mgf', '04', 0); // 犬
    const matGm = mkFounder('mgm', '05', 1);

    const map = new Map<string, PedigreeEntry>(
      [patGf, patGm, matGf, matGm].map((m) => [m.monsterId, monsterToPedigreeEntry(m)])
    );
    const lookup = (id: string) => map.get(id);

    const sire = {
      ...breedMonsters({
        father: patGf,
        mother: patGm,
        childContext: { worldId: 'w', centerId: 'c', monsterId: 'sire', name: 'Sire', birthDay: 1, birthUtcMs: 10 },
        lookup,
        masters,
        rng: new Mulberry32Rng(1)
      }).child,
      sex: 0 as const
    };
    const dam = {
      ...breedMonsters({
        father: matGf,
        mother: matGm,
        childContext: { worldId: 'w', centerId: 'c', monsterId: 'dam', name: 'Dam', birthDay: 1, birthUtcMs: 11 },
        lookup,
        masters,
        rng: new Mulberry32Rng(2)
      }).child,
      sex: 1 as const
    };
    map.set('sire', monsterToPedigreeEntry(sire));
    map.set('dam', monsterToPedigreeEntry(dam));

    const preview = previewBreedingPair({ father: sire, mother: dam, lookup, masters });
    const kijuu = preview.rareRecipes.find((r) => r.speciesId === '21');
    expect(kijuu?.satisfied).toBe(true);

    const bred = breedMonsters({
      father: sire,
      mother: dam,
      childContext: { worldId: 'w', centerId: 'c', monsterId: 'kijuu-child', name: 'Kijuu', birthDay: 2, birthUtcMs: 12 },
      lookup,
      masters,
      rng: new Mulberry32Rng(99),
      options: { forceRareRecipe: true, mutationMode: 'off' }
    });
    expect(bred.child.speciesId).toBe('21'); // 機獣

    const spDef = masters.species.find((s) => s.id === '21')!;
    for (let k = 0; k < 8; k++) {
      const baseB = spDef.tendency[k]! * 200;
      expect(bred.child.potentialStats[k]!).toBeGreaterThanOrEqual(baseB * 0.7 - 0.01);
      expect(bred.child.potentialStats[k]!).toBeLessThanOrEqual(baseB * 1.3 + 0.01);
    }
  });
});

describe('プロトは写真でしか生まれない（DEC-20261218-04）', () => {
  const masters = loadMasters();
  it('プロトどうしの配合でもプロトは生まれず、種族の継承確率にも出ない', () => {
    const rgba = new Uint8Array(64).fill(90);
    const { color, impression } = analyzeRgbaPixels(rgba, 4, 4);
    const analysis = { photoHashHex: sha256Hex(rgba), byteLength: 64, color, impression };
    const mk = (id: string, sex: 0 | 1) => ({
      ...generateMonsterFromPhoto({
        analysis,
        context: { worldId: 'w', centerId: 'c', monsterId: id, name: id, birthDay: 0, birthUtcMs: id.length },
        masters,
        options: { forceProto: true }
      }).monster,
      sex
    });
    const father = mk('pf', 0);
    const mother = mk('pmm', 1);
    expect(father.speciesId).toBe('24');
    const map = new Map<string, PedigreeEntry>([father, mother].map((m) => [m.monsterId, monsterToPedigreeEntry(m)]));
    const lookup = (id: string) => map.get(id);
    const preview = previewBreedingPair({ father, mother, lookup, masters });
    expect(preview.speciesInheritanceProbs.some((p) => p.speciesId === '24')).toBe(false);
    for (let i = 0; i < 30; i++) {
      const bred = breedMonsters({
        father,
        mother,
        childContext: { worldId: 'w', centerId: 'c', monsterId: `c${i}`, name: 'C', birthDay: 1, birthUtcMs: 100 + i },
        lookup,
        masters,
        rng: new Mulberry32Rng(i + 1)
      });
      expect(bred.child.speciesId).not.toBe('24');
    }
  });
});

describe('Synthetic 5-Gen Pedigree Generation for Founders', () => {
  const masters = loadMasters();

  it('fills 62 ancestor slots coherently (lineage, factors, rare recipe, and inbreeding options)', () => {
    const rgba = new Uint8Array(64).fill(160);
    const { color, impression } = analyzeRgbaPixels(rgba, 4, 4);
    const analysis = { photoHashHex: sha256Hex(rgba), byteLength: 64, color, impression };
    const base = generateMonsterFromPhoto({
      analysis,
      context: { worldId: 'w', centerId: 'c', monsterId: 'f1', name: '初代テスト', birthDay: 0, birthUtcMs: 12345 },
      masters
    }).monster;
    const founderWithFactor = { ...base, factorMask32: (base.factorMask32 | 0b101) >>> 0 };

    // 1. アウトブリード5代血統
    const outRes = generateSyntheticPedigree({
      founder: founderWithFactor,
      speciesList: masters.species,
      seed: 42,
      inbreeding: 'none'
    });
    expect(outRes.ancestors.length).toBe(62);
    expect(outRes.founder.sireId).toBeTruthy();
    expect(outRes.founder.damId).toBeTruthy();

    const outMap = new Map(outRes.ancestors.map((a) => [a.monsterId, a]));
    outMap.set(outRes.founder.monsterId, monsterToPedigreeEntry(outRes.founder));
    const outSlots = build5GenAncestorSlots(outRes.founder.sireId, outRes.founder.damId, (id) => outMap.get(id));
    expect(outSlots.every((s) => s.entry !== null)).toBe(true);
    expect(resolvePaternalLineage(outSlots, parseInt(outRes.founder.speciesId, 10)).lineageId).toBe(
      outRes.founder.lineageId
    );
    expect(detectInbreedingCrosses(outSlots).isOutbreed).toBe(true);

    // 本人が持つ因子(bit0, bit2)が近い世代（1〜3代）に存在する
    const nearSlots = outSlots.filter((s) => s.generation <= 3);
    expect(nearSlots.some((s) => (s.entry!.factorMask32 & 1) !== 0)).toBe(true);
    expect(nearSlots.some((s) => (s.entry!.factorMask32 & 4) !== 0)).toBe(true);

    // 2. インブリード含む5代血統（直系禁止には該当しない）
    const inbRes = generateSyntheticPedigree({
      founder: founderWithFactor,
      speciesList: masters.species,
      seed: 42,
      inbreeding: 'moderate'
    });
    const inbMap = new Map(inbRes.ancestors.map((a) => [a.monsterId, a]));
    inbMap.set(inbRes.founder.monsterId, monsterToPedigreeEntry(inbRes.founder));
    const inbSlots = build5GenAncestorSlots(inbRes.founder.sireId, inbRes.founder.damId, (id) => inbMap.get(id));
    expect(detectInbreedingCrosses(inbSlots).isOutbreed).toBe(false);

    // 3. 希少種（機獣 '21'）に適用するとレシピ成立条件を満たす祖先が配置される
    const kijuuFounder = { ...founderWithFactor, speciesId: '21' };
    const rareRes = generateSyntheticPedigree({
      founder: kijuuFounder,
      speciesList: masters.species,
      seed: 99,
      inbreeding: 'none'
    });
    const rareMap = new Map(rareRes.ancestors.map((a) => [a.monsterId, a]));
    const rareSlots = build5GenAncestorSlots(rareRes.founder.sireId, rareRes.founder.damId, (id) => rareMap.get(id));
    const recipes = evaluateRareSpeciesRecipes(rareSlots);
    expect(recipes.find((r) => r.speciesId === '21')?.satisfied).toBe(true);
  });
});
