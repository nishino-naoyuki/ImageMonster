import Dexie, { type Table } from 'dexie';
import type { WorldMetaRecord } from '../../core/ports/authorities.ts';
import type { PedigreeEntry } from '../../core/genetics/pedigreeService.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import type {
  FacilityRecord,
  StaffRecord,
  TrainingCenterRecord
} from '../../core/types/world.ts';

export interface MonsterArchiveRecord {
  monsterId: string;
  worldId: string;
  name: string;
  sex: 0 | 1;
  speciesId: string;
  attrId: number;
  lineageId: number;
  sireId: string | null;
  damId: string | null;
  generation: number;
  birthDay: number;
  deathDay: number;
  /** Float32Array(8) 精度保持（遺伝計算劣化防止） */
  potentialStatsF32: Float32Array;
  /** Float32Array(5) 精度保持 */
  growthParamsF32: Float32Array;
  stability: 1 | 2 | 3 | 4 | 5;
  constitution: 0 | 1 | 2 | 3 | 4;
  factorMask32: number;
  careerSummary: {
    totalPrizeMil: number;
    bestStrengthPt: number;
  };
}

export interface SaveBackupRecord {
  backupId: string;
  worldId: string;
  day: number;
  createdAt: number;
  checksum: string;
  payloadJson: string;
}

/** 擬似血統の祖先（写真誕生個体の5代血統）。2026-12-12 追加（DB v3） */
export interface PedigreeAncestorRecord extends PedigreeEntry {
  worldId: string;
}

/** S05〜S11 の進行データ（CPU箱庭・成績・収支など）を JSON 文字列で1件持つ。2026-12-12 追加（DB v4） */
export interface GameProgressRecord {
  worldId: string;
  json: string;
}

export class ImamonDatabase extends Dexie {
  p_worlds!: Table<WorldMetaRecord, string>;
  p_training_centers!: Table<TrainingCenterRecord, string>;
  p_facilities!: Table<FacilityRecord, string>;
  p_staff!: Table<StaffRecord, string>;
  p_monsters!: Table<MonsterEntity, string>;
  a_monster_archives!: Table<MonsterArchiveRecord, string>;
  l_save_backups!: Table<SaveBackupRecord, string>;
  p_pedigree_ancestors!: Table<PedigreeAncestorRecord, string>;
  p_game_progress!: Table<GameProgressRecord, string>;

  constructor(dbName = 'imamon_local_db') {
    super(dbName);
    this.version(1).stores({
      p_worlds: 'worldId, updatedAt',
      p_monsters: 'monsterId, worldId, [worldId+centerId+lifeStage], [worldId+lifeStage], sireId, damId',
      a_monster_archives: 'monsterId, worldId, [worldId+sireId], [worldId+damId]',
      l_save_backups: 'backupId, worldId, createdAt'
    });
    this.version(2).stores({
      p_worlds: 'worldId, updatedAt',
      p_training_centers: 'centerId, worldId, [worldId+isPlayer]',
      p_facilities: 'centerId, worldId',
      p_staff: 'staffId, worldId, centerId',
      p_monsters: 'monsterId, worldId, [worldId+centerId+lifeStage], [worldId+lifeStage], sireId, damId',
      a_monster_archives: 'monsterId, worldId, [worldId+sireId], [worldId+damId]',
      l_save_backups: 'backupId, worldId, createdAt'
    });
    this.version(3).stores({
      p_pedigree_ancestors: 'monsterId, worldId'
    });
    this.version(4).stores({
      p_game_progress: 'worldId'
    });
  }
}

export const imamonDb = new ImamonDatabase();
