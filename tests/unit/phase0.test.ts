import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  breedAppearance,
  createAppearanceSnapshot
} from '../../src/core/appearance/appearanceGenetics.ts';
import {
  parseNicksCsv,
  validateAppearanceMasters,
  validateCoreMasters,
  validateNicksMatrix
} from '../../src/core/master/masterValidator.ts';
import { Mulberry32Rng } from '../../src/core/rng/seededRng.ts';
import { toMonsterPublicView, type MonsterEntity } from '../../src/core/types/monster.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';

const PUBLIC_MASTER = path.resolve('public/master');

describe('Phase 0: Master Data & V19 Appearance Integrity', () => {
  it('validates official nicks CSV (25x25 symmetric, 6/10/8/1)', () => {
    const csv = fs.readFileSync(path.join(PUBLIC_MASTER, 'imamon_nicks_balanced.csv'), 'utf8');
    const matrix = parseNicksCsv(csv);
    expect(validateNicksMatrix(matrix)).toEqual([]);
  });

  it('validates core masters (25 species, 8 attrs, 7 regions/47 districts=2173, 50 weeks/350 days)', () => {
    const species = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'species.json'), 'utf8')).species;
    const attributes = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'attributes.json'), 'utf8')).attributes;
    const regions = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'regions_districts.json'), 'utf8'));
    const calendar = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'calendar.json'), 'utf8'));
    expect(validateCoreMasters({ species, attributes, regions, calendar })).toEqual([]);
  });

  it('validates V19 appearance masters (158 parts, 175 bodies, no attributeOverrides)', () => {
    const def = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/species_defaults.json'), 'utf8'));
    const lay = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/face_layouts.json'), 'utf8'));
    const cp = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/common_parts.json'), 'utf8'));
    const ast = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/assets.json'), 'utf8'));

    expect(Object.keys(cp.parts).length).toBe(158);
    expect(ast.bodies.length).toBe(175);
    expect(
      validateAppearanceMasters({
        speciesDefaults: def.speciesDefaults,
        speciesLayouts: lay.speciesLayouts,
        commonParts: cp.parts,
        bodies: ast.bodies,
        hasAttributeOverrides: Boolean(def.attributeOverrides)
      })
    ).toEqual([]);
  });
});

describe('Phase 0: Core RNG, Relative Appearance Genetics, DTO Isolation & Idempotency', () => {
  it('reproduces identical RNG stream after state save & restore', () => {
    const rngA = new Mulberry32Rng(123456);
    rngA.nextFloat();
    rngA.nextFloat();
    const saved = rngA.getState();

    const rngB = new Mulberry32Rng(0);
    rngB.setState(saved);

    const seqA = [rngA.nextFloat(), rngA.nextInt(1, 100), rngA.nextFloat()];
    const seqB = [rngB.nextFloat(), rngB.nextInt(1, 100), rngB.nextFloat()];
    expect(seqB).toEqual(seqA);
  });

  it('breeds cross-species appearance using relative ratios and deterministic seed', () => {
    const def = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/species_defaults.json'), 'utf8')).speciesDefaults;
    const lay = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/face_layouts.json'), 'utf8')).speciesLayouts;
    const parts = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/common_parts.json'), 'utf8')).parts;

    const fatherProf = structuredClone(def['00']);
    fatherProf.eyes.w = Math.round(fatherProf.eyes.w * 1.2 * 100) / 100; // +20%
    const motherProf = structuredClone(def['03']);
    motherProf.eyes.w = Math.round(motherProf.eyes.w * 0.9 * 100) / 100; // -10%

    const father = createAppearanceSnapshot('00', 'fire', fatherProf, def['00'], lay['00']);
    const mother = createAppearanceSnapshot('03', 'water', motherProf, def['03'], lay['03']);

    const child1 = breedAppearance({
      father,
      mother,
      childSpeciesId: '04',
      childElement: 'water',
      speciesDefaults: def,
      speciesLayouts: lay,
      commonParts: parts,
      rng: new Mulberry32Rng(42)
    });
    const child2 = breedAppearance({
      father,
      mother,
      childSpeciesId: '04',
      childElement: 'water',
      speciesDefaults: def,
      speciesLayouts: lay,
      commonParts: parts,
      rng: new Mulberry32Rng(42)
    });

    expect(child1).toEqual(child2);
    // (1.20 + 0.90) / 2 = 1.05 -> 64 * 1.05 = 67.2
    expect(child1.profile.eyes.w).toBeCloseTo(def['04'].eyes.w * 1.05, 1);
  });

  it('strips hidden parameters when converting MonsterEntity to MonsterPublicViewDTO', () => {
    const def = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/species_defaults.json'), 'utf8')).speciesDefaults;
    const lay = JSON.parse(fs.readFileSync(path.join(PUBLIC_MASTER, 'appearance/face_layouts.json'), 'utf8')).speciesLayouts;
    const entity: MonsterEntity = {
      monsterId: 'm-1',
      worldId: 'w-1',
      centerId: 'c-1',
      originCenterId: 'c-1',
      name: 'テスト怪獣',
      sex: 0,
      lifeStage: 1,
      speciesId: '00',
      attrId: 1,
      lineageId: 0,
      sireId: null,
      damId: null,
      generation: 1,
      birthDay: 0,
      birthUtcMs: 1700000000000,
      appearance: createAppearanceSnapshot('00', 'water', def['00'], def['00'], lay['00']),
      potentialStats: [800, 1000, 200, 800, 800, 400, 400, 400],
      currentStats: [200, 250, 50, 200, 200, 100, 100, 100],
      growthType: 1,
      growthParams: [24, 12, 60, 60, 1.0],
      stability: 3,
      constitution: 2,
      lifespanDays: 3500,
      fatigue: 10,
      injurySeverity: 0,
      injuryDaysLeft: 0,
      untrainedStreak: 0,
      factorMask32: 0x80000001,
      skillIds: [],
      equippedSkillIds: [],
      lastBredDay: null,
      bestStrengthPt: 0,
      offspringPtSum: 0,
      offspringRacedCnt: 0,
      totalPrizeMil: 0
    };
    const dto = toMonsterPublicView(entity) as unknown as Record<string, unknown>;
    expect('potentialStats' in dto).toBe(false);
    expect('growthParams' in dto).toBe(false);
    expect('stability' in dto).toBe(false);
    expect('lifespanDays' in dto).toBe(false);
    expect(dto.factorMask32).toBe(0x80000001 >>> 0);
  });

  it('prevents duplicate day advancement via txId idempotency', async () => {
    const auth = new LocalDayAdvanceAuthority();
    const first = await auth.authorizeDayAdvance('w-1', 1, 'w-1:day:1');
    expect(first.allowed).toBe(true);
    await auth.commitDayAdvance('w-1', first.receiptId, 'w-1:day:1');
    const second = await auth.authorizeDayAdvance('w-1', 1, 'w-1:day:1');
    expect(second.allowed).toBe(false);
  });
});
