import type { NicksMatrix } from '../master/masterValidator.ts';
import type {
  Constitution,
  GrowthParams5,
  MonsterEntity,
  PedigreeNode,
  StatTuple8
} from '../types/monster.ts';

export interface PedigreeEntry {
  monsterId: string;
  name: string;
  sireId: string | null;
  damId: string | null;
  speciesId: string;
  speciesNumId: number;
  attrId: number;
  lineageId: number;
  potentialStats: StatTuple8;
  growthParams: GrowthParams5;
  stability: 1 | 2 | 3 | 4 | 5;
  constitution: Constitution;
  factorMask32: number;
}

export type PedigreeLookup = (monsterId: string) => PedigreeEntry | undefined;

export function monsterToPedigreeEntry(m: MonsterEntity): PedigreeEntry {
  return {
    monsterId: m.monsterId,
    name: m.name,
    sireId: m.sireId,
    damId: m.damId,
    speciesId: m.speciesId,
    speciesNumId: parseInt(m.speciesId, 10),
    attrId: m.attrId,
    lineageId: m.lineageId,
    potentialStats: [...m.potentialStats] as StatTuple8,
    growthParams: [...m.growthParams] as GrowthParams5,
    stability: m.stability,
    constitution: m.constitution,
    factorMask32: m.factorMask32 >>> 0
  };
}

export function nodeToPedigreeEntry(n: PedigreeNode, name = n.monsterId, constitution: Constitution = 2): PedigreeEntry {
  return {
    monsterId: n.monsterId,
    name,
    sireId: n.sireId,
    damId: n.damId,
    speciesId: n.speciesId,
    speciesNumId: parseInt(n.speciesId, 10),
    attrId: n.attrId,
    lineageId: n.lineageId,
    potentialStats: Array.from(n.potentialStats) as StatTuple8,
    growthParams: Array.from(n.growthParams) as GrowthParams5,
    stability: n.stability,
    constitution,
    factorMask32: n.factorMask32 >>> 0
  };
}

export interface AncestorSlot {
  /** 0..61（0=父, 1=母, 2..5=2代, 6..13=3代, 14..29=4代, 30..61=5代） */
  slotIndex: number;
  /** 1..5 */
  generation: 1 | 2 | 3 | 4 | 5;
  side: 'paternal' | 'maternal';
  /** 例: '父', '母父', '父父母' */
  pathLabel: string;
  entry: PedigreeEntry | null;
}

/** 子から見た5代62枠の祖先配列を構築する */
export function build5GenAncestorSlots(
  sireId: string | null,
  damId: string | null,
  lookup: PedigreeLookup
): AncestorSlot[] {
  const slots: AncestorSlot[] = new Array<AncestorSlot>(62);

  const setSlot = (
    idx: number,
    gen: 1 | 2 | 3 | 4 | 5,
    side: 'paternal' | 'maternal',
    label: string,
    id: string | null
  ) => {
    const entry = id ? (lookup(id) ?? null) : null;
    slots[idx] = { slotIndex: idx, generation: gen, side, pathLabel: label, entry };
  };

  setSlot(0, 1, 'paternal', '父', sireId);
  setSlot(1, 1, 'maternal', '母', damId);

  for (let gen = 2 as 2 | 3 | 4 | 5; gen <= 5; gen = (gen + 1) as 2 | 3 | 4 | 5) {
    const prevStart = (1 << (gen - 1)) - 2;
    const prevCount = 1 << (gen - 1);
    const curStart = (1 << gen) - 2;

    for (let i = 0; i < prevCount; i++) {
      const parentSlot = slots[prevStart + i]!;
      const side = parentSlot.side;
      const sireChildIdx = curStart + i * 2;
      const damChildIdx = curStart + i * 2 + 1;
      setSlot(
        sireChildIdx,
        gen,
        side,
        `${parentSlot.pathLabel}父`,
        parentSlot.entry?.sireId ?? null
      );
      setSlot(
        damChildIdx,
        gen,
        side,
        `${parentSlot.pathLabel}母`,
        parentSlot.entry?.damId ?? null
      );
    }
  }

  return slots;
}

function collectAllAncestorsWithDepth(
  rootId: string,
  lookup: PedigreeLookup,
  maxDepth = 64
): Map<string, number> {
  const visited = new Map<string, number>();
  const queue: { id: string; depth: number }[] = [];
  const root = lookup(rootId);
  if (!root) return visited;
  if (root.sireId) queue.push({ id: root.sireId, depth: 1 });
  if (root.damId) queue.push({ id: root.damId, depth: 1 });

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const existing = visited.get(cur.id);
    if (existing !== undefined && existing <= cur.depth) continue;
    visited.set(cur.id, cur.depth);
    if (cur.depth >= maxDepth) continue;
    const node = lookup(cur.id);
    if (node?.sireId) queue.push({ id: node.sireId, depth: cur.depth + 1 });
    if (node?.damId) queue.push({ id: node.damId, depth: cur.depth + 1 });
  }
  return visited;
}

/**
 * 1×2（親子）、1×3（祖父母・孫）、および全世代の直系祖先配合禁止チェック（v0.172 §5.4）。
 * 2×2（両親共通の兄弟・片親共通の半兄弟）は直系ではないため許可される。
 */
export function checkForbiddenRelationship(
  fatherId: string,
  motherId: string,
  lookup: PedigreeLookup
): { forbidden: boolean; reason: string | null } {
  if (fatherId === motherId) {
    return { forbidden: true, reason: '同一個体同士は配合できません' };
  }
  const fatherAnc = collectAllAncestorsWithDepth(fatherId, lookup);
  const motherDepthInFather = fatherAnc.get(motherId);
  if (motherDepthInFather !== undefined) {
    if (motherDepthInFather === 1) return { forbidden: true, reason: '1×2（母と息子）の直系配合は禁止です' };
    if (motherDepthInFather === 2) return { forbidden: true, reason: '1×3（祖母と孫）の直系配合は禁止です' };
    return { forbidden: true, reason: `直系祖先との配合（1×${motherDepthInFather + 1}）は禁止です` };
  }
  const motherAnc = collectAllAncestorsWithDepth(motherId, lookup);
  const fatherDepthInMother = motherAnc.get(fatherId);
  if (fatherDepthInMother !== undefined) {
    if (fatherDepthInMother === 1) return { forbidden: true, reason: '1×2（父と娘）の直系配合は禁止です' };
    if (fatherDepthInMother === 2) return { forbidden: true, reason: '1×3（祖父と孫）の直系配合は禁止です' };
    return { forbidden: true, reason: `直系祖先との配合（1×${fatherDepthInMother + 1}）は禁止です` };
  }
  return { forbidden: false, reason: null };
}

export interface InbreedingCrossDetail {
  ancestorId: string;
  ancestorName: string;
  speciesId: string;
  factorMask32: number;
  paternalGen: number;
  maternalGen: number;
  crossLabel: string;
  coiContribution: number;
  paternalSlotIndices: number[];
  maternalSlotIndices: number[];
}

export type InbreedingTableRank = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface InbreedingAnalysis {
  isOutbreed: boolean;
  crosses: InbreedingCrossDetail[];
  /** 共通祖先に属する全スロットインデックス集合（因子重み2.0倍判定用） */
  sharedSlotIndices: Set<number>;
  /** 5代打ち切り近交係数（%ではなく 0..1 比率、例: 2×3 = 0.0625） */
  totalCoi: number;
  /** §5.4 の9段階体質テーブルインデックス（0:アウトブリード〜8:2×2兄弟） */
  tableRank: InbreedingTableRank;
  rankLabel: string;
  /** 変動幅倍率（1.00 〜 1.50） */
  widthMultiplier: number;
}

const INBREEDING_RANK_LABELS: Record<InbreedingTableRank, string> = {
  0: 'アウトブリード',
  1: '5×5 相当',
  2: '4×5 相当',
  3: '3×5・4×4 相当',
  4: '2×5・3×4 相当',
  5: '2×4・3×3 相当',
  6: '2×3 相当',
  7: '2×2（半兄弟）相当',
  8: '2×2（全兄弟）相当'
};

const INBREEDING_WIDTH_MULTS: Record<InbreedingTableRank, number> = {
  0: 1.0,
  1: 1.05,
  2: 1.075,
  3: 1.125,
  4: 1.175,
  5: 1.25,
  6: 1.375,
  7: 1.5,
  8: 1.5
};

function getChildSlotIndices(slotIdx: number): [number, number] | null {
  const sireSlot = slotIdx * 2 + 2;
  const damSlot = slotIdx * 2 + 3;
  if (damSlot >= 62) return null;
  return [sireSlot, damSlot];
}

function markSubtreeSlots(rootSlotIdx: number, out: Set<number>): void {
  const ch = getChildSlotIndices(rootSlotIdx);
  if (!ch) return;
  out.add(ch[0]);
  out.add(ch[1]);
  markSubtreeSlots(ch[0], out);
  markSubtreeSlots(ch[1], out);
}

/**
 * 5代血統内の共通祖先（インブリードクロス）を検出する（§5.4 C案：同一血縁経路の二重計算除外）。
 */
export function detectInbreedingCrosses(slots62: readonly AncestorSlot[]): InbreedingAnalysis {
  const patById = new Map<string, number[]>();
  const matById = new Map<string, number[]>();

  for (const s of slots62) {
    if (!s.entry) continue;
    const map = s.side === 'paternal' ? patById : matById;
    const arr = map.get(s.entry.monsterId);
    if (arr) arr.push(s.slotIndex);
    else map.set(s.entry.monsterId, [s.slotIndex]);
  }

  const rawSharedIds = new Set<string>();
  const sharedSlotIndices = new Set<number>();
  for (const [id, pSlots] of patById) {
    const mSlots = matById.get(id);
    if (mSlots && mSlots.length > 0) {
      rawSharedIds.add(id);
      for (const idx of pSlots) sharedSlotIndices.add(idx);
      for (const idx of mSlots) sharedSlotIndices.add(idx);
    }
  }

  if (rawSharedIds.size === 0) {
    return {
      isOutbreed: true,
      crosses: [],
      sharedSlotIndices,
      totalCoi: 0,
      tableRank: 0,
      rankLabel: INBREEDING_RANK_LABELS[0],
      widthMultiplier: 1.0
    };
  }

  // 共通祖先スロットの配下（同一血縁経路上のさらに古い祖先）をマークし二重計算を除外（§5.4 C案）
  const shadowedPatSlots = new Set<number>();
  const shadowedMatSlots = new Set<number>();
  for (const id of rawSharedIds) {
    for (const pIdx of patById.get(id) ?? []) markSubtreeSlots(pIdx, shadowedPatSlots);
    for (const mIdx of matById.get(id) ?? []) markSubtreeSlots(mIdx, shadowedMatSlots);
  }

  const crosses: InbreedingCrossDetail[] = [];
  let totalCoi = 0;

  for (const id of rawSharedIds) {
    const activePat = (patById.get(id) ?? []).filter((idx) => !shadowedPatSlots.has(idx));
    const activeMat = (matById.get(id) ?? []).filter((idx) => !shadowedMatSlots.has(idx));
    if (activePat.length === 0 || activeMat.length === 0) continue;

    let coi = 0;
    let minPatGen = 99;
    let minMatGen = 99;
    for (const pIdx of activePat) {
      const pg = slots62[pIdx]!.generation;
      if (pg < minPatGen) minPatGen = pg;
      for (const mIdx of activeMat) {
        const mg = slots62[mIdx]!.generation;
        if (mg < minMatGen) minMatGen = mg;
        coi += Math.pow(0.5, pg + mg - 1);
      }
    }

    totalCoi += coi;
    const sampleEntry = slots62[activePat[0]!]!.entry!;
    const g1 = Math.min(minPatGen, minMatGen);
    const g2 = Math.max(minPatGen, minMatGen);
    crosses.push({
      ancestorId: id,
      ancestorName: sampleEntry.name,
      speciesId: sampleEntry.speciesId,
      factorMask32: sampleEntry.factorMask32,
      paternalGen: minPatGen,
      maternalGen: minMatGen,
      crossLabel: `${g1}×${g2}`,
      coiContribution: coi,
      paternalSlotIndices: activePat,
      maternalSlotIndices: activeMat
    });
  }

  crosses.sort((a, b) => b.coiContribution - a.coiContribution);

  // §5.4 テーブル閾値（0.1953%, 0.3906%, 0.7813%, 1.5625%, 3.125%, 6.25%, 12.5%, 25%）へ分類
  let tableRank: InbreedingTableRank = 1;
  if (totalCoi >= 0.24) tableRank = 8; // 2×2 全兄弟 (25%)
  else if (totalCoi >= 0.12) tableRank = 7; // 2×2 半兄弟 (12.5%)
  else if (totalCoi >= 0.06) tableRank = 6; // 2×3 (6.25%)
  else if (totalCoi >= 0.03) tableRank = 5; // 2×4・3×3 (3.125%)
  else if (totalCoi >= 0.015) tableRank = 4; // 2×5・3×4 (1.5625%)
  else if (totalCoi >= 0.0075) tableRank = 3; // 3×5・4×4 (0.7813%)
  else if (totalCoi >= 0.0038) tableRank = 2; // 4×5 (0.3906%)
  else tableRank = 1; // 5×5 (0.1953%)

  return {
    isOutbreed: false,
    crosses,
    sharedSlotIndices,
    totalCoi,
    tableRank,
    rankLabel: INBREEDING_RANK_LABELS[tableRank],
    widthMultiplier: INBREEDING_WIDTH_MULTS[tableRank]
  };
}

/**
 * 父方直系5代（父・父父・父父父・4代・5代）の実際の種族に [5, 4, 3, 3, 3] 点を集計し系統IDを決定（§5.5確定）。
 * 同点の場合は近い世代に現れる種族を優先する。
 */
export function resolvePaternalLineage(
  slots62: readonly AncestorSlot[],
  fallbackSpeciesNumId: number
): { lineageId: number; pointsBySpecies: Record<number, number>; earliestGenBySpecies: Record<number, number> } {
  const directSlotIndices = [0, 2, 6, 14, 30] as const;
  const weights = [5, 4, 3, 3, 3] as const;

  const pointsBySpecies: Record<number, number> = {};
  const earliestGenBySpecies: Record<number, number> = {};
  let hasAny = false;

  for (let i = 0; i < directSlotIndices.length; i++) {
    const slot = slots62[directSlotIndices[i]!];
    const entry = slot?.entry;
    if (!entry) continue;
    hasAny = true;
    const sp = entry.speciesNumId;
    pointsBySpecies[sp] = (pointsBySpecies[sp] ?? 0) + weights[i]!;
    if (earliestGenBySpecies[sp] === undefined) {
      earliestGenBySpecies[sp] = i + 1;
    }
  }

  if (!hasAny) {
    return {
      lineageId: fallbackSpeciesNumId,
      pointsBySpecies: { [fallbackSpeciesNumId]: 5 },
      earliestGenBySpecies: { [fallbackSpeciesNumId]: 0 }
    };
  }

  let bestSpecies = fallbackSpeciesNumId;
  let bestPoints = -1;
  let bestGen = 99;
  for (const [spStr, pts] of Object.entries(pointsBySpecies)) {
    const sp = Number(spStr);
    const gen = earliestGenBySpecies[sp] ?? 99;
    if (pts > bestPoints || (pts === bestPoints && gen < bestGen)) {
      bestPoints = pts;
      bestGen = gen;
      bestSpecies = sp;
    }
  }

  return { lineageId: bestSpecies, pointsBySpecies, earliestGenBySpecies };
}

export type NicksCategory = 'double' | 'single' | 'none' | 'reverse';

export interface NicksEvaluation {
  category: NicksCategory;
  label: string;
  fatherLineageName: string;
  motherLineageName: string;
  pgfLineageName: string | null;
  mgfLineageName: string | null;
  primaryRelation: string;
  secondaryRelation: string | null;
  /** 優秀な遺伝元（A > B）に対する抽選重み（1.0 / 1.1 / 1.2） */
  eliteSourceWeight: number;
}

/**
 * 正式ニックス相性表（imamon_nicks_balanced.csv）からシングル/ダブル/逆/なしを判定（§5.6, §6.3.18）。
 */
export function evaluatePairNicks(params: {
  fatherLineageId: number;
  motherLineageId: number;
  paternalGrandfatherLineageId: number | null;
  maternalGrandfatherLineageId: number | null;
  nicksMatrix: NicksMatrix;
}): NicksEvaluation {
  const {
    fatherLineageId,
    motherLineageId,
    paternalGrandfatherLineageId,
    maternalGrandfatherLineageId,
    nicksMatrix
  } = params;

  const fName = nicksMatrix.lineages[fatherLineageId] ?? '';
  const mName = nicksMatrix.lineages[motherLineageId] ?? '';
  const pgfName =
    paternalGrandfatherLineageId !== null ? (nicksMatrix.lineages[paternalGrandfatherLineageId] ?? null) : null;
  const mgfName =
    maternalGrandfatherLineageId !== null ? (nicksMatrix.lineages[maternalGrandfatherLineageId] ?? null) : null;

  const primaryRel = nicksMatrix.relations[fName]?.[mName] ?? 'none';
  const secondaryRel =
    pgfName && mgfName ? (nicksMatrix.relations[pgfName]?.[mgfName] ?? 'none') : null;

  if (primaryRel === 'negative') {
    return {
      category: 'reverse',
      label: '逆ニックス',
      fatherLineageName: fName,
      motherLineageName: mName,
      pgfLineageName: pgfName,
      mgfLineageName: mgfName,
      primaryRelation: primaryRel,
      secondaryRelation: secondaryRel,
      eliteSourceWeight: 1.0
    };
  }

  if (primaryRel === 'positive') {
    const isSameUnorderedPair =
      paternalGrandfatherLineageId !== null &&
      maternalGrandfatherLineageId !== null &&
      ((paternalGrandfatherLineageId === fatherLineageId &&
        maternalGrandfatherLineageId === motherLineageId) ||
        (paternalGrandfatherLineageId === motherLineageId &&
          maternalGrandfatherLineageId === fatherLineageId));

    if (secondaryRel === 'positive' && !isSameUnorderedPair) {
      return {
        category: 'double',
        label: 'ダブルニックス',
        fatherLineageName: fName,
        motherLineageName: mName,
        pgfLineageName: pgfName,
        mgfLineageName: mgfName,
        primaryRelation: primaryRel,
        secondaryRelation: secondaryRel,
        eliteSourceWeight: 1.2
      };
    }

    return {
      category: 'single',
      label: 'シングルニックス',
      fatherLineageName: fName,
      motherLineageName: mName,
      pgfLineageName: pgfName,
      mgfLineageName: mgfName,
      primaryRelation: primaryRel,
      secondaryRelation: secondaryRel,
      eliteSourceWeight: 1.1
    };
  }

  return {
    category: 'none',
    label: primaryRel === 'same' ? '同系統（相性なし）' : '相性なし',
    fatherLineageName: fName,
    motherLineageName: mName,
    pgfLineageName: pgfName,
    mgfLineageName: mgfName,
    primaryRelation: primaryRel,
    secondaryRelation: secondaryRel,
    eliteSourceWeight: 1.0
  };
}

export interface RareRecipeStatus {
  speciesId: string;
  speciesName: string;
  rarity: number;
  maxGeneration: 2 | 3 | 4 | 5;
  requiredSpeciesIds: string[];
  birthRate: number;
  satisfied: boolean;
  detail: string;
}

export interface RareRecipeDef {
  speciesId: string;
  speciesName: string;
  rarity: number;
  maxGeneration: 2 | 3 | 4 | 5;
  requiredSpeciesIds: string[];
  birthRate: number;
  rule: 'two_separate' | 'two_separate_ghost34' | 'three_both_sides';
}

/** v0.172 §3.4 承認済みの特殊種族6レシピ（高希少度順） */
export const RARE_RECIPES: readonly RareRecipeDef[] = [
  {
    speciesId: '18',
    speciesName: 'ドラゴン',
    rarity: 5,
    maxGeneration: 5,
    requiredSpeciesIds: ['00', '01', '09'], // 怪獣・鳥・蛇
    birthRate: 0.05,
    rule: 'three_both_sides'
  },
  {
    speciesId: '20',
    speciesName: 'フェニックス',
    rarity: 4,
    maxGeneration: 4,
    requiredSpeciesIds: ['01', '13'], // 鳥・ゴースト
    birthRate: 0.1,
    rule: 'two_separate_ghost34'
  },
  {
    speciesId: '23',
    speciesName: '多頭獣',
    rarity: 3,
    maxGeneration: 3,
    requiredSpeciesIds: ['00', '09', '16'], // 怪獣・蛇・触手
    birthRate: 0.15,
    rule: 'three_both_sides'
  },
  {
    speciesId: '22',
    speciesName: '幻獣',
    rarity: 3,
    maxGeneration: 3,
    requiredSpeciesIds: ['02', '17'], // フェアリー・有蹄類
    birthRate: 0.2,
    rule: 'two_separate'
  },
  {
    speciesId: '19',
    speciesName: 'グリフォン',
    rarity: 2,
    maxGeneration: 3,
    requiredSpeciesIds: ['05', '01'], // 猫・鳥
    birthRate: 0.25,
    rule: 'two_separate'
  },
  {
    speciesId: '21',
    speciesName: '機獣',
    rarity: 1,
    maxGeneration: 2,
    requiredSpeciesIds: ['12', '04'], // 機械・犬
    birthRate: 0.3,
    rule: 'two_separate'
  }
];

/**
 * 子の5代祖先スロットから希少種6レシピの成立状況を判定する（§3.4）。
 */
export function evaluateRareSpeciesRecipes(slots62: readonly AncestorSlot[]): RareRecipeStatus[] {
  return RARE_RECIPES.map((def) => {
    const withinRange = slots62.filter((s) => s.entry && s.generation <= def.maxGeneration);
    const patSet = new Set<string>();
    const matSet = new Set<string>();
    let hasAtMaxDepth = false;
    let hasGhostAt3Or4 = false;

    for (const s of withinRange) {
      const sp = s.entry!.speciesId;
      if (s.side === 'paternal') patSet.add(sp);
      else matSet.add(sp);

      if (s.generation === def.maxGeneration && def.requiredSpeciesIds.includes(sp)) {
        hasAtMaxDepth = true;
      }
      if (sp === '13' && (s.generation === 3 || s.generation === 4)) {
        hasGhostAt3Or4 = true;
      }
    }

    if (!hasAtMaxDepth) {
      return {
        speciesId: def.speciesId,
        speciesName: def.speciesName,
        rarity: def.rarity,
        maxGeneration: def.maxGeneration,
        requiredSpeciesIds: def.requiredSpeciesIds,
        birthRate: def.birthRate,
        satisfied: false,
        detail: `${def.maxGeneration}代目に必要種族が未存在`
      };
    }

    if (def.rule === 'two_separate' || def.rule === 'two_separate_ghost34') {
      const [a, b] = def.requiredSpeciesIds as [string, string];
      const separateOk = (patSet.has(a) && matSet.has(b)) || (patSet.has(b) && matSet.has(a));
      if (!separateOk) {
        return {
          speciesId: def.speciesId,
          speciesName: def.speciesName,
          rarity: def.rarity,
          maxGeneration: def.maxGeneration,
          requiredSpeciesIds: def.requiredSpeciesIds,
          birthRate: def.birthRate,
          satisfied: false,
          detail: '父方・母方に必要2種族が別々に存在しない'
        };
      }
      if (def.rule === 'two_separate_ghost34' && !hasGhostAt3Or4) {
        return {
          speciesId: def.speciesId,
          speciesName: def.speciesName,
          rarity: def.rarity,
          maxGeneration: def.maxGeneration,
          requiredSpeciesIds: def.requiredSpeciesIds,
          birthRate: def.birthRate,
          satisfied: false,
          detail: 'ゴーストが3〜4代目に未存在'
        };
      }
      return {
        speciesId: def.speciesId,
        speciesName: def.speciesName,
        rarity: def.rarity,
        maxGeneration: def.maxGeneration,
        requiredSpeciesIds: def.requiredSpeciesIds,
        birthRate: def.birthRate,
        satisfied: true,
        detail: `条件成立（誕生率 ${Math.round(def.birthRate * 100)}%）`
      };
    }

    // three_both_sides
    const allPresent = def.requiredSpeciesIds.every((sp) => patSet.has(sp) || matSet.has(sp));
    const patHasReq = def.requiredSpeciesIds.some((sp) => patSet.has(sp));
    const matHasReq = def.requiredSpeciesIds.some((sp) => matSet.has(sp));
    const ok = allPresent && patHasReq && matHasReq;
    return {
      speciesId: def.speciesId,
      speciesName: def.speciesName,
      rarity: def.rarity,
      maxGeneration: def.maxGeneration,
      requiredSpeciesIds: def.requiredSpeciesIds,
      birthRate: def.birthRate,
      satisfied: ok,
      detail: ok
        ? `条件成立（誕生率 ${Math.round(def.birthRate * 100)}%）`
        : '必要3種族の網羅または父母両側への分布が未達'
    };
  });
}
