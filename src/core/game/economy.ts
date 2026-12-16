/**
 * お金まわり（S10 経営・SHOP・売却・スポンサー・メディア）。正本 §1.57・§1.75〜1.77・§1.81〜1.83。
 * 金額の増減はすべて ledger（収支記録）に残す。
 */
import type { ISeededRng } from '../rng/seededRng.ts';
import type { SpeciesDef } from '../types/master.ts';
import type { MonsterEntity } from '../types/monster.ts';
import type { FacilityRecord, StaffOverallRank, StaffRecord, WorldSnapshot } from '../types/world.ts';
import { GOODS_DURABILITY, goodsById } from './goods.ts';
import {
  DAYS_PER_YEAR,
  DIRECTOR_SALARY,
  FACILITY_NAMES,
  FACILITY_UPGRADE_COST,
  MEDIA_OFFERS,
  MEDICAL_UPKEEP,
  SPONSORS,
  TRAINER_SALARY,
  type FacilityKey,
  type SponsorTier
} from './rules.ts';
import type { CareerStats, GameProgress, StaffCandidate } from './state.ts';
import type { TournamentKind } from './tournament.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function emptyCareer(): CareerStats {
  return { matches: 0, wins: 0, titles: [], best: null, bestScore: 0, progenyPt: 0 };
}

/** 収支を1件記録してお金を動かす（スナップショットは新しいオブジェクトを返す） */
export function applyMoney<T extends WorldSnapshot>(snapshot: T, progress: GameProgress, amount: number, label: string): { snapshot: T; progress: GameProgress } {
  if (amount === 0) return { snapshot, progress };
  const ledger = [...progress.ledger, { day: snapshot.meta.currentDay, amount, label }];
  // 収支記録は直近2年分だけ残す【仮決め】
  const cut = snapshot.meta.currentDay - DAYS_PER_YEAR * 2;
  return {
    snapshot: { ...snapshot, meta: { ...snapshot.meta, playerMil: snapshot.meta.playerMil + amount } },
    progress: { ...progress, ledger: ledger.filter((l) => l.day >= cut) }
  };
}

// ───────────────────────── 人気度（§1.76） ─────────────────────────

/** 大会結果 → 強さ評価（生涯最高実績の表） */
export function achievementScore(kind: TournamentKind, band: number): number {
  switch (kind) {
    case 'normal':
      return band === 1 ? 20 : 10;
    case 'monthly':
      return band === 1 ? 30 : 10;
    case 'qualifier':
    case 'regional':
    case 'winterRegionalQ':
      return band === 1 && kind === 'regional' ? 40 : 10;
    case 'national':
      return band === 1 ? 80 : band === 2 ? 75 : band === 4 ? 70 : band === 8 ? 60 : 50;
    case 'world':
      return band === 1 ? 100 : band === 2 ? 95 : band === 4 ? 93 : band === 8 ? 90 : 85;
  }
}

export function cutenessOf(species: SpeciesDef[], speciesId: string): number {
  return species.find((s) => s.id === speciesId)?.cuteness ?? 50;
}

/** 人気度 0〜100 = 強さ評価60% + 可愛さ40%（四捨五入【仮決め】） */
export function popularity(career: CareerStats | undefined, cuteness: number): number {
  return Math.round((career?.bestScore ?? 0) * 0.6 + cuteness * 0.4);
}

// ───────────────────────── 売却価格（§1.77） ─────────────────────────

const PRICE_BANDS: [number, number, number, number][] = [
  // [評価点下限, 上限, 価格下限, 価格上限]
  [90, 100, 40000, 50000],
  [80, 89.999, 25000, 40000],
  [60, 79.999, 15000, 25000],
  [40, 59.999, 8000, 15000],
  [20, 39.999, 3000, 8000],
  [0, 19.999, 1000, 3000]
];

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** 売却時の総合評価点（0〜100）。内部の評価なので画面には価格だけを出す */
export function saleScore(m: MonsterEntity, career: CareerStats | undefined, species: SpeciesDef[], today: number): number {
  const sp = species.find((s) => s.id === m.speciesId);
  const base = sp ? sp.tendency.map((t) => t * 200) : m.potentialStats.map(() => 200);
  const ratio = m.potentialStats.reduce((a, p, i) => a + p / Math.max(1, base[i]!), 0) / 8;
  const potScore = clamp01((ratio - 0.85) / 0.3) * 100;
  const reach = m.currentStats.reduce((a, c, i) => a + c / Math.max(1, m.potentialStats[i]!), 0) / 8;
  const curScore = Math.max(clamp01(reach) * 70, career?.bestScore ?? 0);
  const cute = sp?.cuteness ?? 50;
  const factorBits = m.factorMask32.toString(2).split('1').length - 1;
  const lineageScore = Math.min(100, 40 + factorBits * 12);
  const left = clamp01((m.lifespanDays - (today - m.birthDay)) / Math.max(1, m.lifespanDays));
  const ageScore = left * 100;
  return potScore * 0.4 + curScore * 0.25 + cute * 0.15 + lineageScore * 0.1 + ageScore * 0.1;
}

export function salePrice(m: MonsterEntity, career: CareerStats | undefined, species: SpeciesDef[], today: number): number {
  const s = Math.max(0, Math.min(100, saleScore(m, career, species, today)));
  const band = PRICE_BANDS.find(([lo, hi]) => s >= lo && s <= hi) ?? PRICE_BANDS[PRICE_BANDS.length - 1]!;
  const [lo, hi, plo, phi] = band;
  const t = hi > lo ? (s - lo) / (hi - lo) : 0;
  return Math.round((plo + (phi - plo) * clamp01(t)) / 100) * 100;
}

// ───────────────────────── 施設（§1.83） ─────────────────────────

export function facilityUpgradeCost(fac: FacilityRecord, key: FacilityKey): number | null {
  const lv = fac[key];
  if (lv >= 5) return null;
  return FACILITY_UPGRADE_COST[key][lv - 1]!;
}

export function upgradeFacility(snapshot: WorldSnapshot, progress: GameProgress, key: FacilityKey): Result<{ snapshot: WorldSnapshot; progress: GameProgress }> {
  const cost = facilityUpgradeCost(snapshot.facilities, key);
  if (cost === null) return { ok: false, error: `${FACILITY_NAMES[key]}はこれ以上強化できません` };
  if (snapshot.meta.playerMil < cost) return { ok: false, error: 'お金が足りません' };
  const lv = (snapshot.facilities[key] + 1) as FacilityRecord[FacilityKey];
  const moved = applyMoney({ ...snapshot, facilities: { ...snapshot.facilities, [key]: lv } }, progress, -cost, `${FACILITY_NAMES[key]}施設 Lv${lv} に強化`);
  return { ok: true, value: moved };
}

// ───────────────────────── SHOP・グッズ ─────────────────────────

export function buyGoods(snapshot: WorldSnapshot, progress: GameProgress, goodsId: string): Result<{ snapshot: WorldSnapshot; progress: GameProgress }> {
  const def = goodsById(goodsId);
  if (!def) return { ok: false, error: 'そのグッズは売っていません' };
  if (snapshot.meta.playerMil < def.price) return { ok: false, error: 'お金が足りません' };
  const seq = progress.goodsSeq + 1;
  const p1: GameProgress = { ...progress, goodsSeq: seq, goods: [...progress.goods, { uid: `g${seq}`, goodsId, durability: GOODS_DURABILITY, equippedTo: null }] };
  return { ok: true, value: applyMoney(snapshot, p1, -def.price, `SHOP：${def.name}`) };
}

/** グッズを装備する（1体1個【仮決め】）。monsterId=null で外す */
export function equipGoods(progress: GameProgress, uid: string, monsterId: string | null): GameProgress {
  return {
    ...progress,
    goods: progress.goods.map((g) => {
      if (g.uid === uid) return { ...g, equippedTo: monsterId };
      if (monsterId && g.equippedTo === monsterId) return { ...g, equippedTo: null };
      return g;
    })
  };
}

/** 大会に出た個体の装備グッズの耐久を1減らし、0になったら壊れる */
export function wearGoods(progress: GameProgress, monsterId: string): { progress: GameProgress; broken: string | null } {
  let broken: string | null = null;
  const goods = progress.goods.flatMap((g) => {
    if (g.equippedTo !== monsterId) return [g];
    const d = g.durability - 1;
    if (d <= 0) {
      broken = goodsById(g.goodsId)?.name ?? g.goodsId;
      return [];
    }
    return [{ ...g, durability: d }];
  });
  return { progress: { ...progress, goods }, broken };
}

// ───────────────────────── スタッフ ─────────────────────────

const STAFF_SURNAMES = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '佐々木', '松本', '井上', '木村', '林', '清水'];
const STAFF_GIVEN = ['健', '翔', '美咲', '陽菜', '大輔', '真央', '拓海', '結衣', '蓮', '彩', '悠斗', '千尋', '亮', '舞'];
const RANK_SCORE_RANGE: Record<StaffOverallRank, [number, number]> = { 5: [86, 98], 4: [72, 90], 3: [56, 76], 2: [42, 62], 1: [28, 48], 0: [12, 34] };

/** 採用候補（4週ごとに入れ替え）。ランクが高いほど出にくい【仮決め】 */
export function generateStaffMarket(rng: ISeededRng, week: number): StaffCandidate[] {
  const out: StaffCandidate[] = [];
  const rankW = [10, 25, 30, 20, 11, 4];
  const pick = () => {
    let r = rng.nextFloat() * 100;
    for (let i = 0; i < rankW.length; i++) {
      r -= rankW[i]!;
      if (r <= 0) return i as StaffOverallRank;
    }
    return 0 as StaffOverallRank;
  };
  for (let i = 0; i < 4; i++) {
    const role = (i < 3 ? 1 : 2) as 1 | 2;
    const rank = pick();
    const [lo, hi] = RANK_SCORE_RANGE[rank];
    const coachingScores = Array.from({ length: 9 }, () => rng.nextInt(lo, hi));
    const dr = () => Math.max(0, Math.min(5, rank + rng.nextInt(-1, 1))) as StaffOverallRank;
    out.push({
      staffId: `cand-${week}-${i}`,
      role,
      name: `${STAFF_SURNAMES[rng.nextInt(0, STAFF_SURNAMES.length - 1)]} ${STAFF_GIVEN[rng.nextInt(0, STAFF_GIVEN.length - 1)]}`,
      overallRank: rank,
      coachingScores: role === 1 ? coachingScores : [],
      directorRanks: role === 2 ? [rank, dr(), dr()] : null,
      monthlySalary: role === 1 ? TRAINER_SALARY[rank] : DIRECTOR_SALARY[rank]
    });
  }
  return out;
}

/** 候補を雇う。同じ役職の今のスタッフと入れ替える（トレーナー1人・牧場長1人【仮決め】）。契約金は月給1か月分【仮決め】 */
export function hireStaff(snapshot: WorldSnapshot, progress: GameProgress, candidateId: string): Result<{ snapshot: WorldSnapshot; progress: GameProgress }> {
  const c = progress.staffMarket.find((x) => x.staffId === candidateId);
  if (!c) return { ok: false, error: 'その候補はもういません' };
  if (snapshot.meta.playerMil < c.monthlySalary) return { ok: false, error: 'お金が足りません（契約金は月給1か月分）' };
  const hired: StaffRecord = {
    staffId: `${snapshot.meta.worldId}-staff-${c.staffId}`,
    worldId: snapshot.meta.worldId,
    centerId: snapshot.playerCenter.centerId,
    role: c.role,
    status: 1,
    name: c.name,
    overallRank: c.overallRank,
    coachingScores: c.coachingScores,
    directorRanks: c.directorRanks,
    monthlySalary: c.monthlySalary
  };
  const staff = [...snapshot.staff.filter((s) => !(s.role === c.role && s.status === 1)), hired];
  const p1 = { ...progress, staffMarket: progress.staffMarket.filter((x) => x.staffId !== candidateId) };
  return { ok: true, value: applyMoney({ ...snapshot, staff }, p1, -c.monthlySalary, `${c.role === 1 ? 'トレーナー' : '牧場長'} ${c.name} を採用（契約金）`) };
}

// ───────────────────────── 月初処理（給与・維持費・スポンサー） ─────────────────────────

export function sponsorDef(tier: SponsorTier) {
  return SPONSORS.find((s) => s.tier === tier)!;
}

/** 月初：給与・医療施設維持費を払い、スポンサー報酬を受け取る。契約の開始・更新もここで判定する */
export function monthlySettlement(snapshot: WorldSnapshot, progress: GameProgress, day: number): { snapshot: WorldSnapshot; progress: GameProgress; events: string[] } {
  const events: string[] = [];
  let s = snapshot;
  let p = progress;
  for (const st of s.staff.filter((x) => x.status === 1)) {
    ({ snapshot: s, progress: p } = applyMoney(s, p, -st.monthlySalary, `給与：${st.name}`));
  }
  ({ snapshot: s, progress: p } = applyMoney(s, p, -MEDICAL_UPKEEP[s.facilities.medicalLv - 1]!, '医療施設の維持費'));
  // 契約の満了・再評価（直近1年の実績で個別に判定）
  const sponsors = [];
  for (const c of p.sponsors) {
    if (day < c.endDay) {
      sponsors.push(c);
      continue;
    }
    const last = p.sponsorAchieved[c.tier];
    if (last !== undefined && day - last <= DAYS_PER_YEAR) {
      sponsors.push({ ...c, startDay: day, endDay: day + DAYS_PER_YEAR });
      events.push(`スポンサー「${sponsorDef(c.tier).name}」との契約を更新しました`);
    } else events.push(`スポンサー「${sponsorDef(c.tier).name}」との契約が満了しました`);
  }
  // 新規契約（各水準1社まで）
  for (const def of SPONSORS) {
    if (sponsors.some((c) => c.tier === def.tier)) continue;
    const last = p.sponsorAchieved[def.tier];
    if (last !== undefined && day - last <= DAYS_PER_YEAR) {
      sponsors.push({ tier: def.tier, startDay: day, endDay: day + DAYS_PER_YEAR });
      events.push(`スポンサー「${def.name}」と契約しました（月 ${def.monthly.toLocaleString()} MIL）`);
    }
  }
  p = { ...p, sponsors, lastMonthlyDay: day };
  for (const c of sponsors) {
    const def = sponsorDef(c.tier);
    ({ snapshot: s, progress: p } = applyMoney(s, p, def.monthly, `スポンサー収入：${def.name}`));
  }
  return { snapshot: s, progress: p, events };
}

/** 月初：メディア出演の依頼（初回は条件を満たしたら必ず、2回目以降は確率） */
export function rollMediaOffers(params: {
  rng: ISeededRng;
  progress: GameProgress;
  monsters: MonsterEntity[];
  species: SpeciesDef[];
  day: number;
}): { progress: GameProgress; events: string[] } {
  const { rng, monsters, species, day } = params;
  let p = params.progress;
  const events: string[] = [];
  const offers = p.mediaOffers.filter((o) => o.expiresDay > day);
  const first = { ...p.mediaFirst };
  for (const m of monsters.filter((x) => x.lifeStage === 1)) {
    const cute = cutenessOf(species, m.speciesId);
    const pop = popularity(p.careers[m.monsterId], cute);
    for (const def of MEDIA_OFFERS) {
      if (pop < def.minPopularity || cute < def.minCute) continue;
      if (offers.some((o) => o.monsterId === m.monsterId && o.mediaId === def.id)) continue;
      const done = first[m.monsterId] ?? [];
      const isFirst = !done.includes(def.id);
      if (isFirst || rng.nextFloat() < def.monthlyProb) {
        offers.push({ id: `media-${day}-${m.monsterId}-${def.id}`, mediaId: def.id, monsterId: m.monsterId, offeredDay: day, expiresDay: day + 14 });
        if (isFirst) first[m.monsterId] = [...done, def.id];
        events.push(`${m.name} に「${def.name}」の依頼が来ました（経営 → メディア）`);
      }
    }
  }
  p = { ...p, mediaOffers: offers, mediaFirst: first };
  return { progress: p, events };
}
