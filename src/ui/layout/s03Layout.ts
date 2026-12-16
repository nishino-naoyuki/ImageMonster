import type { FacilityRecord } from '../../core/types/world.ts';

/**
 * S03 ホーム画面の施設レイヤ配置（1280×720 座標）。
 *
 * - 下絵：承認済みの共通背景（STEP2）`IMAMON_Claude_handoff/.../S03/current/background.png` を 1280×720 に縮小したもの。
 * - 施設：Lv 別の透過PNG（Lv5 は STEP3 承認、Lv1〜4 は 2026-12-12 Gemini 納品・確認待ち）を幅720pxに縮小したもの。
 * - 矩形：S03 モック（https://claude.ai/artifact/AC5fvhtXjppqMdV1deGnxD）と同じ値。Lv5 を STEP3 に重ねて実測した値で、
 *   Lv1〜5 は同じ矩形のまま差し替える。トレーニング Lv1〜4 だけはキャンバスが 1536×1024 なので別矩形。
 *   出典：reports/s03_facility_check/README_検査結果.md
 * - 描画順：奥の列（育成牧場・休養・医療）→ 手前の列（トレーニング・繁殖繋養）。
 */

export type FacilityKey = 'ranch' | 'rest' | 'medical' | 'training' | 'breeding';
type Rect = readonly [x: number, y: number, w: number, h: number];

export interface FacilityLayer {
  key: FacilityKey;
  name: string;
  lvField: keyof Pick<FacilityRecord, 'trainingLv' | 'nurseryLv' | 'restLv' | 'medicalLv' | 'breedingSlotLv'>;
  rect: Rect;
  /** Lv1〜4 用の別矩形（トレーニングのみ） */
  rectLv1to4?: Rect;
  /** 施設名ラベルの位置（ラベル上端の中心） */
  label: readonly [x: number, y: number];
}

export const S03_BACKGROUND = '/assets/s03/background.jpg';

export const S03_FACILITY_LAYERS: readonly FacilityLayer[] = [
  { key: 'ranch', name: '育成牧場', lvField: 'nurseryLv', rect: [130.0, 55.0, 301.0, 225.8], label: [342, 246] },
  { key: 'rest', name: '休養施設', lvField: 'restLv', rect: [524.0, 80.0, 289.0, 216.8], label: [670, 268] },
  { key: 'medical', name: '医療施設', lvField: 'medicalLv', rect: [899.0, 125.0, 285.5, 214.1], label: [987, 298] },
  {
    key: 'training',
    name: 'トレーニング施設',
    lvField: 'trainingLv',
    rect: [135.0, 290.0, 299.5, 224.6],
    rectLv1to4: [125.1, 294.9, 331.1, 220.7],
    label: [328, 483]
  },
  { key: 'breeding', name: '繁殖繋養施設', lvField: 'breedingSlotLv', rect: [849.0, 291.0, 321.5, 241.1], label: [998, 502] }
];

export function facilityImage(key: FacilityKey, lv: number): string {
  const safe = Math.min(5, Math.max(1, Math.round(lv)));
  return `/assets/s03/facilities/${key}_lv${safe}.png`;
}

export function facilityRect(layer: FacilityLayer, lv: number): Rect {
  return lv < 5 && layer.rectLv1to4 ? layer.rectLv1to4 : layer.rect;
}
