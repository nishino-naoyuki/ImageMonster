import { enteredIds, type Snap } from '../core/game/dayProcessor.ts';
import { DAYS_PER_WEEK, DAYS_PER_YEAR, WEEKS_PER_YEAR, isCompetitionAge } from '../core/game/rules.ts';
import { weekInfo, type WeekInfo } from '../core/game/tournament.ts';
import type { CalendarMaster } from '../core/types/master.ts';
import type { MonsterEntity } from '../core/types/monster.ts';
import { dayToCalendarDate } from '../core/types/world.ts';

/**
 * 大会の登録（エントリー）の決まりを画面から切り離したもの（2026-12-14、スマホ向けの大会画面の作り直し）。
 * - 登録が要るのは通常・月例の大会だけ。今週だけでなく、来週以降の週にも先に登録できる。
 * - 地区予選は地区の現役全員が自動で出る。地域・冬の地域予選・全国は、前の予選を勝ち抜いた個体だけが自動で出る。
 * - 世界大会は全国ランキング上位16体が自動で出る（同じ週の通常地区大会には登録できる）。
 * ルール自体は変えていない（大会の日の処理は dayProcessor / tournamentDay のまま）。
 */

/** その週の大会の日（7日目）の通算日 */
export function tournamentDayOf(week: WeekInfo): number {
  return week.absWeek * DAYS_PER_WEEK + DAYS_PER_WEEK - 1;
}

/** 通常・月例（登録して出る大会）か */
export function needsEntry(week: WeekInfo): boolean {
  return week.kind === 'normal' || week.kind === 'monthly';
}

/** 地域・冬の地域予選・全国の出場権のキー（tournamentDay.ts の passEntrants と同じ） */
export function passKeyOf(week: WeekInfo): string | null {
  switch (week.kind) {
    case 'regional':
      return `${week.year}-${week.season}`;
    case 'winterRegionalQ':
      return `${week.year}-winter`;
    case 'national':
      return week.season === 'summer' ? `${week.year}-summer` : `${week.year}-winterNational`;
    default:
      return null;
  }
}

/** その週の大会の出かたの説明（週を選んだときに大きく出す1行） */
export function weekRuleText(week: WeekInfo): string {
  const world = week.worldCup ? '世界大会は全国ランキング上位16体が自動で出場します。' : '';
  switch (week.kind) {
    case 'normal':
    case 'monthly':
      return `${world}出したいモンスターを選んで「バトルに登録」してください。自分のランクの大会に出ます。`;
    case 'qualifier':
      return '地区予選は、地区の現役全員が自動で出場します（登録は不要です）。';
    case 'regional':
    case 'winterRegionalQ':
    case 'national':
      return '予選を勝ち抜いたモンスターだけが自動で出場します（登録はできません）。';
    case 'world':
      return '全国ランキング上位16体が自動で出場します。';
  }
}

export type EntryState =
  /** 登録できる（まだ登録していない） */
  | { kind: 'open' }
  /** 登録済み */
  | { kind: 'entered'; warn: string | null }
  /** 登録は要らず、自動で出る */
  | { kind: 'auto'; text: string }
  /** 出られない */
  | { kind: 'blocked'; text: string };

/** 自牧場の1体が、その週の大会にどう関わるか */
export function entryStateOf(s: Snap, week: WeekInfo, m: MonsterEntity): EntryState {
  const today = s.meta.currentDay;
  const tDay = tournamentDayOf(week);
  if (tDay < today) return { kind: 'blocked', text: 'この大会はもう終わりました' };
  if (m.lifeStage !== 1) return { kind: 'blocked', text: m.lifeStage === 0 ? '幼年は大会に出られません（現役になると出られます）' : '引退した個体は出られません' };
  const entered = enteredIds(s.progress, week.absWeek).includes(m.monsterId);
  // その日に出られない理由（年齢・怪我・疲労）
  const why = (() => {
    if (!isCompetitionAge(tDay, m.birthDay)) return '0歳のため出られません（生まれた次の年の1月1日から出られます）';
    if (m.injuryDaysLeft > tDay - today) return `大会の日はまだ怪我の治療中です（あと${m.injuryDaysLeft}日）`;
    if (week.absWeek === Math.floor(today / DAYS_PER_WEEK) && m.fatigue >= 100) return '疲労が100のため出られません（休ませてください）';
    return null;
  })();
  if (needsEntry(week)) {
    if (entered) return { kind: 'entered', warn: why };
    return why ? { kind: 'blocked', text: why } : { kind: 'open' };
  }
  if (why) return { kind: 'blocked', text: why };
  if (week.kind === 'qualifier') return { kind: 'auto', text: '自動で出場します' };
  if (week.kind === 'world') return { kind: 'auto', text: '全国ランキング上位16体なら自動で出場します' };
  const key = passKeyOf(week);
  const pass = key ? s.progress.qualifiers.find((q) => q.key === key) : undefined;
  if (pass?.ids.some((x) => x.id === m.monsterId)) return { kind: 'auto', text: '予選を勝ち抜きました。自動で出場します' };
  if (pass) return { kind: 'blocked', text: '出場権がありません（予選で負けました）' };
  return { kind: 'blocked', text: 'まだ出場権がありません（前の予選を勝ち抜くと出られます）' };
}

/** その週の大会に出る自牧場の現役（登録済み・自動で出場が決まっている子）。終わった大会は空。世界大会は当日まで決まらないので含めない */
export function ownEntrantsOf(s: Snap, week: WeekInfo): MonsterEntity[] {
  if (tournamentDayOf(week) < s.meta.currentDay) return [];
  const ids = new Set(enteredIds(s.progress, week.absWeek));
  return s.monsters.filter((m) => {
    if (m.lifeStage !== 1) return false;
    if (ids.has(m.monsterId)) return true;
    if (needsEntry(week)) return false;
    return entryStateOf(s, week, m).kind === 'auto' && week.kind !== 'world';
  });
}

/** 3か月ぶんのカレンダー（月ごとの週）。quarter は通算（0 = 1年目の1〜3月） */
export function quarterCalendar(calendar: CalendarMaster, quarter: number): { year: number; months: { month: number; weeks: WeekInfo[] }[] } {
  const year = Math.floor(quarter / 4) + 1;
  const q = quarter % 4;
  const months = [0, 1, 2].map((i) => ({ month: q * 3 + i + 1, weeks: [] as WeekInfo[] }));
  for (let w = 0; w < WEEKS_PER_YEAR; w++) {
    const day = (year - 1) * DAYS_PER_YEAR + w * DAYS_PER_WEEK + DAYS_PER_WEEK - 1;
    const month = dayToCalendarDate(day).month;
    const row = months.find((x) => x.month === month);
    if (row) row.weeks.push(weekInfo(calendar, day));
  }
  return { year, months };
}

/** その日が入っている3か月（通算） */
export function quarterOfDay(day: number): number {
  const d = dayToCalendarDate(day);
  return (d.year - 1) * 4 + Math.floor((d.month - 1) / 3);
}

/** 大会の日の月（カレンダーの表示用） */
export function monthOfWeek(week: WeekInfo): number {
  return dayToCalendarDate(tournamentDayOf(week)).month;
}

/** 月の中で何週目か（カレンダーの表示用） */
export function weekInMonthOf(week: WeekInfo): number {
  return dayToCalendarDate(tournamentDayOf(week)).weekInMonth;
}
