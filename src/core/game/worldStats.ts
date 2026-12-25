/**
 * 記録室の集計：幼年の一覧・モンスターの数・トレーナー一覧（ライバルの置きかえ込み）。画面の部品には依存しない。
 * scope は 'national'（全国）か地区ID。
 */
import type { RegionsDistrictsMaster } from '../types/master.ts';
import { summarizeCpuTrainers, type CpuTrainerSummary } from './cpuTrainers.ts';
import type { Snap } from './dayProcessor.ts';
import { RIVALS, rivalById, rivalState, rivalTrainer, rivalTrainerKey } from './rival.ts';
import { isCompetitionAge } from './rules.ts';

export interface JuvenileRow {
  id: string;
  name: string;
  speciesId: string;
  district: string;
  birthDay: number;
  sex: 0 | 1;
  isPlayer: boolean;
}

/** 幼年（0歳）の一覧（年上から）。CPU も自牧場も、1歳になると現役になって大会に出られる（DEC-20261212-41） */
export function juvenileRows(s: Snap, scope: string): JuvenileRow[] {
  const today = s.meta.currentDay;
  const inScope = (d: string) => scope === 'national' || d === scope;
  const rows: JuvenileRow[] = s.progress.cpu
    .filter((c) => !c.retired && !isCompetitionAge(today, c.birthDay) && inScope(c.district))
    .map((c) => ({ id: c.id, name: c.name, speciesId: c.speciesId, district: c.district, birthDay: c.birthDay, sex: c.sex, isPlayer: false }));
  if (inScope(s.playerCenter.areaId)) {
    for (const m of s.monsters) {
      if (m.lifeStage === 0) rows.push({ id: m.monsterId, name: m.name, speciesId: m.speciesId, district: s.playerCenter.areaId, birthDay: m.birthDay, sex: m.sex, isPlayer: true });
    }
  }
  return rows.sort((a, b) => a.birthDay - b.birthDay);
}

export interface MonsterCount {
  active: number;
  juvenile: number;
}

/** モンスターの数。引退していない CPU と自牧場の現役・幼年 */
export function countMonsters(s: Snap, scope: string): { national: MonsterCount; inScope: MonsterCount } {
  const today = s.meta.currentDay;
  const national = { active: 0, juvenile: 0 };
  const inScope = { active: 0, juvenile: 0 };
  const add = (district: string, active: boolean) => {
    const k = active ? 'active' : 'juvenile';
    national[k]++;
    if (scope === 'national' || district === scope) inScope[k]++;
  };
  for (const c of s.progress.cpu) if (!c.retired) add(c.district, isCompetitionAge(today, c.birthDay));
  for (const m of s.monsters) if (m.lifeStage === 0 || m.lifeStage === 1) add(s.playerCenter.areaId, m.lifeStage === 1);
  return { national, inScope };
}

export type TrainerRow = CpuTrainerSummary & { isRival: boolean };

/**
 * 全国のトレーナーの一覧。ライバル（docs/design/27）が登場していれば、選ばれたトレーナーの名前・牧場名をライバルのものに置きかえ、
 * エースをその人の担当にする。
 */
export function trainersWithRivals(s: Snap, regions: RegionsDistrictsMaster, absWeek: number): TrainerRow[] {
  const st = rivalState(s.progress);
  const names = new Map<string, { name: string; ranchName: string }>();
  for (const d of RIVALS) {
    if (st.appeared[d.id] === undefined || d.trainerTier === null) continue;
    const tr = rivalTrainer(d, s, regions);
    if (tr.trainerId) names.set(tr.trainerId, { name: d.name, ranchName: d.ranchName });
  }
  const cpu = s.progress.cpu.map((c) => {
    const d = c.rivalId && !c.trainerId ? rivalById(c.rivalId) : undefined;
    return d ? { ...c, trainerId: rivalTrainerKey(rivalTrainer(d, s, regions), d) } : c;
  });
  return summarizeCpuTrainers({ cpu, regions, worldSeed: s.meta.worldId, today: s.meta.currentDay, absWeek }).map((t) => {
    const r = names.get(t.id);
    return { ...t, ...r, isRival: r !== undefined };
  });
}
