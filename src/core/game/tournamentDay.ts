/**
 * 大会日（週の最終日）の全国の大会をまとめて処理する。
 * - プレイヤーが出る大会だけはバトルエンジンで全試合を計算する（プレイヤーの試合は S08 で観戦・指示できる）。
 * - ほかの地区・地域の大会は強さの目安で簡易に決める【仮決め】（07 の CPU 処理の簡略版）。
 * planPlayerBracket と resolveTournamentDay は同じ入力なら同じ組み合わせを作る（決定論的）。
 */
import { cpuGoodsId, goodsById, type GoodsDef } from './goods.ts';
import { simulateBattle, type FighterInput } from './battleEngine.ts';
import { CPU_TIER_BUFF, isCpuActive, strengthRating } from './cpuWorld.ts';
import { rollInjury } from './growth.ts';
import { isCompetitionAge } from './rules.ts';
import type { CpuMonster, QualifierPass, ResultEntry } from './state.ts';
import {
  applyMatchResult,
  bandLabel,
  computePlacements,
  computeRewards,
  createBracket,
  hashSeed,
  isBracketDone,
  nextPendingMatch,
  NORMAL_POOL_PER_ACTIVE,
  RANK_LETTERS,
  RANK_UNIT_PRICE,
  rankIndexForPosition,
  ratingResult,
  sortRanking,
  tournamentTitle,
  winterNationalQuota,
  type Bracket,
  type Entrant,
  type Placement,
  type RankRow,
  type Reward,
  type WeekInfo
} from './tournament.ts';
import { Mulberry32Rng } from '../rng/seededRng.ts';
import { suggestMonsterName } from './names.ts';
import type { AttributeDef, RegionsDistrictsMaster, SpeciesDef } from '../types/master.ts';
import type { MonsterEntity, StatTuple8 } from '../types/monster.ts';

export interface PlayerCompetitor {
  monster: MonsterEntity;
  goods: GoodsDef | null;
  hist: ResultEntry[];
  /** 通常・月例にエントリーしているか */
  entered: boolean;
  /** 戦い方の賢さ（トレーナーの腕） */
  tactics?: number;
}

export interface DayTournamentContext {
  day: number;
  week: WeekInfo;
  cpu: CpuMonster[];
  regions: RegionsDistrictsMaster;
  attributes: AttributeDef[];
  species: SpeciesDef[];
  census: { counts: Record<string, number>; national: number } | null;
  qualifiers: QualifierPass[];
  playerDistrict: string;
  /** 自牧場の現役（複数可、DEC-20261212-50） */
  players: PlayerCompetitor[];
  rngSeed: number;
}

export interface PlayerTournamentResult {
  bracket: Bracket;
  placement: Placement;
  reward: Reward;
  label: string;
}

export interface DayTournamentOutput {
  cpu: CpuMonster[];
  /** 自牧場の現役ごとの結果（出た個体だけ） */
  players: PlayerTournamentResult[];
  qualifiers: QualifierPass[];
  news: string[];
}

/**
 * CPU の戦い方の賢さ（DEC-20261213-18）【仮決め】：区分（弱小・通常・中堅・強豪）ごとのトレーナーランク（E/D・D/C・C/B・A/S）の平均÷5 に合わせる。
 * ランクは個体ごとに少しばらつかせる（同じ牧場でもトレーナーが違う）。
 */
export const CPU_TACTICS = [0.1, 0.3, 0.5, 0.9] as const;
export function cpuTactics(c: CpuMonster): number {
  // ライバルのエースは段ごとの賢さ（docs/design/27 §2）
  if (c.tactics !== undefined) return c.tactics;
  let h = 0;
  for (let i = 0; i < c.id.length; i++) h = (h * 31 + c.id.charCodeAt(i)) >>> 0;
  return Math.max(0, Math.min(1, CPU_TACTICS[c.tier] + ((h % 21) - 10) / 100));
}

export function cpuFighter(c: CpuMonster): FighterInput {
  return { id: c.id, name: c.name, attrId: c.attrId, speciesId: c.speciesId, stats: c.cur, fatigue: c.fatigue, buff: CPU_TIER_BUFF[c.tier], skillIds: c.skillIds, goods: cpuGoods(c), tactics: cpuTactics(c) };
}

/** CPU が身に着けているグッズ（DEC-20261213-06） */
export function cpuGoods(c: CpuMonster): GoodsDef | null {
  const id = cpuGoodsId(c);
  return id ? (goodsById(id) ?? null) : null;
}

function cpuEntrant(c: CpuMonster): Entrant {
  return { id: c.id, name: c.name, isPlayer: false, district: c.district, speciesId: c.speciesId, attrId: c.attrId, fighter: cpuFighter(c), rating: strengthRating(c.cur, c.fatigue, CPU_TIER_BUFF[c.tier]) };
}

/** 自牧場の子の戦い方の賢さ：トレーナーの総合ランク（E〜S）÷5。トレーナーがいなければ 0.1（DEC-20261213-18） */
export function playerFighter(m: MonsterEntity, goods: GoodsDef | null, tactics = 0.5): FighterInput {
  return { id: m.monsterId, name: m.name, attrId: m.attrId, speciesId: m.speciesId, stats: m.currentStats, fatigue: m.fatigue, buff: 0, skillIds: m.equippedSkillIds.length > 0 ? m.equippedSkillIds : m.skillIds, goods, tactics };
}

function playerEntrant(p: PlayerCompetitor, district: string): Entrant {
  const m = p.monster;
  return { id: m.monsterId, name: m.name, isPlayer: true, district, speciesId: m.speciesId, attrId: m.attrId, fighter: playerFighter(m, p.goods, p.tactics), rating: strengthRating(m.currentStats, m.fatigue, 0) };
}

/** 現役で大会に出られるプレイヤーの個体 */
function rankedPlayers(ctx: Pick<DayTournamentContext, 'players' | 'day'>): PlayerCompetitor[] {
  return ctx.players.filter((p) => p.monster.lifeStage === 1 && isCompetitionAge(ctx.day, p.monster.birthDay));
}

export function isPlayerEligible(p: PlayerCompetitor | null | undefined, day: number): boolean {
  if (!p) return false;
  const m = p.monster;
  return m.lifeStage === 1 && isCompetitionAge(day, m.birthDay) && m.injuryDaysLeft === 0 && m.fatigue < 100;
}

function districtOf(regions: RegionsDistrictsMaster, districtId: string) {
  for (const r of regions.regions) {
    const d = r.districts.find((x) => x.id === districtId);
    if (d) return { region: r, district: d };
  }
  return null;
}

export function districtName(regions: RegionsDistrictsMaster, districtId: string): string {
  return districtOf(regions, districtId)?.district.name ?? districtId;
}

/** 地区ランキング（現役 CPU ＋プレイヤーの現役） */
export function districtRanking(ctx: Pick<DayTournamentContext, 'cpu' | 'players' | 'playerDistrict' | 'day'>, districtId: string, absWeek: number) {
  const rows: (RankRow & { cpu?: CpuMonster })[] = ctx.cpu
    .filter((c) => c.district === districtId && isCpuActive(c, ctx.day))
    .map((c) => ({ id: c.id, name: c.name, isPlayer: false, district: c.district, birthDay: c.birthDay, hist: c.hist, cpu: c }));
  if (districtId === ctx.playerDistrict) {
    for (const p of rankedPlayers(ctx)) rows.push({ id: p.monster.monsterId, name: p.monster.name, isPlayer: true, district: districtId, birthDay: p.monster.birthDay, hist: p.hist });
  }
  const sorted = sortRanking(rows, absWeek);
  return sorted.map((r, i) => ({ ...r, position: i + 1, rankIndex: rankIndexForPosition(i, sorted.length) }));
}

/** 全国ランキング（世界大会の国内代表選考：地区横断の直近50週、§1.36） */
export function nationalRanking(ctx: Pick<DayTournamentContext, 'cpu' | 'players' | 'playerDistrict' | 'day'>, absWeek: number) {
  const rows: RankRow[] = ctx.cpu
    .filter((c) => isCpuActive(c, ctx.day))
    .map((c) => ({ id: c.id, name: c.name, isPlayer: false, district: c.district, birthDay: c.birthDay, hist: c.hist }));
  for (const p of rankedPlayers(ctx)) rows.push({ id: p.monster.monsterId, name: p.monster.name, isPlayer: true, district: ctx.playerDistrict, birthDay: p.monster.birthDay, hist: p.hist });
  return sortRanking(rows, absWeek);
}

function cpuEligible(c: CpuMonster, day: number, strict: boolean): boolean {
  return isCpuActive(c, day) && c.injuryDays === 0 && c.fatigue < (strict ? 50 : 100);
}

/**
 * 通常・月例の地区大会に CPU が出る割合（DEC-20261213-03）【仮決め】。
 * 月例は積極的に出る（9割）、通常は控えめ（6割）。怪我の治療中・疲労100の個体は出ない。
 * 出るかどうかは個体と大会の日で決まる（同じ箱庭なら何度計算しても同じ）。
 */
export const CPU_JOIN_RATE = { monthly: 0.9, normal: 0.6 } as const;

export function cpuJoinsDistrictEvent(c: CpuMonster, day: number, kind: 'normal' | 'monthly', rngSeed: number): boolean {
  if (!cpuEligible(c, day, false)) return false;
  // ライバルのエースは出られる大会に必ず出る（docs/design/27 §8：参加率のくじを外す）
  if (c.rivalId) return true;
  return new Mulberry32Rng(hashSeed(rngSeed, 'join', c.id, day)).nextFloat() < CPU_JOIN_RATE[kind];
}

const COUNTRY_MULT = [1.15, 1.1, 1.05, 1.0] as const;
/** 海外の代表の潜在能力の倍率【仮決め 2026-12-16】：世界の上位10体の平均が A+ になるようにする */
const OVERSEAS_POT_MULT = 1.5;

function overseasEntrants(ctx: DayTournamentContext): Entrant[] {
  const rng = new Mulberry32Rng(hashSeed(ctx.rngSeed, 'overseas', ctx.week.year));
  const base = ctx.species.filter((s) => !s.isRare);
  const out: Entrant[] = [];
  for (let country = 0; country < 16; country++) {
    const mult = COUNTRY_MULT[Math.floor(country / 4)]!;
    for (let k = 0; k < 3; k++) {
      const sp = base[rng.nextInt(0, base.length - 1)]!;
      const attrId = rng.nextInt(0, 6);
      const stats = sp.tendency.map((t) => Math.round(t * 200 * OVERSEAS_POT_MULT * (0.78 + rng.nextFloat() * 0.18) * 100) / 100) as StatTuple8;
      const f: FighterInput = { id: `ovs-${country}-${k}`, name: `${suggestMonsterName(rng.nextInt(1, 0xffffff))}`, attrId, speciesId: sp.id, stats, fatigue: 0, buff: mult - 1, skillIds: [1, 3, 100 + attrId * 10 + 1, 100 + attrId * 10 + 2, 100 + attrId * 10 + 9], goods: null, tactics: 0.85 };
      out.push({ id: f.id, name: f.name, isPlayer: false, district: `海外${country + 1}`, speciesId: sp.id, attrId, fighter: f, rating: strengthRating(stats, 0, mult - 1) });
    }
  }
  return out;
}

interface PlannedBracket {
  bracket: Bracket;
  pool?: number;
}

/** その日に開かれるすべての大会の組み合わせを作る（プレイヤーの大会も含む） */
function planAll(ctx: DayTournamentContext): PlannedBracket[] {
  const { week, regions } = ctx;
  const W = week.absWeek;
  const out: PlannedBracket[] = [];
  const playerById = new Map(ctx.players.map((p) => [p.monster.monsterId, p]));
  /** 出られる自牧場の個体（いなければ null） */
  const okPlayer = (id: string) => {
    const p = playerById.get(id);
    return p && isPlayerEligible(p, ctx.day) ? p : null;
  };
  const cpuById = new Map(ctx.cpu.map((c) => [c.id, c]));
  const make = (key: string, kind: Bracket['kind'], title: string, scope: string, rankIndex: number | null, entrants: Entrant[], seeds: number, rankMembers?: number) =>
    createBracket({ key, kind, title, scope, rankIndex, entrants, seeds, seed: hashSeed(ctx.rngSeed, key, ctx.day), ...(rankMembers !== undefined ? { rankMembers } : {}) });
  const passEntrants = (passKey: string, filter: (p: QualifierPass['ids'][number]) => boolean): Entrant[] => {
    const pass = ctx.qualifiers.find((q) => q.key === passKey);
    if (!pass) return [];
    const list: Entrant[] = [];
    for (const p of [...pass.ids].filter(filter).sort((a, b) => a.place - b.place || b.pts - a.pts)) {
      if (playerById.has(p.id)) {
        const pl = okPlayer(p.id);
        if (pl) list.push(playerEntrant(pl, ctx.playerDistrict));
        continue;
      }
      const c = cpuById.get(p.id);
      if (c && cpuEligible(c, ctx.day, false)) list.push(cpuEntrant(c));
    }
    return list;
  };

  // 世界大会（隔年28週）。国内16体は全国ランキング上位、海外16か国×3体
  const worldIds = new Set<string>();
  if (week.worldCup) {
    const ranking = nationalRanking(ctx, W);
    const domestic: Entrant[] = [];
    for (const r of ranking) {
      if (domestic.length >= 16) break;
      if (r.isPlayer) {
        const pl = okPlayer(r.id);
        if (pl) domestic.push(playerEntrant(pl, ctx.playerDistrict));
        continue;
      }
      const c = cpuById.get(r.id);
      if (c && cpuEligible(c, ctx.day, false)) domestic.push(cpuEntrant(c));
    }
    domestic.forEach((e) => worldIds.add(e.id));
    out.push({ bracket: make(`world:${week.year}`, 'world', '世界大会', '世界', null, [...domestic, ...overseasEntrants(ctx)], 0) });
  }

  if (week.kind === 'normal' || week.kind === 'monthly') {
    for (const region of regions.regions) {
      for (const d of region.districts) {
        const ranking = districtRanking(ctx, d.id, W);
        const members = new Map<number, number>();
        for (const r of ranking) members.set(r.rankIndex, (members.get(r.rankIndex) ?? 0) + 1);
        const byRank = new Map<number, Entrant[]>();
        for (const r of ranking) {
          if (worldIds.has(r.id)) continue;
          let e: Entrant | null = null;
          if (r.isPlayer) {
            const pl = okPlayer(r.id);
            if (pl?.entered) e = playerEntrant(pl, d.id);
          } else if (r.cpu && cpuJoinsDistrictEvent(r.cpu, ctx.day, week.kind, ctx.rngSeed)) e = cpuEntrant(r.cpu);
          if (!e) continue;
          const list = byRank.get(r.rankIndex) ?? [];
          list.push(e);
          byRank.set(r.rankIndex, list);
        }
        // 通常地区大会の原資：地区原資（地区現役数 × 1,200）をランク所属数 × ランク重みで配分（DEC-20261212-02）
        const districtActives = ctx.census?.counts[d.id] ?? ranking.length;
        const districtPool = districtActives * NORMAL_POOL_PER_ACTIVE;
        const weightSum = [...members.entries()].reduce((a, [ri, cnt]) => a + cnt * RANK_UNIT_PRICE[ri]!, 0);
        for (const [ri, list] of byRank) {
          const pool = weightSum > 0 ? Math.floor((districtPool * (members.get(ri)! * RANK_UNIT_PRICE[ri]!)) / weightSum) : 0;
          const title = `${d.name} ${RANK_LETTERS[ri]}ランク ${week.title}`;
          out.push({ bracket: make(`${week.kind}:${d.id}:${ri}`, week.kind, title, d.name, ri, list, 4, members.get(ri)), pool: list.length >= 2 ? pool : 0 });
        }
      }
    }
  } else if (week.kind === 'qualifier') {
    for (const region of regions.regions) {
      for (const d of region.districts) {
        const ranking = districtRanking(ctx, d.id, W);
        const list: Entrant[] = [];
        for (const r of ranking) {
          if (r.isPlayer) {
            const pl = okPlayer(r.id);
            if (pl) list.push(playerEntrant(pl, d.id));
          } else if (r.cpu && cpuEligible(r.cpu, ctx.day, false)) list.push(cpuEntrant(r.cpu));
        }
        out.push({ bracket: make(`qualifier:${week.year}:${week.season}:${d.id}`, 'qualifier', `${d.name} ${week.title}`, d.name, null, list, 8) });
      }
    }
  } else if (week.kind === 'regional') {
    for (const region of regions.regions) {
      const ids = new Set(region.districts.map((d) => d.id));
      const list = passEntrants(`${week.year}-${week.season}`, (p) => ids.has(p.district));
      out.push({ bracket: make(`regional:${week.year}:${week.season}:${region.id}`, 'regional', `${region.name} ${week.title}`, region.name, null, list, 0) });
    }
  } else if (week.kind === 'winterRegionalQ') {
    for (const region of regions.regions) {
      const ids = new Set(region.districts.map((d) => d.id));
      const list = passEntrants(`${week.year}-winter`, (p) => ids.has(p.district));
      out.push({ bracket: make(`winterRQ:${week.year}:${region.id}`, 'winterRegionalQ', `${region.name} 冬の地域予選`, region.name, null, list, 0) });
    }
  } else if (week.kind === 'national') {
    const key = week.season === 'summer' ? `${week.year}-summer` : `${week.year}-winterNational`;
    const list = passEntrants(key, () => true);
    out.push({ bracket: make(`national:${week.year}:${week.season}`, 'national', tournamentTitle('national', week.season), '全国', null, list, 0) });
  }
  return out;
}

/** プレイヤーの個体が今日出る大会の組み合わせ（自牧場の個体が出る大会すべて、DEC-20261212-50）。S08 で使う */
export function planPlayerBrackets(ctx: DayTournamentContext): Bracket[] {
  if (ctx.players.length === 0) return [];
  return planAll(ctx)
    .filter((p) => p.bracket.entrants.some((e) => e.isPlayer) && p.bracket.format !== 'cancel')
    .map((p) => p.bracket);
}

/** 1つ目（従来の呼び方） */
export function planPlayerBracket(ctx: DayTournamentContext): Bracket | null {
  return planPlayerBrackets(ctx)[0] ?? null;
}

/** 戦い終えた組み合わせから、自牧場の個体の結果を先に計算する（同じ日にまだ別の大会を戦うときの表示用） */
export function previewPlayerResults(ctx: DayTournamentContext, finished: Bracket): PlayerTournamentResult[] {
  const pb = planAll(ctx).find((p) => p.bracket.key === finished.key);
  if (finished.format === 'cancel') return [];
  const placements = computePlacements(finished);
  const rewards = computeRewards(finished, placements, pb?.pool ?? 0);
  return placements.filter((p) => finished.entrants[p.entrant]!.isPlayer).map((p) => ({ bracket: finished, placement: p, reward: rewards.get(p.entrant)!, label: bandLabel(p, finished) }));
}

/** 組み合わせを最後まで進める。sim=true ならバトルエンジン、false なら強さの目安 */
export function runBracketToEnd(b: Bracket, sim: boolean, attributes: AttributeDef[]): Bracket {
  for (;;) {
    const m = nextPendingMatch(b);
    if (!m) break;
    const ea = b.entrants[m.a!]!;
    const eb = b.entrants[m.b!]!;
    const res = sim ? simulateBattle(ea.fighter, eb.fighter, m.seed, attributes) : ratingResult(ea.rating, eb.rating, m.seed);
    applyMatchResult(b, m, res);
  }
  return b;
}

const TITLE_KINDS = new Set(['qualifier', 'regional', 'winterRegionalQ', 'national', 'world']);

/** 大会日の処理：全大会を決着させ、CPU の成績・疲労・怪我と、予選通過者を更新する */
export function resolveTournamentDay(ctx: DayTournamentContext, finishedPlayerBrackets: Bracket | Bracket[] | null): DayTournamentOutput {
  const planned = planAll(ctx);
  const finishedList = finishedPlayerBrackets === null ? [] : Array.isArray(finishedPlayerBrackets) ? finishedPlayerBrackets : [finishedPlayerBrackets];
  const cpuMap = new Map(ctx.cpu.map((c) => [c.id, { ...c, hist: [...c.hist], titles: [...c.titles] }]));
  const news: string[] = [];
  const players: PlayerTournamentResult[] = [];
  const passes: QualifierPass[] = [...ctx.qualifiers.filter((q) => Number(q.key.split('-')[0]) >= ctx.week.year - 1)];
  const addPass = (key: string, item: QualifierPass['ids'][number]) => {
    let q = passes.find((x) => x.key === key);
    if (!q) {
      q = { key, ids: [] };
      passes.push(q);
    }
    if (!q.ids.some((x) => x.id === item.id)) q.ids.push(item);
  };
  const W = ctx.week.absWeek;
  const quota =
    ctx.week.kind === 'winterRegionalQ'
      ? winterNationalQuota(Object.fromEntries(ctx.regions.regions.map((r) => [r.id, r.districts.reduce((a, d) => a + (ctx.census?.counts[d.id] ?? d.baselineActivePop), 0)])))
      : null;

  for (const pb of planned) {
    let b = pb.bracket;
    const hasPlayer = b.entrants.some((e) => e.isPlayer);
    const fin = hasPlayer ? finishedList.find((f) => f.key === b.key && isBracketDone(f)) : undefined;
    if (fin) b = fin;
    else runBracketToEnd(b, hasPlayer, ctx.attributes);
    if (b.format === 'cancel') {
      // 自牧場の個体だけの大会（参加者1体）は不成立。黙って消さず、結果として知らせる（DEC-20261213-02）
      if (hasPlayer) {
        const placements = computePlacements(b);
        const rewards = computeRewards(b, placements, 0);
        for (const p of placements) players.push({ bracket: b, placement: p, reward: rewards.get(p.entrant)!, label: '不成立' });
      }
      continue;
    }
    const placements = computePlacements(b);
    const rewards = computeRewards(b, placements, pb.pool ?? 0);
    // 予選通過・全国枠
    const ranked = [...placements].sort((x, y) => x.band - y.band || x.place - y.place || b.entrants[y.entrant]!.rating - b.entrants[x.entrant]!.rating);
    if (b.kind === 'qualifier') {
      const season = ctx.week.season!;
      const take = season === 'summer' ? 1 : 2;
      ranked.slice(0, take).forEach((p) => {
        const e = b.entrants[p.entrant]!;
        addPass(`${ctx.week.year}-${season}`, { id: e.id, district: e.district, place: p.band, pts: rewards.get(p.entrant)?.points10 ?? 0 });
      });
    } else if (b.kind === 'winterRegionalQ' && quota) {
      const regionId = b.key.split(':')[2]!;
      ranked.slice(0, quota[regionId] ?? 0).forEach((p) => {
        const e = b.entrants[p.entrant]!;
        addPass(`${ctx.week.year}-winterNational`, { id: e.id, district: e.district, place: p.band, pts: 0 });
      });
    }
    for (const p of placements) {
      const e = b.entrants[p.entrant]!;
      const r = rewards.get(p.entrant)!;
      if (e.isPlayer) {
        players.push({ bracket: b, placement: p, reward: r, label: bandLabel(p, b) });
        continue;
      }
      const c = cpuMap.get(e.id);
      if (!c) continue;
      c.hist.push({ w: W, p: r.points10, m: r.prize, e: r.pointEligible ? 1 : 0, n: p.matches, v: p.wins });
      c.hist = c.hist.filter((h) => W - h.w < 50);
      c.matches += p.matches;
      c.wins += p.wins;
      c.fatigue = Math.min(100, c.fatigue + p.matches * 10);
      if (p.band === 1 && TITLE_KINDS.has(b.kind)) c.titles.push(`${ctx.week.year}年 ${b.title} 優勝`);
      const inj = rollInjury(new Mulberry32Rng(hashSeed(ctx.rngSeed, 'inj', e.id, ctx.day)), c.fatigue, c.cur, 2);
      if (inj) {
        c.cur = inj.statsAfter;
        c.injuryDays = inj.days;
      }
    }
    if (b.kind === 'national' || b.kind === 'world') {
      const champ = placements.find((p) => p.band === 1);
      if (champ) news.push(`${b.title}：${b.entrants[champ.entrant]!.name}（${b.entrants[champ.entrant]!.district.startsWith('海外') ? '海外' : districtName(ctx.regions, b.entrants[champ.entrant]!.district)}）が優勝しました`);
    }
  }
  return { cpu: ctx.cpu.map((c) => cpuMap.get(c.id) ?? c), players, qualifiers: passes, news };
}

/** 装備中のグッズ定義（所持品から） */
export function equippedGoodsDef(goods: { goodsId: string; equippedTo: string | null; durability: number }[], monsterId: string): GoodsDef | null {
  const g = goods.find((x) => x.equippedTo === monsterId && x.durability > 0);
  return g ? (goodsById(g.goodsId) ?? null) : null;
}
