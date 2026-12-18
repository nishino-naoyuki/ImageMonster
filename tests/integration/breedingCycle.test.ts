import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buyOfferedDam, damOfferCandidates, declineDamOffer, needsDamOffer } from '../../src/app/damOffer.ts';
import { startNewGame } from '../../src/app/gameSession.ts';
import { needsJuvenileSale, sellJuveniles } from '../../src/app/juvenileSale.ts';
import { advanceWeekAndSave } from '../../src/app/gameSession.ts';
import { applyYearEnd, forecastYearEnd, needsYearEndReview, postponeYearEnd } from '../../src/app/yearEndReview.ts';
import { activeCapacity, JUVENILE_GAIN_MULT } from '../../src/core/game/rules.ts';
import { computeTrainingGain } from '../../src/core/game/growth.ts';
import type { GrowthParams5, StatTuple8 } from '../../src/core/types/monster.ts';
import { canPromote } from '../../src/core/game/roster.ts';
import { enteredIds, withEntry } from '../../src/core/game/dayProcessor.ts';
import { cpuGoods, cpuJoinsDistrictEvent, runBracketToEnd } from '../../src/core/game/tournamentDay.ts';
import type { Bracket } from '../../src/core/game/tournament.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';
import { applyDebugEdit, debugEditOf } from '../../src/app/debugEdit.ts';
import { scoreToRank, statRank } from '../../src/core/game/rules.ts';
import { BIRTH_DAY_IN_YEAR, dueDayFor, isBreedingSeason, isCpuRetireDay, isRetirementMonth, isRetirementPeriod } from '../../src/core/game/breedingCycle.ts';
import { cpuDailyStep, isCpuActive, isCpuRetireEligible } from '../../src/core/game/cpuWorld.ts';
import { ensureProgress, processBirths, processDay, startNewDay, type GameMasters, type Snap } from '../../src/core/game/dayProcessor.ts';
import { Mulberry32Rng } from '../../src/core/rng/seededRng.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import type { CalendarMaster, RegionsDistrictsMaster } from '../../src/core/types/master.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';

const PUBLIC = path.resolve('public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));
const regions = readJson('master/regions_districts.json') as RegionsDistrictsMaster;
const calendar = readJson('master/calendar.json') as CalendarMaster;
const photoMasters: PhotoMonsterMasters = {
  species: readJson('master/species.json').species,
  attributes: readJson('master/attributes.json').attributes,
  speciesDefaults: readJson('master/appearance/species_defaults.json').speciesDefaults,
  speciesLayouts: readJson('master/appearance/face_layouts.json').speciesLayouts,
  commonParts: readJson('master/appearance/common_parts.json').parts,
  partCompatibility: readJson('master/appearance/part_compatibility.json')
};
const masters: GameMasters = { calendar, regions, species: photoMasters.species, attributes: photoMasters.attributes };

async function newWorld(): Promise<Snap> {
  const db = new ImamonDatabase(`imamon_cycle_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  // 1月からの規則を見るテストなので、開始日（既定は4月1日）を1月1日にする
  const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 11, startDay: 0 });
  return ensureProgress(world, masters);
}

describe('繁殖サイクルの暦（DEC-20261212-36〜39）', () => {
  it('種付け期間は4月第1週〜5月最終週（第13〜20週）', () => {
    expect(isBreedingSeason(12 * 7 - 1)).toBe(false); // 3月最終週の7日目
    expect(isBreedingSeason(12 * 7)).toBe(true); // 4月第1週の1日目
    expect(isBreedingSeason(20 * 7 - 1)).toBe(true); // 5月最終週の7日目
    expect(isBreedingSeason(20 * 7)).toBe(false); // 6月第1週
    expect(isBreedingSeason(350 + 15 * 7)).toBe(true); // 2年目の5月
  });

  it('出産は翌年の3月最終週の1日目、引退は12月', () => {
    expect(BIRTH_DAY_IN_YEAR).toBe(77);
    expect(dueDayFor(84)).toBe(350 + 77);
    expect(dueDayFor(350 + 139)).toBe(700 + 77);
    expect(isRetirementMonth(44 * 7)).toBe(false); // 11月最終週
    expect(isRetirementMonth(45 * 7)).toBe(true); // 12月第1週
    expect(isRetirementMonth(349)).toBe(true);
    expect(isCpuRetireDay(349)).toBe(true);
    expect(isCpuRetireDay(348)).toBe(false);
  });
});

describe('CPU の引退と出産', () => {
  it('新規箱庭では最初の3月最終週の CPU 出産予定が入っている', async () => {
    const s = await newWorld();
    const births = s.progress.cpuBirths ?? [];
    expect(births).toHaveLength(1);
    expect(births[0]!.dueDay).toBe(77);
    expect(Object.values(births[0]!.counts).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('CPU は12月の最終日以外には引退せず、最終日に引退した数だけ翌年3月最終週に生まれる', async () => {
    let s = await newWorld();
    // 1日目（1月）には引退しない
    const jan = cpuDailyStep({ rng: new Mulberry32Rng(1), cpu: s.progress.cpu, today: 0, isTournamentDay: false, species: masters.species, seq: s.progress.cpuSeq });
    expect(Object.keys(jan.retiredByDistrict)).toHaveLength(0);
    // 1年目の最後の日
    s = { ...s, meta: { ...s.meta, currentDay: 349 }, progress: { ...s.progress, cpuBirths: [] } };
    const eligible = s.progress.cpu.filter((c) => isCpuRetireEligible(c, 349) && 350 - c.birthDay < c.lifespanDays).length;
    expect(eligible).toBeGreaterThan(0);
    const activeBefore = s.progress.cpu.filter((c) => !c.retired).length;
    const out = processDay({ snapshot: s, masters });
    const births = out.snapshot.progress.cpuBirths ?? [];
    expect(births).toHaveLength(1);
    expect(births[0]!.dueDay).toBe(350 + 77);
    const retired = Object.values(births[0]!.counts).reduce((a, b) => a + b, 0);
    expect(retired).toBe(eligible);
    expect(out.snapshot.progress.cpu.filter((c) => !c.retired).length).toBeLessThan(activeBefore);
    // 翌年3月最終週：同じ数の0歳 CPU が生まれる
    const next = { ...out.snapshot, meta: { ...out.snapshot.meta, currentDay: 350 + 77 } };
    const cpuBefore = next.progress.cpu.length;
    const born = processBirths(next, 350 + 77, masters.species);
    expect(born.snapshot.progress.cpu.length - cpuBefore).toBe(retired);
    const babies = born.snapshot.progress.cpu.slice(cpuBefore);
    expect(babies.every((c) => c.birthDay === 350 + 77 && !c.retired)).toBe(true);
    expect(born.snapshot.progress.cpuBirths).toHaveLength(0);
  }, 60000);
});

describe('1年目4月の繁殖メス販売イベント', () => {
  it('4月になると3体の候補が出て、1体買うと繁殖牧場に入る（1回だけ）', async () => {
    let s = await newWorld();
    expect(needsDamOffer(s)).toBe(false); // 1月
    s = { ...s, meta: { ...s.meta, currentDay: 12 * 7 } };
    expect(needsDamOffer(s)).toBe(true);
    const cands = damOfferCandidates(s, photoMasters);
    expect(cands).toHaveLength(3);
    expect(cands.every((c) => c.monster.sex === 1 && c.monster.lifeStage === 2)).toBe(true);
    expect(cands.every((c) => s.meta.currentDay - c.monster.birthDay >= 700)).toBe(true);
    // 同じ箱庭なら候補は同じ
    expect(damOfferCandidates(s, photoMasters).map((c) => c.monster.monsterId)).toEqual(cands.map((c) => c.monster.monsterId));
    const mil = s.meta.playerMil;
    const r = buyOfferedDam(s, cands[0]!);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.monsters.some((m) => m.monsterId === cands[0]!.monster.monsterId && m.lifeStage === 2)).toBe(true);
    expect(r.snapshot.meta.playerMil).toBe(mil - cands[0]!.price);
    expect(needsDamOffer(r.snapshot)).toBe(false);
  });

  it('断ると二度と出ない。2年目には出ない', async () => {
    let s = await newWorld();
    s = { ...s, meta: { ...s.meta, currentDay: 13 * 7 } };
    expect(needsDamOffer(declineDamOffer(s))).toBe(false);
    expect(needsDamOffer({ ...s, meta: { ...s.meta, currentDay: 350 + 12 * 7 } })).toBe(false);
  });
});

describe('幼年は生まれた年だけ（数え年、DEC-20261212-41・DEC-20261213-01）', () => {
  it('自牧場の幼年は1月1日（数え年1歳）の朝に現役になり、枠が埋まっていれば待つ', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const day = 400;
    const kid = (id: string, birthDay: number) => ({ ...cands[0]!.monster, monsterId: id, name: id, lifeStage: 0 as const, birthDay });
    // 現役の枠は育成牧場 Lv1 で2体（DEC-20261212-50）
    let s: Snap = { ...s0, meta: { ...s0.meta, currentDay: day }, monsters: [kid('A', day - 350), kid('B', day - 360), kid('D', day - 355), kid('C', 360)] };
    const out = startNewDay({ snapshot: s, masters });
    const st = Object.fromEntries(out.snapshot.monsters.map((m) => [m.monsterId, m.lifeStage]));
    expect(st).toEqual({ A: 0, B: 1, D: 1, C: 0 }); // 去年生まれの B・D（年上から）が先に現役、A は待ち、今年生まれの C は0歳で幼年のまま
    expect(out.events.some((e) => e.includes('現役になりました'))).toBe(true);
    expect(out.events.some((e) => e.includes('枠'))).toBe(true);
  });

  it('CPU も数え年1歳（生まれた次の年の1月1日）から大会に出られる（0歳は出られない）', async () => {
    const s = await newWorld();
    const c = { ...s.progress.cpu[0]!, birthDay: 100 };
    expect(isCpuActive(c, 349)).toBe(false); // 1年目の最後の日：0歳
    expect(isCpuActive(c, 350)).toBe(true); // 2年目の1月1日：1歳（生後250日）
    const late = { ...c, birthDay: 340 };
    expect(isCpuActive(late, 350)).toBe(true); // 年末に生まれても1月1日から出られる
    const thisYear = { ...c, birthDay: 350 };
    expect(isCpuActive(thisYear, 699)).toBe(false);
    expect(isCpuActive(thisYear, 700)).toBe(true);
  });

  it('幼年（牧場）のトレーニングの伸びは現役の1割（DEC-20261213-01）', () => {
    const m = { potentialStats: [600, 600, 600, 600, 600, 600, 600, 600] as StatTuple8, currentStats: [120, 120, 120, 120, 120, 120, 120, 120] as StatTuple8, growthParams: [12, 12, 48, 48, 1] as GrowthParams5, birthDay: 0 };
    const base = { coachRank: 2 as const, trainingLv: 1, directorRank: 2 as const, nurseryLv: 1 };
    const adult = computeTrainingGain(m, 0, 1, { ...base, isJuvenile: false }, 200);
    const juv = computeTrainingGain(m, 0, 1, { ...base, isJuvenile: true }, 200);
    expect(adult).toBeGreaterThan(0);
    expect(juv / adult).toBeCloseTo(JUVENILE_GAIN_MULT, 5);
  });
});

describe('12月の幼年売却イベント（DEC-20261212-42）', () => {
  it('12月に幼年が2体以上いると起き、売った幼年は CPU の箱庭で1歳から現役になる', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const kid = (id: string, birthDay: number) => ({ ...cands[0]!.monster, monsterId: id, name: id, lifeStage: 0 as const, birthDay });
    const dec = 45 * 7 + 2;
    const s: Snap = { ...s0, meta: { ...s0.meta, currentDay: dec }, monsters: [kid('A', dec - 200), kid('B', dec - 200)] };
    expect(needsJuvenileSale({ ...s, meta: { ...s.meta, currentDay: 44 * 7 } })).toBe(false); // 11月
    expect(needsJuvenileSale({ ...s, monsters: [s.monsters[0]!] })).toBe(false); // 1体だけ
    expect(needsJuvenileSale(s)).toBe(true);
    const ids = regions.regions.flatMap((r) => r.districts.map((d) => d.id));
    const r = sellJuveniles(s, ['A'], masters.species, ids);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.monsters.map((m) => m.monsterId)).toEqual(['B']);
    expect(r.snapshot.meta.playerMil).toBeGreaterThan(s.meta.playerMil);
    const cpu = r.snapshot.progress.cpu.find((c) => c.id === 'A')!;
    expect(cpu.retired).toBe(false);
    expect(cpu.district).not.toBe(s.playerCenter.areaId);
    expect(isCpuActive(cpu, dec)).toBe(false);
    expect(isCpuActive(cpu, cpu.birthDay + 350)).toBe(true);
    expect(needsJuvenileSale(r.snapshot)).toBe(false); // その年は1回だけ
    const skip = sellJuveniles(s, [], masters.species, ids);
    expect(skip.ok && needsJuvenileSale(skip.snapshot)).toBe(false);
  });
});

describe('デバッグモードの書きかえ（DEC-20261212-43）', () => {
  it('所持金・日付・能力を書きかえられ、日付は戻せない', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const s: Snap = { ...s0, monsters: [cands[0]!.monster] };
    const e = debugEditOf(s);
    e.playerMil = 999999;
    e.currentDay = 350 + 84;
    e.monsters[0]!.currentStats[1] = 777;
    e.monsters[0]!.ageDays = 400;
    const n = applyDebugEdit(s, e);
    expect(n.meta.playerMil).toBe(999999);
    expect(n.meta.currentDay).toBe(434);
    expect(n.monsters[0]!.currentStats[1]).toBe(777);
    expect(n.meta.currentDay - n.monsters[0]!.birthDay).toBe(400);
    const back = applyDebugEdit(n, { ...debugEditOf(n), currentDay: 10 });
    expect(back.meta.currentDay).toBe(434);
  });
});

describe('能力ランクと指導ランクの基準（DEC-20261212-45）', () => {
  it('能力ランクは S900〜/A750〜/B600〜/C450〜/D300〜/E、指導ランクは正本 v0.57', () => {
    expect([999, 900, 899, 750, 600, 450, 300, 299, 0].map(statRank)).toEqual([5, 5, 4, 4, 3, 2, 1, 0, 0]);
    expect([100, 91, 90, 76, 75, 61, 60, 41, 40, 21, 20, 1].map(scoreToRank)).toEqual([5, 5, 4, 4, 3, 3, 2, 2, 1, 1, 0, 0]);
  });

  it('子が生まれると誕生シーンの対象に入る', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const child = { ...cands[1]!.monster, monsterId: 'kid', lifeStage: 0 as const };
    const s: Snap = { ...s0, progress: { ...s0.progress, cpuBirths: [], pregnancies: [{ damId: 'x', damName: 'X', sireId: 'y', sireName: 'Y', bredDay: 84, dueDay: 427, child }] } };
    const out = processBirths(s, 427, masters.species);
    expect(out.snapshot.progress.birthScenes).toEqual(['kid']);
  });
});

describe('年初の能力値（DEC-20261212-47）', () => {
  it('年が変わると今の値で取り直し、年の途中は最初の記録を保つ', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const m = cands[0]!.monster;
    let s: Snap = { ...s0, meta: { ...s0.meta, currentDay: 10 }, monsters: [m] };
    s = startNewDay({ snapshot: s, masters }).snapshot;
    expect(s.progress.yearStartStats?.year).toBe(1);
    const first = s.progress.yearStartStats!.stats[m.monsterId]!;
    const grown = { ...m, currentStats: m.currentStats.map((v) => v + 50) as typeof m.currentStats };
    s = startNewDay({ snapshot: { ...s, meta: { ...s.meta, currentDay: 20 }, monsters: [grown] }, masters }).snapshot;
    expect(s.progress.yearStartStats!.stats[m.monsterId]).toEqual(first);
    s = startNewDay({ snapshot: { ...s, meta: { ...s.meta, currentDay: 350 }, monsters: [grown] }, masters }).snapshot;
    expect(s.progress.yearStartStats?.year).toBe(2);
    expect(s.progress.yearStartStats!.stats[m.monsterId]).toEqual(grown.currentStats);
  });
});

describe('現役の枠（DEC-20261212-50）', () => {
  it('育成牧場 Lv1〜2＝2体、Lv3〜4＝3体、Lv5＝4体。枠がいっぱいだと現役にできない', async () => {
    expect([1, 2, 3, 4, 5].map(activeCapacity)).toEqual([2, 2, 3, 3, 4]);
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const mk = (id: string, stage: 0 | 1) => ({ ...cands[0]!.monster, monsterId: id, name: id, lifeStage: stage, birthDay: 0 });
    const s: Snap = { ...s0, meta: { ...s0.meta, currentDay: 400 }, monsters: [mk('A', 1), mk('B', 1), mk('C', 0)] };
    expect(canPromote(s, s.monsters[2]!)).toContain('2体');
    expect(canPromote({ ...s, facilities: { ...s.facilities, nurseryLv: 3 } }, s.monsters[2]!)).toBeNull();
  });

  it('エントリーは個体ごと。旧データ（1体の ID）も読める', async () => {
    const s0 = await newWorld();
    let p = { ...s0.progress, entries: { '5': 'old' } as Record<string, string | string[]> };
    expect(enteredIds(p, 5)).toEqual(['old']);
    p = { ...p, entries: withEntry(p, 5, 'new', true) };
    expect(enteredIds(p, 5)).toEqual(['old', 'new']);
    p = { ...p, entries: withEntry(p, 5, 'old', false) };
    expect(enteredIds(p, 5)).toEqual(['new']);
    p = { ...p, entries: withEntry(p, 5, 'new', false) };
    expect(p.entries['5']).toBeUndefined();
  });

  it('2体をエントリーすると、両方が大会に出て成績が残る（大会が分かれたら順に戦う）', async () => {
    const db = new ImamonDatabase(`imamon_multi_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 5 });
    const s0 = ensureProgress(world, masters);
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const mk = (i: number, id: string) => ({ ...cands[i]!.monster, monsterId: id, name: id, lifeStage: 1 as const, birthDay: -400, fatigue: 0 });
    let s: Snap = { ...s0, meta: { ...s0.meta, currentDay: 7 }, monsters: [mk(0, 'A'), mk(2, 'B')] };
    s = { ...s, progress: { ...s.progress, cpuBirths: [], entries: { '1': ['A', 'B'] } } };
    const dayAuthority = new LocalDayAdvanceAuthority();
    let out = await advanceWeekAndSave({ db, snapshot: s, dayAuthority, calendar, masters });
    const finished: Bracket[] = [];
    let guard = 0;
    while (out.battle && guard++ < 4) {
      finished.push(runBracketToEnd(out.battle, false, masters.attributes));
      out = await advanceWeekAndSave({ db, snapshot: out.snapshot, dayAuthority, calendar, masters, playerBracket: [...finished] });
    }
    expect(out.battle).toBeNull();
    expect(out.snapshot.meta.currentDay).toBe(14);
    expect(out.tournament).not.toBeNull();
    const hist = (out.snapshot as Snap).progress.playerHist;
    expect(hist['A']?.length).toBe(1);
    expect(hist['B']?.length).toBe(1);
  }, 60000);

  it('ほかに参加者がいない大会は不成立として知らせ、成績には数えない（DEC-20261213-02）', async () => {
    const db = new ImamonDatabase(`imamon_cancel_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 5 });
    const s0 = ensureProgress(world, masters);
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const a = { ...cands[0]!.monster, monsterId: 'A', name: 'A', lifeStage: 1 as const, birthDay: -400, fatigue: 0 };
    // 地区の CPU を全員怪我にして、A だけの大会にする
    const cpu = s0.progress.cpu.map((c) => (c.district === 'D13' ? { ...c, injuryDays: 60 } : c));
    const s: Snap = { ...s0, meta: { ...s0.meta, currentDay: 7 }, monsters: [a], progress: { ...s0.progress, cpu, cpuBirths: [], entries: { '1': ['A'] } } };
    const out = await advanceWeekAndSave({ db, snapshot: s, dayAuthority: new LocalDayAdvanceAuthority(), calendar, masters });
    expect(out.battle).toBeNull();
    expect(out.events.some((e) => e.includes('不成立'))).toBe(true);
    const p = (out.snapshot as Snap).progress;
    expect(p.tournamentLog.at(-1)?.placeLabel).toBe('不成立');
    expect(p.playerHist['A'] ?? []).toHaveLength(0);
    expect(p.careers['A']?.titles ?? []).toHaveLength(0);
  }, 60000);
});

describe('年末の処遇（DEC-20261212-51・DEC-20261218-16）', () => {
  it('12月第5週が終わった後（1月第1週）に1回出る。続ける・引退・売却を選ぶと、1歳の幼年が枠に入るかが分かる', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const dec = 350; // 2年目の1月第1週の1日目（1年目の12月第5週が終わった後）
    const mk = (id: string, stage: 0 | 1, birthDay: number) => ({ ...cands[0]!.monster, monsterId: id, name: id, lifeStage: stage, birthDay });
    const s: Snap = { ...s0, meta: { ...s0.meta, currentDay: dec }, monsters: [mk('A', 1, dec - 800), mk('B', 1, dec - 700), mk('J1', 0, dec - 230), mk('J2', 0, dec - 220)] };
    expect(needsYearEndReview({ ...s, meta: { ...s.meta, currentDay: 45 * 7 + 1 } })).toBe(false); // 12月にはまだ出ない
    expect(needsYearEndReview({ ...s, meta: { ...s.meta, currentDay: 349 } })).toBe(false); // 12月第5週の最後の日
    expect(needsYearEndReview({ ...s, meta: { ...s.meta, currentDay: 357 } })).toBe(false); // 1月第2週
    expect(needsYearEndReview(s)).toBe(true);
    const keepAll = forecastYearEnd(s, {}, masters.species);
    expect(keepAll.capacity).toBe(2);
    expect(keepAll.freeSlots).toBe(0);
    expect(keepAll.juveniles.map((j) => j.fits)).toEqual([false, false]);
    const f = forecastYearEnd(s, { A: 'retire', J2: 'sell' }, masters.species);
    expect(f.freeSlots).toBe(1);
    expect(f.juveniles.map((j) => [j.monster.monsterId, j.fits])).toEqual([['J1', true]]);
    const ids = regions.regions.flatMap((r) => r.districts.map((d) => d.id));
    const r = applyYearEnd(s, { A: 'retire', B: 'keep', J2: 'sell' }, masters.species, ids);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const st = Object.fromEntries(r.snapshot.monsters.map((m) => [m.monsterId, m.lifeStage]));
    expect(st).toEqual({ A: 2, B: 1, J1: 1 }); // 引退で空いた枠に1歳の J1 がすぐ入る
    expect(r.snapshot.progress.cpu.some((c) => c.id === 'J2')).toBe(true);
    expect(needsYearEndReview(r.snapshot)).toBe(false);
    expect(needsJuvenileSale(r.snapshot)).toBe(false); // 幼年の売却はこの画面にまとめた
    expect(needsYearEndReview(postponeYearEnd(s))).toBe(false);
  });

  it('繁殖牧場の空きより多くは引退できない', async () => {
    const s0 = await newWorld();
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const dec = 350;
    const mk = (id: string, stage: 1 | 2) => ({ ...cands[0]!.monster, monsterId: id, name: id, lifeStage: stage, birthDay: dec - 800 });
    const s: Snap = { ...s0, meta: { ...s0.meta, currentDay: dec }, monsters: [mk('A', 1), mk('B', 1), mk('C', 2), mk('D', 2), mk('E', 2)] };
    const f = forecastYearEnd(s, { A: 'retire', B: 'retire' }, masters.species);
    expect(f.breedingFree).toBe(0); // 繁殖繋養 Lv1 は1体まで
    expect(f.error).not.toBeNull();
    expect(applyYearEnd(s, { A: 'retire', B: 'retire' }, masters.species, []).ok).toBe(false);
  });

  it('週を進めて12月を終えると処遇が出て、繁殖に上げた子は年が明けても繁殖牧場のまま、1歳の幼年が現役になる（2026-12-18 不具合の再現）', async () => {
    const db = new ImamonDatabase(`imamon_yearend_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 11 });
    const s0 = ensureProgress(world, masters);
    const cands = damOfferCandidates({ ...s0, meta: { ...s0.meta, currentDay: 84 } }, photoMasters);
    const mk = (id: string, stage: 0 | 1, birthDay: number) => ({ ...cands[0]!.monster, monsterId: id, name: id, lifeStage: stage, birthDay, lifespanDays: 350 * 10, fatigue: 0 });
    // 現役2体（枠いっぱい）と、1年目の3月に生まれた幼年 J（2年目の1月1日に数え年1歳）
    let s: Snap = { ...s0, meta: { ...s0.meta, currentDay: 44 * 7 }, monsters: [mk('A', 1, -300), mk('B', 1, -300), mk('J', 0, 77)] };
    const dayAuthority = new LocalDayAdvanceAuthority();
    const ids = regions.regions.flatMap((r) => r.districts.map((d) => d.id));
    let guard = 0;
    while (s.meta.currentDay < 350 && guard++ < 10) {
      expect(needsYearEndReview(s)).toBe(false); // 12月のあいだは出ない
      s = (await advanceWeekAndSave({ db, snapshot: s, dayAuthority, calendar, masters })).snapshot as Snap;
    }
    expect(s.meta.currentDay).toBe(350); // 12月第5週が終わって2年目の1月第1週
    expect(needsYearEndReview(s)).toBe(true);
    expect(s.monsters.find((m) => m.monsterId === 'J')!.lifeStage).toBe(0); // 枠がいっぱいで待ち
    const r = applyYearEnd(s, { A: 'retire' }, masters.species, ids);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.message).toContain('J が現役に');
    s = r.snapshot;
    const stage = () => Object.fromEntries(s.monsters.map((m) => [m.monsterId, m.lifeStage]));
    expect(stage()).toEqual({ A: 2, B: 1, J: 1 });
    expect(needsYearEndReview(s)).toBe(false);
    for (let i = 0; i < 2; i++) s = (await advanceWeekAndSave({ db, snapshot: s, dayAuthority, calendar, masters })).snapshot as Snap;
    expect(stage()).toEqual({ A: 2, B: 1, J: 1 });
    expect(needsYearEndReview(s)).toBe(false);
  }, 60000);

  it('引退できるのは12月と、処遇を決める1月第1週だけ', () => {
    expect(isRetirementPeriod(45 * 7 + 1)).toBe(true);
    expect(isRetirementPeriod(350)).toBe(true);
    expect(isRetirementPeriod(356)).toBe(true);
    expect(isRetirementPeriod(357)).toBe(false);
    expect(isRetirementPeriod(0)).toBe(false); // 1年目の1月（前の12月が無い）
    expect(isRetirementPeriod(44 * 7)).toBe(false);
  });
});

describe('CPU の地区大会への参加率（DEC-20261213-03）', () => {
  it('出られる CPU のうち、月例はおよそ9割、通常はおよそ6割が出る', async () => {
    const s = await newWorld();
    const day = 350 + 6;
    const ok = s.progress.cpu.filter((c) => isCpuActive(c, day) && c.injuryDays === 0 && c.fatigue < 100);
    const rate = (kind: 'normal' | 'monthly') => ok.filter((c) => cpuJoinsDistrictEvent(c, day, kind, 12345)).length / ok.length;
    expect(ok.length).toBeGreaterThan(1000);
    expect(rate('monthly')).toBeGreaterThan(0.86);
    expect(rate('monthly')).toBeLessThan(0.94);
    expect(rate('normal')).toBeGreaterThan(0.55);
    expect(rate('normal')).toBeLessThan(0.65);
    // 怪我の治療中は出ない
    expect(cpuJoinsDistrictEvent({ ...ok[0]!, injuryDays: 3 }, day, 'monthly', 12345)).toBe(false);
  });
});

describe('CPU のグッズ（DEC-20261213-06）', () => {
  it('強豪ほど多く着けていて、同じ個体はいつも同じグッズ。バトルにも持ち込む', async () => {
    const s = await newWorld();
    const cpu = s.progress.cpu.filter((c) => !c.retired);
    const rate = (tier: number) => {
      const list = cpu.filter((c) => c.tier === tier);
      return list.filter((c) => cpuGoods(c) !== null).length / list.length;
    };
    expect(rate(0)).toBeGreaterThan(0.3);
    expect(rate(0)).toBeLessThan(0.5);
    expect(rate(3)).toBeGreaterThan(0.88);
    const c = cpu.find((x) => cpuGoods(x) !== null)!;
    expect(cpuGoods({ ...c, cur: c.cur.map((v) => v + 50) as typeof c.cur })?.id).toBe(cpuGoods(c)?.id);
  });
});
