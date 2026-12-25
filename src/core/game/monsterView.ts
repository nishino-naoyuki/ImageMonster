/**
 * モンスターの状態から計算で決まる表示用の値と言葉（年齢・年初の能力・装備・鑑定の一言など）。画面の部品には依存しない。
 */
import type { MonsterEntity } from '../types/monster.ts';
import type { WorldSnapshot } from '../types/world.ts';
import type { GameProgress } from './state.ts';
import { DAYS_PER_MONTH, DAYS_PER_WEEK, DAYS_PER_YEAR, competitionStartDay, kazoeAge } from './rules.ts';

export const STAGE_LABEL = ['幼年', '現役', '繁殖'] as const;

/** 年齢は数え年（生まれた年が0歳、1月1日に1つ年をとる、DEC-20261213-01）。1歳までは生後の月数も出す */
export function ageText(today: number, birthDay: number): string {
  const y = kazoeAge(today, birthDay);
  if (y >= 2) return `${y}歳`;
  const mo = Math.floor(Math.max(0, today - birthDay) / DAYS_PER_MONTH);
  return `${y}歳（生後${mo}か月）`;
}

export function sexMark(sex: 0 | 1): string {
  return sex === 0 ? '♂' : '♀';
}

export function fmtMil(v: number): string {
  return `${v.toLocaleString()} MIL`;
}

/** 8能力の合計（表示用。小数は切り捨て） */
export function statSum(stats: readonly number[]): number {
  return Math.floor(stats.reduce((a, b) => a + b, 0));
}

/** 大会に出られるようになるまでの週数（幼年の一覧用。最低1週） */
export function weeksUntilCompetition(today: number, birthDay: number): number {
  return Math.max(1, Math.ceil((competitionStartDay(birthDay) - today) / DAYS_PER_WEEK));
}

/** その年の年初（1月第1週）の能力値（DEC-20261212-47）。記録が無ければ今の値 */
export function yearStartStatsOf(s: { meta: { currentDay: number }; progress?: Pick<GameProgress, 'yearStartStats'> }, m: { monsterId: string; currentStats: readonly number[] }): readonly number[] {
  const r = s.progress?.yearStartStats;
  const year = Math.floor(s.meta.currentDay / DAYS_PER_YEAR) + 1;
  return (r && r.year === year ? r.stats[m.monsterId] : undefined) ?? m.currentStats;
}

/** 自牧場の個体が装備中のグッズ ID（耐久が残っているもの） */
export function equippedGoodsId(goods: readonly { goodsId: string; equippedTo: string | null; durability: number }[], monsterId: string): string | null {
  return goods.find((g) => g.equippedTo === monsterId && g.durability > 0)?.goodsId ?? null;
}

/** 自牧場の現役 */
export function activeMonsters(s: Pick<WorldSnapshot, 'monsters'>): MonsterEntity[] {
  return s.monsters.filter((m) => m.lifeStage === 1);
}

/** 詳細画面の鑑定の一言。潜在能力そのものは出さず、今どこまで育ったかをぼかして伝える */
export function appraisalText(m: MonsterEntity, today: number): string {
  const reach = m.currentStats.reduce((a, c, i) => a + c / Math.max(1, m.potentialStats[i]!), 0) / 8;
  const age = today - m.birthDay;
  if (m.lifeStage === 2) return '繁殖牧場でのんびり過ごしています。良い子を残してくれそうです。';
  if (reach < 0.45) return age < DAYS_PER_YEAR ? 'まだまだこれから。大きく伸びる余地がありそうです。' : '伸びしろはたっぷり。じっくり鍛えましょう。';
  if (reach < 0.75) return '順調に育っています。まだ伸びそうです。';
  if (reach < 0.92) return 'かなり仕上がってきました。';
  return 'ほぼ完成形です。ここからは調子の維持が大事です。';
}
