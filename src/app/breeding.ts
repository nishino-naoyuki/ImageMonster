/**
 * S09 交配（誕生メニューから入る）。既存の配合ロジック（previewBreedingPair / breedMonsters）を本編の箱庭につなぐ。
 * - 自牧場のオス × 自牧場のメス：無料（§1.78）
 * - 他牧場（CPU）の繁殖オス × 自牧場のメス：配合料を払う（§1.78・§1.79 の価格帯、評価式は【仮決め】）
 * - 外部からの配合依頼（自牧場のオス × 他牧場のメス、§1.80）は未実装
 * 繁殖条件：引退済み・満2歳以上・前回の配合から12か月（§1.16）。幼年枠に空きが必要（出産待ちの子も数える）。
 * 種付け期間（4月第1週〜5月最終週）だけ配合でき、子は翌年3月最終週に生まれる（DEC-20261212-36・37）。
 */
import { birthDateLabel, breedingSeasonNote, dueDayFor } from '../core/game/breedingCycle.ts';
import { breedMonsters, previewBreedingPair, type BreedingMasters, type BreedingPairPreview } from '../core/genetics/breedingService.ts';
import { monsterToPedigreeEntry, type PedigreeEntry, type PedigreeLookup } from '../core/genetics/pedigreeService.ts';
import { cpuStudScore } from '../core/game/cpuWorld.ts';
import { generateSyntheticPedigree } from '../core/genetics/syntheticPedigree.ts';
import { CpuPedigreeBook, cpuToMonsterEntity } from '../core/game/cpuBreeding.ts';
import type { Snap } from '../core/game/dayProcessor.ts';
import { applyMoney } from '../core/game/economy.ts';
import { BREEDING_INTERVAL_DAYS, BREEDING_MIN_AGE_DAYS, JUVENILE_MAX } from '../core/game/rules.ts';
import { autoEquip, INITIAL_SKILL_IDS } from '../core/game/skills.ts';
import type { CpuMonster } from '../core/game/state.ts';
import { hashSeed } from '../core/game/tournament.ts';
import { displayAncestorName } from '../core/game/names.ts';
import { Mulberry32Rng } from '../core/rng/seededRng.ts';
import { AMULET_NAME, amuletStock, applyAmuletToPotential, consumeAmulet, type AmuletGrade } from '../core/game/rival.ts';
import type { MonsterEntity } from '../core/types/monster.ts';


export function isBreedable(m: { birthDay: number; lastBredDay?: number | null | undefined }, day: number): boolean {
  if (day - m.birthDay < BREEDING_MIN_AGE_DAYS) return false;
  return m.lastBredDay === null || m.lastBredDay === undefined || day - m.lastBredDay >= BREEDING_INTERVAL_DAYS;
}

export function breedableReason(m: { birthDay: number; lastBredDay?: number | null | undefined }, day: number): string | null {
  if (day - m.birthDay < BREEDING_MIN_AGE_DAYS) return '満2歳から配合できます';
  if (m.lastBredDay !== null && m.lastBredDay !== undefined && day - m.lastBredDay < BREEDING_INTERVAL_DAYS) {
    return `次の配合まであと${BREEDING_INTERVAL_DAYS - (day - m.lastBredDay)}日`;
  }
  return null;
}

/** CPU の繁殖オスを配合計算用の個体にする（core/game/cpuBreeding.ts の cpuToMonsterEntity。親を持つ CPU は親も入る） */
export function cpuToMonster(c: CpuMonster, s: Snap, masters: Pick<BreedingMasters, 'speciesDefaults' | 'speciesLayouts'> & Partial<Pick<BreedingMasters, 'partCompatibility'>>): MonsterEntity {
  return cpuToMonsterEntity(c, s.meta.worldId, masters);
}

/** 他牧場の繁殖オスの配合料（§1.79 の価格帯。評価は現役時代の実績から【仮決め】） */
export function studFee(c: CpuMonster): { rank: string; fee: number } {
  const score = cpuStudScore(c);
  const bands: [number, string, number, number][] = [
    [90, 'S', 70000, 100000],
    [75, 'A', 40000, 70000],
    [55, 'B', 15000, 40000],
    [35, 'C', 5000, 15000],
    [15, 'D', 2000, 5000],
    [0, 'E', 500, 2000]
  ];
  const [lo, rank, plo, phi] = bands.find(([min]) => score >= min)!;
  const nextMin = bands[bands.findIndex((b) => b[1] === rank) - 1]?.[0] ?? 100;
  const t = Math.max(0, Math.min(1, (score - lo) / Math.max(1, nextMin - lo)));
  return { rank, fee: Math.round((plo + (phi - plo) * t) / 100) * 100 };
}

export interface SireOption {
  key: string;
  monster: MonsterEntity;
  /** 他牧場（CPU）の父の5代血統（2026-12-20：CPU の血統が「不明」にならないように）。自牧場の父は空 */
  ancestors: PedigreeEntry[];
  external: boolean;
  fee: number;
  feeRank: string | null;
  location: string;
  note: string | null;
}

export function sireOptions(s: Snap, masters: BreedingMasters, districtName: (id: string) => string): SireOption[] {
  const day = s.meta.currentDay;
  const own: SireOption[] = s.monsters
    .filter((m) => m.lifeStage === 2 && m.sex === 0)
    .map((m) => ({ key: m.monsterId, monster: m, ancestors: [], external: false, fee: 0, feeRank: null, location: '自牧場', note: breedableReason(m, day) }));
  const ext: SireOption[] = s.progress.cpu
    .filter((c) => c.retired && c.sex === 0 && isBreedable(c, day) && masters.speciesDefaults[c.speciesId] && masters.speciesLayouts[c.speciesId])
    .map((c) => {
      const f = studFee(c);
      const ped = cpuPedigree(cpuToMonster(c, s, masters), s, masters);
      return { key: c.id, monster: ped.monster, ancestors: ped.ancestors, external: true, fee: f.fee, feeRank: f.rank, location: districtName(c.district), note: null };
    })
    // 全国の繁殖オスを全部出す（DEC-20261220-16：約100体。旧：配合料の高い30体まで）
    .sort((a, b) => b.fee - a.fee);
  return [...own, ...ext];
}

/**
 * 交配画面で最初に選んでおく父。そのまま種付けしても所持金がなくならないようにする（DEC-20261217-03）。
 * 1) 配合できる自牧場の父（無料） 2) 配合料が所持金の半分以内で一番高い（＝評価の高い）父
 * 3) 払える中で一番安い父 4) 払える父がいなければ一覧の先頭（画面で「お金が足りません」と出す）
 */
export function defaultSireKey(sires: SireOption[], mil: number): string | null {
  const usable = sires.filter((x) => !x.note);
  const byFee = [...usable].sort((a, b) => a.fee - b.fee);
  const pick =
    usable.find((x) => !x.external) ??
    byFee.filter((x) => x.fee <= mil / 2).at(-1) ??
    byFee.find((x) => x.fee <= mil) ??
    usable[0] ??
    sires[0];
  return pick?.key ?? null;
}

export function damOptions(s: Snap): { monster: MonsterEntity; note: string | null }[] {
  const day = s.meta.currentDay;
  return s.monsters
    .filter((m) => m.lifeStage === 2 && m.sex === 1)
    .map((m) => {
      const p = pregnancyOf(s, m.monsterId);
      return { monster: m, note: p ? `出産待ち（${birthDateLabel(p.dueDay)}）` : breedableReason(m, day) };
    });
}

export function pregnancyOf(s: Snap, damId: string) {
  return (s.progress.pregnancies ?? []).find((p) => p.damId === damId) ?? null;
}

/** 幼年枠の使用数（出産待ちの子も数える） */
export function juvenileSlotsUsed(s: Snap): number {
  return s.monsters.filter((m) => m.lifeStage === 0).length + (s.progress.pregnancies ?? []).length;
}

/**
 * CPU の個体の5代血統（2026-12-20 ユーザー「CPU種モンスターの血統が不明なのは解せない」）。
 * CPU は親を持たずに作られるので、写真誕生と同じ擬似血統（generateSyntheticPedigree）を、箱庭と個体の ID から毎回同じ形で作る。
 * 種族・属性・系統・潜在能力・希少種のレシピの決まりに沿った祖先になる。種付けすると、子の血統にもこの祖先が入る
 */
export function cpuPedigree(m: MonsterEntity, s: Snap, masters: Pick<BreedingMasters, 'species'>): { monster: MonsterEntity; ancestors: PedigreeEntry[] } {
  if (m.sireId || m.damId) {
    // CPU の種付けで生まれた個体（DEC-20261220-16）：親と祖先は生きている CPU と progress.cpuAncestors から引く
    if (!s.progress.cpu.some((c) => c.id === m.monsterId)) return { monster: m, ancestors: [] };
    const book = new CpuPedigreeBook(s.meta.worldId, s.progress.cpu, s.progress.cpuAncestors ?? [], masters.species);
    return { monster: m, ancestors: book.ancestorsOf(monsterToPedigreeEntry(m), 4) };
  }
  try {
    const syn = generateSyntheticPedigree({ founder: m, speciesList: masters.species, seed: hashSeed(s.meta.worldId, 'cpu-pedigree', m.monsterId), inbreeding: 'none' });
    return { monster: syn.founder, ancestors: syn.ancestors };
  } catch {
    return { monster: m, ancestors: [] };
  }
}

export function pedigreeLookup(s: Snap, extra: MonsterEntity[] = [], extraAncestors: readonly PedigreeEntry[] = []): PedigreeLookup {
  const map = new Map<string, PedigreeEntry>();
  // 旧セーブの「〇〇の父」という架空の祖先の名前は、架空の名前に読み替えて見せる（2026-12-20）
  for (const a of [...(s.pedigreeAncestors ?? []), ...extraAncestors]) map.set(a.monsterId, { ...a, name: displayAncestorName(a.monsterId, a.name) });
  for (const m of [...s.monsters, ...extra]) map.set(m.monsterId, monsterToPedigreeEntry(m));
  return (id) => map.get(id);
}

export function previewPair(s: Snap, sire: SireOption, dam: MonsterEntity, masters: BreedingMasters): BreedingPairPreview {
  return previewBreedingPair({ father: sire.monster, mother: dam, lookup: pedigreeLookup(s, [sire.monster], sire.ancestors), masters });
}

export type BreedResult = { ok: true; snapshot: Snap; child: MonsterEntity; dueDay: number; message: string } | { ok: false; error: string };

/** amulet：母に持たせる能力アップお守り（docs/design/27 §5）。子の潜在能力に掛け、お守りは1つ減る */
export function executeBreeding(s: Snap, sire: SireOption, dam: MonsterEntity, masters: BreedingMasters, childName: string, nowUtcMs: number, amulet: AmuletGrade | null = null): BreedResult {
  const day = s.meta.currentDay;
  const season = breedingSeasonNote(day);
  if (season) return { ok: false, error: season };
  if (pregnancyOf(s, dam.monsterId)) return { ok: false, error: `母：${dam.name} は出産待ちです` };
  if (juvenileSlotsUsed(s) >= JUVENILE_MAX) return { ok: false, error: `幼年枠がいっぱいです（出産待ちを含めて${JUVENILE_MAX}体まで）` };
  const r1 = breedableReason(sire.monster, day);
  const r2 = breedableReason(dam, day);
  if (r1) return { ok: false, error: `父：${r1}` };
  if (r2) return { ok: false, error: `母：${r2}` };
  if (s.meta.playerMil < sire.fee) return { ok: false, error: 'お金が足りません（配合料）' };
  if (amulet && amuletStock(s.progress)[amulet] <= 0) return { ok: false, error: 'そのお守りを持っていません' };
  const preview = previewPair(s, sire, dam, masters);
  if (!preview.canBreed) return { ok: false, error: preview.restrictionErrors.join(' / ') };
  const name = childName.trim() || '';
  const dueDay = dueDayFor(day);
  const monsterId = `m-${s.meta.worldId}-b${day}-${hashSeed(sire.monster.monsterId, dam.monsterId, nowUtcMs).toString(36)}`;
  const rng = new Mulberry32Rng(hashSeed(s.meta.rngState, 'breed', monsterId));
  const res = breedMonsters({
    father: sire.monster,
    mother: dam,
    childContext: { worldId: s.meta.worldId, centerId: s.playerCenter.centerId, monsterId, name: name || 'こども', birthDay: dueDay, birthUtcMs: nowUtcMs },
    lookup: pedigreeLookup(s, [sire.monster], sire.ancestors),
    masters,
    rng
  });
  const skillIds = [...INITIAL_SKILL_IDS];
  const speciesName = masters.species.find((x) => x.id === res.child.speciesId)?.name ?? 'こども';
  const child: MonsterEntity = {
    ...res.child,
    // お守りは、ニックス・相乗効果・近交補正などをすべて計算したあとに掛ける（docs/design/27 §5-1）
    ...(amulet ? { potentialStats: applyAmuletToPotential(res.child.potentialStats, amulet) } : {}),
    name: name || speciesName,
    lifeStage: 0,
    fatigue: 0,
    skillIds,
    equippedSkillIds: autoEquip(skillIds, [])
  };
  let next: Snap = {
    ...s,
    monsters: s.monsters.map((m) => (m.monsterId === dam.monsterId || m.monsterId === sire.monster.monsterId ? { ...m, lastBredDay: day } : m)),
    pedigreeAncestors: sire.external
      ? (() => {
          // 他牧場の父とその祖先を、子の血統のために残す（同じ祖先は1つだけ）
          const add = [...sire.ancestors, monsterToPedigreeEntry(sire.monster)];
          const ids = new Set(add.map((a) => a.monsterId));
          return [...(s.pedigreeAncestors ?? []).filter((a) => !ids.has(a.monsterId)), ...add];
        })()
      : s.pedigreeAncestors ?? [],
    progress: {
      ...s.progress,
      pregnancies: [
        ...(s.progress.pregnancies ?? []),
        { damId: dam.monsterId, damName: dam.name, sireId: sire.monster.monsterId, sireName: sire.monster.name, bredDay: day, dueDay, child, ...(amulet ? { amulet } : {}) }
      ],
      cpu: sire.external ? s.progress.cpu.map((c) => (c.id === sire.monster.monsterId ? { ...c, lastBredDay: day } : c)) : s.progress.cpu
    }
  };
  if (amulet) next = { ...next, progress: consumeAmulet(next.progress, amulet) ?? next.progress };
  if (sire.fee > 0) {
    const moved = applyMoney(next, next.progress, -sire.fee, `配合料：${sire.monster.name}`);
    next = { ...moved.snapshot, progress: moved.progress };
  }
  return { ok: true, snapshot: next, child, dueDay, message: `${dam.name} に種付けしました。${birthDateLabel(dueDay)}に生まれます${amulet ? `（${AMULET_NAME[amulet]}を持たせました）` : ''}` };
}
