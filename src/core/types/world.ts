import type { PedigreeEntry } from '../genetics/pedigreeService.ts';
import type { GameProgress } from '../game/state.ts';
import type { WorldMetaRecord } from '../ports/authorities.ts';
import type { MonsterEntity } from './monster.ts';

export type StaffOverallRank = 0 | 1 | 2 | 3 | 4 | 5; // 0:E, 1:D, 2:C, 3:B, 4:A, 5:S

export interface TrainingCenterRecord {
  centerId: string;
  worldId: string;
  isPlayer: boolean;
  name: string;
  /** プレイヤー名（S02-A で入力。プレイヤーのトレセンのみ。2026-12 追加、旧セーブには無い） */
  ownerName?: string;
  areaId: string; // D01..D47 or overseas
  districtName: string;
  scaleType: 1 | 2 | 3; // 1:小(1), 2:中(5), 3:大(10)
  cpuTier: 0 | 1 | 2 | 3 | null;
  isFixedEnv: boolean;
}

export interface FacilityRecord {
  centerId: string;
  worldId: string;
  trainingLv: 1 | 2 | 3 | 4 | 5;
  nurseryLv: 1 | 2 | 3 | 4 | 5;
  restLv: 1 | 2 | 3 | 4 | 5;
  medicalLv: 1 | 2 | 3 | 4 | 5;
  breedingSlotLv: 1 | 2 | 3 | 4 | 5;
}

export interface StaffRecord {
  staffId: string;
  worldId: string;
  centerId: string | null;
  role: 1 | 2; // 1:トレーナー, 2:牧場長
  status: 1 | 2 | 3; // 1:雇用中, 2:採用候補, 3:退任
  name: string;
  overallRank: StaffOverallRank;
  /** トレーナー指導力9項目（1〜100） */
  coachingScores: number[];
  /** 牧場長3項目ランク（基礎育成・素質鑑定・配合知識） */
  directorRanks: [StaffOverallRank, StaffOverallRank, StaffOverallRank] | null;
  monthlySalary: number;
}

export interface CalendarDateInfo {
  totalDays: number;
  year: number; // 1-based
  month: number; // 1..12
  weekOfYear: number; // 1..50
  weekInMonth: number; // 1..5
  dayOfWeek: number; // 1..7
}

const MONTH_WEEKS = [4, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4, 5] as const;

export function dayToCalendarDate(currentDay: number): CalendarDateInfo {
  const safeDay = Math.max(0, Math.floor(currentDay));
  const year = Math.floor(safeDay / 350) + 1;
  const dayInYear = safeDay % 350;
  const weekOfYear = Math.floor(dayInYear / 7) + 1; // 1..50
  const dayOfWeek = (dayInYear % 7) + 1; // 1..7

  let remWeeks = weekOfYear - 1;
  let month = 1;
  for (let m = 0; m < MONTH_WEEKS.length; m++) {
    const w = MONTH_WEEKS[m]!;
    if (remWeeks < w) {
      month = m + 1;
      break;
    }
    remWeeks -= w;
  }

  return {
    totalDays: safeDay,
    year,
    month,
    weekOfYear,
    weekInMonth: remWeeks + 1,
    dayOfWeek
  };
}

export interface WorldSnapshot {
  meta: WorldMetaRecord;
  playerCenter: TrainingCenterRecord;
  facilities: FacilityRecord;
  staff: StaffRecord[];
  monsters: MonsterEntity[];
  /**
   * 写真誕生個体などの擬似5代血統の祖先（実在しない記録上の個体）。2026-12-12 追加、旧セーブには無い。
   * 個体の sireId / damId からたどる。
   */
  pedigreeAncestors?: PedigreeEntry[];
  /** S05〜S11 の進行データ（2026-12-12 追加。旧セーブには無い） */
  progress?: GameProgress;
}
