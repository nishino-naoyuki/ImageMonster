import { describe, expect, it } from 'vitest';
import {
  applyTutorialAction,
  currentTutorialStep,
  defaultTutorial,
  isTutorialActive,
  nextTutorialStep,
  skipTutorial,
  TUTORIAL_STEPS,
  type TutorialAction,
  type TutorialState
} from '../../src/core/game/tutorial.ts';

const start: TutorialState = { status: 'active', step: 'welcome', startDay: 84 };
const ACTIONS: TutorialAction[] = ['openTraining', 'choosePlan', 'openTournament', 'enterTournament', 'openShop', 'buyGoods', 'equipGoods', 'advanceWeek', 'openBreeding', 'breed', 'openPhotoBirth', 'photoRegister'];

describe('チュートリアルの進行', () => {
  it('育成 → 大会 → 1週進める → 種付け → 出産 → 写真から1体誕生の順に並ぶ', () => {
    expect(TUTORIAL_STEPS.map((x) => x.id)).toEqual([
      'welcome', 'openTraining', 'stats', 'choosePlan', 'openTournament', 'enterTournament', 'openShop', 'buyGoods', 'equipGoods', 'advanceWeek', 'buyDam', 'openBreeding', 'breed', 'birth', 'openPhotoBirth', 'photoRegister', 'finish'
    ]);
    const chapters = TUTORIAL_STEPS.map((x) => x.chapter).filter((c) => c !== 0);
    expect(chapters).toEqual([...chapters].sort());
  });

  it('「次へ」だけで最後まで進み、完了すると出なくなる', () => {
    let t = start;
    const seen: string[] = [];
    while (isTutorialActive(t)) {
      seen.push(t.step);
      t = nextTutorialStep(t);
    }
    expect(seen).toEqual(TUTORIAL_STEPS.map((x) => x.id));
    expect(t.status).toBe('done');
    expect(currentTutorialStep(t)).toBeNull();
    expect(nextTutorialStep(t)).toBe(t);
    for (const a of ACTIONS) expect(applyTutorialAction(t, a)).toBe(t);
  });

  it('待っている操作をしたときだけ自動で進み、ほかの操作では進まない', () => {
    for (const step of TUTORIAL_STEPS) {
      const t: TutorialState = { ...start, step: step.id };
      for (const a of ACTIONS) {
        if (a === step.waitFor) expect(applyTutorialAction(t, a)).toEqual(nextTutorialStep(t));
        else expect(applyTutorialAction(t, a)).toBe(t);
      }
    }
  });

  it('どのステップからでもスキップでき、スキップ後は操作しても出ない', () => {
    for (const step of TUTORIAL_STEPS) {
      const t = skipTutorial({ ...start, step: step.id });
      expect(t.status).toBe('skipped');
      expect(currentTutorialStep(t)).toBeNull();
      for (const a of ACTIONS) expect(applyTutorialAction(t, a)).toBe(t);
    }
  });

  it('既定値（旧セーブに補う値）では何も出ない', () => {
    expect(currentTutorialStep(defaultTutorial())).toBeNull();
    expect(currentTutorialStep(undefined)).toBeNull();
  });
});
