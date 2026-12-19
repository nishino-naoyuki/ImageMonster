import { RivalTag, rivalMarks } from '../components/RivalUi.tsx';
import { useState } from 'preact/hooks';
import { pedigreeLookup } from '../../app/breeding.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import { build5GenAncestorSlots } from '../../core/genetics/pedigreeService.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { cutenessOf, emptyCareer, equipGoods, popularity, salePrice } from '../../core/game/economy.ts';
import { goodsById } from '../../core/game/goods.ts';
import { birthDateLabel } from '../../core/game/breedingCycle.ts';
import { canPromote, canRetire, promoteToActive, retireMonster, sellMonster } from '../../core/game/roster.ts';
import { RANK_LABEL, STAT_NAMES, statRank } from '../../core/game/rules.ts';
import { skillById } from '../../core/game/skills.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import { GameFrame, GoodsIcon, GoodsTag, equippedGoodsId, Modal, MonsterList, Portrait, STAGE_LABEL, Tabs, ageText, attrName, fmtMil, sexMark, speciesName, yearStartStatsOf } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { SkillListModal } from '../components/SkillListModal.tsx';
import { ATTR_COLOR, RadarChart } from '../components/RadarChart.tsx';

/**
 * S06 詳細・血統。ステータス（能力・技の装備・グッズ・人気度・成績）と5代血統。
 * 「現役にする」（1歳選抜）・「引退させる」（繁殖牧場へ）・「売却」もここから。
 * 潜在能力・成長型・寿命などの内部値は出さない（鑑定コメントでぼかして伝える）。
 */
type Tab = 'status' | 'pedigree';

function appraisal(m: MonsterEntity, today: number): string {
  const reach = m.currentStats.reduce((a, c, i) => a + c / Math.max(1, m.potentialStats[i]!), 0) / 8;
  const age = today - m.birthDay;
  if (m.lifeStage === 2) return '繁殖牧場でのんびり過ごしています。良い子を残してくれそうです。';
  if (reach < 0.45) return age < 350 ? 'まだまだこれから。大きく伸びる余地がありそうです。' : '伸びしろはたっぷり。じっくり鍛えましょう。';
  if (reach < 0.75) return '順調に育っています。まだ伸びそうです。';
  if (reach < 0.92) return 'かなり仕上がってきました。';
  return 'ほぼ完成形です。ここからは調子の維持が大事です。';
}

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
  const districtIds = masters.regions.regions.flatMap((r) => r.districts.map((d) => d.id));

  const toggleEquip = async (skillId: number) => {
    const def = skillById(skillId);
    if (!def) return;
    const eq = m.equippedSkillIds.includes(skillId)
      ? m.equippedSkillIds.filter((x) => x !== skillId)
      : (() => {
          const normals = m.equippedSkillIds.filter((x) => !skillById(x)?.ultimate);
          const ult = m.equippedSkillIds.filter((x) => skillById(x)?.ultimate);
          if (def.ultimate) return [...normals, skillId];
          if (normals.length >= 4) return null;
          return [...normals, skillId, ...ult];
        })();
    if (!eq) {
      setErr('通常技は4つまで装備できます。先にどれかを外してください');
      return;
    }
    await props.onUpdate({ ...s, monsters: s.monsters.map((x) => (x.monsterId === m.monsterId ? { ...x, equippedSkillIds: eq } : x)) }, '');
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

  const slots = tab === 'pedigree' ? build5GenAncestorSlots(m.sireId, m.damId, pedigreeLookup(s)) : [];

  return (
    <GameFrame title="詳細・血統" snapshot={s} onBack={props.onBack}>
      <div class="g-body">
        <div class="g-col" style={{ width: '250px' }}>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <h3>自牧場のモンスター</h3>
            <MonsterList monsters={s.monsters} selectedId={m.monsterId} onSelect={setSelId} masters={masters} today={today} goods={s.progress.goods} marks={rivalMarks(s.progress)} />
          </div>
        </div>
        <div class="g-col" style={{ flex: 1 }}>
          <Tabs<Tab>
            tabs={[
              ['status', 'ステータス'],
              ['pedigree', '5代血統']
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'status' ? (
            <div style={{ display: 'flex', gap: '12px', flex: 1, minHeight: 0 }}>
              <div class="g-col" style={{ width: '330px', overflowY: 'auto' }}>
                <div class="g-panel" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                  <Portrait monster={m} masters={masters} size={110} />
                  <div style={{ fontSize: '22px' }}>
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
                  {(() => {
                    const p = (s.progress.pregnancies ?? []).find((x) => x.damId === m.monsterId);
                    return p ? <div style={{ color: '#ffe066' }}>出産待ち：{birthDateLabel(p.dueDay)}に生まれます（父：{p.sireName}）</div> : null;
                  })()}
                </div>
                <div class="g-panel">
                  <h3>牧場長の鑑定</h3>
                  <div style={{ fontSize: '17px', lineHeight: 1.6 }}>{appraisal(m, today)}</div>
                </div>
                <div class="g-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {m.lifeStage === 0 && (
                    <button type="button" class="g-btn is-primary" disabled={!!promoteErr} title={promoteErr ?? ''} onClick={() => void doRoster('promote')}>
                      現役にする（1歳選抜）
                    </button>
                  )}
                  {m.lifeStage === 0 && promoteErr && <span class="g-muted">{promoteErr}</span>}
                  {m.lifeStage === 1 && (
                    <button type="button" class="g-btn is-primary" onClick={() => props.onOpenTournament(m.monsterId)}>
                      この子を大会に登録
                    </button>
                  )}
                  {m.lifeStage !== 2 && (
                    <button type="button" class="g-btn" onClick={() => props.onOpenTraining(m.monsterId)}>
                      育成へ
                    </button>
                  )}
                  {m.lifeStage === 1 && (
                    <button type="button" class="g-btn" disabled={!!retireErr} title={retireErr ?? ''} onClick={() => setConfirm('retire')}>
                      引退させる（繁殖牧場へ）
                    </button>
                  )}
                  {m.lifeStage === 1 && retireErr && <span class="g-muted">{retireErr}</span>}
                  <button type="button" class="g-btn is-danger" onClick={() => setConfirm('sell')}>
                    売却する（{fmtMil(price)}）
                  </button>
                </div>
              </div>
              <div class="g-col" style={{ flex: 1 }}>
                <div class="g-panel">
                  {/* 2026-12-13 DEC-20261213-12：能力はレーダーチャート（点線は今年の年初の値） */}
                  <h3>能力（点線は年初）</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <RadarChart values={m.currentStats} compare={yearStartStatsOf(s, m)} size={320} color={ATTR_COLOR[m.attrId]} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '22px', flex: 1 }}>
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
                <div class="g-panel is-scroll" style={{ flex: 1 }}>
                  <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    技（通常技4つ＋必殺技1つを装備）
                    <button type="button" class="g-btn is-small" onClick={() => setSkillList(true)}>
                      技・必殺技の一覧
                    </button>
                  </h3>
                  {skillList && <SkillListModal onClose={() => setSkillList(false)} attrId={m.attrId} learned={m.skillIds} />}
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
                  <h3 style={{ marginTop: '10px' }}>グッズ</h3>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {goods && <GoodsIcon goodsId={goods.goodsId} size={36} />}
                    <span>{goods ? `${goodsById(goods.goodsId)?.name}（耐久 ${goods.durability}）` : 'なし'}</span>
                    {goods && (
                      <button type="button" class="g-btn is-small" onClick={() => void props.onUpdate({ ...s, progress: equipGoods(s.progress, goods.uid, null) }, '')}>
                        外す
                      </button>
                    )}
                    {m.lifeStage === 1 && freeGoods.length > 0 && (
                      <select
                        style={{ height: '32px', fontFamily: 'inherit', borderRadius: '8px' }}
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
                  </div>
                  <h3 style={{ marginTop: '10px' }}>成績</h3>
                  <div style={{ fontSize: '17px', lineHeight: 1.6 }}>
                    {career.matches}戦{career.wins}勝　獲得賞金 {fmtMil(m.totalPrizeMil)}
                    <br />
                    最高成績：{career.best ?? 'まだ大会に出ていません'}
                    {career.titles.length > 0 && (
                      <>
                        <br />
                        タイトル：{career.titles.slice(-4).join('／')}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div class="g-panel is-scroll" style={{ flex: 1 }}>
              <div class="g-pedigree">
                {[1, 2, 3, 4, 5].map((gen) => (
                  <div key={gen} class="g-ped-col">
                    {slots
                      .filter((x) => x.generation === gen)
                      .sort((a, b) => a.slotIndex - b.slotIndex)
                      .map((x) => (
                        <div key={x.slotIndex} class={`g-ped-cell ${x.pathLabel.endsWith('父') ? 'is-sire' : 'is-dam'}`} title={x.pathLabel}>
                          {gen <= 4 && <span class="g-muted">{x.pathLabel}</span>}
                          <b>{x.entry?.name ?? '不明'}</b>
                          {gen <= 3 && x.entry && <span class="g-muted">{speciesName(masters, x.entry.speciesId)}</span>}
                        </div>
                      ))}
                  </div>
                ))}
              </div>
            </div>
          )}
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
