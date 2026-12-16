import type { Bracket, MatchRec, TournamentKind } from '../core/game/tournament.ts';
import type { SpeciesDef } from '../core/types/master.ts';
import type { MonsterEntity } from '../core/types/monster.ts';

/**
 * 特殊演出動画（docs/design/24、2026-12-14）。どの場面でどの動画を流すかを決める。
 * 置き場所：public/video/special/<名前>.mp4（縦長 720×1280、音声なし）。
 * 動画はすべてタップで飛ばせる。読み込めない・再生できないときは動画を飛ばして今までの演出を出す。
 */
export type SpecialVideoKey =
  | 'birth_normal'
  | 'birth_good'
  | 'birth_star'
  | 'birth_star_dragon'
  | `final_${StageTier}`
  | `victory_${StageTier}`
  | 'opening_national'
  | 'opening_world';

export type StageTier = 'district' | 'regional' | 'national' | 'world';
export type BirthTier = 'normal' | 'good' | 'star';

export function specialVideoUrl(key: SpecialVideoKey): string {
  return `/video/special/${key}.mp4`;
}

/** ドラゴン（特殊配合の最高希少種）。生まれるときは能力に関係なく専用の動画を出す */
export const DRAGON_SPECIES_ID = '18';

/**
 * 誕生の期待度の境目【仮決め 2026-12-14】。潜在能力8項目の合計 ÷ 種族の基準値（傾向×200）の合計。
 * 1項目ごとに基準の 0.7〜1.3 倍に収まる（breedingService）。上等＝1.05 倍以上、スター＝1.12 倍以上。
 */
export const BIRTH_TIER_THRESHOLD = { good: 1.05, star: 1.12 } as const;

export function birthPotentialRatio(m: Pick<MonsterEntity, 'speciesId' | 'potentialStats'>, species: readonly SpeciesDef[]): number {
  const sp = species.find((x) => x.id === m.speciesId);
  let pot = 0;
  let base = 0;
  for (let k = 0; k < 8; k++) {
    pot += m.potentialStats[k] ?? 0;
    base += (sp?.tendency[k] ?? 3) * 200;
  }
  return base > 0 ? pot / base : 1;
}

export function birthTier(ratio: number): BirthTier {
  if (ratio >= BIRTH_TIER_THRESHOLD.star) return 'star';
  if (ratio >= BIRTH_TIER_THRESHOLD.good) return 'good';
  return 'normal';
}

export function birthVideoKey(m: Pick<MonsterEntity, 'speciesId' | 'potentialStats'>, species: readonly SpeciesDef[]): SpecialVideoKey {
  if (m.speciesId === DRAGON_SPECIES_ID) return 'birth_star_dragon';
  return `birth_${birthTier(birthPotentialRatio(m, species))}`;
}

/** 大会の格。地区予選（夏・冬の全国予選を含む）・月例は地区、冬の地域予選は地域として扱う */
export function stageTier(kind: TournamentKind): StageTier {
  switch (kind) {
    case 'regional':
    case 'winterRegionalQ':
      return 'regional';
    case 'national':
      return 'national';
    case 'world':
      return 'world';
    default:
      return 'district';
  }
}

const playerIn = (b: Bracket, m: MatchRec): boolean => [m.a, m.b].some((i) => i !== null && !!b.entrants[i]?.isPlayer);

/** 自分が出る決勝戦の直前に流す動画。決勝が無い形式（総当たり・中止）では流さない */
export function finalVideoKey(b: Bracket, m: MatchRec): SpecialVideoKey | null {
  if (b.format !== 'tournament' && b.format !== 'single') return null;
  if (m.round !== b.rounds || !playerIn(b, m)) return null;
  return `final_${stageTier(b.kind)}`;
}

/** 自分が優勝したときに「優勝！」の前に流す動画 */
export function victoryVideoKey(b: Bracket, champion: boolean): SpecialVideoKey | null {
  if (!champion || b.format === 'cancel' || !b.entrants.some((e) => e.isPlayer)) return null;
  return `victory_${stageTier(b.kind)}`;
}

/** 全国・世界大会に自分が出場したときだけ、最初に流す開会式 */
export function openingVideoKey(b: Pick<Bracket, 'kind' | 'format' | 'entrants'>): SpecialVideoKey | null {
  if (b.format === 'cancel' || !b.entrants.some((e) => e.isPlayer)) return null;
  if (b.kind === 'national') return 'opening_national';
  if (b.kind === 'world') return 'opening_world';
  return null;
}

/** 次に流しそうな動画を先に読み込んでおく（スマホで待たせないため）。同じ動画は1回だけ */
const prefetched = new Set<string>();
export function prefetchSpecialVideo(key: SpecialVideoKey | null): void {
  if (!key || typeof document === 'undefined') return;
  const url = specialVideoUrl(key);
  if (prefetched.has(url)) return;
  prefetched.add(url);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'video';
  link.href = url;
  document.head.appendChild(link);
}

/** デバッグで1本ずつ見るための一覧（流れる順） */
export const SPECIAL_VIDEO_LIST: readonly { key: SpecialVideoKey; label: string }[] = [
  { key: 'birth_normal', label: '誕生・通常' },
  { key: 'birth_good', label: '誕生・上等' },
  { key: 'birth_star', label: '誕生・スター' },
  { key: 'birth_star_dragon', label: '誕生・ドラゴン' },
  { key: 'opening_national', label: '開会式・全国' },
  { key: 'opening_world', label: '開会式・世界' },
  { key: 'final_district', label: '決勝前・地区' },
  { key: 'final_regional', label: '決勝前・地域' },
  { key: 'final_national', label: '決勝前・全国' },
  { key: 'final_world', label: '決勝前・世界' },
  { key: 'victory_district', label: '優勝・地区' },
  { key: 'victory_regional', label: '優勝・地域' },
  { key: 'victory_national', label: '優勝・全国' },
  { key: 'victory_world', label: '優勝・世界' }
];

/**
 * 動画の上に重ねる文字（2026-12-14 ユーザー依頼）。毛筆の字は public/fonts/ の玉ねぎ楷書「激」無料版（tamanegi-special.woff2、玉点堂。ゲーム内利用・加工可）、世界大会の開幕・優勝は Dela Gothic One（dela-gothic-special.woff2、SIL OFL）。どちらも必要な字だけに絞ったもの。
 * 毛筆で書く字は決まった言葉だけ（フォントに入っている字だけ）。大会名・モンスター名はふつうの太字で出す。
 */
export type VideoCaption =
  | { kind: 'opening'; text: '全国大会開幕！' | '世界大会開幕！'; style: 'brush' | 'speed' }
  | { kind: 'victory'; tier: StageTier; title: string; name: string }
  | { kind: 'final'; tier: StageTier; title: string };

/** 大会名から「〇〇大会決勝戦」の〇〇大会の部分を作る（ランクの付いた地区大会などはそのまま） */
export function captionFor(key: SpecialVideoKey, ctx: { title: string; name?: string }): VideoCaption | null {
  if (key === 'opening_national') return { kind: 'opening', text: '全国大会開幕！', style: 'brush' };
  if (key === 'opening_world') return { kind: 'opening', text: '世界大会開幕！', style: 'speed' };
  const m = /^(final|victory)_(district|regional|national|world)$/.exec(key);
  if (!m) return null;
  const tier = m[2] as StageTier;
  if (m[1] === 'final') return { kind: 'final', tier, title: ctx.title };
  return { kind: 'victory', tier, title: ctx.title, name: ctx.name ?? '' };
}

/** デバッグで見るときの仮の大会名・名前 */
export const DEBUG_CAPTION_TITLE: Record<StageTier, string> = { district: '地区大会', regional: '春の地域大会', national: '夏の全国大会', world: '世界大会' };
export function debugCaption(key: SpecialVideoKey): VideoCaption | null {
  const tier = (/_(district|regional|national|world)$/.exec(key)?.[1] ?? 'district') as StageTier;
  return captionFor(key, { title: DEBUG_CAPTION_TITLE[tier], name: 'イマモン' });
}
