/**
 * 育成・成長・加齢・疲労・怪我の計算（06 §3〜§4、正本 §1.9〜1.13・§1.43・§1.62〜1.63・§6.3.17 D/E）。
 * 乱数は呼び出し側の ISeededRng を使い、同じ状態からは同じ結果になる（決定論的）。
 */
import type { ISeededRng } from '../rng/seededRng.ts';
import type { GrowthParams5, MonsterEntity, StatTuple8 } from '../types/monster.ts';
import type { StaffOverallRank } from '../types/world.ts';
import {
  BASE_GAIN,
  COACH_SPEED,
  COACH_UNLOCK,
  DAYS_PER_MONTH,
  DAYS_PER_YEAR,
  DECLINE_STAT_COEFF,
  DIRECTOR_SPEED,
  HEALTH_RECOVERY,
  INJURIES,
  INTENSITY_FATIGUE,
  INTENSITY_MULT,
  MEDICAL_FAC_MULT,
  JUVENILE_GAIN_MULT,
  NURSERY_FAC_MULT,
  REST_BASE_RECOVERY,
  REST_FAC_MULT,
  TRAINING_FAC_MULT,
  injuryProbability,
  untrainedDeclineRate,
  type InjuryDef,
  type Intensity
} from './rules.ts';

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * 年齢別成長効率 E_age（台形・面積36効率月、§1.43）。
 * ピーク開始 P・ピーク期間 L・成長終了 E（月）から H = 36 / ((P + E − Q)/2 + (Q − P))、Q = P + L。
 * 年齢は日の中央時点（+0.5日）で月に換算して線形補間する。
 */
export function ageEfficiency(growthParams: GrowthParams5, ageDays: number): number {
  const [P, L, E] = growthParams;
  const Q = P + L;
  const area = (P + E - Q) / 2 + (Q - P);
  if (!(area > 0) || !(P > 0) || !(E > Q)) return 0;
  const H = 36 / area;
  const m = (Math.max(0, ageDays) + 0.5) / DAYS_PER_MONTH;
  if (m < P) return (H * m) / P;
  if (m < Q) return H;
  if (m < E) return (H * (E - m)) / (E - Q);
  return 0;
}

export interface TrainingContext {
  /** 現役：その能力のトレーナー指導ランク */
  coachRank: StaffOverallRank;
  trainingLv: number;
  /** 幼年は牧場長の基礎育成力と育成牧場を使う */
  isJuvenile: boolean;
  directorRank: StaffOverallRank;
  nurseryLv: number;
  /** 育成の総量の倍率（プレイヤーの個体だけ指定する。省略時は 1） */
  volumeMult?: number;
}

/** 1回のトレーニングでの能力上昇量（§1.62 / 06 §3.2）。現役は P×U_coach を上限にする */
export function computeTrainingGain(
  m: Pick<MonsterEntity, 'potentialStats' | 'currentStats' | 'growthParams' | 'birthDay'>,
  statIdx: number,
  intensity: Intensity,
  ctx: TrainingContext,
  today: number
): number {
  const P = m.potentialStats[statIdx]!;
  const cur = m.currentStats[statIdx]!;
  if (P <= 0) return 0;
  const eAge = ageEfficiency(m.growthParams, today - m.birthDay);
  const mult = ctx.isJuvenile
    ? DIRECTOR_SPEED[ctx.directorRank] * NURSERY_FAC_MULT[clamp(ctx.nurseryLv, 1, 5) - 1]! * JUVENILE_GAIN_MULT
    : COACH_SPEED[ctx.coachRank] * TRAINING_FAC_MULT[clamp(ctx.trainingLv, 1, 5) - 1]!;
  const raw = BASE_GAIN * INTENSITY_MULT[intensity] * eAge * (P / 600) * mult * (ctx.volumeMult ?? 1) * diminishing(cur / P);
  // 幼年期の上限は【仮決め】で潜在値そのもの（解放率はトレーナーの仕様のため）
  const cap = ctx.isJuvenile ? P : P * COACH_UNLOCK[ctx.coachRank];
  return Math.max(0, Math.min(raw, cap - cur));
}

/** 成長逓減 M_dim（到達率 → 倍率、区間内線形補間。§6.3.17 D） */
const DIM_X = [0, 0.8, 0.85, 0.9, 0.95, 0.98, 0.99, 1.0];
const DIM_Y = [1, 1, 0.95, 0.85, 0.7, 0.45, 0.35, 0.3];
export function diminishing(ratio: number): number {
  const r = clamp(ratio, 0, 1);
  for (let i = 1; i < DIM_X.length; i++) {
    if (r <= DIM_X[i]!) {
      const x0 = DIM_X[i - 1]!;
      const x1 = DIM_X[i]!;
      const y0 = DIM_Y[i - 1]!;
      const y1 = DIM_Y[i]!;
      return y0 + ((y1 - y0) * (r - x0)) / (x1 - x0);
    }
  }
  return 0.3;
}

export function trainingFatigue(intensity: Intensity): number {
  return INTENSITY_FATIGUE[intensity];
}

/** 休養1日の回復量（§1.9・§1.67） */
export function restRecovery(constitution: MonsterEntity['constitution'], restLv: number): number {
  return REST_BASE_RECOVERY * HEALTH_RECOVERY[constitution] * REST_FAC_MULT[clamp(restLv, 1, 5) - 1]!;
}

function weightedPick<T extends { weight: number }>(rng: ISeededRng, list: readonly T[]): T {
  const total = list.reduce((a, b) => a + b.weight, 0);
  let r = rng.nextFloat() * total;
  for (const x of list) {
    r -= x.weight;
    if (r <= 0) return x;
  }
  return list[list.length - 1]!;
}

export interface InjuryOutcome {
  def: InjuryDef;
  days: number;
  statsAfter: StatTuple8;
}

/** 疲労度に応じた怪我抽選（§1.11・§1.33）。怪我なしなら null */
export function rollInjury(
  rng: ISeededRng,
  fatigue: number,
  currentStats: StatTuple8,
  medicalLv: number
): InjuryOutcome | null {
  const p = injuryProbability(fatigue);
  if (!(rng.nextFloat() < p)) return null;
  const def = weightedPick(rng, INJURIES);
  const baseDays = rng.nextInt(def.daysMin, def.daysMax);
  const days = Math.ceil(baseDays * MEDICAL_FAC_MULT[clamp(medicalLv, 1, 5) - 1]!);
  const statsAfter = currentStats.map((s) => round2(s * (1 - def.statDropPct / 100))) as StatTuple8;
  return { def, days, statsAfter };
}

/** 加齢衰退（日次乗算、06 §3.3）。衰退開始 D（月）前は変化なし */
export function applyAgingDecline(stats: StatTuple8, growthParams: GrowthParams5, ageDaysBefore: number): StatTuple8 {
  const D = growthParams[3] * DAYS_PER_MONTH;
  const decay = growthParams[4];
  const t0 = Math.max(0, ageDaysBefore - D) / DAYS_PER_YEAR;
  const t1 = Math.max(0, ageDaysBefore + 1 - D) / DAYS_PER_YEAR;
  if (t1 <= 0) return stats;
  return stats.map((s, k) => s * Math.exp(-0.06 * DECLINE_STAT_COEFF[k]! * decay * (t1 * t1 - t0 * t0))) as StatTuple8;
}

/** 未トレーニング低下（プレイヤー成体のみ、06 §4.3） */
export function applyUntrainedDecline(stats: StatTuple8, streak: number): StatTuple8 {
  const r = untrainedDeclineRate(streak);
  if (r <= 0) return stats;
  return stats.map((s) => s * (1 - r)) as StatTuple8;
}

/** 大会開始時の戦闘実効能力倍率 ceil((100 − 疲労)/10)/10（§1.32） */
export function conditionMultiplier(fatigue: number): number {
  return Math.ceil((100 - clamp(fatigue, 0, 100)) / 10) / 10;
}

/** 年齢（満年齢） */
export function ageYears(today: number, birthDay: number): number {
  return Math.floor(Math.max(0, today - birthDay) / DAYS_PER_YEAR);
}
