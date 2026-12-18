import { describe, expect, it } from 'vitest';
import type { Snap } from '../../src/core/game/dayProcessor.ts';
import {
  EVENT_TUTORIALS,
  currentEventTutorial,
  eventTutorialFor,
  eventTutorialText,
  startEventTutorial,
  startTutorial,
  tutorialAct,
  tutorialNext,
  tutorialSkip,
  type EventTutorialId,
  type TutorialState
} from '../../src/core/game/tutorial.ts';
import { weekInfo } from '../../src/core/game/tournament.ts';
import type { CalendarMaster } from '../../src/core/types/master.ts';
import calendarJson from '../../public/master/calendar.json';

const calendar = calendarJson as unknown as CalendarMaster;
const DAY_OF_WEEK = (week: number) => (week - 1) * 7;

function snap(tutorial: TutorialState | undefined, day = DAY_OF_WEEK(16), entries: Record<string, string[]> = {}): Snap {
  return {
    meta: { currentDay: day },
    monsters: [],
    progress: { tutorial, entries }
  } as unknown as Snap;
}
const done: TutorialState = { status: 'done', step: 'finish', startDay: 84 };

describe('大会の初回案内', () => {
  it('カレンダーの週と案内が合う（月例・夏・秋・冬・春の地区予選）', () => {
    const byWeek = (w: number) => eventTutorialFor(weekInfo(calendar, DAY_OF_WEEK(w)));
    for (const w of [4, 8, 16, 20, 29, 33, 41]) expect(byWeek(w)).toBe('monthly');
    expect(byWeek(11)).toBe('spring');
    expect(byWeek(24)).toBe('summer');
    expect(byWeek(36)).toBe('autumn');
    expect(byWeek(44)).toBe('winter');
    for (const w of [1, 12, 13, 25, 37, 45, 50]) expect(byWeek(w)).toBeNull();
  });

  it('基本のチュートリアルを見終えた箱庭だけで、一度だけ始まる', () => {
    const week = weekInfo(calendar, DAY_OF_WEEK(16));
    // 旧セーブ・案内中には出さない
    expect(startEventTutorial(snap({ status: 'none', step: 'welcome', startDay: 0 }), week).progress.tutorial?.event).toBeUndefined();
    expect(startEventTutorial(snap({ status: 'active', step: 'welcome', startDay: 0 }), week).progress.tutorial?.event).toBeUndefined();
    // 月例：説明 → 大会を開く → 登録 → 説明
    let s = startEventTutorial(snap(done), week);
    expect(currentEventTutorial(s.progress.tutorial)?.step.key).toBe('intro');
    s = tutorialNext(s);
    expect(currentEventTutorial(s.progress.tutorial)?.step.key).toBe('rules');
    s = tutorialNext(s);
    expect(currentEventTutorial(s.progress.tutorial)?.step.key).toBe('open');
    expect(tutorialAct(s, 'enterTournament')).toBe(s);
    s = tutorialAct(s, 'openTournament');
    expect(currentEventTutorial(s.progress.tutorial)?.step.key).toBe('enter');
    s = tutorialAct(s, 'enterTournament');
    expect(currentEventTutorial(s.progress.tutorial)?.step.key).toBe('after');
    s = tutorialNext(s);
    expect(currentEventTutorial(s.progress.tutorial)).toBeNull();
    expect(s.progress.tutorial?.seenEvents).toEqual(['monthly']);
    // 見終えたら、次の月例では出ない
    expect(startEventTutorial(s, weekInfo(calendar, DAY_OF_WEEK(20)))).toBe(s);
  });

  it('すでに今週登録していれば、登録の案内を飛ばす', () => {
    const s = startEventTutorial(snap(done, DAY_OF_WEEK(16), { '15': ['m1'] }), weekInfo(calendar, DAY_OF_WEEK(16)));
    expect(currentEventTutorial(s.progress.tutorial)?.step.key).toBe('after');
  });

  it('スキップ・週送りで終わり、「もう一度見る」で既読が消える', () => {
    const week = weekInfo(calendar, DAY_OF_WEEK(24));
    const s = startEventTutorial(snap(done, DAY_OF_WEEK(24)), week);
    expect(currentEventTutorial(s.progress.tutorial)?.id).toBe('summer');
    const skipped = tutorialSkip(s);
    expect(skipped.progress.tutorial?.seenEvents).toEqual(['summer']);
    expect(tutorialAct(s, 'advanceWeek').progress.tutorial?.seenEvents).toEqual(['summer']);
    const restarted = startTutorial(skipped);
    expect(restarted.progress.tutorial?.seenEvents).toBeUndefined();
  });

  it('どの案内にも文言がある', () => {
    for (const id of Object.keys(EVENT_TUTORIALS) as EventTutorialId[]) {
      for (const step of EVENT_TUTORIALS[id]) expect(eventTutorialText(snap(done), id, step.key).length).toBeGreaterThan(10);
    }
  });
});
