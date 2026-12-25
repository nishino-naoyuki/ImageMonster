/**
 * デバッグ：世界だけを指定の年数ぶん進める（2026-12-20 ユーザーの依頼「指定した年数シミュレートした世界にして、そこから続きを遊ぶ」、
 * 案A「世界だけ進める」を選択）。
 *
 * - 進めるもの：全国の CPU（育成・大会・引退・世代交代・出産）、大会の予選の通過、地区の現役数、ライバルのエースの代替わり、スタッフ候補
 * - 止めておくもの：自牧場（モンスターの年齢・能力・お金・スタッフ・施設・持ち物・交配中の子）。
 *   日付だけが進むので、自牧場の子の誕生日・出産予定日・依頼の期限などを同じ日数ずらして、年齢や残り日数を変えない
 * - 進めた期間のイベント（お祭り・ライバルの予告など）は出さない。自牧場は大会に出ない
 * - 少しずつ（1週ずつ）進め、合間に画面へ返す（固まらない・途中で止められる）。止めたときは、そこまでの週で終える
 *
 * 日送りの本体（processDay・startNewDay）は変えず、自牧場を空にした「世界だけの箱庭」で回して、世界の分だけを取り出す。
 */
import { ensureProgress, processDay, startNewDay, type GameMasters, type Snap } from '../core/game/dayProcessor.ts';
import { Mulberry32Rng } from '../core/rng/seededRng.ts';
import type { GameProgress } from '../core/game/state.ts';
import { dayToCalendarDate } from '../core/types/world.ts';

export const WORLD_ADVANCE_MAX_YEARS = 200;
const DAYS_PER_YEAR = 350;

/** 自牧場を空にした、世界だけの箱庭 */
function worldShell(s: Snap): Snap {
  return {
    ...s,
    monsters: [],
    progress: { ...s.progress, plans: {}, entries: {}, pregnancies: [], mediaOffers: [], skillProgress: {} }
  };
}

/** 世界だけの箱庭を1日進める（日送りと同じ順：その日の処理 → 日付を進める → 次の日の朝） */
export function advanceWorldShellOneDay(shell: Snap, masters: GameMasters): Snap {
  const r = processDay({ snapshot: ensureProgress(shell, masters), masters, playerBracket: null });
  const rng = new Mulberry32Rng(r.snapshot.meta.rngState);
  rng.nextFloat();
  const nextDay = r.snapshot.meta.currentDay + 1;
  const moved: Snap = {
    ...r.snapshot,
    monsters: [],
    meta: { ...r.snapshot.meta, currentDay: nextDay, lastTxId: `${r.snapshot.meta.worldId}:day:${nextDay}`, rngState: rng.getState() }
  };
  const dawn = startNewDay({ snapshot: moved, masters }).snapshot;
  // 自牧場の分（お金・持ち物など）は世界の箱庭では使わないので、毎日空に戻す
  return { ...dawn, monsters: [], progress: { ...dawn.progress, plans: {}, entries: {}, pregnancies: [], mediaOffers: [] } };
}

/** 世界の箱庭で進んだ分を、もとの箱庭に移す。自牧場の日付まわりは offset 日ずらす */
export function mergeWorld(orig: Snap, shell: Snap): Snap {
  const offset = shell.meta.currentDay - orig.meta.currentDay;
  if (offset <= 0) return orig;
  const weeks = Math.floor(offset / 7);
  const years = dayToCalendarDate(shell.meta.currentDay).year - dayToCalendarDate(orig.meta.currentDay).year;
  const p = orig.progress;
  const w = shell.progress;
  const shiftYear = (y: number | undefined) => (y === undefined ? undefined : y + years);
  const progress: GameProgress = {
    ...p,
    // 世界の分
    cpu: w.cpu,
    cpuSeq: w.cpuSeq,
    cpuBirths: w.cpuBirths,
    // CPU 牧場の種付け（DEC-20261220-16）
    cpuPregnancies: w.cpuPregnancies,
    cpuBreedYear: w.cpuBreedYear,
    cpuAncestors: w.cpuAncestors,
    cpuOffspringLog: w.cpuOffspringLog,
    cpuOffspringStats: w.cpuOffspringStats,
    qualifiers: w.qualifiers,
    census: w.census,
    staffMarket: w.staffMarket,
    staffMarketWeek: w.staffMarketWeek,
    rival: w.rival,
    lastMonthlyDay: w.lastMonthlyDay,
    // 自牧場の日付まわりをずらす
    entries: Object.fromEntries(Object.entries(p.entries).map(([k, v]) => [String(Number(k) + weeks), v])),
    pregnancies: (p.pregnancies ?? []).map((x) => ({ ...x, bredDay: x.bredDay + offset, dueDay: x.dueDay + offset, child: { ...x.child, birthDay: x.child.birthDay + offset } })),
    mediaOffers: p.mediaOffers.map((o) => ({ ...o, offeredDay: o.offeredDay + offset, expiresDay: o.expiresDay + offset })),
    sponsors: p.sponsors.map((x) => ({ ...x, startDay: x.startDay + offset, endDay: x.endDay + offset })),
    eventLog: p.eventLog?.map((e) => ({ ...e, w: e.w + weeks })),
    ...(p.yearStartStats ? { yearStartStats: { ...p.yearStartStats, year: p.yearStartStats.year + years } } : {}),
    ...(p.juvenileSaleYear !== undefined ? { juvenileSaleYear: shiftYear(p.juvenileSaleYear) } : {}),
    ...(p.yearEndReviewYear !== undefined ? { yearEndReviewYear: shiftYear(p.yearEndReviewYear) } : {})
  };
  return {
    ...orig,
    meta: { ...orig.meta, currentDay: shell.meta.currentDay, lastTxId: shell.meta.lastTxId, rngState: shell.meta.rngState },
    monsters: orig.monsters.map((m) => ({ ...m, birthDay: m.birthDay + offset })),
    progress
  };
}

export interface WorldAdvanceProgress {
  /** 進めた日数 */
  doneDays: number;
  totalDays: number;
  /** 今の年（何年目） */
  year: number;
}

/**
 * 世界だけを years 年ぶん進める。1週ごとに onProgress を呼んで画面へ返す。
 * shouldStop が true を返したら、その週で終える（stopped: true）。
 */
export async function advanceWorldYears(params: {
  snapshot: Snap;
  masters: GameMasters;
  years: number;
  onProgress?: (p: WorldAdvanceProgress) => void;
  shouldStop?: () => boolean;
  /** 画面へ返す（既定は setTimeout 0）。テストでは何もしないものを渡す */
  yieldToUi?: () => Promise<void>;
}): Promise<{ snapshot: Snap; stopped: boolean; days: number }> {
  const { snapshot, masters } = params;
  const years = Math.max(0, Math.min(WORLD_ADVANCE_MAX_YEARS, Math.floor(params.years)));
  const totalDays = years * DAYS_PER_YEAR;
  const yieldToUi = params.yieldToUi ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
  let shell = worldShell(snapshot);
  let done = 0;
  let stopped = false;
  while (done < totalDays) {
    for (let i = 0; i < 7 && done < totalDays; i++) {
      shell = advanceWorldShellOneDay(shell, masters);
      done += 1;
    }
    params.onProgress?.({ doneDays: done, totalDays, year: dayToCalendarDate(shell.meta.currentDay).year });
    await yieldToUi();
    if (done < totalDays && params.shouldStop?.()) {
      stopped = true;
      break;
    }
  }
  return { snapshot: mergeWorld(snapshot, shell), stopped, days: done };
}
