import { RivalTag, rivalMarks } from '../components/RivalUi.tsx';
import { useState } from 'preact/hooks';
import { pedigreeLookup } from '../../app/breeding.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import { PedigreeHalf, PedigreeShowToggle, type PedigreeShow } from '../components/PedigreeTree.tsx';
import { CareerBlock, OffspringList } from '../components/ParentView.tsx';
import { careerOf } from '../../app/parentInfo.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { appraisalText } from '../../core/game/monsterView.ts';
import { allDistrictIds } from '../../core/game/regions.ts';
import { toggleSkillEquip } from '../../core/game/skillEquip.ts';
import { commonAncestorIds } from '../../core/genetics/commonAncestors.ts';
import { cutenessOf, emptyCareer, equipGoods, popularity, salePrice } from '../../core/game/economy.ts';
import { goodsById } from '../../core/game/goods.ts';
import { currentDirector, juvenileComment } from '../../core/game/directorComment.ts';
import { dayToCalendarDate } from '../../core/types/world.ts';
import { StaffPortrait } from '../components/StaffPortrait.tsx';
import { staffPlateName } from '../components/StaffTalk.tsx';
import { birthDateLabel } from '../../core/game/breedingCycle.ts';
import { canPromote, canRetire, promoteToActive, retireMonster, sellMonster } from '../../core/game/roster.ts';
import { RANK_LABEL, STAT_NAMES, statRank } from '../../core/game/rules.ts';
import { skillById } from '../../core/game/skills.ts';
import { GameFrame, GoodsIcon, GoodsTag, equippedGoodsId, Modal, MonsterList, Portrait, STAGE_LABEL, Tabs, ageText, attrName, fmtMil, sexMark, speciesName, yearStartStatsOf } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { SkillListModal } from '../components/SkillListModal.tsx';
import { ATTR_COLOR, RadarChart } from '../components/RadarChart.tsx';

/**
 * S06 詳細・血統。上に名前と操作ボタンの帯、下はタブ（ステータス／技・グッズ／成績・産駒／血統表）で分ける（2026-12-20）。
 * 「現役にする」（1歳選抜）・「引退させる」（繁殖牧場へ）・「売却」もここから。
 * 潜在能力・成長型・寿命などの内部値は出さない（鑑定コメントでぼかして伝える）。
 */
type Tab = 'status' | 'skills' | 'career' | 'pedigree';

export function DetailScreen(props: {
  snapshot: Snap;
  masters: AppMasters;
  initialMonsterId?: string | null;
  onBack: () => void;
  onUpdate: (next: Snap, message: string) => Promise<void>;
  onOpenTraining: (monsterId: string) => void;
  /** 大会への入り口（この子を選んだ状態で大会画面を開く、2026-12-14） */
  onOpenTournament: (monsterId: string) => void;
}) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const [selId, setSelId] = useState<string | null>(props.initialMonsterId ?? s.monsters[0]?.monsterId ?? null);
  const [tab, setTab] = useState<Tab>('status');
  const [confirm, setConfirm] = useState<'sell' | 'retire' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [skillList, setSkillList] = useState(false);
  const [show, setShow] = useState<PedigreeShow>('name');
  const m = s.monsters.find((x) => x.monsterId === selId) ?? s.monsters[0] ?? null;

  if (!m) {
    return (
      <GameFrame title="詳細" snapshot={s} onBack={props.onBack}>
        <div class="g-body">
          <div class="g-panel" style={{ flex: 1 }}>
            モンスターがいません。
          </div>
        </div>
      </GameFrame>
    );
  }

  const career = s.progress.careers[m.monsterId] ?? emptyCareer();
  const cute = cutenessOf(masters.species, m.speciesId);
  const pop = popularity(career, cute);
  const price = salePrice(m, career, masters.species, today);
  const goods = s.progress.goods.find((g) => g.equippedTo === m.monsterId);
  const freeGoods = s.progress.goods.filter((g) => g.equippedTo === null);
  const promoteErr = canPromote(s, m);
  const retireErr = canRetire(s, m);
  const districtIds = allDistrictIds(masters.regions);

  const toggleEquip = async (skillId: number) => {
    if (!skillById(skillId)) return;
    const r = toggleSkillEquip(s, m.monsterId, skillId);
    if (!r.ok) {
      setErr(r.error);
      return;
    }
    await props.onUpdate(r.snapshot, '');
  };

  const doRoster = async (kind: 'promote' | 'retire' | 'sell') => {
    const r = kind === 'promote' ? promoteToActive(s, m.monsterId) : kind === 'retire' ? retireMonster(s, m.monsterId) : sellMonster(s, m.monsterId, masters.species, districtIds);
    setConfirm(null);
    if (!r.ok) {
      setErr(r.error);
      return;
    }
    if (kind === 'sell') setSelId(null);
    await props.onUpdate(r.snapshot, r.message);
  };

  const lookup = pedigreeLookup(s);
  // 父の側と母の側の両方に出てくる祖先（インブリード）
  const crossIds = commonAncestorIds(m, lookup);
  const pregnancy = (s.progress.pregnancies ?? []).find((x) => x.damId === m.monsterId);
  const hasKids = m.lifeStage === 2 || s.monsters.some((x) => x.sireId === m.monsterId || x.damId === m.monsterId);

  return (
    <GameFrame title="詳細・血統" snapshot={s} onBack={props.onBack}>
      <div class="g-body">
        <div class="g-col" style={{ width: '250px' }}>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <h3 style={{ whiteSpace: 'nowrap', letterSpacing: '-0.04em' }}>自牧場のモンスター</h3>
            <MonsterList monsters={s.monsters} selectedId={m.monsterId} onSelect={setSelId} masters={masters} today={today} goods={s.progress.goods} marks={rivalMarks(s.progress)} />
          </div>
        </div>
        <div class="g-col" style={{ flex: 1, minWidth: 0 }}>
          {/* 2026-12-20 ユーザー指示「ごちゃごちゃして見づらい」：上に名前と操作ボタンだけの帯、下はタブで分ける */}
          <div class="g-panel g-detail-head">
            <Portrait monster={m} masters={masters} size={96} />
            <div class="g-detail-id">
              <div style={{ fontSize: '28px' }}>
                {m.name} {sexMark(m.sex)}
                <GoodsTag goodsId={equippedGoodsId(s.progress.goods, m.monsterId)} size={26} withName /> <RivalTag progress={s.progress} id={m.monsterId} />
              </div>
              <div class="g-muted">
                <span class={`g-stage-badge is-${m.lifeStage}`}>{STAGE_LABEL[m.lifeStage]}</span> {speciesName(masters, m.speciesId)}・{attrName(masters, m.attrId)}属性・{ageText(today, m.birthDay)}・第{m.generation}世代
              </div>
              <div class="g-muted">
                体質：{CONSTITUTION_LABEL[m.constitution]}　人気度：{pop}　疲労：{Math.round(m.fatigue)}
                {m.injuryDaysLeft > 0 && <span class="g-warn">　治療中 あと{m.injuryDaysLeft}日</span>}
              </div>
              {pregnancy && <div style={{ color: '#ffe066', fontSize: '20px' }}>出産待ち：{birthDateLabel(pregnancy.dueDay)}に生まれます（父：{pregnancy.sireName}）</div>}
            </div>
            <div class="g-detail-actions">
              {m.lifeStage === 0 && (
                <button type="button" class="g-btn is-primary is-small" disabled={!!promoteErr} title={promoteErr ?? ''} onClick={() => void doRoster('promote')}>
                  現役にする（1歳選抜）
                </button>
              )}
              {m.lifeStage === 1 && (
                <button type="button" class="g-btn is-primary is-small" onClick={() => props.onOpenTournament(m.monsterId)}>
                  この子を大会に登録
                </button>
              )}
              {m.lifeStage !== 2 && (
                <button type="button" class="g-btn is-small" onClick={() => props.onOpenTraining(m.monsterId)}>
                  育成へ
                </button>
              )}
              {m.lifeStage === 1 && (
                <button type="button" class="g-btn is-small" disabled={!!retireErr} title={retireErr ?? '現役を退いて繁殖牧場へ'} onClick={() => setConfirm('retire')}>
                  引退させる
                </button>
              )}
              <button type="button" class="g-btn is-danger is-small" onClick={() => setConfirm('sell')}>
                売却する（{fmtMil(price)}）
              </button>
              {((m.lifeStage === 0 && promoteErr) || (m.lifeStage === 1 && retireErr)) && <span class="g-muted g-detail-note">{m.lifeStage === 0 ? promoteErr : retireErr}</span>}
            </div>
          </div>
          <div class="g-tabs-row">
            <Tabs<Tab>
              tabs={[
                ['status', 'ステータス'],
                ['skills', '技・グッズ'],
                ['career', hasKids ? '成績・産駒' : '成績'],
                ['pedigree', '血統表']
              ]}
              value={tab}
              onChange={setTab}
            />
            {tab === 'pedigree' && crossIds.size > 0 && (
              <span class="g-muted g-ped-legend">
                <b class="g-ped-legend-cross">赤い文字</b>：父の側と母の側の両方に出てくる祖先（インブリード）
              </span>
            )}
            {tab === 'pedigree' && <PedigreeShowToggle value={show} onChange={setShow} />}
          </div>
          {tab === 'status' && (
            <div class="g-detail-tab">
              <div class="g-panel" style={{ flex: 1 }}>
                {/* 2026-12-13 DEC-20261213-12：能力はレーダーチャート（点線は今年の年初の値） */}
                <h3>能力（点線は年初）</h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <RadarChart values={m.currentStats} compare={yearStartStatsOf(s, m)} size={350} color={ATTR_COLOR[m.attrId]} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '24px', flex: 1 }}>
                    {STAT_NAMES.map((n, k) => (
                      <div key={k} style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }} title="能力ランク（S 900〜／A 750〜／B 600〜／C 450〜／D 300〜／E 300未満）">
                        <span style={{ width: '78px', whiteSpace: 'nowrap' }}>{n}</span>
                        <b style={{ width: '22px' }}>{RANK_LABEL[statRank(m.currentStats[k]!)]}</b>
                        <span style={{ width: '42px', textAlign: 'right' }}>{Math.floor(m.currentStats[k]!)}</span>
                        {(() => {
                          const d = Math.floor(m.currentStats[k]!) - Math.floor(yearStartStatsOf(s, m)[k]!);
                          return <span style={{ color: d > 0 ? '#7CFC9A' : d < 0 ? '#ff8a8a' : '#c9d6f2' }} title="今年の年初からの伸び">{d > 0 ? `＋${d}` : d < 0 ? `−${-d}` : '±0'}</span>;
                        })()}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div class="g-panel is-scroll" style={{ width: '330px', flex: 'none' }}>
                <h3>牧場長の鑑定</h3>
                {m.lifeStage === 0 ? (
                  // 幼年：牧場長（立ち絵と「名前（ランク）」）が、その月の項目だけを話す（2026-12-20 ユーザー指示）
                  (() => {
                    const d = currentDirector(s.staff);
                    return (
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px', flex: 'none' }}>
                          <StaffPortrait role={2} name={d?.name ?? '牧場長'} rank={d?.overallRank ?? 0} width={72} hideRank={!d} />
                          <span style={{ fontSize: '20px', color: '#9be59b', maxWidth: '96px', textAlign: 'center', lineHeight: 1.2 }}>{staffPlateName(2, d)}</span>
                        </div>
                        <div style={{ fontSize: '24px', lineHeight: 1.45 }}>
                          {juvenileComment(m, s.staff, dayToCalendarDate(today).month).map((line, i) => (
                            <div key={i}>{line}</div>
                          ))}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div style={{ fontSize: '24px', lineHeight: 1.5 }}>{appraisalText(m, today)}</div>
                )}
              </div>
            </div>
          )}
          {tab === 'skills' && (
            <div class="g-detail-tab">
              <div class="g-panel is-scroll" style={{ flex: 1 }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  技<span class="g-muted">（通常技4つ＋必殺技1つを装備）</span>
                  <button type="button" class="g-btn is-small" style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }} onClick={() => setSkillList(true)}>
                    技・必殺技の一覧
                  </button>
                </h3>
                <div class="g-muted" style={{ marginBottom: '8px' }}>押すと装備する／外す（●が装備中）</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {m.skillIds.map((id) => {
                    const k = skillById(id);
                    if (!k) return null;
                    const on = m.equippedSkillIds.includes(id);
                    return (
                      <button key={id} type="button" title={k.desc} class={`g-btn is-small ${on ? 'is-on' : ''}`} onClick={() => void toggleEquip(id)}>
                        {on ? '● ' : ''}
                        {k.name}
                        {k.ultimate ? '（必殺）' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div class="g-panel" style={{ width: '360px', flex: 'none' }}>
                <h3>グッズ</h3>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {goods && <GoodsIcon goodsId={goods.goodsId} size={48} />}
                  <span>{goods ? `${goodsById(goods.goodsId)?.name}（耐久 ${goods.durability}）` : 'なし'}</span>
                  {goods && (
                    <button type="button" class="g-btn is-small" onClick={() => void props.onUpdate({ ...s, progress: equipGoods(s.progress, goods.uid, null) }, '')}>
                      外す
                    </button>
                  )}
                </div>
                {m.lifeStage === 1 && freeGoods.length > 0 && (
                  <select
                    style={{ height: '40px', marginTop: '10px', width: '100%', fontFamily: 'inherit', fontSize: '20px', borderRadius: '8px' }}
                    value=""
                    onChange={(e) => {
                      const uid = (e.target as HTMLSelectElement).value;
                      if (uid) void props.onUpdate({ ...s, progress: equipGoods(s.progress, uid, m.monsterId) }, '');
                    }}
                  >
                    <option value="">持っているグッズを装備…</option>
                    {freeGoods.map((g) => (
                      <option key={g.uid} value={g.uid}>
                        {goodsById(g.goodsId)?.name}（耐久 {g.durability}）
                      </option>
                    ))}
                  </select>
                )}
                {goods && <div class="g-muted" style={{ marginTop: '8px' }}>{goodsById(goods.goodsId)?.description}</div>}
              </div>
            </div>
          )}
          {tab === 'career' && (
            <div class="g-detail-tab">
              <div class="g-panel is-scroll" style={{ flex: 1 }}>
                <h3>現役の成績</h3>
                <CareerBlock monster={m} career={careerOf(s, m.monsterId)} masters={masters} today={today} place="自牧場" />
              </div>
              {hasKids && (
                <div class="g-panel is-scroll" style={{ flex: 1 }}>
                  <h3>産駒（子）</h3>
                  <OffspringList snapshot={s} masters={masters} parentId={m.monsterId} />
                </div>
              )}
            </div>
          )}
          {tab === 'pedigree' && (
            <div class="g-panel g-ped-view is-fit">
              <section class="g-ped-half is-full">
                <PedigreeHalf rootId={m.sireId} lookup={lookup} masters={masters} withRoot={{ label: '父', side: 'sire' }} labelPrefix="父" crossIds={crossIds} show={show} depth={3} />
              </section>
              <section class="g-ped-half is-full">
                <PedigreeHalf rootId={m.damId} lookup={lookup} masters={masters} withRoot={{ label: '母', side: 'dam' }} labelPrefix="母" crossIds={crossIds} show={show} depth={3} />
              </section>
            </div>
          )}
          {skillList && <SkillListModal onClose={() => setSkillList(false)} attrId={m.attrId} speciesId={m.speciesId} learned={m.skillIds} />}
        </div>
      </div>

      {confirm === 'sell' && (
        <Modal
          title="売却しますか？"
          onClose={() => setConfirm(null)}
          actions={
            <>
              <button type="button" class="g-btn" onClick={() => setConfirm(null)}>
                やめる
              </button>
              <button type="button" class="g-btn is-danger" onClick={() => void doRoster('sell')}>
                {fmtMil(price)} で売却
              </button>
            </>
          }
        >
          <p style={{ textAlign: 'center', lineHeight: 1.6 }}>
            {m.name} は他のトレセンへ移籍します。もう自牧場には戻りません。
            <br />
            記録室のアーカイブに記録が残ります。
          </p>
        </Modal>
      )}
      {confirm === 'retire' && (
        <Modal
          title="引退させますか？"
          onClose={() => setConfirm(null)}
          actions={
            <>
              <button type="button" class="g-btn" onClick={() => setConfirm(null)}>
                やめる
              </button>
              <button type="button" class="g-btn is-primary" onClick={() => void doRoster('retire')}>
                引退させる
              </button>
            </>
          }
        >
          <p style={{ textAlign: 'center', lineHeight: 1.6 }}>
            {m.name} は現役を退き、繁殖牧場に入ります。もう大会には出られません。
            <br />
            満2歳から交配に使えます。
          </p>
        </Modal>
      )}
      {err && <Modal title="できません" onClose={() => setErr(null)}>
        <p style={{ textAlign: 'center' }}>{err}</p>
      </Modal>}
    </GameFrame>
  );
}
