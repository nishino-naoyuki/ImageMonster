import { useMemo, useState } from 'preact/hooks';
import { damOptions, defaultSireKey, executeBreeding, juvenileSlotsUsed, pedigreeLookup, previewPair, sireOptions, type SireOption } from '../../app/breeding.ts';
import { birthDateLabel, breedingSeasonNote } from '../../core/game/breedingCycle.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import type { BreedingMasters } from '../../core/genetics/breedingService.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { JUVENILE_MAX, STAT_NAMES } from '../../core/game/rules.ts';
import { emptyCareer } from '../../core/game/economy.ts';
import { build5GenAncestorSlots } from '../../core/genetics/pedigreeService.ts';
import { districtName } from '../../core/game/tournamentDay.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import { Bar, GameFrame, Modal, Portrait, ageText, attrName, fmtMil, sexMark, speciesName } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';

/**
 * S09 交配。父（自牧場の繁殖オス／他牧場の繁殖オス）と母（自牧場の繁殖メス）を選び、
 * ニックス・インブリード・体質の傾向・配合料を見てから配合する。
 * 種付けは4月第1週〜5月最終週だけ。子は翌年の3月最終週に生まれて幼年枠に入る（DEC-20261212-36・37）。
 */
const NICKS_LABEL: Record<string, string> = { double: '◎ 抜群の相性', single: '○ 良い相性', none: '― ふつう', reverse: '△ 相性が悪い' };

export function BreedingScreen(props: { snapshot: Snap; masters: AppMasters; onBack: () => void; onUpdate: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const bm: BreedingMasters = masters;
  const sires = useMemo(() => sireOptions(s, bm, (id) => districtName(masters.regions, id)), [s]);
  const dams = damOptions(s);
  const [sireKey, setSireKey] = useState<string | null>(() => defaultSireKey(sires, s.meta.playerMil));
  const [damId, setDamId] = useState<string | null>(dams.find((x) => !x.note)?.monster.monsterId ?? dams[0]?.monster.monsterId ?? null);
  const [childName, setChildName] = useState('');
  const [msg, setMsg] = useState<{ title: string; text: string } | null>(null);
  /** 父母を並べて見る画面 */
  const [showParents, setShowParents] = useState(false);
  const sire: SireOption | undefined = sires.find((x) => x.key === sireKey);
  const dam: MonsterEntity | undefined = dams.find((x) => x.monster.monsterId === damId)?.monster;
  const juveniles = juvenileSlotsUsed(s);
  const seasonNote = breedingSeasonNote(today);
  const pregnancies = s.progress.pregnancies ?? [];
  const preview = useMemo(() => (sire && dam ? previewPair(s, sire, dam, bm) : null), [sire?.key, dam?.monsterId, s]);

  const advice = (() => {
    if (!preview) return '父と母を選んでください。';
    if (!preview.canBreed) return preview.restrictionErrors.join('／');
    const parts: string[] = [];
    if (preview.nicks.category === 'double' || preview.nicks.category === 'single') parts.push('血統の相性が良く、能力の伸びが期待できます。');
    if (preview.nicks.category === 'reverse') parts.push('血統の相性があまり良くありません。');
    if (preview.inbreeding.crosses.length > 0) parts.push('近い血が重なっています。体質が弱くなるおそれがあります。');
    if (parts.length === 0) parts.push('ふつうの組み合わせです。');
    return parts.join('');
  })();

  const doBreed = async () => {
    if (!sire || !dam) return;
    const r = executeBreeding(s, sire, dam, bm, childName, Date.now());
    if (!r.ok) {
      setMsg({ title: '配合できません', text: r.error });
      return;
    }
    setChildName('');
    await props.onUpdate(r.snapshot, r.message);
    setMsg({ title: '種付けしました！', text: `${dam.name} に ${sire.monster.name} を種付けしました。子は ${birthDateLabel(r.dueDay)} に生まれ、幼年枠に入ります。` });
  };

  const cell = (m: MonsterEntity | undefined, label: string, extra?: string | null) => (
    <div class="g-panel is-clickable" style={{ flex: 1, display: 'flex', gap: '10px', alignItems: 'center' }} onClick={() => m && setShowParents(true)} title="クリックで父と母をくわしく見る">
      {m ? <Portrait monster={m} masters={masters} size={110} /> : <div style={{ width: '110px', height: '110px' }} />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span class="g-muted">{label}</span>
        <span style={{ fontSize: '20px' }}>{m ? `${m.name} ${sexMark(m.sex)}` : '未選択'}</span>
        {m && (
          <span class="g-muted">
            {speciesName(masters, m.speciesId)}・{ageText(today, m.birthDay)}・体質 {CONSTITUTION_LABEL[m.constitution]}
          </span>
        )}
        {extra && <span class="g-muted">{extra}</span>}
      </div>
    </div>
  );

  return (
    <GameFrame title="交配" subtitle={`${seasonNote ? '種付け期間外' : '種付け期間中（5月最終週まで）'}・幼年枠 ${juveniles} / ${JUVENILE_MAX}（出産待ちを含む）`} snapshot={s} onBack={props.onBack}>
      <div class="g-body">
        <div class="g-col" style={{ flex: 1 }}>
          <div style={{ display: 'flex', gap: '12px' }}>
            {cell(sire?.monster, '父（♂）', sire ? (sire.external ? `${sire.location}の牧場・配合料 ${fmtMil(sire.fee)}` : '自牧場・配合料なし') : null)}
            {cell(dam, '母（♀）')}
          </div>
          <button type="button" class="g-btn" disabled={!sire && !dam} onClick={() => setShowParents(true)}>
            父と母をくわしく見る（成績・血統）
          </button>
          <div class="g-panel" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '15px' }}>
            <div>
              <h3>ニックス（血統の相性）</h3>
              {preview ? NICKS_LABEL[preview.nicks.category] ?? '―' : '―'}
            </div>
            <div>
              <h3>インブリード（近い血の重なり）</h3>
              {preview ? (preview.inbreeding.crosses.length > 0 ? `あり（${preview.inbreeding.crosses.length}件）` : 'なし') : '―'}
            </div>
            <div>
              <h3>体質の傾向</h3>
              {preview
                ? preview.constitutionProbsPct
                    .map((p, i) => ({ p, i }))
                    .filter((x) => x.p >= 5)
                    .map((x) => `${CONSTITUTION_LABEL[x.i as 0 | 1 | 2 | 3 | 4]} ${Math.round(x.p)}%`)
                    .join('　')
                : '―'}
            </div>
            <div>
              <h3>生まれそうな種族</h3>
              {preview ? preview.speciesInheritanceProbs.slice(0, 3).map((x) => `${x.speciesName} ${Math.round(x.probPct)}%`).join('　') : '―'}
            </div>
          </div>
          <div class="g-panel">
            <h3>牧場長のアドバイス</h3>
            <div style={{ fontSize: '15px', lineHeight: 1.6 }}>{advice}</div>
            {seasonNote && <div class="g-warn" style={{ fontSize: '15px', marginTop: '4px' }}>{seasonNote}</div>}
            {sire && sire.fee > s.meta.playerMil && (
              <div class="g-warn" style={{ fontSize: '15px', marginTop: '4px' }}>お金が足りません（配合料 {fmtMil(sire.fee)}・所持金 {fmtMil(s.meta.playerMil)}）</div>
            )}
            {pregnancies.length > 0 && (
              <div style={{ fontSize: '14px', marginTop: '6px' }}>
                {pregnancies.map((p) => (
                  <div key={p.damId}>
                    出産待ち：{p.damName} × {p.sireName} → {birthDateLabel(p.dueDay)}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <input
              type="text"
              maxLength={10}
              placeholder="子の名前（空なら種族名）"
              value={childName}
              onInput={(e) => setChildName((e.target as HTMLInputElement).value)}
              style={{ flex: 1, height: '48px', fontSize: '17px', fontFamily: 'inherit', borderRadius: '12px', padding: '0 12px' }}
            />
            <button
              type="button"
              class="g-btn is-primary is-big"
              disabled={!!seasonNote || !preview?.canBreed || !!sire?.note || dams.find((x) => x.monster.monsterId === damId)?.note != null || juveniles >= JUVENILE_MAX}
              onClick={() => void doBreed()}
            >
              種付けする{sire && sire.fee > 0 ? `（${fmtMil(sire.fee)}）` : ''}
            </button>
          </div>
        </div>
        <div class="g-col" style={{ width: '360px' }}>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <h3>母の候補（自牧場の繁殖メス）</h3>
            {dams.length === 0 && <div class="g-muted">繁殖牧場にメスがいません（現役を引退させると入ります）</div>}
            {dams.map((x) => (
              <button key={x.monster.monsterId} type="button" class={`g-monster-item ${damId === x.monster.monsterId ? 'is-active' : ''}`} style={{ width: '100%', marginBottom: '6px' }} onClick={() => setDamId(x.monster.monsterId)}>
                {x.monster.name} ♀ <span class="g-muted">{x.note ?? '配合できます'}</span>
              </button>
            ))}
            <h3 style={{ marginTop: '10px' }}>父の候補</h3>
            {sires.map((x) => (
              <button key={x.key} type="button" class={`g-monster-item ${sireKey === x.key ? 'is-active' : ''}`} style={{ width: '100%', marginBottom: '6px', justifyContent: 'space-between' }} onClick={() => setSireKey(x.key)}>
                <span>
                  {x.monster.name} ♂ <span class="g-muted">{speciesName(masters, x.monster.speciesId)}</span>
                  <br />
                  <span class="g-muted">{x.external ? `${x.location}・評価${x.feeRank}` : `自牧場${x.note ? `・${x.note}` : ''}`}</span>
                </span>
                <span>{x.fee > 0 ? fmtMil(x.fee) : '無料'}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      {showParents && (
        <Modal title="父と母" wide onClose={() => setShowParents(false)} actions={<button type="button" class="g-btn is-primary" onClick={() => setShowParents(false)}>閉じる</button>}>
          <div style={{ display: 'flex', gap: '16px' }}>
            <ParentCard snapshot={s} masters={masters} label="父（♂）" monster={sire?.monster} external={!!sire?.external} place={sire ? (sire.external ? `${sire.location}の牧場・配合料 ${fmtMil(sire.fee)}` : '自牧場') : ''} />
            <ParentCard snapshot={s} masters={masters} label="母（♀）" monster={dam} external={false} place="自牧場" />
          </div>
        </Modal>
      )}
      {msg && (
        <Modal title={msg.title} onClose={() => setMsg(null)}>
          <p style={{ textAlign: 'center', lineHeight: 1.6 }}>{msg.text}</p>
        </Modal>
      )}
    </GameFrame>
  );
}

/** 父母の詳細カード。他牧場の種牡も能力を見られる（DEC-20261212-35） */
function ParentCard(props: { snapshot: Snap; masters: AppMasters; label: string; monster: MonsterEntity | undefined; external: boolean; place: string }) {
  const { snapshot: s, masters, monster: m } = props;
  const today = s.meta.currentDay;
  if (!m) {
    return (
      <div class="g-panel g-parent-card">
        <span class="g-muted">{props.label}</span>
        <div style={{ fontSize: '18px' }}>未選択</div>
      </div>
    );
  }
  const cpu = props.external ? s.progress.cpu.find((c) => c.id === m.monsterId) : undefined;
  const career = props.external ? null : (s.progress.careers[m.monsterId] ?? emptyCareer());
  const matches = career?.matches ?? cpu?.matches ?? 0;
  const wins = career?.wins ?? cpu?.wins ?? 0;
  const titles = career?.titles ?? cpu?.titles ?? [];
  const slots = build5GenAncestorSlots(m.sireId, m.damId, pedigreeLookup(s));
  const gen = (g: number) => slots.filter((x) => x.generation === g).sort((a, b) => a.slotIndex - b.slotIndex);
  return (
    <div class="g-panel g-parent-card">
      <span class="g-muted">{props.label}</span>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
        <Portrait monster={m} masters={masters} size={170} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '14px' }}>
          <b style={{ fontSize: '22px' }}>
            {m.name} {sexMark(m.sex)}
          </b>
          <span>
            {speciesName(masters, m.speciesId)}・{attrName(masters, m.attrId)}属性
          </span>
          <span>{ageText(today, m.birthDay)}・体質 {CONSTITUTION_LABEL[m.constitution]}</span>
          <span class="g-muted">{props.place}</span>
        </div>
      </div>
      <div style={{ fontSize: '14px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
        <span>
          現役時代：{matches}戦{wins}勝（勝率 {matches > 0 ? Math.round((wins / matches) * 100) : 0}%）
        </span>
        {career?.best && <span>最高成績：{career.best}</span>}
        <span>タイトル：{titles.length > 0 ? titles.slice(-4).join('／') : 'なし'}</span>
      </div>
      <div>
        {STAT_NAMES.map((n, k) => (
          <div key={k} class="g-stat-row">
            <span>{n}</span>
            <Bar value={m.currentStats[k]!} max={999} />
            <span style={{ textAlign: 'right' }}>{Math.floor(m.currentStats[k]!)}</span>
          </div>
        ))}
      </div>
      <div class="g-parent-ped">
        <div>
          {gen(1).map((x) => (
            <div key={x.slotIndex} class={x.pathLabel.endsWith('父') ? 'is-sire' : 'is-dam'}>
              <span class="g-muted">{x.pathLabel}</span> {x.entry?.name ?? '不明'}
            </div>
          ))}
        </div>
        <div>
          {gen(2).map((x) => (
            <div key={x.slotIndex} class={x.pathLabel.endsWith('父') ? 'is-sire' : 'is-dam'}>
              <span class="g-muted">{x.pathLabel}</span> {x.entry?.name ?? '不明'}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
