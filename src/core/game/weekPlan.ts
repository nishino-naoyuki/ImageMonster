/**
 * S05 育成の「今週の行動」：選んだ行動の保存、1週間の見込み、結果のまとめ。画面の部品には依存しない。
 * 実際の日ごとの処理は dayProcessor.ts。ここの見込みはトレーナーの一言に使うだけで、結果は変えない。
 */
import type { MonsterEntity } from '../types/monster.ts';
import type { DayProcessResult, Snap } from './dayProcessor.ts';
import { TRAINER_STOP_FATIGUE } from './dayProcessor.ts';
import { restRecovery } from './growth.ts';
import { INTENSITY_FATIGUE, INTENSITY_LABEL, SKILL_LEARN_FATIGUE, STAT_NAMES, TRAINING_MENU_NAMES } from './rules.ts';
import { skillById } from './skills.ts';
import type { DailyPlan } from './state.ts';
import { tutorialAct } from './tutorial.ts';

/** おまかせのとき、疲労がこの値以上の日は休ませる（見込みの計算と説明に使う） */
export const AUTO_REST_FATIGUE = 50;

/** 個体の「今週の行動」を選ぶ（チュートリアルの「行動を選ぶ」も済ませる） */
export function choosePlan(s: Snap, monsterId: string, plan: DailyPlan): Snap {
  return tutorialAct({ ...s, progress: { ...s.progress, plans: { ...s.progress.plans, [monsterId]: plan } } }, 'choosePlan');
}

/** 1週間（7日）で休ませる日数の見込み。大会の日（7日目）は練習しない */
export function forecastRestDays(m: Pick<MonsterEntity, 'fatigue' | 'constitution' | 'injuryDaysLeft'>, plan: DailyPlan, restLv: number): number {
  const injured = m.injuryDaysLeft > 0;
  const restRec = restRecovery(m.constitution, restLv);
  let f = m.fatigue;
  let restDays = 0;
  for (let d = 0; d < 6; d++) {
    if (injured || plan.kind === 'rest' || (plan.kind === 'auto' && f >= AUTO_REST_FATIGUE) || ((plan.kind === 'train' || plan.kind === 'skill') && f >= TRAINER_STOP_FATIGUE)) {
      f = Math.max(0, f - restRec);
      restDays += 1;
      continue;
    }
    f = Math.min(100, f + (plan.kind === 'train' ? INTENSITY_FATIGUE[plan.intensity ?? 1] : plan.kind === 'skill' ? SKILL_LEARN_FATIGUE : 10));
  }
  return restDays;
}

/** 育成画面でのトレーナー（幼年は牧場長）の一言。juvenileLine は幼年に話す、その月の鑑定の一言（DEC-20261220-03） */
export function trainingComment(m: MonsterEntity, plan: DailyPlan, restLv: number, juvenileLine: string): string {
  if (m.injuryDaysLeft > 0) return `今は治療中です。あと${m.injuryDaysLeft}日は休ませましょう。`;
  if (m.fatigue >= 70) return 'かなり疲れています。今週は休養させないと怪我が心配です。';
  const restDays = forecastRestDays(m, plan, restLv);
  if (restDays >= 2 && plan.kind !== 'rest') return `この練習だと疲れがたまり、${restDays}日ほど休ませることになりそうです。`;
  if (m.lifeStage === 0) return juvenileLine;
  if (plan.kind === 'train' && plan.intensity === 2) return '強い練習はよく伸びますが、疲れもたまります。';
  return '調子は良さそうです。どんどん鍛えましょう！';
}

/** 行動の呼び名（治療中かどうかは呼ぶ側で見る） */
export function planLabel(p: DailyPlan): string {
  switch (p.kind) {
    case 'train':
      return `${TRAINING_MENU_NAMES[p.stat ?? 0]}（${INTENSITY_LABEL[p.intensity ?? 1]}）`;
    case 'rest':
      return '休養';
    case 'skill':
      return `技習得「${skillById(p.skillId ?? 0)?.name ?? ''}」`;
    case 'media':
      return 'メディア出演';
    default:
      return 'おまかせ';
  }
}

/** 1週間の行動結果から、その子の「今週の結果」の文を作る（能力の伸び・怪我・技・休んだ日・疲労） */
export function weekResultLines(m: Pick<MonsterEntity, 'monsterId' | 'fatigue'>, dailyActions: readonly { actions: DayProcessResult['actions'] }[]): string[] {
  const gains = [0, 0, 0, 0, 0, 0, 0, 0];
  const lines: string[] = [];
  let rest = 0;
  let lastFatigue = m.fatigue;
  for (const d of dailyActions) {
    for (const a of d.actions.filter((x) => x.monsterId === m.monsterId)) {
      if (a.gains) a.gains.forEach((g, k) => (gains[k]! += g));
      if (a.text.includes('休')) rest += 1;
      if (a.injury) lines.push(`怪我：${a.injury}`);
      if (a.text.includes('覚えました') || a.text.includes('身につき') || a.text.includes('出演')) lines.push(a.text);
      lastFatigue = a.fatigueAfter;
    }
  }
  const up = gains.map((g, k) => ({ g, k })).filter((x) => x.g > 0.05);
  lines.unshift(up.length > 0 ? `能力アップ：${up.map((x) => `${STAT_NAMES[x.k]} +${x.g.toFixed(1)}`).join('　')}` : '能力は伸びませんでした');
  lines.push(`休んだ日：${rest}日　疲労：${Math.round(lastFatigue)}`);
  return lines;
}
