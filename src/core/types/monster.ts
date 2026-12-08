import type { MonsterAppearanceSnapshot } from './appearance.ts';

export type StatTuple8 = [number, number, number, number, number, number, number, number];
export type GrowthParams5 = [number, number, number, number, number];

export type LifeStage = 0 | 1 | 2; // 0:幼年, 1:現役, 2:引退繁殖
export type Constitution = 0 | 1 | 2 | 3 | 4; // 0:非常虚弱 〜 4:非常健康
export type GrowthType = 0 | 1 | 2 | 3; // 0:早熟, 1:普通, 2:晩成, 3:持続

/** ドメイン内部の完全な個体エンティティ（隠しパラメータを含む） */
export interface MonsterEntity {
  monsterId: string;
  worldId: string;
  centerId: string;
  originCenterId: string;
  name: string;
  sex: 0 | 1;
  lifeStage: LifeStage;
  speciesId: string;
  attrId: number;
  lineageId: number;
  sireId: string | null;
  damId: string | null;
  generation: number;
  birthDay: number;
  birthUtcMs: number;
  appearance: MonsterAppearanceSnapshot;
  /** 内部隠しパラメータ：UIへ直接公開しない */
  potentialStats: StatTuple8;
  currentStats: StatTuple8;
  growthType: GrowthType;
  /** 内部隠しパラメータ：[P, L, E, D, decayRate] */
  growthParams: GrowthParams5;
  /** 内部隠しパラメータ：1〜5 */
  stability: 1 | 2 | 3 | 4 | 5;
  constitution: Constitution;
  /** 内部隠しパラメータ：生命寿命（日） */
  lifespanDays: number;
  fatigue: number;
  injurySeverity: 0 | 1 | 2 | 3 | 4;
  injuryDaysLeft: number;
  untrainedStreak: number;
  /** 符号なし32bit因子マスク */
  factorMask32: number;
  skillIds: number[];
  equippedSkillIds: number[];
  lastBredDay: number | null;
  bestStrengthPt: number;
  offspringPtSum: number;
  offspringRacedCnt: number;
  totalPrizeMil: number;
}

/** 5代血統走査・直系配合禁止判定用の共通ノード（生存・アーカイブ透過） */
export interface PedigreeNode {
  monsterId: string;
  sireId: string | null;
  damId: string | null;
  speciesId: string;
  attrId: number;
  lineageId: number;
  /** Float32精度保持（アーカイブ移行後も遺伝計算完全一致） */
  potentialStats: Float32Array;
  growthParams: Float32Array;
  stability: 1 | 2 | 3 | 4 | 5;
  factorMask32: number;
  isArchived: boolean;
}

/** UI層へ渡す安全な表示専用DTO（真の潜在能力・正確解放上限・安定度・寿命・成長内部数値を除外） */
export interface MonsterPublicViewDTO {
  monsterId: string;
  name: string;
  sex: 0 | 1;
  lifeStage: LifeStage;
  speciesId: string;
  attrId: number;
  lineageId: number;
  generation: number;
  birthDay: number;
  appearance: MonsterAppearanceSnapshot;
  currentStats: StatTuple8;
  constitution: Constitution;
  fatigue: number;
  injurySeverity: 0 | 1 | 2 | 3 | 4;
  injuryDaysLeft: number;
  untrainedStreak: number;
  factorMask32: number;
  bestStrengthPt: number;
  totalPrizeMil: number;
}

export function toMonsterPublicView(m: MonsterEntity): MonsterPublicViewDTO {
  return {
    monsterId: m.monsterId,
    name: m.name,
    sex: m.sex,
    lifeStage: m.lifeStage,
    speciesId: m.speciesId,
    attrId: m.attrId,
    lineageId: m.lineageId,
    generation: m.generation,
    birthDay: m.birthDay,
    appearance: m.appearance,
    currentStats: [...m.currentStats] as StatTuple8,
    constitution: m.constitution,
    fatigue: m.fatigue,
    injurySeverity: m.injurySeverity,
    injuryDaysLeft: m.injuryDaysLeft,
    untrainedStreak: m.untrainedStreak,
    factorMask32: m.factorMask32 >>> 0,
    bestStrengthPt: m.bestStrengthPt,
    totalPrizeMil: m.totalPrizeMil
  };
}
