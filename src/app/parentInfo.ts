/**
 * 父母（種モンスター・繁殖モンスター）の詳細画面と、自牧場の個体の詳細画面で使う「実績」と「産駒（子）」の集計
 * （2026-12-20 ユーザー指示：交配画面の父母を「血統表／現役実績／産駒実績」のタブで見せる）。
 * 画面に出すのは成績と子の一覧だけ。潜在能力などの内部値は出さない。
 */
import type { Snap } from '../core/game/dayProcessor.ts';
import { hasMajorTitle } from '../core/game/cpuOffspringLog.ts';
import { isCompetitionAge } from '../core/game/rules.ts';
import type { CpuMonster } from '../core/game/state.ts';
import { displayAncestorName } from '../core/game/names.ts';
import type { MonsterAppearanceSnapshot } from '../core/types/appearance.ts';

/** 現役時代の成績（自牧場・記録室・他牧場のどこにいても同じ形で見せる） */
export interface CareerView {
  matches: number;
  wins: number;
  titles: string[];
  /** 最高成績（自牧場で走った子だけ分かる） */
  best: string | null;
  /** 獲得賞金（自牧場で走った子だけ分かる） */
  prize: number | null;
}

/**
 * 個体の現役成績。自牧場にいる → 自牧場の記録、他牧場（売却した子も含む）→ 他牧場での通算、
 * 記録室だけにいる（死亡など）→ 記録室の記録。どこにも無ければ null
 */
export function careerOf(s: Snap, id: string): CareerView | null {
  const own = s.monsters.find((m) => m.monsterId === id);
  const c = s.progress.careers[id];
  if (own) return { matches: c?.matches ?? 0, wins: c?.wins ?? 0, titles: [...(c?.titles ?? [])], best: c?.best ?? null, prize: own.totalPrizeMil };
  const arc = s.progress.archive.find((a) => a.monsterId === id);
  const cpu = s.progress.cpu.find((x) => x.id === id);
  if (cpu) {
    // 売却した子は、移籍したあとの成績も他牧場の記録に積み上がっている
    return { matches: cpu.matches, wins: cpu.wins, titles: [...cpu.titles], best: arc?.career.best ?? null, prize: null };
  }
  if (arc) return { matches: arc.career.matches, wins: arc.career.wins, titles: [...arc.career.titles], best: arc.career.best, prize: arc.prizeTotal };
  return null;
}

export type OffspringPlace = '自牧場' | '他牧場' | '売却' | '死亡' | '引退' | '不明';

export interface OffspringRow {
  id: string;
  name: string;
  sex: 0 | 1;
  speciesId: string;
  attrId: number;
  birthDay: number;
  /** 自牧場にいれば幼年・現役・繁殖 */
  lifeStage: 0 | 1 | 2 | null;
  place: OffspringPlace;
  /** 自牧場にいる子の見た目（いない子は種族と属性から描く） */
  appearance: MonsterAppearanceSnapshot | null;
  /** もう一方の親の名前 */
  partnerName: string;
  /** 他牧場の子：どこの牧場の子か（分かれば。例「キシュメアの○○牧場」） */
  ranch: string | null;
  /** 他牧場の子で、もう箱庭にいない（引退・死亡）とき */
  gone: '引退' | '死亡' | null;
  career: CareerView | null;
}

/**
 * ある親の子の一覧（新しく生まれた順）と、出産待ちの数。
 * 自牧場の子・記録室に移った子（売却・死亡）に加えて、他牧場の子も数える（2026-12-21）：
 * CPU 牧場の種付けで生まれて今も箱庭にいる子（progress.cpu）と、引退・寿命でいなくなった子の記録（progress.cpuOffspringLog）。
 * いなくなった他牧場の子は、地域大会以上で優勝した子だけ記録が残り（父ごとに30体まで）、ほかは父ごとの数と勝敗の合計だけ（extra）。
 * 母の側は残さない（cpuOffspringLog.ts）
 */
export function offspringOf(s: Snap, parentId: string, opts?: { ranchOf?: (c: Pick<CpuMonster, 'id' | 'district' | 'tier' | 'trainerId'>) => string | null }): { rows: OffspringRow[]; unborn: number; extra: { count: number; matches: number; wins: number } } {
  const names = new Map<string, string>();
  for (const a of s.progress.cpuAncestors ?? []) names.set(a.monsterId, a.name);
  for (const a of s.pedigreeAncestors ?? []) names.set(a.monsterId, displayAncestorName(a.monsterId, a.name));
  for (const c of s.progress.cpu) names.set(c.id, c.name);
  for (const m of s.monsters) names.set(m.monsterId, m.name);
  const partner = (sireId: string | null, damId: string | null) => {
    const other = sireId === parentId ? damId : sireId;
    return other ? (names.get(other) ?? '不明') : '不明';
  };
  const rows: OffspringRow[] = [];
  const seen = new Set<string>();
  for (const m of s.monsters) {
    if (m.sireId !== parentId && m.damId !== parentId) continue;
    seen.add(m.monsterId);
    rows.push({
      id: m.monsterId,
      name: m.name,
      sex: m.sex,
      speciesId: m.speciesId,
      attrId: m.attrId,
      birthDay: m.birthDay,
      lifeStage: m.lifeStage,
      place: '自牧場',
      appearance: m.appearance,
      partnerName: partner(m.sireId, m.damId),
      ranch: null,
      gone: null,
      career: careerOf(s, m.monsterId)
    });
  }
  for (const a of s.pedigreeAncestors ?? []) {
    if (seen.has(a.monsterId) || (a.sireId !== parentId && a.damId !== parentId)) continue;
    const arc = s.progress.archive.find((x) => x.monsterId === a.monsterId);
    // 記録室に無い祖先は、写真誕生などで作った架空の血統（実在の子ではない）
    if (!arc) continue;
    seen.add(a.monsterId);
    rows.push({
      id: a.monsterId,
      name: arc.name,
      sex: arc.sex,
      speciesId: arc.speciesId,
      attrId: arc.attrId,
      birthDay: arc.birthDay,
      lifeStage: null,
      place: arc.reason,
      appearance: null,
      partnerName: partner(a.sireId, a.damId),
      ranch: null,
      gone: null,
      career: careerOf(s, a.monsterId)
    });
  }
  // 他牧場の子（CPU 牧場の種付けで生まれた子。売却した子は上の記録室の分で数えてある）
  for (const c of s.progress.cpu) {
    if (seen.has(c.id) || c.fromPlayer || (c.sireId !== parentId && c.damId !== parentId)) continue;
    seen.add(c.id);
    rows.push({
      id: c.id,
      name: c.name,
      sex: c.sex,
      speciesId: c.speciesId,
      attrId: c.attrId,
      birthDay: c.birthDay,
      // 他牧場の子も、今が幼年・現役・繁殖のどれかを出す
      lifeStage: c.retired ? 2 : isCompetitionAge(s.meta.currentDay, c.birthDay) ? 1 : 0,
      place: '他牧場',
      appearance: null,
      partnerName: partner(c.sireId ?? null, c.damId ?? null),
      ranch: opts?.ranchOf?.(c) ?? null,
      gone: null,
      career: { matches: c.matches, wins: c.wins, titles: [...c.titles], best: null, prize: null }
    });
  }
  for (const r of s.progress.cpuOffspringLog ?? []) {
    if (seen.has(r.id) || (r.sireId !== parentId && r.damId !== parentId)) continue;
    seen.add(r.id);
    rows.push({
      id: r.id,
      name: r.name,
      sex: r.sex,
      speciesId: r.speciesId,
      attrId: r.attrId,
      birthDay: r.birthDay,
      lifeStage: null,
      place: '他牧場',
      appearance: null,
      partnerName: partner(r.sireId, r.damId),
      ranch: null,
      gone: r.reason,
      career: { matches: r.matches, wins: r.wins, titles: [...r.titles], best: null, prize: null }
    });
  }
  rows.sort((x, y) => y.birthDay - x.birthDay);
  const unborn =
    (s.progress.pregnancies ?? []).filter((p) => p.sireId === parentId || p.damId === parentId).length +
    (s.progress.cpuPregnancies ?? []).filter((p) => p.child.sireId === parentId || p.child.damId === parentId).length;
  const extra = s.progress.cpuOffspringStats?.[parentId] ?? { count: 0, matches: 0, wins: 0 };
  return { rows, unborn, extra };
}

/**
 * 産駒実績の見出しと一覧（2026-12-21 ユーザー指示）：産駒の数の合計はそのまま、全産駒の勝敗の合計を出し、
 * 一覧には地域大会以上で優勝した子だけを出す
 */
export function offspringSummary(r: ReturnType<typeof offspringOf>): {
  total: number;
  own: number;
  other: number;
  matches: number;
  wins: number;
  featured: OffspringRow[];
} {
  const own = r.rows.filter((x) => x.place !== '他牧場').length;
  const other = r.rows.length - own + r.extra.count;
  let matches = r.extra.matches;
  let wins = r.extra.wins;
  for (const x of r.rows) {
    matches += x.career?.matches ?? 0;
    wins += x.career?.wins ?? 0;
  }
  return { total: own + other, own, other, matches, wins, featured: r.rows.filter((x) => hasMajorTitle(x.career?.titles ?? [])) };
}
