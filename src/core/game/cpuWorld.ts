/**
 * CPU箱庭（全国47地区の他トレセンの現役）の簡易シミュレーション（07 の簡略版、正本 §1.16・§1.37・§6.3.17 C）。
 * - 地区ごとの現役数は regions_districts.json の baselineActivePop（全国2,173体）を保つ。
 * - CPU も同じ育成式（3.8 × 強度 × 年齢効率 × P/600 × 指導 × 施設）で毎日育ち、加齢・寿命で入れ替わる。
 * - 【仮決め】CPU の外見は種族の標準顔、技は年齢に応じて数個。
 * - 引退は12月の最終日にまとめて行い、引退した数だけ翌年3月最終週に同じ地区で0歳の個体が生まれる
 *   （DEC-20261212-39。CPU も種付け→出産のサイクルに合わせる。親の血統は持たない【仮決め】）。
 *   寿命で死んだ現役は、これまでどおりすぐ1歳の個体で補充する【仮決め】。
 */
import { isCpuRetireDay } from './breedingCycle.ts';
import { cpuTrainerIdOf, listRanchIds, ranchPlaceOf } from './cpuTrainers.ts';
import { suggestMonsterName } from './names.ts';
import { GROWTH_TYPE_REF_PARAMS, BASE_LIFESPAN_WEIGHTS, BASE_LIFESPAN_YEARS, CONSTITUTION_LIFESPAN_MULT } from '../photo/photoMonsterGenerator.ts';
import type { ISeededRng } from '../rng/seededRng.ts';
import type { RegionsDistrictsMaster, SpeciesDef } from '../types/master.ts';
import type { Constitution, GrowthType, StatTuple8 } from '../types/monster.ts';
import type { StaffOverallRank } from '../types/world.ts';
import { ageEfficiency, applyAgingDecline, computeTrainingGain, restRecovery, rollInjury } from './growth.ts';
import { ADULT_AGE_DAYS, BASE_GAIN, COACH_UNLOCK, DAYS_PER_MONTH, DAYS_PER_YEAR, JUVENILE_GAIN_MULT, isCompetitionAge } from './rules.ts';
import { INITIAL_SKILL_IDS, learnableSkills } from './skills.ts';
import type { CpuMonster } from './state.ts';

export const CPU_TIER_BUFF = [0, 0.02, 0.03, 0.04] as const;
const CPU_TIER_WEIGHTS = [20, 50, 25, 5];
/**
 * CPU の潜在能力の倍率（区分：弱小・通常・中堅・強豪）【仮決め 2026-12-16】。種族の傾向×200 に掛ける。
 * 50年の試算で、地区の1位がB+・全国の上位10体の平均がA・世界の上位10体の平均がA+ になるよう調整した。
 */
export const CPU_POT_MULT = [1.05, 1.25, 1.4, 1.6] as const;
/**
 * CPU の潜在能力の配り方【仮決め 2026-12-16】：8割は種族の配分（IMAMON_species_parameter_distribution.md の評価÷24）を基準に、
 * 能力ごとに少し揺らがせる。残り2割は種族に関係なく自由に配る（全体に平均的・2つの得意・ゆるいランダム）。
 * どちらも潜在能力の合計（強さ）は従来どおり「評価合計24×200×区分の倍率×0.82〜1.12」で、配り方だけが変わる。
 */
export const CPU_SPECIES_BASED_RATE = 0.8;
/** 種族の配分に掛ける揺らぎの幅（能力ごとに ±この割合の一様乱数） */
export const CPU_SPECIES_JITTER = 0.15;
/** 能力値の上限（0〜999）。超えた分は、まだ上限に届いていない能力へ配分の比で回す */
export const CPU_POT_STAT_MAX = 999;
export type CpuPotPattern = 'species' | 'balanced' | 'twinPeak' | 'random';
const INIT_GROWTH_WEIGHTS = [25, 40, 25, 10]; // §1.2 初期配置
const CONSTITUTION_WEIGHTS = [5, 15, 45, 25, 10];
/** 引退して繁殖入りした CPU を全国で何体まで覚えておくか【仮決め】（牧場が分からない旧い処理だけで使う） */
const MAX_RETIRED = 80;
/** 全国の繁殖オスの数（DEC-20261220-16：約100体） */
export const CPU_STALLION_TARGET = 100;
/** 牧場ごとの繁殖メスの上限・新しい箱庭で最初に置く数【仮決め v4.53】 */
export const CPU_MARES_PER_RANCH_MAX = 3;
export const CPU_MARES_PER_RANCH_INIT = 2;

function weighted(rng: ISeededRng, w: readonly number[]): number {
  const total = w.reduce((a, b) => a + b, 0);
  let r = rng.nextFloat() * total;
  for (let i = 0; i < w.length; i++) {
    r -= w[i]!;
    if (r <= 0) return i;
  }
  return w.length - 1;
}

/** CPU の指導ランク・施設Lv【仮決め】：強豪ほど良い環境 */
function cpuEnv(tier: number): { coach: StaffOverallRank; fac: number } {
  return [
    { coach: 1 as StaffOverallRank, fac: 1 },
    { coach: 2 as StaffOverallRank, fac: 2 },
    { coach: 3 as StaffOverallRank, fac: 3 },
    { coach: 4 as StaffOverallRank, fac: 5 }
  ][tier]!;
}

export function cpuGrowthParams(gt: GrowthType) {
  return GROWTH_TYPE_REF_PARAMS[gt];
}

/** 合計 total を重み w の比で8能力に配る。上限 CPU_POT_STAT_MAX を超えた分は残りの能力へ同じ比で回す */
export function distributeWithCap(total: number, w: readonly number[]): StatTuple8 {
  const out = [0, 0, 0, 0, 0, 0, 0, 0];
  const open = new Set(w.map((_, i) => i));
  let rest = Math.min(total, CPU_POT_STAT_MAX * 8);
  while (open.size > 0 && rest > 1e-6) {
    const sumW = [...open].reduce((a, i) => a + w[i]!, 0);
    let overflow = 0;
    for (const i of [...open]) {
      const v = out[i]! + (rest * w[i]!) / sumW;
      if (v >= CPU_POT_STAT_MAX) {
        overflow += v - CPU_POT_STAT_MAX;
        out[i] = CPU_POT_STAT_MAX;
        open.delete(i);
      } else out[i] = v;
    }
    rest = overflow;
  }
  return out.map((v) => Math.round(v * 100) / 100) as StatTuple8;
}

/**
 * CPU の潜在能力を作る（2026-12-16 振り直し）。
 * - 8割（CPU_SPECIES_BASED_RATE）：種族の評価（tendency）の比を基準に、能力ごとに ±CPU_SPECIES_JITTER の揺らぎ
 * - 2割：種族に関係なく自由に配る（balanced：ほぼ均等 / twinPeak：得意2つ / random：ゆるいランダム）
 */
export function rollCpuPotential(rng: ISeededRng, tendency: readonly number[], potMult: number): { pot: StatTuple8; pattern: CpuPotPattern } {
  const total = tendency.reduce((a, b) => a + b, 0) * 200 * potMult * (0.82 + rng.nextFloat() * 0.3);
  let pattern: CpuPotPattern = 'species';
  let w: number[];
  if (rng.nextFloat() < CPU_SPECIES_BASED_RATE) {
    w = tendency.map((t) => t * (1 + (rng.nextFloat() * 2 - 1) * CPU_SPECIES_JITTER));
  } else {
    const r = rng.nextFloat();
    if (r < 0.4) {
      pattern = 'balanced';
      w = tendency.map(() => 3 * (1 + (rng.nextFloat() * 2 - 1) * 0.12));
    } else if (r < 0.7) {
      pattern = 'twinPeak';
      const a = rng.nextInt(0, 7);
      const b = (a + rng.nextInt(1, 7)) % 8;
      w = tendency.map((_, i) => (i === a || i === b ? 4 : 2.6) * (1 + (rng.nextFloat() * 2 - 1) * 0.1));
    } else {
      pattern = 'random';
      w = tendency.map(() => 2 + rng.nextFloat() * 2);
    }
  }
  return { pot: distributeWithCap(total, w), pattern };
}

/** 誕生から ageDays までの標準的な育成をまとめて近似し、現在能力を作る */
function grownStats(pot: StatTuple8, gt: GrowthType, ageDays: number, tier: number): StatTuple8 {
  const gp = cpuGrowthParams(gt);
  let effSum = 0;
  for (let d = 0; d < ageDays; d += 7) effSum += ageEfficiency(gp, d) * Math.min(7, ageDays - d);
  const env = cpuEnv(tier);
  const unlock = COACH_UNLOCK[env.coach];
  // 6勤1休・普通強度・8能力を順番に練習した場合の平均（1能力あたり 6/7/8 の日数）
  const perStat = (effSum * BASE_GAIN * (6 / 7)) / 8;
  let cur = pot.map((p) => Math.min(p * unlock * 0.97, p * 0.2 + perStat * (p / 600) * 0.92)) as StatTuple8;
  const D = gp[3] * DAYS_PER_MONTH;
  for (let d = Math.floor(D); d < ageDays; d++) cur = applyAgingDecline(cur, gp, d);
  return cur.map((v) => Math.round(v * 100) / 100) as StatTuple8;
}

/** 配合で決まった子の中身（DEC-20261220-16）。createCpuMonster のくじの代わりに使う */
export interface CpuBredGenes {
  speciesId: string;
  attrId: number;
  sex: 0 | 1;
  growthType: GrowthType;
  growthParams: [number, number, number, number, number];
  constitution: Constitution;
  stability: 1 | 2 | 3 | 4 | 5;
  factorMask32: number;
  lineageId: number;
  lifespanDays: number;
  pot: StatTuple8;
  sireId: string;
  damId: string;
}

export function createCpuMonster(params: {
  rng: ISeededRng;
  id: string;
  district: string;
  species: SpeciesDef[];
  today: number;
  ageDays: number;
  /** 区分・性別・牧場を決めて作る（無ければくじ） */
  tier?: 0 | 1 | 2 | 3;
  sex?: 0 | 1;
  trainerId?: string;
  genes?: CpuBredGenes;
}): CpuMonster {
  const { rng, id, district, species, today, ageDays, genes } = params;
  const base = species.filter((s) => !s.isRare);
  const sp = (genes && species.find((s) => s.id === genes.speciesId)) || base[rng.nextInt(0, base.length - 1)]!;
  const attrId = genes ? genes.attrId : rng.nextInt(0, 6);
  const gt = genes ? genes.growthType : (weighted(rng, INIT_GROWTH_WEIGHTS) as GrowthType);
  const tier = params.tier ?? (weighted(rng, CPU_TIER_WEIGHTS) as 0 | 1 | 2 | 3);
  const constitution = genes ? genes.constitution : (weighted(rng, CONSTITUTION_WEIGHTS) as Constitution);
  const pot = genes ? genes.pot : rollCpuPotential(rng, sp.tendency, CPU_POT_MULT[tier]).pot;
  const baseYears = BASE_LIFESPAN_YEARS[weighted(rng, BASE_LIFESPAN_WEIGHTS)]!;
  let lifespanDays = genes ? genes.lifespanDays : Math.max(DAYS_PER_YEAR, Math.round(baseYears * CONSTITUTION_LIFESPAN_MULT[constitution] * DAYS_PER_YEAR));
  if (lifespanDays <= ageDays + 30) lifespanDays = ageDays + 30 + rng.nextInt(30, 700);
  const learn = learnableSkills(attrId, sp.id).filter((s) => !(INITIAL_SKILL_IDS as readonly number[]).includes(s.id));
  const skillIds: number[] = [...INITIAL_SKILL_IDS];
  // 覚えている通常技：初期技2つ＋（1＋年齢）個、最大3個【仮決め 2026-12-13 DEC-20261213-09：1歳でも3つ以上の技を使い、たいあたりばかりにしない】。
  // 足の遅い種族（素早さの傾向が2以下）は、咆哮（ほうこう）・カウンターを覚えやすい（重み3）
  const extra = Math.min(3, 1 + Math.floor(ageDays / DAYS_PER_YEAR));
  const normals = learn.filter((s) => !s.ultimate);
  const slowKind = (sp.tendency[5] ?? 3) <= 2;
  // 足の速い種族（素早さの傾向4以上）は遠距離技を覚えやすい（DEC-20261213-18：速い子は遠距離で戦う）
  const fastKind = (sp.tendency[5] ?? 3) >= 4;
  for (let i = 0; i < extra && normals.length > 0; i++) {
    const w = normals.map((k) => (slowKind && k.special ? 3 : fastKind && k.range === 'far' && !k.special ? 3 : 1));
    let r = rng.nextFloat() * w.reduce((a, b) => a + b, 0);
    let idx = 0;
    while (idx < normals.length - 1 && r >= w[idx]!) r -= w[idx++]!;
    const k = normals.splice(idx, 1)[0]!;
    skillIds.push(k.id);
  }
  if (ageDays >= DAYS_PER_YEAR * 2) {
    const ults = learn.filter((s) => s.ultimate);
    if (ults.length > 0) skillIds.push(ults[rng.nextInt(0, ults.length - 1)]!.id);
  }
  const sexRoll = rng.nextInt(0, 1) as 0 | 1;
  return {
    id,
    name: suggestMonsterName(rng.nextInt(1, 0x7ffffff)),
    speciesId: sp.id,
    attrId,
    sex: genes ? genes.sex : params.sex ?? sexRoll,
    district,
    birthDay: today - ageDays,
    lifespanDays,
    growthType: gt,
    pot,
    cur: grownStats(pot, gt, ageDays, tier),
    fatigue: rng.nextInt(0, 30),
    injuryDays: 0,
    tier,
    skillIds,
    retired: false,
    lineageId: genes ? genes.lineageId : sp.numId,
    constitution,
    hist: [],
    matches: 0,
    wins: 0,
    titles: [],
    ...(params.trainerId ? { trainerId: params.trainerId } : {}),
    ...(genes
      ? { sireId: genes.sireId, damId: genes.damId, growthParams: genes.growthParams, stability: genes.stability, factorMask32: genes.factorMask32 >>> 0 }
      : {})
  };
}

/**
 * 繁殖オスとしての評価（0〜100）。現役時代の実績から【仮決め】。配合料（app/breeding.ts の studFee）と、
 * 全国の繁殖オス約100体に誰を残すか（DEC-20261220-16）に使う
 */
export function cpuStudScore(c: Pick<CpuMonster, 'matches' | 'wins' | 'titles'>): number {
  const winRate = c.matches > 0 ? c.wins / c.matches : 0;
  return Math.min(100, c.titles.length * 18 + winRate * 40 + Math.min(20, c.wins * 0.5));
}

/** 繁殖オス（引退して繁殖入りしたオス） */
export function isCpuStallion(c: CpuMonster): boolean {
  return c.retired && c.sex === 0 && !c.fromPlayer;
}

/** 牧場の繁殖メス（引退して繁殖入りしたメスで、牧場が決まっているもの） */
export function isCpuMare(c: CpuMonster): boolean {
  return c.retired && c.sex === 1 && !c.fromPlayer && !!c.trainerId;
}

/** 繁殖オスを1体作る（親を持たない個体。新しい箱庭と、全国で100体に足りないときの補充）【仮決め】 */
export function createCpuStallion(rng: ISeededRng, id: string, district: string, species: SpeciesDef[], today: number): CpuMonster {
  const ageDays = (3 + rng.nextInt(0, 5)) * DAYS_PER_YEAR + rng.nextInt(0, DAYS_PER_YEAR - 1);
  const c = createCpuMonster({ rng, id, district, species, today, ageDays, sex: 0, tier: weighted(rng, [10, 40, 35, 15]) as 0 | 1 | 2 | 3 });
  const wins = rng.nextInt(5, 60);
  const titles = Array.from({ length: rng.nextInt(0, 3) }, (_, k) => `地区大会 優勝（${k + 1}）`);
  return { ...c, retired: true, retiredDay: today, matches: wins + rng.nextInt(5, 40), wins, titles, lifespanDays: Math.max(c.lifespanDays, ageDays + DAYS_PER_YEAR * 3) };
}

/** 牧場の繁殖メスを1体作る（その牧場の区分。新しい箱庭と、メスが足りないときの補充）【仮決め】 */
export function createCpuMare(rng: ISeededRng, id: string, ranchId: string, district: string, tier: 0 | 1 | 2 | 3, species: SpeciesDef[], today: number): CpuMonster {
  const ageDays = (3 + rng.nextInt(0, 3)) * DAYS_PER_YEAR + rng.nextInt(0, DAYS_PER_YEAR - 1);
  const c = createCpuMonster({ rng, id, district, species, today, ageDays, sex: 1, tier, trainerId: ranchId });
  return { ...c, retired: true, retiredDay: today, lifespanDays: Math.max(c.lifespanDays, ageDays + DAYS_PER_YEAR * 3) };
}

/** 新規箱庭の CPU 現役を全国に配置する（年齢は1〜7歳、若いほど多い） */
export function initCpuWorld(params: {
  rng: ISeededRng;
  regions: RegionsDistrictsMaster;
  species: SpeciesDef[];
  today: number;
}): { cpu: CpuMonster[]; seq: number } {
  const { rng, regions, species, today } = params;
  const cpu: CpuMonster[] = [];
  let seq = 0;
  const ageWeights = [30, 26, 20, 12, 7, 5];
  for (const region of regions.regions) {
    for (const d of region.districts) {
      for (let i = 0; i < d.baselineActivePop; i++) {
        const years = weighted(rng, ageWeights) + 1;
        const ageDays = years * DAYS_PER_YEAR + rng.nextInt(0, DAYS_PER_YEAR - 1);
        cpu.push(createCpuMonster({ rng, id: `cpu-${++seq}`, district: d.id, species, today, ageDays }));
      }
    }
  }
  // 繁殖入りしている CPU を最初から置く（DEC-20261220-16）：全国の繁殖オス約100体（3〜8歳）と、牧場ごとの繁殖メス【仮決め v4.53】
  // （旧：繁殖入りの CPU を全国40体、オスとメスをくじで）
  const districts = regions.regions.flatMap((r) => r.districts.map((d) => d.id));
  for (let i = 0; i < CPU_STALLION_TARGET; i++) cpu.push(createCpuStallion(rng, `cpu-${++seq}`, districts[rng.nextInt(0, districts.length - 1)]!, species, today));
  for (const ranchId of listRanchIds(regions)) {
    const place = ranchPlaceOf(ranchId)!;
    for (let i = 0; i < CPU_MARES_PER_RANCH_INIT; i++) cpu.push(createCpuMare(rng, `cpu-${++seq}`, ranchId, place.district, place.tier, species, today));
  }
  return { cpu, seq };
}

/** 12月に引退する条件【仮決め】：大会に出られる現役で、衰退開始から1年たっている */
export function isCpuRetireEligible(c: CpuMonster, day: number): boolean {
  if (c.retired) return false;
  const age = day - c.birthDay;
  return age >= ADULT_AGE_DAYS && age >= cpuGrowthParams(c.growthType)[3] * DAYS_PER_MONTH + DAYS_PER_YEAR;
}

/**
 * 次の12月の引退数の見込み（地区ごと）。新規箱庭・旧セーブで最初の3月の出産数に使う【仮決め】。
 * 年末まで寿命が残り、年末に引退の条件を満たす現役を数える。
 */
export function estimateCpuRetirements(cpu: CpuMonster[], day: number): Record<string, number> {
  const yearEnd = Math.floor(day / DAYS_PER_YEAR) * DAYS_PER_YEAR + DAYS_PER_YEAR - 1;
  const counts: Record<string, number> = {};
  for (const c of cpu) {
    if (c.retired || yearEnd - c.birthDay >= c.lifespanDays) continue;
    if (isCpuRetireEligible(c, yearEnd)) counts[c.district] = (counts[c.district] ?? 0) + 1;
  }
  return counts;
}

/** CPU の出産：地区ごとに counts の数だけ0歳の個体を加える（DEC-20261212-39） */
export function spawnCpuBirths(params: {
  rng: ISeededRng;
  cpu: CpuMonster[];
  seq: number;
  counts: Record<string, number>;
  species: SpeciesDef[];
  today: number;
}): { cpu: CpuMonster[]; seq: number; born: number } {
  const { rng, species, today } = params;
  let seq = params.seq;
  const added: CpuMonster[] = [];
  for (const [district, n] of Object.entries(params.counts)) {
    for (let i = 0; i < n; i++) added.push(createCpuMonster({ rng, id: `cpu-${++seq}`, district, species, today, ageDays: 0 }));
  }
  return { cpu: [...params.cpu, ...added], seq, born: added.length };
}

export function isCpuActive(c: CpuMonster, today: number): boolean {
  return !c.retired && isCompetitionAge(today, c.birthDay);
}

/**
 * CPU の1日分（大会日以外の行動・日末処理）。
 * 疲労50以上で休養、それ以外は8能力を順に普通強度で練習（【仮決め】§1.41 の重み表の代わり）。
 */
export function cpuDailyStep(params: {
  rng: ISeededRng;
  cpu: CpuMonster[];
  today: number;
  isTournamentDay: boolean;
  species: SpeciesDef[];
  seq: number;
  /** あれば、引退した子の行き先を DEC-20261220-16 の形にする（メスは牧場の繁殖メス、オスは全国の繁殖オス約100体） */
  regions?: RegionsDistrictsMaster;
}): { cpu: CpuMonster[]; seq: number; removed: CpuMonster[]; retiredByDistrict: Record<string, number> } {
  const { rng, today, isTournamentDay, species, regions } = params;
  const retiringF: CpuMonster[] = [];
  const retiringM: CpuMonster[] = [];
  const retireDay = isCpuRetireDay(today);
  const retiredByDistrict: Record<string, number> = {};
  let seq = params.seq;
  const next: CpuMonster[] = [];
  const removed: CpuMonster[] = [];
  let retiredCount = params.cpu.filter((c) => c.retired).length;
  for (const c0 of params.cpu) {
    const c: CpuMonster = { ...c0 };
    const age = today - c.birthDay;
    const gp = cpuGrowthParams(c.growthType);
    if (!c.retired) {
      if (c.injuryDays > 0) {
        c.injuryDays -= 1;
        c.fatigue = Math.max(0, c.fatigue - restRecovery(c.constitution, 2));
      } else if (!isTournamentDay) {
        if (c.fatigue >= 50) {
          c.fatigue = Math.max(0, c.fatigue - restRecovery(c.constitution, cpuEnv(c.tier).fac));
        } else {
          const stat = (today + Number.parseInt(c.id.slice(4), 10)) % 8;
          const env = cpuEnv(c.tier);
          const gain = computeTrainingGain(
            { potentialStats: c.pot, currentStats: c.cur, growthParams: gp, birthDay: c.birthDay },
            stat,
            1,
            { coachRank: env.coach, trainingLv: env.fac, isJuvenile: false, directorRank: 2, nurseryLv: 1 },
            today
          ) * (isCompetitionAge(today, c.birthDay) ? 1 : JUVENILE_GAIN_MULT);
          const cur = [...c.cur] as StatTuple8;
          cur[stat] = Math.round((cur[stat]! + gain) * 100) / 100;
          c.cur = cur;
          c.fatigue = Math.min(100, c.fatigue + 10);
          const inj = rollInjury(rng, c.fatigue, c.cur, env.fac);
          if (inj) {
            c.cur = inj.statsAfter;
            c.injuryDays = inj.days;
          }
        }
      }
      c.cur = applyAgingDecline(c.cur, gp, age);
    }
    // 寿命
    if (age + 1 >= c.lifespanDays) {
      removed.push(c);
      if (!c.retired) next.push(createCpuMonster({ rng, id: `cpu-${++seq}`, district: c.district, species, today: today + 1, ageDays: ADULT_AGE_DAYS }));
      else retiredCount -= 1;
      continue;
    }
    // 引退（12月の最終日だけ、DEC-20261212-39）：衰退開始から1年たった現役は引退し、3割が繁殖入り（全国 MAX_RETIRED まで）
    if (retireDay && !c.retired && isCpuRetireEligible(c, today)) {
      retiredByDistrict[c.district] = (retiredByDistrict[c.district] ?? 0) + 1;
      if (regions) {
        // DEC-20261220-16：行き先は全員の引退がそろってから決める
        if (c.fromPlayer) removed.push(c);
        else (c.sex === 1 ? retiringF : retiringM).push({ ...c, retired: true, retiredDay: today, hist: [], trainerId: c.trainerId ?? cpuTrainerIdOf(c, regions) });
        continue;
      }
      if (rng.nextFloat() < 0.3 && retiredCount < MAX_RETIRED && !c.fromPlayer) {
        next.push({ ...c, retired: true, retiredDay: today, hist: [] });
        retiredCount += 1;
      } else {
        removed.push(c);
      }
      continue;
    }
    next.push(c);
  }
  if (retiringF.length + retiringM.length > 0) {
    // メス：その牧場の繁殖メスに入る（牧場ごとに CPU_MARES_PER_RANCH_MAX 体まで。成績の良い順）
    const mares = new Map<string, number>();
    for (const c of next) if (isCpuMare(c)) mares.set(c.trainerId!, (mares.get(c.trainerId!) ?? 0) + 1);
    for (const c of [...retiringF].sort((a, b) => cpuStudScore(b) - cpuStudScore(a) || a.id.localeCompare(b.id))) {
      const n = mares.get(c.trainerId!) ?? 0;
      if (n < CPU_MARES_PER_RANCH_MAX) {
        next.push(c);
        mares.set(c.trainerId!, n + 1);
      } else removed.push(c);
    }
    // オス：全国の繁殖オスを成績の良い順に CPU_STALLION_TARGET 体まで残す（入れ替わる）
    const pool = [...next.filter(isCpuStallion), ...retiringM].sort((a, b) => cpuStudScore(b) - cpuStudScore(a) || a.id.localeCompare(b.id));
    const keep = new Set(pool.slice(0, CPU_STALLION_TARGET).map((c) => c.id));
    const drop = new Set(pool.filter((c) => !keep.has(c.id)).map((c) => c.id));
    const kept = next.filter((c) => !drop.has(c.id));
    removed.push(...next.filter((c) => drop.has(c.id)), ...retiringM.filter((c) => drop.has(c.id)));
    return { cpu: [...kept, ...retiringM.filter((c) => keep.has(c.id))], seq, removed, retiredByDistrict };
  }
  return { cpu: next, seq, removed, retiredByDistrict };
}

/** 戦闘力の目安（他地区の大会を簡易に決めるときの強さ）。【仮決め】 */
export function strengthRating(stats: StatTuple8, fatigue: number, buff: number): number {
  const cond = Math.ceil((100 - Math.max(0, Math.min(100, fatigue))) / 10) / 10;
  const [vit, str, int, def, spi, spd, dex, sta] = stats;
  const atk = Math.max(str, int) * 1.2 + Math.min(str, int) * 0.2;
  const raw = atk + vit * 0.8 + (def + spi) * 0.45 + spd * 0.55 + dex * 0.5 + sta * 0.3;
  return raw * cond * (1 + buff);
}
