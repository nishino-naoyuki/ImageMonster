import { describe, expect, it } from 'vitest';
import { entryStateOf, needsEntry, quarterCalendar, quarterOfDay } from '../../src/app/tournamentEntry.ts';
import { withEntry, type Snap } from '../../src/core/game/dayProcessor.ts';
import { weekInfo } from '../../src/core/game/tournament.ts';
import type { CalendarMaster } from '../../src/core/types/master.ts';

/** 大会登録の決まり（2026-12-14 大会画面の作り直し） */
const calendar = {
  weeksPerYear: 50,
  daysPerWeek: 7,
  daysPerYear: 350,
  worldCupWeek: 28,
  worldCupIntervalYears: 2,
  eventsByWeek: { '4': 'monthly_district', '11': 'spring_district_qualifier', '12': 'spring_regional', '24': 'summer_district_qualifier', '25': 'summer_national' }
} as unknown as CalendarMaster;

const mon = (id: string, extra: Record<string, unknown> = {}) => ({ monsterId: id, name: id, lifeStage: 1, birthDay: -400, fatigue: 0, injuryDaysLeft: 0, ...extra });
const snapAt = (day: number, monsters: ReturnType<typeof mon>[], qualifiers: { key: string; ids: { id: string; district: string; place: number; pts: number }[] }[] = []) =>
  ({ meta: { currentDay: day }, monsters, progress: { entries: {}, qualifiers } }) as unknown as Snap;
const weekOf = (weekOfYear: number) => weekInfo(calendar, (weekOfYear - 1) * 7 + 6);

describe('大会の登録', () => {
  it('来週以降の通常・月例にも登録でき、登録済みになる', () => {
    let s = snapAt(10, [mon('a')]);
    const w = weekOf(4);
    expect(needsEntry(w)).toBe(true);
    expect(entryStateOf(s, w, s.monsters[0]!).kind).toBe('open');
    s = { ...s, progress: { ...s.progress, entries: withEntry(s.progress, w.absWeek, 'a', true) } };
    expect(entryStateOf(s, w, s.monsters[0]!).kind).toBe('entered');
  });

  it('終わった週・幼年・怪我が治らない週は登録できない', () => {
    const s = snapAt(100, [mon('a'), mon('b', { lifeStage: 0 }), mon('c', { injuryDaysLeft: 30 })]);
    expect(entryStateOf(s, weekOf(2), s.monsters[0]!).kind).toBe('blocked');
    expect(entryStateOf(s, weekOf(16), s.monsters[1]!).kind).toBe('blocked');
    expect(entryStateOf(s, weekOf(16), s.monsters[2]!).kind).toBe('blocked');
    expect(entryStateOf(s, weekOf(20), s.monsters[2]!).kind).toBe('open');
  });

  it('予選を勝ち抜かないと出られない大会は登録できず、勝ち抜けば自動で出る', () => {
    const before = snapAt(10, [mon('a')]);
    expect(entryStateOf(before, weekOf(11), before.monsters[0]!).kind).toBe('auto');
    expect(entryStateOf(before, weekOf(12), before.monsters[0]!).kind).toBe('blocked');
    const passed = snapAt(80, [mon('a'), mon('b')], [{ key: '1-spring', ids: [{ id: 'a', district: 'x', place: 1, pts: 0 }] }]);
    expect(entryStateOf(passed, weekOf(12), passed.monsters[0]!).kind).toBe('auto');
    expect(entryStateOf(passed, weekOf(12), passed.monsters[1]!).kind).toBe('blocked');
  });

  it('3か月ごとのカレンダーは1年で50週ぶんになる', () => {
    let n = 0;
    for (let q = 0; q < 4; q++) n += quarterCalendar(calendar, q).months.reduce((a, m) => a + m.weeks.length, 0);
    expect(n).toBe(50);
    expect(quarterCalendar(calendar, 0).months.map((m) => m.month)).toEqual([1, 2, 3]);
    expect(quarterOfDay(0)).toBe(0);
    expect(quarterOfDay(349)).toBe(3);
    expect(quarterOfDay(350)).toBe(4);
  });
});
