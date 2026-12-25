/**
 * 1日分のゲーム進行（S05〜S11 の日送り）。
 *   processDay：今日（meta.currentDay）の行動を実行する（育成・休養・技習得・出演・大会・加齢・寿命・CPU箱庭）
 *   startNewDay：日付が進んだ直後の処理（月初の給与・スポンサー・メディア依頼、年初の集計、スタッフ候補の入れ替え）
 * 日付そのものを進めるのは既存の advanceOneDay（冪等キー・怪我日数の減算）。
 */
import { monsterToPedigreeEntry, type PedigreeEntry } from '../genetics/pedigreeService.ts';
import { Mulberry32Rng, type ISeededRng } from '../rng/seededRng.ts';
import type { AttributeDef, CalendarMaster, RegionsDistrictsMaster, SpeciesDef } from '../types/master.ts';
import type { MonsterEntity, StatTuple8 } from '../types/monster.ts';
import { dayToCalendarDate, type StaffOverallRank, type StaffRecord, type WorldSnapshot } from '../types/world.ts';
import type { BreedingMasters } from '../genetics/breedingService.ts';
import { BIRTH_DAY_IN_YEAR, isBreedingSeason, nextBirthDay } from './breedingCycle.ts';
import { runCpuBreeding } from './cpuBreeding.ts';
import { recordRemovedOffspring } from './cpuOffspringLog.ts';
import { markDexSeen } from './dex.ts';
import { cpuDailyStep, estimateCpuRetirements, initCpuWorld, isCpuActive, spawnCpuBirths } from './cpuWorld.ts';
import { achievementScore, applyMoney, emptyCareer, generateStaffMarket, monthlySettlement, rollMediaOffers, wearGoods } from './economy.ts';
import { applyAgingDecline, applyUntrainedDecline, computeTrainingGain, restRecovery, rollInjury } from './growth.ts';
import {
  activeCapacity,
  isCompetitionAge,
  DAYS_PER_YEAR,
  INTENSITY_FATIGUE,
  MEDIA_FATIGUE,
  MEDIA_OFFERS,
  scoreToRank,
  SKILL_LEARN_DAYS,
  SKILL_LEARN_FATIGUE,
  STAT_NAMES,
  COACH_UNLOCK,
  PLAYER_TRAINING_VOLUME,
  type Intensity
} from './rules.ts';
import { autoEquip, INITIAL_SKILL_IDS, skillById, skillLearnChance, skillLearnDays } from './skills.ts';
import type { ArchiveRecord, DailyPlan, GameProgress } from './state.ts';
import { absWeekOf, hashSeed, isTournamentDay, progenyPoints, weekInfo, type Bracket } from './tournament.ts';
import { defaultTutorial } from './tutorial.ts';
import { healRivalPair, isProtectedDelegate, protectAceLifespan, replaceRetiredAce, tallyRivalDay } from './rival.ts';
import { equippedGoodsDef, resolveTournamentDay, type DayTournamentContext, type PlayerTournamentResult } from './tournamentDay.ts';

export interface GameMasters {
  calendar: CalendarMaster;
  regions: RegionsDistrictsMaster;
  species: SpeciesDef[];
  attributes: AttributeDef[];
  /**
   * CPU 牧場の種付けの配合計算に使うマスター（外見・ニックス、DEC-20261220-16）。
   * 無いときは、CPU の子は牧場の区分でくじで作る（親は持たない）
   */
  breeding?: BreedingMasters;
}

export type Snap = WorldSnapshot & { progress: GameProgress };

const round2 = (v: number) => Math.round(v * 100) / 100;
/** 選んだ練習を続けていても、疲労がこの値以上ならトレーナーが休ませる【仮決め】 */
export const TRAINER_STOP_FATIGUE = 80;

// ───────────────────────── 初期化 ─────────────────────────

function normalizeMonster(m: MonsterEntity): MonsterEntity {
  if (m.skillIds.length > 0 && m.equippedSkillIds.length > 0) return m;
  const skillIds = m.skillIds.length > 0 ? m.skillIds : [...INITIAL_SKILL_IDS];
  return { ...m, skillIds, equippedSkillIds: autoEquip(skillIds, m.equippedSkillIds) };
}

/** 旧セーブ（progress なし）や新規箱庭に、進行データを用意する */
export function ensureProgress(snapshot: WorldSnapshot, masters: GameMasters): Snap {
  const monsters = snapshot.monsters.map(normalizeMonster);
  if (snapshot.progress) {
    // 旧セーブ：途中のゲームにチュートリアルは出さない
    const p = snapshot.progress.tutorial ? snapshot.progress : { ...snapshot.progress, tutorial: defaultTutorial() };
    // 旧セーブ：CPU の出産予定が無ければ用意する（今年の3月最終週より前のときだけ）
    if (p.cpuBirths === undefined) {
      return { ...snapshot, monsters, progress: { ...p, cpuBirths: initialCpuBirths(p.cpu, snapshot.meta.currentDay) } };
    }
    return { ...snapshot, monsters, progress: p };
  }
  const day = snapshot.meta.currentDay;
  const rng = new Mulberry32Rng(hashSeed(snapshot.meta.worldId, 'cpu-world'));
  const init = initCpuWorld({ rng, regions: masters.regions, species: masters.species, today: day });
  // 今年の3月最終週を過ぎて始まる（4月1日開始）ときは、その週に生まれたはずの CPU の子を最初から幼年として置く。
  // 置かないと、翌年の1月に1歳になる CPU がいなくなり、全国の現役が減ってしまう
  const birthDay = Math.floor(day / DAYS_PER_YEAR) * DAYS_PER_YEAR + BIRTH_DAY_IN_YEAR;
  const { cpu, seq } =
    day > birthDay
      ? spawnCpuBirths({
          rng: new Mulberry32Rng(hashSeed(snapshot.meta.worldId, 'cpu-birth-init')),
          cpu: init.cpu,
          seq: init.seq,
          counts: estimateCpuRetirements(init.cpu, day),
          species: masters.species,
          today: birthDay
        })
      : init;
  const careers: GameProgress['careers'] = {};
  for (const m of monsters) careers[m.monsterId] = emptyCareer();
  const progress: GameProgress = {
    version: 1,
    cpu,
    cpuSeq: seq,
    plans: {},
    entries: {},
    playerHist: {},
    careers,
    tournamentLog: [],
    ledger: [],
    sponsors: [],
    sponsorAchieved: {},
    goods: [],
    goodsSeq: 0,
    archive: [],
    hall: [],
    mediaOffers: [],
    staffMarket: generateStaffMarket(new Mulberry32Rng(hashSeed(snapshot.meta.worldId, 'staff', 0)), Math.floor(day / 7)),
    staffMarketWeek: Math.floor(day / 7),
    qualifiers: [],
    census: null,
    skillProgress: {},
    rescueOffered: false,
    selectionNotified: [],
    mediaFirst: {},
    lastMonthlyDay: day,
    pregnancies: [],
    cpuBirths: initialCpuBirths(cpu, day),
    tutorial: defaultTutorial()
  };
  const s: Snap = { ...snapshot, monsters, progress };
  return { ...s, progress: { ...progress, census: buildCensus(s, Math.floor(day / DAYS_PER_YEAR) + 1) } };
}

/**
 * 最初の3月最終週に生まれる CPU の数【仮決め】：前の年の12月に引退した数の代わりに、今年の12月の引退見込みを使う。
 * こうしないと、最初の引退から2年後まで全国の現役が減ったままになる。
 */
function initialCpuBirths(cpu: GameProgress['cpu'], day: number): NonNullable<GameProgress['cpuBirths']> {
  if (day % DAYS_PER_YEAR > BIRTH_DAY_IN_YEAR) return [];
  return [{ dueDay: nextBirthDay(day), counts: estimateCpuRetirements(cpu, day) }];
}

function buildCensus(s: Snap, year: number): NonNullable<GameProgress['census']> {
  const day = s.meta.currentDay;
  const counts: Record<string, number> = {};
  for (const c of s.progress.cpu) if (isCpuActive(c, day)) counts[c.district] = (counts[c.district] ?? 0) + 1;
  for (const m of s.monsters) {
    if (m.lifeStage === 1 && isCompetitionAge(day, m.birthDay)) counts[s.playerCenter.areaId] = (counts[s.playerCenter.areaId] ?? 0) + 1;
  }
  return { year, counts, national: Object.values(counts).reduce((a, b) => a + b, 0) };
}

// ───────────────────────── スタッフ・育成の補助 ─────────────────────────

export function activeTrainer(staff: StaffRecord[]): StaffRecord | undefined {
  return staff.find((s) => s.role === 1 && s.status === 1);
}
/**
 * 戦い方の賢さ（0〜1）：トレーナーの総合ランク E〜S を 0〜1 に（ランク÷5）。トレーナーがいなければ 0.1。
 * E（÷5 で 0）も 0.1 にそろえる：初期トレーナーが E になったため、いないより下がらないように（DEC-20261214-01）
 */
export function trainerTactics(staff: StaffRecord[]): number {
  const t = activeTrainer(staff);
  return t ? Math.max(0.1, t.overallRank / 5) : 0.1;
}
export function activeDirector(staff: StaffRecord[]): StaffRecord | undefined {
  return staff.find((s) => s.role === 2 && s.status === 1);
}
/** 能力 statIdx の指導ランク（トレーナーの指導力スコアから）。8 は技術指導 */
export function coachRankFor(staff: StaffRecord[], statIdx: number): StaffOverallRank {
  const t = activeTrainer(staff);
  if (!t) return 0;
  const score = t.coachingScores[statIdx];
  return score === undefined ? t.overallRank : scoreToRank(score);
}
export function directorRank(staff: StaffRecord[]): StaffOverallRank {
  const d = activeDirector(staff);
  return d ? (d.directorRanks?.[0] ?? d.overallRank) : 0;
}

export function trainingContext(s: WorldSnapshot, m: MonsterEntity, statIdx: number) {
  return {
    coachRank: coachRankFor(s.staff, statIdx),
    trainingLv: s.facilities.trainingLv,
    isJuvenile: m.lifeStage === 0,
    directorRank: directorRank(s.staff),
    nurseryLv: s.facilities.nurseryLv,
    volumeMult: PLAYER_TRAINING_VOLUME
  };
}

/** 「おまかせ」で選ぶ能力：上限に対していちばん伸びしろのある能力（内部計算・画面には出さない） */
function autoStat(s: WorldSnapshot, m: MonsterEntity, day: number): number {
  if (m.lifeStage === 0) return (day + m.birthDay) % 8;
  let best = 0;
  let bestRoom = -Infinity;
  for (let k = 0; k < 8; k++) {
    const cap = m.potentialStats[k]! * COACH_UNLOCK[coachRankFor(s.staff, k)];
    const room = (cap - m.currentStats[k]!) / Math.max(1, cap);
    if (room > bestRoom + 1e-9) {
      bestRoom = room;
      best = k;
    }
  }
  return best;
}

export function planOf(progress: GameProgress, monsterId: string): DailyPlan {
  return progress.plans[monsterId] ?? { kind: 'auto' };
}

// ───────────────────────── 今日の行動 ─────────────────────────

export interface DayProcessResult {
  snapshot: Snap;
  events: string[];
  /** 表示する1件（最後に戦った大会で、いちばん良い成績の個体） */
  tournament: PlayerTournamentResult | null;
  /** 自牧場の個体ごとの大会結果（複数の現役、DEC-20261212-50） */
  tournaments: PlayerTournamentResult[];
  /** 今日の行動の結果（S05 の「結果」表示用） */
  actions: { monsterId: string; text: string; gains: StatTuple8 | null; fatigueAfter: number; injury: string | null }[];
}

/** その週にエントリーしている個体ID（旧データの文字列にも対応） */
export function enteredIds(progress: GameProgress, absWeek: number): string[] {
  const v = progress.entries[String(absWeek)];
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

/** エントリーを付け外しした entries を返す */
export function withEntry(progress: GameProgress, absWeek: number, monsterId: string, on: boolean): GameProgress['entries'] {
  const ids = enteredIds(progress, absWeek).filter((x) => x !== monsterId);
  if (on) ids.push(monsterId);
  const entries = { ...progress.entries };
  if (ids.length > 0) entries[String(absWeek)] = ids;
  else delete entries[String(absWeek)];
  return entries;
}

/** 自牧場の現役すべて（大会・ランキング用、DEC-20261212-50） */
export function playerCompetitors(s: Snap, absWeek: number, withGoods = true) {
  const entered = new Set(enteredIds(s.progress, absWeek));
  return s.monsters
    .filter((m) => m.lifeStage === 1)
    .map((m) => ({
      monster: m,
      goods: withGoods ? equippedGoodsDef(s.progress.goods, m.monsterId) : null,
      hist: s.progress.playerHist[m.monsterId] ?? [],
      entered: entered.has(m.monsterId),
      // 戦い方の賢さ：トレーナーの総合ランク÷5（いなければ 0.1）DEC-20261213-18
      tactics: trainerTactics(s.staff)
    }));
}

function tournamentContext(s: Snap, masters: GameMasters): DayTournamentContext {
  const day = s.meta.currentDay;
  const week = weekInfo(masters.calendar, day);
  return {
    day,
    week,
    cpu: s.progress.cpu,
    regions: masters.regions,
    attributes: masters.attributes,
    species: masters.species,
    census: s.progress.census,
    qualifiers: s.progress.qualifiers,
    playerDistrict: s.playerCenter.areaId,
    players: playerCompetitors(s, week.absWeek),
    rngSeed: hashSeed(s.meta.worldId, 'tournament')
  };
}

/** S07・S08 用：今日の大会の文脈（日付は今日） */
export function buildTournamentContext(s: Snap, masters: GameMasters): DayTournamentContext {
  return tournamentContext(s, masters);
}

export function processDay(params: { snapshot: Snap; masters: GameMasters; playerBracket?: Bracket | Bracket[] | null }): DayProcessResult {
  const { masters } = params;
  let s = params.snapshot;
  const day = s.meta.currentDay;
  const events: string[] = [];
  const actions: DayProcessResult['actions'] = [];
  const rng: ISeededRng = new Mulberry32Rng(hashSeed(s.meta.rngState, 'day', day));
  const tDay = isTournamentDay(day);
  let tournament: PlayerTournamentResult | null = null;
  const tournaments: PlayerTournamentResult[] = [];
  const fought = new Set<string>();

  // 1) 大会日：全国の大会を決着
  if (tDay) {
    const ctx = tournamentContext(s, masters);
    if (ctx.week.kind || ctx.week.worldCup) {
      const out = resolveTournamentDay(ctx, params.playerBracket ?? null);
      // ライバルとの勝率（全員参加の大会だけ）と直接対決を数える（docs/design/27 §4）
      const rivalProgress = tallyRivalDay({ progress: s.progress, year: ctx.week.year, kind: ctx.week.kind, season: ctx.week.season, players: out.players, cpuBefore: s.progress.cpu, cpuAfter: out.cpu });
      s = { ...s, progress: { ...rivalProgress, cpu: out.cpu, qualifiers: out.qualifiers } };
      events.push(...out.news);
      for (const r of out.players) {
        tournaments.push(r);
        const applied = applyPlayerTournament(s, r, ctx.week.absWeek, rng);
        s = applied.snapshot;
        events.push(...applied.events);
        if (r.bracket.format !== 'cancel') fought.add(applied.monsterId);
      }
      tournament = pickResult(out.players, params.playerBracket ?? null);
    }
  }

  // 2) 自牧場の個体の行動
  let progress = s.progress;
  const monsters: MonsterEntity[] = [];
  for (const m0 of s.monsters) {
    let m = { ...m0 };
    const plan = planOf(progress, m.monsterId);
    let gains: StatTuple8 | null = null;
    let text = '';
    let injuryText: string | null = null;
    let trained = false;
    if (m.lifeStage === 2) {
      m.fatigue = 0;
      text = '繁殖牧場で過ごしました';
    } else if (fought.has(m.monsterId)) {
      text = '大会に出場しました';
    } else if (m.injuryDaysLeft > 0) {
      m.fatigue = Math.max(0, round2(m.fatigue - restRecovery(m.constitution, s.facilities.restLv)));
      text = `治療中（あと${m.injuryDaysLeft}日）`;
    } else {
      const kind = plan.kind;
      const offer = kind === 'media' ? progress.mediaOffers.find((o) => o.id === plan.mediaId) : undefined;
      if (kind === 'media' && offer) {
        const def = MEDIA_OFFERS.find((d) => d.id === offer.mediaId)!;
        m.fatigue = Math.min(100, m.fatigue + MEDIA_FATIGUE);
        const moved = applyMoney(s, progress, def.reward, `${def.name}：${m.name}`);
        s = moved.snapshot;
        progress = { ...moved.progress, mediaOffers: moved.progress.mediaOffers.filter((o) => o.id !== offer.id) };
        progress = { ...progress, plans: { ...progress.plans, [m.monsterId]: { kind: 'auto' } } };
        text = `${def.name}（+${def.reward.toLocaleString()} MIL）`;
        events.push(`${m.name} が${def.name}をしました（+${def.reward.toLocaleString()} MIL）`);
      } else if (kind === 'skill' && plan.skillId !== undefined && !m.skillIds.includes(plan.skillId) && m.fatigue < TRAINER_STOP_FATIGUE) {
        const sp = progress.skillProgress[m.monsterId];
        const daysDone = (sp && sp.skillId === plan.skillId ? sp.days : 0) + 1;
        const need = skillLearnDays(SKILL_LEARN_DAYS[coachRankFor(s.staff, 8)], plan.skillId);
        m.fatigue = Math.min(100, m.fatigue + SKILL_LEARN_FATIGUE);
        trained = true;
        const name = skillById(plan.skillId)?.name ?? '技';
        // 日数を終えたら習得確率で判定（DEC-20261213-14）。失敗したら翌日も続け、確率が上がる
        const fails = sp && sp.skillId === plan.skillId ? (sp.fails ?? 0) : 0;
        const chance = skillLearnChance(plan.skillId, fails);
        const learned = daysDone >= need && new Mulberry32Rng(hashSeed(s.meta.rngState, 'skill-learn', day, m.monsterId, fails)).nextFloat() < chance;
        if (daysDone >= need && !learned) {
          progress = { ...progress, skillProgress: { ...progress.skillProgress, [m.monsterId]: { skillId: plan.skillId, days: daysDone, fails: fails + 1 } } };
          const next = Math.round(skillLearnChance(plan.skillId, fails + 1) * 100);
          text = `「${name}」はまだ身につきませんでした（成功率${Math.round(chance * 100)}% → 明日は${next}%）`;
          events.push(`${m.name} は「${name}」をあと少しで覚えられそうです（明日の成功率 ${next}%）`);
        } else if (learned) {
          m.skillIds = [...m.skillIds, plan.skillId];
          m.equippedSkillIds = autoEquip(m.skillIds, m.equippedSkillIds);
          const { [m.monsterId]: _done, ...rest } = progress.skillProgress;
          progress = { ...progress, skillProgress: rest, plans: { ...progress.plans, [m.monsterId]: { kind: 'auto' } } };
          text = `「${name}」を覚えました！`;
          events.push(`${m.name} が「${name}」を覚えました！`);
        } else {
          progress = { ...progress, skillProgress: { ...progress.skillProgress, [m.monsterId]: { skillId: plan.skillId, days: daysDone } } };
          text = `「${name}」の習得訓練（${daysDone}/${need}日）`;
        }
      } else if (kind === 'rest' || (kind === 'auto' && m.fatigue >= 50) || ((kind === 'train' || kind === 'skill') && m.fatigue >= TRAINER_STOP_FATIGUE)) {
        const rec = restRecovery(m.constitution, s.facilities.restLv);
        m.fatigue = Math.max(0, round2(m.fatigue - rec));
        text = kind === 'train' || kind === 'skill' ? '疲れがたまっていたので、トレーナーの判断で休ませました' : '休養しました';
      } else {
        const stat = kind === 'train' && plan.stat !== undefined ? plan.stat : autoStat(s, m, day);
        const intensity: Intensity = kind === 'train' && plan.intensity !== undefined ? plan.intensity : 1;
        const gain = computeTrainingGain(m, stat, intensity, trainingContext(s, m, stat), day);
        const cur = [...m.currentStats] as StatTuple8;
        cur[stat] = round2(cur[stat]! + gain);
        m.currentStats = cur;
        gains = [0, 0, 0, 0, 0, 0, 0, 0];
        gains[stat] = round2(gain);
        m.fatigue = Math.min(100, m.fatigue + INTENSITY_FATIGUE[intensity]);
        trained = true;
        text = `${STAT_NAMES[stat]}のトレーニング（+${gain.toFixed(1)}）`;
      }
      if (trained) {
        const inj = rollInjury(rng, m.fatigue, m.currentStats, s.facilities.medicalLv);
        if (inj) {
          m.currentStats = inj.statsAfter;
          m.injurySeverity = inj.def.severity;
          m.injuryDaysLeft = inj.days;
          injuryText = `${inj.def.name}（治療${inj.days}日）`;
          const moved = applyMoney(s, progress, -inj.def.cost, `治療費：${m.name}（${inj.def.name}）`);
          s = moved.snapshot;
          progress = moved.progress;
          events.push(`${m.name} が${inj.def.name}をしてしまいました…（治療${inj.days}日・治療費 ${inj.def.cost.toLocaleString()} MIL）`);
        }
      }
    }
    // 未トレーニング低下（現役の成体のみ）
    if (m.lifeStage === 1) {
      m.untrainedStreak = trained || fought.has(m.monsterId) ? 0 : m.untrainedStreak + 1;
      if (m.untrainedStreak > 0) m.currentStats = applyUntrainedDecline(m.currentStats, m.untrainedStreak).map(round2) as StatTuple8;
    }
    // 加齢衰退
    m.currentStats = applyAgingDecline(m.currentStats, m.growthParams, day - m.birthDay).map(round2) as StatTuple8;
    actions.push({ monsterId: m.monsterId, text, gains, fatigueAfter: m.fatigue, injury: injuryText });
    monsters.push(m);
  }
  s = { ...s, monsters, progress };

  // 3) 寿命
  // ライバル対決の代表は、年末の結果発表までいなくならない（docs/design/27 §4-2）
  const dead = s.monsters.filter((m) => day + 1 - m.birthDay >= m.lifespanDays && !isProtectedDelegate(s.progress, m.monsterId, day));
  for (const m of dead) {
    s = removePlayerMonster(s, m, '死亡', day);
    events.push(`${m.name} が天寿を全うしました。記録室に記録されます`);
  }

  // 4) CPU箱庭（ライバルのエースは年末の結果発表まで寿命を延ばす）
  const aceId = s.progress.rival?.current && !s.progress.rival.current.outcome ? s.progress.rival.aceId : null;
  const cpuIn = aceId ? protectAceLifespan(s.progress.cpu, aceId, day) : s.progress.cpu;
  const cpuOut = cpuDailyStep({ rng, cpu: cpuIn, today: day, isTournamentDay: tDay, species: masters.species, seq: s.progress.cpuSeq, regions: masters.regions });
  let cpuBirths = s.progress.cpuBirths ?? [];
  const year0 = Math.floor(day / DAYS_PER_YEAR);
  const bredThisYear = s.progress.cpuBreedYear === year0;
  if (Object.keys(cpuOut.retiredByDistrict).length > 0 && bredThisYear) {
    // DEC-20261220-16：引退した数の子は、4月にその牧場で種付けしてある（翌年3月最終週に生まれる）
    const total = Object.values(cpuOut.retiredByDistrict).reduce((a, b) => a + b, 0);
    events.push(`全国の牧場で${total}体のモンスターが引退しました。4月に種付けした子が来年の3月最終週に生まれます`);
  } else if (Object.keys(cpuOut.retiredByDistrict).length > 0) {
    // 旧セーブで、その年の CPU の種付けをしていなかったとき：これまでどおり引退した数だけ地区で生まれる
    // 12月に引退した数だけ、翌年3月最終週に生まれる（DEC-20261212-39）
    const dueDay = nextBirthDay(day + 1);
    const counts: Record<string, number> = { ...(cpuBirths.find((b) => b.dueDay === dueDay)?.counts ?? {}) };
    for (const [d, n] of Object.entries(cpuOut.retiredByDistrict)) counts[d] = (counts[d] ?? 0) + n;
    cpuBirths = [...cpuBirths.filter((b) => b.dueDay !== dueDay), { dueDay, counts }];
    const total = Object.values(cpuOut.retiredByDistrict).reduce((a, b) => a + b, 0);
    events.push(`全国の牧場で${total}体のモンスターが引退しました。来年の3月最終週に同じ数の子が生まれます`);
  }
  // 他牧場の子がいなくなったら、産駒実績のために記録を残す（2026-12-21）
  const offspring = cpuOut.removed.some((c) => c.sireId)
    ? recordRemovedOffspring(s.progress.cpuOffspringLog ?? [], s.progress.cpuOffspringStats ?? {}, cpuOut.removed, new Set([...cpuOut.cpu.map((c) => c.id), ...s.monsters.map((m) => m.monsterId)]), day)
    : null;
  s = { ...s, progress: { ...s.progress, cpu: cpuOut.cpu, cpuSeq: cpuOut.seq, cpuBirths, ...(offspring ? { cpuOffspringLog: offspring.log, cpuOffspringStats: offspring.stats } : {}) } };
  // CPU 牧場の種付け（種付け期間に入った最初の日に1回。DEC-20261220-16）
  if (isBreedingSeason(day) && !bredThisYear) {
    const bred = runCpuBreeding({
      cpu: s.progress.cpu,
      seq: s.progress.cpuSeq,
      day,
      worldId: s.meta.worldId,
      rngSeed: hashSeed(s.meta.rngState, 'cpu-breed', day),
      regions: masters.regions,
      species: masters.species,
      ...(masters.breeding ? { breeding: masters.breeding } : {}),
      ancestors: s.progress.cpuAncestors ?? []
    });
    s = {
      ...s,
      progress: {
        ...s.progress,
        cpu: bred.cpu,
        cpuSeq: bred.seq,
        cpuBreedYear: year0,
        cpuPregnancies: [...(s.progress.cpuPregnancies ?? []), ...bred.pregnancies],
        cpuAncestors: bred.ancestors
      }
    };
    if (bred.bred > 0) events.push(`全国の牧場で${bred.bred}体の種付けがありました（12月に引退する数と同じ）。来年の3月最終週に生まれます`);
  }
  // ライバルのエースが引退したら、子が次のエースになる（docs/design/27 §3）
  const ace = replaceRetiredAce(s.progress, day, masters.species, s.playerCenter.areaId);
  if (ace.event) {
    s = { ...s, progress: ace.progress };
    events.push(ace.event);
  }

  return { snapshot: s, events, tournament, tournaments, actions };
}

/** 表示用に1件えらぶ：最後に戦った大会（無ければ最初）で、いちばん良い成績 */
export function pickResult(results: PlayerTournamentResult[], fought: Bracket | Bracket[] | null): PlayerTournamentResult | null {
  // 不成立の大会は「優勝」に見えないよう、表示する1件には選ばない
  results = results.filter((r) => r.bracket.format !== 'cancel');
  if (results.length === 0) return null;
  const list = fought === null ? [] : Array.isArray(fought) ? fought : [fought];
  const lastKey = list[list.length - 1]?.key;
  const pool = results.filter((r) => r.bracket.key === lastKey);
  const cand = pool.length > 0 ? pool : results;
  return [...cand].sort((a, b) => a.placement.band - b.placement.band || a.placement.place - b.placement.place)[0]!;
}

function applyPlayerTournament(s: Snap, r: PlayerTournamentResult, absWeek: number, rng: ISeededRng): { snapshot: Snap; events: string[]; monsterId: string } {
  const e = r.bracket.entrants[r.placement.entrant]!;
  const id = e.id;
  const events: string[] = [];
  let progress = s.progress;
  let snap: Snap = s;
  if (r.bracket.format === 'cancel') {
    // 不成立：成績・戦績には数えず、大会履歴に「不成立」とだけ残す
    const log = { day: s.meta.currentDay, title: r.bracket.title, monsterId: id, monsterName: e.name, placeLabel: '不成立', prize: 0, points10: 0, matches: 0, wins: 0 };
    progress = { ...progress, tournamentLog: [...progress.tournamentLog, log].slice(-200) };
    events.push(`${r.bracket.title} は ${e.name} のほかに参加者が集まらず不成立でした`);
    return { snapshot: { ...snap, progress }, events, monsterId: id };
  }
  const hist = [...(progress.playerHist[id] ?? []), { w: absWeek, p: r.reward.points10, m: r.reward.prize, e: (r.reward.pointEligible ? 1 : 0) as 0 | 1, n: r.placement.matches, v: r.placement.wins }].filter((h) => absWeek - h.w < 50);
  const career = { ...(progress.careers[id] ?? emptyCareer()) };
  career.matches += r.placement.matches;
  career.wins += r.placement.wins;
  const score = achievementScore(r.bracket.kind, r.placement.band);
  if (score > career.bestScore) {
    career.bestScore = score;
    career.best = `${r.bracket.title} ${r.label}`;
  }
  const isTitle = r.placement.band === 1;
  if (isTitle) career.titles = [...career.titles, `${dayToCalendarDate(s.meta.currentDay).year}年 ${r.bracket.title} 優勝`];
  career.progenyPt += progenyPoints(r.bracket.kind, r.placement.band);
  const achieved = { ...progress.sponsorAchieved };
  const day = s.meta.currentDay;
  if (isTitle && r.bracket.kind === 'normal') achieved.local = day;
  if (isTitle && r.bracket.kind === 'monthly') achieved.regional = day;
  if (r.bracket.kind === 'national') achieved.midsize = day;
  if (isTitle && r.bracket.kind === 'national') achieved.major = day;
  // 図鑑：同じ大会に出ていた種族×属性を「見た」にする（DEC-20261218-02）
  progress = markDexSeen(progress, r.bracket.entrants, day);
  const hall = isTitle && (r.bracket.kind === 'national' || r.bracket.kind === 'world') ? [...progress.hall, { monsterId: id, name: e.name, speciesId: e.speciesId, title: r.bracket.title, day }] : progress.hall;
  progress = {
    ...progress,
    playerHist: { ...progress.playerHist, [id]: hist },
    careers: { ...progress.careers, [id]: career },
    sponsorAchieved: achieved,
    hall,
    tournamentLog: [
      ...progress.tournamentLog,
      { day, title: r.bracket.title, monsterId: id, monsterName: e.name, placeLabel: r.label, prize: r.reward.prize, points10: r.reward.points10, matches: r.placement.matches, wins: r.placement.wins }
    ].slice(-200)
  };
  events.push(`${r.bracket.title}：${e.name} は ${r.label}！`);
  if (r.reward.prize > 0) {
    const moved = applyMoney(snap, progress, r.reward.prize, `賞金：${r.bracket.title}（${r.label}）`);
    snap = { ...moved.snapshot, progress: moved.progress };
    progress = moved.progress;
    events.push(`賞金 ${r.reward.prize.toLocaleString()} MIL を獲得しました`);
  }
  const worn = wearGoods(progress, id);
  progress = worn.progress;
  if (worn.broken) events.push(`グッズ「${worn.broken}」が壊れてしまいました`);
  let monsters = snap.monsters.map((m) => {
    if (m.monsterId !== id) return m;
    const fatigue = Math.min(100, m.fatigue + r.placement.matches * 10);
    return { ...m, fatigue, totalPrizeMil: m.totalPrizeMil + r.reward.prize, bestStrengthPt: Math.max(m.bestStrengthPt, score) };
  });
  const me = monsters.find((m) => m.monsterId === id);
  if (me && r.placement.matches > 0) {
    const inj = rollInjury(rng, me.fatigue, me.currentStats, snap.facilities.medicalLv);
    if (inj) {
      monsters = monsters.map((m) => (m.monsterId === id ? { ...m, currentStats: inj.statsAfter, injurySeverity: inj.def.severity, injuryDaysLeft: inj.days } : m));
      const moved = applyMoney({ ...snap, monsters, progress }, progress, -inj.def.cost, `治療費：${me.name}（${inj.def.name}）`);
      snap = { ...moved.snapshot, progress: moved.progress };
      progress = moved.progress;
      events.push(`${me.name} が大会で${inj.def.name}をしてしまいました（治療${inj.days}日）`);
    }
  }
  return { snapshot: { ...snap, monsters, progress }, events, monsterId: id };
}

/** 自牧場から個体がいなくなる（売却・死亡）。血統表のために祖先として残し、記録室へ */
export function removePlayerMonster(s: Snap, m: MonsterEntity, reason: ArchiveRecord['reason'], day: number, destination?: string): Snap {
  const entry: PedigreeEntry = monsterToPedigreeEntry(m);
  const ancestors = [...(s.pedigreeAncestors ?? []).filter((a) => a.monsterId !== m.monsterId), entry];
  const career = s.progress.careers[m.monsterId] ?? emptyCareer();
  const rec: ArchiveRecord = {
    monsterId: m.monsterId,
    name: m.name,
    speciesId: m.speciesId,
    attrId: m.attrId,
    sex: m.sex,
    birthDay: m.birthDay,
    endDay: day,
    reason,
    generation: m.generation,
    career,
    prizeTotal: m.totalPrizeMil,
    ...(destination ? { destination } : {})
  };
  const { [m.monsterId]: _p, ...plans } = s.progress.plans;
  const entries = Object.fromEntries(
    Object.entries(s.progress.entries)
      .map(([w, v]) => [w, (Array.isArray(v) ? v : [v]).filter((x) => x !== m.monsterId)] as const)
      .filter(([, v]) => v.length > 0)
  );
  return {
    ...s,
    monsters: s.monsters.filter((x) => x.monsterId !== m.monsterId),
    pedigreeAncestors: ancestors,
    progress: {
      ...s.progress,
      plans,
      entries,
      archive: [...s.progress.archive, rec],
      // 出産待ちの母がいなくなったら、その配合は取り消し（持たせたお守りは返す）
      pregnancies: (s.progress.pregnancies ?? []).filter((p) => p.damId !== m.monsterId),
      ...refundAmulets(s.progress, m.monsterId),
      goods: s.progress.goods.map((g) => (g.equippedTo === m.monsterId ? { ...g, equippedTo: null } : g)),
      mediaOffers: s.progress.mediaOffers.filter((o) => o.monsterId !== m.monsterId)
    }
  };
}

function refundAmulets(p: GameProgress, damId: string): Pick<GameProgress, 'amulets'> | Record<string, never> {
  const back = (p.pregnancies ?? []).filter((x) => x.damId === damId && x.amulet);
  if (back.length === 0) return {};
  const st = { normal: p.amulets?.normal ?? 0, mid: p.amulets?.mid ?? 0, high: p.amulets?.high ?? 0 };
  for (const x of back) st[x.amulet!] += 1;
  return { amulets: st };
}

// ───────────────────────── 新しい日の始まり ─────────────────────────

/** 年初の能力値の記録を更新する（その年の記録が無い個体だけ今の値を入れ、いなくなった個体は消す） */
export function updateYearStartStats(s: Snap, year: number): NonNullable<GameProgress['yearStartStats']> {
  const prev = s.progress.yearStartStats;
  const base = prev && prev.year === year ? prev.stats : {};
  const stats: Record<string, StatTuple8> = {};
  for (const m of s.monsters) stats[m.monsterId] = base[m.monsterId] ?? ([...m.currentStats] as StatTuple8);
  return { year, stats };
}

/** 出産日が来た配合の子を幼年枠に入れ、CPU の出産予定の数だけ CPU の子を生む */
export function processBirths(s: Snap, day: number, species: SpeciesDef[]): { snapshot: Snap; events: string[] } {
  const events: string[] = [];
  const pregnancies = s.progress.pregnancies ?? [];
  const due = pregnancies.filter((p) => p.dueDay <= day);
  const cpuDue = (s.progress.cpuBirths ?? []).filter((b) => b.dueDay <= day);
  const cpuPreg = (s.progress.cpuPregnancies ?? []).filter((p) => p.dueDay <= day);
  if (due.length === 0 && cpuDue.length === 0 && cpuPreg.length === 0) return { snapshot: s, events };
  let next: Snap = s;
  if (due.length > 0) {
    const have = new Set(next.monsters.map((m) => m.monsterId));
    const children = due.filter((p) => !have.has(p.child.monsterId)).map((p) => ({ ...p.child, birthDay: day }));
    const careers = { ...next.progress.careers };
    for (const c of children) careers[c.monsterId] = emptyCareer();
    next = {
      ...next,
      monsters: [...next.monsters, ...children],
      progress: { ...next.progress, careers, pregnancies: pregnancies.filter((p) => p.dueDay > day), birthScenes: [...(next.progress.birthScenes ?? []), ...children.map((c) => c.monsterId)] }
    };
    for (const p of due) events.push(`${p.damName} が ${p.child.name}（父：${p.sireName}）を産みました！幼年枠に入ります`);
  }
  if (cpuDue.length > 0) {
    const counts: Record<string, number> = {};
    for (const b of cpuDue) for (const [d, n] of Object.entries(b.counts)) counts[d] = (counts[d] ?? 0) + n;
    const rng = new Mulberry32Rng(hashSeed(s.meta.rngState, 'cpu-birth', day));
    const out = spawnCpuBirths({ rng, cpu: next.progress.cpu, seq: next.progress.cpuSeq, counts, species, today: day });
    next = { ...next, progress: { ...next.progress, cpu: out.cpu, cpuSeq: out.seq, cpuBirths: (next.progress.cpuBirths ?? []).filter((b) => b.dueDay > day) } };
    if (out.born > 0) events.push(`全国の牧場で${out.born}体のモンスターが生まれました`);
  }
  if (cpuPreg.length > 0) {
    // CPU 牧場で4月に種付けした子（DEC-20261220-16）
    const have = new Set(next.progress.cpu.map((c) => c.id));
    const born = cpuPreg.filter((p) => !have.has(p.child.id)).map((p) => ({ ...p.child, birthDay: day }));
    next = { ...next, progress: { ...next.progress, cpu: [...next.progress.cpu, ...born], cpuPregnancies: (next.progress.cpuPregnancies ?? []).filter((p) => p.dueDay > day) } };
    if (born.length > 0) events.push(`全国の牧場で${born.length}体のモンスターが生まれました`);
  }
  return { snapshot: next, events };
}

export function startNewDay(params: { snapshot: Snap; masters: GameMasters }): { snapshot: Snap; events: string[] } {
  const { masters } = params;
  let s = params.snapshot;
  const day = s.meta.currentDay;
  const d = dayToCalendarDate(day);
  const events: string[] = [];
  const rng = new Mulberry32Rng(hashSeed(s.meta.rngState, 'dawn', day));
  // 年初：地区別現役数の集計
  if (d.weekOfYear === 1 && d.dayOfWeek === 1) {
    s = { ...s, progress: { ...s.progress, census: buildCensus(s, d.year), qualifiers: s.progress.qualifiers.filter((q) => Number(q.key.split('-')[0]) >= d.year - 1) } };
  }
  // 月初
  if (d.weekInMonth === 1 && d.dayOfWeek === 1 && s.progress.lastMonthlyDay !== day) {
    const st = monthlySettlement(s, s.progress, day);
    s = { ...st.snapshot, progress: st.progress };
    events.push(...st.events);
    const media = rollMediaOffers({ rng, progress: s.progress, monsters: s.monsters, species: masters.species, day });
    s = { ...s, progress: media.progress };
    events.push(...media.events);
    if (s.meta.playerMil < 0) events.push('資金がマイナスです。経営画面で収支を確認しましょう');
  }
  // スタッフ候補（4週ごと）
  const week = Math.floor(day / 7);
  if (week - s.progress.staffMarketWeek >= 4) {
    s = { ...s, progress: { ...s.progress, staffMarket: generateStaffMarket(new Mulberry32Rng(hashSeed(s.meta.worldId, 'staff', week)), week), staffMarketWeek: week } };
  }
  // 古いエントリー・期限切れの依頼を片付ける
  const absW = absWeekOf(day);
  const entries = Object.fromEntries(Object.entries(s.progress.entries).filter(([w]) => Number(w) >= absW));
  s = { ...s, progress: { ...s.progress, entries, mediaOffers: s.progress.mediaOffers.filter((o) => o.expiresDay > day) } };
  // 年初の能力値（DEC-20261212-47）：年が変わったら取り直し、年の途中で加わった個体はその日の値を入れる
  s = { ...s, progress: { ...s.progress, yearStartStats: updateYearStartStats(s, d.year) } };
  // ライバル対決：全員参加の大会の日の朝、代表とエースのけがを治す（docs/design/27 §4-2「なぜか、けがが治った！」）
  if (isTournamentDay(day) && weekInfo(masters.calendar, day).kind === 'qualifier') {
    const healed = healRivalPair(s);
    s = healed.snapshot;
    for (const name of healed.healed) events.push(`なぜか、${name} のけがが治った！ 今日の大会に出場します`);
  }
  // 出産（3月最終週の1日目、DEC-20261212-37・39）
  const born = processBirths(s, day, masters.species);
  s = born.snapshot;
  events.push(...born.events);
  // 幼年は1年間。1歳になったら現役の枠が空いていれば自動で現役になり、大会にエントリーできる（DEC-20261212-41）
  const grownUp = promoteGrownJuveniles(s, day);
  s = grownUp.snapshot;
  events.push(...grownUp.events);
  return { snapshot: s, events };
}

/**
 * 1歳（数え年）になった幼年を、現役の枠が空いているぶんだけ年上から現役にする（DEC-20261212-41・50）。
 * 毎朝（startNewDay）のほか、年末の処遇で引退・売却して枠が空いたときにもすぐ呼ぶ（DEC-20261218-16）。
 */
export function promoteGrownJuveniles(s0: Snap, day: number): { snapshot: Snap; events: string[] } {
  let s = s0;
  const events: string[] = [];
  const notified = new Set(s.progress.selectionNotified);
  let activeNow = s.monsters.filter((m) => m.lifeStage === 1).length;
  const grown = s.monsters
    .filter((m) => m.lifeStage === 0 && isCompetitionAge(day, m.birthDay))
    .sort((a, b) => a.birthDay - b.birthDay);
  const promoted = new Set<string>();
  for (const m of grown) {
    if (activeNow < activeCapacity(s.facilities.nurseryLv)) {
      promoted.add(m.monsterId);
      notified.add(m.monsterId);
      activeNow += 1;
      events.push(`${m.name} が1歳になり、現役になりました！大会にエントリーできます`);
    } else if (!notified.has(m.monsterId)) {
      notified.add(m.monsterId);
      events.push(`${m.name} が1歳になりました。現役の枠（${activeCapacity(s.facilities.nurseryLv)}体）が空くと現役になって大会に出られます（育成牧場の拡張で枠が増えます。詳細画面で売却もできます）`);
    }
  }
  if (promoted.size > 0) {
    s = { ...s, monsters: s.monsters.map((m) => (promoted.has(m.monsterId) ? { ...m, lifeStage: 1 as const, untrainedStreak: 0 } : m)) };
  }
  s = { ...s, progress: { ...s.progress, selectionNotified: [...notified] } };
  return { snapshot: s, events };
}
