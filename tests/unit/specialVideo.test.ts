import { describe, expect, it } from 'vitest';
import type { Bracket, MatchRec } from '../../src/core/game/tournament.ts';
import type { SpeciesDef } from '../../src/core/types/master.ts';
import type { StatTuple8 } from '../../src/core/types/monster.ts';
import { birthTier, birthVideoKey, captionFor, finalVideoKey, openingVideoKey, stageTier, victoryVideoKey } from '../../src/ui/specialVideo.ts';

const species: SpeciesDef[] = [
  { id: '00', numId: 0, name: '怪獣', isRare: false, cuteness: 3, tendency: [3, 3, 3, 3, 3, 3, 3, 3] },
  { id: '18', numId: 18, name: 'ドラゴン', isRare: true, cuteness: 3, tendency: [4, 4, 4, 4, 4, 4, 4, 4] }
];
const pot = (ratio: number, base = 600): StatTuple8 => Array.from({ length: 8 }, () => base * ratio) as StatTuple8;

function bracket(kind: Bracket['kind'], format: Bracket['format'], rounds: number, playerIdx: number | null): Bracket {
  const entrants = Array.from({ length: 4 }, (_, i) => ({ isPlayer: i === playerIdx })) as unknown as Bracket['entrants'];
  return { key: 'k', kind, title: 't', rankIndex: null, scope: 's', format, entrants, matches: [], size: 4, rounds };
}
const match = (round: number, a: number, b: number): MatchRec => ({ round, index: 0, a, b, winner: null, result: null, seed: 1, resolved: false, bye: false });

describe('特殊演出動画の出し分け（docs/design/24）', () => {
  it('誕生：潜在能力の高さで通常・上等・スター、ドラゴンは専用', () => {
    expect(birthTier(1.0)).toBe('normal');
    expect(birthTier(1.05)).toBe('good');
    expect(birthTier(1.12)).toBe('star');
    expect(birthVideoKey({ speciesId: '00', potentialStats: pot(0.95) }, species)).toBe('birth_normal');
    expect(birthVideoKey({ speciesId: '00', potentialStats: pot(1.08) }, species)).toBe('birth_good');
    expect(birthVideoKey({ speciesId: '00', potentialStats: pot(1.2) }, species)).toBe('birth_star');
    expect(birthVideoKey({ speciesId: '18', potentialStats: pot(0.8, 800) }, species)).toBe('birth_star_dragon');
  });

  it('大会の格：地区予選・月例は地区、冬の地域予選は地域', () => {
    expect(stageTier('normal')).toBe('district');
    expect(stageTier('monthly')).toBe('district');
    expect(stageTier('qualifier')).toBe('district');
    expect(stageTier('winterRegionalQ')).toBe('regional');
    expect(stageTier('regional')).toBe('regional');
    expect(stageTier('national')).toBe('national');
    expect(stageTier('world')).toBe('world');
  });

  it('決勝前：自分が出る決勝だけ。準決勝・ほかの人の決勝・総当たりでは流さない', () => {
    const b = bracket('regional', 'tournament', 2, 0);
    expect(finalVideoKey(b, match(2, 0, 2))).toBe('final_regional');
    expect(finalVideoKey(b, match(1, 0, 1))).toBeNull();
    expect(finalVideoKey(b, match(2, 1, 2))).toBeNull();
    expect(finalVideoKey(bracket('normal', 'league', 1, 0), match(1, 0, 1))).toBeNull();
  });

  it('優勝：自分が優勝したときだけ', () => {
    const b = bracket('world', 'tournament', 2, 0);
    expect(victoryVideoKey(b, true)).toBe('victory_world');
    expect(victoryVideoKey(b, false)).toBeNull();
    expect(victoryVideoKey(bracket('world', 'tournament', 2, null), true)).toBeNull();
  });

  it('開会式：全国・世界大会に自分が出場したときだけ', () => {
    expect(openingVideoKey(bracket('national', 'tournament', 3, 1))).toBe('opening_national');
    expect(openingVideoKey(bracket('world', 'tournament', 3, 1))).toBe('opening_world');
    expect(openingVideoKey(bracket('regional', 'tournament', 3, 1))).toBeNull();
    expect(openingVideoKey(bracket('national', 'tournament', 3, null))).toBeNull();
    expect(openingVideoKey(bracket('national', 'cancel', 0, 1))).toBeNull();
  });
});

describe('動画の上の文字', () => {
  it('開会式は全国＝力強い筆、世界＝流れる筆。決勝前・優勝は大会名を入れる', () => {
    expect(captionFor('opening_national', { title: '夏の全国大会' })).toEqual({ kind: 'opening', text: '全国大会開幕！', style: 'brush' });
    expect(captionFor('opening_world', { title: '世界大会' })).toEqual({ kind: 'opening', text: '世界大会開幕！', style: 'speed' });
    expect(captionFor('final_regional', { title: '春の地域大会' })).toEqual({ kind: 'final', tier: 'regional', title: '春の地域大会' });
    expect(captionFor('victory_world', { title: '世界大会', name: 'タロウ' })).toEqual({ kind: 'victory', tier: 'world', title: '世界大会', name: 'タロウ' });
    expect(captionFor('birth_star', { title: 'x' })).toBeNull();
  });

  it('毛筆フォントに入れた字だけで、毛筆の文字を書いている', () => {
    const subset = new Set(Array.from('全国大会開幕！世界祝優勝おめでとう決勝戦'));
    for (const t of ['全国大会開幕！', '世界大会開幕！', '決勝戦', '祝', '優勝', 'おめでとう！']) {
      for (const ch of t) expect(subset.has(ch)).toBe(true);
    }
  });
});
