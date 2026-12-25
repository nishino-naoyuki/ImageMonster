import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { debugGoods } from '../../src/app/debugEdit.ts';
import { cpuFaceProfile } from '../../src/core/appearance/cpuFace.ts';
import { UNKNOWN_LINE, growthSpeedGrade, juvenileComment, potentialGrade } from '../../src/core/game/directorComment.ts';
import { GRADE_LINES } from '../../src/core/game/directorCommentLines.ts';
import { typeMultiplier } from '../../src/core/game/guides.ts';
import { RARE_RECIPE_ORDER, learnRareRecipe, nextRareRecipe, rareRecipeEventDue, rareRecipesDueBy } from '../../src/core/game/rareRecipes.ts';
import { learnableSkills, speciesSkillFor, SKILLS } from '../../src/core/game/skills.ts';
import type { GameProgress, OwnedGoods } from '../../src/core/game/state.ts';
import { WEEK_TICKET_DAILY, WEEK_TICKET_MAX, claimDailyWeekTickets, setWeekTickets, spendWeekTicket, weekTicketsOf } from '../../src/core/game/weekTickets.ts';
import type { MonsterEntity, StatTuple8 } from '../../src/core/types/monster.ts';
import type { StaffRecord } from '../../src/core/types/world.ts';

const snap = (weekTickets?: GameProgress['weekTickets']) => ({ progress: { weekTickets } as unknown as GameProgress });

describe('時間進行チケット（2026-12-20）', () => {
  const day1 = new Date(2026, 11, 20, 9, 0);
  const day2 = new Date(2026, 11, 21, 9, 0);
  it('ログインした日に30枚、同じ日は1回だけ', () => {
    const a = claimDailyWeekTickets(snap(), day1);
    expect(a.granted).toBe(WEEK_TICKET_DAILY);
    expect(claimDailyWeekTickets(a.snapshot, day1).granted).toBe(0);
    expect(weekTicketsOf(claimDailyWeekTickets(a.snapshot, day2).snapshot.progress)).toBe(WEEK_TICKET_DAILY * 2);
  });
  it('上限で止まり、上限を超えて持っていても減らさない', () => {
    expect(weekTicketsOf(claimDailyWeekTickets(snap({ balance: WEEK_TICKET_MAX - 5, lastClaimDate: 'x' }), day1).snapshot.progress)).toBe(WEEK_TICKET_MAX);
    expect(weekTicketsOf(claimDailyWeekTickets(snap({ balance: 500, lastClaimDate: 'x' }), day1).snapshot.progress)).toBe(500);
  });
  it('1週で1枚使い、0枚なら使えない', () => {
    const s = spendWeekTicket(snap({ balance: 1, lastClaimDate: 'x' }));
    expect(s && weekTicketsOf(s.progress)).toBe(0);
    expect(spendWeekTicket(s!)).toBeNull();
    expect(weekTicketsOf(setWeekTickets(snap(), 5000).progress)).toBe(999);
  });
});

describe('希少種の配合方法が分かる時期（2026-12-20）', () => {
  it('2年目までは分からない。3年目の3月・9月から1つずつ、5年目9月で全部', () => {
    expect(rareRecipesDueBy(2, 12)).toBe(0);
    expect(rareRecipesDueBy(3, 2)).toBe(0);
    expect(rareRecipesDueBy(3, 3)).toBe(1);
    expect(rareRecipesDueBy(3, 9)).toBe(2);
    expect(rareRecipesDueBy(5, 9)).toBe(6);
    expect(rareRecipesDueBy(9, 9)).toBe(6);
  });
  it('分かる順は決まっていて、分かる月だけイベントが出る', () => {
    let p = { rareRecipes: [] } as unknown as GameProgress;
    expect(rareRecipeEventDue(p, 3, 3)).toBe(true);
    expect(rareRecipeEventDue(p, 3, 4)).toBe(false);
    for (const id of RARE_RECIPE_ORDER) {
      expect(nextRareRecipe(p)?.speciesId).toBe(id);
      p = learnRareRecipe(p, id);
    }
    expect(nextRareRecipe(p)).toBeNull();
    expect(rareRecipeEventDue(p, 9, 3)).toBe(false);
  });
});

describe('デバッグ：グッズの数をそろえる', () => {
  it('増やすと新品が入り、減らすときは装備しているもの・耐久の多いものを残す', () => {
    const owned: OwnedGoods[] = [
      { uid: 'g1', goodsId: 'crit_ring', durability: 3, equippedTo: null },
      { uid: 'g2', goodsId: 'crit_ring', durability: 10, equippedTo: 'm1' },
      { uid: 'g3', goodsId: 'crit_ring', durability: 12, equippedTo: null }
    ];
    const one = debugGoods(owned, 3, { crit_ring: 1 });
    expect(one.goods.map((g) => g.uid)).toEqual(['g2']);
    const five = debugGoods(owned, 3, { crit_ring: 5, life_band: 2 });
    expect(five.goods.filter((g) => g.goodsId === 'crit_ring')).toHaveLength(5);
    expect(five.goods.filter((g) => g.goodsId === 'life_band')).toHaveLength(2);
    expect(five.goodsSeq).toBe(7);
  });
});

describe('タイプ相性', () => {
  it('同じ属性どうしは等倍', () => {
    expect(typeMultiplier({ id: 'fire', strongAgainst: ['grass'] } as never, { id: 'fire', strongAgainst: ['grass'] } as never)).toBe(1);
  });
});

const PUBLIC = path.resolve('public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));

describe('CPU の顔（2026-12-20）', () => {
  const masters = {
    speciesDefaults: readJson('master/appearance/species_defaults.json').speciesDefaults,
    speciesLayouts: readJson('master/appearance/face_layouts.json').speciesLayouts,
    commonParts: readJson('master/appearance/common_parts.json').parts,
    partCompatibility: readJson('master/appearance/part_compatibility.json')
  };
  it('同じ CPU はいつも同じ顔、別の CPU は同じ種族でも顔が変わる', () => {
    const a1 = JSON.stringify(cpuFaceProfile(masters, '05', 'cpu-1'));
    expect(JSON.stringify(cpuFaceProfile(masters, '05', 'cpu-1'))).toBe(a1);
    const faces = new Set(Array.from({ length: 20 }, (_, i) => JSON.stringify(cpuFaceProfile(masters, '05', `cpu-${i}`))));
    expect(faces.size).toBeGreaterThan(5);
  });
});

describe('種族の必殺技（2026-12-20）', () => {
  it('25種族に1つずつあり、その種族だけが覚えられる', () => {
    const own = SKILLS.filter((k) => k.speciesId !== undefined);
    expect(own).toHaveLength(25);
    for (const k of own) {
      expect(k.ultimate).toBe(true);
      expect(learnableSkills(0, k.speciesId).some((x) => x.id === k.id)).toBe(true);
      expect(learnableSkills(0, k.speciesId === '00' ? '01' : '00').some((x) => x.id === k.id)).toBe(false);
      expect(learnableSkills(0).some((x) => x.id === k.id)).toBe(false);
    }
    expect(speciesSkillFor('18')?.name).toBe('ドラゴンブレス');
  });
});

describe('牧場長の幼体へのコメント（2026-12-20、月ごとに項目を変える）', () => {
  const base = {
    monsterId: 'm1',
    potentialStats: [800, 960, 400, 500, 500, 600, 600, 700] as StatTuple8,
    growthType: 0,
    constitution: 4,
    growthParams: [12, 12, 48, 48, 1] // 早熟の基準（成長速度 H=1.2）
  };
  const mon = (o: Partial<typeof base> = {}) => ({ ...base, ...o }) as unknown as MonsterEntity;
  const dir = (rank: 0 | 1 | 2 | 3 | 4 | 5) => [{ role: 2, status: 1, overallRank: rank, directorRanks: [rank, rank, rank] } as unknown as StaffRecord];
  const say = (m: MonsterEntity, rank: 0 | 1 | 2 | 3 | 4 | 5, month: number) => juvenileComment(m, dir(rank), month).join('');

  it('台詞表のランクの列は、S12・A6・B4・C3・D2・E1 段階にまとまっている', () => {
    const groups = [[1], [2], [3], [4], [6], [12]]; // S..E の段階の幅
    for (let mo = 2; mo <= 12; mo++) {
      const rows = GRADE_LINES[mo as keyof typeof GRADE_LINES];
      expect(rows).toHaveLength(12);
      groups.forEach(([w], col) => {
        const distinct = new Set(rows.map((r) => r[col]));
        expect(distinct.size).toBe(12 / w!);
      });
    }
  });
  it('1月は成長タイプ、2月は健康、4月は筋力、12月は総合力を話す', () => {
    expect(say(mon(), 5, 1)).toBe('若いうちに伸び盛りが来ますよ。');
    expect(say(mon({ growthType: 2 }), 4, 1)).toBe('遅めに伸びそうです。');
    expect(say(mon(), 5, 2)).toBe('めったに体調を崩さない子になりそうですよ！');
    expect(say(mon(), 5, 4)).toBe('こんな力を秘めた子には、めったに出会えませんよ！'); // 筋力 960 → 12
    expect(say(mon(), 5, 5)).toContain('知力'); // 知力 400 → 4
    expect(say(mon(), 5, 12)).toContain('総合的な素質');
    expect(say(mon(), 5, 11)).toBe('伸び盛りに入ったら、目を見張る速さで力をつけますよ！');
  });
  it('4月の A は評価12と11が同じで10で変わる。E はどの評価でも同じ', () => {
    const at = (v: number, r: 0 | 4) => say(mon({ potentialStats: [500, v, 500, 500, 500, 500, 500, 500] as StatTuple8 }), r, 4);
    expect(at(960, 4)).toBe(at(910, 4));
    expect(at(960, 4)).not.toBe(at(850, 4));
    expect(new Set([960, 700, 100].map((v) => at(v, 0))).size).toBe(1);
    expect(potentialGrade(950)).toBe(12);
    expect(potentialGrade(900)).toBe(11);
    expect(potentialGrade(825)).toBe(10);
    expect(potentialGrade(750)).toBe(9);
    expect(potentialGrade(300)).toBe(3);
    expect(potentialGrade(150)).toBe(2);
    expect(potentialGrade(0)).toBe(1);
  });
  it('早熟でも成長速度が遅い組み合わせを表せる（1月は早熟、11月は低い評価）', () => {
    const m = mon({ growthParams: [12, 30, 90, 90, 1] });
    expect(say(m, 5, 1)).toBe('若いうちに伸び盛りが来ますよ。');
    expect(say(m, 5, 11)).toContain('能力の伸びる速さは');
    expect(growthSpeedGrade([12, 30, 90, 90, 1])).toBe(1);
  });
  it('同じ月・同じ子なら同じ台詞。12月→1月で成長タイプに変わる。分からない値は「まだ判断できませんね。」', () => {
    expect(say(mon(), 3, 7)).toBe(say(mon(), 3, 7));
    expect(say(mon(), 5, 12)).not.toBe(say(mon(), 5, 1));
    expect(say(mon({ growthType: 9 as never }), 5, 1)).toBe(UNKNOWN_LINE);
    expect(say(mon({ constitution: undefined as never }), 5, 2)).toBe(UNKNOWN_LINE);
    expect(juvenileComment(mon(), [], 3).join('')).toContain('牧場長がいない');
  });
});

describe('種族の必殺技をバトルで使う', () => {
  const attributes = readJson('master/attributes.json').attributes;
  const EVEN = [250, 250, 250, 250, 250, 250, 250, 250] as StatTuple8;
  it('全種族の必殺技で試合が最後まで進み、吸収・回復の技は回復のできごとが出る', async () => {
    const { BattleEngine } = await import('../../src/core/game/battleEngine.ts');
    let heals = 0;
    let ults = 0;
    for (const k of SKILLS.filter((x) => x.speciesId !== undefined)) {
      const a = { id: 'a', name: 'a', attrId: 0, speciesId: k.speciesId!, stats: EVEN, fatigue: 0, skillIds: [1, 2, k.id] };
      const b = { id: 'b', name: 'b', attrId: 1, speciesId: '04', stats: EVEN, fatigue: 0, skillIds: [1, 2] };
      const e = new BattleEngine(a, b, 7, attributes);
      for (let i = 0; i < 20000 && !e.isOver; i++) {
        for (const ev of e.step(0.1)) {
          if (ev.type === 'ultimate' && ev.side === 0) ults++;
          if (ev.type === 'heal' && ev.side === 0) heals++;
        }
      }
      expect(e.isOver).toBe(true);
    }
    expect(ults).toBeGreaterThan(0);
    expect(heals).toBeGreaterThan(0);
  });
});

describe('能力アップお守りは、もらうまで出さない（2026-12-20）', () => {
  it('一度もらうと、使い切っても出す', async () => {
    const { addAmulets, amuletsKnown, consumeAmulet } = await import('../../src/core/game/rival.ts');
    let p = {} as GameProgress;
    expect(amuletsKnown(p)).toBe(false);
    p = addAmulets(p, 'normal', 1);
    expect(amuletsKnown(p)).toBe(true);
    p = consumeAmulet(p, 'normal')!;
    expect(amuletsKnown(p)).toBe(true);
    expect(amuletsKnown({ amulets: { normal: 0, mid: 2, high: 0 } } as GameProgress)).toBe(true);
  });
});
