/**
 * 自牧場の個体の入れ替え（S06 の「現役にする」「引退させる」「売却」）。
 * 1歳選抜（§1.21・§1.48）：満1歳の幼年は空きがあれば現役にでき、残りは売却できる。
 * 引退：現役 → 繁殖牧場（繋養枠 BREEDING_SLOTS 以内）。12月だけ引退できる（DEC-20261212-39）。売却：CPU のトレセンへ移籍（§1.49）。
 */
import { isRetirementPeriod } from './breedingCycle.ts';
import type { SpeciesDef } from '../types/master.ts';
import type { MonsterEntity } from '../types/monster.ts';
import { removePlayerMonster, type Snap } from './dayProcessor.ts';
import { applyMoney, salePrice } from './economy.ts';
import { BREEDING_SLOTS, activeCapacity, isCompetitionAge } from './rules.ts';
import type { CpuMonster } from './state.ts';
import { hashSeed } from './tournament.ts';
import { isProtectedDelegate } from './rival.ts';

export type RosterResult = { ok: true; snapshot: Snap; message: string } | { ok: false; error: string };

export function activeCount(s: Snap): number {
  return s.monsters.filter((m) => m.lifeStage === 1).length;
}
export function breedingCount(s: Snap): number {
  return s.monsters.filter((m) => m.lifeStage === 2).length;
}
export function breedingCapacity(s: Snap): number {
  return BREEDING_SLOTS[s.facilities.breedingSlotLv - 1]!;
}

export function canPromote(s: Snap, m: MonsterEntity): string | null {
  if (m.lifeStage !== 0) return '幼年の個体だけが現役になれます';
  if (!isCompetitionAge(s.meta.currentDay, m.birthDay)) return '生まれた次の年の1月1日（1歳）になると現役にできます';
  const cap = activeCapacity(s.facilities.nurseryLv);
  if (activeCount(s) >= cap) return `現役の枠（${cap}体）が空いていません。育成牧場を拡張するか、今の現役を売却（12月なら引退）してください`;
  return null;
}

export function promoteToActive(s: Snap, monsterId: string): RosterResult {
  const m = s.monsters.find((x) => x.monsterId === monsterId);
  if (!m) return { ok: false, error: '個体が見つかりません' };
  const err = canPromote(s, m);
  if (err) return { ok: false, error: err };
  return {
    ok: true,
    snapshot: { ...s, monsters: s.monsters.map((x) => (x.monsterId === monsterId ? { ...x, lifeStage: 1, untrainedStreak: 0 } : x)) },
    message: `${m.name} が現役になりました！大会に出られます`
  };
}

export function canRetire(s: Snap, m: MonsterEntity): string | null {
  if (m.lifeStage !== 1) return '現役の個体だけが引退できます';
  if (!isRetirementPeriod(s.meta.currentDay)) return '引退できるのは12月と、年末の処遇を決める1月第1週だけです';
  if (breedingCount(s) >= breedingCapacity(s)) return '繁殖牧場の枠がいっぱいです（経営 → 施設で繁殖繋養を強化できます）';
  return null;
}

export function retireMonster(s: Snap, monsterId: string): RosterResult {
  const m = s.monsters.find((x) => x.monsterId === monsterId);
  if (!m) return { ok: false, error: '個体が見つかりません' };
  const err = canRetire(s, m);
  if (err) return { ok: false, error: err };
  const { [monsterId]: _p, ...plans } = s.progress.plans;
  return {
    ok: true,
    snapshot: {
      ...s,
      monsters: s.monsters.map((x) => (x.monsterId === monsterId ? { ...x, lifeStage: 2, fatigue: 0 } : x)),
      progress: { ...s.progress, plans, goods: s.progress.goods.map((g) => (g.equippedTo === monsterId ? { ...g, equippedTo: null } : g)) }
    },
    message: `${m.name} は引退して繁殖牧場に入りました`
  };
}

/** 売却：お金を受け取り、個体は同じ地方の CPU トレセンへ移籍する（移籍先の地区は【仮決め】で自分の地区以外からくじ） */
export function sellMonster(s: Snap, monsterId: string, species: SpeciesDef[], districtIds: string[]): RosterResult {
  const m = s.monsters.find((x) => x.monsterId === monsterId);
  if (!m) return { ok: false, error: '個体が見つかりません' };
  const day = s.meta.currentDay;
  // ライバル対決の代表は、年末の結果発表まで手放せない（docs/design/27 §4-2）
  if (isProtectedDelegate(s.progress, monsterId, day)) return { ok: false, error: `${m.name} は今年のライバル対決の代表です。12月の結果発表のあとに売却できます` };
  const price = salePrice(m, s.progress.careers[m.monsterId], species, day);
  const others = districtIds.filter((d) => d !== s.playerCenter.areaId);
  const dest = others[hashSeed(monsterId, day) % Math.max(1, others.length)] ?? s.playerCenter.areaId;
  let next = removePlayerMonster(s, m, '売却', day, dest);
  const career = s.progress.careers[m.monsterId];
  const cpu: CpuMonster = {
    id: m.monsterId,
    name: m.name,
    speciesId: m.speciesId,
    attrId: m.attrId,
    sex: m.sex,
    district: dest,
    birthDay: m.birthDay,
    lifespanDays: m.lifespanDays,
    growthType: m.growthType,
    pot: m.potentialStats,
    cur: m.currentStats,
    fatigue: m.fatigue,
    injuryDays: m.injuryDaysLeft,
    tier: 1,
    skillIds: m.skillIds,
    retired: m.lifeStage === 2,
    lineageId: m.lineageId,
    constitution: m.constitution,
    hist: s.progress.playerHist[m.monsterId] ?? [],
    matches: career?.matches ?? 0,
    wins: career?.wins ?? 0,
    titles: career?.titles ?? [],
    fromPlayer: { centerName: s.playerCenter.name, soldDay: day },
    ...(m.lifeStage === 2 ? { retiredDay: day } : {})
  };
  next = { ...next, progress: { ...next.progress, cpu: [...next.progress.cpu, cpu] } };
  const moved = applyMoney(next, next.progress, price, `売却：${m.name}`);
  return { ok: true, snapshot: { ...moved.snapshot, progress: moved.progress }, message: `${m.name} を ${price.toLocaleString()} MIL で売却しました` };
}
