import { describe, expect, it } from 'vitest';
import { adviceRankOf, pairAdviceLines, recommendLines, type AdviceRank, type PairJudgement } from '../../src/app/directorBreedingAdvice.ts';

const base: PairJudgement = {
  breedable: true,
  reasons: [],
  health: 'caution',
  ability: 'high',
  nicks: 'double',
  inbreeding: { count: 1, any: true, details: ['ルカ（3×4）'] },
  factors: ['筋力']
};
const say = (r: AdviceRank, j: Partial<PairJudgement> = {}) => pairAdviceLines(r, { ...base, ...j }).join('');

describe('牧場長の配合相談（IMAMON_director_breeding_comments.md）', () => {
  it('第2節の例：S〜E で情報の量が変わる', () => {
    expect(say('S')).toBe('健康面には少し注意が必要ですよ。能力の高い子が期待できそうです。ダブルニックスが成立していますよ。インブリードは1本です。内訳はルカ（3×4）です。筋力の因子を受け継ぐ可能性がありますよ。');
    expect(say('A')).toBe('健康面には少し注意が必要ですよ。能力の高い子が期待できそうです。ダブルニックスが成立していますよ。インブリードは1本です。');
    expect(say('B')).toBe('体調面が少し気になりますね。なかなか有望な組み合わせですよ。ニックスが成立していますね。共通の祖先がいますよ。');
    expect(say('C')).toBe('体調面が少し気になりますね。なかなか有望な組み合わせですよ。');
    expect(say('D')).toBe('おっ、いい子が生まれそうな気がしますよ。');
    expect(say('E')).toBe('いい子が生まれるといいですね！');
  });
  it('S・重大：警告が先頭。能力の好評と期待因子は出さず、ニックスは出す', () => {
    const t = say('S', { health: 'severe' });
    expect(t.startsWith('健康面のリスクが高い配合です。')).toBe(true);
    expect(t).toContain('ダブルニックスが成立していますよ。');
    expect(t).not.toContain('能力の高い子');
    expect(t).not.toContain('因子');
  });
  it('E・配合不可：不可と既存の理由だけ', () => {
    expect(pairAdviceLines('E', { ...base, breedable: false, reasons: ['近い親子は配合できません'] })).toEqual(['この組み合わせでは配合できません。', '近い親子は配合できません']);
    expect(pairAdviceLines('S', { ...base, breedable: null })).toEqual(['配合できるか、まだ確認できません。']);
  });
  it('A・インブリード2本：本数だけ', () => {
    const t = say('A', { inbreeding: { count: 2, any: true, details: ['ルカ（3×4）', 'ベル（4×5）'] } });
    expect(t).toContain('インブリードは2本です。');
    expect(t).not.toContain('ルカ');
  });
  it('S・本数不明・ニックスなし：0本とは言わない', () => {
    const t = say('S', { nicks: 'none', inbreeding: { count: null, any: null, details: null } });
    expect(t).toContain('この組み合わせではニックスは成立しません。');
    expect(t).not.toContain('インブリード');
  });
  it('D：健康が未判定なら好感触は保留文に。因子は「と」でつなぐ', () => {
    expect(say('D', { health: null })).toBe('さて、どんな子になりますかね。');
    expect(say('S', { factors: ['筋力', '素早さ'] })).toContain('筋力と素早さの因子');
  });
  it('推薦：S だけ。3方針とも同じなら1体にまとめる。未判定ばかりなら見当たらない', () => {
    const c = [
      { id: 'a', name: 'ルカ', ability: 10, health: 'low' as const, overall: 5 },
      { id: 'b', name: 'ベル', ability: 3, health: 'caution' as const, overall: 1 }
    ];
    expect(recommendLines('S', c)).toEqual(['能力と健康とバランスのどちらを重視しても、ルカがおすすめですよ。']);
    expect(recommendLines('A', c)).toEqual([]);
    expect(recommendLines('S', [{ id: 'x', name: 'X', ability: null, health: null, overall: null }])).toEqual(['今はおすすめできる相手が見当たりませんね。']);
    // 同じ条件で何度呼んでも同じ
    expect(recommendLines('S', c)).toEqual(recommendLines('S', c));
  });
  it('ランク：配合助言（directorRanks[2]）、いなければ E', () => {
    expect(adviceRankOf({ overallRank: 1, directorRanks: [1, 2, 5] })).toBe('S');
    expect(adviceRankOf({ overallRank: 3, directorRanks: null })).toBe('B');
    expect(adviceRankOf(undefined)).toBe('E');
  });
});
