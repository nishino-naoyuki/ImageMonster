import { advanceDay, advanceWeek, type AdvanceParams, type DayAdvanceOutcome, type WeekAdvanceOutcome } from '../core/game/advance.ts';
import { findDistrict } from '../core/game/regions.ts';
import type { RegionsDistrictsMaster } from '../core/types/master.ts';
import type { WorldSnapshot } from '../core/types/world.ts';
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

type SaveParams = AdvanceParams & { db: ImamonDatabase };

/**
 * 1日進めて自動セーブする（テスト・大会の日の決着に使う）。
 * 週の初日はバックアップも作る（セーブ設計の l_save_backups を利用）。
 */
export async function advanceDayAndSave(params: SaveParams): Promise<DayAdvanceOutcome> {
  const out = await advanceDay(params);
  if (!out.applied) return out;
  const saved = await saveWorldSnapshot(params.db, out.snapshot, out.dateInfo.dayOfWeek === 1);
  return { ...out, snapshot: saved };
}

/**
 * 「次の週へ」：次の週の1日目まで進めて自動セーブする（DEC-20261212-18：1回で1週）。
 * 毎日の行動は個体ごとの「今週の行動」（S05 で選ぶ）で決まる。
 * 大会の日（7日目）にプレイヤーが出る大会があるときは、その日の朝で止めて battle に組み合わせを返す。
 * playerBracket を渡すと、大会の日を決着させて週を終える。
 */
export async function advanceWeekAndSave(params: SaveParams): Promise<WeekAdvanceOutcome> {
  const { outcome, backup } = await advanceWeek(params);
  if (!outcome.applied) return outcome;
  return { ...outcome, snapshot: await saveWorldSnapshot(params.db, outcome.snapshot, backup) };
}

export type { DayAdvanceOutcome, WeekAdvanceOutcome } from '../core/game/advance.ts';
export { formatHudDate, formatHudWeek, formatWeekBand, weekEventLabel } from '../core/game/calendarText.ts';
export { findDistrict } from '../core/game/regions.ts';
