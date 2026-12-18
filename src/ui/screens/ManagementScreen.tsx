import { useState } from 'preact/hooks';
import { activeDirector, activeTrainer, type Snap } from '../../core/game/dayProcessor.ts';
import { emptyCareer, facilityUpgradeCost, hireStaff, salePrice, sponsorDef, upgradeFacility } from '../../core/game/economy.ts';
import { sellMonster } from '../../core/game/roster.ts';
import {
  BREEDING_SLOTS,
  FACILITY_NAMES,
  MEDIA_OFFERS,
  MEDICAL_FAC_MULT,
  MEDICAL_UPKEEP,
  NURSERY_FAC_MULT,
  activeCapacity,
  RANK_LABEL,
  REST_FAC_MULT,
  scoreToRank,
  SPONSORS,
  STAT_NAMES,
  TRAINING_FAC_MULT,
  type FacilityKey
} from '../../core/game/rules.ts';
import { DAYS_PER_MONTH } from '../../core/game/rules.ts';
import type { WorldSnapshot } from '../../core/types/world.ts';
import { GameFrame, Modal, Tabs, fmtMil, STAGE_LABEL } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { StaffPortrait } from '../components/StaffPortrait.tsx';
import { facilityImage, type FacilityKey as S03FacilityKey } from '../layout/s03Layout.ts';

/**
 * S10 経営。施設・スタッフ・収支・スポンサー・メディア・売買のタブ。
 */
type Tab = 'facility' | 'staff' | 'money' | 'sponsor' | 'media' | 'trade';
const FAC_KEYS: FacilityKey[] = ['trainingLv', 'nurseryLv', 'restLv', 'medicalLv', 'breedingSlotLv'];
/** 経営の施設キー → ホーム（S03）の施設画像のキー */
const FAC_IMAGE_KEY: Record<FacilityKey, S03FacilityKey> = { trainingLv: 'training', nurseryLv: 'ranch', restLv: 'rest', medicalLv: 'medical', breedingSlotLv: 'breeding' };

function facilityEffect(key: FacilityKey, lv: number): string {
  const i = lv - 1;
  switch (key) {
    case 'trainingLv':
      return `現役の練習効率 ×${TRAINING_FAC_MULT[i]}`;
    case 'nurseryLv':
      return `現役の枠 ${activeCapacity(lv)}体・幼年の育成効率 ×${NURSERY_FAC_MULT[i]}`;
    case 'restLv':
      return `休養の回復 ×${REST_FAC_MULT[i]}`;
    case 'medicalLv':
      return `治療日数 ×${MEDICAL_FAC_MULT[i]}・維持費 月${MEDICAL_UPKEEP[i]} MIL`;
    case 'breedingSlotLv':
      return `繁殖牧場の枠 ${BREEDING_SLOTS[i]}体`;
  }
}

export function ManagementScreen(props: { snapshot: Snap; masters: AppMasters; onBack: () => void; onUpdate: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const [tab, setTab] = useState<Tab>('facility');
  const [msg, setMsg] = useState<string | null>(null);
  const [sellId, setSellId] = useState<string | null>(null);
  /** 施設のレベルアップ演出（DEC-20261213-04） */
  const [levelUp, setLevelUp] = useState<{ key: FacilityKey; from: number; to: number } | null>(null);
  const trainer = activeTrainer(s.staff);
  const director = activeDirector(s.staff);
  const districtIds = masters.regions.regions.flatMap((r) => r.districts.map((d) => d.id));

  const apply = async (r: { ok: true; value: { snapshot: WorldSnapshot; progress: Snap['progress'] } } | { ok: false; error: string }, okMsg: string) => {
    if (!r.ok) {
      setMsg(r.error);
      return false;
    }
    await props.onUpdate({ ...r.value.snapshot, progress: r.value.progress }, okMsg);
    return true;
  };

  const last30 = s.progress.ledger.filter((l) => today - l.day < DAYS_PER_MONTH);
  const income = last30.filter((l) => l.amount > 0).reduce((a, l) => a + l.amount, 0);
  const expense = last30.filter((l) => l.amount < 0).reduce((a, l) => a + l.amount, 0);

  const sellTarget = s.monsters.find((m) => m.monsterId === sellId) ?? null;

  return (
    <GameFrame title="経営" snapshot={s} onBack={props.onBack}>
      <div class="g-body" style={{ flexDirection: 'column' }}>
        <Tabs<Tab>
          tabs={[
            ['facility', '施設'],
            ['staff', 'スタッフ'],
            ['money', '収支'],
            ['sponsor', 'スポンサー'],
            ['media', 'メディア'],
            ['trade', '売買']
          ]}
          value={tab}
          onChange={setTab}
        />
        <div class="g-panel is-scroll" style={{ flex: 1 }}>
          {tab === 'facility' && (
            <div class="g-card-grid">
              {FAC_KEYS.map((k) => {
                const lv = s.facilities[k];
                const cost = facilityUpgradeCost(s.facilities, k);
                return (
                  <div key={k} class="g-card">
                    <img class="g-fac-thumb" src={facilityImage(FAC_IMAGE_KEY[k], lv)} alt="" />
                    <b>
                      {FACILITY_NAMES[k]} Lv{lv}
                    </b>
                    <span>{facilityEffect(k, lv)}</span>
                    {cost !== null ? (
                      <>
                        <span class="g-muted">次：{facilityEffect(k, lv + 1)}</span>
                        <button type="button" class="g-btn is-primary" disabled={s.meta.playerMil < cost} onClick={() => void apply(upgradeFacility(s, s.progress, k), `${FACILITY_NAMES[k]}を Lv${lv + 1} にしました`).then((ok) => ok && setLevelUp({ key: k, from: lv, to: lv + 1 }))}>
                          Lv{lv + 1} に強化（{fmtMil(cost)}）
                        </button>
                      </>
                    ) : (
                      <span class="g-good">最大レベルです</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'staff' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div class="g-grid2">
                <div class="g-card" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: '12px' }}>
                  {trainer && <StaffPortrait role={1} name={trainer.name} rank={trainer.overallRank} />}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                  <b>トレーナー：{trainer ? `${trainer.name}（総合 ${RANK_LABEL[trainer.overallRank]}）` : 'いません'}</b>
                  {trainer && (
                    <span style={{ lineHeight: 1.7 }}>
                      {STAT_NAMES.map((n, i) => `${n} ${RANK_LABEL[scoreToRank(trainer.coachingScores[i] ?? 0)]}`).join('　')}
                      　技術指導 {RANK_LABEL[scoreToRank(trainer.coachingScores[8] ?? 0)]}
                    </span>
                  )}
                  {trainer && <span class="g-muted">月給 {fmtMil(trainer.monthlySalary)}</span>}
                  </div>
                </div>
                <div class="g-card" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: '12px' }}>
                  {director && <StaffPortrait role={2} name={director.name} rank={director.overallRank} />}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                  <b>牧場長：{director ? `${director.name}（総合 ${RANK_LABEL[director.overallRank]}）` : 'いません'}</b>
                  {director?.directorRanks && <span>基礎育成力 {RANK_LABEL[director.directorRanks[0]]}　鑑定 {RANK_LABEL[director.directorRanks[1]]}　配合助言 {RANK_LABEL[director.directorRanks[2]]}</span>}
                  {director && <span class="g-muted">月給 {fmtMil(director.monthlySalary)}</span>}
                  </div>
                </div>
              </div>
              <h3>採用候補（4週ごとに入れ替わります。採用すると同じ役職の今のスタッフと交代します）</h3>
              <div class="g-card-grid">
                {s.progress.staffMarket.map((c) => (
                  <div key={c.staffId} class="g-card">
                    <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                    <StaffPortrait role={c.role} name={c.name} rank={c.overallRank} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                    <b>
                      {c.role === 1 ? 'トレーナー' : '牧場長'} {c.name}（{RANK_LABEL[c.overallRank]}）
                    </b>
                    {c.role === 1 ? (
                      <span class="g-muted" style={{ lineHeight: 1.6 }}>
                        {STAT_NAMES.map((n, i) => `${n}${RANK_LABEL[scoreToRank(c.coachingScores[i] ?? 0)]}`).join(' ')} 技{RANK_LABEL[scoreToRank(c.coachingScores[8] ?? 0)]}
                      </span>
                    ) : (
                      c.directorRanks && <span class="g-muted">基礎育成力 {RANK_LABEL[c.directorRanks[0]]}</span>
                    )}
                    <span>月給 {fmtMil(c.monthlySalary)}（契約金も同額）</span>
                    </div>
                    </div>
                    <button type="button" class="g-btn is-primary" onClick={() => void apply(hireStaff(s, s.progress, c.staffId), `${c.name} を採用しました`)}>
                      採用する
                    </button>
                  </div>
                ))}
                {s.progress.staffMarket.length === 0 && <span class="g-muted">今は候補がいません</span>}
              </div>
            </div>
          )}

          {tab === 'money' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '20px' }}>
                直近1か月：収入 <span class="g-good">{fmtMil(income)}</span>　支出 <span class="g-warn">{fmtMil(-expense)}</span>　差し引き {fmtMil(income + expense)}
              </div>
              <div class="g-muted">毎月はじめに給与・医療施設の維持費を払い、スポンサー収入が入ります。</div>
              <table class="g-table">
                <thead>
                  <tr>
                    <th>日</th>
                    <th>内容</th>
                    <th>金額</th>
                  </tr>
                </thead>
                <tbody>
                  {[...s.progress.ledger].reverse().slice(0, 80).map((l, i) => (
                    <tr key={i}>
                      <td>
                        {Math.floor(l.day / 350) + 1}年{Math.floor((l.day % 350) / 7) + 1}週
                      </td>
                      <td>{l.label}</td>
                      <td class={l.amount >= 0 ? 'g-good' : 'g-warn'}>
                        {l.amount >= 0 ? '+' : ''}
                        {l.amount.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'sponsor' && (
            <div class="g-grid2">
              {SPONSORS.map((def) => {
                const c = s.progress.sponsors.find((x) => x.tier === def.tier);
                return (
                  <div key={def.tier} class="g-card">
                    <b>
                      {def.name}（月 {fmtMil(def.monthly)}）
                    </b>
                    <span>条件：{def.condition}（直近1年）</span>
                    {c ? <span class="g-good">契約中（あと{c.endDay - today}日）</span> : <span class="g-muted">未契約：条件を満たすと次の月はじめに契約します</span>}
                  </div>
                );
              })}
              <div class="g-muted">契約は1年ごと。満了時に直近1年の実績で更新するかが決まります。（{sponsorDef('local').name}など4社まで）</div>
            </div>
          )}

          {tab === 'media' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div class="g-muted">人気度が上がると、テレビやCMの出演依頼が来ます。受けると、次に進めた週の最初の日（大会の日以外）に1日出演します（疲労＋5）。</div>
              {s.progress.mediaOffers.length === 0 && <div>今は依頼がありません。</div>}
              {s.progress.mediaOffers.map((o) => {
                const def = MEDIA_OFFERS.find((d) => d.id === o.mediaId)!;
                const m = s.monsters.find((x) => x.monsterId === o.monsterId);
                const accepted = s.progress.plans[o.monsterId]?.kind === 'media' && s.progress.plans[o.monsterId]?.mediaId === o.id;
                return (
                  <div key={o.id} class="g-card" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span>
                      <b>{def.name}</b>　{m?.name}　報酬 {fmtMil(def.reward)}　<span class="g-muted">期限まであと{o.expiresDay - today}日</span>
                    </span>
                    <span style={{ display: 'flex', gap: '8px' }}>
                      {accepted ? (
                        <span class="g-good">受けました（次の行動で出演）</span>
                      ) : (
                        <button type="button" class="g-btn is-primary" onClick={() => void props.onUpdate({ ...s, progress: { ...s.progress, plans: { ...s.progress.plans, [o.monsterId]: { kind: 'media', mediaId: o.id } } } }, `${def.name}を受けました`)}>
                          受ける
                        </button>
                      )}
                      <button type="button" class="g-btn" onClick={() => void props.onUpdate({ ...s, progress: { ...s.progress, mediaOffers: s.progress.mediaOffers.filter((x) => x.id !== o.id) } }, '依頼を断りました')}>
                        断る
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'trade' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div class="g-muted">売却したモンスターは他のトレセンへ移籍します（記録室に記録が残ります）。オークション・購入は準備中です。</div>
              <table class="g-table">
                <thead>
                  <tr>
                    <th>名前</th>
                    <th>状態</th>
                    <th>売却額</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {s.monsters.map((m) => (
                    <tr key={m.monsterId}>
                      <td>{m.name}</td>
                      <td>{STAGE_LABEL[m.lifeStage]}</td>
                      <td>{fmtMil(salePrice(m, s.progress.careers[m.monsterId] ?? emptyCareer(), masters.species, today))}</td>
                      <td>
                        <button type="button" class="g-btn is-small is-danger" onClick={() => setSellId(m.monsterId)}>
                          売却
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      {msg && (
        <Modal title="お知らせ" onClose={() => setMsg(null)}>
          <p style={{ textAlign: 'center' }}>{msg}</p>
        </Modal>
      )}
      {sellTarget && (
        <Modal
          title="売却しますか？"
          onClose={() => setSellId(null)}
          actions={
            <>
              <button type="button" class="g-btn" onClick={() => setSellId(null)}>
                やめる
              </button>
              <button
                type="button"
                class="g-btn is-danger"
                onClick={() => {
                  const r = sellMonster(s, sellTarget.monsterId, masters.species, districtIds);
                  setSellId(null);
                  if (r.ok) void props.onUpdate(r.snapshot, r.message);
                  else setMsg(r.error);
                }}
              >
                売却する
              </button>
            </>
          }
        >
          <p style={{ textAlign: 'center' }}>{sellTarget.name} を {fmtMil(salePrice(sellTarget, s.progress.careers[sellTarget.monsterId], masters.species, today))} で売却します。</p>
        </Modal>
      )}
      {levelUp && (
        <div class="g-levelup" onClick={() => setLevelUp(null)}>
          <div class="g-splash-rays" />
          <div class="g-levelup-box" onClick={(e) => e.stopPropagation()}>
            <div class="g-levelup-title">{FACILITY_NAMES[levelUp.key]}がレベルアップ！</div>
            <div class="g-levelup-imgs">
              <figure class="is-before">
                <img src={facilityImage(FAC_IMAGE_KEY[levelUp.key], levelUp.from)} alt="" />
                <figcaption>Lv{levelUp.from}</figcaption>
              </figure>
              <div class="g-levelup-arrow">▶</div>
              <figure class="is-after">
                <img src={facilityImage(FAC_IMAGE_KEY[levelUp.key], levelUp.to)} alt="" />
                <figcaption>Lv{levelUp.to}</figcaption>
              </figure>
            </div>
            <div class="g-levelup-effect">
              <span class="g-muted">{facilityEffect(levelUp.key, levelUp.from)}</span>
              <span>▼</span>
              <b>{facilityEffect(levelUp.key, levelUp.to)}</b>
            </div>
            <button type="button" class="g-btn is-primary is-big" onClick={() => setLevelUp(null)}>
              OK
            </button>
          </div>
        </div>
      )}
    </GameFrame>
  );
}
