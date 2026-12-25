import { dexOf, dexPhotoBoost } from './dex.ts';
import { AMULET_PHOTO_CAP_ADD, applyAmuletToPotential, usableAmulet, type AmuletGrade } from './rival.ts';
import { INITIAL_SKILL_IDS, autoEquip, photoSkillFor } from './skills.ts';
import { generateSyntheticPedigree } from '../genetics/syntheticPedigree.ts';
import type { PedigreeEntry } from '../genetics/pedigreeService.ts';
import { digestToSeed32, hexToBytes } from '../photo/hashUtils.ts';
import type { PhotoAnalysisResult } from '../photo/photoAnalyzerCore.ts';
import {
  generateMonsterFromPhoto,
  PHOTO_POT_CAP,
  type PhotoGenerationOptions,
  type PhotoMonsterMasters
} from '../photo/photoMonsterGenerator.ts';
import type { Constitution, MonsterEntity } from '../types/monster.ts';
import type { WorldSnapshot } from '../types/world.ts';

/**
 * S04 写真誕生の決まり（2026-12-12）。保存はしない（保存まで行うのは app/photoBirth.ts の registerPhotoBirth）。
 * 既存の生成ロジック（generateMonsterFromPhoto / generateSyntheticPedigree）を本編の設定で組み合わせ、
 * 幼年枠へ登録する。ゲームルールの数値は追加しない。
 *
 * 本編の写真誕生ルール（docs/HANDOVER_2026-12-09.md §3、DEC-20261211-04 / -18）
 * - 7属性のみ（無属性は出ない）
 * - 1/256 でプロト
 * - 顔パーツのずれ幅は standard、パーツ選出は種族適合（compatible）
 * - 擬似5代血統を自動で付ける
 */

export const MAIN_PHOTO_BIRTH_OPTIONS: Readonly<PhotoGenerationOptions> = Object.freeze({
  allowNeutralAttribute: false,
  enableProto1In256: true,
  partSelectionMode: 'compatible',
  enableAppearanceJitter: true,
  deviationPreset: 'standard'
});

/** 幼年（1歳未満）の同時育成は最大3体（正本 v0.172 §1.48 確定） */
export const JUVENILE_SLOT_MAX = 3;

/**
 * 写真の子の能力の上限（能力ごと）。雇っている牧場長の総合ランクで上がる【仮決め DEC-20261218-03】。
 * E 700（B+）から1ランクごとに +10、S で 750（A の入口）。極端には上げない（ユーザーの指示「牧場長がSだと上限がAになる程度」）
 */
export const PHOTO_POT_CAP_BY_DIRECTOR_RANK = [700, 710, 720, 730, 740, 750] as const;

export function photoPotCapOf(snapshot: WorldSnapshot): number {
  const director = snapshot.staff.find((s) => s.role === 2 && s.status === 1);
  return PHOTO_POT_CAP_BY_DIRECTOR_RANK[director?.overallRank ?? 0] ?? PHOTO_POT_CAP_BY_DIRECTOR_RANK[0];
}

/**
 * レア誕生か。写真誕生で出る希少種はプロトだけ（1/256、DEC-20261211-18）。
 * ほかの希少種（ドラゴン・グリフォン等6種）は特殊配合限定で写真誕生では出ない（06 §1.1 ⑤）。
 * 種族マスターの isRare も見ておくので、将来写真誕生で出る希少種が増えても派手な演出になる。
 */
export function isRareBirth(candidate: PhotoBirthCandidate, species: { id: string; isRare: boolean }[]): boolean {
  return candidate.isProto || (species.find((x) => x.id === candidate.monster.speciesId)?.isRare ?? false);
}

/** 名前の最大文字数【仮決め】（仕様未決。モック S04 の注記「文字数・使える文字は未決」） */
export const MONSTER_NAME_MAX = 10;

/** 体質の表示名（0:非常虚弱〜4:非常健康、正本 §1.13） */
export const CONSTITUTION_LABEL: Record<Constitution, string> = {
  0: '非常虚弱',
  1: '虚弱',
  2: '普通',
  3: '健康',
  4: '非常健康'
};

export function countJuveniles(snapshot: WorldSnapshot): number {
  return snapshot.monsters.filter(
    (m) => m.lifeStage === 0 && m.centerId === snapshot.playerCenter.centerId
  ).length;
}

export function hasFreeJuvenileSlot(snapshot: WorldSnapshot): boolean {
  return countJuveniles(snapshot) < JUVENILE_SLOT_MAX;
}

/** 名前の検証。問題なければ null、あればメッセージ */
export function validateMonsterName(raw: string): string | null {
  const name = raw.trim();
  if (!name) return '名前を入れてください';
  if ([...name].length > MONSTER_NAME_MAX) return `名前は${MONSTER_NAME_MAX}文字までです`;
  return null;
}

export interface PhotoBirthCandidate {
  /** 登録前の個体（name は仮。登録時に確定名へ差し替える） */
  monster: MonsterEntity;
  /** 擬似5代血統（プレビュー用。登録時に確定名で作り直す） */
  ancestors: PedigreeEntry[];
  /** 擬似血統の乱数シード（登録時に同じ血統を作り直すため） */
  pedigreeSeed: number;
  /** 1/256 プロトが出たか（演出用） */
  isProto: boolean;
}

function makeMonsterId(worldId: string, birthUtcMs: number): string {
  const rand = Math.floor(Math.random() * 0x7fffffff).toString(36);
  return `m-${worldId}-${Math.trunc(birthUtcMs).toString(36)}-${rand}`;
}

function buildPedigree(founder: MonsterEntity, masters: PhotoMonsterMasters, seed: number) {
  return generateSyntheticPedigree({
    founder,
    speciesList: masters.species,
    seed,
    inbreeding: 'none'
  });
}

/**
 * 写真の解析結果から、登録前の誕生候補を作る（保存はしない）。
 * 同じ写真なら外見・種族・属性は同じになり、能力などの個体差は誕生時刻と個体IDで変わる（正本 §3）。
 */
export function createPhotoBirthCandidate(params: {
  analysis: PhotoAnalysisResult;
  snapshot: WorldSnapshot;
  masters: PhotoMonsterMasters;
  /** 仮の名前（省略時は種族名） */
  provisionalName?: string;
  birthUtcMs?: number;
  monsterId?: string;
  /** 開発確認用：プロト（レア）誕生を強制する。本編では使わない */
  forceProto?: boolean;
  /** 図鑑の報酬（プレイヤーの写真誕生のときだけ渡す。イベントで迎える子・譲渡には使わない、DEC-20261218-02） */
  dexBoost?: { rareRate: number; factorBonusBySpecies: Record<string, number> };
  /** 写真の子の能力の上限（プレイヤーの写真誕生のときだけ。photoPotCapOf で求める、DEC-20261218-03） */
  photoPotCap?: number;
  /** 写真技を持たせる（プレイヤーの写真誕生のときだけ、DEC-20261218-04） */
  withPhotoSkill?: boolean;
  /** 能力アップお守り（docs/design/27 §5）：潜在の上限を上げ、潜在能力に掛ける。お守りを減らすのは呼ぶ側 */
  amulet?: AmuletGrade | null;
}): PhotoBirthCandidate {
  const { analysis, snapshot, masters } = params;
  const amulet = params.amulet ?? null;
  const potCap = amulet ? (params.photoPotCap ?? PHOTO_POT_CAP) + AMULET_PHOTO_CAP_ADD[amulet] : params.photoPotCap;
  const birthUtcMs = params.birthUtcMs ?? Date.now();
  const monsterId = params.monsterId ?? makeMonsterId(snapshot.meta.worldId, birthUtcMs);

  const { monster, trace } = generateMonsterFromPhoto({
    analysis,
    context: {
      worldId: snapshot.meta.worldId,
      centerId: snapshot.playerCenter.centerId,
      monsterId,
      name: params.provisionalName ?? '',
      birthDay: snapshot.meta.currentDay,
      birthUtcMs
    },
    masters,
    options: {
      ...MAIN_PHOTO_BIRTH_OPTIONS,
      ...(params.forceProto ? { forceProto: true } : {}),
      ...(potCap ? { photoPotCap: potCap } : {}),
      ...(params.dexBoost ? { rareRate: params.dexBoost.rareRate, factorBonusBySpecies: params.dexBoost.factorBonusBySpecies } : {})
    }
  });

  const photoSkill = params.withPhotoSkill ? photoSkillFor(monster.attrId) : undefined;
  const skillIds = photoSkill ? [...INITIAL_SKILL_IDS, photoSkill.id] : monster.skillIds;
  const named: MonsterEntity = {
    ...monster,
    // お守りは、ほかの計算をすべて終えたあとに掛ける（docs/design/27 §5-1）
    ...(amulet ? { potentialStats: applyAmuletToPotential(monster.potentialStats, amulet, potCap ?? PHOTO_POT_CAP) } : {}),
    skillIds,
    equippedSkillIds: photoSkill ? autoEquip(skillIds, []) : monster.equippedSkillIds,
    name:
      params.provisionalName ??
      masters.species.find((s) => s.id === monster.speciesId)?.name ??
      monster.speciesId
  };

  const pedigreeSeed =
    (digestToSeed32(hexToBytes(analysis.photoHashHex), 0) ^ (Math.trunc(birthUtcMs) >>> 0)) >>> 0;
  const syn = buildPedigree(named, masters, pedigreeSeed);

  return {
    monster: syn.founder,
    ancestors: syn.ancestors,
    pedigreeSeed,
    isProto: trace.isProtoTriggered
  };
}

/**
 * プレイヤーの写真誕生（S04）の候補を、今の牧場の状態から作る。
 * 図鑑の報酬（A 水準の割合と、7属性そろった種族の因子ボーナス、DEC-20261218-02）・牧場長のランクによる上限・写真技・お守りを、ここでまとめて反映する。
 * 持っていないお守りは使わない（usableAmulet）。
 */
export function createPlayerPhotoBirth(params: { analysis: PhotoAnalysisResult; snapshot: WorldSnapshot; masters: PhotoMonsterMasters; forceProto?: boolean; amulet?: AmuletGrade | null }): PhotoBirthCandidate {
  const { snapshot, masters } = params;
  const dexBoost = snapshot.progress ? dexPhotoBoost(dexOf(snapshot.progress), masters.species.map((sp) => sp.id)) : undefined;
  return createPhotoBirthCandidate({
    analysis: params.analysis,
    snapshot,
    masters,
    ...(params.forceProto ? { forceProto: true } : {}),
    ...(dexBoost ? { dexBoost } : {}),
    photoPotCap: photoPotCapOf(snapshot),
    withPhotoSkill: true,
    amulet: usableAmulet(snapshot.progress, params.amulet ?? null)
  });
}

/**
 * 誕生候補に名前を付けて幼年枠に登録する（保存はしない）。日付は進めない・費用はかからない【仮決め】。
 */
export function addPhotoBirth(params: {
  snapshot: WorldSnapshot;
  candidate: PhotoBirthCandidate;
  name: string;
  masters: PhotoMonsterMasters;
}): WorldSnapshot {
  const { snapshot, candidate, masters } = params;
  const err = validateMonsterName(params.name);
  if (err) throw new Error(err);
  if (!hasFreeJuvenileSlot(snapshot)) {
    throw new Error(`幼年枠がいっぱいです（${JUVENILE_SLOT_MAX}体まで）`);
  }
  if (snapshot.monsters.some((m) => m.monsterId === candidate.monster.monsterId)) {
    throw new Error('このモンスターはすでに登録されています');
  }

  const name = params.name.trim();
  // 確定名で擬似血統を作り直す（同じシードなので血統の中身は同じで、祖先の呼び名だけが変わる）
  const syn = buildPedigree({ ...candidate.monster, name }, masters, candidate.pedigreeSeed);
  const monster: MonsterEntity = { ...syn.founder, name, lifeStage: 0 };

  return {
    ...snapshot,
    monsters: [...snapshot.monsters, monster],
    pedigreeAncestors: [...(snapshot.pedigreeAncestors ?? []), ...syn.ancestors]
  };
}
