/**
 * S05〜S11 のゲームルール定数（2026-12-12）。
 * 出典：docs/design/06_ゲームロジック設計.md（§3〜§6）、正本 v0.172、docs/design/15 の DEC。
 * 【仮決め】と書いたものは仕様が見当たらないため実装で仮に決めた値（docs/handover/IMPLEMENTATION_S05-S11_2026-12-12.md に一覧）。
 */
import type { Constitution } from '../types/monster.ts';
import type { StaffOverallRank } from '../types/world.ts';

export const DAYS_PER_YEAR = 350;
export const DAYS_PER_WEEK = 7;
export const WEEKS_PER_YEAR = 50;
/** 1か月の日数（成長曲線を月単位で読むため。350日÷12） */
export const DAYS_PER_MONTH = DAYS_PER_YEAR / 12;

export const STAT_NAMES = ['生命力', '筋力', '知力', '頑丈さ', '精神力', '素早さ', '器用さ', '持久力'] as const;
export const TRAINING_MENU_NAMES = [
  '基礎体力訓練',
  'パワー訓練',
  '思考訓練',
  '耐久訓練',
  '集中訓練',
  'ダッシュ訓練',
  '精密訓練',
  '持久走'
] as const;

export type Intensity = 0 | 1 | 2; // 軽い・普通・強い
export const INTENSITY_LABEL = ['軽', '普', '強'] as const;
/** 強度倍率 M_int と疲労増分（06 §3.2） */
export const INTENSITY_MULT = [0.6, 1.0, 1.35] as const;
export const INTENSITY_FATIGUE = [5, 10, 15] as const;
export const BASE_GAIN = 3.8;
/**
 * プレイヤーの個体の育成の総量の倍率【仮決め 2026-12-16】：潜在能力のほぼ上限（約97%）まで引き出せるようにする。
 * CPU の育成には掛けない（CPU の強さは cpuWorld.ts の区分別の潜在能力倍率で決める）。
 */
export const PLAYER_TRAINING_VOLUME = 1.3;

export const RANK_LABEL = ['E', 'D', 'C', 'B', 'A', 'S'] as const;
/** StaffOverallRank（0:E〜5:S）→ 指導力速度倍率 M_coach（06 §3.2） */
export const COACH_SPEED: Record<StaffOverallRank, number> = { 5: 1.05, 4: 1.03, 3: 1.01, 2: 1.0, 1: 0.98, 0: 0.95 };
/** 指導力潜在解放率 U_coach */
export const COACH_UNLOCK: Record<StaffOverallRank, number> = { 5: 1.0, 4: 1.0, 3: 0.95, 2: 0.9, 1: 0.85, 0: 0.8 };
/** 牧場長基礎育成力（幼年期） */
export const DIRECTOR_SPEED: Record<StaffOverallRank, number> = { 5: 1.03, 4: 1.02, 3: 1.01, 2: 1.0, 1: 0.99, 0: 0.98 };

/** 練習施設倍率 Lv1〜5（§6.3.17 D、CHK-01） */
export const TRAINING_FAC_MULT = [1.0, 1.03, 1.06, 1.09, 1.12] as const;
/**
 * 幼年（牧場）のトレーニングの伸びの倍率（DEC-20261213-01）【仮決め】。
 * 数え年で1月1日に一斉に大会へ出られるようになるため、早く生まれた子ほど牧場で育つ期間が長くなる。
 * その差がほとんど出ないよう、幼年の伸びは現役の1割にする。CPU の幼年も同じ。
 */
export const JUVENILE_GAIN_MULT = 0.1;
/** 育成牧場倍率 Lv1〜5（§1.63） */
export const NURSERY_FAC_MULT = [1.0, 1.005, 1.01, 1.02, 1.03] as const;
/** 休養施設倍率 Lv1〜5（§1.67） */
export const REST_FAC_MULT = [1.0, 1.05, 1.1, 1.15, 1.2] as const;
/** 医療施設の治療日数倍率 Lv1〜5（§6.3.17 E） */
export const MEDICAL_FAC_MULT = [1.0, 0.95, 0.9, 0.85, 0.8] as const;
/** 医療施設の月額維持費 Lv1〜5（§1.81） */
export const MEDICAL_UPKEEP = [200, 400, 600, 800, 1000] as const;
/** 繁殖繋養枠 Lv1〜5 の保有上限（§1.69） */
export const BREEDING_SLOTS = [1, 2, 3, 4, 5] as const;

export type FacilityKey = 'trainingLv' | 'nurseryLv' | 'restLv' | 'medicalLv' | 'breedingSlotLv';
export const FACILITY_NAMES: Record<FacilityKey, string> = {
  trainingLv: 'トレーニング',
  nurseryLv: '育成牧場',
  restLv: '休養',
  medicalLv: '医療',
  breedingSlotLv: '繁殖繋養'
};
/** 施設拡張費（Lv2〜Lv5 にする費用、§1.83 暫定採用）。工期なし【仮決め】 */
export const FACILITY_UPGRADE_COST: Record<FacilityKey, [number, number, number, number]> = {
  trainingLv: [20000, 50000, 100000, 200000],
  nurseryLv: [5000, 10000, 20000, 40000],
  restLv: [10000, 20000, 40000, 80000],
  medicalLv: [15000, 30000, 60000, 120000],
  breedingSlotLv: [10000, 20000, 40000, 80000]
};

/** 体質回復倍率（§1.9） */
export const HEALTH_RECOVERY: Record<Constitution, number> = { 4: 1.3, 3: 1.15, 2: 1.0, 1: 0.65, 0: 0.4 };
export const REST_BASE_RECOVERY = 60;

/** 怪我発生率（疲労度 → %、線形補間。§1.11） */
const INJURY_CURVE: [number, number][] = [
  [0, 0],
  [40, 0],
  [50, 0.1],
  [60, 0.5],
  [70, 2],
  [80, 10],
  [90, 25],
  [100, 50]
];
export function injuryProbability(fatigue: number): number {
  const f = Math.max(0, Math.min(100, fatigue));
  for (let i = 1; i < INJURY_CURVE.length; i++) {
    const [x1, y1] = INJURY_CURVE[i]!;
    const [x0, y0] = INJURY_CURVE[i - 1]!;
    if (f <= x1) return (y0 + ((y1 - y0) * (f - x0)) / (x1 - x0)) / 100;
  }
  return 0.5;
}

export interface InjuryDef {
  severity: 1 | 2 | 3 | 4;
  name: string;
  weight: number;
  statDropPct: number;
  daysMin: number;
  daysMax: number;
  cost: number;
}
/** 重症度・即時低下・治療日数・治療費（§6.3.17 E、06 §4.2） */
export const INJURIES: InjuryDef[] = [
  { severity: 1, name: '軽傷', weight: 75, statDropPct: 0.5, daysMin: 7, daysMax: 7, cost: 500 },
  { severity: 2, name: '中傷', weight: 20, statDropPct: 1.5, daysMin: 14, daysMax: 21, cost: 1500 },
  { severity: 3, name: '重傷', weight: 4, statDropPct: 4.0, daysMin: 30, daysMax: 50, cost: 5000 },
  { severity: 4, name: '大怪我', weight: 1, statDropPct: 8.0, daysMin: 75, daysMax: 100, cost: 15000 }
];

/** 未トレーニング低下（連続日数 → 日次低下率、§6.3.17 E） */
export function untrainedDeclineRate(streak: number): number {
  if (streak <= 1) return 0;
  if (streak <= 3) return 0.0005;
  if (streak <= 7) return 0.001;
  if (streak <= 14) return 0.002;
  if (streak <= 21) return 0.003;
  if (streak <= 30) return 0.004;
  return 0.005;
}

/** 加齢衰退の能力別共通係数（§1.4） */
export const DECLINE_STAT_COEFF = [1.0, 1.15, 0.8, 1.0, 0.8, 1.15, 1.0, 1.1] as const;

/** スタッフ月額基準給与（§1.57） */
export const TRAINER_SALARY: Record<StaffOverallRank, number> = { 5: 12000, 4: 8000, 3: 5600, 2: 4000, 1: 3200, 0: 2400 };
export const DIRECTOR_SALARY: Record<StaffOverallRank, number> = { 5: 9000, 4: 6000, 3: 4200, 2: 3000, 1: 2400, 0: 1800 };

/**
 * ゲーム開始時のトレーナー・牧場長のランク（DEC-20261214-01）：最低ランクの E から始め、採用（経営 → スタッフ）で上のランクの人に替えていく。
 * トレーナーの指導力スコアは E の帯（1〜20）の中ほど、給与は E の基準給与。CPU トレーナーのランク分布（cpuTrainers.ts）には関係しない。
 */
export const INITIAL_STAFF_RANK: StaffOverallRank = 0;
export const INITIAL_TRAINER_SCORE = 15;

/** トレーナー指導力スコア（1〜100）→ ランク（正本 §1.38 v0.57：S91〜100/A76〜90/B61〜75/C41〜60/D21〜40/E1〜20、DEC-20261212-45） */
export function scoreToRank(score: number): StaffOverallRank {
  if (score >= 91) return 5;
  if (score >= 76) return 4;
  if (score >= 61) return 3;
  if (score >= 41) return 2;
  if (score >= 21) return 1;
  return 0;
}

/** 能力値のランクの下限（S・A・B・C・D の順、これ未満は E）。DEC-20261212-45 */
export const STAT_RANK_MIN = [900, 750, 600, 450, 300] as const;
/** 能力値（0〜999）→ 能力ランク（0:E〜5:S）。モンスター自身の能力の目安（育成画面・詳細画面の能力の横に出す） */
export function statRank(value: number): StaffOverallRank {
  const i = STAT_RANK_MIN.findIndex((min) => value >= min);
  return (i < 0 ? 0 : 5 - i) as StaffOverallRank;
}

/** 幼年の同時育成上限（§1.48）・現役上限（§1.21） */
export const JUVENILE_MAX = 3;
/**
 * 現役の枠（DEC-20261212-50）：最初は2体、牧場（育成牧場）を拡張すると最大4体。
 * 【仮決め】育成牧場 Lv1〜2＝2体、Lv3〜4＝3体、Lv5＝4体（拡張費は FACILITY_UPGRADE_COST.nurseryLv のまま）
 */
export const ACTIVE_SLOTS = [2, 2, 3, 3, 4] as const;
export const ACTIVE_MAX = 4;
export function activeCapacity(nurseryLv: number): number {
  return ACTIVE_SLOTS[Math.max(1, Math.min(5, Math.floor(nurseryLv))) - 1]!;
}
/** 満1歳の日数（CPU の引退条件・補充個体の年齢など、満年齢で数えるところで使う） */
export const ADULT_AGE_DAYS = DAYS_PER_YEAR;
/**
 * 数え年（DEC-20261213-01）：生まれた年を0歳とし、1月1日（年の最初の日）に1つ年をとる。
 * 大会に出られるのは数え年1歳から（＝生まれた次の年の1月1日から）。
 */
export function kazoeAge(today: number, birthDay: number): number {
  return Math.max(0, Math.floor(today / DAYS_PER_YEAR) - Math.floor(birthDay / DAYS_PER_YEAR));
}
/** 大会に出られる年齢（数え年1歳以上）か */
export function isCompetitionAge(today: number, birthDay: number): boolean {
  return kazoeAge(today, birthDay) >= 1;
}
/** 大会に出られるようになる日（生まれた次の年の1月1日） */
export function competitionStartDay(birthDay: number): number {
  return (Math.floor(birthDay / DAYS_PER_YEAR) + 1) * DAYS_PER_YEAR;
}
/** 繁殖可能年齢（満2歳以上かつ引退済み、§1.16）と配合間隔（12か月＝350日） */
export const BREEDING_MIN_AGE_DAYS = DAYS_PER_YEAR * 2;
export const BREEDING_INTERVAL_DAYS = DAYS_PER_YEAR;

/** 技習得：必要日数（トレーナーの技術指導ランク別）【仮決め】・疲労【仮決め】 */
export const SKILL_LEARN_DAYS: Record<StaffOverallRank, number> = { 5: 2, 4: 3, 3: 3, 2: 4, 1: 4, 0: 5 };
export const SKILL_LEARN_FATIGUE = 8;

/** メディア出演（§1.76）。拘束1日・疲労+5 */
export const MEDIA_FATIGUE = 5;
export interface MediaDef {
  id: string;
  name: string;
  reward: number;
  monthlyProb: number;
  minPopularity: number;
  minCute: number;
}
/** 出演条件・報酬・確率は §1.76 */
export const MEDIA_OFFERS: MediaDef[] = [
  { id: 'local_tv', name: '地方テレビ出演', reward: 5000, monthlyProb: 0.2, minPopularity: 30, minCute: 0 },
  { id: 'national_tv', name: '全国テレビ出演', reward: 15000, monthlyProb: 0.1, minPopularity: 50, minCute: 0 },
  { id: 'local_cm', name: '地方CM出演', reward: 20000, monthlyProb: 0.1, minPopularity: 40, minCute: 40 },
  { id: 'national_cm', name: '全国CM出演', reward: 50000, monthlyProb: 0.05, minPopularity: 70, minCute: 60 }
];

/** スポンサー（§1.75）。条件達成で自動契約・1年ごとに再評価【仮決め：自動】 */
export type SponsorTier = 'local' | 'regional' | 'midsize' | 'major';
export interface SponsorDef {
  tier: SponsorTier;
  name: string;
  condition: string;
  monthly: number;
}
export const SPONSORS: SponsorDef[] = [
  { tier: 'local', name: '地元企業', condition: '通常地区大会で優勝', monthly: 1000 },
  { tier: 'regional', name: '地方企業', condition: '月例地区大会で優勝', monthly: 1500 },
  { tier: 'midsize', name: '中堅企業', condition: '全国大会に出場', monthly: 2500 },
  { tier: 'major', name: '大手企業', condition: '全国大会で優勝', monthly: 4000 }
];

/** 新規箱庭の初期資金（§6.2） */
export const INITIAL_MIL = 150000;
