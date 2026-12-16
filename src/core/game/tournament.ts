/**
 * 大会の日程・ランキング・組み合わせ・賞金・ポイント（06 §6.3、正本 §1.21〜1.36・§6.3.4〜6.3.9、DEC-20261212-01〜12）。
 */
import { Mulberry32Rng } from '../rng/seededRng.ts';
import type { CalendarMaster } from '../types/master.ts';
import type { BattleResult, FighterInput } from './battleEngine.ts';
import { DAYS_PER_WEEK, DAYS_PER_YEAR, WEEKS_PER_YEAR } from './rules.ts';
import type { ResultEntry } from './state.ts';

export type TournamentKind = 'normal' | 'monthly' | 'qualifier' | 'regional' | 'winterRegionalQ' | 'national' | 'world';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export const KIND_LABEL: Record<TournamentKind, string> = {
  normal: '通常地区大会',
  monthly: '月例地区大会',
  qualifier: '地区予選',
  regional: '地域大会',
  winterRegionalQ: '冬 地域予選',
  national: '全国大会',
  world: '世界大会'
};
export const SEASON_LABEL: Record<Season, string> = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };

export interface WeekInfo {
  year: number;
  weekOfYear: number;
  absWeek: number;
  kind: TournamentKind;
  season: Season | null;
  title: string;
  /** 世界大会の開催週か（隔年・第28週、通常地区大会と並行【仮決め】） */
  worldCup: boolean;
}

export function absWeekOf(day: number): number {
  return Math.floor(Math.max(0, day) / DAYS_PER_WEEK);
}

/** 大会は週の最終日（7日目）に行う（06 §3.1） */
export function isTournamentDay(day: number): boolean {
  return day % DAYS_PER_WEEK === DAYS_PER_WEEK - 1;
}

/** 世界大会は2年に1回（偶数年【仮決め】）・第28週 */
export function isWorldCupYear(year: number, calendar: CalendarMaster): boolean {
  return year % calendar.worldCupIntervalYears === 0;
}

export function weekInfo(calendar: CalendarMaster, day: number): WeekInfo {
  const year = Math.floor(day / DAYS_PER_YEAR) + 1;
  const weekOfYear = Math.floor((day % DAYS_PER_YEAR) / DAYS_PER_WEEK) + 1;
  const code = calendar.eventsByWeek[String(weekOfYear)] ?? null;
  let kind: TournamentKind = 'normal';
  let season: Season | null = null;
  if (code === 'monthly_district') kind = 'monthly';
  else if (code?.endsWith('_district_qualifier')) {
    kind = 'qualifier';
    season = code.split('_')[0] as Season;
  } else if (code === 'spring_regional' || code === 'autumn_regional') {
    kind = 'regional';
    season = code.split('_')[0] as Season;
  } else if (code === 'winter_regional_qualifier') {
    kind = 'winterRegionalQ';
    season = 'winter';
  } else if (code === 'summer_national' || code === 'winter_national') {
    kind = 'national';
    season = code.split('_')[0] as Season;
  }
  const worldCup = weekOfYear === calendar.worldCupWeek && isWorldCupYear(year, calendar);
  return { year, weekOfYear, absWeek: absWeekOf(day), kind, season, title: tournamentTitle(kind, season), worldCup };
}

export function tournamentTitle(kind: TournamentKind, season: Season | null): string {
  if (kind === 'qualifier') return season === 'summer' || season === 'winter' ? `${SEASON_LABEL[season]}の全国大会 地区予選` : `${SEASON_LABEL[season!]}の地区予選`;
  if (kind === 'regional') return `${SEASON_LABEL[season!]}の地域大会`;
  if (kind === 'national') return `${SEASON_LABEL[season!]}の全国大会`;
  return KIND_LABEL[kind];
}

// ───────────────────────── ランキング ─────────────────────────

export interface RankRow {
  id: string;
  name: string;
  isPlayer: boolean;
  district: string;
  birthDay: number;
  hist: ResultEntry[];
}

export interface RankStats {
  total10: number;
  best10: number;
  /** 平均ポイント＝合計÷ポイント対象大会の出場数（分数で比較する） */
  eligibleCount: number;
  prize: number;
}

export function rollingStats(hist: readonly ResultEntry[], nowAbsWeek: number): RankStats {
  let total10 = 0;
  let best10 = 0;
  let eligibleCount = 0;
  let prize = 0;
  for (const h of hist) {
    const age = nowAbsWeek - h.w;
    if (age < 0 || age >= WEEKS_PER_YEAR) continue;
    total10 += h.p;
    prize += h.m;
    if (h.e) {
      eligibleCount += 1;
      best10 = Math.max(best10, h.p);
    }
  }
  return { total10, best10, eligibleCount, prize };
}

/** 直近50週の地区ランキング（§1.27・§1.28 の6段階同点処理） */
export function sortRanking<T extends RankRow>(rows: readonly T[], nowAbsWeek: number): (T & { stats: RankStats })[] {
  const withStats = rows.map((r) => ({ ...r, stats: rollingStats(r.hist, nowAbsWeek) }));
  withStats.sort((a, b) => {
    if (a.stats.total10 !== b.stats.total10) return b.stats.total10 - a.stats.total10;
    if (a.stats.best10 !== b.stats.best10) return b.stats.best10 - a.stats.best10;
    // 平均：a.total/a.n と b.total/b.n を交差積で比較（出場0は0扱い）
    const an = a.stats.eligibleCount;
    const bn = b.stats.eligibleCount;
    const avgA = an > 0 ? a.stats.total10 * Math.max(1, bn) : 0;
    const avgB = bn > 0 ? b.stats.total10 * Math.max(1, an) : 0;
    if (avgA !== avgB) return avgB - avgA;
    if (a.stats.prize !== b.stats.prize) return b.stats.prize - a.stats.prize;
    if (a.birthDay !== b.birthDay) return b.birthDay - a.birthDay; // 若い方（誕生日が遅い方）が上
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return withStats;
}

export const RANK_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const;

/**
 * 16体区切りのランク番号（0=A）。最下位ランクが1〜4体なら直上に統合（§1.29）。G より下は G にまとめる【仮決め】。
 */
export function rankIndexForPosition(position0: number, total: number): number {
  const ranks = Math.ceil(total / 16);
  let idx = Math.floor(position0 / 16);
  const lastSize = total - (ranks - 1) * 16;
  if (ranks > 1 && lastSize <= 4 && idx === ranks - 1) idx = ranks - 2;
  return Math.min(idx, RANK_LETTERS.length - 1);
}

/** 月例ポイントのランク倍率（§1.23） */
export const RANK_POINT_MULT = [2.0, 1.5, 1.2, 1.0, 1.0, 1.0, 1.0] as const;
/** 月例地区大会の単価（A〜G、§6.3.7）＝通常地区大会のランク重み */
export const RANK_UNIT_PRICE = [5625, 5250, 4875, 4500, 4125, 3750, 3375] as const;
/** 通常地区大会の全国共通原資：全国登録現役数 × 1,200 MIL（DEC-20261212-02） */
export const NORMAL_POOL_PER_ACTIVE = 1200;

// ───────────────────────── 組み合わせ ─────────────────────────

export interface Entrant {
  id: string;
  name: string;
  isPlayer: boolean;
  district: string;
  speciesId: string;
  attrId: number;
  fighter: FighterInput;
  rating: number;
}

export interface MatchRec {
  round: number;
  index: number;
  a: number | null;
  b: number | null;
  winner: number | null;
  result: BattleResult | null;
  seed: number;
  resolved: boolean;
  bye: boolean;
}

export type BracketFormat = 'cancel' | 'single' | 'league' | 'tournament';

export interface Bracket {
  key: string;
  kind: TournamentKind;
  title: string;
  /** 通常・月例のランク（0=A）。それ以外は null */
  rankIndex: number | null;
  scope: string;
  format: BracketFormat;
  entrants: Entrant[];
  matches: MatchRec[];
  size: number;
  rounds: number;
  /** ランク所属数（通常地区大会の原資配分用） */
  rankMembers?: number;
}

export function hashSeed(...parts: (string | number)[]): number {
  let h = 2166136261 >>> 0;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0 || 1;
}

/**
 * 枠の並び（上から順のシード番号）。組み合わせは標準どおり（1回戦は 1対最下位…）だが、
 * 1つおきの組で上下を入れ替え、第1〜第4シードを表の四隅に置く（2026-12-12 DEC-20261212-40）。
 * 例：8枠 → 1,8,5,4 | 3,6,7,2（左の山の上下が1・4、右の山の上下が3・2）。
 */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    const next: number[] = [];
    order.forEach((s, i) => {
      if (i % 2 === 0) next.push(s, n + 1 - s);
      else next.push(n + 1 - s, s);
    });
    order = next;
  }
  return order;
}

/**
 * 組み合わせを作る。entrants はランキング順（シード候補の順）に並べて渡す。
 * 人数別の形式（§1.22）：0〜1体は中止、2体は直接対決、3体は総当たり、4体以上はトーナメント。
 * シード（§1.30）：上位 seeds 体を標準の位置に置き、残りは抽選。空き枠（不戦勝）は上位シードに入る。
 */
export function createBracket(params: {
  key: string;
  kind: TournamentKind;
  title: string;
  scope: string;
  rankIndex: number | null;
  entrants: Entrant[];
  seeds: number;
  seed: number;
  rankMembers?: number;
}): Bracket {
  const { entrants, key } = params;
  const rng = new Mulberry32Rng(params.seed);
  const n = entrants.length;
  const base = {
    key,
    kind: params.kind,
    title: params.title,
    scope: params.scope,
    rankIndex: params.rankIndex,
    ...(params.rankMembers !== undefined ? { rankMembers: params.rankMembers } : {})
  };
  const mk = (round: number, index: number, a: number | null, b: number | null): MatchRec => ({
    round,
    index,
    a,
    b,
    winner: null,
    result: null,
    seed: hashSeed(params.seed, round, index),
    resolved: false,
    bye: false
  });
  if (n <= 1) return { ...base, format: 'cancel', entrants, matches: [], size: n, rounds: 0 };
  if (n === 2) return { ...base, format: 'single', entrants, matches: [mk(1, 0, 0, 1)], size: 2, rounds: 1 };
  if (n === 3) {
    return { ...base, format: 'league', entrants, matches: [mk(1, 0, 0, 1), mk(1, 1, 0, 2), mk(1, 2, 1, 2)], size: 3, rounds: 1 };
  }
  let size = 1;
  while (size < n) size *= 2;
  const rounds = Math.log2(size);
  const seeded = Math.min(params.seeds, n);
  // シード以外は抽選順に並べ替え
  const rest = entrants.slice(seeded).map((_, i) => seeded + i);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }
  const bySeedNumber = [...Array.from({ length: seeded }, (_, i) => i), ...rest]; // seed number (1-based) - 1 → entrant index
  const order = seedOrder(size);
  const pos = order.map((seedNo) => (seedNo <= n ? bySeedNumber[seedNo - 1]! : null));
  const matches: MatchRec[] = [];
  for (let i = 0; i < size / 2; i++) matches.push(mk(1, i, pos[i * 2]!, pos[i * 2 + 1]!));
  for (let r = 2; r <= rounds; r++) {
    for (let i = 0; i < size / 2 ** r; i++) matches.push(mk(r, i, null, null));
  }
  const b: Bracket = { ...base, format: 'tournament', entrants, matches, size, rounds };
  settleByes(b);
  return b;
}

function matchAt(b: Bracket, round: number, index: number): MatchRec | undefined {
  return b.matches.find((m) => m.round === round && m.index === index);
}

function feedersResolved(b: Bracket, m: MatchRec): boolean {
  if (m.round === 1) return true;
  const f1 = matchAt(b, m.round - 1, m.index * 2);
  const f2 = matchAt(b, m.round - 1, m.index * 2 + 1);
  return !!f1?.resolved && !!f2?.resolved;
}

function propagate(b: Bracket, m: MatchRec): void {
  if (b.format !== 'tournament' || m.round >= b.rounds) return;
  const next = matchAt(b, m.round + 1, Math.floor(m.index / 2))!;
  if (m.index % 2 === 0) next.a = m.winner;
  else next.b = m.winner;
}

/** 不戦勝（片側だけ）と空き（両側なし）を自動で進める */
export function settleByes(b: Bracket): void {
  if (b.format !== 'tournament') return;
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of b.matches) {
      if (m.resolved || !feedersResolved(b, m)) continue;
      if (m.a !== null && m.b !== null) continue;
      m.winner = m.a ?? m.b;
      m.bye = m.winner !== null;
      m.resolved = true;
      propagate(b, m);
      changed = true;
    }
  }
}

/** 次に戦う試合（両者がそろっていて未決着）。なければ null */
export function nextPendingMatch(b: Bracket): MatchRec | null {
  for (const m of b.matches) {
    if (m.resolved) continue;
    if (m.a === null || m.b === null) continue;
    if (!feedersResolved(b, m)) continue;
    return m;
  }
  return null;
}

export function applyMatchResult(b: Bracket, m: MatchRec, result: BattleResult): void {
  m.result = result;
  m.winner = result.winner === 0 ? m.a : m.b;
  m.resolved = true;
  propagate(b, m);
  settleByes(b);
}

export function isBracketDone(b: Bracket): boolean {
  return b.format === 'cancel' || b.matches.every((m) => m.resolved);
}

/** 強さの目安から結果を決める（他地区の大会の簡易処理）【仮決め】 */
export function ratingResult(ra: number, rb: number, seed: number): BattleResult {
  const rng = new Mulberry32Rng(seed);
  const pa = ra ** 4 / (ra ** 4 + rb ** 4);
  const winner: 0 | 1 = rng.nextFloat() < pa ? 0 : 1;
  const ko = rng.nextFloat() < 0.65;
  const wr = 0.1 + rng.nextFloat() * 0.7;
  const lr = ko ? 0 : rng.nextFloat() * wr;
  const hpRatio: [number, number] = winner === 0 ? [wr, lr] : [lr, wr];
  return { winner, reason: ko ? 'KO' : '時間切れ', ko, durationSec: ko ? 40 + rng.nextFloat() * 120 : 180, hp: [hpRatio[0] * 100, hpRatio[1] * 100], maxHp: [100, 100], hpRatio };
}

// ───────────────────────── 成績・順位 ─────────────────────────

export interface Placement {
  entrant: number;
  /** 1=優勝, 2=準優勝, 4=ベスト4, 8, 16, 32, 64 … */
  band: number;
  /** 総当たり・直接対決の順位（1〜3） */
  place: number;
  matches: number;
  wins: number;
  koWins: number;
}

export function computePlacements(b: Bracket): Placement[] {
  const n = b.entrants.length;
  const stat = Array.from({ length: n }, (_, i) => ({ entrant: i, matches: 0, wins: 0, koWins: 0, own: 0, opp: 0, lostRound: 0 }));
  for (const m of b.matches) {
    if (!m.result || m.a === null || m.b === null) continue;
    const sa = stat[m.a]!;
    const sb = stat[m.b]!;
    sa.matches += 1;
    sb.matches += 1;
    sa.own += m.result.hpRatio[0];
    sa.opp += m.result.hpRatio[1];
    sb.own += m.result.hpRatio[1];
    sb.opp += m.result.hpRatio[0];
    const w = m.winner === m.a ? sa : sb;
    const l = m.winner === m.a ? sb : sa;
    w.wins += 1;
    if (m.result.ko) w.koWins += 1;
    l.lostRound = m.round;
  }
  if (b.format === 'cancel') return stat.map((s) => ({ entrant: s.entrant, band: 1, place: 1, matches: 0, wins: 0, koWins: 0 }));
  if (b.format === 'single' || b.format === 'league') {
    const order = [...stat].sort((x, y) => y.wins - x.wins || y.koWins - x.koWins || y.own - x.own || x.opp - y.opp || hashSeed(b.key, x.entrant) - hashSeed(b.key, y.entrant));
    return order.map((s, i) => ({ entrant: s.entrant, band: i === 0 ? 1 : i === 1 ? 2 : 4, place: i + 1, matches: s.matches, wins: s.wins, koWins: s.koWins }));
  }
  return stat.map((s) => {
    const band = s.lostRound === 0 ? 1 : b.size / 2 ** (s.lostRound - 1);
    return { entrant: s.entrant, band, place: band, matches: s.matches, wins: s.wins, koWins: s.koWins };
  });
}

export function bandLabel(p: Placement, b: Bracket): string {
  if (b.format === 'league') return `${p.place}位（総当たり）`;
  if (p.band === 1) return '優勝';
  if (p.band === 2) return '準優勝';
  if (b.kind === 'national' && b.size === 64 && p.band === 64) return '33〜47位';
  return `ベスト${p.band}`;
}

// ───────────────────────── 賞金・ポイント ─────────────────────────

const BAND_WEIGHT: Record<number, number> = { 1: 10, 2: 6, 4: 4, 8: 2, 16: 1, 32: 0.5, 64: 0.25 };

/** 上位 floor(N/2) 体へ重み 10/6/4/2/1/0.5… で全額配分（境界をまたぐ順位帯は支給しない【仮決め】） */
export function distributePool(pool: number, placements: Placement[]): Map<number, number> {
  const n = placements.length;
  const limit = Math.floor(n / 2);
  const bands = [...new Set(placements.map((p) => p.band))].sort((a, b) => a - b);
  const paid: Placement[] = [];
  let count = 0;
  for (const band of bands) {
    const members = placements.filter((p) => p.band === band);
    if (count + members.length > limit) break;
    paid.push(...members);
    count += members.length;
  }
  const out = new Map<number, number>();
  const sumW = paid.reduce((a, p) => a + (BAND_WEIGHT[p.band] ?? 0.1), 0);
  if (sumW <= 0) return out;
  for (const p of paid) out.set(p.entrant, Math.floor((pool * (BAND_WEIGHT[p.band] ?? 0.1)) / sumW));
  return out;
}

/** 月例地区大会の基本ポイント（§1.23、参加人数別） */
function monthlyBase(n: number, band: number): number {
  const row = band === 1 ? 0 : band === 2 ? 1 : band === 4 ? 2 : band === 8 ? 3 : 4;
  const table =
    n <= 2 ? [3, 0, 0, 0, 0] : n === 3 ? [4, 2, 0, 0, 0] : n <= 7 ? [6, 3, 0, 0, 0] : n <= 15 ? [10, 6, 3, 0, 0] : [15, 9, 5, 2, 0];
  return table[row]!;
}

const FIXED: Record<'qualifier' | 'regional' | 'winterRegionalQ' | 'national' | 'world', { prize: Record<number, number>; other: number; pts: Record<number, number>; otherPts: number }> = {
  qualifier: { prize: { 1: 60000, 2: 40000, 4: 25000, 8: 20000, 16: 15000 }, other: 10000, pts: { 1: 50, 2: 30, 4: 20, 8: 10, 16: 5 }, otherPts: 0 },
  winterRegionalQ: { prize: { 1: 100000, 2: 60000, 4: 30000, 8: 15000 }, other: 0, pts: { 1: 20, 2: 12, 4: 8, 8: 4 }, otherPts: 0 },
  regional: { prize: { 1: 150000, 2: 90000, 4: 45000, 8: 22500 }, other: 0, pts: { 1: 35, 2: 21, 4: 14, 8: 8 }, otherPts: 3 },
  national: { prize: { 1: 300000, 2: 180000, 4: 90000, 8: 45000, 16: 24000 }, other: 0, pts: { 1: 60, 2: 36, 4: 24, 8: 15, 16: 9, 32: 6, 64: 3 }, otherPts: 0 },
  world: { prize: { 1: 750000, 2: 450000, 4: 225000, 8: 112500, 16: 60000, 32: 30000 }, other: 0, pts: {}, otherPts: 0 }
};

export interface Reward {
  prize: number;
  points10: number;
  pointEligible: boolean;
}

/**
 * 大会1つ分の賞金・ポイント。
 * normalPool：通常地区大会のランク原資（呼び出し側で地区原資×ランク重みから計算して渡す）。
 */
export function computeRewards(b: Bracket, placements: Placement[], normalPool = 0): Map<number, Reward> {
  const out = new Map<number, Reward>();
  const n = b.entrants.length;
  if (b.format === 'cancel') {
    for (const p of placements) out.set(p.entrant, { prize: 0, points10: 0, pointEligible: false });
    return out;
  }
  if (b.kind === 'normal' || b.kind === 'monthly') {
    const rank = b.rankIndex ?? 6;
    const pool = b.kind === 'normal' ? normalPool : n * RANK_UNIT_PRICE[rank]!;
    const prizes = distributePool(pool, placements);
    for (const p of placements) {
      const pts = b.kind === 'monthly' ? Math.round(monthlyBase(n, p.band) * RANK_POINT_MULT[rank]! * 10) : 0;
      out.set(p.entrant, { prize: prizes.get(p.entrant) ?? 0, points10: pts, pointEligible: b.kind === 'monthly' });
    }
    return out;
  }
  const t = FIXED[b.kind];
  for (const p of placements) {
    let prize = t.prize[p.band] ?? t.other;
    // 地域・全国・世界は実戦0勝の初戦敗退は 0 MIL（DEC-20261212-07）。夏全国17〜32位は 0（DEC-09）は表で表現
    if (b.kind !== 'qualifier' && p.wins === 0 && p.band !== 1) prize = 0;
    const pts = (t.pts[p.band] ?? t.otherPts) * 10;
    out.set(p.entrant, { prize, points10: b.kind === 'world' ? 0 : pts, pointEligible: b.kind !== 'world' });
  }
  return out;
}

/** 冬の地域予選から全国大会（32体）への地域別枠：地域の現役数で最大剰余方式（§6.3.4 試算方式【仮決め】） */
export function winterNationalQuota(regionCounts: Record<string, number>, total = 32): Record<string, number> {
  const ids = Object.keys(regionCounts);
  const sum = ids.reduce((a, k) => a + (regionCounts[k] ?? 0), 0);
  if (sum <= 0) return Object.fromEntries(ids.map((k) => [k, 0]));
  const raw = ids.map((k) => ({ k, q: ((regionCounts[k] ?? 0) * total) / sum }));
  const out: Record<string, number> = {};
  let used = 0;
  for (const r of raw) {
    out[r.k] = Math.floor(r.q);
    used += out[r.k]!;
  }
  raw.sort((a, b) => b.q - Math.floor(b.q) - (a.q - Math.floor(a.q)));
  for (let i = 0; used < total && i < raw.length; i++, used++) out[raw[i]!.k]! += 1;
  return out;
}

/** 配合評価用の産駒実績ポイント（§1.78 暫定表） */
export function progenyPoints(kind: TournamentKind, band: number): number {
  if (band !== 1 && !(kind === 'national' && band <= 8) && kind !== 'world') return 0;
  switch (kind) {
    case 'normal':
      return 1;
    case 'monthly':
      return 2;
    case 'qualifier':
      return 5;
    case 'regional':
    case 'winterRegionalQ':
      return 5;
    case 'national':
      return band === 1 ? 30 : band === 2 ? 20 : band === 4 ? 15 : 10;
    case 'world':
      return band === 1 ? 100 : band === 2 ? 80 : band === 4 ? 60 : band === 8 ? 50 : 40;
  }
}
