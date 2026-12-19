import { RivalTag } from '../components/RivalUi.tsx';
import { useMemo, useState } from 'preact/hooks';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import { birthDateLabel } from '../../core/game/breedingCycle.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { planOf } from '../../core/game/dayProcessor.ts';
import { cutenessOf, emptyCareer, popularity } from '../../core/game/economy.ts';
import { INTENSITY_LABEL, TRAINING_MENU_NAMES } from '../../core/game/rules.ts';
import { skillById } from '../../core/game/skills.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import { Bar, GameFrame, GoodsTag, Portrait, STAGE_LABEL, ageText, attrName, equippedGoodsId, sexMark, speciesName } from '../components/GameUi.tsx';
import { MonsterSkills } from '../components/MonsterSkills.tsx';
import { ATTR_COLOR, RadarChart } from '../components/RadarChart.tsx';
import { SkillListModal } from '../components/SkillListModal.tsx';
import type { AppMasters } from '../masterLoader.ts';
import '../styles/skills.css';

/**
 * 所持モンスター一覧（2026-12-13 DEC-20261213-12、ユーザーの依頼「所有モンスターの一覧がどこかで見れて、そこでまとめて情報が見れる」）。
 * ホームの HUD「モンスター」から開く。1体1枚のカードに、見た目・段階・種族・属性・年齢・能力（レーダーチャート＋合計）・
 * 疲労・けが・出産予定・今週の行動・成績・装備グッズ・技をまとめて出す。カードを押すと詳細（S06）へ。
 * スマホ前提：本文 20px 以上、2列のカード。
 */
type StageFilter = 'all' | 0 | 1 | 2;
type SortKey = 'stage' | 'total' | 'age' | 'name' | 'wins';

const SORTS: [SortKey, string][] = [
  ['stage', '段階順'],
  ['total', '能力の合計'],
  ['age', '年齢'],
  ['wins', '勝ち数'],
  ['name', '名前']
];

function total(m: MonsterEntity): number {
  return Math.floor(m.currentStats.reduce((a, b) => a + b, 0));
}

export function MonstersScreen(props: { snapshot: Snap; masters: AppMasters; onBack: () => void; onOpenDetail: (monsterId: string) => void }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const [stage, setStage] = useState<StageFilter>('all');
  const [sort, setSort] = useState<SortKey>('stage');
  const [skillList, setSkillList] = useState(false);
  const careerOf = (m: MonsterEntity) => s.progress.careers[m.monsterId] ?? emptyCareer();

  const list = useMemo(() => {
    const l = s.monsters.filter((m) => stage === 'all' || m.lifeStage === stage);
    const cmp: Record<SortKey, (a: MonsterEntity, b: MonsterEntity) => number> = {
      stage: (a, b) => [1, 0, 2].indexOf(a.lifeStage) - [1, 0, 2].indexOf(b.lifeStage) || total(b) - total(a),
      total: (a, b) => total(b) - total(a),
      age: (a, b) => a.birthDay - b.birthDay,
      wins: (a, b) => careerOf(b).wins - careerOf(a).wins || total(b) - total(a),
      name: (a, b) => a.name.localeCompare(b.name, 'ja')
    };
    return [...l].sort(cmp[sort]);
  }, [s.monsters, stage, sort]);

  const count = (st: 0 | 1 | 2) => s.monsters.filter((m) => m.lifeStage === st).length;
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button type="button" class={`g-btn sk-chip ${on ? 'is-on' : ''}`} onClick={onClick}>
      {label}
    </button>
  );

  const planText = (m: MonsterEntity): string => {
    if (m.lifeStage === 2) return '繁殖牧場でのんびり';
    if (m.injuryDaysLeft > 0) return `治療中（あと${m.injuryDaysLeft}日）`;
    const p = planOf(s.progress, m.monsterId);
    if (p.kind === 'train') return `${TRAINING_MENU_NAMES[p.stat ?? 0]}（${INTENSITY_LABEL[p.intensity ?? 1]}）`;
    if (p.kind === 'rest') return '休養';
    if (p.kind === 'skill') {
      const sp = s.progress.skillProgress[m.monsterId];
      return `技習得「${skillById(p.skillId ?? 0)?.name ?? ''}」${sp && sp.skillId === p.skillId ? `（${sp.days}日目まで済）` : ''}`;
    }
    if (p.kind === 'media') return 'メディア出演';
    return 'おまかせ';
  };

  return (
    <GameFrame title="モンスター一覧" subtitle={`${s.monsters.length}体`} snapshot={s} onBack={props.onBack}>
      <div class="g-body" style={{ flexDirection: 'column', gap: '10px' }}>
        <div class="ml-toolbar">
          {chip(stage === 'all', `すべて（${s.monsters.length}）`, () => setStage('all'))}
          {chip(stage === 1, `現役（${count(1)}）`, () => setStage(1))}
          {chip(stage === 0, `幼年（${count(0)}）`, () => setStage(0))}
          {chip(stage === 2, `繁殖（${count(2)}）`, () => setStage(2))}
          <span class="sk-sep" />
          {SORTS.map(([k, label]) => (
            <span key={k}>{chip(sort === k, label, () => setSort(k))}</span>
          ))}
          <span style={{ marginLeft: 'auto' }}>{chip(false, '技の一覧', () => setSkillList(true))}</span>
        </div>
        <div class="ml-grid" style={{ flex: 1, minHeight: 0 }}>
          {list.map((m) => {
            const c = careerOf(m);
            const pop = popularity(c, cutenessOf(masters.species, m.speciesId));
            const preg = (s.progress.pregnancies ?? []).find((x) => x.damId === m.monsterId);
            return (
              <button key={m.monsterId} type="button" class="ml-card" onClick={() => props.onOpenDetail(m.monsterId)}>
                <div class="ml-card-left">
                  <Portrait monster={m} masters={masters} size={120} />
                  <RadarChart values={m.currentStats} size={130} compact color={ATTR_COLOR[m.attrId]} />
                  <div class="ml-total">
                    合計 <b>{total(m)}</b>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                  <div class="ml-name">
                    <span class={`g-stage-badge is-${m.lifeStage}`} style={{ fontSize: '20px' }}>
                      {STAGE_LABEL[m.lifeStage]}
                    </span>
                    {m.name} {sexMark(m.sex)}
                    <GoodsTag goodsId={equippedGoodsId(s.progress.goods, m.monsterId)} size={28} />
                    <RivalTag progress={s.progress} id={m.monsterId} />
                  </div>
                  <div class="ml-line">
                    {speciesName(masters, m.speciesId)}・{attrName(masters, m.attrId)}属性・{ageText(today, m.birthDay)}
                  </div>
                  <div class="ml-line is-muted">
                    第{m.generation}世代・体質 {CONSTITUTION_LABEL[m.constitution]}・人気 {pop}
                  </div>
                  {m.lifeStage !== 2 && (
                    <div class="ml-fatigue">
                      疲労 <Bar value={m.fatigue} max={100} kind="fatigue" /> {Math.round(m.fatigue)}
                    </div>
                  )}
                  <div class="ml-line">今週：{planText(m)}</div>
                  {m.injuryDaysLeft > 0 && <div class="ml-line ml-warn">けがの治療中（あと{m.injuryDaysLeft}日）</div>}
                  {preg && (
                    <div class="ml-line" style={{ color: '#ffe066' }}>
                      出産待ち：{birthDateLabel(preg.dueDay)}（父：{preg.sireName}）
                    </div>
                  )}
                  <div class="ml-line">
                    {c.matches}戦{c.wins}勝{c.best ? `・最高 ${c.best}` : ''}
                  </div>
                  {c.titles.length > 0 && <div class="ml-line is-muted">タイトル：{c.titles.slice(-2).join('／')}</div>}
                </div>
                <div class="ml-skills">
                  <MonsterSkills skillIds={m.skillIds} equipped={m.equippedSkillIds} />
                </div>
              </button>
            );
          })}
          {list.length === 0 && <div class="sk-muted">この条件のモンスターはいません（ホームの「誕生」から迎えられます）</div>}
        </div>
      </div>
      {skillList && <SkillListModal onClose={() => setSkillList(false)} />}
    </GameFrame>
  );
}
