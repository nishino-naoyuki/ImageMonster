/**
 * 希少種の配合方法が分かるイベント（2026-12-20 ユーザーの依頼）。
 * - ランダムではなく、3年目から定期的に1種類ずつ分かる：毎年 3月第1週（種付けの季節の前）と 9月第1週
 *   → 3年目3月・3年目9月・4年目3月・4年目9月・5年目3月・5年目9月 で6種類すべて分かる【仮決め】
 * - 分かる順は、作りやすいもの（希少度の低いもの）から：機獣 → グリフォン → 幻獣 → 多頭獣 → フェニックス → ドラゴン
 * - 分かった方法は交配の画面の「希少種の配合メモ」で見られ、その組み合わせが条件を満たすと牧場長が教えてくれる
 * - プロト（写真から 1/256 で生まれる）は配合では生まれないので、ここには無い
 * 配合の判定そのもの（pedigreeService.ts の RARE_RECIPES・evaluateRareSpeciesRecipes）は変えない。
 */
import { RARE_RECIPES, type RareRecipeDef } from '../genetics/pedigreeService.ts';
import type { GameProgress } from './state.ts';

/** 分かる順（種族 ID） */
export const RARE_RECIPE_ORDER: readonly string[] = ['21', '19', '22', '23', '20', '18'];
/** 分かりはじめる年 */
export const RARE_RECIPE_FROM_YEAR = 3;
/** 毎年分かる月（その月の第1週から） */
export const RARE_RECIPE_MONTHS: readonly number[] = [3, 9];

const GEN_NAME: Record<number, string> = { 1: '親', 2: '祖父母', 3: '曽祖父母', 4: '4代前', 5: '5代前' };

export function knownRareRecipes(p: GameProgress | undefined): string[] {
  return p?.rareRecipes ?? [];
}

/** 次に分かる希少種（全部分かっていれば null） */
export function nextRareRecipe(p: GameProgress | undefined): RareRecipeDef | null {
  const known = new Set(knownRareRecipes(p));
  const id = RARE_RECIPE_ORDER.find((x) => !known.has(x));
  return id ? RARE_RECIPES.find((r) => r.speciesId === id) ?? null : null;
}

/** 今の時期（年・月）までに分かっているはずの数 */
export function rareRecipesDueBy(year: number, month: number): number {
  if (year < RARE_RECIPE_FROM_YEAR) return 0;
  const perYear = RARE_RECIPE_MONTHS.length;
  const thisYear = RARE_RECIPE_MONTHS.filter((m) => month >= m).length;
  return Math.min(RARE_RECIPE_ORDER.length, (year - RARE_RECIPE_FROM_YEAR) * perYear + thisYear);
}

/**
 * 今、配合方法が分かるイベントを出す時期か：分かる月（3月・9月）で、分かっている数が時期の数に届いていない。
 * 見のがした分（デバッグで日付を飛ばしたときなど）は、次の分かる月に1週1つずつ出る
 */
export function rareRecipeEventDue(p: GameProgress | undefined, year: number, month: number): boolean {
  if (!RARE_RECIPE_MONTHS.includes(month)) return false;
  return knownRareRecipes(p).length < rareRecipesDueBy(year, month) && nextRareRecipe(p) !== null;
}

export function learnRareRecipe(p: GameProgress, speciesId: string): GameProgress {
  const known = knownRareRecipes(p);
  return known.includes(speciesId) ? p : { ...p, rareRecipes: [...known, speciesId] };
}

/** 配合方法の説明（ゲームの言い方） */
export function rareRecipeText(def: RareRecipeDef, speciesName: (id: string) => string): string {
  const names = def.requiredSpeciesIds.map((id) => `「${speciesName(id)}」`);
  const gen = def.maxGeneration;
  const within = `${GEN_NAME[gen] ?? `${gen}代前`}までの血統`;
  const atMax = `${GEN_NAME[gen] ?? `${gen}代前`}（子から見て${gen}代前）に、そのどれかがいること`;
  // 生まれる確率は内部の情報なので出さない（2026-12-20 ユーザー指示）
  const rate = '条件がそろうと、生まれることがある';
  if (def.rule === 'three_both_sides') {
    return `${names.join('・')}の3種族すべてが${within}にいて、父方と母方の両方に少なくとも1つずつ入っていること。さらに${atMax}。${rate}。`;
  }
  const ghost = def.rule === 'two_separate_ghost34' ? `さらに「${speciesName('13')}」が曽祖父母か4代前にいること。` : '';
  return `${names.join('と')}を、${within}の父方と母方に分けて入れること（片方ずつ）。さらに${atMax}。${ghost}${rate}。`;
}
