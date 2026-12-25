/**
 * S08B 大会の進み方：自牧場の試合が来るまでほかの試合を決着させる・優勝したか。画面の部品には依存しない。
 */
import type { AttributeDef } from '../types/master.ts';
import { simulateBattle } from './battleEngine.ts';
import { applyMatchResult, nextPendingMatch, type Bracket, type MatchRec, type Placement } from './tournament.ts';

/** 自牧場の個体の次の試合を返す。それまでのほかの試合はその場で決着させる（b を書きかえる）。もう無ければ null */
export function advanceToPlayerMatch(b: Bracket, attributes: AttributeDef[]): MatchRec | null {
  for (;;) {
    const m = nextPendingMatch(b);
    if (!m) return null;
    const ea = b.entrants[m.a!]!;
    const eb = b.entrants[m.b!]!;
    if (ea.isPlayer || eb.isPlayer) return m;
    applyMatchResult(b, m, simulateBattle(ea.fighter, eb.fighter, m.seed, attributes));
  }
}

/** 優勝したか（総当たりは1位、勝ち抜きは優勝の帯） */
export function isChampion(b: Pick<Bracket, 'format'>, p: Placement): boolean {
  return b.format === 'league' ? p.place === 1 : p.band === 1;
}
