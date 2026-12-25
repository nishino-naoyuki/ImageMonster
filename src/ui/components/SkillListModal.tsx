import { useMemo, useState } from 'preact/hooks';
import { SKILL_KIND_LABEL, SKILLS, STATUS_DESC, STATUS_LABEL, difficultyStars, type SkillDef, type SkillKind, type StatusKind } from '../../core/game/skills.ts';
import { Modal } from './GameUi.tsx';
import '../styles/skills.css';

/**
 * 技・必殺技・状態異常の一覧。詳細画面（S06）の「技」欄・所持モンスター一覧・ホームの「システム」から開く。
 * 2026-12-13 DEC-20261213-12 で作り直し：技名・属性・種類・威力・射程・習得難易度・効果を1行に並べた一覧にし、
 * 見出しを押すと並べ替え、上のボタンで属性・種類をしぼり込める。
 * スマホ前提：画面全体が約0.6倍に縮むため、本文 20px 以上。
 * 読みものの一覧は docs/design/21_技・必殺技一覧.md。
 */
export const ATTR_SHORT = ['炎', '水', '草', '雷', '地', '光', '闇'];
export const SKILL_ATTR_COLOR = ['#ff6a3c', '#3fa9ff', '#4cc35a', '#ffc81f', '#c99a5b', '#fff0a0', '#a57bff'];
const NO_ATTR_COLOR = '#c9d6f2';
/** 種族の必殺技の色（2026-12-20） */
export const SPECIES_SKILL_COLOR = '#ffb36b';
const STATUS_ORDER: StatusKind[] = ['poison', 'burn', 'fear', 'para', 'conf', 'bind'];
export const STATUS_COLOR: Record<StatusKind, string> = { poison: '#c07bff', burn: '#ff8a3c', fear: '#7f9bff', para: '#ffd426', conf: '#ff7ad9', bind: '#5fd27f' };
const STATUS_FROM: Record<StatusKind, string> = {
  poison: '草の技・必殺技／昆虫型の近距離の物理技',
  burn: '炎の技・必殺技',
  fear: '闇の技・必殺技',
  para: '雷の技・必殺技',
  conf: '光の技・必殺技',
  bind: '蛇型の近距離の物理技（軟体型には効かない）'
};

export function skillAttrColor(k: SkillDef): string {
  if (k.speciesId) return SPECIES_SKILL_COLOR;
  return k.attrId === null ? NO_ATTR_COLOR : (SKILL_ATTR_COLOR[k.attrId] ?? NO_ATTR_COLOR);
}

function level(v: number, a: number, b: number): string {
  return v < a ? '小' : v < b ? '中' : '大';
}

/** 技の効果をひとことで（溜め・スキ・追加効果・特別な働き） */
export function skillEffectText(k: SkillDef): string {
  const parts: string[] = [];
  if (k.status) parts.push(`${STATUS_LABEL[k.status.kind]}${Math.round(k.status.chance * 100)}％`);
  if (k.status2) parts.push(`${STATUS_LABEL[k.status2.kind]}${Math.round(k.status2.chance * 100)}％`);
  const fx = k.speciesFx;
  if (fx) {
    if (fx.type === 'sure') parts.push('ほぼ必中');
    else if (fx.type === 'crit') parts.push('必ずクリティカル');
    else if (fx.type === 'drain') parts.push(`HP吸収${Math.round(fx.value * 100)}％`);
    else if (fx.type === 'heal') parts.push(`HP回復${Math.round(fx.value * 100)}％`);
    else if (fx.type === 'pierce') parts.push(`防御${Math.round(fx.value * 100)}％無視`);
    else if (fx.type === 'staUp') parts.push(`スタミナ＋${fx.value}`);
    else if (fx.type === 'staBreak') parts.push(`相手スタミナ−${fx.value}`);
    else if (fx.type === 'gaugeBreak') parts.push(`相手ゲージ−${fx.value}`);
  }
  if (k.special === 'roar') parts.push('ひるませる');
  if (k.special === 'counter') parts.push('受け流して反撃');
  parts.push(`溜め${level(k.prep, 0.3, 0.6)}・スキ${level(k.recov, 0.6, 1.0)}`);
  return parts.join('／');
}

type SortKey = 'attr' | 'power' | 'difficulty' | 'range' | 'name';
type KindFilter = 'all' | 'normal' | 'ult';
type TypeFilter = 'all' | SkillKind;

function compare(a: SkillDef, b: SkillDef, key: SortKey): number {
  const attrOrd = (k: SkillDef) => (k.speciesId !== undefined ? 99 : k.attrId === null ? -1 : k.attrId);
  switch (key) {
    case 'power':
      return a.power - b.power;
    case 'difficulty':
      return a.difficulty - b.difficulty;
    case 'range':
      return a.maxRange - b.maxRange;
    case 'name':
      return a.name.localeCompare(b.name, 'ja');
    default:
      return attrOrd(a) - attrOrd(b) || Number(a.ultimate) - Number(b.ultimate) || a.id - b.id;
  }
}

const COLS = '76px 244px 72px 70px 80px 112px 1fr';

export function SkillListModal(props: { onClose: () => void; attrId?: number; speciesId?: string; learned?: readonly number[] }) {
  const [tab, setTab] = useState<'skills' | 'status'>('skills');
  const [attr, setAttr] = useState<number | 'all' | 'none' | 'species'>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [type, setType] = useState<TypeFilter>('all');
  /** 自分の属性で覚えられる技だけ（個体から開いたとき） */
  const [ownOnly, setOwnOnly] = useState(props.attrId !== undefined);
  const [sort, setSort] = useState<SortKey>('attr');
  const [desc, setDesc] = useState(false);

  const rows = useMemo(() => {
    const list = SKILLS.filter((k) => {
      if (ownOnly && props.attrId !== undefined && k.attrId !== null && k.attrId !== props.attrId) return false;
      if (ownOnly && props.attrId !== undefined && k.speciesId !== undefined && k.speciesId !== props.speciesId) return false;
      if (attr === 'none' && (k.attrId !== null || k.speciesId !== undefined)) return false;
      if (attr === 'species' && k.speciesId === undefined) return false;
      if (typeof attr === 'number' && k.attrId !== attr) return false;
      if (kind === 'normal' && k.ultimate) return false;
      if (kind === 'ult' && !k.ultimate) return false;
      if (type !== 'all' && k.kind !== type) return false;
      return true;
    });
    // 数値の並べ替えは「大きい順」を先に（名前・属性は昇順が先）
    const bigFirst = sort === 'power' || sort === 'range' || sort === 'difficulty';
    return list.sort((a, b) => (bigFirst !== desc ? -1 : 1) * compare(a, b, sort) || a.id - b.id);
  }, [attr, kind, type, ownOnly, sort, desc]);

  const chip = (on: boolean, label: string, onClick: () => void, color?: string) => (
    <button
      type="button"
      class={`g-btn sk-chip ${on ? 'is-on' : ''}`}
      style={color && on ? { background: color, color: '#0f1b33', borderColor: '#0f1b33' } : color ? { borderColor: color } : undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
  const sortBy = (k: SortKey) => {
    if (sort === k) setDesc(!desc);
    else {
      setSort(k);
      setDesc(false);
    }
  };
  const head = (k: SortKey | null, label: string) =>
    k ? (
      <button type="button" class={`sk-head ${sort === k ? 'is-on' : ''}`} onClick={() => sortBy(k)}>
        {label}
        {sort === k ? (desc ? ' ▲' : ' ▼') : ''}
      </button>
    ) : (
      <span class="sk-head">{label}</span>
    );

  return (
    <Modal title="技・必殺技の一覧" onClose={props.onClose} wide>
      <div class="sk-filters">
        {chip(tab === 'skills', `技・必殺技（${SKILLS.length}）`, () => setTab('skills'))}
        {chip(tab === 'status', '状態異常（6）', () => setTab('status'))}
        {tab === 'skills' && (
          <>
            <span class="sk-sep" />
            {chip(attr === 'all', '全属性', () => setAttr('all'))}
            {chip(attr === 'none', '無', () => setAttr('none'), NO_ATTR_COLOR)}
            {ATTR_SHORT.map((a, i) => (
              <span key={a}>{chip(attr === i, a, () => setAttr(i), SKILL_ATTR_COLOR[i])}</span>
            ))}
            {chip(attr === 'species', '種族', () => setAttr('species'), SPECIES_SKILL_COLOR)}
          </>
        )}
      </div>
      {tab === 'status' ? (
        <div class="sk-status-grid">
          {STATUS_ORDER.map((s) => (
            <div key={s} class="sk-status" style={{ borderColor: STATUS_COLOR[s] }}>
              <span class="sk-status-name" style={{ background: STATUS_COLOR[s] }}>
                {STATUS_LABEL[s]}
              </span>
              <div>{STATUS_DESC[s]}</div>
              <div class="sk-muted">かける技：{STATUS_FROM[s]}</div>
            </div>
          ))}
          <div class="sk-muted" style={{ gridColumn: '1 / -1' }}>
            毒・やけどは1つ、恐怖・麻痺・混乱・拘束は1つまで同時にかかる。最初の4秒（混乱は6秒）は必ず続き、そのあと2秒ごとに治るかどうかが決まる（最長：毒・やけど16秒、混乱20秒、ほか10秒）。精神力が高いほど治りやすい（拘束は筋力）。お守りで治りやすくなる。
          </div>
        </div>
      ) : (
        <>
          <div class="sk-filters">
            {chip(kind === 'all', '通常＋必殺', () => setKind('all'))}
            {chip(kind === 'normal', '通常技', () => setKind('normal'))}
            {chip(kind === 'ult', '必殺技', () => setKind('ult'))}
            <span class="sk-sep" />
            {chip(type === 'all', '全部', () => setType('all'))}
            {chip(type === 'phys', '物理', () => setType('phys'))}
            {chip(type === 'spec', '特殊', () => setType('spec'))}
            {chip(type === 'disrupt', '妨害', () => setType('disrupt'))}
            {props.attrId !== undefined && (
              <>
                <span class="sk-sep" />
                {chip(ownOnly, '覚えられる技だけ', () => setOwnOnly(!ownOnly))}
              </>
            )}
            <span class="sk-count">{rows.length}件</span>
          </div>
          <div class="sk-table">
            <div class="sk-row is-head" style={{ gridTemplateColumns: COLS }}>
              {head('attr', '属性')}
              {head('name', '技名')}
              {head(null, '種類')}
              {head('power', '威力')}
              {head('range', '射程')}
              {head('difficulty', '習得難易度')}
              {head(null, '効果')}
            </div>
            {rows.map((k) => {
              const color = skillAttrColor(k);
              const has = !!props.learned?.includes(k.id);
              return (
                <div key={k.id} class={`sk-row ${k.ultimate ? 'is-ult' : ''} ${has ? 'is-has' : ''}`} style={{ gridTemplateColumns: COLS }}>
                  <span class="sk-attr" style={{ background: color }}>
                    {k.speciesId ? '種' : k.attrId === null ? '無' : ATTR_SHORT[k.attrId]}
                  </span>
                  <span class="sk-name">
                    {k.name}
                    {k.ultimate && <em class="sk-ult">必殺</em>}
                    {has && <em class="sk-has">習得済</em>}
                  </span>
                  <span>{SKILL_KIND_LABEL[k.kind]}</span>
                  <span class="sk-num">{k.power > 0 ? k.power : '—'}</span>
                  <span class="sk-num">{k.maxRange}m</span>
                  <span class="sk-stars">{difficultyStars(k.difficulty)}</span>
                  <span class="sk-effect">
                    <b style={{ color: k.status ? STATUS_COLOR[k.status.kind] : undefined }}>{skillEffectText(k)}</b>
                    <small>{k.desc}</small>
                  </span>
                </div>
              );
            })}
            {rows.length === 0 && <div class="sk-muted" style={{ padding: '16px' }}>条件に合う技がありません</div>}
          </div>
          <div class="sk-muted" style={{ fontSize: '20px' }}>見出しを押すと並べ替え。属性の技は同じ属性の個体だけが覚えられる。難易度★1つごとに習得訓練＋1日。</div>
        </>
      )}
    </Modal>
  );
}
