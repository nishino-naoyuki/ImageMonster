/**
 * 年末の決着戦（docs/design/27 §4-3）の計算：代表とエースの3本勝負の組み合わせ・勝ち数・不戦の扱い。画面の部品には依存しない。
 * 1本ごとに体力・スタミナ・状態異常は全快（疲労0で組む）。公式戦ではないので、勝率・ランキング・疲労・けが・賞金には関係しない。
 */
import { strengthRating } from './cpuWorld.ts';
import { trainerTactics, type Snap } from './dayProcessor.ts';
import { isRevengeStep, recordDeciderBout, rivalForStep } from './rival.ts';
import { createBracket, hashSeed, type Bracket, type Entrant, type TournamentKind } from './tournament.ts';
import { cpuFighter, equippedGoodsDef, playerFighter } from './tournamentDay.ts';

const KIND_BY_STAGE: Record<string, TournamentKind> = { district: 'qualifier', region: 'regional', national: 'national', world: 'world' };

/** 次の1本の組み合わせ。代表かエースがいない（ふつうは起きない）ときは null */
export function deciderBracket(s: Snap): Bracket | null {
  const c = s.progress.rival?.current;
  if (!c) return null;
  const d = rivalForStep(c.step);
  const bouts = c.decider?.bouts ?? [];
  const m = s.monsters.find((x) => x.monsterId === c.delegateId);
  const ace = s.progress.cpu.find((x) => x.id === c.aceId);
  if (!m || !ace) return null;
  const pf = { ...playerFighter(m, equippedGoodsDef(s.progress.goods, m.monsterId), trainerTactics(s.staff)), fatigue: 0 };
  const af = { ...cpuFighter(ace), fatigue: 0 };
  const entrants: Entrant[] = [
    { id: m.monsterId, name: m.name, isPlayer: true, district: s.playerCenter.areaId, speciesId: m.speciesId, attrId: m.attrId, fighter: pf, rating: strengthRating(m.currentStats, 0, 0) },
    { id: ace.id, name: ace.name, isPlayer: false, district: ace.district, speciesId: ace.speciesId, attrId: ace.attrId, fighter: af, rating: strengthRating(ace.cur, 0, 0) }
  ];
  const kind = isRevengeStep(c.step) ? 'world' : KIND_BY_STAGE[d.stage] ?? 'qualifier';
  const b = createBracket({ key: `decider:${c.year}:${bouts.length}`, kind, title: `ライバル決着戦　${d.name}`, scope: '決着戦', rankIndex: null, entrants, seeds: 0, seed: hashSeed(s.meta.worldId, 'decider', c.year, bouts.length) });
  // 決勝前の動画は出さない（1試合だけの「総当たり」扱いにする）
  return { ...b, format: 'league' as const };
}

/** 1本の結果を記録する（先頭の entrant が自牧場の代表） */
export function recordDeciderMatch(s: Snap, winner: 0 | 1): Snap {
  return { ...s, progress: recordDeciderBout(s.progress, winner === 0 ? 'p' : 'r') };
}

/** 相手がそろわないとき、残っているほうの勝ちで決着戦を終える */
export function forfeitDecider(s: Snap): Snap {
  const winner = s.monsters.some((x) => x.monsterId === s.progress.rival?.current?.delegateId) ? 'p' : 'r';
  let p = s.progress;
  while (p.rival?.current?.decider && !p.rival.current.decider.done) p = recordDeciderBout(p, winner);
  return { ...s, progress: p };
}
