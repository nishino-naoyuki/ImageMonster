import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { damOptions, executeBreeding, sireOptions } from '../../src/app/breeding.ts';
import { buyOfferedDam, damOfferCandidates, needsDamOffer } from '../../src/app/damOffer.ts';
import { nextGameEvent } from '../../src/app/gameEvents.ts';
import { advanceWeekAndSave, startNewGame } from '../../src/app/gameSession.ts';
import { JUVENILE_SLOT_MAX, countJuveniles, createPhotoBirthCandidate, registerPhotoBirth } from '../../src/app/photoBirth.ts';
import { sha256Hex } from '../../src/core/photo/hashUtils.ts';
import { analyzeRgbaPixels } from '../../src/core/photo/photoAnalyzerCore.ts';
import { grantStarterGift } from '../../src/app/starterGift.ts';
import { GAME_START_DAY, isBreedingSeason } from '../../src/core/game/breedingCycle.ts';
import { isCpuActive } from '../../src/core/game/cpuWorld.ts';
import { ensureProgress, type GameMasters, type Snap } from '../../src/core/game/dayProcessor.ts';
import { OPENING_SECTIONS, TUTORIAL_STEPS, currentTutorialStep, finishOpening, isOpeningActive, openingPages, startTutorial, tutorialAct, tutorialHoldsDamOffer, tutorialHoldsHomeEvents, tutorialNext, tutorialSkip, tutorialText, withOpening, type TutorialStepId } from '../../src/core/game/tutorial.ts';
import { parseNicksCsv } from '../../src/core/master/masterValidator.ts';
import type { PhotoMonsterMasters } from '../../src/core/photo/photoMonsterGenerator.ts';
import type { CalendarMaster, RegionsDistrictsMaster } from '../../src/core/types/master.ts';
import { dayToCalendarDate } from '../../src/core/types/world.ts';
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

/** App の新規ゲームと同じ手順（開始日は既定のまま） */
async function newGame() {
  const db = new ImamonDatabase(`imamon_tut_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  const world = await startNewGame({ db, regions, input: { playerName: 'ナオ', centerName: 'イマモン牧場', districtId: 'D13' }, seed: 5 });
  return { db, s: startTutorial(grantStarterGift(ensureProgress(world, masters), photoMasters).snapshot) };
}
/** 1色だけの画像（RGBA） */
const solidPixels = (w: number, h: number, [r, g, b]: [number, number, number]) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([r, g, b, 255], i * 4);
  return px;
};
const atStep = (s: Snap, step: TutorialStepId): Snap => ({ ...s, progress: { ...s.progress, tutorial: { ...s.progress.tutorial!, step } } });

describe('4月1日開始', () => {
  it('1年目4月1日（種付け期間の初日）から始まり、3月生まれの CPU の子が幼年でいる', async () => {
    const { s } = await newGame();
    expect(s.meta.currentDay).toBe(GAME_START_DAY);
    expect(dayToCalendarDate(s.meta.currentDay)).toMatchObject({ year: 1, month: 4, weekInMonth: 1, dayOfWeek: 1 });
    expect(isBreedingSeason(s.meta.currentDay)).toBe(true);
    expect(isBreedingSeason(s.meta.currentDay - 1)).toBe(false);
    // 全国の現役の数は変わらず、幼年が足されている。出産の二重予約はない
    const active = s.progress.cpu.filter((c) => isCpuActive(c, s.meta.currentDay));
    expect(active).toHaveLength(2173);
    const babies = s.progress.cpu.filter((c) => c.birthDay === 77);
    expect(babies.length).toBeGreaterThan(0);
    expect(babies.every((c) => isCpuActive(c, 350) && !isCpuActive(c, 349))).toBe(true);
    expect(new Set(s.progress.cpu.map((c) => c.id)).size).toBe(s.progress.cpu.length);
    expect(s.progress.cpuBirths).toEqual([]);
  });
});

describe('チュートリアルと箱庭', () => {
  it('最初の週はイベントを待たせ、週を進めると種付けの案内と繁殖メスの販売が出る', async () => {
    const { db, s } = await newGame();
    expect(nextGameEvent(s, { ...masters, ...photoMasters })?.id).toBe('G01');
    expect(needsDamOffer(s)).toBe(true);
    expect(tutorialHoldsHomeEvents(s)).toBe(true);
    let cur = tutorialNext(s);
    for (const a of ['openTraining'] as const) cur = tutorialAct(cur, a);
    // 能力の見かた（説明だけ、2026-12-20）
    expect(cur.progress.tutorial?.step).toBe('stats');
    cur = tutorialNext(cur);
    for (const a of ['choosePlan', 'openTournament', 'enterTournament', 'openShop', 'buyGoods', 'equipGoods'] as const) cur = tutorialAct(cur, a);
    expect(cur.progress.tutorial?.step).toBe('advanceWeek');
    expect(tutorialHoldsHomeEvents(cur)).toBe(true);
    const out = await advanceWeekAndSave({ db, snapshot: cur, dayAuthority: new LocalDayAdvanceAuthority(), calendar, masters });
    expect(out.battle).toBeNull();
    cur = tutorialAct(out.snapshot as Snap, 'advanceWeek');
    // 大会のあとは、牧場長が繁殖用のメスの話をしてから販売を出す（2026-12-19）
    expect(cur.progress.tutorial?.step).toBe('buyDam');
    expect(dayToCalendarDate(cur.meta.currentDay)).toMatchObject({ month: 4, weekInMonth: 2 });
    expect(tutorialHoldsHomeEvents(cur)).toBe(false);
    expect(needsDamOffer(cur)).toBe(true);
    expect(tutorialHoldsDamOffer(cur)).toBe(true);
    expect(tutorialText(cur, 'buyDam')).toContain('繁殖用のメスを紹介');
    cur = tutorialNext(cur);
    expect(cur.progress.tutorial?.step).toBe('openBreeding');
    expect(tutorialHoldsDamOffer(cur)).toBe(false);
  }, 60000);

  it('案内の途中でも、始めた週が過ぎたらイベントを待たせない。スキップしたらすぐ出す', async () => {
    const { s } = await newGame();
    expect(tutorialHoldsHomeEvents({ ...s, meta: { ...s.meta, currentDay: GAME_START_DAY + 7 } })).toBe(false);
    expect(tutorialHoldsHomeEvents(tutorialSkip(s))).toBe(false);
  });

  it('繁殖用のメスの販売は、案内中は大会のあとの説明まで待たせる（オープニング中も）。スキップ・4週たったら待たせない', async () => {
    const { s } = await newGame();
    expect(tutorialHoldsDamOffer(withOpening(s))).toBe(true);
    expect(tutorialHoldsDamOffer(s)).toBe(true);
    // 週が変わっても、案内が大会のところなら待たせる
    const nextWeek = { ...atStep(s, 'advanceWeek'), meta: { ...s.meta, currentDay: GAME_START_DAY + 7 } };
    expect(tutorialHoldsDamOffer(nextWeek)).toBe(true);
    expect(tutorialHoldsDamOffer({ ...nextWeek, meta: { ...s.meta, currentDay: GAME_START_DAY + 28 } })).toBe(false);
    expect(tutorialHoldsDamOffer(tutorialSkip(s))).toBe(false);
    expect(tutorialHoldsDamOffer(atStep(s, 'breed'))).toBe(false);
  });

  it('4月に買ったメスで種付けでき、出産は翌年3月最終週と案内する', async () => {
    const { s } = await newGame();
    const bought = buyOfferedDam(s, damOfferCandidates(s, photoMasters)[0]!);
    if (!bought.ok) throw new Error(bought.error);
    const cur = atStep(bought.snapshot, 'breed');
    expect(tutorialText(cur, 'breed')).toContain('記録室');
    const bm = { ...photoMasters, nicksMatrix: parseNicksCsv(fs.readFileSync(path.join(PUBLIC, 'master/imamon_nicks_balanced.csv'), 'utf8')) };
    const r = executeBreeding(cur, sireOptions(cur, bm, (id) => id)[0]!, damOptions(cur)[0]!.monster, bm, 'コドモ', 1);
    if (!r.ok) throw new Error(r.error);
    const after = tutorialAct(r.snapshot, 'breed');
    expect(after.progress.tutorial?.step).toBe('birth');
    expect(tutorialText(after, 'birth')).toContain('2年目 3月 第4週');
  });

  it('メスを買わなかったとき・種付け期間外でも、できないことを伝えて「次へ」で進める', async () => {
    const { s } = await newGame();
    const breed = atStep(s, 'breed');
    expect(tutorialText(breed, 'breed')).toContain('メスが繁殖牧場にいない');
    expect(tutorialNext(breed).progress.tutorial?.step).toBe('birth');
    expect(tutorialText(breed, 'birth')).toContain('2年目 3月 第4週');
    const june: Snap = { ...breed, meta: { ...breed.meta, currentDay: 20 * 7 } };
    expect(tutorialText(june, 'openBreeding')).toContain('期間外');
    expect(tutorialText(june, 'breed')).toContain('季節が来たら');
    expect(tutorialText(june, 'birth')).not.toContain('今種付けすると');
  });

  it('出産の時期の次に写真誕生の画面へ案内し、1体登録すると最後のステップへ進む', async () => {
    const { db, s } = await newGame();
    const open = tutorialNext(atStep(s, 'birth'));
    expect(open.progress.tutorial?.step).toBe('openPhotoBirth');
    expect(tutorialText(open, 'openPhotoBirth')).toContain('「写真から誕生」を選んで');
    // ほかの操作では進まず、写真誕生の画面を開くと進む
    expect(tutorialAct(open, 'breed')).toBe(open);
    const reg = tutorialAct(open, 'openPhotoBirth');
    expect(reg.progress.tutorial?.step).toBe('photoRegister');
    const text = tutorialText(reg, 'photoRegister');
    expect(text).toContain('幼年枠に登録する');
    expect(text).toContain('保存されません');
    expect(text.split('\n')).toHaveLength(4);
    // 幼年枠の数は写真誕生の画面（app/photoBirth.ts）と同じ数え方・同じ上限
    expect(JUVENILE_SLOT_MAX).toBe(3);
    expect(text).toContain(`今 ${countJuveniles(reg)} / ${JUVENILE_SLOT_MAX}`);

    // 実際に写真から1体誕生させて登録する（App と同じ順：登録 → チュートリアルを進めて保存）
    const bytes = new TextEncoder().encode('tutorial-photo');
    const analysis = { photoHashHex: sha256Hex(bytes), byteLength: bytes.length, ...analyzeRgbaPixels(solidPixels(64, 48, [255, 90, 60]), 64, 48) };
    const cand = createPhotoBirthCandidate({ analysis, snapshot: reg, masters: photoMasters, birthUtcMs: 1_797_000_000_000 });
    const saved = await registerPhotoBirth({ db, snapshot: reg, candidate: cand, name: 'ハジメ', masters: photoMasters });
    const done = tutorialAct({ ...(saved as Snap), progress: reg.progress }, 'photoRegister');
    expect(done.progress.tutorial?.step).toBe('finish');
    await saveWorldSnapshot(db, done);
    const back = ensureProgress((await loadWorldSnapshot(db, s.meta.worldId))!.snapshot, masters);
    expect(back.progress.tutorial?.step).toBe('finish');
    expect(back.monsters.some((m) => m.name === 'ハジメ' && m.lifeStage === 0)).toBe(true);
    expect(countJuveniles(back)).toBe(countJuveniles(reg) + 1);
  });

  it('写真を選ばずに戻ったとき・幼年枠がいっぱいのときも、ホームの「次へ」で先へ進める', async () => {
    const { s } = await newGame();
    const reg = atStep(s, 'photoRegister');
    expect(TUTORIAL_STEPS.find((x) => x.id === 'photoRegister')!.screens).toContain('home');
    expect(tutorialNext(reg).progress.tutorial?.step).toBe('finish');
    const adult = s.monsters.find((m) => m.centerId === s.playerCenter.centerId)!;
    const babies = [1, 2, 3].map((i) => ({ ...adult, monsterId: `baby-${i}`, lifeStage: 0 as const }));
    const full: Snap = { ...s, monsters: [...s.monsters, ...babies] };
    expect(countJuveniles(full)).toBeGreaterThanOrEqual(JUVENILE_SLOT_MAX);
    expect(tutorialText(atStep(full, 'openPhotoBirth'), 'openPhotoBirth')).toContain('幼年枠がいっぱい');
    expect(tutorialText(atStep(full, 'photoRegister'), 'photoRegister')).toContain('枠が空いてから');
    expect(tutorialNext(atStep(full, 'openPhotoBirth')).progress.tutorial?.step).toBe('photoRegister');
  });

  it('「1週進める」の案内で、時間進行チケットの使い方を説明する（2026-12-20）', async () => {
    const { s } = await newGame();
    expect(tutorialText(s, 'advanceWeek')).toContain('時間進行チケットを1枚使います');
    expect(tutorialText(s, 'advanceWeek', null)).not.toContain('チケット');
  });

  it('グッズの案内：SHOP でクリティカルリングを1つ買って装備する（2026-12-20）', async () => {
    const { s } = await newGame();
    expect(tutorialText(s, 'buyGoods')).toContain('試しに「クリティカルリング」を買ってみましょう');
    let cur = atStep(s, 'openShop');
    cur = tutorialAct(cur, 'openShop');
    expect(cur.progress.tutorial?.step).toBe('buyGoods');
    expect(tutorialAct(cur, 'equipGoods')).toBe(cur);
    cur = tutorialAct(tutorialAct(cur, 'buyGoods'), 'equipGoods');
    expect(cur.progress.tutorial?.step).toBe('advanceWeek');
  });

  it('進行は保存して再開でき、スキップ後に読み直しても出ない', async () => {
    const { db, s } = await newGame();
    const mid = tutorialAct(tutorialNext(s), 'openTraining');
    await saveWorldSnapshot(db, mid);
    const a = await loadWorldSnapshot(db, s.meta.worldId);
    expect(ensureProgress(a!.snapshot, masters).progress.tutorial).toEqual({ status: 'active', step: 'stats', startDay: GAME_START_DAY });
    await saveWorldSnapshot(db, tutorialSkip(mid));
    const b = await loadWorldSnapshot(db, s.meta.worldId);
    expect(b!.recoveredFromBackup).toBe(false);
    expect(ensureProgress(b!.snapshot, masters).progress.tutorial?.status).toBe('skipped');
  });

  it('旧セーブ（tutorial なし・進行データなし）には「出さない」状態を補い、ほかは変えない', async () => {
    const { s } = await newGame();
    const { tutorial: _t, ...old } = s.progress;
    const filled = ensureProgress({ ...s, progress: old }, masters);
    expect(filled.progress.tutorial?.status).toBe('none');
    expect({ ...filled.progress, tutorial: undefined }).toEqual({ ...old, tutorial: undefined });
    const { progress: _p, ...bare } = s;
    expect(ensureProgress(bare, masters).progress.tutorial?.status).toBe('none');
  });
});

describe('オープニング（牧場長のイマモンの説明、2026-12-19）', () => {
  it('新規ゲームはオープニングから始まり、見終えるとトレーナーのあいさつへ進む', async () => {
    const { s } = await newGame();
    const opened = withOpening(s);
    expect(isOpeningActive(opened.progress.tutorial)).toBe(true);
    // オープニングの間はチュートリアルのステップを出さず、操作でも進まない
    expect(currentTutorialStep(opened.progress.tutorial)).toBeNull();
    expect(tutorialAct(opened, 'openTraining')).toBe(opened);
    expect(withOpening(opened)).toBe(opened);
    const done = finishOpening(opened);
    expect(isOpeningActive(done.progress.tutorial)).toBe(false);
    expect(done.progress.tutorial).toEqual({ status: 'active', step: 'welcome', startDay: GAME_START_DAY });
    expect(currentTutorialStep(done.progress.tutorial)?.id).toBe('welcome');
    expect(finishOpening(done)).toBe(done);
    // 「次へ」でもオープニングだけが終わる（チュートリアルは最初から）
    expect(tutorialNext(opened).progress.tutorial).toEqual(done.progress.tutorial);
  });

  it('「ようこそ！イマモンの世界へ」から始まり、世界観・流れ・目的・年間行事の順に話す', async () => {
    const { s } = await newGame();
    const pages = openingPages(withOpening(s));
    expect(pages[0]!.text.startsWith('ようこそ！ イマモンの世界へ！')).toBe(true);
    expect(pages[0]!.text).toContain('ナオさん');
    expect(pages[0]!.text).toContain('「イマモン牧場」');
    const order = OPENING_SECTIONS.map((x) => x.id);
    const seen = [...new Set(pages.map((p) => p.section))];
    expect(seen).toEqual(order);
    // 贈りもの（G01）がまだなら、最後にお客さんの話をしてつなぐ
    expect(pages.at(-1)!.text).toContain('お客さん');
    const afterGift = { ...s, progress: { ...s.progress, eventLog: [{ k: 'G01', w: 0 }] } };
    expect(openingPages(afterGift).at(-1)!.text).not.toContain('お客さん');
  });

  it('スキップしたチュートリアルや旧セーブにはオープニングを付けない', async () => {
    const { s } = await newGame();
    const skipped = tutorialSkip(s);
    expect(withOpening(skipped)).toBe(skipped);
    expect(isOpeningActive(skipped.progress.tutorial)).toBe(false);
  });
});
