/**
 * CPU 牧場の種付け（DEC-20261220-16、2026-12-20）。
 * - 種付け期間の始め（4月第1週）に、その年の12月に引退する CPU の現役の数だけ、その現役がいる牧場で種付けする。
 *   子は翌年3月最終週にその牧場で生まれる（タイムラグはあるが、1年を通した数は変わらない）。
 * - 母：牧場ごとの繁殖メス（足りなければその牧場の区分の繁殖メスを作る）。
 * - 父：全国の繁殖オス（約100体。足りなければ作る）から選ぶ。
 * - 配合の良さは牧場のランク（E〜S）で段階的に上がる。C が「普通」【仮決め v4.53】。
 * - 配合と子の種族の決まりはプレイヤーと同じ（breedMonsters：希少種の配合方法・ニックス・インブリードも同じ）。
 * - 生まれた子の潜在は、その牧場の区分の強さ（CPU_POT_MULT）に合わせて調整する（遺伝で良し悪しの差は残す）。
 * 配合の計算に使うマスター（外見など）が無いとき（テスト・旧い呼び出し）は、牧場の区分で子をくじで作る。
 */
import { cpuAppearanceSnapshot } from '../appearance/cpuFace.ts';
import { breedMonsters, previewBreedingPair, type BreedingMasters, type BreedingPairPreview } from '../genetics/breedingService.ts';
import { monsterToPedigreeEntry, type PedigreeEntry, type PedigreeLookup } from '../genetics/pedigreeService.ts';
import { generateSyntheticPedigree } from '../genetics/syntheticPedigree.ts';
import { Mulberry32Rng, type ISeededRng } from '../rng/seededRng.ts';
import type { AppearanceElementId } from '../types/appearance.ts';
import type { RegionsDistrictsMaster, SpeciesDef } from '../types/master.ts';
import type { MonsterEntity, StatTuple8 } from '../types/monster.ts';
import { dueDayFor } from './breedingCycle.ts';
import { cpuTrainerById, cpuTrainerIdOf, ranchPlaceOf } from './cpuTrainers.ts';
import {
  CPU_POT_MULT,
  CPU_STALLION_TARGET,
  cpuGrowthParams,
  cpuStudScore,
  distributeWithCap,
  createCpuMare,
  createCpuMonster,
  createCpuStallion,
  isCpuMare,
  isCpuRetireEligible,
  isCpuStallion
} from './cpuWorld.ts';
import { BREEDING_INTERVAL_DAYS, BREEDING_MIN_AGE_DAYS, DAYS_PER_YEAR } from './rules.ts';
import type { CpuMonster, CpuPregnancy } from './state.ts';
import { hashSeed } from './tournament.ts';

const ELEMENTS: AppearanceElementId[] = ['fire', 'water', 'grass', 'lightning', 'earth', 'light', 'dark'];

/** 配合計算に使うマスター（外見を含む）。species だけのときは配合の計算をしない */
export type CpuBreedingMasters = BreedingMasters;

/**
 * 配合の良さ（牧場のランク 0:E〜5:S）【仮決め v4.53】。
 * candidates：父の候補を何体見比べるか（0＝全部）。nicks：ニックスを見るか。careful：能力の補い合い・インブリードまで見るか
 */
export const CPU_BREEDING_LEVELS = [
  { label: '適当', candidates: 1, nicks: 0, careful: false },
  { label: 'やや雑', candidates: 2, nicks: 0, careful: false },
  { label: '普通', candidates: 4, nicks: 1, careful: false },
  { label: 'よく考える', candidates: 8, nicks: 1, careful: true },
  { label: '本格', candidates: 16, nicks: 1.5, careful: true },
  { label: '最高', candidates: 0, nicks: 1.5, careful: true }
] as const;

/** 牧場のランクで使える父の配合料の格（E〜S の何番目まで。CPU は配合料を払わない）【仮決め v4.53】 */
const FEE_RANKS = ['E', 'D', 'C', 'B', 'A', 'S'];
const MAX_FEE_RANK_BY_RANCH = [1, 2, 3, 4, 5, 5];

/**
 * 生まれた子の潜在の調整（DEC-20261220-16 ⑤）：配合で決まった潜在の合計の比（種族の基準×200 に対する比）を、
 * 区分ごとの CPU_BRED_POT_REF で割って区分の倍率（CPU_POT_MULT × 0.97）に掛ける。遺伝の良し悪し（同じ区分の中の差）は残り、
 * 区分ごとの強さの平均は従来の CPU と同じ水準になる。
 * CPU_BRED_POT_REF は、CPU の配合で生まれる子の比の平均（区分別。2026-12-20 に15年の試算で測った値）【仮決め】
 */
export const CPU_BRED_POT_REF = [1.03, 1.08, 1.13, 1.14] as const;
const CPU_POT_MEAN_JITTER = 0.97;

export function isBreedableCpu(c: Pick<CpuMonster, 'birthDay' | 'lastBredDay'>, day: number): boolean {
  if (day - c.birthDay < BREEDING_MIN_AGE_DAYS) return false;
  return c.lastBredDay === undefined || day - c.lastBredDay >= BREEDING_INTERVAL_DAYS;
}

/** CPU の個体を配合計算用の個体にする（顔は個体ごと、cpuFace.ts）。親・成長5パラメータ・因子は持っていれば使う */
export function cpuToMonsterEntity(
  c: CpuMonster,
  worldId: string,
  masters: (Pick<BreedingMasters, 'speciesDefaults' | 'speciesLayouts'> & Partial<Pick<BreedingMasters, 'partCompatibility'>>) | null
): MonsterEntity {
  const element = ELEMENTS[c.attrId] ?? 'fire';
  return {
    monsterId: c.id,
    worldId,
    centerId: `cpu-${c.district}`,
    originCenterId: `cpu-${c.district}`,
    name: c.name,
    sex: c.sex,
    lifeStage: 2,
    speciesId: c.speciesId,
    attrId: c.attrId,
    lineageId: c.lineageId,
    sireId: c.sireId ?? null,
    damId: c.damId ?? null,
    generation: 1,
    birthDay: c.birthDay,
    birthUtcMs: 0,
    // 顔のマスターが無いとき（血統の計算だけ）は外見を作らない
    appearance: masters ? cpuAppearanceSnapshot(masters, c.speciesId, element, c.id) : (null as never),
    potentialStats: c.pot,
    currentStats: c.cur,
    growthType: c.growthType,
    growthParams: c.growthParams ?? cpuGrowthParams(c.growthType),
    stability: c.stability ?? 3,
    constitution: c.constitution,
    lifespanDays: c.lifespanDays,
    fatigue: 0,
    injurySeverity: 0,
    injuryDaysLeft: 0,
    untrainedStreak: 0,
    factorMask32: c.factorMask32 ?? 0,
    skillIds: c.skillIds,
    equippedSkillIds: [],
    lastBredDay: c.lastBredDay ?? null,
    bestStrengthPt: 0,
    offspringPtSum: 0,
    offspringRacedCnt: 0,
    totalPrizeMil: 0
  } as MonsterEntity;
}

/** 血統の計算に要る最小の形（顔は使わない） */
function cpuBareEntity(c: CpuMonster, worldId: string): MonsterEntity {
  return cpuToMonsterEntity(c, worldId, null);
}

/**
 * CPU の血統の引き方。
 * - 親を持つ CPU（CPU の種付けで生まれた子）：親と祖先は、生きている CPU か progress.cpuAncestors から引く
 * - 親を持たない CPU：擬似血統（generateSyntheticPedigree）を箱庭と個体の ID から毎回同じ形で作る（DEC-20261220-11）。
 *   擬似の祖先の ID は「{個体ID}-A…」なので、その個体が亡くなっても、残した記録から作り直せる
 */
export class CpuPedigreeBook {
  private readonly registry = new Map<string, PedigreeEntry>();
  private readonly cpuById = new Map<string, CpuMonster>();
  private readonly synthetic = new Map<string, { founder: PedigreeEntry; ancestors: Map<string, PedigreeEntry> }>();

  constructor(
    private readonly worldId: string,
    cpu: readonly CpuMonster[],
    registry: readonly PedigreeEntry[],
    private readonly species: SpeciesDef[],
    private readonly base?: PedigreeLookup
  ) {
    for (const e of registry) this.registry.set(e.monsterId, e);
    for (const c of cpu) this.cpuById.set(c.id, c);
  }

  private syntheticOf(founderId: string): { founder: PedigreeEntry; ancestors: Map<string, PedigreeEntry> } | null {
    const hit = this.synthetic.get(founderId);
    if (hit) return hit;
    const c = this.cpuById.get(founderId);
    let m: MonsterEntity | null = null;
    if (c) m = cpuBareEntity(c, this.worldId);
    else {
      const e = this.registry.get(founderId);
      if (e) m = { monsterId: e.monsterId, name: e.name, speciesId: e.speciesId, attrId: e.attrId, potentialStats: e.potentialStats, factorMask32: e.factorMask32, growthParams: e.growthParams, stability: e.stability, constitution: e.constitution, lineageId: e.lineageId, sireId: null, damId: null } as unknown as MonsterEntity;
    }
    if (!m) return null;
    try {
      const syn = generateSyntheticPedigree({ founder: m, speciesList: this.species, seed: hashSeed(this.worldId, 'cpu-pedigree', m.monsterId), inbreeding: 'none' });
      const out = { founder: monsterToPedigreeEntry(syn.founder), ancestors: new Map(syn.ancestors.map((a) => [a.monsterId, a])) };
      this.synthetic.set(founderId, out);
      return out;
    } catch {
      return null;
    }
  }

  /** CPU の個体の血統上の記録（親を持たない個体は擬似の両親つき） */
  entryOfCpu(c: CpuMonster): PedigreeEntry {
    if (c.sireId) return monsterToPedigreeEntry(cpuBareEntity(c, this.worldId));
    return this.syntheticOf(c.id)?.founder ?? monsterToPedigreeEntry(cpuBareEntity(c, this.worldId));
  }

  readonly lookup: PedigreeLookup = (id) => {
    const r = this.registry.get(id);
    if (r) {
      if (r.sireId || r.damId) return r;
      // 親を持たない個体の記録：擬似の両親を付けて返す
      return this.syntheticOf(id)?.founder ?? r;
    }
    const c = this.cpuById.get(id);
    if (c) return this.entryOfCpu(c);
    const k = id.indexOf('-A');
    if (k > 0) {
      const syn = this.syntheticOf(id.slice(0, k));
      const a = syn?.ancestors.get(id);
      if (a) return a;
    }
    return this.base?.(id);
  };

  /** その個体から depth 代までさかのぼった祖先（本人は含まない） */
  ancestorsOf(entry: PedigreeEntry, depth = 4): PedigreeEntry[] {
    const out = new Map<string, PedigreeEntry>();
    let layer: (string | null)[] = [entry.sireId, entry.damId];
    for (let g = 0; g < depth; g++) {
      const nextLayer: (string | null)[] = [];
      for (const id of layer) {
        if (!id) continue;
        const e = this.lookup(id);
        if (!e) continue;
        out.set(e.monsterId, e);
        nextLayer.push(e.sireId, e.damId);
      }
      layer = nextLayer;
    }
    return [...out.values()];
  }

  /** 残しておく記録（CPU の親になった個体）。親を持たない個体は擬似の両親を外して残す（作り直せるため） */
  remember(entry: PedigreeEntry): void {
    const founder = !!entry.sireId && entry.sireId.startsWith(`${entry.monsterId}-A`);
    this.registry.set(entry.monsterId, founder ? { ...entry, sireId: null, damId: null } : entry);
  }

  /**
   * 記録を整理する：生きている CPU から depth 代までたどれる記録だけ残す（セーブを大きくしないため）
   */
  pruned(cpu: readonly CpuMonster[], depth = 4): PedigreeEntry[] {
    const keep = new Set<string>();
    let layer: string[] = [];
    for (const c of cpu) {
      if (c.sireId) layer.push(c.sireId);
      if (c.damId) layer.push(c.damId);
    }
    for (let g = 0; g < depth && layer.length > 0; g++) {
      const nextLayer: string[] = [];
      for (const id of layer) {
        if (keep.has(id)) continue;
        const r = this.registry.get(id);
        if (!r) continue;
        keep.add(id);
        if (r.sireId) nextLayer.push(r.sireId);
        if (r.damId) nextLayer.push(r.damId);
      }
      layer = nextLayer;
    }
    return [...this.registry.values()].filter((e) => keep.has(e.monsterId));
  }
}

/** 潜在の合計の比（種族の基準×200 に対して） */
export function potRatio(pot: readonly number[], sp: SpeciesDef | undefined): number {
  const base = (sp?.tendency ?? [3, 3, 3, 3, 3, 3, 3, 3]).reduce((a, b) => a + b, 0) * 200;
  return pot.reduce((a, b) => a + b, 0) / Math.max(1, base);
}

/** 生まれた子の潜在を牧場の区分の強さに合わせる（DEC-20261220-16 ⑤） */
export function calibrateCpuChildPot(pot: StatTuple8, sp: SpeciesDef | undefined, tier: 0 | 1 | 2 | 3): StatTuple8 {
  const r = potRatio(pot, sp);
  if (r <= 0) return pot;
  const target = CPU_POT_MULT[tier] * CPU_POT_MEAN_JITTER * (r / CPU_BRED_POT_REF[tier]);
  // 上限（999）を超えた分は、ほかの能力へ配分の比で回す（CPU の潜在の作り方 rollCpuPotential と同じ）
  return distributeWithCap(pot.reduce((a, b) => a + b, 0) * (target / r), pot);
}

function nicksScore(p: BreedingPairPreview): number {
  switch (p.nicks.category) {
    case 'double':
      return 0.15;
    case 'single':
      return 0.08;
    case 'reverse':
      return -0.25;
    default:
      return 0;
  }
}

/** 父の候補の点（ランクが上ほど、ていねいに見る）【仮決め v4.53】 */
function sireScore(level: (typeof CPU_BREEDING_LEVELS)[number], sire: CpuMonster, preview: BreedingPairPreview, species: SpeciesDef[]): number {
  const sp = species.find((x) => x.id === sire.speciesId);
  let s = potRatio(sire.pot, sp) + level.nicks * nicksScore(preview);
  if (level.careful) {
    s += 0.03 * preview.synergyByStat.reduce((a, x) => a + x.totalCount, 0);
    s -= 2 * preview.inbreeding.totalCoi;
  }
  return s;
}

export interface CpuBreedingResult {
  cpu: CpuMonster[];
  seq: number;
  pregnancies: CpuPregnancy[];
  ancestors: PedigreeEntry[];
  /** 種付けした数（牧場ごと） */
  byRanch: Record<string, number>;
  bred: number;
  newMares: number;
  newStallions: number;
}

/** 12月に引退する見込みの現役の数（牧場ごと）。年末まで寿命が残り、年末に引退の条件を満たす現役を数える */
export function estimateRetirementsByRanch(cpu: readonly CpuMonster[], day: number, regions: RegionsDistrictsMaster): Record<string, number> {
  const yearEnd = Math.floor(day / DAYS_PER_YEAR) * DAYS_PER_YEAR + DAYS_PER_YEAR - 1;
  const out: Record<string, number> = {};
  for (const c of cpu) {
    if (c.retired || yearEnd - c.birthDay >= c.lifespanDays) continue;
    if (!isCpuRetireEligible(c, yearEnd)) continue;
    const id = c.trainerId ?? cpuTrainerIdOf(c, regions);
    out[id] = (out[id] ?? 0) + 1;
  }
  return out;
}

/**
 * CPU 牧場の種付け（4月第1週。DEC-20261220-16）。
 * breeding が無いときは配合の計算をせず、牧場の区分で子をくじで作る（親は持たない）。
 */
export function runCpuBreeding(params: {
  cpu: CpuMonster[];
  seq: number;
  day: number;
  worldId: string;
  rngSeed: number;
  regions: RegionsDistrictsMaster;
  species: SpeciesDef[];
  breeding?: CpuBreedingMasters;
  ancestors: readonly PedigreeEntry[];
}): CpuBreedingResult {
  const { day, worldId, regions, species, breeding } = params;
  const rng: ISeededRng = new Mulberry32Rng(params.rngSeed >>> 0);
  let seq = params.seq;
  let cpu = [...params.cpu];
  const alive = (c: CpuMonster) => day - c.birthDay < c.lifespanDays;
  // 全国の繁殖オスが約100体に足りなければ作る
  const districts = regions.regions.flatMap((r) => r.districts.map((d) => d.id));
  let newStallions = 0;
  const stallionCount = cpu.filter((c) => isCpuStallion(c) && alive(c)).length;
  for (let i = stallionCount; i < CPU_STALLION_TARGET; i++) {
    cpu.push(createCpuStallion(rng, `cpu-${++seq}`, districts[rng.nextInt(0, districts.length - 1)]!, species, day));
    newStallions += 1;
  }
  const counts = estimateRetirementsByRanch(cpu, day, regions);
  const stallions = cpu.filter((c) => isCpuStallion(c) && alive(c) && day - c.birthDay >= BREEDING_MIN_AGE_DAYS);
  const maresByRanch = new Map<string, CpuMonster[]>();
  for (const c of cpu) if (isCpuMare(c) && alive(c)) maresByRanch.set(c.trainerId!, [...(maresByRanch.get(c.trainerId!) ?? []), c]);
  const book = new CpuPedigreeBook(worldId, cpu, params.ancestors, species);
  const pregnancies: CpuPregnancy[] = [];
  const bredMare = new Map<string, number>();
  const byRanch: Record<string, number> = {};
  let newMares = 0;
  const dueDay = dueDayFor(day);
  const entityCache = new Map<string, MonsterEntity>();
  const entityOf = (c: CpuMonster): MonsterEntity => {
    let m = entityCache.get(c.id);
    if (!m) {
      const base = breeding ? cpuToMonsterEntity(c, worldId, breeding) : cpuBareEntity(c, worldId);
      const e = book.entryOfCpu(c);
      m = { ...base, sireId: e.sireId, damId: e.damId, lineageId: e.lineageId };
      entityCache.set(c.id, m);
    }
    return m;
  };
  const ranchIds = Object.keys(counts).sort();
  for (const ranchId of ranchIds) {
    const n = counts[ranchId]!;
    const place = ranchPlaceOf(ranchId);
    if (!place) continue;
    const trainer = cpuTrainerById(ranchId, worldId);
    const rank = Math.max(0, Math.min(5, trainer?.rank ?? 2));
    const level = CPU_BREEDING_LEVELS[rank]!;
    const maxFee = MAX_FEE_RANK_BY_RANCH[rank]!;
    // 母：その牧場の繁殖メスのうち配合できるもの。足りなければ作る
    const mares = (maresByRanch.get(ranchId) ?? []).filter((c) => isBreedableCpu(c, day)).sort((a, b) => cpuStudScore(b) - cpuStudScore(a) || a.id.localeCompare(b.id));
    while (mares.length < n) {
      const mare = createCpuMare(rng, `cpu-${++seq}`, ranchId, place.district, place.tier, species, day);
      cpu.push(mare);
      mares.push(mare);
      newMares += 1;
    }
    for (let i = 0; i < n; i++) {
      const mare = mares[i]!;
      let child: CpuMonster;
      if (breeding && stallions.length > 0) {
        const mother = entityOf(mare);
        const allowed = stallions.filter((x) => FEE_RANKS.indexOf(studRank(x)) <= maxFee);
        const pool = allowed.length > 0 ? allowed : stallions;
        const k = level.candidates === 0 ? pool.length : Math.min(level.candidates, pool.length);
        const picked = sample(rng, pool, k);
        let best: { sire: CpuMonster; preview: BreedingPairPreview; score: number } | null = null;
        for (const sire of picked) {
          const preview = previewBreedingPair({ father: entityOf(sire), mother, lookup: book.lookup, masters: breeding });
          if (!preview.canBreed) continue;
          const score = sireScore(level, sire, preview, species);
          if (!best || score > best.score) best = { sire, preview, score };
        }
        // 見比べた候補がどれも配合できなければ、ほかの候補から配合できる父を探す
        if (!best) {
          for (const sire of sample(rng, pool, pool.length)) {
            const preview = previewBreedingPair({ father: entityOf(sire), mother, lookup: book.lookup, masters: breeding });
            if (preview.canBreed) {
              best = { sire, preview, score: 0 };
              break;
            }
          }
        }
        if (best) {
          const father = entityOf(best.sire);
          const id = `cpu-${++seq}`;
          const res = breedMonsters({
            father,
            mother,
            childContext: { worldId, centerId: `cpu-${place.district}`, monsterId: id, name: 'こども', birthDay: dueDay, birthUtcMs: 0 },
            lookup: book.lookup,
            masters: breeding,
            rng
          });
          const k0 = res.child;
          const sp = species.find((x) => x.id === k0.speciesId);
          child = createCpuMonster({
            rng,
            id,
            district: place.district,
            species,
            today: dueDay,
            ageDays: 0,
            tier: place.tier,
            trainerId: ranchId,
            genes: {
              speciesId: k0.speciesId,
              attrId: k0.attrId,
              sex: k0.sex,
              growthType: k0.growthType,
              growthParams: [...k0.growthParams] as [number, number, number, number, number],
              constitution: k0.constitution,
              stability: k0.stability,
              factorMask32: k0.factorMask32,
              lineageId: k0.lineageId,
              lifespanDays: k0.lifespanDays,
              pot: calibrateCpuChildPot(k0.potentialStats, sp, place.tier),
              sireId: best.sire.id,
              damId: mare.id
            }
          });
          book.remember(monsterToPedigreeEntry(father));
          book.remember(monsterToPedigreeEntry(mother));
        } else child = createCpuMonster({ rng, id: `cpu-${++seq}`, district: place.district, species, today: dueDay, ageDays: 0, tier: place.tier, trainerId: ranchId });
      } else {
        child = createCpuMonster({ rng, id: `cpu-${++seq}`, district: place.district, species, today: dueDay, ageDays: 0, tier: place.tier, trainerId: ranchId });
      }
      pregnancies.push({ dueDay, child });
      bredMare.set(mare.id, day);
      byRanch[ranchId] = (byRanch[ranchId] ?? 0) + 1;
    }
  }
  cpu = cpu.map((c) => (bredMare.has(c.id) ? { ...c, lastBredDay: day } : c));
  const unborn = pregnancies.map((p) => p.child);
  return {
    cpu,
    seq,
    pregnancies,
    ancestors: book.pruned([...cpu, ...unborn]),
    byRanch,
    bred: pregnancies.length,
    newMares,
    newStallions
  };
}

/** 配合料の格（studFee と同じ帯） */
function studRank(c: CpuMonster): string {
  const s = cpuStudScore(c);
  return s >= 90 ? 'S' : s >= 75 ? 'A' : s >= 55 ? 'B' : s >= 35 ? 'C' : s >= 15 ? 'D' : 'E';
}

/** 重複なしで k 体えらぶ */
function sample<T>(rng: ISeededRng, list: readonly T[], k: number): T[] {
  const a = [...list];
  for (let i = 0; i < Math.min(k, a.length); i++) {
    const j = i + Math.floor(rng.nextFloat() * (a.length - i));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, k);
}
