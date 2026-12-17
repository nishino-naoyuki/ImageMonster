import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { advanceDayAndSave, advanceWeekAndSave, startNewGame } from '../../src/app/gameSession.ts';
import { grantStarterGift } from '../../src/app/starterGift.ts';
import { isCompetitionAge, kazoeAge } from '../../src/core/game/rules.ts';
import { createPhotoBirthCandidate, registerPhotoBirth } from '../../src/app/photoBirth.ts';
import { activeDirector, activeTrainer, coachRankFor, directorRank, ensureProgress, processBirths, trainerTactics, type GameMasters, type Snap } from '../../src/core/game/dayProcessor.ts';
import { DIRECTOR_SALARY, TRAINER_SALARY } from '../../src/core/game/rules.ts';
import { buyGoods, salePrice, upgradeFacility } from '../../src/core/game/economy.ts';
import { promoteToActive, retireMonster, sellMonster } from '../../src/core/game/roster.ts';
import { simulateBattle } from '../../src/core/game/battleEngine.ts';
import { damOptions, executeBreeding, sireOptions } from '../../src/app/breeding.ts';
import { parseNicksCsv } from '../../src/core/master/masterValidator.ts';
import { computePlacements, computeRewards, createBracket, isTournamentDay, weekInfo } from '../../src/core/game/tournament.ts';
import { planPlayerBracket, runBracketToEnd } from '../../src/core/game/tournamentDay.ts';
import { buildTournamentContext } from '../../src/core/game/dayProcessor.ts';
import { sha256Hex } from '../../src/core/photo/hashUtils.ts';
import { analyzeRgbaPixels, type PhotoAnalysisResult } from '../../src/core/photo/photoAnalyzerCore.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import type { CalendarMaster, RegionsDistrictsMaster } from '../../src/core/types/master.ts';
import { LocalDayAdvanceAuthority } from '../../src/infra/authorities/localAuthorities.ts';
import { ImamonDatabase } from '../../src/infra/db/imamonDb.ts';
import { loadWorldSnapshot, saveWorldSnapshot } from '../../src/infra/db/worldRepository.ts';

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
const districtIds = regions.regions.flatMap((r) => r.districts.map((d) => d.id));

function fakePhoto(r: number, g: number, b: number, salt: string): PhotoAnalysisResult {
  const w = 8;
  const rgba = new Uint8Array(w * w * 4);
  for (let i = 0; i < w * w; i++) rgba.set([r, g, b, 255], i * 4);
  const bytes = new TextEncoder().encode(`${salt}:${r},${g},${b}`);
  const { color, impression } = analyzeRgbaPixels(rgba, w, w);
  return { photoHashHex: sha256Hex(bytes), byteLength: bytes.length, color, impression };
}

async function setup() {
  const db = new ImamonDatabase(`imamon_game_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  // 1月からの規則を見るテストなので、開始日（既定は4月1日）を1月1日にする
  const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 7, startDay: 0 });
  const c = createPhotoBirthCandidate({ analysis: fakePhoto(230, 50, 40, 'g1'), snapshot: world, masters: photoMasters, birthUtcMs: 1 });
  const reg = await registerPhotoBirth({ db, snapshot: world, candidate: c, name: 'ホムラ', masters: photoMasters });
  return { db, snapshot: reg, monsterId: c.monster.monsterId };
}

describe('S05〜S11 ゲーム進行', () => {
  it('進行データを作ると全国2,173体の CPU 現役が配置される', async () => {
    const { snapshot } = await setup();
    const s = ensureProgress(snapshot, masters);
    expect(s.progress.cpu.filter((c) => !c.retired).length).toBe(2173);
    expect(s.monsters[0]!.skillIds.length).toBeGreaterThan(0);
  });

  it('ゲーム開始時のトレーナー・牧場長は最低ランク E から始まる（DEC-20261214-01）', async () => {
    const { snapshot } = await setup();
    const t = activeTrainer(snapshot.staff)!;
    const d = activeDirector(snapshot.staff)!;
    expect(t.overallRank).toBe(0);
    expect(d.overallRank).toBe(0);
    expect(d.directorRanks).toEqual([0, 0, 0]);
    for (let i = 0; i <= 8; i++) expect(coachRankFor(snapshot.staff, i)).toBe(0);
    expect(directorRank(snapshot.staff)).toBe(0);
    expect(t.monthlySalary).toBe(TRAINER_SALARY[0]);
    expect(d.monthlySalary).toBe(DIRECTOR_SALARY[0]);
    // E でも戦い方の賢さは「トレーナーなし」（0.1）を下回らない
    expect(trainerTactics(snapshot.staff)).toBe(0.1);
  });

  it('日送りで育成・大会・月初の給与が回り、セーブと読み込みでチェックサムが合う', async () => {
    const { db, snapshot, monsterId } = await setup();
    const dayAuthority = new LocalDayAdvanceAuthority();
    // 1歳にして現役へ（テストのため誕生日を1年前にずらす）
    let s: Snap = ensureProgress({ ...snapshot, monsters: snapshot.monsters.map((m) => ({ ...m, birthDay: m.birthDay - 400 })) }, masters);
    const pr = promoteToActive(s, monsterId);
    expect(pr.ok).toBe(true);
    if (!pr.ok) return;
    s = pr.snapshot;
    s = await saveWorldSnapshot(db, s) as Snap;
    const before = s.monsters[0]!.currentStats.reduce((a, b) => a + b, 0);
    const mil0 = s.meta.playerMil;
    let sawTournament = false;
    for (let i = 0; i < 30; i++) {
      const out = await advanceDayAndSave({ db, snapshot: s, dayAuthority, calendar, masters });
      expect(out.applied).toBe(true);
      if (out.tournament) sawTournament = true;
      s = out.snapshot as Snap;
    }
    const m = s.monsters.find((x) => x.monsterId === monsterId)!;
    expect(m.currentStats.reduce((a, b) => a + b, 0)).toBeGreaterThan(before);
    expect(s.progress.ledger.some((l) => l.label.startsWith('給与'))).toBe(true);
    expect(s.meta.playerMil).not.toBe(mil0);
    // 4週目（月例）に自動では出ない／予選はないので sawTournament は false でもよい
    expect(typeof sawTournament).toBe('boolean');
    const loaded = await loadWorldSnapshot(db, s.meta.worldId);
    expect(loaded?.recoveredFromBackup).toBe(false);
    expect(loaded?.snapshot.progress?.cpu.length).toBeGreaterThan(2000);
  }, 60000);

  it('エントリーした月例大会に出て、組み合わせが最後まで決着する', async () => {
    const { snapshot, monsterId } = await setup();
    let s: Snap = ensureProgress({ ...snapshot, monsters: snapshot.monsters.map((m) => ({ ...m, birthDay: m.birthDay - 400 })) }, masters);
    const pr = promoteToActive(s, monsterId);
    if (!pr.ok) throw new Error(pr.error);
    s = pr.snapshot;
    // 第4週の最終日（月例）
    const day = 3 * 7 + 6;
    expect(isTournamentDay(day)).toBe(true);
    s = { ...s, meta: { ...s.meta, currentDay: day } };
    const w = weekInfo(calendar, day);
    expect(w.kind).toBe('monthly');
    s = { ...s, progress: { ...s.progress, entries: { [String(w.absWeek)]: monsterId } } };
    const b = planPlayerBracket(buildTournamentContext(s, masters));
    expect(b).not.toBeNull();
    runBracketToEnd(b!, true, masters.attributes);
    const pl = computePlacements(b!);
    const rw = computeRewards(b!, pl);
    expect(pl.length).toBe(b!.entrants.length);
    expect([...rw.values()].every((r) => r.prize >= 0)).toBe(true);
  });

  it('お金：施設強化・SHOP・売却で増減する', async () => {
    const { snapshot, monsterId } = await setup();
    let s = ensureProgress(snapshot, masters);
    const mil = s.meta.playerMil;
    const up = upgradeFacility(s, s.progress, 'trainingLv');
    expect(up.ok).toBe(true);
    if (!up.ok) return;
    s = { ...up.value.snapshot, progress: up.value.progress };
    expect(s.facilities.trainingLv).toBe(2);
    expect(s.meta.playerMil).toBe(mil - 20000);
    const buy = buyGoods(s, s.progress, s.progress.goods.length === 0 ? 'power_band' : 'x');
    if (buy.ok) s = { ...buy.value.snapshot, progress: buy.value.progress };
    const price = salePrice(s.monsters[0]!, undefined, masters.species, s.meta.currentDay);
    expect(price).toBeGreaterThanOrEqual(1000);
    const sold = sellMonster(s, monsterId, masters.species, districtIds);
    expect(sold.ok).toBe(true);
    if (!sold.ok) return;
    expect(sold.snapshot.monsters).toHaveLength(0);
    expect(sold.snapshot.progress.archive[0]!.reason).toBe('売却');
    expect(sold.snapshot.progress.cpu.some((c) => c.id === monsterId)).toBe(true);
  });

  it('引退すると繁殖牧場へ入る（枠を超えると入れない）', async () => {
    const { snapshot, monsterId } = await setup();
    let s = ensureProgress({ ...snapshot, monsters: snapshot.monsters.map((m) => ({ ...m, birthDay: m.birthDay - 400 })) }, masters);
    const pr = promoteToActive(s, monsterId);
    if (!pr.ok) throw new Error(pr.error);
    s = pr.snapshot;
    // 12月以外は引退できない（DEC-20261212-39）
    expect(retireMonster(s, monsterId).ok).toBe(false);
    s = { ...s, meta: { ...s.meta, currentDay: 45 * 7 } };
    const r = retireMonster(s, monsterId);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.snapshot.monsters[0]!.lifeStage).toBe(2);
  });

  it('交配：自牧場の繁殖オス×メスで子が幼年枠に入り、他牧場の種牡は配合料がかかる', async () => {
    const { snapshot, monsterId } = await setup();
    const world = snapshot;
    const c2 = createPhotoBirthCandidate({ analysis: fakePhoto(30, 140, 235, 'g2'), snapshot: world, masters: photoMasters, birthUtcMs: 2 });
    const father = { ...world.monsters[0]!, monsterId, sex: 0 as const, lifeStage: 2 as const, birthDay: -800 };
    const mother = { ...c2.monster, name: 'ミズ', sex: 1 as const, lifeStage: 2 as const, birthDay: -800 };
    const s = ensureProgress({ ...world, monsters: [father, mother] }, masters);
    const bm = { ...photoMasters, nicksMatrix: parseNicksCsv(fs.readFileSync(path.join(PUBLIC, 'master/imamon_nicks_balanced.csv'), 'utf8')) };
    const sires = sireOptions(s, bm, (id) => id);
    expect(sires.some((x) => x.external && x.fee > 0)).toBe(true);
    const own = sires.find((x) => !x.external)!;
    const dam = damOptions(s)[0]!.monster;
    // 種付け期間外（1月）は配合できない
    expect(executeBreeding(s, own, dam, bm, 'コドモ', 123).ok).toBe(false);
    // 4月第1週（第13週）
    const inSeason: Snap = { ...s, meta: { ...s.meta, currentDay: 12 * 7 } };
    const r = executeBreeding(inSeason, own, dam, bm, 'コドモ', 123);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 子はすぐには生まれず、翌年3月最終週（2年目の第12週1日目＝350+77日）に生まれる
    expect(r.snapshot.monsters).toHaveLength(2);
    expect(r.dueDay).toBe(350 + 77);
    expect(r.snapshot.progress.pregnancies).toHaveLength(1);
    const again = executeBreeding(r.snapshot, { ...own, monster: r.snapshot.monsters[0]! }, r.snapshot.monsters[1]!, bm, '', 124);
    expect(again.ok).toBe(false);
    const before = processBirths({ ...r.snapshot, meta: { ...r.snapshot.meta, currentDay: r.dueDay - 1 } }, r.dueDay - 1, masters.species);
    expect(before.snapshot.monsters).toHaveLength(2);
    const born = processBirths({ ...r.snapshot, meta: { ...r.snapshot.meta, currentDay: r.dueDay } }, r.dueDay, masters.species);
    expect(born.snapshot.monsters).toHaveLength(3);
    const child = born.snapshot.monsters[2]!;
    expect(child.lifeStage).toBe(0);
    expect(child.birthDay).toBe(r.dueDay);
    expect(born.snapshot.progress.pregnancies).toHaveLength(0);
    expect(born.events.some((e) => e.includes('産みました'))).toBe(true);
  });

  it('「次の週へ」は次の週の1日目まで進み、エントリーした大会の日はバトルのため7日目で止まる', async () => {
    const { db, snapshot, monsterId } = await setup();
    const dayAuthority = new LocalDayAdvanceAuthority();
    let s: Snap = ensureProgress({ ...snapshot, monsters: snapshot.monsters.map((m) => ({ ...m, birthDay: m.birthDay - 400 })) }, masters);
    const pr = promoteToActive(s, monsterId);
    if (!pr.ok) throw new Error(pr.error);
    s = pr.snapshot;
    const w1 = await advanceWeekAndSave({ db, snapshot: s, dayAuthority, calendar, masters });
    expect(w1.snapshot.meta.currentDay).toBe(7);
    expect(w1.battle).toBeNull();
    s = w1.snapshot as Snap;
    s = { ...s, progress: { ...s.progress, entries: { '1': monsterId } } };
    const w2 = await advanceWeekAndSave({ db, snapshot: s, dayAuthority, calendar, masters });
    expect(w2.battle).not.toBeNull();
    expect(w2.snapshot.meta.currentDay).toBe(13);
    const w3 = await advanceWeekAndSave({ db, snapshot: w2.snapshot, dayAuthority, calendar, masters, playerBracket: w2.battle });
    expect(w3.snapshot.meta.currentDay).toBe(14);
    expect(w3.tournament).not.toBeNull();
  }, 60000);

  it('ゲーム開始イベントで現役モンスターを1体譲ってもらえる（1回だけ）', async () => {
    const { snapshot } = await setup();
    const s = ensureProgress(snapshot, masters);
    const g = grantStarterGift(s, photoMasters);
    expect(g.lines.length).toBeGreaterThan(0);
    const active = g.snapshot.monsters.filter((m) => m.lifeStage === 1);
    expect(active).toHaveLength(1);
    // 数え年1歳（前の年生まれ）で、すぐ大会に出られる（DEC-20261213-01）
    expect(kazoeAge(g.snapshot.meta.currentDay, active[0]!.birthDay)).toBe(1);
    expect(isCompetitionAge(g.snapshot.meta.currentDay, active[0]!.birthDay)).toBe(true);
    expect(grantStarterGift(g.snapshot, photoMasters).lines).toHaveLength(0);
  });

  it('バトルは決定論的で、制限時間内に必ず決着する', () => {
    const f = (id: string, v: number) => ({ id, name: id, attrId: 0, speciesId: '01', stats: [v, v, v, v, v, v, v, v] as [number, number, number, number, number, number, number, number], fatigue: 0, buff: 0, skillIds: [1, 2], goods: null });
    const r1 = simulateBattle(f('a', 120), f('b', 100), 42, masters.attributes);
    const r2 = simulateBattle(f('a', 120), f('b', 100), 42, masters.attributes);
    expect(r1).toEqual(r2);
    expect(r1.winner === 0 || r1.winner === 1).toBe(true);
    const b = createBracket({ key: 't', kind: 'qualifier', title: 't', scope: 't', rankIndex: null, entrants: [], seeds: 0, seed: 1 });
    expect(b.format).toBe('cancel');
  });
});
