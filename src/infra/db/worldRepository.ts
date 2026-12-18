import { sha256Hex } from '../../core/photo/hashUtils.ts';
import type {
  IPedigreeResolver,
  IWorldRepository,
  WorldMetaRecord
} from '../../core/ports/authorities.ts';
import type { PedigreeEntry } from '../../core/genetics/pedigreeService.ts';
import type { GameProgress } from '../../core/game/state.ts';
import { GAME_START_DAY } from '../../core/game/breedingCycle.ts';
import { syncDex } from '../../core/game/dex.ts';
import { DIRECTOR_SALARY, INITIAL_STAFF_RANK, INITIAL_TRAINER_SCORE, TRAINER_SALARY } from '../../core/game/rules.ts';
import type { MonsterEntity, PedigreeNode } from '../../core/types/monster.ts';
import type {
  FacilityRecord,
  StaffRecord,
  TrainingCenterRecord,
  WorldSnapshot
} from '../../core/types/world.ts';
import { imamonDb, type ImamonDatabase, type MonsterArchiveRecord } from './imamonDb.ts';

const SCHEMA_VERSION = 2;
const RULE_VERSION = 'v0.172';
const MAX_BACKUPS_PER_WORLD = 2;

export interface LoadedWorldResult {
  snapshot: WorldSnapshot;
  recoveredFromBackup: boolean;
}

export interface ExportedWorldFile {
  format: 'imamon-world-backup';
  schemaVersion: number;
  ruleVersion: string;
  exportedAt: number;
  checksum: string;
  snapshot: WorldSnapshot;
}

function sortMonsters(monsters: readonly MonsterEntity[]): MonsterEntity[] {
  return [...monsters].sort((a, b) => a.monsterId.localeCompare(b.monsterId));
}

export function computeWorldChecksum(snapshot: WorldSnapshot): string {
  const canonical = {
    meta: {
      worldId: snapshot.meta.worldId,
      slotName: snapshot.meta.slotName,
      schemaVersion: snapshot.meta.schemaVersion,
      ruleVersion: snapshot.meta.ruleVersion,
      masterHash: snapshot.meta.masterHash,
      rngState: snapshot.meta.rngState >>> 0,
      currentDay: snapshot.meta.currentDay,
      dayPhase: snapshot.meta.dayPhase,
      lastTxId: snapshot.meta.lastTxId,
      playerMil: snapshot.meta.playerMil,
      rescueUsed: snapshot.meta.rescueUsed
    },
    playerCenter: snapshot.playerCenter,
    facilities: snapshot.facilities,
    staff: [...snapshot.staff].sort((a, b) => a.staffId.localeCompare(b.staffId)),
    monsters: sortMonsters(snapshot.monsters).map((m) => ({
      monsterId: m.monsterId,
      speciesId: m.speciesId,
      attrId: m.attrId,
      lineageId: m.lineageId,
      lifeStage: m.lifeStage,
      birthDay: m.birthDay,
      potentialStats: m.potentialStats,
      currentStats: m.currentStats,
      factorMask32: m.factorMask32 >>> 0
    })),
    // 擬似血統（2026-12-12 追加）。無いときはキー自体を入れず、旧セーブのチェックサムを変えない
    ...(snapshot.pedigreeAncestors && snapshot.pedigreeAncestors.length > 0
      ? {
          pedigreeAncestors: [...snapshot.pedigreeAncestors]
            .sort((a, b) => a.monsterId.localeCompare(b.monsterId))
            .map((a) => ({
              monsterId: a.monsterId,
              sireId: a.sireId,
              damId: a.damId,
              speciesId: a.speciesId,
              attrId: a.attrId,
              potentialStats: a.potentialStats,
              factorMask32: a.factorMask32 >>> 0
            }))
        }
      : {}),
    // 進行データ（2026-12-12 追加）。無いときはキーを入れない
    ...(snapshot.progress ? { progress: snapshot.progress } : {})
  };
  const bytes = new TextEncoder().encode(JSON.stringify(canonical));
  return sha256Hex(bytes);
}

/**
 * 新規箱庭（セーブスロット）を生成し、初期トレセン・Lv1施設・Cランクスタッフを永続化する。
 */
export async function createNewWorld(params: {
  db?: ImamonDatabase;
  slotName: string;
  centerName: string;
  /** プレイヤー名（S02-A）。省略時は保存しない */
  playerName?: string;
  areaId: string;
  districtName: string;
  seed?: number;
  masterHash?: string;
  /** 開始日（通算日）。省略時は1年目の4月1日 */
  startDay?: number;
}): Promise<WorldSnapshot> {
  const {
    db = imamonDb,
    slotName,
    centerName,
    playerName,
    areaId,
    districtName,
    seed = (Date.now() >>> 0) || 1234567,
    masterHash = 'v0.172-initial',
    startDay = GAME_START_DAY
  } = params;

  const worldId = `w-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  const centerId = `c-${worldId}-player`;

  const meta: WorldMetaRecord = {
    worldId,
    slotName: slotName.trim() || `${centerName}の箱庭`,
    schemaVersion: SCHEMA_VERSION,
    ruleVersion: RULE_VERSION,
    masterHash,
    rngState: seed >>> 0,
    currentDay: startDay,
    dayPhase: 2,
    lastTxId: `${worldId}:init`,
    playerMil: 150000, // 初期資金 150,000 MIL（§6.2）
    rescueUsed: false,
    checksum: '',
    updatedAt: Date.now()
  };

  const playerCenter: TrainingCenterRecord = {
    centerId,
    worldId,
    isPlayer: true,
    name: centerName.trim() || 'イマモントレセン',
    ...(playerName && playerName.trim() ? { ownerName: playerName.trim() } : {}),
    areaId,
    districtName,
    scaleType: 1,
    cpuTier: null,
    isFixedEnv: false
  };

  const facilities: FacilityRecord = {
    centerId,
    worldId,
    trainingLv: 1,
    nurseryLv: 1,
    restLv: 1,
    medicalLv: 1,
    breedingSlotLv: 1
  };

  const staff: StaffRecord[] = [
    {
      staffId: `st-${worldId}-trainer`,
      worldId,
      centerId,
      role: 1,
      status: 1,
      name: '専任トレーナー（初期E）',
      overallRank: INITIAL_STAFF_RANK,
      coachingScores: Array.from({ length: 9 }, () => INITIAL_TRAINER_SCORE),
      directorRanks: null,
      monthlySalary: TRAINER_SALARY[INITIAL_STAFF_RANK]
    },
    {
      staffId: `st-${worldId}-director`,
      worldId,
      centerId,
      role: 2,
      status: 1,
      name: '牧場長（初期E）',
      overallRank: INITIAL_STAFF_RANK,
      coachingScores: [],
      directorRanks: [INITIAL_STAFF_RANK, INITIAL_STAFF_RANK, INITIAL_STAFF_RANK],
      monthlySalary: DIRECTOR_SALARY[INITIAL_STAFF_RANK]
    }
  ];

  const snapshot: WorldSnapshot = {
    meta,
    playerCenter,
    facilities,
    staff,
    monsters: []
  };

  await saveWorldSnapshot(db, snapshot, true);
  return snapshot;
}

/**
 * 箱庭スナップショットを単一ReadWriteトランザクションで保存する（チェックサム付き・任意でバックアップ生成）。
 */
export async function saveWorldSnapshot(
  db: ImamonDatabase,
  snapshot: WorldSnapshot,
  createBackup = false
): Promise<WorldSnapshot> {
  // 図鑑：保存のたびに自牧場の新しい個体を登録する（誕生・出産・譲渡・購入のどの道でも漏れないように、DEC-20261218-02）
  // 節目の報酬で所持金が増えることがあるので、meta はこの後に作る
  const synced: WorldSnapshot = snapshot.progress
    ? syncDex(snapshot as WorldSnapshot & { progress: GameProgress }, { announce: Boolean(snapshot.progress.dex) })
    : snapshot;
  const updatedMeta: WorldMetaRecord = {
    ...synced.meta,
    schemaVersion: SCHEMA_VERSION,
    updatedAt: Date.now()
  };
  const nextSnapshot: WorldSnapshot = {
    ...synced,
    meta: updatedMeta
  };
  updatedMeta.checksum = computeWorldChecksum(nextSnapshot);

  await db.transaction(
    'rw',
    [
      db.p_worlds,
      db.p_training_centers,
      db.p_facilities,
      db.p_staff,
      db.p_monsters,
      db.p_pedigree_ancestors,
      db.p_game_progress,
      db.l_save_backups
    ],
    async () => {
      await db.p_worlds.put(updatedMeta);
      await db.p_training_centers.put(nextSnapshot.playerCenter);
      await db.p_facilities.put(nextSnapshot.facilities);

      await db.p_staff.where('worldId').equals(updatedMeta.worldId).delete();
      if (nextSnapshot.staff.length > 0) {
        await db.p_staff.bulkPut(nextSnapshot.staff);
      }

      await db.p_monsters.where('worldId').equals(updatedMeta.worldId).delete();
      if (nextSnapshot.monsters.length > 0) {
        await db.p_monsters.bulkPut(nextSnapshot.monsters);
      }

      await db.p_pedigree_ancestors.where('worldId').equals(updatedMeta.worldId).delete();
      const ancestors = nextSnapshot.pedigreeAncestors ?? [];
      if (ancestors.length > 0) {
        await db.p_pedigree_ancestors.bulkPut(
          ancestors.map((a) => ({ ...a, worldId: updatedMeta.worldId }))
        );
      }

      if (nextSnapshot.progress) {
        await db.p_game_progress.put({ worldId: updatedMeta.worldId, json: JSON.stringify(nextSnapshot.progress) });
      } else {
        await db.p_game_progress.delete(updatedMeta.worldId);
      }

      if (createBackup) {
        const backupId = `bk-${updatedMeta.worldId}-${updatedMeta.currentDay}-${Date.now()}`;
        await db.l_save_backups.put({
          backupId,
          worldId: updatedMeta.worldId,
          day: updatedMeta.currentDay,
          createdAt: Date.now(),
          checksum: updatedMeta.checksum,
          payloadJson: JSON.stringify(nextSnapshot)
        });

        const existing = await db.l_save_backups
          .where('worldId')
          .equals(updatedMeta.worldId)
          .sortBy('createdAt');
        if (existing.length > MAX_BACKUPS_PER_WORLD) {
          const toDelete = existing
            .slice(0, existing.length - MAX_BACKUPS_PER_WORLD)
            .map((b) => b.backupId);
          await db.l_save_backups.bulkDelete(toDelete);
        }
      }
    }
  );

  return nextSnapshot;
}

/**
 * 箱庭スナップショットを読み込む。チェックサム不整合を検知した場合は l_save_backups から自動復旧する（TST-I03）。
 */
export async function loadWorldSnapshot(
  db: ImamonDatabase,
  worldId: string
): Promise<LoadedWorldResult | null> {
  const meta = await db.p_worlds.get(worldId);
  if (!meta) return null;

  const [centers, facilitiesList, staff, monsters, ancestorRecords, progressRecord] = await Promise.all([
    db.p_training_centers.where('worldId').equals(worldId).toArray(),
    db.p_facilities.where('worldId').equals(worldId).toArray(),
    db.p_staff.where('worldId').equals(worldId).toArray(),
    db.p_monsters.where('worldId').equals(worldId).toArray(),
    db.p_pedigree_ancestors.where('worldId').equals(worldId).toArray(),
    db.p_game_progress.get(worldId)
  ]);
  let progress: GameProgress | undefined;
  try {
    progress = progressRecord ? (JSON.parse(progressRecord.json) as GameProgress) : undefined;
  } catch {
    progress = undefined;
  }
  const pedigreeAncestors: PedigreeEntry[] = ancestorRecords.map(({ worldId: _w, ...rest }) => rest);

  const playerCenter = centers.find((c) => c.isPlayer) ?? centers[0];
  const facilities = facilitiesList[0];

  if (playerCenter && facilities) {
    const candidate: WorldSnapshot = {
      meta,
      playerCenter,
      facilities,
      staff,
      monsters: sortMonsters(monsters),
      ...(pedigreeAncestors.length > 0 ? { pedigreeAncestors } : {}),
      ...(progress ? { progress } : {})
    };
    const expected = computeWorldChecksum(candidate);
    if (expected === meta.checksum) {
      return { snapshot: candidate, recoveredFromBackup: false };
    }
  }

  // チェックサム不整合・欠損検知 → l_save_backups から最新正常スナップショットを復旧
  const backups = await db.l_save_backups.where('worldId').equals(worldId).sortBy('createdAt');
  for (let i = backups.length - 1; i >= 0; i--) {
    const bk = backups[i]!;
    try {
      const parsed = JSON.parse(bk.payloadJson) as WorldSnapshot;
      const expected = computeWorldChecksum(parsed);
      if (expected === bk.checksum) {
        const restored = await saveWorldSnapshot(db, parsed, false);
        return { snapshot: restored, recoveredFromBackup: true };
      }
    } catch {
      // 壊れたバックアップはスキップして前世代を試行
    }
  }

  throw new Error(`セーブデータ（${worldId}）の整合性検証に失敗し、復旧可能なバックアップもありません。`);
}

export async function listWorldSummaries(db: ImamonDatabase = imamonDb): Promise<WorldMetaRecord[]> {
  const list = await db.p_worlds.orderBy('updatedAt').reverse().toArray();
  return list;
}

export async function deleteWorld(db: ImamonDatabase, worldId: string): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.p_worlds,
      db.p_training_centers,
      db.p_facilities,
      db.p_staff,
      db.p_monsters,
      db.p_pedigree_ancestors,
      db.p_game_progress,
      db.a_monster_archives,
      db.l_save_backups
    ],
    async () => {
      await db.p_worlds.delete(worldId);
      await db.p_training_centers.where('worldId').equals(worldId).delete();
      await db.p_facilities.where('worldId').equals(worldId).delete();
      await db.p_staff.where('worldId').equals(worldId).delete();
      await db.p_monsters.where('worldId').equals(worldId).delete();
      await db.p_pedigree_ancestors.where('worldId').equals(worldId).delete();
      await db.p_game_progress.delete(worldId);
      await db.a_monster_archives.where('worldId').equals(worldId).delete();
      await db.l_save_backups.where('worldId').equals(worldId).delete();
    }
  );
}

export async function exportWorldBackupJson(db: ImamonDatabase, worldId: string): Promise<string> {
  const loaded = await loadWorldSnapshot(db, worldId);
  if (!loaded) throw new Error(`World not found: ${worldId}`);
  const payload: ExportedWorldFile = {
    format: 'imamon-world-backup',
    schemaVersion: SCHEMA_VERSION,
    ruleVersion: RULE_VERSION,
    exportedAt: Date.now(),
    checksum: computeWorldChecksum(loaded.snapshot),
    snapshot: loaded.snapshot
  };
  return JSON.stringify(payload, null, 2);
}

export async function importWorldBackupJson(
  db: ImamonDatabase,
  jsonText: string,
  asNewSlot = true
): Promise<WorldSnapshot> {
  const parsed = JSON.parse(jsonText) as ExportedWorldFile;
  if (parsed.format !== 'imamon-world-backup' || !parsed.snapshot?.meta) {
    throw new Error('IMAMON バックアップJSONの形式が正しくありません');
  }
  const expected = computeWorldChecksum(parsed.snapshot);
  if (expected !== parsed.checksum) {
    throw new Error('バックアップJSONのチェックサムが一致しません（ファイルが破損しています）');
  }

  if (!asNewSlot) {
    return saveWorldSnapshot(db, parsed.snapshot, true);
  }

  const newWorldId = `w-imp-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5).toString(36)}`;
  const newCenterId = `c-${newWorldId}-player`;
  const cloned: WorldSnapshot = {
    meta: {
      ...parsed.snapshot.meta,
      worldId: newWorldId,
      slotName: `${parsed.snapshot.meta.slotName} (復元)`,
      lastTxId: `${newWorldId}:day:${parsed.snapshot.meta.currentDay}`
    },
    playerCenter: {
      ...parsed.snapshot.playerCenter,
      worldId: newWorldId,
      centerId: newCenterId
    },
    facilities: {
      ...parsed.snapshot.facilities,
      worldId: newWorldId,
      centerId: newCenterId
    },
    staff: parsed.snapshot.staff.map((s) => ({
      ...s,
      worldId: newWorldId,
      centerId: s.centerId ? newCenterId : null
    })),
    monsters: parsed.snapshot.monsters.map((m) => ({
      ...m,
      worldId: newWorldId,
      centerId: newCenterId
    })),
    ...(parsed.snapshot.pedigreeAncestors && parsed.snapshot.pedigreeAncestors.length > 0
      ? { pedigreeAncestors: parsed.snapshot.pedigreeAncestors }
      : {}),
    ...(parsed.snapshot.progress ? { progress: parsed.snapshot.progress } : {})
  };

  return saveWorldSnapshot(db, cloned, true);
}

/** 6権威ポートIF（IWorldRepository）のDexieローカル実装 */
export class DexieWorldRepository implements IWorldRepository {
  constructor(private readonly db: ImamonDatabase = imamonDb) {}

  async loadWorldMeta(worldId: string): Promise<WorldMetaRecord | null> {
    return (await this.db.p_worlds.get(worldId)) ?? null;
  }

  async saveWorldMeta(meta: WorldMetaRecord): Promise<void> {
    await this.db.p_worlds.put(meta);
  }

  async listAliveMonsters(worldId: string): Promise<MonsterEntity[]> {
    return this.db.p_monsters.where('worldId').equals(worldId).toArray();
  }

  async archiveMonster(worldId: string, monster: MonsterEntity, deathDay: number): Promise<void> {
    const archive: MonsterArchiveRecord = {
      monsterId: monster.monsterId,
      worldId,
      name: monster.name,
      sex: monster.sex,
      speciesId: monster.speciesId,
      attrId: monster.attrId,
      lineageId: monster.lineageId,
      sireId: monster.sireId,
      damId: monster.damId,
      generation: monster.generation,
      birthDay: monster.birthDay,
      deathDay,
      potentialStatsF32: new Float32Array(monster.potentialStats),
      growthParamsF32: new Float32Array(monster.growthParams),
      stability: monster.stability,
      constitution: monster.constitution,
      factorMask32: monster.factorMask32 >>> 0,
      careerSummary: {
        totalPrizeMil: monster.totalPrizeMil,
        bestStrengthPt: monster.bestStrengthPt
      }
    };

    await this.db.transaction('rw', [this.db.p_monsters, this.db.a_monster_archives], async () => {
      await this.db.p_monsters.delete(monster.monsterId);
      await this.db.a_monster_archives.put(archive);
    });
  }
}

/** 生存個体（p_monsters）とアーカイブ（a_monster_archives）を横断参照する血統リゾルバ */
export class DexiePedigreeResolver implements IPedigreeResolver {
  constructor(private readonly db: ImamonDatabase = imamonDb) {}

  async getPedigreeNode(worldId: string, monsterId: string): Promise<PedigreeNode | null> {
    const alive = await this.db.p_monsters.get(monsterId);
    if (alive && alive.worldId === worldId) {
      return {
        monsterId: alive.monsterId,
        sireId: alive.sireId,
        damId: alive.damId,
        speciesId: alive.speciesId,
        attrId: alive.attrId,
        lineageId: alive.lineageId,
        potentialStats: new Float32Array(alive.potentialStats),
        growthParams: new Float32Array(alive.growthParams),
        stability: alive.stability,
        factorMask32: alive.factorMask32 >>> 0,
        isArchived: false
      };
    }

    const arch = await this.db.a_monster_archives.get(monsterId);
    if (arch && arch.worldId === worldId) {
      return {
        monsterId: arch.monsterId,
        sireId: arch.sireId,
        damId: arch.damId,
        speciesId: arch.speciesId,
        attrId: arch.attrId,
        lineageId: arch.lineageId,
        potentialStats: new Float32Array(arch.potentialStatsF32),
        growthParams: new Float32Array(arch.growthParamsF32),
        stability: arch.stability,
        factorMask32: arch.factorMask32 >>> 0,
        isArchived: true
      };
    }

    return null;
  }

  async isDirectLineage(worldId: string, monsterAId: string, monsterBId: string): Promise<boolean> {
    if (monsterAId === monsterBId) return true;
    const isAncestorOf = async (targetId: string, candidateAncId: string): Promise<boolean> => {
      const visited = new Set<string>();
      const queue: string[] = [targetId];
      while (queue.length > 0) {
        const curId = queue.shift()!;
        if (visited.has(curId)) continue;
        visited.add(curId);
        const node = await this.getPedigreeNode(worldId, curId);
        if (!node) continue;
        if (node.sireId === candidateAncId || node.damId === candidateAncId) return true;
        if (node.sireId) queue.push(node.sireId);
        if (node.damId) queue.push(node.damId);
      }
      return false;
    };

    return (await isAncestorOf(monsterAId, monsterBId)) || (await isAncestorOf(monsterBId, monsterAId));
  }
}
