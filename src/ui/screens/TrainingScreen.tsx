import { RivalTag, rivalMarks } from '../components/RivalUi.tsx';
import { useEffect, useState } from 'preact/hooks';
import type { WeekAdvanceOutcome } from '../../app/gameSession.ts';
import { activeTrainer, coachRankFor, planOf, TRAINER_STOP_FATIGUE, type Snap } from '../../core/game/dayProcessor.ts';
import { StaffTalk } from '../components/StaffTalk.tsx';
import { currentDirector, juvenileComment } from '../../core/game/directorComment.ts';
import { dayToCalendarDate } from '../../core/types/world.ts';
import { AUTO_REST_FATIGUE, planLabel as planLabelOf, trainingComment, weekResultLines } from '../../core/game/weekPlan.ts';
import {
  INTENSITY_LABEL,
  RANK_LABEL,
  statRank,
  SKILL_LEARN_DAYS,
  STAT_NAMES,
  TRAINING_MENU_NAMES,
  type Intensity
} from '../../core/game/rules.ts';
import { learnableSkills, skillById, skillLearnChance, skillLearnDays } from '../../core/game/skills.ts';
import type { DailyPlan } from '../../core/game/state.ts';
import { Bar, GameFrame, GoodsTag, equippedGoodsId, Modal, MonsterList, Portrait, STAGE_LABEL, ageText, sexMark, speciesName, yearStartStatsOf, YearGrowth } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { SkillLearnModal } from '../components/SkillLearnModal.tsx';

/**
 * S05 育成。8能力×3強度の練習・技習得訓練・休養・おまかせから「今週の行動」を選び、「決定」で1週進む（DEC-20261212-18）。
 * 選んだ行動はその週の毎日に行い、次に変えるまで続ける（技習得・出演は終わったら「おまかせ」に戻る）【仮決め】。
 * 選ぶとすぐ保存する（ホームの「次の週へ」でも同じ行動になる）。疲労80以上の日はトレーナーが休ませる。
 * 幼年も行動を選べる（伸び方は牧場長の育成力と育成牧場で決まる）。
 */
const STAT_BAR_MAX = 999;

export function TrainingScreen(props: {
  snapshot: Snap;
  masters: AppMasters;
  initialMonsterId?: string | null;
  onBack: () => void;
  onDecide: (monsterId: string, plan: DailyPlan) => Promise<WeekAdvanceOutcome | null>;
  onSavePlan: (monsterId: string, plan: DailyPlan) => void;
  onOpenDetail: (monsterId: string | null) => void;
  /** 大会への入り口（この子を選んだ状態で大会画面を開く、2026-12-14） */
  onOpenTournament: (monsterId: string) => void;
}) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const trainees = s.monsters.filter((m) => m.lifeStage !== 2);
  const [selId, setSelId] = useState<string | null>(props.initialMonsterId ?? trainees.find((m) => m.lifeStage === 1)?.monsterId ?? trainees[0]?.monsterId ?? null);
  const m = trainees.find((x) => x.monsterId === selId) ?? trainees[0] ?? null;
  const [plan, setPlan] = useState<DailyPlan>({ kind: 'auto' });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ lines: string[]; events: string[] } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [learnOpen, setLearnOpen] = useState(false);
  /** トレーナーの一言（ボタンで開くポップアップ、2026-12-18） */
  const [talkOpen, setTalkOpen] = useState(false);

  useEffect(() => {
    if (m) setPlan(planOf(s.progress, m.monsterId));
  }, [m?.monsterId]);

  if (!m) {
    return (
      <GameFrame title="育成" snapshot={s} onBack={props.onBack}>
        <div class="g-body">
          <div class="g-panel" style={{ flex: 1 }}>
            育成できるモンスターがいません。ホームの「誕生」から迎えましょう。
          </div>
        </div>
      </GameFrame>
    );
  }

  const isJuvenile = m.lifeStage === 0;
  const injured = m.injuryDaysLeft > 0;
  const skillRank = coachRankFor(s.staff, 8);
  const learnable = learnableSkills(m.attrId, m.speciesId).filter((k) => !m.skillIds.includes(k.id));
  const sp = s.progress.skillProgress[m.monsterId];

  /** 能力の横のランクは能力値の帯（DEC-20261212-45：S900〜/A750〜/B600〜/C450〜/D300〜/E） */
  const yearStart = yearStartStatsOf(s, m);
  const statLabel = (k: number) => RANK_LABEL[statRank(m.currentStats[k]!)];

  const juvLine = juvenileComment(m, s.staff, dayToCalendarDate(today).month).join('');
  const comment = trainingComment(m, plan, s.facilities.restLv, juvLine);
  const planLabel = (p: DailyPlan): string => (injured ? '治療' : planLabelOf(p));

  /** 行動を選んだらすぐ保存して、選んだことがわかるように表示する */
  const choose = (p: DailyPlan) => {
    setPlan(p);
    props.onSavePlan(m.monsterId, p);
    setPicked(`今週の行動を「${planLabel(p)}」にしました`);
  };

  const decide = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const out = await props.onDecide(m.monsterId, plan);
      if (out?.applied) {
        // 「できごと」は出さない（ホームの「次の週へ」と同じ、2026-12-18）。この子の練習の結果だけ見せる
        setResult({ lines: weekResultLines(m, out.dailyActions), events: [] });
      } else if (out && !out.applied) setResult({ lines: [out.reason ?? '週を進められませんでした'], events: [] });
    } finally {
      setBusy(false);
    }
  };

  const setTrain = (stat: number, intensity: Intensity) => choose({ kind: 'train', stat, intensity });

  return (
    <GameFrame
      title="育成"
      subtitle="毎日の行動を決めよう"
      snapshot={s}
      onBack={props.onBack}
      headRight={
        <>
          {m.lifeStage === 1 && (
            <button type="button" class="g-btn is-small is-primary" onClick={() => props.onOpenTournament(m.monsterId)}>
              大会に登録
            </button>
          )}
          <button type="button" class="g-btn is-small" onClick={() => props.onOpenDetail(m.monsterId)}>
            詳細・血統
          </button>
        </>
      }
    >
      <div class="g-body">
        <div class="g-col" style={{ width: '250px' }}>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <h3>モンスター</h3>
            <MonsterList monsters={trainees} selectedId={m.monsterId} onSelect={setSelId} masters={masters} today={today} goods={s.progress.goods} marks={rivalMarks(s.progress)} note={(x) => (x.injuryDaysLeft > 0 ? `治療中 あと${x.injuryDaysLeft}日` : null)} />
          </div>
        </div>

        <div class="g-col" style={{ flex: 1 }}>
          <div class="g-panel" style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
            <Portrait monster={m} masters={masters} size={96} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <div style={{ fontSize: '24px' }}>
                {m.name} <span class="g-muted">{sexMark(m.sex)}</span> <GoodsTag goodsId={equippedGoodsId(s.progress.goods, m.monsterId)} size={26} withName /> <RivalTag progress={s.progress} id={m.monsterId} /> <span class={`g-stage-badge is-${m.lifeStage}`}>{STAGE_LABEL[m.lifeStage]}</span>
              </div>
              <div class="g-muted">
                {speciesName(masters, m.speciesId)}・{ageText(today, m.birthDay)}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '60px 1fr 40px', alignItems: 'center', gap: '8px', fontSize: '20px' }}>
                <span>疲労</span>
                <Bar value={m.fatigue} max={100} kind="fatigue" />
                <span>{Math.round(m.fatigue)}</span>
              </div>
            </div>
          </div>

          <div class="g-panel" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <h3>
              トレーニング<span class="g-muted">（能力・年初からの伸び・ランク・強度）</span>
            </h3>
            {STAT_NAMES.map((name, k) => {
              const selected = plan.kind === 'train' && plan.stat === k;
              return (
                <div key={k} class={`g-train-row ${selected ? 'is-selected' : ''}`} style={{ gridTemplateColumns: '96px 1fr 50px 104px 40px 150px' }}>
                  <span title={TRAINING_MENU_NAMES[k]}>{name}</span>
                  <Bar value={m.currentStats[k]!} max={STAT_BAR_MAX} />
                  <span style={{ textAlign: 'right' }}>{Math.floor(m.currentStats[k]!)}</span>
                  <YearGrowth start={yearStart[k]!} now={m.currentStats[k]!} />
                  <span class="g-rank" title="能力ランク（S 900〜／A 750〜／B 600〜／C 450〜／D 300〜／E 300未満）">
                    {statLabel(k)}
                  </span>
                  <span class="g-intensity">
                    {([0, 1, 2] as Intensity[]).map((it) => (
                      <button
                        key={it}
                        type="button"
                        disabled={injured}
                        class={`g-btn is-small ${selected && plan.intensity === it ? 'is-on' : ''}`}
                        onClick={() => setTrain(k, it)}
                      >
                        {INTENSITY_LABEL[it]}
                      </button>
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div class="g-col" style={{ width: '330px' }}>
          <div class="g-panel">
            <h3>ほかの行動</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <button type="button" class={`g-btn ${plan.kind === 'auto' ? 'is-on' : ''}`} onClick={() => choose({ kind: 'auto' })}>
                おまかせ（トレーナーに任せる）
              </button>
              <button type="button" class={`g-btn ${plan.kind === 'rest' ? 'is-on' : ''}`} onClick={() => choose({ kind: 'rest' })}>
                休養
              </button>
              <button
                type="button"
                class={`g-btn sl-open ${plan.kind === 'skill' ? 'is-on' : ''}`}
                disabled={injured || learnable.length === 0}
                onClick={() => setLearnOpen(true)}
              >
                {plan.kind === 'skill' && plan.skillId !== undefined ? `技習得「${skillById(plan.skillId)?.name ?? ''}」` : '技を習得する…'}
                <small>
                  {learnable.length === 0
                    ? '覚えられる技はもうありません'
                    : plan.kind === 'skill' && plan.skillId !== undefined
                      ? `${skillLearnDays(SKILL_LEARN_DAYS[skillRank], plan.skillId)}日・成功率${Math.round(skillLearnChance(plan.skillId, sp?.skillId === plan.skillId ? sp.fails : 0) * 100)}%（変える）`
                      : `覚えられる技 ${learnable.length}個から選ぶ`}
                </small>
              </button>
              <div class="g-muted">
                技術指導 {RANK_LABEL[skillRank]}（基本{SKILL_LEARN_DAYS[skillRank]}日＋難易度）
                {sp && `／「${skillById(sp.skillId)?.name}」${sp.days}日目まで済`}
              </div>
            </div>
          </div>
          <button type="button" class="g-btn g-talk-btn" onClick={() => setTalkOpen(true)}>
            💬 {isJuvenile ? '牧場長' : 'トレーナー'}の一言
          </button>
          <div style={{ flex: 1 }} />
          {picked && (
            <div class="g-picked" key={picked}>
              ✔ {picked}
            </div>
          )}
          <button type="button" class="g-btn is-primary is-big" disabled={busy} onClick={() => void decide()}>
            {busy ? '1週間トレーニング中…' : '決定（1週進む）'}
          </button>
        </div>
      </div>

      {talkOpen && (
        <StaffTalk role={isJuvenile ? 2 : 1} staff={isJuvenile ? currentDirector(s.staff) : activeTrainer(s.staff)} modal onClose={() => setTalkOpen(false)}>
          <span class="stalk-line">{isJuvenile ? juvLine : comment}</span>
          {isJuvenile && comment !== juvLine && <span class="stalk-line">{comment}</span>}
          <span class="stalk-line">今週の行動：{planLabel(plan)}</span>
          {(plan.kind === 'auto' || plan.kind === 'train' || plan.kind === 'skill') && !injured && (
            <span class="stalk-line">
              {m.name} の疲労は今 {Math.round(m.fatigue)} です。疲労が {plan.kind === 'auto' ? AUTO_REST_FATIGUE : TRAINER_STOP_FATIGUE} 以上の日は、わたしの判断で休ませますね。
            </span>
          )}
        </StaffTalk>
      )}
      {learnOpen && (
        <SkillLearnModal
          attrId={m.attrId}
          speciesId={m.speciesId}
          learned={m.skillIds}
          baseDays={SKILL_LEARN_DAYS[skillRank]}
          selectedId={plan.kind === 'skill' ? plan.skillId : undefined}
          progress={sp}
          disabled={injured}
          onPick={(id) => {
            choose({ kind: 'skill', skillId: id });
            setLearnOpen(false);
          }}
          onClose={() => setLearnOpen(false)}
        />
      )}
      {result && (
        <Modal title="今週の結果" onClose={() => setResult(null)}>
          <ul class="g-list">
            {result.lines.map((l, i) => (
              <li key={`a${i}`}>{l}</li>
            ))}
            {result.events.map((l, i) => (
              <li key={`e${i}`} class="g-muted">
                {l}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </GameFrame>
  );
}
