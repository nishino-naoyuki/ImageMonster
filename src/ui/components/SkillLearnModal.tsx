import { useState } from 'preact/hooks';
import { LEARN_FAIL_BONUS, LEARN_TIER, SKILL_KIND_LABEL, difficultyStars, learnableSkills, skillLearnChance, skillLearnDays, type SkillDef } from '../../core/game/skills.ts';
import { ATTR_SHORT, STATUS_COLOR, skillAttrColor, skillEffectText } from './SkillListModal.tsx';
import { Modal } from './GameUi.tsx';
import '../styles/skillLearn.css';

/**
 * 技の習得（S05 育成の「技を習得する」から開く）。2026-12-13 DEC-20261213-14 で作り直し。
 * 旧UIはプルダウンで技名と★・日数しか見えなかったため、覚えられる技を1枚ずつの札（カード）にし、
 * 属性・種類・威力・射程・効果・習得難易度・必要日数・成功率を並べて、札をタップして選ぶ。
 * スマホ前提：画面全体が約0.6倍に縮むため、本文 20px 以上・札全体がタップ範囲。
 */
type Filter = 'all' | 'normal' | 'ult';

export function SkillLearnModal(props: {
  attrId: number;
  /** 種族（種族の必殺技を出すため） */
  speciesId?: string;
  learned: readonly number[];
  /** 技術指導スタッフのランクで決まる基本日数 */
  baseDays: number;
  /** 選んでいる技（今週の行動が技習得のとき） */
  selectedId?: number;
  /** 途中まで進んでいる技 */
  progress?: { skillId: number; days: number; fails?: number };
  disabled?: boolean;
  onPick: (skillId: number) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const all = learnableSkills(props.attrId, props.speciesId).filter((k) => !props.learned.includes(k.id));
  // 途中の技を先頭に、あとは難易度のやさしい順
  const rows = all
    .filter((k) => (filter === 'normal' ? !k.ultimate : filter === 'ult' ? k.ultimate : true))
    .sort((a, b) => Number(b.id === props.progress?.skillId) - Number(a.id === props.progress?.skillId) || a.difficulty - b.difficulty || Number(a.ultimate) - Number(b.ultimate) || a.id - b.id);

  const tab = (f: Filter, label: string, n: number) => (
    <button type="button" class={`g-btn sl-tab ${filter === f ? 'is-on' : ''}`} onClick={() => setFilter(f)}>
      {label}（{n}）
    </button>
  );

  return (
    <Modal
      title="技を習得する"
      wide
      onClose={props.onClose}
      actions={
        <button type="button" class="g-btn is-big" onClick={props.onClose}>
          閉じる
        </button>
      }
    >
      <div class="sl-tabs">
        {tab('all', 'すべて', all.length)}
        {tab('normal', '通常技', all.filter((k) => !k.ultimate).length)}
        {tab('ult', '必殺技', all.filter((k) => k.ultimate).length)}
        <span class="sl-hint">札をタップすると今週の行動になります</span>
      </div>
      <div class="sl-grid">
        {rows.map((k) => (
          <SkillCard
            key={k.id}
            k={k}
            days={skillLearnDays(props.baseDays, k.id)}
            progress={props.progress?.skillId === k.id ? props.progress : undefined}
            selected={props.selectedId === k.id}
            disabled={!!props.disabled}
            onPick={() => props.onPick(k.id)}
          />
        ))}
        {rows.length === 0 && <div class="sl-empty">覚えられる技はもうありません</div>}
      </div>
      <div class="sl-note">
        日数ぶん訓練したあと成功率で判定。失敗しても翌日また挑戦でき、1回ごとに +{Math.round(LEARN_FAIL_BONUS * 100)}%
      </div>
    </Modal>
  );
}

function SkillCard(props: { k: SkillDef; days: number; progress?: { days: number; fails?: number }; selected: boolean; disabled: boolean; onPick: () => void }) {
  const { k } = props;
  const color = skillAttrColor(k);
  const chance = skillLearnChance(k.id, props.progress?.fails ?? 0);
  const pct = Math.round(chance * 100);
  const level = pct >= 70 ? 'is-high' : pct >= 45 ? 'is-mid' : 'is-low';
  const done = Math.min(props.progress?.days ?? 0, props.days);
  return (
    <button
      type="button"
      class={`sl-card ${k.ultimate ? 'is-ult' : ''} ${props.selected ? 'is-selected' : ''}`}
      style={{ borderColor: props.selected ? '#ffe066' : color }}
      disabled={props.disabled}
      onClick={props.onPick}
    >
      <div class="sl-top">
        <span class="sl-attr" style={{ background: color }}>
          {k.speciesId ? '種' : k.attrId === null ? '無' : ATTR_SHORT[k.attrId]}
        </span>
        <span class="sl-name">{k.name}</span>
        {k.ultimate && <em class="sl-ult">必殺技</em>}
        {props.selected && <em class="sl-on">選択中</em>}
      </div>
      <div class="sl-stats">
        <span>{SKILL_KIND_LABEL[k.kind]}</span>
        <span>威力 {k.power > 0 ? k.power : '—'}</span>
        <span>射程 {k.maxRange}m</span>
      </div>
      <div class="sl-effect" style={{ color: k.status ? STATUS_COLOR[k.status.kind] : undefined }}>
        {skillEffectText(k)}
      </div>
      <div class="sl-desc">{k.desc}</div>
      <div class="sl-learn">
        <div class="sl-diff">
          <span class="sl-stars">{difficultyStars(k.difficulty)}</span>
          <span>{LEARN_TIER[k.difficulty].label}</span>
        </div>
        <div class="sl-days">
          {props.days}日{props.progress ? `（${done}日済）` : ''}
        </div>
        <div class={`sl-chance ${level}`}>
          <small>成功率</small>
          {pct}%
        </div>
      </div>
      {props.progress && (
        <div class="sl-progress">
          <i style={{ width: `${(done / props.days) * 100}%` }} />
        </div>
      )}
    </button>
  );
}
