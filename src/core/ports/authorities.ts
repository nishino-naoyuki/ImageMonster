import type { ISeededRng } from '../rng/seededRng.ts';
import type { MonsterEntity, PedigreeNode } from '../types/monster.ts';

/** 1. トークン配布・消費ポート（Phase 7でサーバー正本へ切替） */
export interface ITokenAuthority {
  getBalance(): Promise<number>;
  claimDailyTokens(nowUtcMs: number): Promise<{ granted: number; balance: number }>;
  consumeTokens(action: string, amount: number, txId: string): Promise<{ ok: boolean; balance: number }>;
}

/** 2. 日付進行の許可・確定ポート（冪等性・重複防止） */
export interface IDayAdvanceAuthority {
  authorizeDayAdvance(worldId: string, nextDay: number, txId: string): Promise<{ allowed: boolean; receiptId: string }>;
  commitDayAdvance(worldId: string, receiptId: string, txId: string): Promise<void>;
}

/** 3. モンスター誕生の確定ポート（写真生成・配合出産） */
export interface IBirthAuthority {
  issueBirthSeed(kind: 'photo' | 'breeding', contextKey: string): Promise<{ seed: number; birthUtcMs: number }>;
}

/** 4. 公式大会の結果確定ポート */
export interface IOfficialTournamentAuthority {
  issueMatchSeed(tournamentId: string, matchId: string): Promise<number>;
  commitMatchResult(
    tournamentId: string,
    matchId: string,
    winnerId: string,
    seed: number
  ): Promise<{ accepted: boolean }>;
}

/** 5. 乱数生成権威ポート */
export interface IRandomAuthority {
  createRng(seed: number): ISeededRng;
  issueSeed(scope: string): Promise<number>;
}

/** 6. 血統透過リゾルバ（生存個体・アーカイブ横断参照） */
export interface IPedigreeResolver {
  getPedigreeNode(worldId: string, monsterId: string): Promise<PedigreeNode | null>;
  isDirectLineage(worldId: string, monsterAId: string, monsterBId: string): Promise<boolean>;
}

/** 7. セーブ・ロード（世界データ永続化）ポート */
export interface WorldMetaRecord {
  worldId: string;
  slotName: string;
  schemaVersion: number;
  ruleVersion: string;
  masterHash: string;
  rngState: number;
  currentDay: number;
  dayPhase: 0 | 1 | 2;
  lastTxId: string;
  playerMil: number;
  rescueUsed: boolean;
  checksum: string;
  updatedAt: number;
}

export interface IWorldRepository {
  loadWorldMeta(worldId: string): Promise<WorldMetaRecord | null>;
  saveWorldMeta(meta: WorldMetaRecord): Promise<void>;
  listAliveMonsters(worldId: string): Promise<MonsterEntity[]>;
  archiveMonster(worldId: string, monster: MonsterEntity, deathDay: number): Promise<void>;
}
