import Dexie, { type Table } from 'dexie';
import type { WorldMetaRecord } from '../../core/ports/authorities.ts';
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

export class ImamonDatabase extends Dexie {
  p_worlds!: Table<WorldMetaRecord, string>;
  p_training_centers!: Table<TrainingCenterRecord, string>;
  p_facilities!: Table<FacilityRecord, string>;
  p_staff!: Table<StaffRecord, string>;
  p_monsters!: Table<MonsterEntity, string>;
  a_monster_archives!: Table<MonsterArchiveRecord, string>;
  l_save_backups!: Table<SaveBackupRecord, string>;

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
  }
}

export const imamonDb = new ImamonDatabase();
