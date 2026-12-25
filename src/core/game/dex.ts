/**
 * モンスター図鑑（2026-12-18 提案 DEC-20261218-02【仮決め】）。
 * - 1マス＝種族 × 属性（25種族 × 7属性 ＝ 175マス。無属性は数えない）
 * - 「見た」：大会で同じ大会に出ていた種族×属性。影で出る（コンプリート率には数えない）
 * - 「仲間にした」：自牧場で誕生した・迎えた個体（写真・配合・譲渡・購入）。売却・死亡した個体もアーカイブから数える
 * - 登録数の節目ごとに報酬：MIL と、写真誕生で A 水準の個体が出る割合の上昇
 * - 7属性そろった種族は、その種族の写真誕生で能力因子が付く確率が上がる
 * 進行は GameProgress.dex に保存する（旧セーブには無い。syncDex が自牧場の個体とアーカイブから作る）。
 */
import type { MonsterAppearanceSnapshot } from '../types/appearance.ts';
import type { SpeciesDef } from '../types/master.ts';
import type { MonsterEntity } from '../types/monster.ts';
import type { WorldSnapshot } from '../types/world.ts';
import { applyMoney } from './economy.ts';
import { DAYS_PER_YEAR } from './rules.ts';
import type { GameProgress } from './state.ts';

/** 図鑑に数える属性（炎・水・草・雷・地・光・闇）。無属性（7）は数えない */
export const DEX_ATTR_IDS = [0, 1, 2, 3, 4, 5, 6] as const;

/** 写真誕生の A 水準の割合の基準（photoMonsterGenerator.ts の PHOTO_RARE_RATE と同じ値） */
export const DEX_BASE_RARE_RATE = 0.05;

/** 7属性そろった種族の写真誕生で、能力因子が付く確率に足す値【仮決め】 */
export const DEX_SPECIES_FACTOR_BONUS = 0.05;

export type DexVia = 'photo' | 'breed' | 'gift' | 'unknown';

export interface DexEntry {
  /** 登録した日（通算日） */
  d: number;
  /** 初めての1体 */
  id: string;
  name: string;
  via: DexVia;
  /** 初めての1体の見た目（登録したときに生きていた個体だけ） */
  ap?: MonsterAppearanceSnapshot;
}

export interface DexState {
  /** 仲間にした：キー（dexKey）→ 初めての1体 */
  owned: Record<string, DexEntry>;
  /** 見た：キー → 初めて見た日 */
  seen: Record<string, number>;
  /** 受け取った節目の登録数 */
  rewards: number[];
  /** まだ知らせていない新しい登録（ホームで「図鑑に新しく登録！」を出して消す） */
  fresh: string[];
  /** まだ知らせていない節目の報酬（登録数） */
  freshRewards: number[];
}

export interface DexMilestone {
  count: number;
  /** この節目からの写真誕生の A 水準の割合 */
  rareRate: number;
  mil: number;
  title?: string;
}

/** 登録数の節目と報酬【仮決め 2026-12-18：遊んでから調整】 */
export const DEX_MILESTONES: readonly DexMilestone[] = [
  { count: 10, rareRate: 0.05, mil: 5000 },
  { count: 44, rareRate: 0.08, mil: 20000 },
  { count: 88, rareRate: 0.12, mil: 50000, title: '図鑑ハンター' },
  { count: 132, rareRate: 0.16, mil: 100000 },
  { count: 175, rareRate: 0.2, mil: 0, title: 'IMAMON博士' }
];

export function dexKey(speciesId: string, attrId: number): string {
  return `${speciesId}-${attrId}`;
}

export function isDexAttr(attrId: number): boolean {
  return attrId >= 0 && attrId <= 6;
}

export function emptyDex(): DexState {
  return { owned: {}, seen: {}, rewards: [], fresh: [], freshRewards: [] };
}

export function dexOf(progress: GameProgress): DexState {
  return progress.dex ?? emptyDex();
}

export function dexTotal(speciesIds: readonly string[]): number {
  return speciesIds.length * DEX_ATTR_IDS.length;
}

export function dexOwnedCount(dex: DexState): number {
  return Object.keys(dex.owned).length;
}

/** 7属性そろった種族 */
export function dexCompletedSpecies(dex: DexState, speciesIds: readonly string[]): string[] {
  return speciesIds.filter((sp) => DEX_ATTR_IDS.every((a) => dex.owned[dexKey(sp, a)]));
}

/** 次の節目（すべて受け取っていれば null） */
export function nextDexMilestone(dex: DexState): DexMilestone | null {
  const n = dexOwnedCount(dex);
  return DEX_MILESTONES.find((m) => m.count > n) ?? null;
}

/** 写真誕生の A 水準の割合（受け取った節目のうち一番高いもの） */
export function dexPhotoRareRate(dex: DexState): number {
  let rate = DEX_BASE_RARE_RATE;
  for (const m of DEX_MILESTONES) if (dex.rewards.includes(m.count)) rate = Math.max(rate, m.rareRate);
  return rate;
}

/** 写真誕生のときに使う図鑑の効果（種族はまだ分からないので、種族ごとの因子ボーナスは表で渡す） */
export function dexPhotoBoost(dex: DexState, speciesIds: readonly string[]): { rareRate: number; factorBonusBySpecies: Record<string, number> } {
  const factorBonusBySpecies: Record<string, number> = {};
  for (const sp of dexCompletedSpecies(dex, speciesIds)) factorBonusBySpecies[sp] = DEX_SPECIES_FACTOR_BONUS;
  return { rareRate: dexPhotoRareRate(dex), factorBonusBySpecies };
}

/**
 * 希少種は、その種族を一度でも仲間にする（誕生・迎える）までは名前も姿も「？？？」にする（2026-12-18 ユーザー指示）。
 * 大会で見かけただけでは明かさない。
 */
export function isHiddenRare(species: readonly SpeciesDef[], dex: { owned: Record<string, unknown> }, speciesId: string): boolean {
  const sp = species.find((x) => x.id === speciesId);
  return !!sp?.isRare && !DEX_ATTR_IDS.some((a) => dex.owned[dexKey(speciesId, a)]);
}

/** 受け取った称号（新しい順） */
export function dexTitles(dex: DexState): string[] {
  return DEX_MILESTONES.filter((m) => m.title && dex.rewards.includes(m.count))
    .map((m) => m.title!)
    .reverse();
}

/**
 * 生まれ方。写真誕生は幼年（0歳）で登録される。1歳以上で初代のまま迎えた子は、譲渡・購入（ゲーム開始の贈りもの・繁殖用メスの購入など）。
 */
function viaOf(m: MonsterEntity, progress: GameProgress, realIds: Set<string>, day: number): DexVia {
  if (progress.starterGift?.monsterId === m.monsterId) return 'gift';
  if (m.sireId && realIds.has(m.sireId)) return 'breed';
  if (m.generation > 1) return 'breed';
  return day - m.birthDay >= DAYS_PER_YEAR ? 'gift' : 'photo';
}

/**
 * 自牧場の個体（今いる個体とアーカイブ）を図鑑に登録し、節目の報酬を渡す。
 * 変わらなければ同じオブジェクトを返す（何度呼んでもよい）。
 * @param announce false のときは新しい登録を知らせない（旧セーブを初めて開いたときの一括登録など）
 */
export function syncDex<T extends WorldSnapshot & { progress: GameProgress }>(s: T, opts: { announce?: boolean } = {}): T {
  const announce = opts.announce ?? true;
  const progress = s.progress;
  const before = progress.dex;
  const dex: DexState = before ? { ...before, owned: { ...before.owned } } : emptyDex();
  const day = s.meta.currentDay;
  const center = s.playerCenter.centerId;
  const realIds = new Set<string>([...s.monsters.map((m) => m.monsterId), ...progress.archive.map((a) => a.monsterId)]);
  const added: string[] = [];

  // アーカイブ（売却・死亡・引退した子）は誕生日の早い順に、今いる子より先に見る（初めての1体を正しく取る）
  const candidates: { key: string; birth: number; entry: DexEntry }[] = [];
  for (const a of progress.archive) {
    if (!isDexAttr(a.attrId)) continue;
    candidates.push({ key: dexKey(a.speciesId, a.attrId), birth: a.birthDay, entry: { d: Math.min(day, a.endDay), id: a.monsterId, name: a.name, via: a.generation > 1 ? 'breed' : 'unknown' } });
  }
  for (const m of s.monsters) {
    if (m.centerId !== center || !isDexAttr(m.attrId)) continue;
    candidates.push({ key: dexKey(m.speciesId, m.attrId), birth: m.birthDay, entry: { d: day, id: m.monsterId, name: m.name, via: viaOf(m, progress, realIds, day), ap: m.appearance } });
  }
  candidates.sort((x, y) => x.birth - y.birth);
  for (const c of candidates) {
    if (dex.owned[c.key]) continue;
    dex.owned[c.key] = c.entry;
    added.push(c.key);
  }

  // 節目の報酬
  const n = dexOwnedCount(dex);
  const reached = DEX_MILESTONES.filter((m) => m.count <= n && !dex.rewards.includes(m.count));
  if (added.length === 0 && reached.length === 0 && before) return s;

  dex.rewards = [...dex.rewards, ...reached.map((m) => m.count)];
  dex.fresh = announce ? [...dex.fresh, ...added] : dex.fresh;
  dex.freshRewards = [...dex.freshRewards, ...reached.map((m) => m.count)];
  let snap: T = s;
  let prog: GameProgress = { ...progress, dex };
  for (const m of reached) {
    if (m.mil <= 0) continue;
    const moved = applyMoney(snap, prog, m.mil, `図鑑の報酬（${m.count}種登録）`);
    snap = moved.snapshot;
    prog = moved.progress;
  }
  return { ...snap, progress: prog };
}

/** 大会で同じ大会に出ていた種族×属性を「見た」にする */
export function markDexSeen(progress: GameProgress, entrants: readonly { speciesId: string; attrId: number }[], day: number): GameProgress {
  const dex = dexOf(progress);
  let seen: Record<string, number> | null = null;
  for (const e of entrants) {
    if (!isDexAttr(e.attrId)) continue;
    const k = dexKey(e.speciesId, e.attrId);
    if (dex.seen[k] !== undefined || (seen && seen[k] !== undefined)) continue;
    seen ??= { ...dex.seen };
    seen[k] = day;
  }
  return seen ? { ...progress, dex: { ...dex, seen } } : progress;
}

/** 知らせることがあるか（新しい登録か節目の報酬） */
export function hasDexNews(progress: GameProgress): boolean {
  const dex = progress.dex;
  return Boolean(dex && (dex.fresh.length > 0 || dex.freshRewards.length > 0));
}

/** 新しい登録・節目の報酬を知らせ終えた */
export function clearDexFresh(progress: GameProgress): GameProgress {
  const dex = progress.dex;
  if (!dex || (dex.fresh.length === 0 && dex.freshRewards.length === 0)) return progress;
  return { ...progress, dex: { ...dex, fresh: [], freshRewards: [] } };
}
