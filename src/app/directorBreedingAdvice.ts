/**
 * 交配画面の「牧場長のアドバイス」（2026-12-20 ユーザー指示：IMAMON_director_breeding_comments.md）。
 * 担当牧場長の「配合助言」ランク（directorRanks[2]、無ければ総合ランク。いなければ E）で、話す詳しさが変わる。
 * - 両親を選んだとき：その組み合わせの評価（配合可否・健康 → 能力への期待 → ニックス → インブリード → 期待因子の順）
 * - 片親だけのとき：S ランクだけが相手を推薦する（能力重視・健康重視・バランス重視で各1体まで）
 * 既存の配合の判定（previewBreedingPair）を読むだけで、確率・配合可否・遺伝の結果は変えない。
 * 既存の判定が無い項目（健康の3段階・能力への期待・総合評価）は「未判定」（null）として扱う。
 */
import type { BreedingPairPreview } from '../core/genetics/breedingService.ts';
import { STAT_NAMES } from '../core/game/rules.ts';
import type { MonsterEntity } from '../core/types/monster.ts';

export type AdviceRank = 'S' | 'A' | 'B' | 'C' | 'D' | 'E';
const RANKS: AdviceRank[] = ['E', 'D', 'C', 'B', 'A', 'S'];

/** 0:E〜5:S → 文字。牧場長がいなければ E */
export function adviceRankOf(director: { overallRank: number; directorRanks: readonly number[] | null } | undefined): AdviceRank {
  if (!director) return 'E';
  const r = director.directorRanks?.[2] ?? director.overallRank;
  return RANKS[Math.max(0, Math.min(5, r))] ?? 'E';
}

export type Health = 'severe' | 'caution' | 'low';
export type Ability = 'high' | 'normal' | 'low';
export type NicksKind = 'double' | 'single' | 'yes' | 'none';

/** 組み合わせの判定（null は未判定・データなし。0 本と未判定は区別する） */
export interface PairJudgement {
  /** 配合できるか。null は確認できない */
  breedable: boolean | null;
  reasons: string[];
  health: Health | null;
  ability: Ability | null;
  nicks: NicksKind | null;
  inbreeding: {
    /** 既存の判定の本数。null は不明 */
    count: number | null;
    /** 共通の祖先がいるか（本数が分からなくても分かる場合）。null は不明 */
    any: boolean | null;
    /** 「ルカ（3×4）」の形。一部でも欠けたら null */
    details: string[] | null;
  };
  /** 受け継ぐ可能性のある因子の能力名（重複なし）。null は未判定 */
  factors: string[] | null;
}

/**
 * 既存の判定から作る。
 * - 配合可否：preview.canBreed と restrictionErrors（季節・出産待ちなど画面側の理由は extraReasons で足す）
 * - ニックス：preview.nicks.category（double/single/none。reverse＝相性が悪い も「成立しない」として none）
 * - インブリード：preview.inbreeding.crosses（本数＝件数、内訳＝祖先名と crossLabel）
 * - 期待因子：父か母が持つ能力因子（breedMonsters の誕生時の因子判定で、親の因子があると子に付きやすくなる）
 * - 健康・能力への期待：既存の判定が無いので null（未判定）
 */
export function judgePair(preview: BreedingPairPreview | null, father: Pick<MonsterEntity, 'factorMask32'> | undefined, mother: Pick<MonsterEntity, 'factorMask32'> | undefined, extraReasons: string[] = []): PairJudgement {
  if (!preview || !father || !mother) {
    return { breedable: null, reasons: [], health: null, ability: null, nicks: null, inbreeding: { count: null, any: null, details: null }, factors: null };
  }
  const reasons = [...preview.restrictionErrors, ...extraReasons];
  const crosses = preview.inbreeding.crosses;
  const details = crosses.every((c) => c.ancestorName && c.crossLabel) ? crosses.map((c) => `${c.ancestorName}（${c.crossLabel}）`) : null;
  const mask = ((father.factorMask32 | mother.factorMask32) >>> 0) & 0xff;
  const factors = STAT_NAMES.filter((_, k) => (mask & (1 << k)) !== 0);
  const cat = preview.nicks.category;
  return {
    breedable: preview.canBreed && extraReasons.length === 0,
    reasons,
    health: null,
    ability: null,
    nicks: cat === 'double' ? 'double' : cat === 'single' ? 'single' : cat === 'none' || cat === 'reverse' ? 'none' : null,
    inbreeding: { count: crosses.length, any: crosses.length > 0, details },
    factors: [...new Set(factors)]
  };
}

const isSA = (r: AdviceRank) => r === 'S' || r === 'A';
const isBC = (r: AdviceRank) => r === 'B' || r === 'C';

/** 「筋力」「筋力と素早さ」「筋力、知力と素早さ」 */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join('、')}と${names[names.length - 1]}`;
}

/** 両親を選んだときの牧場長の話（表の順に1行ずつ） */
export function pairAdviceLines(rank: AdviceRank, j: PairJudgement): string[] {
  // 3.1 配合可否・健康
  if (j.breedable === null) return ['配合できるか、まだ確認できません。'];
  if (j.breedable === false) return ['この組み合わせでは配合できません。', ...j.reasons];
  const lines: string[] = [];
  const severe = j.health === 'severe';
  if (severe) lines.push('健康面のリスクが高い配合です。ほかの相手も検討しましょう。');
  else if (j.health === 'caution') {
    if (isSA(rank)) lines.push('健康面には少し注意が必要ですよ。');
    else if (isBC(rank)) lines.push('体調面が少し気になりますね。');
  } else if (j.health === 'low') {
    if (isSA(rank)) lines.push('健康面の心配は少なそうですね。');
  } else if (isSA(rank)) lines.push('健康面はまだ判断できません。');

  // 3.2 能力への期待（重大な健康リスクがあるときは言わない）
  if (!severe) {
    const a = j.ability;
    if (rank === 'E') lines.push('いい子が生まれるといいですね！');
    else if (rank === 'D') lines.push(a === 'high' && j.health !== null ? 'おっ、いい子が生まれそうな気がしますよ。' : 'さて、どんな子になりますかね。');
    else if (isSA(rank)) {
      lines.push(a === 'high' ? '能力の高い子が期待できそうです。' : a === 'normal' ? '能力面は標準的な見込みです。' : a === 'low' ? '能力を重視するなら、ほかの相手も見てみましょう。' : '能力の見込みはまだ判断できません。');
    } else {
      lines.push(a === 'high' ? 'なかなか有望な組み合わせですよ。' : a === 'normal' ? 'まずまずの組み合わせですね。' : a === 'low' ? '能力面では少し物足りないかもしれません。' : '能力の見込みはまだ判断できません。');
    }
  }

  // 3.3 ニックス（S・A は種類、B は成立の有無）
  if (j.nicks && (isSA(rank) || rank === 'B')) {
    if (j.nicks === 'none') lines.push(isSA(rank) ? 'この組み合わせではニックスは成立しません。' : 'ニックスはなさそうですね。');
    else if (rank === 'B' || j.nicks === 'yes') lines.push('ニックスが成立していますね。');
    else lines.push(j.nicks === 'double' ? 'ダブルニックスが成立していますよ。' : 'シングルニックスが成立していますよ。');
  }

  // 3.4 インブリード（S は本数と内訳、A は本数、B は有無）
  const ib = j.inbreeding;
  if (isSA(rank) || rank === 'B') {
    if (ib.count !== null) {
      if (ib.count === 0) lines.push(rank === 'B' ? '共通の祖先は見当たりませんね。' : 'インブリードはありません。');
      else if (rank === 'B') lines.push('共通の祖先がいますよ。');
      else if (rank === 'S' && ib.details && ib.details.length === ib.count) lines.push(`インブリードは${ib.count}本です。内訳は${ib.details.join('、')}です。`);
      else lines.push(`インブリードは${ib.count}本です。`);
    } else if (ib.any === true) lines.push('共通の祖先がいますよ。');
  }

  // 3.5 期待因子（S だけ。重大な健康リスクがあるときは言わない）
  if (rank === 'S' && !severe && j.factors && j.factors.length > 0) {
    const names = j.factors.map((n) => n.replace(/因子$/, ''));
    lines.push(`${joinNames(names)}の因子を受け継ぐ可能性がありますよ。`);
  }
  return lines;
}

/** 推薦の候補（今選べて配合できる相手）。評価が無い項目は null */
export interface PartnerCandidate {
  id: string;
  name: string;
  ability: number | null;
  health: Health | null;
  /** 能力と健康を合わせた既存の総合評価（今は無い） */
  overall: number | null;
}

const HEALTH_ORDER: Record<Health, number> = { low: 0, caution: 1, severe: 2 };

/** 片親だけを選んだときの推薦（S ランクだけ。ほかのランクは何も言わない） */
export function recommendLines(rank: AdviceRank, candidates: PartnerCandidate[]): string[] {
  if (rank !== 'S') return [];
  // 健康リスクが重大・未判定の候補は除く
  const pool = candidates.filter((c) => c.health !== null && c.health !== 'severe');
  const pick = (score: (c: PartnerCandidate) => number | null, better: (a: number, b: number) => boolean): PartnerCandidate | null => {
    let best: PartnerCandidate | null = null;
    let bestV = 0;
    for (const c of pool) {
      const v = score(c);
      if (v === null) continue;
      if (!best || better(v, bestV)) {
        best = c;
        bestV = v;
      }
    }
    return best;
  };
  const ability = pick((c) => c.ability, (a, b) => a > b);
  const health = pick((c) => (c.health ? HEALTH_ORDER[c.health] : null), (a, b) => a < b);
  const balance = pick((c) => c.overall, (a, b) => a > b);
  const winners = new Map<string, { c: PartnerCandidate; kinds: ('能力' | '健康' | 'バランス')[] }>();
  for (const [c, kind] of [
    [ability, '能力'],
    [health, '健康'],
    [balance, 'バランス']
  ] as const) {
    if (!c) continue;
    const w = winners.get(c.id) ?? { c, kinds: [] };
    w.kinds.push(kind);
    winners.set(c.id, w);
  }
  if (winners.size === 0) return ['今はおすすめできる相手が見当たりませんね。'];
  const lines: string[] = [];
  for (const { c, kinds } of winners.values()) {
    const note = c.health === 'caution' ? '（健康面に注意）' : '';
    if (kinds.length === 1) {
      lines.push(
        kinds[0] === '能力'
          ? `能力を伸ばしたいなら、${c.name}がおすすめですよ。${note}`
          : kinds[0] === '健康'
            ? `健康面を優先するなら、${c.name}がいいでしょう。${note}`
            : `能力と健康の両方を考えるなら、${c.name}ですね。${note}`
      );
    } else {
      lines.push(`${kinds.join('と')}のどちらを重視しても、${c.name}がおすすめですよ。${note}`);
    }
  }
  if (!balance) lines.push('（バランス重視：評価データ不足）');
  return lines;
}
