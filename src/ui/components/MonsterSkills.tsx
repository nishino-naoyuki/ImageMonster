import { skillById, type SkillDef } from '../../core/game/skills.ts';
import { ATTR_SHORT, skillAttrColor, skillEffectText } from './SkillListModal.tsx';
import '../styles/skills.css';

/**
 * 個体の技を札で並べる（2026-12-13 DEC-20261213-12）。所持モンスター一覧・対戦前（VS）・大会のランキングで使う。
 * 装備中（通常技4＋必殺技1）を先に、覚えているだけの技は薄く出す。equipped を渡さなければ全部を装備扱いにする。
 * CPU は装備の区別がない（覚えている技から試合で使う）ので equipped を渡さない。
 */
export function MonsterSkills(props: { skillIds: readonly number[]; equipped?: readonly number[]; showPower?: boolean; max?: number }) {
  const eq = props.equipped ?? props.skillIds;
  const all = props.skillIds.map((id) => skillById(id)).filter((k): k is SkillDef => !!k);
  const on = all.filter((k) => eq.includes(k.id));
  const off = all.filter((k) => !eq.includes(k.id));
  // 通常技 → 必殺技の順
  const order = (list: SkillDef[]) => [...list.filter((k) => !k.ultimate), ...list.filter((k) => k.ultimate)];
  const list = [...order(on), ...order(off)];
  const shown = props.max !== undefined ? list.slice(0, props.max) : list;
  if (list.length === 0) return <div class="sk-muted">技を覚えていません</div>;
  return (
    <div class="sk-badges">
      {shown.map((k) => (
        <span key={k.id} class={`sk-badge ${k.ultimate ? 'is-ult' : ''} ${eq.includes(k.id) ? '' : 'is-off'}`} title={`${k.desc}（${skillEffectText(k)}）`}>
          <i style={{ background: skillAttrColor(k) }}>{k.speciesId ? '種' : k.attrId === null ? '無' : ATTR_SHORT[k.attrId]}</i>
          {k.name}
          {props.showPower !== false && k.power > 0 && <small>{k.power}</small>}
        </span>
      ))}
      {shown.length < list.length && <span class="sk-muted">ほか{list.length - shown.length}</span>}
    </div>
  );
}
