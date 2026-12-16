/**
 * S03 ホームの下絵を、活動拠点の地域と月で切り替える（2026-12-13）。
 * 画像の決まり・プロンプト：docs/design/22_牧場背景の季節・地域差分プロンプト（コピペ用）.md
 *
 * - 気候：北国＝ノルミチア、南国＝シコルテ・ツクシオン、ほかは温帯。
 * - 季節：春 3〜5月、夏 6〜8月、秋 9〜11月、冬 12〜2月。
 * - 月だけの特別版（北国1月・温帯4月・温帯6月・南国8月）があればそれを先に使う。
 * - どれも構図は共通の下絵（S03_BACKGROUND）と同じなので、施設の矩形・散歩道（walkPaths.ts）はそのまま使える。
 *   構図がずれた絵は AVAILABLE に入れない（置いていない絵は共通の下絵で出す）。
 */
import { S03_BACKGROUND } from '../layout/s03Layout.ts';

export type RanchClimate = 'north' | 'temperate' | 'south';
export type RanchSeason = 'spring' | 'summer' | 'autumn' | 'winter';

const DIR = '/assets/s03/seasons';

/**
 * public/assets/s03/seasons/ に置いてある絵（拡張子なし）。絵を足したらここにも足す。
 * 2026-12-13：基本の12枚がそろった（温帯・冬と南国4枚は構図ずれのため作り直した版）。月だけの特別版はまだ無い。
 */
const AVAILABLE: ReadonlySet<string> = new Set([
  's03_bg_north_spring',
  's03_bg_north_summer',
  's03_bg_north_autumn',
  's03_bg_north_winter',
  's03_bg_temperate_spring',
  's03_bg_temperate_summer',
  's03_bg_temperate_autumn',
  's03_bg_temperate_winter',
  's03_bg_south_spring',
  's03_bg_south_summer',
  's03_bg_south_autumn',
  's03_bg_south_winter'
]);

/** 月だけの特別版（気候 → 月） */
const MONTH_SPECIALS: Record<RanchClimate, readonly number[]> = {
  north: [1],
  temperate: [4, 6],
  south: [8]
};

export function climateOfRegion(regionId: string | null | undefined): RanchClimate {
  if (regionId === 'normitia') return 'north';
  if (regionId === 'shicorte' || regionId === 'tsukushion') return 'south';
  return 'temperate';
}

export function seasonOfMonth(month: number): RanchSeason {
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  if (month >= 9 && month <= 11) return 'autumn';
  return 'winter';
}

/** 地域と月から、出す下絵の URL。無い組み合わせは共通の下絵 */
export function ranchBackgroundUrl(regionId: string | null | undefined, month: number): string {
  const climate = climateOfRegion(regionId);
  const candidates: string[] = [];
  if (MONTH_SPECIALS[climate].includes(month)) {
    candidates.push(`s03_bg_${climate}_m${String(month).padStart(2, '0')}`);
  }
  candidates.push(`s03_bg_${climate}_${seasonOfMonth(month)}`);
  const hit = candidates.find((c) => AVAILABLE.has(c));
  return hit ? `${DIR}/${hit}.jpg` : S03_BACKGROUND;
}
