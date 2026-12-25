/**
 * 技の装備の付け外し（S06）。通常技は4つまで、必殺技は1つだけ（別の必殺技を選ぶと入れ替わる）。必殺技は並びの最後に置く。
 */
import type { Snap } from './dayProcessor.ts';
import { skillById } from './skills.ts';

export const NORMAL_SKILL_EQUIP_MAX = 4;

export type SkillEquipResult = { ok: true; snapshot: Snap } | { ok: false; error: string };

export function toggleSkillEquip(s: Snap, monsterId: string, skillId: number): SkillEquipResult {
  const def = skillById(skillId);
  const m = s.monsters.find((x) => x.monsterId === monsterId);
  if (!def || !m) return { ok: false, error: '技か個体が見つかりません' };
  let equipped: number[];
  if (m.equippedSkillIds.includes(skillId)) {
    equipped = m.equippedSkillIds.filter((x) => x !== skillId);
  } else {
    const normals = m.equippedSkillIds.filter((x) => !skillById(x)?.ultimate);
    const ult = m.equippedSkillIds.filter((x) => skillById(x)?.ultimate);
    if (def.ultimate) equipped = [...normals, skillId];
    else if (normals.length >= NORMAL_SKILL_EQUIP_MAX) return { ok: false, error: '通常技は4つまで装備できます。先にどれかを外してください' };
    else equipped = [...normals, skillId, ...ult];
  }
  return { ok: true, snapshot: { ...s, monsters: s.monsters.map((x) => (x.monsterId === monsterId ? { ...x, equippedSkillIds: equipped } : x)) } };
}
