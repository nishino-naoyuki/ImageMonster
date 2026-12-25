/**
 * 血統表の祖先をたどる関数（表示・インブリードの色付けに使う）。画面の部品には依存しない。
 */
import { build5GenAncestorSlots, type AncestorSlot, type PedigreeLookup } from './pedigreeService.ts';

/** ある個体から上の祖先の枠（depth 代まで） */
export function ancestorSlotsOf(rootId: string | null, lookup: PedigreeLookup, depth = 4): AncestorSlot[] {
  const root = rootId ? lookup(rootId) : undefined;
  if (!root) return [];
  return build5GenAncestorSlots(root.sireId, root.damId, lookup).filter((x) => x.generation <= depth);
}

/** ある個体と、その上の祖先の ID（インブリードを探すため） */
export function pedigreeIdsOf(rootId: string | null, lookup: PedigreeLookup, depth = 3): string[] {
  if (!rootId) return [];
  return [rootId, ...ancestorSlotsOf(rootId, lookup, depth).flatMap((x) => (x.entry ? [x.entry.monsterId] : []))];
}

/** 父の側と母の側の両方に出てくる祖先の ID（インブリード） */
export function commonAncestorIds(m: { sireId: string | null; damId: string | null }, lookup: PedigreeLookup): Set<string> {
  const sireSide = new Set(pedigreeIdsOf(m.sireId, lookup));
  return new Set(pedigreeIdsOf(m.damId, lookup).filter((id) => sireSide.has(id)));
}
