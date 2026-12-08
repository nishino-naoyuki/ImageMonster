import { Mulberry32Rng, type ISeededRng } from '../../core/rng/seededRng.ts';
import type {
  IBirthAuthority,
  IDayAdvanceAuthority,
  IOfficialTournamentAuthority,
  IRandomAuthority,
  ITokenAuthority
} from '../../core/ports/authorities.ts';

/** Phase 1〜6 ローカル開発用の権威アダプタ群（Phase 7でSupabase実装へ差し替え可能） */
export class LocalTokenAuthority implements ITokenAuthority {
  private balance = 999;
  async getBalance(): Promise<number> {
    return this.balance;
  }
  async claimDailyTokens(): Promise<{ granted: number; balance: number }> {
    return { granted: 0, balance: this.balance };
  }
  async consumeTokens(_action: string, amount: number): Promise<{ ok: boolean; balance: number }> {
    this.balance = Math.max(0, this.balance - amount);
    return { ok: true, balance: this.balance };
  }
}

export class LocalDayAdvanceAuthority implements IDayAdvanceAuthority {
  private committedTx = new Set<string>();
  async authorizeDayAdvance(worldId: string, nextDay: number, txId: string) {
    if (this.committedTx.has(txId)) {
      return { allowed: false, receiptId: '' };
    }
    return { allowed: true, receiptId: `local:${worldId}:${nextDay}:${txId}` };
  }
  async commitDayAdvance(_worldId: string, _receiptId: string, txId: string): Promise<void> {
    this.committedTx.add(txId);
  }
}

export class LocalBirthAuthority implements IBirthAuthority {
  async issueBirthSeed(_kind: 'photo' | 'breeding', contextKey: string) {
    let hash = 2166136261 >>> 0;
    for (let i = 0; i < contextKey.length; i++) {
      hash ^= contextKey.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return { seed: hash >>> 0, birthUtcMs: Date.now() };
  }
}

export class LocalTournamentAuthority implements IOfficialTournamentAuthority {
  async issueMatchSeed(_tournamentId: string, matchId: string): Promise<number> {
    let h = 0x811c9dc5;
    for (let i = 0; i < matchId.length; i++) {
      h ^= matchId.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }
  async commitMatchResult(): Promise<{ accepted: boolean }> {
    return { accepted: true };
  }
}

export class LocalRandomAuthority implements IRandomAuthority {
  createRng(seed: number): ISeededRng {
    return new Mulberry32Rng(seed);
  }
  async issueSeed(_scope: string): Promise<number> {
    return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  }
}
