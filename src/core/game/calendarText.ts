/**
 * 日付と大会の週の呼び名（画面の HUD・週の帯・できごとの文で共通に使う）。
 */
import type { CalendarMaster } from '../types/master.ts';
import { dayToCalendarDate } from '../types/world.ts';

const EVENT_LABELS: Record<string, string> = {
  monthly_district: '月例地区大会',
  spring_district_qualifier: '春の地区予選',
  spring_regional: '春の地域大会',
  summer_district_qualifier: '夏の全国大会 地区予選',
  summer_national: '夏の全国大会',
  autumn_district_qualifier: '秋の地区予選',
  autumn_regional: '秋の地域大会',
  winter_district_qualifier: '冬の全国大会 地区予選',
  winter_regional_qualifier: '冬の地域予選',
  winter_national: '冬の全国大会'
};

/** カレンダーマスター（eventsByWeek）の週の大会名。大会のない週は null */
export function weekEventLabel(calendar: CalendarMaster, weekOfYear: number): string | null {
  const code = calendar.eventsByWeek[String(weekOfYear)];
  if (!code) return null;
  return EVENT_LABELS[code] ?? code;
}

/** HUD 用の日付表記（例：1年目 1月 第1週 1日目） */
export function formatHudDate(currentDay: number): string {
  const d = dayToCalendarDate(currentDay);
  return `${d.year}年目 ${d.month}月 第${d.weekInMonth}週 ${d.dayOfWeek}日目`;
}

/** 週を進めたときに流す帯の文字（例：1年目 4月 2週目、2026-12-18） */
export function formatWeekBand(currentDay: number): string {
  const d = dayToCalendarDate(currentDay);
  return `${d.year}年目 ${d.month}月 ${d.weekInMonth}週目`;
}

/** HUD 用の週表記（例：1年目 1月 第1週） */
export function formatHudWeek(currentDay: number): string {
  const d = dayToCalendarDate(currentDay);
  return d.dayOfWeek === 1 ? `${d.year}年目 ${d.month}月 第${d.weekInMonth}週` : `${d.year}年目 ${d.month}月 第${d.weekInMonth}週 ${d.dayOfWeek}日目`;
}
