import type { ISeededRng } from '../rng/seededRng.ts';
import type {
  AppearanceElementId,
  AppearanceGeneticData,
  AppearancePartCategory,
  CommonPartDef,
  MonsterAppearanceSnapshot,
  PartPlacement,
  SpeciesFaceLayout,
  SpeciesFaceProfile
} from '../types/appearance.ts';

const CATEGORIES: AppearancePartCategory[] = [
  'eyes',
  'noses',
  'mouths',
  'ears',
  'horns',
  'crests'
];

const PAIR_CATEGORIES = new Set<AppearancePartCategory>(['eyes', 'ears', 'horns']);

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp2(v: number, range: [number, number]): number {
  return Math.max(range[0], Math.min(range[1], round2(v)));
}

export function isPartPaired(
  category: AppearancePartCategory,
  partId: string,
  layoutMode: PartPlacement['layout'],
  parts: Record<string, CommonPartDef>
): boolean {
  if (!PAIR_CATEGORIES.has(category)) return false;
  const def = parts[partId];
  if (!def || def.layout === 'single') return false;
  return layoutMode !== 'single';
}

/** 種族標準に対する個体の相対遺伝情報を算出する */
export function computeAppearanceGenes(
  profile: SpeciesFaceProfile,
  baseline: SpeciesFaceProfile
): AppearanceGeneticData {
  const genes = {} as AppearanceGeneticData;
  for (const k of CATEGORIES) {
    const p = profile[k];
    const b = baseline[k];
    genes[k] = {
      id: p.id,
      layout: p.layout,
      wRatio: b.w > 0 ? p.w / b.w : 1,
      xDelta: p.x - b.x,
      yDelta: p.y - b.y,
      aDelta: p.a - b.a,
      gapRatio: b.gap > 0 ? p.gap / b.gap : null,
      gapDelta: p.gap - b.gap,
      present: p.id !== 'none'
    };
  }
  return genes;
}

export function createAppearanceSnapshot(
  speciesId: string,
  element: AppearanceElementId,
  profile: SpeciesFaceProfile,
  baseline: SpeciesFaceProfile,
  layout: SpeciesFaceLayout,
  appearanceVersion = 19
): MonsterAppearanceSnapshot {
  return {
    appearanceVersion,
    speciesId,
    element,
    profile: structuredClone(profile),
    baseline: structuredClone(baseline),
    layout: structuredClone(layout),
    genes: computeAppearanceGenes(profile, baseline)
  };
}

/**
 * 両親の相対遺伝情報から子の外見スナップショットを生成する（V19相対値遺伝仕様）。
 * 親の絶対座標・絶対サイズを直接平均せず、各親の種族標準に対する相対値を子の種族標準へ適用する。
 */
export function breedAppearance(params: {
  father: MonsterAppearanceSnapshot;
  mother: MonsterAppearanceSnapshot;
  childSpeciesId: string;
  childElement: AppearanceElementId;
  speciesDefaults: Record<string, SpeciesFaceProfile>;
  speciesLayouts: Record<string, SpeciesFaceLayout>;
  commonParts: Record<string, CommonPartDef>;
  rng: ISeededRng;
}): MonsterAppearanceSnapshot {
  const { father, mother, childSpeciesId, childElement, speciesDefaults, speciesLayouts, commonParts, rng } = params;
  const childBaseline = speciesDefaults[childSpeciesId];
  const childLayout = speciesLayouts[childSpeciesId];
  if (!childBaseline || !childLayout) {
    throw new Error(`Unknown child speciesId: ${childSpeciesId}`);
  }

  const childProfile = structuredClone(childBaseline);

  for (const k of CATEGORIES) {
    const fg = father.genes[k];
    const mg = mother.genes[k];
    const std = childBaseline[k];
    const range = childLayout.ranges[k];

    const picked = rng.nextFloat() < 0.5 ? fg : mg;
    const active = [fg, mg].filter((g) => g.present);

    const avg = (getter: (g: typeof fg) => number): number =>
      active.length > 0 ? active.reduce((sum, g) => sum + getter(g), 0) / active.length : 0;

    const rawW = active.length > 0 ? std.w * avg((g) => g.wRatio) : std.w;
    const rawX = std.x + avg((g) => g.xDelta);
    const rawY = std.y + avg((g) => g.yDelta);
    const rawA = std.a + avg((g) => g.aDelta);

    let rawGap = std.gap;
    const pairedActive = active.filter((g) => isPartPaired(k, g.id, g.layout, commonParts));
    if (pairedActive.length > 0) {
      if (std.gap > 0 && pairedActive.every((g) => g.gapRatio !== null)) {
        rawGap =
          std.gap *
          (pairedActive.reduce((sum, g) => sum + (g.gapRatio as number), 0) / pairedActive.length);
      } else {
        rawGap =
          std.gap +
          pairedActive.reduce((sum, g) => sum + g.gapDelta, 0) / pairedActive.length;
      }
    }

    childProfile[k] = {
      id: picked.id,
      layout: picked.layout,
      w: clamp2(rawW, range.w),
      x: clamp2(rawX, range.x),
      y: clamp2(rawY, range.y),
      a: clamp2(rawA, range.a),
      gap: clamp2(rawGap, range.gap)
    };
  }

  return createAppearanceSnapshot(
    childSpeciesId,
    childElement,
    childProfile,
    childBaseline,
    childLayout,
    19
  );
}
