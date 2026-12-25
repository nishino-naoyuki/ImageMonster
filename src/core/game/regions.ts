/**
 * 地域・地区のマスターを引く小さな関数（画面・日送り・売却で共通に使う）。
 */
import type { RegionsDistrictsMaster } from '../types/master.ts';

/** 地区IDから地域・地区を引く（S02 の地図・一覧で共通に使う） */
export function findDistrict(regions: RegionsDistrictsMaster, districtId: string) {
  for (const region of regions.regions) {
    const district = region.districts.find((d) => d.id === districtId);
    if (district) return { region, district };
  }
  return null;
}

/** 全国の地区IDの一覧（売却した個体の移籍先を選ぶときに使う） */
export function allDistrictIds(regions: RegionsDistrictsMaster): string[] {
  return regions.regions.flatMap((r) => r.districts.map((d) => d.id));
}
