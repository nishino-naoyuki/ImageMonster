/**
 * 牧場長の幼体へのコメント（2026-12-20 ユーザーの依頼、同日「月ごとに内容を変える」に変更）。
 * 幼年期の子について、ゲーム内の月ごとに1つの項目だけを牧場長が鑑定して話す（台詞は directorCommentLines.ts）。
 *   1月：成長タイプ　2月：健康　3〜10月：生命力・筋力・知力・頑丈さ・精神力・素早さ・器用さ・持久力の潜在値
 *   11月：成長速度　12月：ポテンシャルの総合力
 * 牧場長の「素質鑑定」ランク（directorRanks[1]、無ければ総合ランク）で、見分けられる細かさが変わる
 * （S は12段階、A は6、B は4、C は3、D は2、E は1。台詞表のランクの列がすでにそうまとめてある）。
 * 評価は全種族共通の絶対評価（同じ種族の中での順位は使わない）。同じ月・同じ子なら、いつ開いても同じ台詞。
 */
import { GRADE_LINES, GROWTH_TYPE_LINES } from './directorCommentLines.ts';
import { STAT_RANK_MIN } from './rules.ts';
import type { MonsterEntity } from '../types/monster.ts';
import type { StaffOverallRank, StaffRecord } from '../types/world.ts';

/** 入力が足りない・知らない値のとき（最低評価としては扱わない） */
export const UNKNOWN_LINE = 'まだ判断できませんね。';

/** 雇っている牧場長（いなければ undefined） */
export function currentDirector(staff: StaffRecord[]): StaffRecord | undefined {
  return staff.find((s) => s.role === 2 && s.status === 1);
}

/** 牧場長の素質鑑定ランク（いなければ null） */
export function appraisalRank(staff: StaffRecord[]): StaffOverallRank | null {
  const d = currentDirector(staff);
  if (!d) return null;
  return d.directorRanks?.[1] ?? d.overallRank;
}

/** 月 → 鑑定する項目の名前（画面や記録用） */
export const MONTHLY_TOPIC = ['', '成長タイプ', '健康', '生命力', '筋力', '知力', '頑丈さ', '精神力', '素早さ', '器用さ', '持久力', '成長速度', 'ポテンシャルの総合力'] as const;

export type Grade = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
const clampGrade = (g: number): Grade => Math.max(1, Math.min(12, Math.round(g))) as Grade;

/**
 * 潜在値（0〜999）→ 評価1〜12【仮決め 2026-12-20】。
 * 既存の能力ランク（statRank：S≥900・A≥750・B≥600・C≥450・D≥300）の各ランクを上下2つに分けた。
 * だから A ランクの牧場長（2段階ずつまとめて見る）の言うことは、能力ランクの E〜S とちょうど同じになる。
 * S（900〜）は 950 で、E（〜299）は 150 で分ける。
 */
export function potentialGrade(value: number): Grade | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const [s, a, b, c, d] = STAT_RANK_MIN; // 900, 750, 600, 450, 300
  if (value >= s) return value >= s + 50 ? 12 : 11;
  if (value < d) return value >= d / 2 ? 2 : 1;
  const bands = [a, b, c, d]; // 750, 600, 450, 300（幅150を半分ずつ）
  for (let i = 0; i < bands.length; i++) {
    const lo = bands[i]!;
    if (value >= lo) return ((10 - i * 2) - (value >= lo + 75 ? 0 : 1)) as Grade;
  }
  return null;
}

/** 体質（0:非常虚弱〜4:非常健康）→ 評価【仮決め】。普通（全体の約半分）は平均よりほんの少し下の 6 */
const CONSTITUTION_GRADE: Record<number, Grade> = { 0: 1, 1: 3, 2: 6, 3: 9, 4: 12 };

/**
 * 成長速度（伸び盛りのときの伸びの速さ）：ageEfficiency の台形の高さ H = 36 / 面積 = 72 / (E + L)。
 * 早熟の基準は約1.2、普通1.0、晩成0.86、持続0.67。0.05 ごとに1段階【仮決め】（1.15 以上で 12、0.65 未満で 1）。
 */
export function growthSpeedGrade(growthParams: MonsterEntity['growthParams'] | undefined): Grade | null {
  if (!growthParams) return null;
  const [, L, E] = growthParams;
  const sum = (E ?? NaN) + (L ?? NaN);
  if (!Number.isFinite(sum) || sum <= 0) return null;
  const h = 72 / sum;
  return clampGrade(Math.floor((h - 0.6) / 0.05) + 1);
}

const GROWTH_TYPE_KEY = ['早熟', '普通', '晩成', '持続'] as const;

/** 月（1〜12）と牧場長ランクで、台詞を1つ選ぶ */
export function monthlyJuvenileLine(m: MonsterEntity, rank: StaffOverallRank, month: number): string {
  const col = 5 - rank; // 台詞表の列は S・A・B・C・D・E の順
  if (!(col >= 0 && col <= 5)) return UNKNOWN_LINE;
  if (month === 1) {
    const key = GROWTH_TYPE_KEY[m.growthType];
    return (key && GROWTH_TYPE_LINES[key][col]) || UNKNOWN_LINE;
  }
  let grade: Grade | null = null;
  if (month === 2) grade = CONSTITUTION_GRADE[m.constitution] ?? null;
  else if (month >= 3 && month <= 10) grade = potentialGrade(m.potentialStats?.[month - 3] ?? NaN);
  else if (month === 11) grade = growthSpeedGrade(m.growthParams);
  else if (month === 12) {
    // 8能力の潜在値の合計（＝平均×8）を、1能力と同じ物差しで平均に直して見る【仮決め】。健康・成長速度は入れない
    const p = m.potentialStats;
    grade = p && p.length === 8 ? potentialGrade(p.reduce((a, c) => a + c, 0) / 8) : null;
  }
  const rows = GRADE_LINES[month as keyof typeof GRADE_LINES];
  if (!rows || grade === null) return UNKNOWN_LINE;
  return rows[12 - grade]?.[col] ?? UNKNOWN_LINE;
}

/** 詳細画面の「牧場長の鑑定」に出す台詞（幼年のときだけ使う）。month はゲーム内の月（1〜12） */
export function juvenileComment(m: MonsterEntity, staff: StaffRecord[], month: number): string[] {
  const rank = appraisalRank(staff);
  if (rank === null) return ['（牧場長がいないので、くわしいことは分かりません）'];
  return [monthlyJuvenileLine(m, rank, month)];
}
