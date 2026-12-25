import { useMemo, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { pedigreeLookup, type SireOption } from '../../app/breeding.ts';
import { careerOf, offspringOf, offspringSummary, type CareerView, type OffspringRow } from '../../app/parentInfo.ts';
import { isMajorTitle } from '../../core/game/cpuOffspringLog.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import { activeDirector, type Snap } from '../../core/game/dayProcessor.ts';
import { cpuTrainerById, cpuTrainerIdOf } from '../../core/game/cpuTrainers.ts';
import { districtName } from '../../core/game/tournamentDay.ts';
import type { BreedingPairPreview } from '../../core/genetics/breedingService.ts';
import type { PedigreeLookup } from '../../core/genetics/pedigreeService.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import type { AppMasters } from '../masterLoader.ts';
import { GameFrame, Portrait, STAGE_LABEL, Tabs, ageText, attrName, cpuAppearance, fmtMil, sexMark, speciesName } from './GameUi.tsx';
import { PedigreeHalf, PedigreeShowToggle, type PedigreeShow } from './PedigreeTree.tsx';
import { StaffTalk } from './StaffTalk.tsx';

/**
 * 交配画面の「父と母をくわしく見る」（2026-12-20 ユーザー指示、ウイニングポストの種牡馬の画面が見本）。
 * タブは「血統表」「現役実績」「産駒実績」。種モンスターの能力値は出さない。
 * - 血統表：子から見て4代前まで（上に父とその上3代、下に母とその上3代）をスクロールなしで出す。インブリードになる祖先は赤い文字。「名前／種族」ボタンで出すものを切り替える。左に絵と名前、◀ ▶ で候補を切り替える（交配画面の選択も変わる）。
 *   「配合のコメント」（ボタンは1つ）で、今の父と母を配合したときの牧場長の話が聞ける（交配画面の「牧場長のアドバイス」と同じ、2026-12-21）。どの代にも種族を出す
 * - 現役実績：父と母の現役時代の成績を顔つきで
 * - 産駒実績：子の名前と成績を顔つきで
 */
type ParentTab = 'pedigree' | 'career' | 'offspring';

interface Side {
  role: 'sire' | 'dam';
  label: string;
  monster: MonsterEntity | undefined;
  external: boolean;
  fee: number;
  place: string;
  /** 候補の中で何番目か（1から）／候補の数 */
  pos: number;
  count: number;
  onPrev: () => void;
  onNext: () => void;
  note: string | null;
}

export function ParentPedigreeView(props: {
  snapshot: Snap;
  masters: AppMasters;
  sires: SireOption[];
  sireKey: string | null;
  onSire: (key: string) => void;
  dams: { monster: MonsterEntity; note: string | null }[];
  damId: string | null;
  onDam: (id: string) => void;
  preview: BreedingPairPreview | null;
  /** 今の父と母の配合についての牧場長の話（配合助言ランク別、directorBreedingAdvice.ts） */
  advice: { text: string; warn: boolean }[];
  onClose: () => void;
}) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const [tab, setTab] = useState<ParentTab>('pedigree');
  const [talk, setTalk] = useState(false);
  const [show, setShow] = useState<PedigreeShow>('name');
  const sireIdx = props.sires.findIndex((x) => x.key === props.sireKey);
  const sire = props.sires[sireIdx];
  const damIdx = props.dams.findIndex((x) => x.monster.monsterId === props.damId);
  const dam = props.dams[damIdx];
  const lookup = useMemo(() => pedigreeLookup(s, sire ? [sire.monster] : [], sire?.ancestors ?? []), [s, sire?.key]);
  const step = <T,>(list: T[], idx: number, d: number): T | undefined => (list.length === 0 ? undefined : list[(Math.max(0, idx) + d + list.length) % list.length]);

  const sides: Side[] = [
    {
      role: 'sire',
      label: '父（♂）',
      monster: sire?.monster,
      external: !!sire?.external,
      fee: sire?.fee ?? 0,
      place: sire ? (sire.external ? `${sire.location}の牧場・配合料 ${fmtMil(sire.fee)}` : '自牧場・配合料なし') : '',
      pos: sireIdx + 1,
      count: props.sires.length,
      onPrev: () => {
        const x = step(props.sires, sireIdx, -1);
        if (x) props.onSire(x.key);
      },
      onNext: () => {
        const x = step(props.sires, sireIdx, 1);
        if (x) props.onSire(x.key);
      },
      note: sire?.note ?? null
    },
    {
      role: 'dam',
      label: '母（♀）',
      monster: dam?.monster,
      external: false,
      fee: 0,
      place: '自牧場',
      pos: damIdx + 1,
      count: props.dams.length,
      onPrev: () => {
        const x = step(props.dams, damIdx, -1);
        if (x) props.onDam(x.monster.monsterId);
      },
      onNext: () => {
        const x = step(props.dams, damIdx, 1);
        if (x) props.onDam(x.monster.monsterId);
      },
      note: dam?.note ?? null
    }
  ];

  // 配合したときにインブリードになる祖先（交配の判定と同じ5代で数える）。表に出ている4代前までは名前を赤い文字にする（2026-12-20）
  const crosses = props.preview?.inbreeding.crosses ?? [];
  const crossIds = useMemo(() => new Set(crosses.map((c) => c.ancestorId)), [props.preview]);
  /** 片方でも5代前にしか出てこない重なり（表には出ない） */
  const hiddenCrosses = crosses.filter((c) => c.paternalGen > 4 || c.maternalGen > 4).length;


  return (
    <GameFrame title="父と母" subtitle="血統表・現役実績・産駒実績" snapshot={s} onBack={props.onClose} backLabel="交配">
      <div class="g-body">
        <div class="g-col" style={{ flex: 1, gap: 0 }}>
          <div class="g-tabs-row">
            <Tabs<ParentTab>
              tabs={[
                ['pedigree', '血統表'],
                ['career', '現役実績'],
                ['offspring', '産駒実績']
              ]}
              value={tab}
              onChange={setTab}
            />
            {tab === 'pedigree' && (
              <span class="g-muted g-ped-legend">
                <b class="g-ped-legend-cross">赤い文字</b>：配合するとインブリードになる祖先
                {hiddenCrosses > 0 && <span class="g-warn">（ほかに5代前の重なりが{hiddenCrosses}件）</span>}
              </span>
            )}
            {tab === 'pedigree' && <PedigreeShowToggle value={show} onChange={setShow} />}
            <button type="button" class="g-btn is-small g-ped-comment" onClick={() => setTalk(true)}>
              配合のコメント
            </button>
          </div>
          {tab === 'pedigree' && (
            <div class="g-panel g-ped-view is-fit">
              {sides.map((side) => (
                <section key={side.role} class={`g-ped-half is-${side.role}`}>
                  <div class="g-ped-side">
                    <SideHead side={side} />
                    <div class="g-ped-side-row">
                      <div class="g-ped-portrait">{side.monster && <Portrait monster={side.monster} masters={masters} size={76} />}</div>
                      {side.monster && (
                        <div class="g-ped-side-info">
                          <span>
                            {speciesName(masters, side.monster.speciesId)}・{attrName(masters, side.monster.attrId)}属性
                          </span>
                          <span class="g-muted">
                            {ageText(today, side.monster.birthDay)}・体質 {CONSTITUTION_LABEL[side.monster.constitution]}
                          </span>
                          <span class="g-muted">{side.note ? <span class="g-warn">{side.note}</span> : side.place}</span>
                        </div>
                      )}
                    </div>
                    <Switcher side={side} />
                  </div>
                  {side.monster ? (
                    <PedigreeHalf rootId={side.monster.monsterId} lookup={lookup} masters={masters} crossIds={crossIds} show={show} depth={3} />
                  ) : (
                    <div class="g-muted" style={{ alignSelf: 'center' }}>
                      {side.role === 'sire' ? '父の候補がいません' : '繁殖牧場にメスがいません（現役を引退させると入ります）'}
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
          {tab === 'career' && (
            <div class="g-parent-tabbody">
              {sides.map((side) => (
                <div key={side.role} class="g-panel is-scroll g-parent-col">
                  <SideHead side={side} />
                  <Switcher side={side} />
                  {side.monster ? <CareerBlock monster={side.monster} career={careerOf(s, side.monster.monsterId)} masters={masters} today={today} place={side.place} /> : <span class="g-muted">未選択</span>}
                </div>
              ))}
            </div>
          )}
          {tab === 'offspring' && (
            <div class="g-parent-tabbody">
              {sides.map((side) => (
                <div key={side.role} class="g-panel is-scroll g-parent-col">
                  <SideHead side={side} />
                  <Switcher side={side} />
                  {side.monster ? <OffspringList snapshot={s} masters={masters} parentId={side.monster.monsterId} lookup={lookup} /> : <span class="g-muted">未選択</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {talk && (
        <StaffTalk role={2} staff={activeDirector(s.staff)} onClose={() => setTalk(false)}>
          {props.advice.map((line, i) => (
            <span key={i} class={`stalk-line ${line.warn ? 'is-warn' : ''}`}>
              {line.text}
            </span>
          ))}
        </StaffTalk>
      )}
    </GameFrame>
  );
}

function SideHead(props: { side: Side }) {
  return (
    <div class="g-ped-side-head">
      <span class={`g-ped-role is-${props.side.role}`}>{props.side.label}</span>
      {props.side.count > 0 && (
        <span class="g-muted">
          {Math.max(1, props.side.pos)} / {props.side.count}
        </span>
      )}
    </div>
  );
}

/** ◀ 名前 ▶（候補を切り替える） */
function Switcher(props: { side: Side }) {
  const { side } = props;
  const many = side.count > 1;
  return (
    <div class="g-ped-switch">
      <button type="button" class="g-ped-arrow" disabled={!many} onClick={side.onPrev} aria-label="前の候補">
        ◀
      </button>
      <span class="g-ped-switch-name">{side.monster ? `${side.monster.name} ${sexMark(side.monster.sex)}` : '未選択'}</span>
      <button type="button" class="g-ped-arrow" disabled={!many} onClick={side.onNext} aria-label="次の候補">
        ▶
      </button>
    </div>
  );
}

/** 戦績の1行（○戦○勝・勝率） */
export function recordText(c: CareerView | null): string {
  if (!c || c.matches === 0) return '大会の記録なし';
  return `${c.matches}戦${c.wins}勝（勝率 ${Math.round((c.wins / c.matches) * 100)}%）`;
}

/** 現役時代の実績（顔つき） */
export function CareerBlock(props: { monster: Pick<MonsterEntity, 'name' | 'appearance' | 'speciesId' | 'attrId' | 'birthDay'>; career: CareerView | null; masters: AppMasters; today: number; place: string }) {
  const { monster: m, career: c, masters } = props;
  return (
    <div class="g-career">
      <div class="g-career-head">
        <Portrait monster={m} masters={masters} size={140} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span>
            {speciesName(masters, m.speciesId)}・{attrName(masters, m.attrId)}属性
          </span>
          <span class="g-muted">{ageText(props.today, m.birthDay)}</span>
          <span class="g-muted">{props.place}</span>
        </div>
      </div>
      <dl class="g-career-dl">
        <dt>戦績</dt>
        <dd>{recordText(c)}</dd>
        <dt>最高成績</dt>
        <dd>{c?.best ?? '―'}</dd>
        <dt>獲得賞金</dt>
        <dd>{c?.prize != null ? fmtMil(c.prize) : '―'}</dd>
        <dt>タイトル</dt>
        <dd>
          {c && c.titles.length > 0 ? (
            <span class="g-title-chips">
              {c.titles.map((t, i) => (
                <span key={i} class="g-title-chip">
                  {t}
                </span>
              ))}
            </span>
          ) : (
            'なし'
          )}
        </dd>
      </dl>
    </div>
  );
}

const PLACE_NOTE: Record<OffspringRow['place'], string> = { 自牧場: '自牧場', 他牧場: '他牧場', 売却: '売却ずみ', 死亡: '死亡', 引退: '引退', 不明: '' };

/** 他牧場の子の居場所（「キシュメア・○○牧場」）。牧場が分からなければ地区だけ */
function offspringPlaceText(r: OffspringRow): string {
  if (r.place !== '他牧場') return PLACE_NOTE[r.place];
  const where = r.ranch ? `他牧場：${r.ranch}` : '他牧場';
  return r.gone ? `${where}・${r.gone}` : where;
}

/** 産駒（子）の一覧。顔・名前・成績 */
export function OffspringList(props: { snapshot: Snap; masters: AppMasters; parentId: string; lookup?: PedigreeLookup; empty?: ComponentChildren }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const res = offspringOf(s, props.parentId, {
    ranchOf: (c) => {
      const tr = cpuTrainerById(cpuTrainerIdOf(c, masters.regions), s.meta.worldId);
      return tr ? `${districtName(masters.regions, tr.district)}・${tr.ranchName}` : districtName(masters.regions, c.district);
    }
  });
  const sum = offspringSummary(res);
  const losses = sum.matches - sum.wins;
  return (
    <div class="g-offspring">
      <div class="g-muted">
        産駒 {sum.total}体（自牧場 {sum.own}・他牧場 {sum.other}）
        {res.unborn > 0 ? `・出産待ち ${res.unborn}体` : ''}
      </div>
      {/* 全産駒の勝敗の合計（2026-12-21） */}
      <div class="g-offspring-total">
        全産駒の成績：{sum.matches > 0 ? `${sum.matches}戦${sum.wins}勝${losses}敗（勝率 ${Math.round((sum.wins / sum.matches) * 100)}%）` : '大会の記録なし'}
      </div>
      {sum.total === 0 && <div class="g-muted">{props.empty ?? 'まだ子がいません（自牧場と他牧場で生まれた子の成績がここに載ります）'}</div>}
      {/* 一覧は地域大会以上で優勝した子だけ（2026-12-21 ユーザー指示） */}
      {sum.total > 0 && <h4 class="g-offspring-head">地域大会以上で優勝した子（{sum.featured.length}体）</h4>}
      {sum.total > 0 && sum.featured.length === 0 && <div class="g-muted">まだいません</div>}
      {sum.featured.map((r) => (
        <div key={r.id} class="g-offspring-row">
          <Portrait monster={{ name: r.name, appearance: r.appearance ?? cpuAppearance(masters, r.speciesId, r.attrId, r.id) }} masters={masters} size={64} />
          <div class="g-offspring-main">
            <div>
              <b>
                {r.name} {sexMark(r.sex)}
              </b>
              {r.lifeStage != null && <span class={`g-stage-badge is-${r.lifeStage}`}>{STAGE_LABEL[r.lifeStage]}</span>}
              {offspringPlaceText(r) && <span class="g-muted">（{offspringPlaceText(r)}）</span>}
            </div>
            <div class="g-muted">
              {speciesName(masters, r.speciesId)}・{r.place === '自牧場' || (r.place === '他牧場' && !r.gone) ? ageText(today, r.birthDay) : `${ageText(today, r.birthDay).replace(/（.*）/, '')}相当`}・相手 {r.partnerName}
            </div>
            <div>
              {recordText(r.career)}
              {r.career && <span class="g-good">　タイトル：{r.career.titles.filter(isMajorTitle).slice(-3).join('／')}</span>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
