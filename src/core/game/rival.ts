/**
 * ライバル牧場（docs/design/27_ライバル牧場仕様案.md v1.0、2026-12-19 確定）。
 *
 * - 名前と顔のあるライバル10人が「地区2・地域2・全国3・世界3」の階段に並び、2年目の1月から1年に1人ずつ現れる。
 * - 1年間の「春・夏・秋・冬の全員参加の大会」（kind === 'qualifier'）での、こちらの代表とライバルのエースの勝率で勝負する。
 *   勝率が上なら打倒（翌年は次のライバル）、下なら打倒ならず（翌年も同じライバル）、同じなら年末の決着戦（3本勝負）。
 * - 打倒すると「能力アップお守り」（普通・中等・上等）がもらえ、交配・写真誕生で生まれる子の潜在能力を上げられる。
 * - 10人を倒したあとは、毎年1人、昔のライバルが強くなって戻ってくる（リベンジ）。
 *
 * このファイルは箱庭の状態だけを扱う（画面・イベントの文は app/rivalEvents.ts）。数値の【仮】は仕様書のとおり。
 */
import { Mulberry32Rng } from '../rng/seededRng.ts';
import type { RegionsDistrictsMaster, SpeciesDef } from '../types/master.ts';
import type { MonsterEntity, StatTuple8 } from '../types/monster.ts';
import { dayToCalendarDate } from '../types/world.ts';
import { cpuTrainerSex, listCpuTrainers } from './cpuTrainers.ts';
import { isCpuActive } from './cpuWorld.ts';
import { DAYS_PER_YEAR, isCompetitionAge } from './rules.ts';
import { INITIAL_SKILL_IDS, learnableSkills, skillById, speciesSkillFor, type SkillDef } from './skills.ts';
import type { CpuMonster, GameProgress } from './state.ts';
import { hashSeed, type Bracket, type Season } from './tournament.ts';
import type { PlayerTournamentResult } from './tournamentDay.ts';

type ProgressHolder = { progress: GameProgress; monsters: MonsterEntity[]; meta: { worldId: string; currentDay: number }; playerCenter: { areaId: string } };

// ───────────────────────── 10人のライバル ─────────────────────────

export type RivalId = 'R01' | 'R02' | 'R03' | 'R04' | 'R05' | 'R06' | 'R07' | 'R08' | 'R09' | 'R10';
export type RivalStage = 'district' | 'region' | 'national' | 'world';
/** 性格（§7-1）：煽り屋・仲間思い・弱気・クール */
export type RivalPersona = 'taunt' | 'friend' | 'timid' | 'cool';
/** 戦い方の型（§2） */
export type RivalStyle = 'speed' | 'heavy' | 'element' | 'trick' | 'all';
export type AmuletGrade = 'normal' | 'mid' | 'high';

export interface RivalDef {
  id: RivalId;
  /** 階段の何段目か（0〜9） */
  index: number;
  stage: RivalStage;
  /** 段の中で何人目か（0から） */
  posInStage: number;
  /** 段の最後の1人か */
  lastInStage: boolean;
  name: string;
  /** 一人称（せりふ用） */
  me: string;
  /** プレイヤーの呼び方（せりふ用） */
  you: string;
  sex: 'm' | 'f';
  ranchName: string;
  /** どんな相手か（紹介文） */
  catchphrase: string;
  persona: RivalPersona;
  style: RivalStyle;
  aceName: string;
  aceAttrId: number;
  /** トレーナーの区分（立ち絵を全国のトレーナーから選ぶとき）。世界の段は null（新しく作った海外のトレーナー） */
  trainerTier: 0 | 1 | 2 | 3 | null;
  /** 段の基準値（8能力の合計）【仮】 */
  baseTotal: number;
  /** プレイヤーの最強の現役に上乗せする割合【仮】 */
  bonus: number;
  /** エースの戦い方の賢さ（DEC-20261213-18）【仮】 */
  tactics: number;
  reward: { grade: AmuletGrade; count: number };
}

export const STAGE_LABEL: Record<RivalStage, string> = { district: '地区', region: '地域', national: '全国', world: '世界' };
export const PERSONA_LABEL: Record<RivalPersona, string> = { taunt: '煽り屋', friend: '仲間思い', timid: '弱気', cool: 'クール' };
export const STYLE_LABEL: Record<RivalStyle, string> = { speed: '速攻型', heavy: '重量型', element: '属性特化', trick: '搦め手型', all: '万能型' };
export const STYLE_HINT: Record<RivalStyle, string> = {
  speed: '素早さが高く、ヒット＆アウェイで戦う。器用さ・命中を上げ、範囲の広い技で迎え撃とう',
  heavy: '筋力・頑丈さが高く、ノックバックが大きい。素早さで避けるか、状態異常で止めよう',
  element: '1つの属性に偏った技構成。有利な属性の子を育てる・交配するのが近道',
  trick: '毒・麻痺・拘束などを多用する。精神力を上げて耐えよう',
  all: '弱点が少ない。総合力で上回るしかない'
};

const STAGE_TACTICS: Record<RivalStage, number> = { district: 0.6, region: 0.7, national: 0.8, world: 0.95 };
const POS_BONUS = [0.05, 0.08, 0.12] as const;

function def(
  index: number,
  stage: RivalStage,
  posInStage: number,
  lastInStage: boolean,
  p: Omit<RivalDef, 'index' | 'stage' | 'posInStage' | 'lastInStage' | 'bonus' | 'tactics'>
): RivalDef {
  return { index, stage, posInStage, lastInStage, bonus: POS_BONUS[posInStage]!, tactics: STAGE_TACTICS[stage], ...p };
}

/** 10人の顔ぶれ（どの箱庭でも同じ。名前・性格・型・エースは固定、§2・§7-1） */
export const RIVALS: readonly RivalDef[] = [
  def(0, 'district', 0, false, {
    id: 'R01', name: '日向 ハルト', me: 'ぼく', you: 'きみ', sex: 'm', ranchName: 'ひなた牧場', catchphrase: '同じ地区の若手トレーナー。明るく、まっすぐ',
    persona: 'friend', style: 'speed', aceName: 'イナズマル', aceAttrId: 3, trainerTier: 1, baseTotal: 1600, reward: { grade: 'normal', count: 1 }
  }),
  def(1, 'district', 1, true, {
    id: 'R02', name: '鬼塚 ゴウ', me: 'オレ', you: 'おまえ', sex: 'm', ranchName: '鬼塚牧場', catchphrase: '地区の王者。口は悪いが、地区でいちばん強い',
    persona: 'taunt', style: 'heavy', aceName: 'グレンオー', aceAttrId: 0, trainerTier: 3, baseTotal: 2200, reward: { grade: 'normal', count: 2 }
  }),
  def(2, 'region', 0, false, {
    id: 'R03', name: '白鳥 ミレイ', me: 'わたし', you: 'あなた', sex: 'f', ranchName: '白鳥ファーム', catchphrase: '地域の名門牧場の跡取り。家の看板を背負って、いつも不安そう',
    persona: 'timid', style: 'element', aceName: 'ミナモ', aceAttrId: 1, trainerTier: 2, baseTotal: 2400, reward: { grade: 'mid', count: 1 }
  }),
  def(3, 'region', 1, true, {
    id: 'R04', name: '黒岩 ゲンジ', me: 'わし', you: 'おぬし', sex: 'm', ranchName: '黒岩牧場', catchphrase: '地域の重鎮。何十年も地域の頂点に座っている',
    persona: 'cool', style: 'trick', aceName: 'ドクツル', aceAttrId: 2, trainerTier: 3, baseTotal: 3000, reward: { grade: 'mid', count: 2 }
  }),
  def(4, 'national', 0, false, {
    id: 'R05', name: '風間 ジン', me: 'オレ', you: 'おまえ', sex: 'm', ranchName: '風間ステーブル', catchphrase: '全国の強豪。速さこそすべてと言い切る',
    persona: 'taunt', style: 'speed', aceName: 'ヒカリバ', aceAttrId: 5, trainerTier: 3, baseTotal: 3400, reward: { grade: 'mid', count: 2 }
  }),
  def(5, 'national', 1, false, {
    id: 'R06', name: '春野 ツバキ', me: 'わたし', you: 'あなた', sex: 'f', ranchName: '春野ファーム', catchphrase: '全国の強豪。誰とでもすぐ仲良くなる人気者',
    persona: 'friend', style: 'element', aceName: 'ヨイヤミ', aceAttrId: 6, trainerTier: 3, baseTotal: 3700, reward: { grade: 'high', count: 1 }
  }),
  def(6, 'national', 2, true, {
    id: 'R07', name: '神楽 アオイ', me: 'わたし', you: 'そちら', sex: 'f', ranchName: '神楽牧場', catchphrase: '全国大会の常連。実力は日本一なのに、本人だけが気づいていない',
    persona: 'timid', style: 'all', aceName: 'アオナギ', aceAttrId: 1, trainerTier: 3, baseTotal: 4000, reward: { grade: 'high', count: 2 }
  }),
  def(7, 'world', 0, false, {
    id: 'R08', name: 'レオ・ガルシア', me: 'オレ', you: 'キミ', sex: 'm', ranchName: 'ガルシア・ランチ', catchphrase: '海外の王者。大きな体と大きな声、大きな心',
    persona: 'friend', style: 'heavy', aceName: 'ガイアロック', aceAttrId: 4, trainerTier: null, baseTotal: 4200, reward: { grade: 'high', count: 2 }
  }),
  def(8, 'world', 1, false, {
    id: 'R09', name: 'ヴィクトリア・ローズ', me: 'わたくし', you: 'あなた', sex: 'f', ranchName: 'ローズ・ガーデン', catchphrase: '海外の女王。優雅な笑顔で相手をしびれさせる',
    persona: 'taunt', style: 'trick', aceName: 'ライジンガ', aceAttrId: 3, trainerTier: null, baseTotal: 4450, reward: { grade: 'high', count: 2 }
  }),
  def(9, 'world', 2, true, {
    id: 'R10', name: 'アレクセイ・ヴォルコフ', me: 'オレ', you: 'おまえ', sex: 'm', ranchName: 'ヴォルコフ研究所', catchphrase: '世界の王者。「最強のライバル」。誰にも興味がない',
    persona: 'cool', style: 'all', aceName: 'ノクターン', aceAttrId: 6, trainerTier: null, baseTotal: 4700, reward: { grade: 'high', count: 3 }
  })
];

export const RIVAL_COUNT = RIVALS.length;
/** ライバルが現れる最初の年（§1：2年目の1月から） */
export const RIVAL_FIRST_YEAR = 2;
/** リベンジ（10人のあと）の上乗せと報酬【仮】 */
export const REVENGE_BONUS = 0.12;
export const REVENGE_REWARD = { grade: 'high' as AmuletGrade, count: 1 };

export function rivalById(id: string): RivalDef | undefined {
  return RIVALS.find((r) => r.id === id);
}

/** 階段の段数 step（10以上はリベンジ）のライバル */
export function rivalForStep(step: number): RivalDef {
  return RIVALS[step < RIVAL_COUNT ? step : (step - RIVAL_COUNT) % RIVAL_COUNT]!;
}
export function isRevengeStep(step: number): boolean {
  return step >= RIVAL_COUNT;
}
export function stepReward(step: number): { grade: AmuletGrade; count: number } {
  return isRevengeStep(step) ? REVENGE_REWARD : rivalForStep(step).reward;
}

// ───────────────────────── お守り（§5） ─────────────────────────

export const AMULET_LABEL: Record<AmuletGrade, string> = { normal: '普通', mid: '中等', high: '上等' };
export const AMULET_NAME: Record<AmuletGrade, string> = { normal: '能力アップお守り（普通）', mid: '能力アップお守り（中等）', high: '能力アップお守り（上等）' };
/** 生まれる子の潜在能力に掛ける割合【仮】 */
export const AMULET_POT_RATE: Record<AmuletGrade, number> = { normal: 0.04, mid: 0.08, high: 0.12 };
/** 写真誕生の潜在の上限に足す値【仮】（DEC-20261218-03 の上限に足す） */
export const AMULET_PHOTO_CAP_ADD: Record<AmuletGrade, number> = { normal: 10, mid: 25, high: 50 };
export const AMULET_GRADES: readonly AmuletGrade[] = ['normal', 'mid', 'high'];
/** お守りの画像（public/assets/goods/birth_charm_1〜3.png、28_能力アップお守り…画像プロンプト の保存名） */
export function amuletImagePath(g: AmuletGrade): string {
  return `/assets/goods/birth_charm_${AMULET_GRADES.indexOf(g) + 1}.png`;
}

export type AmuletStock = Record<AmuletGrade, number>;

export function amuletStock(p: GameProgress): AmuletStock {
  return { normal: p.amulets?.normal ?? 0, mid: p.amulets?.mid ?? 0, high: p.amulets?.high ?? 0 };
}

export function addAmulets(p: GameProgress, grade: AmuletGrade, count: number): GameProgress {
  const st = amuletStock(p);
  return { ...p, amulets: { ...st, [grade]: Math.max(0, st[grade] + count) }, ...(count > 0 ? { amuletsSeen: true } : {}) };
}

/** 能力アップお守りを画面に出すか：一度でももらっていれば出す（2026-12-20 ユーザー「もらうまで隠してほしい」）。旧セーブは今持っていれば出す */
export function amuletsKnown(p: GameProgress): boolean {
  const st = amuletStock(p);
  return !!p.amuletsSeen || AMULET_GRADES.some((g) => st[g] > 0);
}

/** 使うと選んだお守りのうち、実際に持っているものだけを返す（持っていなければ null） */
export function usableAmulet(p: GameProgress | undefined, grade: AmuletGrade | null): AmuletGrade | null {
  return p && grade && amuletStock(p)[grade] > 0 ? grade : null;
}

/** お守りを1つ使う（持っていなければ null） */
export function consumeAmulet(p: GameProgress, grade: AmuletGrade): GameProgress | null {
  if (amuletStock(p)[grade] <= 0) return null;
  return addAmulets(p, grade, -1);
}

/** 生まれる子の潜在能力にお守りを効かせる（ほかの計算をすべて終えたあとに掛ける。上限 cap） */
export function applyAmuletToPotential(pot: StatTuple8, grade: AmuletGrade, cap = 999): StatTuple8 {
  const r = AMULET_POT_RATE[grade];
  // 上限を超えている能力（写真のめずらしい子など）は 999 まで
  return pot.map((v) => Math.round(Math.min(v >= cap ? 999 : cap, v * (1 + r)) * 100) / 100) as StatTuple8;
}

// ───────────────────────── 状態 ─────────────────────────

export interface RivalTally {
  n: number;
  v: number;
}

export interface RivalSeasonRecord {
  season: Season;
  player: RivalTally;
  rival: RivalTally;
}

/** ライバルとの1年（§8 の rivalYear） */
export interface RivalYear {
  year: number;
  step: number;
  rivalId: RivalId;
  aceId: string;
  aceName: string;
  delegateId: string | null;
  delegateName: string;
  player: RivalTally;
  rival: RivalTally;
  /** その年の直接対決（どの大会でも） */
  h2h: { w: number; l: number };
  seasons: RivalSeasonRecord[];
  /** 年末の決着戦（同じ勝率のとき）。bouts は1本ごとの勝者 */
  decider?: { bouts: ('p' | 'r')[]; done: boolean };
  outcome?: 'win' | 'lose';
  reward?: { grade: AmuletGrade; count: number };
}

export interface RivalState {
  /** いま対決中の段（0〜9、10以上はリベンジ） */
  step: number;
  /** いまのエース（CPU の個体 ID） */
  aceId: string | null;
  /** いまのエースが何代目か（引退すると子に代わる） */
  aceGen: number;
  /** 今年（または最後）の対決 */
  current: RivalYear | null;
  /** 終わった年の記録 */
  history: RivalYear[];
  /** 打倒した年（ライバル帳の判子） */
  defeated: Partial<Record<RivalId, number>>;
  /** これまでの直接対決（ライバルごと） */
  h2hTotal: Partial<Record<RivalId, { w: number; l: number }>>;
  /** 現れた年 */
  appeared: Partial<Record<RivalId, number>>;
}

export function emptyRivalState(): RivalState {
  return { step: 0, aceId: null, aceGen: 1, current: null, history: [], defeated: {}, h2hTotal: {}, appeared: {} };
}

export function rivalState(p: GameProgress): RivalState {
  return p.rival ?? emptyRivalState();
}

/** 今年の対決が始まっていて、まだ決着していないか */
export function isRivalYearOpen(p: GameProgress, year: number): boolean {
  const c = p.rival?.current;
  return !!c && c.year === year && !c.outcome;
}

/** 代表・エースの札（§6） */
export function rivalMarkOf(p: GameProgress, id: string): 'delegate' | 'rival' | null {
  const c = p.rival?.current;
  if (!c || c.outcome) return null;
  if (c.delegateId && c.delegateId === id) return 'delegate';
  if (c.aceId === id) return 'rival';
  return null;
}

/** 代表・エースの札を付ける ID の表（トーナメント表など、たくさん出すところ用） */
export function rivalMarks(p: GameProgress): Record<string, 'delegate' | 'rival'> {
  const c = p.rival?.current;
  if (!c || c.outcome) return {};
  return { ...(c.delegateId ? { [c.delegateId]: 'delegate' as const } : {}), [c.aceId]: 'rival' as const };
}

/** 勝率（試合0なら0）。表示用の％ */
export function winRate(t: RivalTally): number {
  return t.n > 0 ? t.v / t.n : 0;
}
export function winRatePct(t: RivalTally): number {
  return Math.round(winRate(t) * 100);
}
/** こちら − ライバル の勝率の比較（分数のまま比べる）：1 こちらが上、-1 ライバルが上、0 同じ */
export function compareRates(player: RivalTally, rival: RivalTally): 1 | -1 | 0 {
  // 交差積で比べる（試合0は勝率0）：pv/pn と rv/rn → pv*rn と rv*pn
  const pa = player.n > 0 ? player.v * (rival.n > 0 ? rival.n : 1) : 0;
  const pb = rival.n > 0 ? rival.v * (player.n > 0 ? player.n : 1) : 0;
  if (pa === pb) return 0;
  return pa > pb ? 1 : -1;
}

// ───────────────────────── トレーナー・エースを作る ─────────────────────────

export interface RivalTrainer {
  /** 立ち絵（public/assets/trainers/）。全国のトレーナーの ID の絵、世界の段は rival_r08 など */
  portrait: string;
  /** 全国のトレーナーの ID（世界の段は null） */
  trainerId: string | null;
  /** エースの登録地区 */
  district: string;
  /** 海外の王者か（表示は「海外」） */
  overseas: boolean;
  /** トレーナーのランク（0:E〜5:S）。全国のトレーナーのランクをそのまま使う。海外の王者は S */
  rank: number;
}

/** エースの担当トレーナーの ID（全国のトレーナーの一覧でエースがこの人の下に出る。海外は rival-R08 など一覧に無い ID） */
export function rivalTrainerKey(tr: RivalTrainer, d: RivalDef): string {
  return tr.trainerId ?? `rival-${d.id}`;
}

function allDistricts(regions: RegionsDistrictsMaster) {
  return regions.regions.flatMap((r) => r.districts.map((d) => ({ region: r.id, id: d.id })));
}

/**
 * ライバルの立ち絵とエースの地区（§4-3：地区の段は同じ地区、地域の段は同じ地域、全国・世界はどこでも）。
 * 全国のトレーナー（DEC-20261213-17）から、地区・区分・男女の合う人を選ぶ（名前はライバルの固定の名前を使う）。
 */
export function rivalTrainer(d: RivalDef, s: ProgressHolder, regions: RegionsDistrictsMaster): RivalTrainer {
  const home = s.playerCenter.areaId;
  const all = allDistricts(regions);
  const homeRegion = all.find((x) => x.id === home)?.region;
  let district = home;
  if (d.stage === 'region') {
    const same = all.filter((x) => x.region === homeRegion && x.id !== home);
    if (same.length > 0) district = same[hashSeed(s.meta.worldId, 'rival-district', d.id) % same.length]!.id;
  } else if (d.stage === 'national' || d.stage === 'world') {
    const others = all.filter((x) => x.id !== home);
    if (others.length > 0) district = others[hashSeed(s.meta.worldId, 'rival-district', d.id) % others.length]!.id;
  }
  if (d.trainerTier === null) return { portrait: `/assets/trainers/rival_${d.id.toLowerCase()}.png`, trainerId: null, district, overseas: true, rank: 5 };
  const tier = d.trainerTier;
  const cands = listCpuTrainers(regions, s.meta.worldId).filter((t) => t.district === district && t.tier === tier);
  const sameSex = cands.filter((t) => cpuTrainerSex(t.id) === d.sex);
  const pool = sameSex.length > 0 ? sameSex : cands;
  const t = pool.length > 0 ? pool[hashSeed('rival-trainer', d.id) % pool.length]! : null;
  const trainerId = t?.id ?? `tr-${district}-${tier}-0`;
  return { portrait: `/assets/trainers/${trainerId}.png`, trainerId, district, overseas: false, rank: t?.rank ?? 2 };
}

/** 戦い方の型ごとの8能力の配り方（生命力・筋力・知力・頑丈さ・精神力・素早さ・器用さ・持久力）【仮】 */
const STYLE_WEIGHTS: Record<RivalStyle, readonly number[]> = {
  speed: [0.9, 0.9, 0.8, 0.7, 0.8, 1.6, 1.4, 0.9],
  heavy: [1.3, 1.6, 0.6, 1.5, 0.9, 0.6, 0.7, 0.8],
  element: [1.0, 0.7, 1.6, 0.9, 1.2, 0.9, 0.9, 0.8],
  trick: [1.0, 0.8, 1.4, 0.9, 1.3, 1.0, 1.0, 0.6],
  all: [1, 1, 1, 1, 1, 1, 1, 1]
};

function distribute(total: number, w: readonly number[]): StatTuple8 {
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => Math.round(Math.min(999, (total * x) / sum) * 100) / 100) as StatTuple8;
}

export const statTotal = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);

/** 自牧場の最強の現役の8能力の合計（現役がいなければ0） */
export function strongestActiveTotal(s: { monsters: MonsterEntity[] }): number {
  return Math.max(0, ...s.monsters.filter((m) => m.lifeStage === 1).map((m) => statTotal(m.currentStats)));
}

/** §3：エースの強さ = max（段の基準値, プレイヤーの最強の現役 × (1 + 上乗せ)） */
export function aceStrength(step: number, s: { monsters: MonsterEntity[] }): number {
  const d = rivalForStep(step);
  const base = isRevengeStep(step) ? RIVALS[RIVAL_COUNT - 1]!.baseTotal : d.baseTotal;
  const bonus = isRevengeStep(step) ? REVENGE_BONUS : d.bonus;
  return Math.round(Math.max(base, strongestActiveTotal(s) * (1 + bonus)));
}

/** 型に合う種族（どの箱庭でも同じ子になるよう、種族の傾向と型の配り方の近さで選ぶ） */
function aceSpecies(d: RivalDef, species: SpeciesDef[]): SpeciesDef {
  const base = species.filter((x) => !x.isRare);
  const w = STYLE_WEIGHTS[d.style];
  const score = (sp: SpeciesDef) => sp.tendency.reduce((a, t, i) => a + t * (w[i] ?? 1), 0) / Math.max(1, statTotal(sp.tendency));
  const ranked = [...base].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  // 同じ型のライバルが同じ種族にならないよう、段の番号でずらす
  return ranked[d.index % Math.min(3, ranked.length)] ?? base[0]!;
}

function styleSkillScore(d: RivalDef, k: SkillDef): number {
  switch (d.style) {
    case 'speed':
      return (k.range === 'far' ? 3 : 0) + k.accuracy * 10;
    case 'heavy':
      return (k.range === 'near' ? 2 : 0) + (k.special ? 2 : 0) + k.power / 100;
    case 'element':
      return (k.attrId === d.aceAttrId ? 4 : 0) + k.power / 100;
    case 'trick':
      return (k.status ? 4 + k.status.chance * 2 : 0) + (k.special === 'roar' ? 1 : 0);
    case 'all':
      return (k.attrId === d.aceAttrId ? 1 : 0) + k.power / 100;
  }
}

/** 型に合う技：初期技2つ＋通常技3つ＋必殺技1つ */
export function aceSkills(d: RivalDef): number[] {
  const learn = learnableSkills(d.aceAttrId).filter((k) => !(INITIAL_SKILL_IDS as readonly number[]).includes(k.id));
  const normals = learn.filter((k) => !k.ultimate).sort((a, b) => styleSkillScore(d, b) - styleSkillScore(d, a) || a.id - b.id);
  const ult = learn.filter((k) => k.ultimate).sort((a, b) => (b.attrId === d.aceAttrId ? 1 : 0) - (a.attrId === d.aceAttrId ? 1 : 0) || b.power - a.power)[0];
  return [...INITIAL_SKILL_IDS, ...normals.slice(0, 3).map((k) => k.id), ...(ult ? [ult.id] : [])];
}

/** エースの技：型に合う技＋必殺技は種族の必殺技（あれば） */
export function aceSkillsWithSpecies(d: RivalDef, speciesId: string): number[] {
  const base = aceSkills(d);
  const own = speciesSkillFor(speciesId);
  if (!own) return base;
  return [...base.filter((id) => !skillById(id)?.ultimate), own.id];
}

const GEN_MARK = ['', '', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ'];
export function aceNameOf(d: RivalDef, gen: number): string {
  return gen <= 1 ? d.aceName : `${d.aceName}${GEN_MARK[gen] ?? `${gen}世`}`;
}

/** 年末まで（その年の最後の日まで）寿命を延ばす（§4-2：年の途中でいなくならない） */
export function yearEndDayOf(day: number): number {
  return Math.floor(day / DAYS_PER_YEAR) * DAYS_PER_YEAR + DAYS_PER_YEAR - 1;
}

/**
 * エースを作る（CPU の個体に rivalId を付ける）。2歳で現れ、ふつうの個体と同じように毎週育つ（年をとると衰える）。
 * parent を渡すと、その子（血統を引き継いだ次のエース、§3）になる。
 */
export function createAce(params: {
  d: RivalDef;
  step: number;
  id: string;
  district: string;
  total: number;
  today: number;
  species: SpeciesDef[];
  gen: number;
  parent?: CpuMonster;
  /** 担当トレーナー（rivalTrainerKey） */
  trainerId?: string;
}): CpuMonster {
  const { d, id, district, total, today, species, gen, parent } = params;
  const rng = new Mulberry32Rng(hashSeed('rival-ace', d.id, params.step, gen, id));
  const sp = parent ? species.find((x) => x.id === parent.speciesId) ?? aceSpecies(d, species) : aceSpecies(d, species);
  const w = STYLE_WEIGHTS[d.style].map((x) => x * (0.95 + rng.nextFloat() * 0.1));
  const cur = distribute(total, w);
  // 潜在能力：今の値から2割ほど伸びしろを残す。子は親の潜在能力を引き継ぐ（少し上下する）
  const pot = parent
    ? (parent.pot.map((v, i) => Math.round(Math.min(999, Math.max(cur[i]! * 1.05, v * (0.98 + rng.nextFloat() * 0.07))) * 100) / 100) as StatTuple8)
    : (cur.map((v) => Math.round(Math.min(999, v * 1.2) * 100) / 100) as StatTuple8);
  const ageDays = 2 * DAYS_PER_YEAR;
  return {
    id,
    name: aceNameOf(d, gen),
    speciesId: sp.id,
    attrId: d.aceAttrId,
    sex: parent ? (rng.nextInt(0, 1) as 0 | 1) : rng.nextInt(0, 1) as 0 | 1,
    district,
    birthDay: today - ageDays,
    // 寿命は8年【仮】（衰えながら数年戦える）
    lifespanDays: 8 * DAYS_PER_YEAR,
    growthType: 1,
    pot,
    cur,
    fatigue: 0,
    injuryDays: 0,
    tier: 3,
    // エースは種族の必殺技を使う（2026-12-20：種族の必殺技を対戦で見せる）
    skillIds: aceSkillsWithSpecies(d, sp.id),
    retired: false,
    lineageId: parent?.lineageId ?? sp.numId,
    constitution: 3,
    hist: [],
    matches: 0,
    wins: 0,
    titles: [],
    rivalId: d.id,
    tactics: isRevengeStep(params.step) ? STAGE_TACTICS.world : d.tactics,
    ...(params.trainerId ?? parent?.trainerId ? { trainerId: (params.trainerId ?? parent?.trainerId)! } : {})
  };
}

// ───────────────────────── 1年の流れ ─────────────────────────

/** ライバル宣言（EV-T01）：その年の対決を始める（新しいライバルなら新しいエースを作る） */
export function startRivalYear(params: {
  s: ProgressHolder;
  year: number;
  delegateId: string;
  regions: RegionsDistrictsMaster;
  species: SpeciesDef[];
}): GameProgress {
  const { s, year, delegateId, regions, species } = params;
  const p = s.progress;
  const st = rivalState(p);
  const step = st.step;
  const d = rivalForStep(step);
  const today = s.meta.currentDay;
  const delegate = s.monsters.find((m) => m.monsterId === delegateId);
  // 負けて翌年もう一度勝負するときは、エースはそのまま（上乗せをかけ直さない、§3）
  const sameRival = !!st.current && st.current.step === step && st.current.outcome === 'lose';
  let cpu = p.cpu;
  let cpuSeq = p.cpuSeq;
  let aceId = st.aceId;
  let aceGen = st.aceGen;
  const aliveAce = aceId ? cpu.find((c) => c.id === aceId && isCpuActive(c, today)) : undefined;
  if (!sameRival || !aliveAce) {
    const tr = rivalTrainer(d, s, regions);
    cpuSeq += 1;
    aceId = `cpu-${cpuSeq}`;
    aceGen = sameRival ? aceGen : 1;
    cpu = [...cpu, createAce({ d, step, id: aceId, district: tr.district, total: aceStrength(step, s), today, species, gen: aceGen, trainerId: rivalTrainerKey(tr, d) })];
  }
  const ace = cpu.find((c) => c.id === aceId)!;
  const cur: RivalYear = {
    year,
    step,
    rivalId: d.id,
    aceId: ace.id,
    aceName: ace.name,
    delegateId,
    delegateName: delegate?.name ?? '',
    player: { n: 0, v: 0 },
    rival: { n: 0, v: 0 },
    h2h: { w: 0, l: 0 },
    seasons: []
  };
  const history = st.current?.outcome ? [...st.history, st.current] : st.history;
  const appeared = st.appeared[d.id] ? st.appeared : { ...st.appeared, [d.id]: year };
  cpu = protectAceLifespan(cpu, ace.id, today);
  return { ...p, cpu, cpuSeq, rival: { ...st, step, aceId: ace.id, aceGen, current: cur, history, appeared } };
}

/** エースの寿命を年末の結果発表まで延ばす */
export function protectAceLifespan(cpu: CpuMonster[], aceId: string, today: number): CpuMonster[] {
  const end = yearEndDayOf(today);
  return cpu.map((c) => (c.id === aceId && c.birthDay + c.lifespanDays <= end + 1 ? { ...c, lifespanDays: end + 2 - c.birthDay } : c));
}

/** 代表が年の途中でいなくならないよう守るか（売却できない・寿命を延ばす、§4-2） */
export function isProtectedDelegate(p: GameProgress, monsterId: string, day: number): boolean {
  const c = p.rival?.current;
  return !!c && !c.outcome && c.delegateId === monsterId && c.year === dayToCalendarDate(day).year;
}

/**
 * 全員参加の大会の前に、代表とエースのけがを治す（§4-2「なぜか、けがが治った！」）。疲労100で出られない決まりも当てはめない。
 * 治した名前を返す。
 */
export function healRivalPair<T extends ProgressHolder>(s: T): { snapshot: T; healed: string[] } {
  const c = s.progress.rival?.current;
  if (!c || c.outcome || c.year !== dayToCalendarDate(s.meta.currentDay).year) return { snapshot: s, healed: [] };
  const healed: string[] = [];
  const monsters = s.monsters.map((m) => {
    if (m.monsterId !== c.delegateId || m.lifeStage !== 1) return m;
    const injured = m.injuryDaysLeft > 0;
    if (injured) healed.push(m.name);
    if (!injured && m.fatigue < 100) return m;
    return { ...m, injuryDaysLeft: 0, injurySeverity: 0 as const, fatigue: Math.min(m.fatigue, 99) };
  });
  const cpu = s.progress.cpu.map((x) => {
    if (x.id !== c.aceId) return x;
    const injured = x.injuryDays > 0;
    if (injured) healed.push(x.name);
    if (!injured && x.fatigue < 100) return x;
    return { ...x, injuryDays: 0, fatigue: Math.min(x.fatigue, 99) };
  });
  if (healed.length === 0 && monsters.every((m, i) => m === s.monsters[i]) && cpu.every((x, i) => x === s.progress.cpu[i])) return { snapshot: s, healed };
  return { snapshot: { ...s, monsters, progress: { ...s.progress, cpu } }, healed };
}

/** 大会の組み合わせから、代表とエースの直接対決を数える */
function headToHead(b: Bracket, delegateId: string, aceId: string): { w: number; l: number } {
  const ia = b.entrants.findIndex((e) => e.id === delegateId);
  const ib = b.entrants.findIndex((e) => e.id === aceId);
  if (ia < 0 || ib < 0) return { w: 0, l: 0 };
  let w = 0;
  let l = 0;
  for (const m of b.matches) {
    if (!m.result || m.winner === null) continue;
    if ((m.a === ia && m.b === ib) || (m.a === ib && m.b === ia)) {
      if (m.winner === ia) w += 1;
      else l += 1;
    }
  }
  return { w, l };
}

/**
 * 大会の日の結果をライバルの記録に足す（§4-1）。
 * 数えるのは全員参加の大会（kind === 'qualifier'）での実戦（不戦勝・不成立は数えない）。直接対決はどの大会でも数える。
 */
export function tallyRivalDay(params: {
  progress: GameProgress;
  year: number;
  kind: string;
  season: Season | null;
  players: PlayerTournamentResult[];
  cpuBefore: CpuMonster[];
  cpuAfter: CpuMonster[];
}): GameProgress {
  const { progress: p, year, kind, season, players } = params;
  const st = p.rival;
  const c = st?.current;
  if (!st || !c || c.outcome || c.year !== year) return p;
  let next: RivalYear = c;
  // 直接対決（同じ大会にいれば、どの大会でも）
  const seen = new Set<string>();
  let hw = 0;
  let hl = 0;
  for (const r of players) {
    if (seen.has(r.bracket.key) || !c.delegateId) continue;
    seen.add(r.bracket.key);
    const h = headToHead(r.bracket, c.delegateId, c.aceId);
    hw += h.w;
    hl += h.l;
  }
  if (hw + hl > 0) next = { ...next, h2h: { w: next.h2h.w + hw, l: next.h2h.l + hl } };
  if (kind === 'qualifier' && season) {
    const mine = players.filter((r) => r.bracket.kind === 'qualifier' && r.bracket.format !== 'cancel' && r.bracket.entrants[r.placement.entrant]?.id === c.delegateId);
    const pn = mine.reduce((a, r) => a + r.placement.matches, 0);
    const pv = mine.reduce((a, r) => a + r.placement.wins, 0);
    const before = params.cpuBefore.find((x) => x.id === c.aceId);
    const after = params.cpuAfter.find((x) => x.id === c.aceId);
    const rn = before && after ? Math.max(0, after.matches - before.matches) : 0;
    const rv = before && after ? Math.max(0, after.wins - before.wins) : 0;
    const rec: RivalSeasonRecord = { season, player: { n: pn, v: pv }, rival: { n: rn, v: rv } };
    next = {
      ...next,
      player: { n: next.player.n + pn, v: next.player.v + pv },
      rival: { n: next.rival.n + rn, v: next.rival.v + rv },
      seasons: [...next.seasons.filter((x) => x.season !== season), rec]
    };
  }
  if (next === c) return p;
  const total = st.h2hTotal[c.rivalId] ?? { w: 0, l: 0 };
  const h2hTotal = hw + hl > 0 ? { ...st.h2hTotal, [c.rivalId]: { w: total.w + hw, l: total.l + hl } } : st.h2hTotal;
  return { ...p, rival: { ...st, current: next, h2hTotal } };
}

/** 年末の判定（§4-3）：勝率が上なら打倒、下なら打倒ならず、同じなら決着戦の結果で決める（決着戦が済んでいなければ null） */
export function judgeRivalYear(c: RivalYear): 'win' | 'lose' | 'decider' {
  const cmp = compareRates(c.player, c.rival);
  if (cmp > 0) return 'win';
  if (cmp < 0) return 'lose';
  if (!c.decider?.done) return 'decider';
  return c.decider.bouts.filter((b) => b === 'p').length >= 2 ? 'win' : 'lose';
}

/** 決着戦（3本勝負）を始める */
export function startDecider(p: GameProgress): GameProgress {
  const st = p.rival;
  if (!st?.current || st.current.outcome) return p;
  return { ...p, rival: { ...st, current: { ...st.current, decider: { bouts: [], done: false } } } };
}

/** 決着戦がいま進行中か（App で決着戦の画面を出す） */
export function needsDecider(p: GameProgress): boolean {
  const d = p.rival?.current?.decider;
  return !!d && !d.done && !p.rival?.current?.outcome;
}

/** 決着戦の1本の結果を足す。先に2本取ったら終わり */
export function recordDeciderBout(p: GameProgress, winner: 'p' | 'r'): GameProgress {
  const st = p.rival;
  const c = st?.current;
  if (!st || !c?.decider || c.decider.done) return p;
  const bouts = [...c.decider.bouts, winner];
  const done = bouts.filter((b) => b === 'p').length >= 2 || bouts.filter((b) => b === 'r').length >= 2;
  return { ...p, rival: { ...st, current: { ...c, decider: { bouts, done } } } };
}

/** 年末の結果発表（EV-T09）：勝ち負けを決め、打倒ならお守りを渡して次の段へ進める */
export function finishRivalYear(p: GameProgress, day: number): { progress: GameProgress; outcome: 'win' | 'lose'; reward: { grade: AmuletGrade; count: number } | null } {
  const st = p.rival;
  const c = st?.current;
  if (!st || !c || c.outcome) return { progress: p, outcome: 'lose', reward: null };
  const j = judgeRivalYear(c);
  const outcome: 'win' | 'lose' = j === 'win' ? 'win' : 'lose';
  const reward = outcome === 'win' ? stepReward(c.step) : null;
  const done: RivalYear = { ...c, outcome, ...(reward ? { reward } : {}) };
  let next: GameProgress = { ...p, rival: { ...st, current: done, step: outcome === 'win' ? st.step + 1 : st.step, defeated: outcome === 'win' && !st.defeated[c.rivalId] ? { ...st.defeated, [c.rivalId]: c.year } : st.defeated } };
  if (outcome === 'win') {
    next = { ...next, rival: { ...next.rival!, aceId: null, aceGen: 1 } };
    next = addAmulets(next, reward!.grade, reward!.count);
  }
  void day;
  return { progress: next, outcome, reward };
}

/**
 * 毎日の CPU 処理のあと：エースが引退・寿命でいなくなっていたら、その子（血統を引き継ぐ）を次のエースにする（§3）。
 * 引退は12月の最終日（年をまたぐとき）だけなので、年の途中で代わることはない。
 */
export function replaceRetiredAce(p: GameProgress, today: number, species: SpeciesDef[], fallbackDistrict: string): { progress: GameProgress; event: string | null } {
  const st = p.rival;
  if (!st?.aceId) return { progress: p, event: null };
  const ace = p.cpu.find((c) => c.id === st.aceId);
  if (ace && isCpuActive(ace, today + 1) && !ace.retired) return { progress: p, event: null };
  const d = rivalForStep(st.current?.step ?? st.step);
  const parent = ace ?? undefined;
  const seq = p.cpuSeq + 1;
  const id = `cpu-${seq}`;
  const gen = st.aceGen + 1;
  const total = parent ? statTotal(parent.cur) : d.baseTotal;
  const child = createAce({ d, step: st.step, id, district: parent?.district ?? fallbackDistrict, total, today: today + 1, species, gen, ...(parent ? { parent } : {}) });
  const name = parent?.name ?? d.aceName;
  return {
    progress: { ...p, cpu: [...p.cpu, child], cpuSeq: seq, rival: { ...st, aceId: id, aceGen: gen } },
    event: `ライバル ${d.name} のエース ${name} が引退しました。来年からは子の ${child.name} が受け継ぎます`
  };
}

/** 代表を選べる自牧場の現役 */
export function delegateCandidates(s: { monsters: MonsterEntity[]; meta: { currentDay: number } }): MonsterEntity[] {
  return s.monsters.filter((m) => m.lifeStage === 1 && isCompetitionAge(s.meta.currentDay, m.birthDay));
}
