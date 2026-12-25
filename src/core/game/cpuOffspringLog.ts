/**
 * 他牧場の産駒の記録（2026-12-21 ユーザー指示：種モンスターの「産駒実績」に自牧場以外の子も入れる）。
 * CPU の種付けで生まれた子（親を持つ CPU）は、生きている間は progress.cpu に残るので、そこから数える。
 * 引退・寿命で箱庭からいなくなった子は：
 * - 地域大会以上で優勝した子（産駒実績の一覧に出す子、isMajorTitle）だけ、短い記録にして progress.cpuOffspringLog に残す。
 *   父ごとに成績の良い順で CPU_OFFSPRING_KEEP 体まで【仮決め】
 * - それ以外の子（と、上限からあふれた子）は、父ごとの数と勝敗の合計だけを progress.cpuOffspringStats に足す
 *   （産駒の数と「全産駒の勝敗の合計」に入れるため）
 * 父がもう箱庭にいない（画面で見ることがない）ものは消す。母の側は残さない
 * （他牧場の繁殖メスは画面で見ることがない。自牧場のメスの子は記録室に残る）。
 */
import type { CpuMonster, CpuOffspringRecord, CpuOffspringStats } from './state.ts';

/** 父1体あたり残す、いなくなった子の記録の数【仮決め】 */
export const CPU_OFFSPRING_KEEP = 30;

/**
 * 地域大会以上の優勝か（2026-12-21 ユーザー指示：産駒実績の一覧には地域大会優勝以上の実績がある子だけ出す）。
 * タイトルの文字は「N年 春の地域大会 優勝」「N年 夏の全国大会 優勝」「N年 世界大会 優勝」。
 * 「夏の全国大会 地区予選」「冬 地域予選」などの予選の優勝は入れない
 */
export function isMajorTitle(title: string): boolean {
  if (/予選/.test(title)) return false;
  return /(地域大会|全国大会|世界大会)/.test(title);
}

export function hasMajorTitle(titles: readonly string[]): boolean {
  return titles.some(isMajorTitle);
}

function score(r: CpuOffspringRecord): number {
  return r.titles.filter(isMajorTitle).length * 1_000_000 + r.wins * 1_000 + r.matches;
}

function addStat(stats: CpuOffspringStats, sireId: string, matches: number, wins: number): void {
  const x = stats[sireId] ?? { count: 0, matches: 0, wins: 0 };
  stats[sireId] = { count: x.count + 1, matches: x.matches + matches, wins: x.wins + wins };
}

/**
 * 箱庭からいなくなった CPU のうち、父を持つ子を記録に足す。
 * living：まだ箱庭か自牧場にいる個体の ID（父がこの中にいるものだけ残す）
 */
export function recordRemovedOffspring(
  log: readonly CpuOffspringRecord[],
  stats0: Readonly<CpuOffspringStats>,
  removed: readonly CpuMonster[],
  living: ReadonlySet<string>,
  day: number
): { log: CpuOffspringRecord[]; stats: CpuOffspringStats } {
  const stats: CpuOffspringStats = {};
  for (const [k, v] of Object.entries(stats0)) if (living.has(k)) stats[k] = v;
  const added: CpuOffspringRecord[] = [];
  for (const c of removed) {
    if (!c.sireId || !living.has(c.sireId)) continue;
    if (!hasMajorTitle(c.titles)) {
      addStat(stats, c.sireId, c.matches, c.wins);
      continue;
    }
    added.push({
      id: c.id,
      name: c.name,
      sex: c.sex,
      speciesId: c.speciesId,
      attrId: c.attrId,
      birthDay: c.birthDay,
      sireId: c.sireId,
      damId: c.damId ?? null,
      matches: c.matches,
      wins: c.wins,
      titles: [...c.titles],
      endDay: day,
      reason: day - c.birthDay + 1 >= c.lifespanDays ? '死亡' : '引退'
    });
  }
  const ids = new Set(added.map((r) => r.id));
  const all = [...log.filter((r) => !ids.has(r.id)), ...added].filter((r) => r.sireId !== null && living.has(r.sireId));
  // 父ごとに成績の良い順で CPU_OFFSPRING_KEEP 体まで。あふれた子は数と勝敗の合計だけ残す
  const bySire = new Map<string, CpuOffspringRecord[]>();
  for (const r of all) {
    const list = bySire.get(r.sireId!) ?? [];
    list.push(r);
    bySire.set(r.sireId!, list);
  }
  const keep = new Set<string>();
  for (const [sireId, list] of bySire) {
    list.sort((a, b) => score(b) - score(a) || b.birthDay - a.birthDay);
    list.forEach((r, i) => {
      if (i < CPU_OFFSPRING_KEEP) keep.add(r.id);
      else addStat(stats, sireId, r.matches, r.wins);
    });
  }
  return { log: all.filter((r) => keep.has(r.id)), stats };
}
