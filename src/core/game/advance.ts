/**
 * 日送り・週送りの本体（保存はしない）。画面・保存先（IndexedDB）に依存しないので、サーバーでの検証や別の版でもそのまま動く。
 * 保存まで行うものは app/gameSession.ts の advanceDayAndSave / advanceWeekAndSave。
 */
import type { IDayAdvanceAuthority } from '../ports/authorities.ts';
import type { CalendarMaster } from '../types/master.ts';
import { dayToCalendarDate, type CalendarDateInfo, type WorldSnapshot } from '../types/world.ts';
import { advanceOneDay } from '../world/dayAdvanceService.ts';
import { weekEventLabel } from './calendarText.ts';
import { buildTournamentContext, ensureProgress, pickResult, processDay, startNewDay, type DayProcessResult, type GameMasters } from './dayProcessor.ts';
import { isTournamentDay, type Bracket } from './tournament.ts';
import { planPlayerBrackets, previewPlayerResults, type PlayerTournamentResult } from './tournamentDay.ts';

export interface DayAdvanceOutcome {
  applied: boolean;
  snapshot: WorldSnapshot;
  dateInfo: CalendarDateInfo;
  events: string[];
  reason?: string;
  /** プレイヤーが出た大会の結果（大会日のみ） */
  tournament?: PlayerTournamentResult | null;
  /** 今日の各個体の行動結果 */
  actions?: DayProcessResult['actions'];
}

export interface AdvanceParams {
  snapshot: WorldSnapshot;
  dayAuthority: IDayAdvanceAuthority;
  calendar?: CalendarMaster;
  /** 渡すと S05〜S11 の日送り（育成・大会・お金・CPU箱庭）も行う。無いときは従来の日送りのみ */
  masters?: GameMasters;
  /** S08 で戦い終えた大会の組み合わせ（大会日のみ）。複数の現役が別々の大会に出るときは戦い終えた順の配列 */
  playerBracket?: Bracket | Bracket[] | null;
}

/** 1日分を進める（保存はしない） */
export async function advanceDay(params: AdvanceParams): Promise<DayAdvanceOutcome> {
  const { dayAuthority, calendar, masters } = params;
  let snapshot = params.snapshot;
  let dayResult: DayProcessResult | null = null;
  if (masters) {
    // 二重進行の防止は advanceOneDay が判定するので、先に同じ判定をしておく
    if (snapshot.meta.lastTxId === `${snapshot.meta.worldId}:day:${snapshot.meta.currentDay + 1}`) {
      return { applied: false, snapshot, dateInfo: dayToCalendarDate(snapshot.meta.currentDay), events: [], reason: 'この日の進行は既に確定済みです（重複実行を防止しました）' };
    }
    dayResult = processDay({ snapshot: ensureProgress(snapshot, masters), masters, playerBracket: params.playerBracket ?? null });
    snapshot = dayResult.snapshot;
  }
  const result = await advanceOneDay({
    meta: snapshot.meta,
    monsters: snapshot.monsters,
    dayAuthority
  });
  if (!result.applied) {
    return {
      applied: false,
      snapshot,
      dateInfo: dayToCalendarDate(snapshot.meta.currentDay),
      events: [],
      ...(result.reason ? { reason: result.reason } : {})
    };
  }

  const events = [...(dayResult?.events ?? []), ...result.events];
  if (calendar && result.dateInfo.dayOfWeek === 1) {
    const label = weekEventLabel(calendar, result.dateInfo.weekOfYear);
    if (label) events.push(`今週の大会：${label}`);
  }

  let next: WorldSnapshot = { ...snapshot, meta: result.nextMeta, monsters: result.nextMonsters };
  if (masters && dayResult) {
    const dawn = startNewDay({ snapshot: { ...next, progress: dayResult.snapshot.progress }, masters });
    next = dawn.snapshot;
    events.push(...dawn.events);
  }
  return {
    applied: true,
    snapshot: next,
    dateInfo: result.dateInfo,
    events,
    ...(dayResult ? { tournament: dayResult.tournament, actions: dayResult.actions } : {})
  };
}

export interface WeekAdvanceOutcome extends DayAdvanceOutcome {
  /** 大会の日にプレイヤーが出る大会があり、バトル画面へ進む必要がある（日付は大会の日で止まっている） */
  battle: Bracket | null;
  /** 大会の日：ここまでに戦い終えた組み合わせ（battle があるとき、次の onFinish に一緒に渡す） */
  finishedBrackets?: Bracket[];
  /** 進めた日ごとの行動結果 */
  dailyActions: { day: number; actions: NonNullable<DayAdvanceOutcome['actions']> }[];
}

/**
 * 次の週の1日目まで進める（保存はしない）。大会の日（7日目）にプレイヤーが出る大会があるときは、その日の朝で止めて battle に組み合わせを返す。
 * playerBracket を渡すと、大会の日を決着させて週を終える。backup は、保存するときにバックアップも作る区切り（週の初日）か。
 */
export async function advanceWeek(params: AdvanceParams): Promise<{ outcome: WeekAdvanceOutcome; backup: boolean }> {
  const { masters } = params;
  let cur = params.snapshot;
  const events: string[] = [];
  const dailyActions: WeekAdvanceOutcome['dailyActions'] = [];
  let tournament: PlayerTournamentResult | null = null;
  let last: DayAdvanceOutcome | null = null;
  let backup = false;
  for (let i = 0; i < 7; i++) {
    const useBracket = i === 0 ? params.playerBracket ?? null : null;
    if (masters && isTournamentDay(cur.meta.currentDay)) {
      // 自牧場の個体が出る大会を順に戦う（DEC-20261212-50：現役が複数なら大会も複数になりうる）
      const ctx = buildTournamentContext(ensureProgress(cur, masters), masters);
      const finished = useBracket === null ? [] : Array.isArray(useBracket) ? useBracket : [useBracket];
      const done = new Set(finished.map((b) => b.key));
      const next = planPlayerBrackets(ctx).find((b) => !done.has(b.key));
      if (next) {
        const lastFinished = finished[finished.length - 1];
        const preview = lastFinished ? pickResult(previewPlayerResults(ctx, lastFinished), lastFinished) : null;
        return { outcome: { applied: true, snapshot: cur, dateInfo: dayToCalendarDate(cur.meta.currentDay), events, tournament: preview, dailyActions, battle: next, finishedBrackets: finished }, backup: false };
      }
    }
    const out = await advanceDay({ ...params, snapshot: cur, playerBracket: useBracket });
    if (!out.applied) {
      if (i === 0) return { outcome: { ...out, battle: null, dailyActions }, backup: false };
      break;
    }
    last = out;
    events.push(...out.events);
    if (out.actions) dailyActions.push({ day: cur.meta.currentDay, actions: out.actions });
    if (out.tournament) tournament = out.tournament;
    cur = out.snapshot;
    if (out.dateInfo.dayOfWeek === 1) {
      backup = true;
      break;
    }
  }
  return {
    outcome: {
      applied: true,
      snapshot: cur,
      dateInfo: last?.dateInfo ?? dayToCalendarDate(cur.meta.currentDay),
      events,
      tournament,
      dailyActions,
      battle: null
    },
    backup
  };
}
