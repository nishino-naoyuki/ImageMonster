import { createAppearanceSnapshot } from '../appearance/appearanceGenetics.ts';
import { Mulberry32Rng } from '../rng/seededRng.ts';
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
  deriveAppearanceDigest,
  deriveInstanceDigest,
  digestToSeed32,
  hexToBytes,
  readBitsMsbFirst
} from './hashUtils.ts';
import { attrIdToAppearanceElement, type PhotoAnalysisResult } from './photoAnalyzerCore.ts';

/** 写真から作る個体の潜在能力：能力ごとの上限（B+）・A水準の個体の出る割合と倍率【仮決め 2026-12-16】 */
export const PHOTO_POT_CAP = 700;
export const PHOTO_RARE_RATE = 0.05;
export const PHOTO_RARE_MULT = 1.4;

export type PhotoPartSelectionMode = 'compatible' | 'species_default' | 'all_parts';
export type PhotoDeviationPreset = 'none' | 'mild' | 'standard' | 'wide';

export interface SpeciesPartCompatibilityMap {
  species: Record<string, Record<AppearancePartCategory, string[]>>;
}

export interface PhotoGenerationOptions {
  /** 無属性（attrId=7）の選出を許可するか（デフォルトfalse＝7属性） */
  allowNeutralAttribute?: boolean;
  /** 属性を手動オーバーライドする場合（デバッグ検証用、null/未指定時は写真色から決定） */
  overrideAttrId?: number | null;
  /** 1/256 で希少種プロト（ID 24）の誕生を許可するか（OPEN-S02、デフォルトtrue） */
  enableProto1In256?: boolean;
  /** プロト誕生を強制テストするか（デバッグ専用） */
  forceProto?: boolean;
  /** 顔パーツの選出方式（OPEN-S03） */
  partSelectionMode?: PhotoPartSelectionMode;
  /** 顔パーツサイズ・位置・角度の個体差揺らぎを付与するか（後方互換：false時は deviationPreset='none' 相当） */
  enableAppearanceJitter?: boolean;
  /** 種族標準からのずれ幅プリセット（デフォルト 'standard'：サイズ±20%・位置±6・角度±12°・間隔±20%） */
  deviationPreset?: PhotoDeviationPreset;
  /** 能力ごとの潜在の上限（省略時 PHOTO_POT_CAP）。牧場長のランクで上がる（DEC-20261218-03） */
  photoPotCap?: number;
  /** A 水準の個体が出る割合（省略時 PHOTO_RARE_RATE）。図鑑の節目の報酬で上がる（DEC-20261218-02） */
  rareRate?: number;
  /** 種族ID → 誕生時の能力因子の確率に足す値（図鑑で7属性そろった種族、DEC-20261218-02） */
  factorBonusBySpecies?: Record<string, number>;
}

export interface PhotoBirthContext {
  worldId: string;
  centerId: string;
  monsterId: string;
  name: string;
  birthDay: number;
  birthUtcMs: number;
}

export interface PhotoMonsterMasters {
  species: SpeciesDef[];
  attributes: AttributeDef[];
  speciesDefaults: Record<string, SpeciesFaceProfile>;
  speciesLayouts: Record<string, SpeciesFaceLayout>;
  commonParts: Record<string, CommonPartDef>;
  partCompatibility: SpeciesPartCompatibilityMap;
}

export interface PhotoBirthDebugTrace {
  photoHashHex: string;
  appearanceHashHex: string;
  instanceHashHex: string;
  protoRollByte: number;
  isProtoTriggered: boolean;
  growthTypeBits: string;
  baseLifespanYears: number;
  constitutionLifespanMult: number;
  speciesBaseStats: StatTuple8;
  partSelectionMode: PhotoPartSelectionMode;
}

const CATEGORIES: AppearancePartCategory[] = [
  'eyes',
  'noses',
  'mouths',
  'ears',
  'horns',
  'crests'
];

/** 基本寿命（6〜14年）確定分布 [2, 5, 10, 20, 26, 20, 10, 5, 2]%（v0.172 §1.1） */
export const BASE_LIFESPAN_YEARS = [6, 7, 8, 9, 10, 11, 12, 13, 14] as const;
export const BASE_LIFESPAN_WEIGHTS = [2, 5, 10, 20, 26, 20, 10, 5, 2] as const;

/** 体質（0:非常虚弱〜4:非常健康）の寿命倍率（v0.172 §1.13） */
export const CONSTITUTION_LIFESPAN_MULT: Record<Constitution, number> = {
  0: 0.3,
  1: 0.6,
  2: 1.0,
  3: 1.1,
  4: 1.2
};

/** 初代写真個体の体質基準分布（0:非常虚弱5%, 1:虚弱15%, 2:普通45%, 3:健康25%, 4:非常健康10%：§5.4） */
const INITIAL_CONSTITUTION_WEIGHTS: [number, number, number, number, number] = [5, 15, 45, 25, 10];

/** 安定度（1〜5）出現率 [10, 23, 35, 22, 10]%（§5.2） */
const STABILITY_WEIGHTS: [number, number, number, number, number] = [10, 23, 35, 22, 10];

/** 成長タイプ別基準パラメータ [P, L, E, D, decayRate]（月単位・§3.3） */
export const GROWTH_TYPE_REF_PARAMS: Record<GrowthType, GrowthParams5> = {
  0: [12, 12, 48, 48, 1.0], // 早熟
  1: [24, 12, 60, 60, 1.0], // 普通
  2: [42, 12, 72, 72, 1.0], // 晩成
  3: [30, 24, 84, 84, 1.0] // 持続
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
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

function nextStandardNormal(rng: Mulberry32Rng): number {
  const u1 = Math.max(1e-9, rng.nextFloat());
  const u2 = rng.nextFloat();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 写真解析結果（SHA-256・色特徴・印象スコア）から初代モンスターを生成する。
 * - 外見・種族・属性は `photoHashHex` のみから決定論的に再現（同一写真＝100%同一外見）。
 * - 潜在・成長タイプ（LIFE bit 16..17）・安定度・体質・寿命・因子・性別は `birthUtcMs + monsterId` 派生ハッシュから決定。
 */
export function generateMonsterFromPhoto(params: {
  analysis: PhotoAnalysisResult;
  context: PhotoBirthContext;
  masters: PhotoMonsterMasters;
  options?: PhotoGenerationOptions;
}): { monster: MonsterEntity; trace: PhotoBirthDebugTrace } {
  const { analysis, context, masters, options = {} } = params;
  const allowNeutral = options.allowNeutralAttribute ?? false;
  const enableProto = options.enableProto1In256 ?? true;
  const forceProto = options.forceProto ?? false;
  const partMode: PhotoPartSelectionMode = options.partSelectionMode ?? 'compatible';
  const enableJitter = options.enableAppearanceJitter ?? true;
  const deviationPreset: PhotoDeviationPreset = !enableJitter
    ? 'none'
    : (options.deviationPreset ?? 'standard');

  const DEVIATION_SPECS: Record<
    PhotoDeviationPreset,
    { wPct: number; xDelta: number; yDelta: number; eyeAngleDeg: number; otherAngleDeg: number; gapPct: number }
  > = {
    none: { wPct: 0, xDelta: 0, yDelta: 0, eyeAngleDeg: 0, otherAngleDeg: 0, gapPct: 0 },
    mild: { wPct: 0.08, xDelta: 0.4, yDelta: 1.5, eyeAngleDeg: 6.0, otherAngleDeg: 3.0, gapPct: 0.08 },
    standard: { wPct: 0.15, xDelta: 0.8, yDelta: 2.5, eyeAngleDeg: 16.0, otherAngleDeg: 6.0, gapPct: 0.15 },
    wide: { wPct: 0.25, xDelta: 1.5, yDelta: 4.0, eyeAngleDeg: 24.0, otherAngleDeg: 10.0, gapPct: 0.25 }
  };
  const devSpec = DEVIATION_SPECS[deviationPreset];

  const masterBytes = hexToBytes(analysis.photoHashHex);

  // 1. 外見・種族系（同一写真で100%固定）
  const speciesDigest = deriveAppearanceDigest(masterBytes, 'SPECIES', 19);
  const rarityDigest = deriveAppearanceDigest(masterBytes, 'RARITY', 19);
  const faceDigest = deriveAppearanceDigest(masterBytes, 'FACE_V19', 19);

  const protoRollByte = rarityDigest[0] ?? 1;
  const isProtoTriggered = forceProto || (enableProto && protoRollByte === 0);

  // PHOTO_GENOME §3: 5bitずつ走査し 0..17 が出たら確定、尽きたら剰余フォールバック
  let basicSpeciesNum = -1;
  for (let bitOffset = 0; bitOffset + 4 < 256; bitOffset += 5) {
    const candidate = readBitsMsbFirst(speciesDigest, bitOffset, bitOffset + 4);
    if (candidate <= 17) {
      basicSpeciesNum = candidate;
      break;
    }
  }
  if (basicSpeciesNum < 0) {
    basicSpeciesNum = (speciesDigest[0] ?? 0) % 18;
  }

  const speciesNumId = isProtoTriggered ? 24 : basicSpeciesNum;
  const speciesId = String(speciesNumId).padStart(2, '0');
  const speciesDef = masters.species.find((s) => s.id === speciesId);
  const baseline = masters.speciesDefaults[speciesId];
  const layout = masters.speciesLayouts[speciesId];
  if (!speciesDef || !baseline || !layout) {
    throw new Error(`Missing species master or V19 layout for speciesId=${speciesId}`);
  }

  // 属性決定（写真色ベース、無属性許可設定対応）
  let attrId: number;
  if (typeof options.overrideAttrId === 'number' && options.overrideAttrId >= 0 && options.overrideAttrId <= 7) {
    attrId = options.overrideAttrId;
  } else {
    attrId = allowNeutral
      ? analysis.color.recommended8AttrId
      : analysis.color.recommendedColoredAttrId;
  }
  const appearanceElement = attrIdToAppearanceElement(attrId, faceDigest[31] ?? 0);

  // V19 顔パーツ決定（同一写真で100%固定）
  const faceRng = new Mulberry32Rng(digestToSeed32(faceDigest, 0));
  const profile = structuredClone(baseline);
  const compatForSpecies = masters.partCompatibility.species[speciesId];

  const partsByCategory: Record<AppearancePartCategory, string[]> = {
    eyes: [],
    noses: [],
    mouths: [],
    ears: [],
    horns: [],
    crests: []
  };
  for (const part of Object.values(masters.commonParts)) {
    partsByCategory[part.category].push(part.id);
  }
  for (const cat of CATEGORIES) {
    partsByCategory[cat].sort();
  }

  for (const cat of CATEGORIES) {
    const std = baseline[cat];
    const range = layout.ranges[cat];

    let chosenId = std.id;
    if (partMode !== 'species_default') {
      const compatList = compatForSpecies?.[cat] ?? [std.id];
      const isFixedOrganDisabled = compatList.length === 1 && compatList[0] === 'none';

      let candidatePool: string[];
      if (partMode === 'all_parts') {
        candidatePool = isFixedOrganDisabled
          ? ['none']
          : [...partsByCategory[cat], ...(compatList.includes('none') ? ['none'] : [])];
      } else {
        candidatePool = compatList.length > 0 ? compatList : [std.id];
      }

      // 標準パーツを少し出やすくしつつ印象値で候補オフセットをシフト
      const useStdBias = candidatePool.includes(std.id) && faceRng.nextFloat() < 0.35;
      if (!useStdBias && candidatePool.length > 0) {
        const impShift =
          analysis.impression.dominant === 'cool'
            ? 1
            : analysis.impression.dominant === 'creepy'
              ? 2
              : 0;
        const idx = (faceRng.nextInt(0, candidatePool.length - 1) + impShift) % candidatePool.length;
        chosenId = candidatePool[idx]!;
      }
    }

    if (chosenId === 'none' || deviationPreset === 'none') {
      profile[cat] = {
        ...std,
        id: chosenId
      };
      continue;
    }

    const wScale = 1 + (faceRng.nextFloat() * 2 - 1) * devSpec.wPct;
    const xJitter = (faceRng.nextFloat() * 2 - 1) * devSpec.xDelta;
    const yJitter = (faceRng.nextFloat() * 2 - 1) * devSpec.yDelta;
    const maxAngle = cat === 'eyes' ? devSpec.eyeAngleDeg : devSpec.otherAngleDeg;
    const aJitter = (faceRng.nextFloat() * 2 - 1) * maxAngle;
    const gapScale = 1 + (faceRng.nextFloat() * 2 - 1) * devSpec.gapPct;
    const gapAdd = (faceRng.nextFloat() * 2 - 1) * (devSpec.yDelta * 0.8);

    profile[cat] = {
      id: chosenId,
      layout: std.layout,
      w: clamp(round2(std.w * wScale), range.w[0], range.w[1]),
      x: clamp(round2(std.x + xJitter), range.x[0], range.x[1]),
      y: clamp(round2(std.y + yJitter), range.y[0], range.y[1]),
      a: clamp(round2(std.a + aJitter), range.a[0], range.a[1]),
      gap: clamp(
        round2(std.gap > 0 ? std.gap * gapScale : std.gap + gapAdd),
        range.gap[0],
        range.gap[1]
      )
    };
  }

  const appearance = createAppearanceSnapshot(
    speciesId,
    appearanceElement,
    profile,
    baseline,
    layout,
    19
  );

  // 2. 非外見個体特性（birthUtcMs + monsterId を含む派生ハッシュから決定）
  const genderDigest = deriveInstanceDigest(masterBytes, 'GENDER', context.birthUtcMs, context.monsterId);
  const lifeDigest = deriveInstanceDigest(masterBytes, 'LIFE', context.birthUtcMs, context.monsterId);
  const potentialDigest = deriveInstanceDigest(masterBytes, 'POTENTIAL', context.birthUtcMs, context.monsterId);

  const sex = (readBitsMsbFirst(genderDigest, 0, 0) & 1) as 0 | 1;

  // v0.172 §1.2 確定: LIFE bit 16〜17（00=早熟, 01=普通, 10=晩成, 11=持続）
  const growthBitsVal = readBitsMsbFirst(lifeDigest, 16, 17);
  const growthType = (growthBitsVal & 0b11) as GrowthType;
  const growthTypeBits = growthBitsVal.toString(2).padStart(2, '0');

  const lifeRng = new Mulberry32Rng(digestToSeed32(lifeDigest, 4));
  const potRng = new Mulberry32Rng(digestToSeed32(potentialDigest, 0));

  const constitution = weightedIndex(lifeRng, INITIAL_CONSTITUTION_WEIGHTS) as Constitution;
  const baseLifespanYears = BASE_LIFESPAN_YEARS[weightedIndex(lifeRng, BASE_LIFESPAN_WEIGHTS)]!;
  const constitutionLifespanMult = CONSTITUTION_LIFESPAN_MULT[constitution];
  const lifespanDays = Math.max(350, Math.round(baseLifespanYears * constitutionLifespanMult * 350));

  const stability = (weightedIndex(lifeRng, STABILITY_WEIGHTS) + 1) as 1 | 2 | 3 | 4 | 5;

  // 成長5項目（基準±5%の微小個体差、P>0, L>=4, E>P+L を保証）
  const refG = GROWTH_TYPE_REF_PARAMS[growthType];
  const pMonth = round2(Math.max(6, refG[0] * (1 + (lifeRng.nextFloat() * 2 - 1) * 0.05)));
  const lMonth = round2(Math.max(4, refG[1] * (1 + (lifeRng.nextFloat() * 2 - 1) * 0.05)));
  const eMonth = round2(Math.max(pMonth + lMonth + 6, refG[2] * (1 + (lifeRng.nextFloat() * 2 - 1) * 0.05)));
  const dMonth = round2(Math.max(pMonth + lMonth, refG[3] * (1 + (lifeRng.nextFloat() * 2 - 1) * 0.05)));
  const decayRate = round2(clamp(refG[4] * (1 + (lifeRng.nextFloat() * 2 - 1) * 0.08), 0.75, 1.25));
  const growthParams: GrowthParams5 = [pMonth, lMonth, eMonth, dMonth, decayRate];

  // 潜在8能力（種族傾向×200を基準に N(1.0, 0.05) を 0.70..1.30 クランプ）＆初期実能力 0.2P
  const speciesBaseStats = speciesDef.tendency.map((t) => t * 200) as StatTuple8;
  const potentialStats = [0, 0, 0, 0, 0, 0, 0, 0] as StatTuple8;
  const currentStats = [0, 0, 0, 0, 0, 0, 0, 0] as StatTuple8;
  let factorMask32 = 0;

  // 写真の個体の潜在能力は原則 B+ まで（能力ごとに PHOTO_POT_CAP）。約5%だけ A 水準まで出る【仮決め 2026-12-16：高性能な個体は配合で出す】
  const rarePhoto = potRng.nextFloat() < (options.rareRate ?? PHOTO_RARE_RATE);
  const factorBonus = options.factorBonusBySpecies?.[speciesId] ?? 0;
  for (let i = 0; i < 8; i++) {
    const baseB = speciesBaseStats[i]!;
    const ratio = clamp(1 + nextStandardNormal(potRng) * 0.05, 0.7, 1.3);
    const pot = round2(rarePhoto ? baseB * ratio * PHOTO_RARE_MULT : Math.min(options.photoPotCap ?? PHOTO_POT_CAP, baseB * ratio));
    potentialStats[i] = pot;
    currentStats[i] = round2(pot * 0.2);

    // 誕生時能力因子抽選（§6.1 試験式 clamp(0.05 + 0.5*(R-1), 0, 0.30)）
    const factorProb = clamp(0.05 + 0.5 * (pot / baseB - 1), 0, 0.3) + factorBonus;
    if (potRng.nextFloat() < factorProb) {
      factorMask32 = (factorMask32 | (1 << i)) >>> 0;
    }
  }

  // 成長因子（bit 8..11、暫定5%）
  if (potRng.nextFloat() < 0.05) {
    factorMask32 = (factorMask32 | (1 << (8 + growthType))) >>> 0;
  }

  const monster: MonsterEntity = {
    monsterId: context.monsterId,
    worldId: context.worldId,
    centerId: context.centerId,
    originCenterId: context.centerId,
    name: context.name,
    sex,
    lifeStage: 0,
    speciesId,
    attrId,
    lineageId: speciesNumId, // 初代は自身の種族＋「系」（§5.5）
    sireId: null,
    damId: null,
    generation: 1,
    birthDay: context.birthDay,
    birthUtcMs: context.birthUtcMs,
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

  return {
    monster,
    trace: {
      photoHashHex: analysis.photoHashHex,
      appearanceHashHex: toHex(faceDigest),
      instanceHashHex: toHex(potentialDigest),
      protoRollByte,
      isProtoTriggered,
      growthTypeBits,
      baseLifespanYears,
      constitutionLifespanMult,
      speciesBaseStats,
      partSelectionMode: partMode
    }
  };
}
