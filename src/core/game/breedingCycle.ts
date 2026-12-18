/**
 * 1年の繁殖サイクル（DEC-20261212-36〜39、2026-12-12）。
 *   種付け期間：4月第1週〜5月最終週（第13〜20週）だけ配合できる
 *   出産：種付けした翌年の3月最終週（第12週）の1日目に生まれる
 *   引退：プレイヤー・CPU とも12月だけ（CPU は12月の最終日にまとめて引退）
 *   CPU の誕生：12月に引退した CPU の数だけ、翌年3月最終週に同じ地区で生まれる
 * 暦は types/world.ts の dayToCalendarDate（1年350日・50週、6月と12月が5週）。
 */
import { dayToCalendarDate } from '../types/world.ts';
import { DAYS_PER_WEEK, DAYS_PER_YEAR } from './rules.ts';

/** 種付け期間の最初と最後の週（1年の通算週。4月第1週＝13週、5月最終週＝20週） */
export const BREEDING_SEASON_FIRST_WEEK = 13;
export const BREEDING_SEASON_LAST_WEEK = 20;
/** 出産の週（3月最終週＝12週）。その週の1日目に生まれる */
export const BIRTH_WEEK = 12;
export const BIRTH_DAY_IN_YEAR = (BIRTH_WEEK - 1) * DAYS_PER_WEEK;
/**
 * ゲームの開始日：1年目の4月1日（第13週の1日目）。1年目は1〜3月が無く、種付け期間の初日から始まる。
 * 最初の出産は2年目の3月最終週になる。
 */
export const GAME_START_DAY = (BREEDING_SEASON_FIRST_WEEK - 1) * DAYS_PER_WEEK;
/** 引退できる月 */
export const RETIRE_MONTH = 12;
/** CPU がまとめて引退する日（12月最終週の7日目＝1年の最後の日） */
export const CPU_RETIRE_DAY_IN_YEAR = DAYS_PER_YEAR - 1;

const dayInYear = (day: number) => ((Math.floor(day) % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;

export function isBreedingSeason(day: number): boolean {
  const w = dayToCalendarDate(day).weekOfYear;
  return w >= BREEDING_SEASON_FIRST_WEEK && w <= BREEDING_SEASON_LAST_WEEK;
}

/** 種付け期間でないときの説明（期間中は null） */
export function breedingSeasonNote(day: number): string | null {
  if (isBreedingSeason(day)) return null;
  const d = dayToCalendarDate(day);
  const startThisYear = (d.year - 1) * DAYS_PER_YEAR + (BREEDING_SEASON_FIRST_WEEK - 1) * DAYS_PER_WEEK;
  const start = day < startThisYear ? startThisYear : startThisYear + DAYS_PER_YEAR;
  const weeks = Math.ceil((start - day) / DAYS_PER_WEEK);
  return `種付けは4月第1週〜5月最終週だけです（あと${weeks}週）`;
}

/** 種付けした日 → 出産日（翌年の3月最終週の1日目） */
export function dueDayFor(bredDay: number): number {
  return (Math.floor(bredDay / DAYS_PER_YEAR) + 1) * DAYS_PER_YEAR + BIRTH_DAY_IN_YEAR;
}

/** day 以降で最初に来る出産日（その日を含む） */
export function nextBirthDay(day: number): number {
  const y = Math.floor(day / DAYS_PER_YEAR);
  const thisYear = y * DAYS_PER_YEAR + BIRTH_DAY_IN_YEAR;
  return day <= thisYear ? thisYear : thisYear + DAYS_PER_YEAR;
}

export function isBirthDay(day: number): boolean {
  return dayInYear(day) === BIRTH_DAY_IN_YEAR;
}

export function isRetirementMonth(day: number): boolean {
  return dayToCalendarDate(day).month === RETIRE_MONTH;
}

/**
 * 年末の処遇を決める週（DEC-20261218-16）：12月第5週（最終週）が終わった後＝翌年1月第1週。
 * 1年目は1〜3月が無く、前の12月も無いので、2年目から。
 */
export function isYearEndReviewWeek(day: number): boolean {
  return day >= DAYS_PER_YEAR && dayToCalendarDate(day).weekOfYear === 1;
}

/** 引退できる時期：12月と、年末の処遇を決める1月第1週（DEC-20261212-39・DEC-20261218-16） */
export function isRetirementPeriod(day: number): boolean {
  return isRetirementMonth(day) || isYearEndReviewWeek(day);
}

export function isCpuRetireDay(day: number): boolean {
  return dayInYear(day) === CPU_RETIRE_DAY_IN_YEAR;
}

/** 出産日の表記（例：2年目 3月 第4週） */
export function birthDateLabel(dueDay: number): string {
  const d = dayToCalendarDate(dueDay);
  return `${d.year}年目 ${d.month}月 第${d.weekInMonth}週`;
}
