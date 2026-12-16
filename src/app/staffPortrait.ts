/**
 * トレーナー・牧場長の立ち絵の割り当て（docs/design/20_トレーナー・牧場長の立ち絵プロンプト（コピペ用）.md）。
 * スタッフは名前がランダムに作られるので、立ち絵はトレーナー12枚・牧場長8枚を用意し、名前の「名」で男女を決めて、
 * 名前のハッシュで1枚を選ぶ（同じ人はいつも同じ絵）。画像は public/assets/staff/ に置く。無い絵は画面側で代わりを出す。
 */
import { hashSeed } from '../core/game/tournament.ts';

const MALE = new Set(['健', '翔', '大輔', '拓海', '蓮', '悠斗', '亮']);
const FEMALE = new Set(['美咲', '陽菜', '結衣', '彩', '舞']);
const COUNT = { trainer: { m: 6, f: 6 }, director: { m: 4, f: 4 } } as const;

/** 立ち絵のパス（例：/assets/staff/trainer_f03.png） */
export function staffPortraitPath(staff: { role: 1 | 2; name: string; sex?: 'm' | 'f' }): string {
  const role = staff.role === 1 ? 'trainer' : 'director';
  // 最初からいるスタッフ（名前に「初期」が入る）は決まった絵
  if (staff.name.includes('初期')) return staff.role === 1 ? '/assets/staff/trainer_m04.png' : '/assets/staff/director_m01.png';
  const given = staff.name.split(' ')[1] ?? staff.name;
  const h = hashSeed('staff', staff.name);
  const sex: 'm' | 'f' = staff.sex ?? (MALE.has(given) ? 'm' : FEMALE.has(given) ? 'f' : h % 2 === 0 ? 'm' : 'f');
  const n = COUNT[role][sex];
  const idx = ((h >>> 4) % n) + 1;
  return `/assets/staff/${role}_${sex}${String(idx).padStart(2, '0')}.png`;
}
