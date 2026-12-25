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

function strHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 架空の祖先（写真誕生・CPU の擬似血統）の名前。ID から毎回同じ名前を作る（2026-12-20 ユーザー指示：
 * 「ボモンの父」ではなく、テキトーな名前を付ける）
 */
export function ancestorNameFor(monsterId: string): string {
  return suggestMonsterName(strHash(`ancestor:${monsterId}`));
}

/** 旧セーブに残っている「〇〇の父母…」という祖先の名前を、架空の名前に読み替える（それ以外の名前はそのまま） */
export function displayAncestorName(monsterId: string, name: string): string {
  return /の[父母]+$/.test(name) && monsterId.includes('-A') ? ancestorNameFor(monsterId) : name;
}
