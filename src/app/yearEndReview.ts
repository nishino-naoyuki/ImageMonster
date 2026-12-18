/**
 * 「年末の処遇」（DEC-20261212-51、出す時期は DEC-20261218-16 で変更）。
 * 12月第5週（最終週）が終わった後（翌年1月第1週の朝）に、ホームで1回、現役ごとに「続ける・引退（繁殖牧場へ）・売却」を、
 * 幼年ごとに「育てる・売却」を決める画面が出る。
 * 画面には、今年の現役の枠と、1歳になった幼年が現役になれるか（枠待ちになるか）をその場で計算して出す。
 * 決めると、引退・売却で空いた枠に1歳の幼年（年上から）がすぐ現役になる（DEC-20261218-16）。
 * 12月の幼年売却イベント（DEC-20261212-42）はこの画面にまとめた（幼年の売却もここで選べる）。
 * 「あとで決める」で閉じても、1月第1週のあいだは詳細画面から引退・売却ができる。
 */
import { isYearEndReviewWeek } from '../core/game/breedingCycle.ts';
import { promoteGrownJuveniles, type Snap } from '../core/game/dayProcessor.ts';
import { salePrice } from '../core/game/economy.ts';
import { breedingCapacity, breedingCount, retireMonster, sellMonster } from '../core/game/roster.ts';
import { activeCapacity, competitionStartDay } from '../core/game/rules.ts';
import type { MonsterEntity } from '../core/types/monster.ts';
import type { SpeciesDef } from '../core/types/master.ts';
import { dayToCalendarDate } from '../core/types/world.ts';

export type ActiveChoice = 'keep' | 'retire' | 'sell';
export type JuvenileChoice = 'keep' | 'sell';
export type YearEndChoices = Record<string, ActiveChoice | JuvenileChoice>;

export function yearEndActives(s: Snap): MonsterEntity[] {
  return s.monsters.filter((m) => m.lifeStage === 1).sort((a, b) => a.birthDay - b.birthDay);
}
export function yearEndJuveniles(s: Snap): MonsterEntity[] {
  return s.monsters.filter((m) => m.lifeStage === 0).sort((a, b) => a.birthDay - b.birthDay);
}

/** 処遇を決める年（終わったばかりの年）。1月第1週に出すので、暦の年の1つ前 */
export function yearEndReviewYearOf(day: number): number {
  return dayToCalendarDate(day).year - 1;
}

export function needsYearEndReview(s: Snap): boolean {
  const day = s.meta.currentDay;
  if (!isYearEndReviewWeek(day)) return false;
  if ((s.progress.yearEndReviewYear ?? 0) >= yearEndReviewYearOf(day)) return false;
  return yearEndActives(s).length + yearEndJuveniles(s).length > 0;
}

export interface JuvenileForecast {
  monster: MonsterEntity;
  /** 1歳になる日（もう1歳なら今日以前） */
  adultDay: number;
  /** 来年、現役になれる（枠に入る）か */
  fits: boolean;
}

export interface YearEndForecast {
  capacity: number;
  /** 続ける現役の数 */
  keptActives: number;
  /** 幼年に回せる枠 */
  freeSlots: number;
  juveniles: JuvenileForecast[];
  /** 引退を選んだ数と、繁殖牧場の空き */
  retiring: number;
  breedingFree: number;
  sold: number;
  /** 売却額の合計（目安） */
  saleTotal: number;
  /** 決定できない理由（繁殖牧場の枠が足りない など） */
  error: string | null;
}

export function priceOf(s: Snap, m: MonsterEntity, species: SpeciesDef[]): number {
  return salePrice(m, s.progress.careers[m.monsterId], species, s.meta.currentDay);
}

/** 選んだ処遇で、今年の現役の枠がどうなるかを計算する（年上から空いた枠へ入る） */
export function forecastYearEnd(s: Snap, choices: YearEndChoices, species: SpeciesDef[]): YearEndForecast {
  const capacity = activeCapacity(s.facilities.nurseryLv);
  const actives = yearEndActives(s);
  const choiceOf = (id: string) => choices[id] ?? 'keep';
  const keptActives = actives.filter((m) => choiceOf(m.monsterId) === 'keep').length;
  const retiring = actives.filter((m) => choiceOf(m.monsterId) === 'retire').length;
  const breedingFree = Math.max(0, breedingCapacity(s) - breedingCount(s));
  let free = Math.max(0, capacity - keptActives);
  const freeSlots = free;
  const juveniles: JuvenileForecast[] = [];
  let sold = 0;
  let saleTotal = 0;
  for (const m of [...actives, ...yearEndJuveniles(s)]) {
    if (choiceOf(m.monsterId) === 'sell') {
      sold++;
      saleTotal += priceOf(s, m, species);
    }
  }
  for (const m of yearEndJuveniles(s)) {
    if (choiceOf(m.monsterId) === 'sell') continue;
    const fits = free > 0;
    if (fits) free--;
    juveniles.push({ monster: m, adultDay: competitionStartDay(m.birthDay), fits });
  }
  const error = retiring > breedingFree ? `繁殖牧場の空きは${breedingFree}体です（引退を選んだのは${retiring}体）。経営 → 施設で繁殖繋養を強化できます` : null;
  return { capacity, keptActives, freeSlots, juveniles, retiring, breedingFree, sold, saleTotal, error };
}

export type YearEndResult = { ok: true; snapshot: Snap; message: string } | { ok: false; error: string };

/** 決めた処遇を実行する（choices が空なら全員そのまま）。空いた枠には1歳の幼年がすぐ入る。その年はもう出さない */
export function applyYearEnd(s: Snap, choices: YearEndChoices, species: SpeciesDef[], districtIds: string[]): YearEndResult {
  const f = forecastYearEnd(s, choices, species);
  if (f.error) return { ok: false, error: f.error };
  const year = yearEndReviewYearOf(s.meta.currentDay);
  let next = s;
  const lines: string[] = [];
  let total = 0;
  for (const [id, c] of Object.entries(choices)) {
    if (c === 'keep') continue;
    const m = next.monsters.find((x) => x.monsterId === id);
    if (!m) return { ok: false, error: '個体が見つかりません' };
    if (c === 'retire') {
      const r = retireMonster(next, id);
      if (!r.ok) return r;
      next = r.snapshot;
      lines.push(`${m.name} は引退して繁殖牧場へ`);
    } else {
      const before = next.meta.playerMil;
      const r = sellMonster(next, id, species, districtIds);
      if (!r.ok) return r;
      next = r.snapshot;
      total += next.meta.playerMil - before;
      lines.push(`${m.name} を売却`);
    }
  }
  next = { ...next, progress: { ...next.progress, yearEndReviewYear: year, juvenileSaleYear: year } };
  // 引退・売却で空いた枠に、1歳（数え年）になった幼年をすぐ入れる（次の朝まで待たせない、DEC-20261218-16）
  const grown = promoteGrownJuveniles(next, next.meta.currentDay);
  next = grown.snapshot;
  for (const e of grown.events) {
    const m = /^(.+) が1歳になり、現役になりました/.exec(e);
    if (m) lines.push(`${m[1]} が現役に`);
  }
  const message =
    lines.length === 0
      ? '全員このまま今年も続けます'
      : `${lines.join('・')}${total > 0 ? `（売却額 合計 ${total.toLocaleString()} MIL）` : ''}`;
  return { ok: true, snapshot: next, message };
}

/** 「あとで決める」：今年はもう出さない（1月第1週のあいだは詳細画面から引退・売却できる） */
export function postponeYearEnd(s: Snap): Snap {
  const year = yearEndReviewYearOf(s.meta.currentDay);
  return { ...s, progress: { ...s.progress, yearEndReviewYear: year, juvenileSaleYear: year } };
}
