import type { ComponentChildren } from 'preact';
import { formatHudDate } from '../../app/gameSession.ts';
import { DAYS_PER_MONTH, kazoeAge } from '../../core/game/rules.ts';
import { createAppearanceSnapshot } from '../../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId, MonsterAppearanceSnapshot } from '../../core/types/appearance.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import type { WorldSnapshot } from '../../core/types/world.ts';
import type { AppMasters } from '../masterLoader.ts';
import { MonsterCanvas } from './MonsterCanvas.tsx';
import { useState } from 'preact/hooks';
import { goodsById } from '../../core/game/goods.ts';
import { SoundToggle } from './SoundToggle.tsx';
import '../styles/game.css';

/** S05〜S11 共通の画面枠（上に戻る・題名・日付・所持金） */
export function GameFrame(props: {
  title: string;
  subtitle?: string;
  snapshot: WorldSnapshot;
  onBack: () => void;
  backLabel?: string;
  headRight?: ComponentChildren;
  children: ComponentChildren;
}) {
  const { title, subtitle, snapshot, onBack, backLabel, headRight, children } = props;
  return (
    <div class="g-screen">
      <header class="g-head">
        <button type="button" class="g-back" onClick={onBack}>
          ◀ {backLabel ?? 'ホーム'}
        </button>
        <span class="g-title">{title}</span>
        {subtitle && <span class="g-subtitle">{subtitle}</span>}
        <span class="g-head-spacer" />
        {headRight}
        <SoundToggle />
        <span class="g-chip">{formatHudDate(snapshot.meta.currentDay)}</span>
        <span class="g-chip is-mil">{snapshot.meta.playerMil.toLocaleString()} MIL</span>
      </header>
      {children}
    </div>
  );
}

export function Modal(props: { title: string; children: ComponentChildren; onClose?: () => void; actions?: ComponentChildren; wide?: boolean }) {
  return (
    <div class="g-modal-backdrop" onClick={(e) => props.onClose && e.target === e.currentTarget && props.onClose()}>
      <div class={`g-modal ${props.wide ? 'is-wide' : ''}`} role="dialog" aria-modal="true">
        <h2>{props.title}</h2>
        {props.children}
        <div class="g-modal-actions">
          {props.actions ?? (
            <button type="button" class="g-btn is-primary" onClick={props.onClose}>
              OK
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Bar(props: { value: number; max: number; kind?: 'fatigue' }) {
  const pct = Math.max(0, Math.min(100, (props.value / Math.max(1e-9, props.max)) * 100));
  return (
    <div class={`g-bar ${props.kind === 'fatigue' ? 'is-fatigue' : ''}`}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Tabs<T extends string>(props: { tabs: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div class="g-tabs" role="tablist">
      {props.tabs.map(([k, label]) => (
        <button key={k} type="button" role="tab" class={`g-tab ${props.value === k ? 'is-active' : ''}`} onClick={() => props.onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Portrait(props: { monster: Pick<MonsterEntity, 'appearance' | 'name'>; masters: AppMasters; size: number }) {
  return (
    <MonsterCanvas
      appearance={props.monster.appearance}
      bodies={props.masters.bodies}
      commonParts={props.masters.commonParts}
      size={props.size}
      label={props.monster.name}
      class="g-portrait"
    />
  );
}

const ELEMENTS: AppearanceElementId[] = ['fire', 'water', 'grass', 'lightning', 'earth', 'light', 'dark'];

/** 他牧場（CPU）のモンスターの見た目：種族の標準パーツ＋属性色 */
export function cpuAppearance(masters: AppMasters, speciesId: string, attrId: number): MonsterAppearanceSnapshot {
  const baseline = masters.speciesDefaults[speciesId]!;
  const layout = masters.speciesLayouts[speciesId]!;
  return createAppearanceSnapshot(speciesId, ELEMENTS[attrId] ?? 'fire', baseline, baseline, layout);
}

export const STAGE_LABEL = ['幼年', '現役', '繁殖'] as const;

/** 年齢は数え年（生まれた年が0歳、1月1日に1つ年をとる、DEC-20261213-01）。1歳までは生後の月数も出す */
export function ageText(today: number, birthDay: number): string {
  const y = kazoeAge(today, birthDay);
  if (y >= 2) return `${y}歳`;
  const mo = Math.floor(Math.max(0, today - birthDay) / DAYS_PER_MONTH);
  return `${y}歳（生後${mo}か月）`;
}

export function sexMark(sex: 0 | 1): string {
  return sex === 0 ? '♂' : '♀';
}

export function speciesName(masters: AppMasters, id: string): string {
  return masters.species.find((s) => s.id === id)?.name ?? id;
}
export function attrName(masters: AppMasters, attrId: number): string {
  return masters.attributes.find((a) => a.numId === attrId)?.name ?? '';
}

/** 個体を選ぶ縦の一覧 */
export function MonsterList(props: {
  monsters: MonsterEntity[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  masters: AppMasters;
  today: number;
  note?: (m: MonsterEntity) => string | null;
  /** 所持グッズ（渡すと装備中のグッズを名前の横に出す） */
  goods?: readonly { goodsId: string; equippedTo: string | null; durability: number }[];
  /** ライバル対決の札（docs/design/27 §6）：ID → 代表 */
  marks?: Record<string, 'delegate' | 'rival'>;
}) {
  return (
    <div class="g-monster-list">
      {props.monsters.map((m) => (
        <button key={m.monsterId} type="button" class={`g-monster-item ${props.selectedId === m.monsterId ? 'is-active' : ''}`} onClick={() => props.onSelect(m.monsterId)}>
          <Portrait monster={m} masters={props.masters} size={54} />
          <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span>
              {m.name} {sexMark(m.sex)}
              {props.goods && <GoodsTag goodsId={equippedGoodsId(props.goods, m.monsterId)} size={20} />}
              {props.marks?.[m.monsterId] === 'delegate' && <span class="g-rival-tag is-delegate">代表</span>}
            </span>
            <span class="g-muted">
              <span class={`g-stage-badge is-${m.lifeStage}`}>{STAGE_LABEL[m.lifeStage]}</span> {speciesName(props.masters, m.speciesId)}・{ageText(props.today, m.birthDay)}
            </span>
            {props.note?.(m) && <span class="g-muted g-warn">{props.note(m)}</span>}
          </span>
        </button>
      ))}
      {props.monsters.length === 0 && <div class="g-muted">モンスターがいません（ホームの「誕生」から迎えられます）</div>}
    </div>
  );
}

export function fmtMil(v: number): string {
  return `${v.toLocaleString()} MIL`;
}

/** その年の年初（1月第1週）の能力値（DEC-20261212-47）。記録が無ければ今の値 */
export function yearStartStatsOf(s: { meta: { currentDay: number }; progress?: { yearStartStats?: { year: number; stats: Record<string, number[]> } } }, m: { monsterId: string; currentStats: readonly number[] }): readonly number[] {
  const r = s.progress?.yearStartStats;
  const year = Math.floor(s.meta.currentDay / 350) + 1;
  return (r && r.year === year ? r.stats[m.monsterId] : undefined) ?? m.currentStats;
}

/** 年初の値と伸び（例：年初 312 ＋48） */
export function YearGrowth(props: { start: number; now: number }) {
  const diff = Math.floor(props.now) - Math.floor(props.start);
  return (
    <span class="g-muted" style={{ fontSize: '17px', whiteSpace: 'nowrap' }} title="今年の年初（1月第1週）の値と、そこからの伸び">
      年初 {Math.floor(props.start)}
      <b style={{ color: diff > 0 ? '#7CFC9A' : diff < 0 ? '#ff8a8a' : 'inherit', marginLeft: '4px' }}>{diff > 0 ? `＋${diff}` : diff < 0 ? `−${-diff}` : '±0'}</b>
    </span>
  );
}

const GOODS_COLOR: Record<string, string> = { 基本能力: '#e0553a', 状態異常: '#3fa35a', 戦術: '#3f7fd6', '防御・持久': '#b07a2a' };

/**
 * グッズの画像（DEC-20261213-05）。public/assets/goods/{id}.png があればそれを、無ければ種類の色の丸に頭文字を出す。
 * 画像の仕様は docs/design/17_グッズ画像仕様（Antigravity）.md。
 */
export function GoodsIcon(props: { goodsId: string; size?: number }) {
  const size = props.size ?? 48;
  const [failed, setFailed] = useState(false);
  const def = goodsById(props.goodsId);
  if (!failed) {
    return <img class="g-goods-icon" src={`/assets/goods/${props.goodsId}.png`} alt="" width={size} height={size} style={{ width: `${size}px`, height: `${size}px` }} onError={() => setFailed(true)} />;
  }
  return (
    <span class="g-goods-icon is-fallback" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.5)}px`, background: GOODS_COLOR[def?.category ?? ''] ?? '#556' }}>
      {def?.name.slice(0, 1) ?? '?'}
    </span>
  );
}

/**
 * 名前の横に出す「装備中のグッズ」（DEC-20261213-06）。goodsId が無ければ何も出さない。
 * withName で名前も出す。マウスを乗せると名前と効果が出る。
 */
export function GoodsTag(props: { goodsId: string | null | undefined; size?: number; withName?: boolean }) {
  if (!props.goodsId) return null;
  const def = goodsById(props.goodsId);
  if (!def) return null;
  return (
    <span class="g-goods-tag" title={`装備中：${def.name}（${def.description}）`}>
      <GoodsIcon goodsId={def.id} size={props.size ?? 22} />
      {props.withName && <small>{def.name}</small>}
    </span>
  );
}

/** 自牧場の個体が装備中のグッズ ID */
export function equippedGoodsId(goods: readonly { goodsId: string; equippedTo: string | null; durability: number }[], monsterId: string): string | null {
  return goods.find((g) => g.equippedTo === monsterId && g.durability > 0)?.goodsId ?? null;
}
