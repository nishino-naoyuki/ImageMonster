import type { IDayAdvanceAuthority, WorldMetaRecord } from '../ports/authorities.ts';
import { Mulberry32Rng } from '../rng/seededRng.ts';
import type { MonsterEntity } from '../types/monster.ts';
import { dayToCalendarDate, type CalendarDateInfo } from '../types/world.ts';

export interface DayAdvanceResult {
  applied: boolean;
  reason?: string;
  txId: string;
  nextMeta: WorldMetaRecord;
  nextMonsters: MonsterEntity[];
  dateInfo: CalendarDateInfo;
  events: string[];
}

/**
 * Phase 2 日次進行サービス（冪等性キー `lastTxId` ＋ `IDayAdvanceAuthority` 準拠）。
 * - 既に処理済みの `txId` は拒否し二重進行を防止する。
 * - 治療中個体の残治療日数を1日減算し、完治時は怪我状態を解除する。
 * - RNG状態を1日分決定論的に進め、`nextMeta.rngState` に保存する。
 */
export async function advanceOneDay(params: {
  meta: WorldMetaRecord;
  monsters: MonsterEntity[];
  dayAuthority: IDayAdvanceAuthority;
}): Promise<DayAdvanceResult> {
  const { meta, monsters, dayAuthority } = params;
  const nextDay = meta.currentDay + 1;
  const txId = `${meta.worldId}:day:${nextDay}`;

  if (meta.lastTxId === txId) {
    return {
      applied: false,
      reason: 'この日の進行は既に確定済みです（重複実行を防止しました）',
      txId,
      nextMeta: meta,
      nextMonsters: monsters,
      dateInfo: dayToCalendarDate(meta.currentDay),
      events: []
    };
  }

  const auth = await dayAuthority.authorizeDayAdvance(meta.worldId, nextDay, txId);
  if (!auth.allowed) {
    return {
      applied: false,
      reason: '日進行権威ポートにより重複実行が拒否されました',
      txId,
      nextMeta: meta,
      nextMonsters: monsters,
      dateInfo: dayToCalendarDate(meta.currentDay),
      events: []
    };
  }

  const rng = new Mulberry32Rng(meta.rngState);
  // 日次シード消費（リロード前後で完全一致を検証可能にするため）
  rng.nextFloat();

  const events: string[] = [];
  const nextMonsters = monsters.map((m) => {
    let nextStage = m.lifeStage;
    let nextInjurySeverity = m.injurySeverity;
    let nextInjuryDaysLeft = m.injuryDaysLeft;

    if (nextInjuryDaysLeft > 0) {
      nextInjuryDaysLeft = Math.max(0, nextInjuryDaysLeft - 1);
      if (nextInjuryDaysLeft === 0) {
        nextInjurySeverity = 0;
        events.push(`${m.name} の怪我が完治しました`);
      }
    }

    // 1歳（数え年）の知らせは dayProcessor の現役入りの処理で出す（DEC-20261213-01）

    return {
      ...m,
      lifeStage: nextStage,
      injurySeverity: nextInjurySeverity,
      injuryDaysLeft: nextInjuryDaysLeft
    };
  });

  await dayAuthority.commitDayAdvance(meta.worldId, auth.receiptId, txId);

  const nextMeta: WorldMetaRecord = {
    ...meta,
    currentDay: nextDay,
    dayPhase: 2,
    lastTxId: txId,
    rngState: rng.getState(),
    updatedAt: Date.now()
  };

  const dateInfo = dayToCalendarDate(nextDay);
  if (dateInfo.dayOfWeek === 1 && nextDay > 0) {
    events.unshift(`第${dateInfo.year}年 ${dateInfo.month}月 第${dateInfo.weekInMonth}週 開始`);
  }

  return {
    applied: true,
    txId,
    nextMeta,
    nextMonsters,
    dateInfo,
    events
  };
}
