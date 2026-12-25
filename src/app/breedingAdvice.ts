/**
 * 交配画面で牧場長が話す内容を、選んだ父母と牧場の状態から決める（画面の部品には依存しない）。
 * 話しかたの詳しさは directorBreedingAdvice.ts（配合助言ランク）。
 */
import { breedingSeasonNote } from '../core/game/breedingCycle.ts';
import { activeDirector, type Snap } from '../core/game/dayProcessor.ts';
import { fmtMil } from '../core/game/monsterView.ts';
import { JUVENILE_MAX } from '../core/game/rules.ts';
import type { BreedingPairPreview } from '../core/genetics/breedingService.ts';
import type { MonsterEntity } from '../core/types/monster.ts';
import { juvenileSlotsUsed, type SireOption } from './breeding.ts';
import { adviceRankOf, judgePair, pairAdviceLines, recommendLines, type PartnerCandidate } from './directorBreedingAdvice.ts';

type DamOption = { monster: MonsterEntity; note: string | null };

/** 今この組み合わせで種付けできない理由（季節・父母の事情・幼年枠・所持金） */
export function pairBlockers(s: Snap, sire: SireOption, damNote: string | null): string[] {
  return [
    breedingSeasonNote(s.meta.currentDay),
    sire.note ? `父：${sire.note}` : null,
    damNote ? `母：${damNote}` : null,
    juvenileSlotsUsed(s) >= JUVENILE_MAX ? `幼年枠がいっぱいです（出産待ちを含めて${JUVENILE_MAX}体まで）` : null,
    sire.fee > s.meta.playerMil ? `お金が足りません（配合料 ${fmtMil(sire.fee)}・所持金 ${fmtMil(s.meta.playerMil)}）` : null
  ].filter((x): x is string => !!x);
}

/**
 * 牧場長のアドバイス（2026-12-20 ユーザー指示：配合助言ランクで詳しさが変わる）。
 * 両親がそろえば組み合わせの評価、片親だけなら S ランクが相手を推薦する。配合できない理由もここで言う（warn）
 */
export function breedingAdvice(params: {
  snapshot: Snap;
  sires: SireOption[];
  dams: DamOption[];
  sire: SireOption | undefined;
  dam: DamOption | undefined;
  preview: BreedingPairPreview | null;
}): { text: string; warn: boolean }[] {
  const { snapshot: s, sires, dams, sire, dam } = params;
  const rank = adviceRankOf(activeDirector(s.staff));
  if (sire && dam) {
    const j = judgePair(params.preview, sire.monster, dam.monster, pairBlockers(s, sire, dam.note));
    return pairAdviceLines(rank, j).map((text, i) => ({ text, warn: j.breedable === false && i > 0 }));
  }
  if (sire || dam) {
    // 片親だけ：相手の候補（今選べて配合できる相手）。能力・健康・総合の評価は既存の判定に無いので未判定
    const cands: PartnerCandidate[] = sire
      ? dams.filter((x) => !x.note).map((x) => ({ id: x.monster.monsterId, name: x.monster.name, ability: null, health: null, overall: null }))
      : sires.filter((x) => !x.note && x.fee <= s.meta.playerMil).map((x) => ({ id: x.key, name: x.monster.name, ability: null, health: null, overall: null }));
    const lines = recommendLines(rank, cands);
    return (lines.length > 0 ? lines : [sire ? '母を選んでください。' : '父を選んでください。']).map((text) => ({ text, warn: false }));
  }
  return [{ text: '父と母を選んでください。', warn: false }];
}
