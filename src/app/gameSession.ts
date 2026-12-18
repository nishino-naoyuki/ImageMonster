import type { IDayAdvanceAuthority } from '../core/ports/authorities.ts';
import type { CalendarMaster, RegionsDistrictsMaster } from '../core/types/master.ts';
import { dayToCalendarDate, type CalendarDateInfo, type WorldSnapshot } from '../core/types/world.ts';
import { advanceOneDay } from '../core/world/dayAdvanceService.ts';
import { buildTournamentContext, ensureProgress, processDay, startNewDay, type DayProcessResult, type GameMasters } from '../core/game/dayProcessor.ts';
import { isTournamentDay, type Bracket } from '../core/game/tournament.ts';
import { planPlayerBrackets, previewPlayerResults, type PlayerTournamentResult } from '../core/game/tournamentDay.ts';
import { pickResult } from '../core/game/dayProcessor.ts';
import type { ImamonDatabase } from '../infra/db/imamonDb.ts';
import { createNewWorld, saveWorldSnapshot } from '../infra/db/worldRepository.ts';

/**
 * S01→S02→S03 の進行をつなぐアプリ層（2026-12-11、DEC-20261212-17「S01→S02→S03 が遊べて日送りが回る」）。
 * 画面から呼ばれ、既存のロジック（createNewWorld / advanceOneDay / saveWorldSnapshot）を組み合わせるだけで、
 * ゲームルールは追加しない。
 */

export interface NewGameInput {
  playerName: string;
  centerName: string;
  districtId: string;
}

/** 地区IDから地域・地区を引く（S02 の地図・一覧で共通に使う） */
export function findDistrict(regions: RegionsDistrictsMaster, districtId: string) {
  for (const region of regions.regions) {
    const district = region.districts.find((d) => d.id === districtId);
    if (district) return { region, district };
  }
  return null;
}

/** S02「これで決定！」の有効条件：プレイヤー名・施設名・地区の3つがそろっていること（S02-A 仕様） */
export function canDecideNewGame(regions: RegionsDistrictsMaster, input: Partial<NewGameInput>): boolean {
  return Boolean(
    input.playerName?.trim() &&
      input.centerName?.trim() &&
      input.districtId &&
      findDistrict(regions, input.districtId)
  );
}

/** 新規箱庭を作成して保存する（S02 → S03） */
export async function startNewGame(params: {
  db: ImamonDatabase;
  regions: RegionsDistrictsMaster;
  input: NewGameInput;
  seed?: number;
  /** 開始日（通算日）。省略時は1年目の4月1日（GAME_START_DAY） */
  startDay?: number;
}): Promise<WorldSnapshot> {
  const { db, regions, input, seed, startDay } = params;
  if (!canDecideNewGame(regions, input)) {
    throw new Error('プレイヤー名・施設名・活動拠点（地区）をすべて決めてください');
  }
  const found = findDistrict(regions, input.districtId)!;
  const playerName = input.playerName.trim();
  const centerName = input.centerName.trim();
  return createNewWorld({
    db,
    slotName: `${centerName}（${playerName}）`,
    centerName,
    playerName,
    areaId: found.district.id,
    districtName: found.district.name,
    ...(seed !== undefined ? { seed } : {}),
    ...(startDay !== undefined ? { startDay } : {})
  });
}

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

interface AdvanceParams {
  db: ImamonDatabase;
  snapshot: WorldSnapshot;
  dayAuthority: IDayAdvanceAuthority;
  calendar?: CalendarMaster;
  /** 渡すと S05〜S11 の日送り（育成・大会・お金・CPU箱庭）も行う。無いときは従来の日送りのみ */
  masters?: GameMasters;
  /** S08 で戦い終えた大会の組み合わせ（大会日のみ）。複数の現役が別々の大会に出るときは戦い終えた順の配列 */
  playerBracket?: Bracket | Bracket[] | null;
}

/** 1日分を進める（保存はしない） */
async function advanceDayInMemory(params: Omit<AdvanceParams, 'db'>): Promise<DayAdvanceOutcome> {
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

/**
 * 1日進めて自動セーブする（テスト・大会の日の決着に使う）。
 * 週の初日はバックアップも作る（セーブ設計の l_save_backups を利用）。
 */
export async function advanceDayAndSave(params: AdvanceParams): Promise<DayAdvanceOutcome> {
  const out = await advanceDayInMemory(params);
  if (!out.applied) return out;
  const saved = await saveWorldSnapshot(params.db, out.snapshot, out.dateInfo.dayOfWeek === 1);
  return { ...out, snapshot: saved };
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
 * 「次の週へ」：次の週の1日目まで進めて自動セーブする（DEC-20261212-18：1回で1週）。
 * 毎日の行動は個体ごとの「今週の行動」（S05 で選ぶ）で決まる。
 * 大会の日（7日目）にプレイヤーが出る大会があるときは、その日の朝で止めて battle に組み合わせを返す。
 * playerBracket を渡すと、大会の日を決着させて週を終える。
 */
export async function advanceWeekAndSave(params: AdvanceParams): Promise<WeekAdvanceOutcome> {
  const { db, masters } = params;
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
        const saved = await saveWorldSnapshot(db, cur, false);
        return { applied: true, snapshot: saved, dateInfo: dayToCalendarDate(saved.meta.currentDay), events, tournament: preview, dailyActions, battle: next, finishedBrackets: finished };
      }
    }
    const out = await advanceDayInMemory({ ...params, snapshot: cur, playerBracket: useBracket });
    if (!out.applied) {
      if (i === 0) return { ...out, battle: null, dailyActions };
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
  const saved = await saveWorldSnapshot(db, cur, backup);
  return {
    applied: true,
    snapshot: saved,
    dateInfo: last?.dateInfo ?? dayToCalendarDate(saved.meta.currentDay),
    events,
    tournament,
    dailyActions,
    battle: null
  };
}

const EVENT_LABELS: Record<string, string> = {
  monthly_district: '月例地区大会',
  spring_district_qualifier: '春の地区予選',
  spring_regional: '春の地域大会',
  summer_district_qualifier: '夏の全国大会 地区予選',
  summer_national: '夏の全国大会',
  autumn_district_qualifier: '秋の地区予選',
  autumn_regional: '秋の地域大会',
  winter_district_qualifier: '冬の全国大会 地区予選',
  winter_regional_qualifier: '冬の地域予選',
  winter_national: '冬の全国大会'
};

/** カレンダーマスター（eventsByWeek）の週の大会名。大会のない週は null */
export function weekEventLabel(calendar: CalendarMaster, weekOfYear: number): string | null {
  const code = calendar.eventsByWeek[String(weekOfYear)];
  if (!code) return null;
  return EVENT_LABELS[code] ?? code;
}

/** HUD 用の日付表記（例：1年目 1月 第1週 1日目） */
export function formatHudDate(currentDay: number): string {
  const d = dayToCalendarDate(currentDay);
  return `${d.year}年目 ${d.month}月 第${d.weekInMonth}週 ${d.dayOfWeek}日目`;
}

/** HUD 用の週表記（例：1年目 1月 第1週） */
/** 週を進めたときに流す帯の文字（例：1年目 4月 2週目、2026-12-18） */
export function formatWeekBand(currentDay: number): string {
  const d = dayToCalendarDate(currentDay);
  return `${d.year}年目 ${d.month}月 ${d.weekInMonth}週目`;
}

export function formatHudWeek(currentDay: number): string {
  const d = dayToCalendarDate(currentDay);
  return d.dayOfWeek === 1 ? `${d.year}年目 ${d.month}月 第${d.weekInMonth}週` : `${d.year}年目 ${d.month}月 第${d.weekInMonth}週 ${d.dayOfWeek}日目`;
}
