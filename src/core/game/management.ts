/**
 * S10 経営の計算（施設の効果の説明・直近1か月の収支・メディアの依頼の返事）。画面の部品には依存しない。
 * お金の増減（強化・採用・売買）は economy.ts と roster.ts。
 */
import type { Snap } from './dayProcessor.ts';
import {
  BREEDING_SLOTS,
  DAYS_PER_MONTH,
  MEDICAL_FAC_MULT,
  MEDICAL_UPKEEP,
  NURSERY_FAC_MULT,
  REST_FAC_MULT,
  TRAINING_FAC_MULT,
  activeCapacity,
  type FacilityKey
} from './rules.ts';
import type { LedgerEntry, MediaOffer } from './state.ts';

/** 施設の効果の説明（lv は1〜5） */
export function facilityEffect(key: FacilityKey, lv: number): string {
  const i = lv - 1;
  switch (key) {
    case 'trainingLv':
      return `現役の練習効率 ×${TRAINING_FAC_MULT[i]}`;
    case 'nurseryLv':
      return `現役の枠 ${activeCapacity(lv)}体・幼年の育成効率 ×${NURSERY_FAC_MULT[i]}`;
    case 'restLv':
      return `休養の回復 ×${REST_FAC_MULT[i]}`;
    case 'medicalLv':
      return `治療日数 ×${MEDICAL_FAC_MULT[i]}・維持費 月${MEDICAL_UPKEEP[i]} MIL`;
    case 'breedingSlotLv':
      return `繁殖牧場の枠 ${BREEDING_SLOTS[i]}体`;
  }
}

/** 直近1か月の収入・支出（支出は負の数）・差し引き */
export function recentBalance(ledger: readonly LedgerEntry[], today: number): { income: number; expense: number; net: number } {
  const recent = ledger.filter((l) => today - l.day < DAYS_PER_MONTH);
  const income = recent.filter((l) => l.amount > 0).reduce((a, l) => a + l.amount, 0);
  const expense = recent.filter((l) => l.amount < 0).reduce((a, l) => a + l.amount, 0);
  return { income, expense, net: income + expense };
}

/** その依頼を受けているか（次の行動が、その依頼の出演になっているか） */
export function isMediaAccepted(s: Snap, offer: MediaOffer): boolean {
  const plan = s.progress.plans[offer.monsterId];
  return plan?.kind === 'media' && plan.mediaId === offer.id;
}

export function acceptMediaOffer(s: Snap, offer: MediaOffer): Snap {
  return { ...s, progress: { ...s.progress, plans: { ...s.progress.plans, [offer.monsterId]: { kind: 'media', mediaId: offer.id } } } };
}

export function declineMediaOffer(s: Snap, offerId: string): Snap {
  return { ...s, progress: { ...s.progress, mediaOffers: s.progress.mediaOffers.filter((x) => x.id !== offerId) } };
}
