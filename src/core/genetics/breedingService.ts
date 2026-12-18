import { breedAppearance, createAppearanceSnapshot } from '../appearance/appearanceGenetics.ts';
import type { NicksMatrix } from '../master/masterValidator.ts';
import {
  BASE_LIFESPAN_WEIGHTS,
  BASE_LIFESPAN_YEARS,
  CONSTITUTION_LIFESPAN_MULT,
  type SpeciesPartCompatibilityMap
} from '../photo/photoMonsterGenerator.ts';
import { attrIdToAppearanceElement } from '../photo/photoAnalyzerCore.ts';
import type { ISeededRng } from '../rng/seededRng.ts';
import type {
  AppearancePartCategory,
  CommonPartDef,
  SpeciesFaceLayout,
  SpeciesFaceProfile
} from '../types/appearance.ts';
import type { AttributeDef, SpeciesDef } from '../types/master.ts';
import type {
  Constitution,
  GrowthParams5,
  GrowthType,
  MonsterEntity,
  StatTuple8
} from '../types/monster.ts';
import {
  build5GenAncestorSlots,
  checkForbiddenRelationship,
  detectInbreedingCrosses,
  evaluatePairNicks,
  evaluateRareSpeciesRecipes,
  resolvePaternalLineage,
  type AncestorSlot,
  type InbreedingAnalysis,
  type InbreedingTableRank,
  type NicksEvaluation,
  type PedigreeLookup,
  type RareRecipeStatus
} from './pedigreeService.ts';

export interface BreedingMasters {
  species: SpeciesDef[];
  attributes: AttributeDef[];
  nicksMatrix: NicksMatrix;
  speciesDefaults: Record<string, SpeciesFaceProfile>;
  speciesLayouts: Record<string, SpeciesFaceLayout>;
  commonParts: Record<string, CommonPartDef>;
  partCompatibility: SpeciesPartCompatibilityMap;
}

export interface BreedingOptions {
  /** デバッグ用：性別・直系などの配合禁止チェックを無視して実行するか */
  ignoreRestrictions?: boolean;
  /** 希少種レシピ抽選を有効にするか（デフォルトtrue） */
  enableRareRecipes?: boolean;
  /** デバッグ用：成立している希少種レシピがあれば100%誕生させるか */
  forceRareRecipe?: boolean;
  /** 突然変異モード（standard=1%, force=100%発生テスト, off=0%） */
  mutationMode?: 'standard' | 'force' | 'off';
  /** 外見遺伝後に微小な兄弟個体差（±5%サイズ・±2位置・±3°角度）を加えるか */
  enableAppearanceJitter?: boolean;
  /** 子の種族に不適合な顔パーツ（固定器官競合等）を適合候補へ補正するか（デフォルトtrue） */
  enforcePartCompatibility?: boolean;
}

export interface BreedingPairPreview {
  canBreed: boolean;
  restrictionErrors: string[];
  slots62: AncestorSlot[];
  expectedChildLineageId: number;
  expectedChildLineageName: string;
  lineagePoints: Record<number, number>;
  nicks: NicksEvaluation;
  inbreeding: InbreedingAnalysis;
  /** 体質（0:非常虚弱〜4:非常健康）の予想出現確率（合計100%） */
  constitutionProbsPct: [number, number, number, number, number];
  /** 能力別（0..7）の相乗効果成立状況 */
  synergyByStat: {
    bothSidesFactor: boolean;
    moderateCrossEliteFactor: boolean;
    totalCount: 0 | 1 | 2;
  }[];
  rareRecipes: RareRecipeStatus[];
  speciesInheritanceProbs: { speciesId: string; speciesName: string; probPct: number }[];
  attrInheritanceProbs: { attrId: number; attrName: string; probPct: number }[];
}

export interface StatInheritanceTrace {
  statIndex: number;
  sourcePathLabel: string;
  sourceAncestorName: string;
  sourceSpeciesId: string;
  sourceStability: 1 | 2 | 3 | 4 | 5;
  sourceRatioPct: number;
  childBaseB: number;
  inheritRateH: number;
  negWidth: number;
  posWidth: number;
  drawnR: number;
  synergyCount: 0 | 1 | 2;
  finalPotential: number;
}

export interface MutationTrace {
  triggered: boolean;
  isBeneficial: boolean;
  category: 'none' | 'potential' | 'growth' | 'lifespan' | 'growthSpan' | 'attribute' | 'appearance';
  description: string;
}

export interface AppearancePartInheritanceTrace {
  category: AppearancePartCategory;
  pickedFrom: '父' | '母' | '固定器官制限';
  fatherGene: MonsterEntity['appearance']['genes'][AppearancePartCategory];
  motherGene: MonsterEntity['appearance']['genes'][AppearancePartCategory];
  childGene: MonsterEntity['appearance']['genes'][AppearancePartCategory];
  childActual: MonsterEntity['appearance']['profile'][AppearancePartCategory];
  childStandard: MonsterEntity['appearance']['baseline'][AppearancePartCategory];
  clippedFields: ('w' | 'x' | 'y' | 'a' | 'gap')[];
}

export interface BreedingExecutionResult {
  child: MonsterEntity;
  preview: BreedingPairPreview;
  triggeredRareRecipe: RareRecipeStatus | null;
  speciesSourceLabel: string;
  attrSourceLabel: string;
  statTraces: StatInheritanceTrace[];
  appearanceTraces: AppearancePartInheritanceTrace[];
  mutation: MutationTrace;
  baseLifespanYears: number;
}

const CATEGORIES: AppearancePartCategory[] = [
  'eyes',
  'noses',
  'mouths',
  'ears',
  'horns',
  'crests'
];

/** §5.4 インブリード段階別の基本体質分布（列順＝[0:非常虚弱, 1:虚弱, 2:普通, 3:健康, 4:非常に健康]） */
const CONSTITUTION_TABLE_BY_RANK: Record<
  InbreedingTableRank,
  [number, number, number, number, number]
> = {
  0: [1, 4, 40, 35, 20], // アウトブリード（非常健康20, 健康35, 普通40, 虚弱4, 非常虚弱1）
  1: [5, 16, 45, 24, 10], // 5×5
  2: [5, 17, 45, 24, 9], // 4×5
  3: [5, 20, 45, 23, 7], // 3×5・4×4
  4: [5, 25, 45, 20, 5], // 2×5・3×4
  5: [8, 32, 43, 15, 2], // 2×4・3×3
  6: [15, 45, 30, 10, 0], // 2×3
  7: [15, 65, 15, 5, 0], // 2×2 半兄弟
  8: [25, 70, 5, 0, 0] // 2×2 兄弟
};

const PARENT_CONSTITUTION_COEFF: Record<Constitution, number> = {
  0: -0.1,
  1: -0.05,
  2: 0.0,
  3: 0.05,
  4: 0.1
};

const STABILITY_WIDTHS: Record<1 | 2 | 3 | 4 | 5, number> = {
  1: 0.4,
  2: 0.3,
  3: 0.2,
  4: 0.1,
  5: 0.05
};

const STABILITY_WEIGHTS = [10, 23, 35, 22, 10] as const;
const GEN_POTENTIAL_TOTAL_WEIGHTS = [70, 16, 8, 3, 2] as const;
/**
 * 写真でしか生まれない種族（プロト）。配合では受け継がず、血統の別の祖先の種族になる（DEC-20261218-04）
 */
export const PHOTO_ONLY_SPECIES_IDS: ReadonlySet<string> = new Set(['24']);
/** 種族を受け継げる祖先（写真限定の種族を除く） */
function speciesSlots(slots62: readonly AncestorSlot[]): AncestorSlot[] {
  return slots62.map((s) => (s.entry && PHOTO_ONLY_SPECIES_IDS.has(s.entry.speciesId) ? { ...s, entry: null } : s));
}
const SPECIES_GEN_PROBS = [0.9, 0.05, 0.03, 0.015, 0.005] as const; // 1代:父母各45%=計90%
const ATTR_GEN_PROBS = [0.8, 0.08, 0.06, 0.04, 0.02] as const; // 1代:父母各40%=計80%

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function weightedIndex(rng: ISeededRng, weights: readonly number[]): number {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return 0;
  let r = rng.nextFloat() * sum;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

/** 父母体質補正込みの体質出現確率（%合計100）を算出（§5.4確定） */
export function computeConstitutionDistributionPct(
  inbreedingRank: InbreedingTableRank,
  fatherConstitution: Constitution,
  motherConstitution: Constitution
): [number, number, number, number, number] {
  const base = CONSTITUTION_TABLE_BY_RANK[inbreedingRank];
  const h = (PARENT_CONSTITUTION_COEFF[fatherConstitution] + PARENT_CONSTITUTION_COEFF[motherConstitution]) / 2;

  // 0:非常虚弱(1-h), 1:虚弱(1-h), 2:普通(1), 3:健康(1+h), 4:非常に健康(1+h)。元0は0維持。
  const raw: [number, number, number, number, number] = [
    base[0] > 0 ? base[0] * (1 - h) : 0,
    base[1] > 0 ? base[1] * (1 - h) : 0,
    base[2] > 0 ? base[2] * 1.0 : 0,
    base[3] > 0 ? base[3] * (1 + h) : 0,
    base[4] > 0 ? base[4] * (1 + h) : 0
  ];
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map((w) => Math.round((w / total) * 10000) / 100) as [
    number,
    number,
    number,
    number,
    number
  ];
}

/** 成長5項目から成長タイプ（0:早熟, 1:普通, 2:晩成, 3:持続）を分類する（§1.6.1） */
export function classifyGrowthTypeFromParams(params: GrowthParams5): GrowthType {
  const [p, l, e] = params;
  if (l >= 20 || e >= 78) return 3; // 持続成長
  if (p < 18 || e <= 52) return 0; // 早熟
  if (p >= 34 || e >= 68) return 2; // 晩成
  return 1; // 普通
}

/** 配合ペアの事前診断（ニックス・インブリード・相乗効果・希少種レシピ・継承確率） */
export function previewBreedingPair(params: {
  father: MonsterEntity;
  mother: MonsterEntity;
  lookup: PedigreeLookup;
  masters: BreedingMasters;
}): BreedingPairPreview {
  const { father, mother, lookup, masters } = params;
  const speciesMap = new Map(masters.species.map((s) => [s.id, s]));

  const restrictionErrors: string[] = [];
  if (father.sex !== 0) restrictionErrors.push('父枠にはオス（♂）を選択してください');
  if (mother.sex !== 1) restrictionErrors.push('母枠にはメス（♀）を選択してください');
  const rel = checkForbiddenRelationship(father.monsterId, mother.monsterId, lookup);
  if (rel.forbidden && rel.reason) restrictionErrors.push(rel.reason);

  const slots62 = build5GenAncestorSlots(father.monsterId, mother.monsterId, lookup);
  const lineageRes = resolvePaternalLineage(slots62, parseInt(father.speciesId, 10));
  const pgfLineage = slots62[2]?.entry?.lineageId ?? null;
  const mgfLineage = slots62[4]?.entry?.lineageId ?? null;

  const nicks = evaluatePairNicks({
    fatherLineageId: father.lineageId,
    motherLineageId: mother.lineageId,
    paternalGrandfatherLineageId: pgfLineage,
    maternalGrandfatherLineageId: mgfLineage,
    nicksMatrix: masters.nicksMatrix
  });

  const inbreeding = detectInbreedingCrosses(slots62);
  const constitutionProbsPct = computeConstitutionDistributionPct(
    inbreeding.tableRank,
    father.constitution,
    mother.constitution
  );

  // 相乗効果2条件（§6.3.17 B）
  const moderateCrossAncestorIds = new Set(
    inbreeding.crosses
      .filter((c) => {
        const sumDepth = c.paternalGen + c.maternalGen;
        return sumDepth >= 6 && sumDepth <= 8;
      })
      .map((c) => c.ancestorId)
  );

  const synergyByStat = Array.from({ length: 8 }, (_, k) => {
    const bit = 1 << k;
    let patHas = false;
    let matHas = false;
    let moderateCrossEliteFactor = false;

    for (const s of slots62) {
      if (!s.entry) continue;
      const hasFactor = (s.entry.factorMask32 & bit) !== 0;
      if (!hasFactor) continue;
      if (s.side === 'paternal') patHas = true;
      else matHas = true;

      if (moderateCrossAncestorIds.has(s.entry.monsterId)) {
        const spDef = speciesMap.get(s.entry.speciesId);
        const baseB = (spDef?.tendency[k] ?? 3) * 200;
        if (s.entry.potentialStats[k]! / baseB >= 1.1) {
          moderateCrossEliteFactor = true;
        }
      }
    }

    const bothSidesFactor = patHas && matHas;
    const totalCount = ((bothSidesFactor ? 1 : 0) + (moderateCrossEliteFactor ? 1 : 0)) as 0 | 1 | 2;
    return { bothSidesFactor, moderateCrossEliteFactor, totalCount };
  });

  const rareRecipes = evaluateRareSpeciesRecipes(slots62);

  // 通常種族・属性継承の期待確率集計（欠損世代を除外して再正規化）
  const calcTraitProbs = <T extends string | number>(
    genBaseProbs: readonly number[],
    extract: (s: AncestorSlot) => T,
    slots: readonly AncestorSlot[] = slots62
  ): Map<T, number> => {
    const slotsByGen: AncestorSlot[][] = [[], [], [], [], []];
    for (const s of slots) {
      if (s.entry) slotsByGen[s.generation - 1]!.push(s);
    }
    const activeGenWeight = slotsByGen.reduce(
      (sum, arr, idx) => sum + (arr.length > 0 ? genBaseProbs[idx]! : 0),
      0
    );
    const out = new Map<T, number>();
    if (activeGenWeight <= 0) return out;
    for (let g = 0; g < 5; g++) {
      const arr = slotsByGen[g]!;
      if (arr.length === 0) continue;
      const eachProb = genBaseProbs[g]! / activeGenWeight / arr.length;
      for (const s of arr) {
        const key = extract(s);
        out.set(key, (out.get(key) ?? 0) + eachProb);
      }
    }
    return out;
  };

  const spProbMap = calcTraitProbs(SPECIES_GEN_PROBS, (s) => s.entry!.speciesId, speciesSlots(slots62));
  const speciesInheritanceProbs = [...spProbMap.entries()]
    .map(([speciesId, p]) => ({
      speciesId,
      speciesName: speciesMap.get(speciesId)?.name ?? speciesId,
      probPct: Math.round(p * 1000) / 10
    }))
    .sort((a, b) => b.probPct - a.probPct);

  const attrMap = new Map(masters.attributes.map((a) => [a.numId, a.name]));
  const atProbMap = calcTraitProbs(ATTR_GEN_PROBS, (s) => s.entry!.attrId);
  const attrInheritanceProbs = [...atProbMap.entries()]
    .map(([attrId, p]) => ({
      attrId,
      attrName: attrMap.get(attrId) ?? String(attrId),
      probPct: Math.round(p * 1000) / 10
    }))
    .sort((a, b) => b.probPct - a.probPct);

  const lineageSp = masters.species.find((s) => s.numId === lineageRes.lineageId);

  return {
    canBreed: restrictionErrors.length === 0,
    restrictionErrors,
    slots62,
    expectedChildLineageId: lineageRes.lineageId,
    expectedChildLineageName: `${lineageSp?.name ?? lineageRes.lineageId}系`,
    lineagePoints: lineageRes.pointsBySpecies,
    nicks,
    inbreeding,
    constitutionProbsPct,
    synergyByStat,
    rareRecipes,
    speciesInheritanceProbs,
    attrInheritanceProbs
  };
}

function drawSlotByGenerationWeights(
  slots62: readonly AncestorSlot[],
  genWeights: readonly number[],
  rng: ISeededRng
): AncestorSlot {
  const presentSlots: AncestorSlot[] = [];
  const slotWeights: number[] = [];
  for (let g = 1; g <= 5; g++) {
    const inGen = slots62.filter((s) => s.generation === g && s.entry !== null);
    if (inGen.length === 0) continue;
    const each = genWeights[g - 1]! / inGen.length;
    for (const s of inGen) {
      presentSlots.push(s);
      slotWeights.push(each);
    }
  }
  return presentSlots[weightedIndex(rng, slotWeights)]!;
}

/** 配合を実行し、子モンスターと詳細な遺伝トレースを返す */
export function breedMonsters(params: {
  father: MonsterEntity;
  mother: MonsterEntity;
  childContext: {
    worldId: string;
    centerId: string;
    monsterId: string;
    name: string;
    birthDay: number;
    birthUtcMs: number;
  };
  lookup: PedigreeLookup;
  masters: BreedingMasters;
  rng: ISeededRng;
  options?: BreedingOptions;
}): BreedingExecutionResult {
  const { father, mother, childContext, lookup, masters, rng, options = {} } = params;
  const preview = previewBreedingPair({ father, mother, lookup, masters });

  if (!preview.canBreed && !options.ignoreRestrictions) {
    throw new Error(`配合条件エラー: ${preview.restrictionErrors.join(' / ')}`);
  }

  const speciesMap = new Map(masters.species.map((s) => [s.id, s]));
  const slots62 = preview.slots62;

  // 1. 種族決定（希少種レシピ判定 → 外れたら §3.1 通常継承）
  let childSpeciesId = father.speciesId;
  let speciesSourceLabel = '父';
  let triggeredRareRecipe: RareRecipeStatus | null = null;

  if (options.enableRareRecipes ?? true) {
    for (const rec of preview.rareRecipes) {
      if (!rec.satisfied) continue;
      const roll = options.forceRareRecipe ? 0 : rng.nextFloat();
      if (roll < rec.birthRate) {
        childSpeciesId = rec.speciesId;
        speciesSourceLabel = `特殊配合レシピ（${rec.speciesName} ${Math.round(rec.birthRate * 100)}%）`;
        triggeredRareRecipe = rec;
        break;
      }
    }
  }

  if (!triggeredRareRecipe) {
    const eligible = speciesSlots(slots62);
    if (eligible.some((s) => s.entry)) {
      const spSlot = drawSlotByGenerationWeights(eligible, SPECIES_GEN_PROBS, rng);
      childSpeciesId = spSlot.entry!.speciesId;
      speciesSourceLabel = `${spSlot.pathLabel}（${spSlot.entry!.name}）`;
    } else {
      // 祖先がみな写真限定の種族のとき（ふつうは起きない）は、基本種から選ぶ
      const basic = masters.species.filter((x) => !x.isRare);
      childSpeciesId = basic[rng.nextInt(0, basic.length - 1)]!.id;
      speciesSourceLabel = '基本種（祖先がみな写真限定の種族）';
    }
  }

  const childSpeciesDef = speciesMap.get(childSpeciesId);
  if (!childSpeciesDef) {
    throw new Error(`Unknown childSpeciesId=${childSpeciesId}`);
  }

  // 2. 属性決定（§3.2 通常継承）
  const attrSlot = drawSlotByGenerationWeights(slots62, ATTR_GEN_PROBS, rng);
  let childAttrId = attrSlot.entry!.attrId;
  let attrSourceLabel = `${attrSlot.pathLabel}（${attrSlot.entry!.name}）`;

  // 3. 性別・安定度・体質・基本寿命
  const sex = rng.nextInt(0, 1) as 0 | 1;
  const stability = (weightedIndex(rng, STABILITY_WEIGHTS) + 1) as 1 | 2 | 3 | 4 | 5;
  const constitution = weightedIndex(rng, preview.constitutionProbsPct) as Constitution;
  let baseLifespanYears: number = BASE_LIFESPAN_YEARS[weightedIndex(rng, BASE_LIFESPAN_WEIGHTS)]!;

  // 4. 潜在能力8項目の遺伝（§6.3.17 B 確定式）
  const potentialStats = [0, 0, 0, 0, 0, 0, 0, 0] as StatTuple8;
  const statTraces: StatInheritanceTrace[] = [];

  // 各スロットの世代基本重み（70:16:8:3:2 を各世代実在祖先数で等分）
  const activeInGen = [1, 2, 3, 4, 5].map(
    (g) => slots62.filter((s) => s.generation === g && s.entry !== null).length
  );

  for (let k = 0; k < 8; k++) {
    const childBaseB = childSpeciesDef.tendency[k]! * 200;
    const bit = 1 << k;

    const candidates: AncestorSlot[] = [];
    const weights: number[] = [];

    for (const s of slots62) {
      if (!s.entry) continue;
      const genCnt = activeInGen[s.generation - 1]!;
      let w = GEN_POTENTIAL_TOTAL_WEIGHTS[s.generation - 1]! / genCnt;

      const hasFactor = (s.entry.factorMask32 & bit) !== 0;
      if (hasFactor) {
        w *= preview.inbreeding.sharedSlotIndices.has(s.slotIndex) ? 2.0 : 1.5;
      }

      const srcSp = speciesMap.get(s.entry.speciesId);
      const srcBase = (srcSp?.tendency[k] ?? 3) * 200;
      const srcRatio = s.entry.potentialStats[k]! / srcBase;
      if (srcRatio > 1.0) {
        w *= preview.nicks.eliteSourceWeight;
      }

      candidates.push(s);
      weights.push(w);
    }

    const pickedSlot = candidates[weightedIndex(rng, weights)]!;
    const pickedEntry = pickedSlot.entry!;
    const srcSp = speciesMap.get(pickedEntry.speciesId);
    const srcBase = (srcSp?.tendency[k] ?? 3) * 200;
    const srcRatio = pickedEntry.potentialStats[k]! / srcBase;
    const scaledA = childBaseB * srcRatio;

    const syn = preview.synergyByStat[k]!;
    const nicksCat = preview.nicks.category;

    // 継承率 h（§6.3.17 B）
    let h: number;
    if (scaledA >= childBaseB) {
      if (nicksCat === 'reverse') h = 0.02;
      else if (nicksCat === 'none') h = 0.2 + 0.05 * syn.totalCount;
      else if (nicksCat === 'single') h = 0.45 + 0.05 * syn.totalCount;
      else h = 0.5 + 0.05 * syn.totalCount;
    } else {
      if (nicksCat === 'reverse') h = 0.6;
      else if (nicksCat === 'none') h = 0.4;
      else if (nicksCat === 'single') h = 0.35;
      else h = 0.3;
    }

    // 非対称変動幅（§6.3.17 B）
    const baseStabWidth = STABILITY_WIDTHS[pickedEntry.stability];
    const inbMult = preview.inbreeding.widthMultiplier;
    let lowWidth: number;
    let highWidth: number;

    if (nicksCat === 'reverse') {
      lowWidth = baseStabWidth * 0.9 * inbMult;
      highWidth = baseStabWidth * 0.15 * inbMult;
    } else if (nicksCat === 'none') {
      lowWidth = baseStabWidth * 0.8 * inbMult;
      highWidth = baseStabWidth * 0.2 * inbMult;
    } else if (nicksCat === 'single') {
      lowWidth = Math.max(0, baseStabWidth * 0.25 - 0.01) * inbMult;
      highWidth = (baseStabWidth * 0.25 + 0.05) * inbMult;
    } else {
      lowWidth = Math.max(0, baseStabWidth * 0.25 - 0.02) * inbMult;
      highWidth = (baseStabWidth * 0.25 + 0.07) * inbMult;
    }

    // 相乗効果による負幅軽減（各 -3pt、下限0）
    lowWidth = Math.max(0, lowWidth - 0.03 * syn.totalCount);

    // A/B×100 に基づく正補正確率（§6.3.17 B）
    const indexPct = srcRatio * 100;
    let posProb = 0.2;
    if (indexPct >= 120) posProb = 0.8;
    else if (indexPct >= 110) posProb = 0.65;
    else if (indexPct >= 100) posProb = 0.55;
    else if (indexPct >= 90) posProb = 0.45;
    else if (indexPct >= 80) posProb = 0.3;

    const isPositive = rng.nextFloat() < posProb;
    const r = isPositive ? rng.nextFloat() * highWidth : -rng.nextFloat() * lowWidth;

    const rawPot = (childBaseB + h * (scaledA - childBaseB)) * (1 + r);
    const clampedPot = round2(clamp(rawPot, 0.7 * childBaseB, 1.3 * childBaseB));
    potentialStats[k] = clampedPot;

    statTraces.push({
      statIndex: k,
      sourcePathLabel: pickedSlot.pathLabel,
      sourceAncestorName: pickedEntry.name,
      sourceSpeciesId: pickedEntry.speciesId,
      sourceStability: pickedEntry.stability,
      sourceRatioPct: Math.round(indexPct * 10) / 10,
      childBaseB,
      inheritRateH: round2(h),
      negWidth: round2(lowWidth),
      posWidth: round2(highWidth),
      drawnR: Math.round(r * 10000) / 10000,
      synergyCount: syn.totalCount,
      finalPotential: clampedPot
    });
  }

  // 5. 成長5パラメータ継承（§1.6.1: P, L, E, D, decayRate を5代抽選＋微小揺らぎで継承し時系列整合補正）
  const rawGrowth: [number, number, number, number, number] = [24, 12, 60, 60, 1.0];
  for (let gIdx = 0; gIdx < 5; gIdx++) {
    const gSlot = drawSlotByGenerationWeights(slots62, GEN_POTENTIAL_TOTAL_WEIGHTS, rng);
    const baseVal = gSlot.entry!.growthParams[gIdx]!;
    const jitter = 1 + (rng.nextFloat() * 2 - 1) * 0.06;
    rawGrowth[gIdx] = round2(baseVal * jitter);
  }
  const pMonth = round2(clamp(rawGrowth[0], 8, 52));
  const lMonth = round2(clamp(rawGrowth[1], 6, 30));
  const eMonth = round2(clamp(Math.max(pMonth + lMonth + 6, rawGrowth[2]), 36, 96));
  const dMonth = round2(clamp(Math.max(pMonth + lMonth, rawGrowth[3]), 36, 96));
  const decayRate = round2(clamp(rawGrowth[4], 0.7, 1.3));
  const growthParams: GrowthParams5 = [pMonth, lMonth, eMonth, dMonth, decayRate];
  let growthType = classifyGrowthTypeFromParams(growthParams);

  // 6. V19 外見相対値遺伝（§3.5.3）
  const childElement = attrIdToAppearanceElement(childAttrId, rng.nextInt(0, 6));
  const appearanceRngStart = rng.getState();
  let appearance = breedAppearance({
    father: father.appearance,
    mother: mother.appearance,
    childSpeciesId,
    childElement,
    speciesDefaults: masters.speciesDefaults,
    speciesLayouts: masters.speciesLayouts,
    commonParts: masters.commonParts,
    rng
  });

  // breedAppearance 内部と同一シード遷移から各部位の選択親と範囲クリップ有無をトレース復元
  const traceRng = {
    state: appearanceRngStart >>> 0,
    nextFloat(): number {
      this.state = (this.state + 0x6d2b79f5) >>> 0;
      let t = this.state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
  };
  const pickedParentByCat = {} as Record<AppearancePartCategory, '父' | '母' | '固定器官制限'>;
  for (const cat of CATEGORIES) {
    pickedParentByCat[cat] = traceRng.nextFloat() < 0.5 ? '父' : '母';
  }

  // 固定器官競合・適合性チェック＆微小個体差（OPEN-S03 暫定オプション）
  const enforceCompat = options.enforcePartCompatibility ?? true;
  const enableAppJitter = options.enableAppearanceJitter ?? false;
  if (enforceCompat || enableAppJitter) {
    const adjustedProfile = structuredClone(appearance.profile);
    const compat = masters.partCompatibility.species[childSpeciesId];
    const layout = masters.speciesLayouts[childSpeciesId]!;
    const stdProf = masters.speciesDefaults[childSpeciesId]!;

    for (const cat of CATEGORIES) {
      const cur = adjustedProfile[cat];
      const range = layout.ranges[cat];
      const allowedList = compat?.[cat];

      if (enforceCompat && allowedList && allowedList.length === 1 && allowedList[0] === 'none') {
        // ボディ側固定器官のため共通パーツ装着禁止の部位
        adjustedProfile[cat] = { ...stdProf[cat], id: 'none' };
        pickedParentByCat[cat] = '固定器官制限';
        continue;
      }

      if (enableAppJitter && cur.id !== 'none') {
        const angleMax = cat === 'eyes' ? 5.0 : 2.0;
        adjustedProfile[cat] = {
          ...cur,
          w: clamp(round2(cur.w * (1 + (rng.nextFloat() * 2 - 1) * 0.05)), range.w[0], range.w[1]),
          x: clamp(round2(cur.x + (rng.nextFloat() * 2 - 1) * 0.4), range.x[0], range.x[1]),
          y: clamp(round2(cur.y + (rng.nextFloat() * 2 - 1) * 1.2), range.y[0], range.y[1]),
          a: clamp(round2(cur.a + (rng.nextFloat() * 2 - 1) * angleMax), range.a[0], range.a[1])
        };
      }
    }

    appearance = createAppearanceSnapshot(
      childSpeciesId,
      childElement,
      adjustedProfile,
      stdProf,
      layout,
      19
    );
  }

  // 7. 突然変異判定（§5.7：標準1% / 良90%・悪10% / 潜在40・成長30・寿命10・成長期間10・属性5・外見5%）
  const mutMode = options.mutationMode ?? 'standard';
  const mutTriggered =
    mutMode === 'force' ? true : mutMode === 'off' ? false : rng.nextFloat() < 0.01;
  let mutation: MutationTrace = {
    triggered: false,
    isBeneficial: true,
    category: 'none',
    description: '発生なし'
  };

  if (mutTriggered) {
    const isBeneficial = rng.nextFloat() < 0.9;
    const catIdx = weightedIndex(rng, [40, 30, 10, 10, 5, 5]);
    const dirSign = isBeneficial ? 1 : -1;

    if (catIdx === 0) {
      const count = [1, 2, 3, 4][weightedIndex(rng, [70, 20, 8, 2])]!;
      const indices = [0, 1, 2, 3, 4, 5, 6, 7];
      const chosen: number[] = [];
      for (let c = 0; c < count; c++) {
        const pick = rng.nextInt(0, indices.length - 1);
        chosen.push(indices.splice(pick, 1)[0]!);
      }
      for (const statIdx of chosen) {
        const b = childSpeciesDef.tendency[statIdx]! * 200;
        potentialStats[statIdx] = round2(
          clamp(potentialStats[statIdx]! * (1 + dirSign * 0.08), 0.7 * b, 1.3 * b)
        );
      }
      mutation = {
        triggered: true,
        isBeneficial,
        category: 'potential',
        description: `潜在能力変異（${isBeneficial ? '良' : '悪'}：${chosen.length}項目 ${isBeneficial ? '+8%' : '-8%'}）`
      };
    } else if (catIdx === 1 || catIdx === 3) {
      growthParams[2] = round2(clamp(growthParams[2] + dirSign * 8, growthParams[0] + growthParams[1] + 4, 96));
      growthType = classifyGrowthTypeFromParams(growthParams);
      mutation = {
        triggered: true,
        isBeneficial,
        category: catIdx === 1 ? 'growth' : 'growthSpan',
        description: `成長特性変異（${isBeneficial ? '良：成長期間延長' : '悪：成長期間短縮'}）`
      };
    } else if (catIdx === 2) {
      baseLifespanYears = clamp(baseLifespanYears + dirSign * 2, 5, 16);
      mutation = {
        triggered: true,
        isBeneficial,
        category: 'lifespan',
        description: `寿命変異（${isBeneficial ? '+2年' : '-2年'}）`
      };
    } else if (catIdx === 4) {
      childAttrId = rng.nextInt(0, 6);
      const newElem = attrIdToAppearanceElement(childAttrId, 0);
      appearance = createAppearanceSnapshot(
        childSpeciesId,
        newElem,
        appearance.profile,
        appearance.baseline,
        appearance.layout,
        19
      );
      attrSourceLabel += ' → 突然変異';
      mutation = {
        triggered: true,
        isBeneficial: true,
        category: 'attribute',
        description: `属性突然変異（新属性ID=${childAttrId}）`
      };
    } else {
      const compat = masters.partCompatibility.species[childSpeciesId];
      const mutProf = structuredClone(appearance.profile);
      const eyesPool = compat?.eyes?.filter((id) => id !== 'none') ?? [];
      if (eyesPool.length > 0) {
        mutProf.eyes.id = eyesPool[rng.nextInt(0, eyesPool.length - 1)]!;
      }
      appearance = createAppearanceSnapshot(
        childSpeciesId,
        appearance.element,
        mutProf,
        appearance.baseline,
        appearance.layout,
        19
      );
      mutation = {
        triggered: true,
        isBeneficial: true,
        category: 'appearance',
        description: `外見パーツ突然変異（目=${mutProf.eyes.id}）`
      };
    }
  }

  // 8. 初期現在能力（0.2P）・寿命日数・誕生時因子判定
  const currentStats = potentialStats.map((p) => round2(p * 0.2)) as StatTuple8;
  const lifespanDays = Math.max(
    350,
    Math.round(baseLifespanYears * CONSTITUTION_LIFESPAN_MULT[constitution] * 350)
  );

  let factorMask32 = 0;
  for (let k = 0; k < 8; k++) {
    const baseB = childSpeciesDef.tendency[k]! * 200;
    const parentBonus =
      ((father.factorMask32 | mother.factorMask32) & (1 << k)) !== 0 ? 0.04 : 0;
    const prob = clamp(0.05 + 0.5 * (potentialStats[k]! / baseB - 1) + parentBonus, 0, 0.35);
    if (rng.nextFloat() < prob) {
      factorMask32 = (factorMask32 | (1 << k)) >>> 0;
    }
  }
  if (rng.nextFloat() < 0.06) {
    factorMask32 = (factorMask32 | (1 << (8 + growthType))) >>> 0;
  }

  const generation = Math.max(father.generation, mother.generation) + 1;

  const child: MonsterEntity = {
    monsterId: childContext.monsterId,
    worldId: childContext.worldId,
    centerId: childContext.centerId,
    originCenterId: childContext.centerId,
    name: childContext.name,
    sex,
    lifeStage: 0,
    speciesId: childSpeciesId,
    attrId: childAttrId,
    lineageId: preview.expectedChildLineageId,
    sireId: father.monsterId,
    damId: mother.monsterId,
    generation,
    birthDay: childContext.birthDay,
    birthUtcMs: childContext.birthUtcMs,
    appearance,
    potentialStats,
    currentStats,
    growthType,
    growthParams,
    stability,
    constitution,
    lifespanDays,
    fatigue: 0,
    injurySeverity: 0,
    injuryDaysLeft: 0,
    untrainedStreak: 0,
    factorMask32: factorMask32 >>> 0,
    skillIds: [],
    equippedSkillIds: [],
    lastBredDay: null,
    bestStrengthPt: 0,
    offspringPtSum: 0,
    offspringRacedCnt: 0,
    totalPrizeMil: 0
  };

  const childLayoutForTrace = masters.speciesLayouts[childSpeciesId]!;
  const appearanceTraces: AppearancePartInheritanceTrace[] = CATEGORIES.map((cat) => {
    const actual = appearance.profile[cat];
    const std = appearance.baseline[cat];
    const r = childLayoutForTrace.ranges[cat];
    const clippedFields: ('w' | 'x' | 'y' | 'a' | 'gap')[] = [];
    for (const f of ['w', 'x', 'y', 'a', 'gap'] as const) {
      if (actual.id !== 'none' && (actual[f] <= r[f][0] || actual[f] >= r[f][1])) {
        // 境界値張り付き時はクリップ候補として通知（標準値自身が境界の場合を除く）
        if (actual[f] !== std[f]) clippedFields.push(f);
      }
    }
    return {
      category: cat,
      pickedFrom: pickedParentByCat[cat],
      fatherGene: father.appearance.genes[cat],
      motherGene: mother.appearance.genes[cat],
      childGene: appearance.genes[cat],
      childActual: actual,
      childStandard: std,
      clippedFields
    };
  });

  return {
    child,
    preview,
    triggeredRareRecipe,
    speciesSourceLabel,
    attrSourceLabel,
    statTraces,
    appearanceTraces,
    mutation,
    baseLifespanYears
  };
}

/**
 * デバッグ・引退検証用：引退時因子獲得判定（達成能力の種族基準比に応じて bit0..11 を追加付与、§5.3）
 */
export function simulateRetirementFactorGain(params: {
  monster: MonsterEntity;
  speciesDef: SpeciesDef;
  achievedRatio?: number;
  rng: ISeededRng;
}): MonsterEntity {
  const { monster, speciesDef, achievedRatio = 0.92, rng } = params;
  const updatedCurrent = monster.potentialStats.map((p) => round2(p * achievedRatio)) as StatTuple8;
  let mask = monster.factorMask32 >>> 0;

  for (let k = 0; k < 8; k++) {
    const baseB = speciesDef.tendency[k]! * 200;
    const ratio = updatedCurrent[k]! / baseB;
    const prob = clamp(0.08 + 0.55 * (ratio - 0.9), 0.02, 0.45);
    if (rng.nextFloat() < prob) {
      mask = (mask | (1 << k)) >>> 0;
    }
  }
  if (rng.nextFloat() < 0.12) {
    mask = (mask | (1 << (8 + monster.growthType))) >>> 0;
  }

  return {
    ...monster,
    lifeStage: 2,
    currentStats: updatedCurrent,
    factorMask32: mask >>> 0
  };
}
