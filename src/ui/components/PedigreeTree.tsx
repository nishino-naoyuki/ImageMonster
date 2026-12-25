import { ancestorSlotsOf } from '../../core/genetics/commonAncestors.ts';
import type { PedigreeLookup } from '../../core/genetics/pedigreeService.ts';
import type { AppMasters } from '../masterLoader.ts';
import { speciesName } from './GameUi.tsx';

/** 祖先（4代まで）に入っている、自分と違う種族（多い順）。牧場長のコメントで使う */
export function ancestorSpeciesNames(rootId: string | null, ownSpeciesId: string, lookup: PedigreeLookup, masters: AppMasters): string[] {
  const count = new Map<string, number>();
  for (const x of ancestorSlotsOf(rootId, lookup)) {
    if (!x.entry || x.entry.speciesId === ownSpeciesId) continue;
    count.set(x.entry.speciesId, (count.get(x.entry.speciesId) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => speciesName(masters, id));
}


export type PedigreeShow = 'name' | 'species';

/** 血統表の「名前／種族」切り替えボタン */
export function PedigreeShowToggle(props: { value: PedigreeShow; onChange: (v: PedigreeShow) => void }) {
  return (
    <div class="g-ped-toggle" role="group" aria-label="血統表に出すもの">
      {(
        [
          ['name', '名前'],
          ['species', '種族']
        ] as const
      ).map(([k, label]) => (
        <button key={k} type="button" class={props.value === k ? 'is-on' : ''} aria-pressed={props.value === k} onClick={() => props.onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * 血統表の半分（ある個体から上の3代（子から見て4代前まで））。ウイニングポストの血統表のように、左から親・祖父母…と並べ、
 * どの代にも名前と種族を出す（2026-12-20 ユーザー指示：配合理論にも希少種にも種族が大事なので、5代目まで種族を見せる）。
 * - withRoot：いちばん左に、その個体自身の列を出す（自牧場の個体の血統表で「父」「母」の列にする）
 * - labelPrefix：「父」「母父」などの呼び方の前に付ける文字（自牧場の血統表では、父の側に「父」を付ける）
 * - show：名前を出すか種族を出すか（切り替えボタン PedigreeShowToggle）。どちらでもマウスを乗せると両方が出る
 * - crossIds：父の側と母の側の両方に出てくる祖先（インブリード）。名前を赤い文字にする
 */
export function PedigreeHalf(props: {
  rootId: string | null;
  lookup: PedigreeLookup;
  masters: AppMasters;
  withRoot?: { label: string; side: 'sire' | 'dam' };
  labelPrefix?: string;
  crossIds?: ReadonlySet<string>;
  /** その個体から上に何代出すか（2026-12-20：子から見て4代前までにしたので、父母から上は3代） */
  depth?: number;
  /** 名前を出すか種族を出すか（血統表の「名前／種族」切り替え、2026-12-20 ユーザー指示） */
  show: PedigreeShow;
}) {
  const { masters, lookup } = props;
  const depth = props.depth ?? 3;
  const ROWS = 1 << depth;
  const slots = ancestorSlotsOf(props.rootId, lookup, depth);
  const root = props.rootId ? lookup(props.rootId) : undefined;
  const off = props.withRoot ? 1 : 0;
  const prefix = props.labelPrefix ?? '';
  const cross = (id: string | undefined) => !!id && !!props.crossIds?.has(id);
  return (
    <div class="g-ped2" style={{ gridTemplateColumns: `repeat(${depth + off}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${ROWS}, minmax(0, 1fr))` }}>
      {props.withRoot && (
        <div class={`g-ped2-cell is-${props.withRoot.side} is-big ${cross(root?.monsterId) ? 'is-cross' : ''}`} style={{ gridColumn: 1, gridRow: `1 / span ${ROWS}` }}>
          <span class="g-ped2-label">{props.withRoot.label}</span>
          <b class="g-ped2-name">{root ? (props.show === 'name' ? root.name : speciesName(masters, root.speciesId)) : '不明'}</b>
        </div>
      )}
      {slots.map((x) => {
        const g = x.generation;
        const span = ROWS >> g;
        const idx = x.slotIndex - ((1 << g) - 2);
        const label = `${prefix}${x.pathLabel}`;
        const isCross = cross(x.entry?.monsterId);
        const sp = x.entry ? speciesName(masters, x.entry.speciesId) : null;
        return (
          <div
            key={x.slotIndex}
            class={`g-ped2-cell ${x.pathLabel.endsWith('父') ? 'is-sire' : 'is-dam'} ${span >= 2 ? 'is-big' : 'is-leaf'} ${isCross ? 'is-cross' : ''}`}
            style={{ gridColumn: g + off, gridRow: `${idx * span + 1} / span ${span}` }}
            title={`${label}：${x.entry?.name ?? '不明'}${sp ? `（${sp}）` : ''}${isCross ? '　父と母の両方に出てくる祖先' : ''}`}
          >
            {span >= 4 && <span class="g-ped2-label">{label}</span>}
            <b class={`g-ped2-name ${props.show === 'species' ? 'is-species' : ''}`}>{x.entry ? (props.show === 'name' ? x.entry.name : sp) : '不明'}</b>
          </div>
        );
      })}
    </div>
  );
}
