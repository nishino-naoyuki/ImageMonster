/**
 * 1年目4月のイベント：繁殖用のメスを売ってもらう（DEC-20261212-38）。
 * 種付け期間（4月第1週〜5月最終週）の始まりに、近所の牧場主が引退した繁殖メスを3体紹介してくれる。
 * 1体を買うと繁殖牧場に入り、そのまま種付けできる（他牧場の種牡に配合料を払う）。断ることもできる。
 * 【仮決め】候補は3体・3〜5歳・能力は潜在の55%ほど・価格は 20,000／35,000／50,000 MIL（素質の順）。
 * 1年目のうちに1回だけ（4月以降に初めてホームに来たとき）。買うか断ると damOfferDone が付く。
 */
import type { Snap } from '../core/game/dayProcessor.ts';
import { applyMoney, emptyCareer } from '../core/game/economy.ts';
import { suggestMonsterName } from '../core/game/names.ts';
import { breedingCapacity, breedingCount } from '../core/game/roster.ts';
import { DAYS_PER_YEAR } from '../core/game/rules.ts';
import { hashSeed } from '../core/game/tournament.ts';
import type { PedigreeEntry } from '../core/genetics/pedigreeService.ts';
import { sha256Hex } from '../core/photo/hashUtils.ts';
import { analyzeRgbaPixels } from '../core/photo/photoAnalyzerCore.ts';
import type { PhotoMonsterMasters } from '../core/photo/photoMonsterGenerator.ts';
import type { MonsterEntity, StatTuple8 } from '../core/types/monster.ts';
import { dayToCalendarDate } from '../core/types/world.ts';
import { createPhotoBirthCandidate } from '../core/game/photoBirth.ts';

export const DAM_OFFER_PRICES = [20000, 35000, 50000] as const;
const SELLERS = ['北川 ミツ', '岩倉 権六', '森本 サチ'];

export interface DamOfferCandidate {
  monster: MonsterEntity;
  ancestors: PedigreeEntry[];
  price: number;
}

export function needsDamOffer(s: Snap): boolean {
  if (s.progress.damOfferDone) return false;
  const day = s.meta.currentDay;
  return day < DAYS_PER_YEAR && dayToCalendarDate(day).month >= 4;
}

export function damOfferSeller(s: Snap): string {
  return SELLERS[hashSeed(s.meta.worldId, 'dam-seller') % SELLERS.length]!;
}

/** 候補3体（同じ箱庭なら何度呼んでも同じ） */
export function damOfferCandidates(s: Snap, masters: PhotoMonsterMasters): DamOfferCandidate[] {
  const today = s.meta.currentDay;
  const list = [0, 1, 2].map((i) => {
    const seed = hashSeed(s.meta.worldId, 'dam-offer', i);
    const w = 8;
    const rgba = new Uint8Array(w * w * 4);
    const rgb = [seed & 0xff, (seed >>> 8) & 0xff, (seed >>> 16) & 0xff];
    for (let k = 0; k < w * w; k++) rgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], k * 4);
    const { color, impression } = analyzeRgbaPixels(rgba, w, w);
    const analysis = { photoHashHex: sha256Hex(new TextEncoder().encode(`dam:${s.meta.worldId}:${i}`)), byteLength: rgba.length, color, impression };
    const cand = createPhotoBirthCandidate({
      analysis,
      snapshot: s,
      masters,
      birthUtcMs: seed,
      monsterId: `m-${s.meta.worldId}-dam${i}`,
      provisionalName: suggestMonsterName(seed ^ 0x5a5a)
    });
    const ageDays = (3 + i) * DAYS_PER_YEAR + (seed % 200);
    const cur = cand.monster.potentialStats.map((p) => Math.round(p * 0.55 * 100) / 100) as StatTuple8;
    const monster: MonsterEntity = {
      ...cand.monster,
      sex: 1,
      lifeStage: 2,
      birthDay: today - ageDays,
      lifespanDays: Math.max(cand.monster.lifespanDays, ageDays + DAYS_PER_YEAR * 5),
      currentStats: cur,
      fatigue: 0,
      lastBredDay: null
    };
    return { monster, ancestors: cand.ancestors, pot: cand.monster.potentialStats.reduce((a, b) => a + b, 0) };
  });
  const order = [...list].sort((a, b) => a.pot - b.pot);
  return list.map((x) => ({ monster: x.monster, ancestors: x.ancestors, price: DAM_OFFER_PRICES[order.indexOf(x)]! }));
}

export type DamOfferResult = { ok: true; snapshot: Snap; message: string } | { ok: false; error: string };

export function buyOfferedDam(s: Snap, cand: DamOfferCandidate): DamOfferResult {
  if (!needsDamOffer(s)) return { ok: false, error: 'このイベントは終わっています' };
  if (breedingCount(s) >= breedingCapacity(s)) return { ok: false, error: '繁殖牧場の枠がいっぱいです（経営 → 施設で繁殖繋養を強化できます）' };
  if (s.meta.playerMil < cand.price) return { ok: false, error: 'お金が足りません' };
  if (s.monsters.some((m) => m.monsterId === cand.monster.monsterId)) return { ok: false, error: 'すでに買っています' };
  let next: Snap = {
    ...s,
    monsters: [...s.monsters, cand.monster],
    pedigreeAncestors: [...(s.pedigreeAncestors ?? []), ...cand.ancestors],
    progress: { ...s.progress, damOfferDone: true, careers: { ...s.progress.careers, [cand.monster.monsterId]: emptyCareer() } }
  };
  const moved = applyMoney(next, next.progress, -cand.price, `繁殖メス購入：${cand.monster.name}`);
  next = { ...moved.snapshot, progress: moved.progress };
  return { ok: true, snapshot: next, message: `${cand.monster.name} が繁殖牧場に入りました。5月最終週までに「誕生 → 交配」で種付けしましょう` };
}

export function declineDamOffer(s: Snap): Snap {
  return { ...s, progress: { ...s.progress, damOfferDone: true } };
}
