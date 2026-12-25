import { createAppearanceSnapshot } from './appearanceGenetics.ts';
import { Mulberry32Rng } from '../rng/seededRng.ts';
import type {
  AppearanceElementId,
  AppearancePartCategory,
  MonsterAppearanceSnapshot,
  SpeciesFaceLayout,
  SpeciesFaceProfile
} from '../types/appearance.ts';

/**
 * 他牧場（CPU）のモンスターの顔（2026-12-20 ユーザーの指摘「CPU の顔がワンパターンで、似た顔しかいない」）。
 *
 * これまで CPU は種族の標準顔そのままで描いていた。CPU の個体 ID から決まった乱数で、
 * 写真誕生（photoMonsterGenerator.ts）と同じやり方でパーツを選び、大きさ・位置・角度をずらす。
 * - パーツは種族ごとの「合うパーツ」（part_compatibility.json）から選ぶ。標準パーツは2割だけ出やすくする
 * - ずれ幅は写真誕生の 'standard' と同じ（サイズ±15%・位置・角度・間隔）
 * - セーブには持たず、ID から毎回同じ顔を作る（同じ子はどこで見ても同じ顔）
 */
const CATEGORIES: AppearancePartCategory[] = ['eyes', 'noses', 'mouths', 'ears', 'horns', 'crests'];
const DEV = { wPct: 0.15, xDelta: 0.8, yDelta: 2.5, eyeAngleDeg: 16.0, otherAngleDeg: 6.0, gapPct: 0.15 };
const STD_BIAS = 0.2;

export interface CpuFaceMasters {
  speciesDefaults: Record<string, SpeciesFaceProfile>;
  speciesLayouts: Record<string, SpeciesFaceLayout>;
  partCompatibility?: { species: Record<string, Partial<Record<AppearancePartCategory, string[]>>> };
}

function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

const clamp = (v: number, r: [number, number]) => Math.max(r[0], Math.min(r[1], Math.round(v * 100) / 100));

/** CPU の個体（seedKey＝個体 ID）の顔。seedKey が無いときは種族の標準顔 */
export function cpuFaceProfile(masters: CpuFaceMasters, speciesId: string, seedKey?: string | null): SpeciesFaceProfile {
  const baseline = masters.speciesDefaults[speciesId]!;
  const layout = masters.speciesLayouts[speciesId];
  if (!seedKey || !layout) return baseline;
  const rng = new Mulberry32Rng(seedOf(`cpu-face:${speciesId}:${seedKey}`));
  const compat = masters.partCompatibility?.species[speciesId];
  const profile = structuredClone(baseline);
  for (const cat of CATEGORIES) {
    const std = baseline[cat];
    const range = layout.ranges[cat];
    const pool = compat?.[cat]?.length ? compat[cat]! : [std.id];
    let id = std.id;
    if (!(pool.includes(std.id) && rng.nextFloat() < STD_BIAS)) id = pool[rng.nextInt(0, pool.length - 1)]!;
    if (id === 'none' || !range) {
      profile[cat] = { ...std, id };
      continue;
    }
    const maxAngle = cat === 'eyes' ? DEV.eyeAngleDeg : DEV.otherAngleDeg;
    const wScale = 1 + (rng.nextFloat() * 2 - 1) * DEV.wPct;
    const x = std.x + (rng.nextFloat() * 2 - 1) * DEV.xDelta;
    const y = std.y + (rng.nextFloat() * 2 - 1) * DEV.yDelta;
    const a = std.a + (rng.nextFloat() * 2 - 1) * maxAngle;
    const gapScale = 1 + (rng.nextFloat() * 2 - 1) * DEV.gapPct;
    const gapAdd = (rng.nextFloat() * 2 - 1) * (DEV.yDelta * 0.8);
    profile[cat] = {
      id,
      layout: std.layout,
      w: clamp(std.w * wScale, range.w),
      x: clamp(x, range.x),
      y: clamp(y, range.y),
      a: clamp(a, range.a),
      gap: clamp(std.gap > 0 ? std.gap * gapScale : std.gap + gapAdd, range.gap)
    };
  }
  return profile;
}

/** CPU の個体の外見スナップショット（顔は cpuFaceProfile、色は属性） */
export function cpuAppearanceSnapshot(masters: CpuFaceMasters, speciesId: string, element: AppearanceElementId, seedKey?: string | null): MonsterAppearanceSnapshot {
  const baseline = masters.speciesDefaults[speciesId]!;
  const layout = masters.speciesLayouts[speciesId]!;
  return createAppearanceSnapshot(speciesId, element, cpuFaceProfile(masters, speciesId, seedKey), baseline, layout);
}
