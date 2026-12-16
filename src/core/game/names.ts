import { Mulberry32Rng } from '../rng/seededRng.ts';

const NAME_HEAD = ['ガ', 'ボ', 'ピ', 'モ', 'ル', 'ザ', 'キ', 'ポ', 'ド', 'ミ', 'ラ', 'グ', 'ペ', 'ネ', 'ズ', 'ハ'];
const NAME_MID = ['ル', 'ラ', 'ロ', 'ン', 'ク', 'リ', 'モ', 'ゴ', 'ピ', 'ム', 'ニ'];
const NAME_TAIL = ['ン', 'ス', 'ゴン', 'ラ', 'ピー', 'モン', 'ゾー', 'ック', 'ル', 'ドン', 'ロ', 'ポン'];

/** 「おまかせ」の名前【仮置き】（仕様未決。カタカナの音を組み合わせるだけ） */
export function suggestMonsterName(seed: number): string {
  const rng = new Mulberry32Rng(seed >>> 0);
  const pick = (arr: readonly string[]) => arr[rng.nextInt(0, arr.length - 1)]!;
  const mids = rng.nextInt(0, 2);
  let name = pick(NAME_HEAD);
  for (let i = 0; i < mids; i++) name += pick(NAME_MID);
  name += pick(NAME_TAIL);
  return name.replace(/ンン/g, 'ン');
}
