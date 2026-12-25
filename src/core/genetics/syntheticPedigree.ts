import { GROWTH_TYPE_REF_PARAMS } from '../photo/photoMonsterGenerator.ts';
import { Mulberry32Rng } from '../rng/seededRng.ts';
import { ancestorNameFor } from '../game/names.ts';
import type { SpeciesDef } from '../types/master.ts';
import type {
  Constitution,
  GrowthParams5,
  GrowthType,
  MonsterEntity,
  StatTuple8
} from '../types/monster.ts';
import {
  build5GenAncestorSlots,
  RARE_RECIPES,
  resolvePaternalLineage,
  type PedigreeEntry
} from './pedigreeService.ts';

/** 擬似血統に含めるインブリード（同一個体が父方・母方の双方に現れる）の強さ */
export type SyntheticInbreedingMode = 'none' | 'light' | 'moderate';

export interface SyntheticPedigreeResult {
  /** sireId / damId / lineageId を擬似血統に合わせて更新した個体 */
  founder: MonsterEntity;
  /** 5代以内に到達可能な祖先（最大62体、父=スロット0, 母=スロット1, …の順） */
  ancestors: PedigreeEntry[];
  /** 生成した祖先ID接頭辞（再生成時の削除用） */
  idPrefix: string;
}

const SLOT_COUNT = 62;

function slotGeneration(slot: number): number {
  return 31 - Math.clz32(slot + 2);
}

/** 「このスロットを親に持つ個体」のスロット（1代目の場合は -1＝対象個体本人） */
function descendantSlot(slot: number): number {
  return slot < 2 ? -1 : (slot - 2) >> 1;
}

function patFirstSlot(gen: number): number {
  return (1 << gen) - 2;
}

function matFirstSlot(gen: number): number {
  return (1 << gen) - 2 + (1 << (gen - 1));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function weightedIndex(rng: Mulberry32Rng, weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng.nextFloat() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

function stdNormal(rng: Mulberry32Rng): number {
  const u1 = Math.max(1e-9, rng.nextFloat());
  const u2 = rng.nextFloat();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** 希少種レシピ成立に必要な祖先種族を、レシピ規則どおりのスロットへ固定配置する */
function buildRecipeForcedSpecies(speciesId: string): Map<number, string> {
  const forced = new Map<number, string>();
  const recipe = RARE_RECIPES.find((r) => r.speciesId === speciesId);
  if (!recipe) return forced;
  const m = recipe.maxGeneration;
  const req = recipe.requiredSpeciesIds;

  if (recipe.rule === 'three_both_sides') {
    forced.set(patFirstSlot(m), req[0]!);
    forced.set(patFirstSlot(m) + 2, req[1]!);
    forced.set(matFirstSlot(m), req[2]!);
  } else {
    forced.set(patFirstSlot(m), req[0]!);
    forced.set(matFirstSlot(m), req[1]!);
  }
  return forced;
}

const FACTOR_BIT_COUNT = 12;

/**
 * 誕生個体（写真初代・初期個体）を土台に、5代前までの「それらしい」擬似血統を生成する（デバッグ・検証用）。
 *
 * 整合性方針:
 * - 種族: 父母各約45〜50%で本人の種族を持つ（§3.1の継承確率に沿う）。希少種は§3.4のレシピ祖先を規則どおり配置。
 * - 系統: 各個体の系統は、生成した父方直系5代から §5.5（5:4:3:3:3）で再計算して設定。
 * - 潜在能力: 本人の基準比へ近い世代ほど強く引き寄せる（70〜130%クランプ）。
 * - 因子: 本人が持つ因子は、近い世代の祖先のいずれかが持つ（§5.3）。
 * - 性別: 各スロットの父=♂・母=♀（偶数スロット=父枠）。インブリード時も同一個体が同じ性別枠にのみ現れる。
 */
export function generateSyntheticPedigree(params: {
  founder: MonsterEntity;
  speciesList: SpeciesDef[];
  seed: number;
  inbreeding?: SyntheticInbreedingMode;
}): SyntheticPedigreeResult {
  const { founder, speciesList, seed, inbreeding = 'none' } = params;
  const rng = new Mulberry32Rng(seed >>> 0);
  const speciesById = new Map(speciesList.map((s) => [s.id, s]));
  const founderSpecies = speciesById.get(founder.speciesId);
  if (!founderSpecies) throw new Error(`Unknown founder speciesId=${founder.speciesId}`);

  const idPrefix = `${founder.monsterId}-A`;
  const isRecipeFounder = RARE_RECIPES.some((r) => r.speciesId === founder.speciesId);
  const forced = isRecipeFounder ? buildRecipeForcedSpecies(founder.speciesId) : new Map<number, string>();

  const founderSpeciesIdStr = founder.speciesId;
  const isBasicFounder = founderSpecies.numId <= 17;

  const randomBasicSpeciesId = (): string => String(rng.nextInt(0, 17)).padStart(2, '0');

  // 1. 各スロットの種族・属性・性別を世代順（父母→5代）に決定
  const speciesOfSlot: string[] = new Array<string>(SLOT_COUNT).fill('00');
  const attrOfSlot: number[] = new Array<number>(SLOT_COUNT).fill(0);

  for (let gen = 1; gen <= 5; gen++) {
    const start = (1 << gen) - 2;
    const count = 1 << gen;

    for (let i = start; i < start + count; i++) {
      const desc = descendantSlot(i);
      const descSpecies = desc < 0 ? founderSpeciesIdStr : speciesOfSlot[desc]!;
      const descAttr = desc < 0 ? founder.attrId : attrOfSlot[desc]!;

      let sp: string;
      const forcedSp = forced.get(i);
      if (forcedSp) {
        sp = forcedSp;
      } else if (desc < 0) {
        // 父・母：本人と同種族である確率（父0.5／母0.45）。希少種本人の親は基本種族
        const sameProb = i === 0 ? 0.5 : 0.45;
        sp = !isRecipeFounder && rng.nextFloat() < sameProb && isBasicFounder
          ? founderSpeciesIdStr
          : randomBasicSpeciesId();
      } else {
        sp = rng.nextFloat() < 0.35 && descSpecies.length > 0 && Number(descSpecies) <= 17
          ? descSpecies
          : randomBasicSpeciesId();
      }
      speciesOfSlot[i] = sp;

      const attrSameProb = desc < 0 ? 0.4 : 0.3;
      attrOfSlot[i] =
        rng.nextFloat() < attrSameProb && descAttr >= 0 && descAttr <= 6
          ? descAttr
          : rng.nextInt(0, 6);
    }

    // 1代目決定後、父母とも別種族の場合は「先祖返り（10%）」として2代目に本人の種族を必ず含める
    if (gen === 1 && isBasicFounder && !isRecipeFounder) {
      if (speciesOfSlot[0] !== founderSpeciesIdStr && speciesOfSlot[1] !== founderSpeciesIdStr) {
        forced.set(2 + rng.nextInt(0, 3), founderSpeciesIdStr);
      }
    }
  }

  // 2. 潜在能力・安定度・体質・成長・性別・名前を持つ祖先エントリを生成
  const entries: PedigreeEntry[] = [];
  const founderRatios = founder.potentialStats.map(
    (p, k) => p / Math.max(1, founderSpecies.tendency[k]! * 200)
  );
  const pullByGen = [0, 0.55, 0.4, 0.3, 0.2, 0.15] as const;
  const labelOfSlot: string[] = new Array<string>(SLOT_COUNT).fill('');

  for (let i = 0; i < SLOT_COUNT; i++) {
    const gen = slotGeneration(i);
    const desc = descendantSlot(i);
    const isSirePosition = i % 2 === 0;
    if (i < 2) labelOfSlot[i] = isSirePosition ? '父' : '母';
    else labelOfSlot[i] = `${labelOfSlot[desc]!}${isSirePosition ? '父' : '母'}`;

    const spDef = speciesById.get(speciesOfSlot[i]!)!;
    const potentialStats = [0, 0, 0, 0, 0, 0, 0, 0] as StatTuple8;
    let factorMask32 = 0;
    for (let k = 0; k < 8; k++) {
      const base = spDef.tendency[k]! * 200;
      const ratio = clamp(
        1 + (founderRatios[k]! - 1) * pullByGen[gen]! + stdNormal(rng) * (0.04 + 0.008 * gen),
        0.7,
        1.3
      );
      potentialStats[k] = round2(base * ratio);
      if (rng.nextFloat() < clamp(0.05 + 0.5 * (ratio - 1), 0, 0.3)) {
        factorMask32 |= 1 << k;
      }
    }

    const growthType = weightedIndex(rng, [25, 40, 25, 10]) as GrowthType;
    if (rng.nextFloat() < 0.05) factorMask32 |= 1 << (8 + growthType);
    const ref = GROWTH_TYPE_REF_PARAMS[growthType];
    const jit = (v: number, pct: number): number => round2(v * (1 + (rng.nextFloat() * 2 - 1) * pct));
    const pM = Math.max(6, jit(ref[0], 0.05));
    const lM = Math.max(4, jit(ref[1], 0.05));
    const growthParams: GrowthParams5 = [
      pM,
      lM,
      Math.max(pM + lM + 6, jit(ref[2], 0.05)),
      Math.max(pM + lM, jit(ref[3], 0.05)),
      clamp(jit(ref[4], 0.08), 0.75, 1.25)
    ];

    const sireIdx = gen < 5 ? 2 * i + 2 : -1;
    const damIdx = gen < 5 ? 2 * i + 3 : -1;

    entries.push({
      monsterId: `${idPrefix}${i}`,
      // 架空の祖先にも名前を付ける（「〇〇の父」ではなく、ID から作るカタカナの名前。2026-12-20 ユーザー指示）
      name: ancestorNameFor(`${idPrefix}${i}`),
      sireId: sireIdx >= 0 ? `${idPrefix}${sireIdx}` : null,
      damId: damIdx >= 0 ? `${idPrefix}${damIdx}` : null,
      speciesId: spDef.id,
      speciesNumId: spDef.numId,
      attrId: attrOfSlot[i]!,
      lineageId: spDef.numId,
      potentialStats,
      growthParams,
      stability: (weightedIndex(rng, [10, 23, 35, 22, 10]) + 1) as 1 | 2 | 3 | 4 | 5,
      constitution: weightedIndex(rng, [3, 12, 45, 28, 12]) as Constitution,
      factorMask32: factorMask32 >>> 0
    });
  }

  // 3. 本人が持つ因子は近い世代（父母・祖父母・曽祖父母）の祖先が持つ
  for (let bit = 0; bit < FACTOR_BIT_COUNT; bit++) {
    if (((founder.factorMask32 >>> bit) & 1) === 0) continue;
    const carriers = rng.nextFloat() < 0.35 ? 2 : 1;
    for (let c = 0; c < carriers; c++) {
      const gen = [1, 2, 3][weightedIndex(rng, [4, 2, 1])]!;
      const slot = patFirstSlot(gen) + rng.nextInt(0, (1 << gen) - 1);
      entries[slot]!.factorMask32 = (entries[slot]!.factorMask32 | (1 << bit)) >>> 0;
    }
  }

  // 4. インブリード（同性枠の同一個体を父方・母方の双方に配置）
  if (inbreeding !== 'none') {
    const patSlots =
      inbreeding === 'light' ? [14, 16, 18, 20] : [6, 8];
    const matSlots = [22, 24, 26, 28];
    const patSlot = patSlots[rng.nextInt(0, patSlots.length - 1)]!;
    const matSlot = matSlots[rng.nextInt(0, matSlots.length - 1)]!;
    const matParent = descendantSlot(matSlot);
    entries[matParent]!.sireId = entries[patSlot]!.monsterId;
  }

  // 5. 到達可能な祖先のみ残す
  const byId = new Map(entries.map((e) => [e.monsterId, e]));
  const sireId = entries[0]!.monsterId;
  const damId = entries[1]!.monsterId;
  const reachable = new Set<string>();
  const stack: string[] = [sireId, damId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    const e = byId.get(id);
    if (!e) continue;
    reachable.add(id);
    if (e.sireId) stack.push(e.sireId);
    if (e.damId) stack.push(e.damId);
  }
  const ancestors = entries.filter((e) => reachable.has(e.monsterId));
  const lookupById = new Map(ancestors.map((e) => [e.monsterId, e]));
  const lookup = (id: string): PedigreeEntry | undefined => lookupById.get(id);

  // 6. 各個体の系統を、生成した父方直系5代から §5.5 で再計算
  for (const e of ancestors) {
    const slots = build5GenAncestorSlots(e.sireId, e.damId, lookup);
    e.lineageId = resolvePaternalLineage(slots, e.speciesNumId).lineageId;
  }
  const founderSlots = build5GenAncestorSlots(sireId, damId, lookup);
  const founderLineage = resolvePaternalLineage(founderSlots, founderSpecies.numId).lineageId;

  return {
    founder: {
      ...founder,
      sireId,
      damId,
      lineageId: founderLineage
    },
    ancestors,
    idPrefix
  };
}
