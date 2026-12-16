/**
 * 対戦前スプラッシュ用の戦績（ランク・地区ランキング順位・今季／通算の勝敗）。
 * 今季＝その年（1〜12月）の大会。大会履歴（ResultEntry）の試合数 n・勝利数 v から数える（v2.3 で記録を追加。古い記録は数に入らない）。
 * 開催中の大会でここまでに済んだ試合も足す（履歴に入るのは大会が終わってから）。
 */
import { DAYS_PER_WEEK, DAYS_PER_YEAR, WEEKS_PER_YEAR } from './rules.ts';
import { playerCompetitors, type Snap } from './dayProcessor.ts';
import type { Bracket } from './tournament.ts';
import { RANK_LETTERS } from './tournament.ts';
import { districtRanking } from './tournamentDay.ts';
import type { ResultEntry } from './state.ts';

export interface WinLoss {
  w: number;
  l: number;
}

export interface FighterRecord {
  /** ランク（A〜G）。地区ランキングにいない（未成年・海外など）は null */
  rank: string | null;
  /** 地区ランキングの順位と人数 */
  position: number | null;
  ranked: number;
  season: WinLoss;
  total: WinLoss;
}

function seasonFromHist(hist: readonly ResultEntry[], year: number): WinLoss {
  let w = 0;
  let n = 0;
  for (const h of hist) {
    if (Math.floor(h.w / WEEKS_PER_YEAR) + 1 !== year) continue;
    w += h.v ?? 0;
    n += h.n ?? 0;
  }
  return { w, l: Math.max(0, n - w) };
}

/** 大会内で済んだ試合の勝敗（不戦勝は数えない） */
function bracketSoFar(b: Bracket, entrantIndex: number): WinLoss {
  let w = 0;
  let l = 0;
  for (const m of b.matches) {
    if (!m.resolved || m.bye || m.winner === null) continue;
    if (m.a !== entrantIndex && m.b !== entrantIndex) continue;
    if (m.winner === entrantIndex) w++;
    else l++;
  }
  return { w, l };
}

export function fighterRecords(s: Snap, b: Bracket, entrantIndexes: readonly number[]): FighterRecord[] {
  const day = s.meta.currentDay;
  const year = Math.floor(day / DAYS_PER_YEAR) + 1;
  const absWeek = Math.floor(day / DAYS_PER_WEEK);
  const ctx = {
    cpu: s.progress.cpu,
    players: playerCompetitors(s, absWeek, false),
    playerDistrict: s.playerCenter.areaId,
    day
  };
  const rankCache = new Map<string, ReturnType<typeof districtRanking>>();
  const rankingOf = (district: string) => {
    let r = rankCache.get(district);
    if (!r) {
      r = districtRanking(ctx, district, absWeek);
      rankCache.set(district, r);
    }
    return r;
  };
  return entrantIndexes.map((idx) => {
    const e = b.entrants[idx]!;
    const cpu = e.isPlayer ? null : s.progress.cpu.find((c) => c.id === e.id) ?? null;
    const district = e.isPlayer ? s.playerCenter.areaId : cpu?.district ?? e.district;
    const rows = rankingOf(district);
    const row = rows.find((r) => r.id === e.id);
    const hist = e.isPlayer ? s.progress.playerHist[e.id] ?? [] : cpu?.hist ?? [];
    const now = bracketSoFar(b, idx);
    const season = seasonFromHist(hist, year);
    const career = e.isPlayer ? s.progress.careers[e.id] : null;
    const tm = (e.isPlayer ? career?.matches : cpu?.matches) ?? 0;
    const tw = (e.isPlayer ? career?.wins : cpu?.wins) ?? 0;
    const season2 = { w: season.w + now.w, l: season.l + now.l };
    const total0 = { w: tw + now.w, l: Math.max(0, tm - tw) + now.l };
    return {
      rank: row ? RANK_LETTERS[row.rankIndex] ?? null : null,
      position: row ? row.position : null,
      ranked: rows.length,
      season: season2,
      // 通算は今季以上（古いセーブで通算が記録されていない場合の保険）
      total: { w: Math.max(total0.w, season2.w), l: Math.max(total0.l, season2.l) }
    };
  });
}
