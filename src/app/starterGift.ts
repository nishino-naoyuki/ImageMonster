/**
 * ゲーム開始イベント（DEC-20261212-19）：引退するベテランから現役モンスターを1体譲ってもらう。
 * 1年目は写真誕生の幼年が1歳になるまで大会に出られずやることがないため、開始直後に現役を1体用意する。
 * 【仮決め】年齢は数え年1歳（前の年の3月生まれ）、能力は潜在の半分ほどまで育った状態。外見・種族は写真誕生と同じ生成器で作る。
 * 進行データに starterGiven が無く、現役がいない1年目の箱庭で1回だけ起きる。
 */
import type { Snap } from '../core/game/dayProcessor.ts';
import { emptyCareer } from '../core/game/economy.ts';
import { suggestMonsterName } from '../core/game/names.ts';
import { DAYS_PER_YEAR } from '../core/game/rules.ts';
import { BIRTH_DAY_IN_YEAR } from '../core/game/breedingCycle.ts';
import { autoEquip, INITIAL_SKILL_IDS } from '../core/game/skills.ts';
import { hashSeed } from '../core/game/tournament.ts';
import { sha256Hex } from '../core/photo/hashUtils.ts';
import { analyzeRgbaPixels } from '../core/photo/photoAnalyzerCore.ts';
import type { PhotoMonsterMasters } from '../core/photo/photoMonsterGenerator.ts';
import type { MonsterEntity, StatTuple8 } from '../core/types/monster.ts';
import { createPhotoBirthCandidate } from '../core/game/photoBirth.ts';

const GIVERS = ['山中 源蔵', '大河原 トメ', '鷹野 修', '白石 ハル'];

export function needsStarterGift(s: Snap): boolean {
  if (s.progress.starterGiven) return false;
  return !s.monsters.some((m) => m.lifeStage === 1) && s.meta.currentDay < DAYS_PER_YEAR;
}

export function grantStarterGift(s: Snap, masters: PhotoMonsterMasters): { snapshot: Snap; lines: string[] } {
  if (!needsStarterGift(s)) {
    return { snapshot: s.progress.starterGiven ? s : { ...s, progress: { ...s.progress, starterGiven: true } }, lines: [] };
  }
  const seed = hashSeed(s.meta.worldId, 'starter');
  const r = seed & 0xff;
  const g = (seed >>> 8) & 0xff;
  const b = (seed >>> 16) & 0xff;
  const w = 8;
  const rgba = new Uint8Array(w * w * 4);
  for (let i = 0; i < w * w; i++) rgba.set([r, g, b, 255], i * 4);
  const { color, impression } = analyzeRgbaPixels(rgba, w, w);
  const analysis = { photoHashHex: sha256Hex(new TextEncoder().encode(`starter:${s.meta.worldId}`)), byteLength: rgba.length, color, impression };
  const cand = createPhotoBirthCandidate({ analysis, snapshot: s, masters, birthUtcMs: Date.now(), provisionalName: suggestMonsterName(seed) });
  const today = s.meta.currentDay;
  // 数え年1歳（DEC-20261213-01）：前の年の3月最終週に生まれた子とする
  const birthDay = Math.floor(today / DAYS_PER_YEAR) * DAYS_PER_YEAR - DAYS_PER_YEAR + BIRTH_DAY_IN_YEAR;
  const ageDays = today - birthDay;
  const cur = cand.monster.potentialStats.map((p) => Math.round(p * 0.5 * 100) / 100) as StatTuple8;
  const skillIds = [...INITIAL_SKILL_IDS, 100 + cand.monster.attrId * 10 + 1];
  const monster: MonsterEntity = {
    ...cand.monster,
    lifeStage: 1,
    birthDay,
    lifespanDays: Math.max(cand.monster.lifespanDays, ageDays + DAYS_PER_YEAR * 4),
    currentStats: cur,
    skillIds,
    equippedSkillIds: autoEquip(skillIds, [])
  };
  const giver = GIVERS[seed % GIVERS.length]!;
  const speciesName = masters.species.find((x) => x.id === monster.speciesId)?.name ?? '';
  const next: Snap = {
    ...s,
    monsters: [...s.monsters, monster],
    pedigreeAncestors: [...(s.pedigreeAncestors ?? []), ...cand.ancestors],
    progress: { ...s.progress, starterGiven: true, starterGift: { monsterId: monster.monsterId, giver }, careers: { ...s.progress.careers, [monster.monsterId]: emptyCareer() } }
  };
  return {
    snapshot: next,
    lines: [
      `引退するベテラントレーナーの ${giver} さんが訪ねてきました。`,
      `「この子を頼むよ」— 現役モンスター「${monster.name}」（${speciesName}・1歳）を譲ってもらいました！`,
      'さっそく大会にエントリーできます。「育成」で鍛えて、「大会」でエントリーしましょう。'
    ]
  };
}
