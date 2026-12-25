/**
 * 全国の CPU トレーナー（他牧場のトレーナー）の一覧（DEC-20261213-17）。
 * セーブには持たず、CPU の個体（progress.cpu）と箱庭の ID から毎回同じ結果を作る【仮決め】。
 * - 地区ごとに、CPU区分（弱小・通常・中堅・強豪）それぞれのトレーナーを
 *   「その地区の基準現役数 × 区分の割合 ÷ 4」人（最低1人）置く。1人あたり現役おおよそ4体。
 * - 個体は、同じ地区・同じ区分のトレーナーの誰かに ID のハッシュで割り当てる（入れ替わっても担当は変わらない）。
 * - トレーナーのランク（E〜S）は区分で決まる：弱小 E/D・通常 D/C・中堅 C/B・強豪 A/S。
 *   CPU の強さ（区分による育成環境・バフ）と同じ物差しなので、ランクの高いトレーナーほど強い個体を育てている。
 * - 引退して繁殖入りした個体は一覧に出さない（現役と幼年だけ）。
 * - 男女はトレーナー ID だけで決める（箱庭が変わっても同じ）。一人ずつの立ち絵（DEC-20261214-02）を ID で割り当てるため、
 *   名前の「名」は男女に合わせて選ぶ（姓・名は箱庭ごとに変わってよい）。
 */
import type { RegionsDistrictsMaster } from '../types/master.ts';
import type { StaffOverallRank } from '../types/world.ts';
import { isCpuActive } from './cpuWorld.ts';
import type { CpuMonster } from './state.ts';
import { hashSeed, rollingStats } from './tournament.ts';

/** CPU区分の割合（cpuWorld.ts の CPU_TIER_WEIGHTS と同じ） */
const TIER_SHARE = [20, 50, 25, 5] as const;
/** トレーナー1人あたりの現役の目安【仮決め】 */
const MONSTERS_PER_TRAINER = 4;
/** 区分ごとのランクの候補（ハッシュでどちらかに決める） */
const TIER_RANKS: readonly (readonly StaffOverallRank[])[] = [
  [0, 1],
  [1, 2, 2],
  [2, 3, 3],
  [4, 4, 5]
];
const SURNAMES = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '佐々木', '松本', '井上', '木村', '林', '清水', '斎藤', '山口', '森', '池田', '橋本', '阿部', '石川', '前田', '藤田', '岡田', '後藤', '長谷川'];
/** 名（男女別）。立ち絵の男女と名前が食い違わないよう分けて持つ */
const GIVEN_M = ['健', '翔', '大輔', '拓海', '蓮', '悠斗', '亮', '誠', '剛', '大和', '颯太', '浩二', '修', '陸', '隼人', '勇気'];
const GIVEN_F = ['美咲', '陽菜', '結衣', '彩', '舞', '葵', '真理子', '恵', '凛', 'さくら', '由美', '楓', '奈々', '和子', '芽衣', '遥'];
const RANCH_HEAD = ['ひだまり', 'あおぞら', 'こもれび', 'しろがね', 'くれない', 'みどり', 'あかつき', 'はやて', 'いなほ', 'ほしぞら', 'かざぐるま', 'つばさ'];

export interface CpuTrainer {
  id: string;
  name: string;
  /** 男女（m/f）。ID だけで決まる */
  sex: 'm' | 'f';
  ranchName: string;
  district: string;
  tier: 0 | 1 | 2 | 3;
  rank: StaffOverallRank;
}

export interface CpuTrainerSummary extends CpuTrainer {
  actives: CpuMonster[];
  juveniles: CpuMonster[];
  /** 担当している現役の直近50週ポイント合計×10 */
  points10: number;
  matches: number;
  wins: number;
  titles: number;
}

function trainerCount(baselinePop: number, tier: number): number {
  return Math.max(1, Math.round((baselinePop * TIER_SHARE[tier]!) / 100 / MONSTERS_PER_TRAINER));
}

/** トレーナー ID から男女を決める（箱庭に関係なく同じ。立ち絵の見た目もこの ID から作る） */
export function cpuTrainerSex(id: string): 'm' | 'f' {
  return hashSeed('cpu-trainer-look', id) % 2 === 0 ? 'm' : 'f';
}

/** 一人ずつの立ち絵のパス（public/assets/trainers/{ID}.png、DEC-20261214-02）。無いときは画面側で共通の立ち絵に戻す */
export function cpuTrainerPortraitPath(id: string): string {
  return `/assets/trainers/${id}.png`;
}

function makeTrainer(worldSeed: string | number, district: string, tier: 0 | 1 | 2 | 3, slot: number): CpuTrainer {
  const h = hashSeed(worldSeed, 'cpu-trainer', district, tier, slot);
  const ranks = TIER_RANKS[tier]!;
  const id = `tr-${district}-${tier}-${slot}`;
  const sex = cpuTrainerSex(id);
  const given = sex === 'm' ? GIVEN_M : GIVEN_F;
  return {
    id,
    sex,
    name: `${SURNAMES[h % SURNAMES.length]} ${given[(h >>> 8) % given.length]}`,
    ranchName: `${RANCH_HEAD[(h >>> 13) % RANCH_HEAD.length]}牧場`,
    district,
    tier,
    rank: ranks[(h >>> 18) % ranks.length]!
  };
}

/** 全国のトレーナー（個体の割り当て前）。地区の基準現役数だけで決まる */
export function listCpuTrainers(regions: RegionsDistrictsMaster, worldSeed: string | number): CpuTrainer[] {
  const out: CpuTrainer[] = [];
  for (const r of regions.regions) {
    for (const d of r.districts) {
      for (const tier of [0, 1, 2, 3] as const) {
        const n = trainerCount(d.baselineActivePop, tier);
        for (let slot = 0; slot < n; slot++) out.push(makeTrainer(worldSeed, d.id, tier, slot));
      }
    }
  }
  return out;
}

/** トレーナー（＝CPU の牧場）の ID から作る（ID は tr-{地区}-{区分}-{番号}）。形が違えば null */
export function cpuTrainerById(id: string, worldSeed: string | number): CpuTrainer | null {
  const m = id.match(/^tr-(.+)-([0-3])-(\d+)$/);
  return m ? makeTrainer(worldSeed, m[1]!, Number(m[2]) as 0 | 1 | 2 | 3, Number(m[3])) : null;
}

/** 牧場の ID から地区と区分を読む（DEC-20261220-16：生まれた子はその牧場の地区・区分になる） */
export function ranchPlaceOf(id: string): { district: string; tier: 0 | 1 | 2 | 3 } | null {
  const m = id.match(/^tr-(.+)-([0-3])-(\d+)$/);
  return m ? { district: m[1]!, tier: Number(m[2]) as 0 | 1 | 2 | 3 } : null;
}

/** 全国の牧場の ID（トレーナー1人＝1牧場）。名前などは要らないときに使う */
export function listRanchIds(regions: RegionsDistrictsMaster): string[] {
  const out: string[] = [];
  for (const r of regions.regions) {
    for (const d of r.districts) {
      for (const tier of [0, 1, 2, 3] as const) {
        const n = trainerCount(d.baselineActivePop, tier);
        for (let slot = 0; slot < n; slot++) out.push(`tr-${d.id}-${tier}-${slot}`);
      }
    }
  }
  return out;
}

/** 個体の担当トレーナーの ID（地区が見つからないときは区分の1人目） */
export function cpuTrainerIdOf(c: Pick<CpuMonster, 'id' | 'district' | 'tier'> & { trainerId?: string }, regions: RegionsDistrictsMaster): string {
  if (c.trainerId) return c.trainerId;
  const d = regions.regions.flatMap((r) => r.districts).find((x) => x.id === c.district);
  const n = d ? trainerCount(d.baselineActivePop, c.tier) : 1;
  return `tr-${c.district}-${c.tier}-${hashSeed('cpu-trainer-slot', c.id) % n}`;
}

/** 担当トレーナー（バトルの作戦の賢さなどに使える。ランク 0:E〜5:S） */
export function cpuTrainerOf(c: Pick<CpuMonster, 'id' | 'district' | 'tier'> & { trainerId?: string }, regions: RegionsDistrictsMaster, worldSeed: string | number): CpuTrainer {
  const own = c.trainerId?.match(/^tr-(.+)-([0-3])-(\d+)$/);
  if (own) return makeTrainer(worldSeed, own[1]!, Number(own[2]) as 0 | 1 | 2 | 3, Number(own[3]));
  const id = cpuTrainerIdOf({ id: c.id, district: c.district, tier: c.tier }, regions);
  const slot = Number(id.slice(id.lastIndexOf('-') + 1));
  return makeTrainer(worldSeed, c.district, c.tier, slot);
}

/** 一覧用：トレーナーごとに担当の現役・幼年と成績をまとめる */
export function summarizeCpuTrainers(params: {
  cpu: readonly CpuMonster[];
  regions: RegionsDistrictsMaster;
  worldSeed: string | number;
  today: number;
  absWeek: number;
}): CpuTrainerSummary[] {
  const { cpu, regions, worldSeed, today, absWeek } = params;
  const map = new Map<string, CpuTrainerSummary>();
  for (const t of listCpuTrainers(regions, worldSeed)) map.set(t.id, { ...t, actives: [], juveniles: [], points10: 0, matches: 0, wins: 0, titles: 0 });
  for (const c of cpu) {
    if (c.retired) continue;
    const t = map.get(cpuTrainerIdOf(c, regions));
    if (!t) continue;
    if (isCpuActive(c, today)) {
      t.actives.push(c);
      t.points10 += rollingStats(c.hist, absWeek).total10;
      t.matches += c.matches;
      t.wins += c.wins;
      t.titles += c.titles.length;
    } else {
      t.juveniles.push(c);
    }
  }
  return [...map.values()];
}
