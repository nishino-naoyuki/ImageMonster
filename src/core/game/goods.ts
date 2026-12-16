/**
 * 戦闘グッズ26種（正本 §1.55 名称・効果は暫定、§1.57 価格確定、§1.56 耐久15）。
 * バトルで効果を使うのは基本能力8種・戦術の一部・回復2種。状態異常のお守り6種と
 * ひるみ系は、バトルに状態異常・ひるみがまだ無いため効果なし【未実装】。ブラストリング・アンカー（ノックバック）は
 * battleEngine の applyKnockback が id で見て効かせる（2026-12-12）。
 */
export type GoodsEffect =
  | { type: 'stat'; key: 'hp' | 'patk' | 'satk' | 'pdef' | 'sdef' | 'spd' | 'dex' | 'sta'; pct: number }
  | { type: 'crit'; add: number }
  | { type: 'acc'; add: number }
  | { type: 'gauge'; pct: number }
  | { type: 'guard'; add: number }
  | { type: 'staminaCost'; pct: number }
  | { type: 'heal'; hpBelow: number; healPct: number }
  | { type: 'energy'; staBelow: number; healPct: number }
  | { type: 'none' };

export interface GoodsDef {
  id: string;
  name: string;
  category: '基本能力' | '状態異常' | '戦術' | '防御・持久';
  description: string;
  price: number;
  effect: GoodsEffect;
}

export const GOODS_DURABILITY = 15;

export const GOODS: readonly GoodsDef[] = [
  { id: 'life_band', name: 'ライフバンド', category: '基本能力', description: '最大HP＋3%', price: 500, effect: { type: 'stat', key: 'hp', pct: 3 } },
  { id: 'power_band', name: 'パワーバンド', category: '基本能力', description: '物理攻撃力＋3%', price: 500, effect: { type: 'stat', key: 'patk', pct: 3 } },
  { id: 'mind_band', name: 'マインドバンド', category: '基本能力', description: '特殊攻撃力＋3%', price: 500, effect: { type: 'stat', key: 'satk', pct: 3 } },
  { id: 'guard_band', name: 'ガードバンド', category: '基本能力', description: '物理防御力＋3%', price: 500, effect: { type: 'stat', key: 'pdef', pct: 3 } },
  { id: 'mental_band', name: 'メンタルバンド', category: '基本能力', description: '特殊防御力＋3%', price: 500, effect: { type: 'stat', key: 'sdef', pct: 3 } },
  { id: 'speed_band', name: 'スピードバンド', category: '基本能力', description: '素早さ＋3%', price: 500, effect: { type: 'stat', key: 'spd', pct: 3 } },
  { id: 'tech_band', name: 'テクニカルバンド', category: '基本能力', description: '器用さ＋3%', price: 500, effect: { type: 'stat', key: 'dex', pct: 3 } },
  { id: 'tough_band', name: 'タフネスバンド', category: '基本能力', description: '最大スタミナ＋3%', price: 500, effect: { type: 'stat', key: 'sta', pct: 3 } },
  { id: 'anti_poison', name: '解毒のお守り', category: '状態異常', description: '毒からの回復判定確率＋20ポイント', price: 300, effect: { type: 'none' } },
  { id: 'anti_burn', name: '防熱のお守り', category: '状態異常', description: '火傷からの回復判定確率＋20ポイント', price: 300, effect: { type: 'none' } },
  { id: 'anti_para', name: '絶縁のお守り', category: '状態異常', description: '麻痺からの回復判定確率＋20ポイント', price: 300, effect: { type: 'none' } },
  { id: 'anti_fear', name: '勇気のお守り', category: '状態異常', description: '恐怖からの回復判定確率＋20ポイント', price: 300, effect: { type: 'none' } },
  { id: 'anti_conf', name: '冷静のお守り', category: '状態異常', description: '混乱からの回復判定確率＋20ポイント', price: 300, effect: { type: 'none' } },
  { id: 'anti_bind', name: '解放のお守り', category: '状態異常', description: '拘束からの回復判定確率＋20ポイント', price: 300, effect: { type: 'none' } },
  { id: 'crit_ring', name: 'クリティカルリング', category: '戦術', description: 'クリティカル率＋3ポイント', price: 800, effect: { type: 'crit', add: 0.03 } },
  { id: 'impact_ring', name: 'インパクトリング', category: '戦術', description: 'ひるませる確率＋5ポイント', price: 800, effect: { type: 'none' } },
  { id: 'focus_band', name: '集中バンド', category: '戦術', description: '命中率＋3ポイント', price: 800, effect: { type: 'acc', add: 0.03 } },
  { id: 'blast_ring', name: 'ブラストリング', category: '戦術', description: 'ノックバック距離＋20%', price: 800, effect: { type: 'none' } },
  { id: 'counter_ring', name: 'カウンターリング', category: '戦術', description: 'カウンター時クリティカル率＋5ポイント', price: 800, effect: { type: 'none' } },
  { id: 'spirit_charm', name: '闘魂のお守り', category: '戦術', description: '必殺技ゲージ蓄積量＋10%', price: 800, effect: { type: 'gauge', pct: 10 } },
  { id: 'anchor', name: 'アンカー', category: '防御・持久', description: '被ノックバック距離－20%', price: 800, effect: { type: 'none' } },
  { id: 'stabilizer', name: 'スタビライザー', category: '防御・持久', description: 'ひるむ確率－5ポイント', price: 800, effect: { type: 'none' } },
  { id: 'guard_belt', name: 'ガードベルト', category: '防御・持久', description: 'ガード軽減率＋5ポイント', price: 800, effect: { type: 'guard', add: 0.05 } },
  { id: 'stamina_belt', name: 'スタミナベルト', category: '防御・持久', description: '戦闘中スタミナ消費－10%', price: 800, effect: { type: 'staminaCost', pct: -10 } },
  { id: 'heal_ring', name: 'ヒールリング', category: '防御・持久', description: 'HP30%以下で最大HPの10%回復（1試合1回）', price: 1000, effect: { type: 'heal', hpBelow: 0.3, healPct: 0.1 } },
  { id: 'energy_ring', name: 'エナジーリング', category: '防御・持久', description: 'スタミナ20%以下で最大スタミナの20%回復（1試合1回）', price: 1000, effect: { type: 'energy', staBelow: 0.2, healPct: 0.2 } }
];

const BY_ID = new Map(GOODS.map((g) => [g.id, g]));
export function goodsById(id: string): GoodsDef | undefined {
  return BY_ID.get(id);
}

/**
 * CPU のグッズ（DEC-20261213-06）【仮決め】。CPU も1体1個まで身に着ける。
 * 着けているかどうか・何を着けるかは個体ごとに決まっていて変わらない（セーブには持たず、ID から毎回同じ結果を出す）。
 * 強豪の牧場ほど着けている：強豪度 0〜3 で 40％・60％・80％・95％。
 * 半分は自分の得意な能力のバンド、残りは効果のあるグッズ（効果準備中のものは除く）から選ぶ。耐久は減らない。
 */
export const CPU_GOODS_RATE = [0.4, 0.6, 0.8, 0.95] as const;
const STAT_BANDS = ['life_band', 'power_band', 'mind_band', 'guard_band', 'mental_band', 'speed_band', 'tech_band', 'tough_band'] as const;
/** effect が 'none' でも、バトルエンジンが ID を見て効果を出しているグッズ（ノックバック 2026-12-12、ひるみ・カウンター・状態異常のお守り 2026-12-13） */
const ENGINE_EFFECT_IDS: readonly string[] = ['blast_ring', 'anchor', 'impact_ring', 'counter_ring', 'stabilizer', 'anti_poison', 'anti_burn', 'anti_para', 'anti_fear', 'anti_conf', 'anti_bind'];
/** 効果が実装済みか（ショップの「準備中」表示に使う） */
export function goodsImplemented(g: GoodsDef): boolean {
  return g.effect.type !== 'none' || ENGINE_EFFECT_IDS.includes(g.id);
}
const EFFECTIVE_GOODS = GOODS.filter(goodsImplemented);

function idHash(id: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 0x100000000;
}

export function cpuGoodsId(c: { id: string; tier: number; pot: readonly number[] }): string | null {
  const rate = CPU_GOODS_RATE[Math.max(0, Math.min(3, c.tier))]!;
  if (idHash(c.id, 1) >= rate) return null;
  if (idHash(c.id, 2) < 0.5) {
    let best = 0;
    for (let k = 1; k < 8; k++) if ((c.pot[k] ?? 0) > (c.pot[best] ?? 0)) best = k;
    return STAT_BANDS[best]!;
  }
  return EFFECTIVE_GOODS[Math.floor(idHash(c.id, 3) * EFFECTIVE_GOODS.length)]!.id;
}
