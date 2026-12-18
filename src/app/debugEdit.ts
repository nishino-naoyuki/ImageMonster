/**
 * デバッグモード（DEC-20261212-43）：確認用に箱庭のパラメータを自由に書きかえる。
 * URL に ?debug=1 を付けて開いたときだけ有効。通常プレイでは出ない（2026-12-14：localStorage に残す仕組みはやめた）。
 * 日付は先へ進めるだけ（戻すと日送りの二重進行防止に引っかかるため）。日付を飛ばした間の育成・大会・CPU の処理は行わない。
 */
import type { Snap } from '../core/game/dayProcessor.ts';
import { photoCoinsOf, setPhotoCoins } from '../core/game/photoCoins.ts';
import type { LifeStage, MonsterEntity, StatTuple8 } from '../core/types/monster.ts';

export function isDebugMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    // 2026-12-14 変更：URL に ?debug=1 があるときだけ。以前は一度付けると localStorage に残り、
    // ふつうに開いても DEBUG ボタンが出続けていたので、残っている印も消す。
    window.localStorage.removeItem('imamon.debug');
    return new URLSearchParams(window.location.search).get('debug') === '1';
  } catch {
    return false;
  }
}

export interface DebugMonsterEdit {
  monsterId: string;
  name: string;
  currentStats: StatTuple8;
  potentialStats: StatTuple8;
  fatigue: number;
  ageDays: number;
  lifeStage: LifeStage;
  injuryDaysLeft: number;
  lifespanDays: number;
}

export interface DebugEdit {
  playerMil: number;
  /** 写真コイン（DEC-20261218-06） */
  photoCoins: number;
  currentDay: number;
  monsters: DebugMonsterEdit[];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

export function debugEditOf(s: Snap): DebugEdit {
  const day = s.meta.currentDay;
  return {
    playerMil: s.meta.playerMil,
    photoCoins: photoCoinsOf(s.progress),
    currentDay: day,
    monsters: s.monsters.map((m) => ({
      monsterId: m.monsterId,
      name: m.name,
      currentStats: [...m.currentStats] as StatTuple8,
      potentialStats: [...m.potentialStats] as StatTuple8,
      fatigue: m.fatigue,
      ageDays: day - m.birthDay,
      lifeStage: m.lifeStage,
      injuryDaysLeft: m.injuryDaysLeft,
      lifespanDays: m.lifespanDays
    }))
  };
}

/** 書きかえを箱庭に反映する。日付は今より前にはできない */
export function applyDebugEdit(s: Snap, e: DebugEdit): Snap {
  const day = Math.max(s.meta.currentDay, Math.floor(clamp(e.currentDay, 0, 350 * 100)));
  const byId = new Map(e.monsters.map((x) => [x.monsterId, x]));
  const monsters = s.monsters.map((m) => {
    const x = byId.get(m.monsterId);
    if (!x) return m;
    const ageDays = Math.floor(clamp(x.ageDays, 0, 350 * 30));
    const injuryDaysLeft = Math.floor(clamp(x.injuryDaysLeft, 0, 999));
    return {
      ...m,
      name: x.name.trim() || m.name,
      currentStats: x.currentStats.map((v) => clamp(v, 0, 999)) as StatTuple8,
      potentialStats: x.potentialStats.map((v) => clamp(v, 1, 999)) as StatTuple8,
      fatigue: clamp(x.fatigue, 0, 100),
      birthDay: day - ageDays,
      lifeStage: x.lifeStage,
      injuryDaysLeft,
      injurySeverity: (injuryDaysLeft > 0 ? m.injurySeverity || 1 : 0) as MonsterEntity['injurySeverity'],
      lifespanDays: Math.max(ageDays + 1, Math.floor(clamp(x.lifespanDays, 1, 350 * 40)))
    };
  });
  const meta = { ...s.meta, playerMil: Math.floor(clamp(e.playerMil, -1e9, 1e10)), currentDay: day, ...(day !== s.meta.currentDay ? { lastTxId: `${s.meta.worldId}:day:${day}` } : {}) };
  return setPhotoCoins({ ...s, meta, monsters }, e.photoCoins);
}
