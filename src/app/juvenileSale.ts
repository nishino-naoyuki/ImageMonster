/**
 * 12月の幼年売却イベント（DEC-20261212-42）。
 * 12月に自牧場の幼年が2体以上いると、ホームでイベントが起き、売る幼年を選べる（売らなくてもよい）。
 * 売った幼年は CPU の箱庭（自分の地区以外のトレセン）へ移籍し、1歳から CPU の現役として大会に出続ける。
 * 価格は通常の売却と同じ（salePrice）。1年に1回（買う・見送るのどちらでも juvenileSaleYear を記録）。
 */
import { isRetirementMonth } from '../core/game/breedingCycle.ts';
import type { Snap } from '../core/game/dayProcessor.ts';
import { salePrice } from '../core/game/economy.ts';
import { sellMonster } from '../core/game/roster.ts';
import type { SpeciesDef } from '../core/types/master.ts';
import { dayToCalendarDate } from '../core/types/world.ts';

export function juveniles(s: Snap) {
  return s.monsters.filter((m) => m.lifeStage === 0).sort((a, b) => a.birthDay - b.birthDay);
}

export function needsJuvenileSale(s: Snap): boolean {
  const day = s.meta.currentDay;
  if (!isRetirementMonth(day)) return false;
  if (s.progress.juvenileSaleYear === dayToCalendarDate(day).year) return false;
  return juveniles(s).length >= 2;
}

export function juvenileSaleOffers(s: Snap, species: SpeciesDef[]) {
  return juveniles(s).map((m) => ({ monster: m, price: salePrice(m, s.progress.careers[m.monsterId], species, s.meta.currentDay) }));
}

export type JuvenileSaleResult = { ok: true; snapshot: Snap; message: string } | { ok: false; error: string };

/** 選んだ幼年を売る（空なら見送り）。売った幼年は CPU の箱庭で続ける */
export function sellJuveniles(s: Snap, ids: string[], species: SpeciesDef[], districtIds: string[]): JuvenileSaleResult {
  const year = dayToCalendarDate(s.meta.currentDay).year;
  let next = s;
  let total = 0;
  const names: string[] = [];
  for (const id of ids) {
    const m = next.monsters.find((x) => x.monsterId === id && x.lifeStage === 0);
    if (!m) return { ok: false, error: '幼年が見つかりません' };
    const before = next.meta.playerMil;
    const r = sellMonster(next, id, species, districtIds);
    if (!r.ok) return r;
    next = r.snapshot;
    total += next.meta.playerMil - before;
    names.push(m.name);
  }
  next = { ...next, progress: { ...next.progress, juvenileSaleYear: year } };
  const message =
    names.length === 0
      ? '今年は幼年を売らずに育てることにしました'
      : `${names.join('・')} を合計 ${total.toLocaleString()} MIL で売却しました。移籍先の牧場で1歳から現役として走ります`;
  return { ok: true, snapshot: next, message };
}
