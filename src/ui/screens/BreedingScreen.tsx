import { AMULET_GRADES, AMULET_LABEL, AMULET_NAME, AMULET_POT_RATE, amuletStock, type AmuletGrade } from '../../core/game/rival.ts';
import { AmuletIcon } from '../components/RivalUi.tsx';
import { useMemo, useRef, useState } from 'preact/hooks';
import { damOptions, defaultSireKey, executeBreeding, juvenileSlotsUsed, pedigreeLookup, previewPair, sireOptions, type SireOption } from '../../app/breeding.ts';
import { birthDateLabel, breedingSeasonNote } from '../../core/game/breedingCycle.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import type { BreedingMasters } from '../../core/genetics/breedingService.ts';
import { activeDirector, type Snap } from '../../core/game/dayProcessor.ts';
import { isTutorialActive } from '../../core/game/tutorial.ts';
import { StaffTalk } from '../components/StaffTalk.tsx';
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
  /** 母に持たせるお守り（docs/design/27 §5） */
  const [amulet, setAmulet] = useState<AmuletGrade | null>(null);
  const stock = amuletStock(s.progress);
  /** 種付けボタンを押したあと、牧場長が画面下の帯で話す（確認 → 結果。2026-12-18 ユーザー指示、DEC-20261218-15） */
  const [breedTalk, setBreedTalk] = useState<{ mode: 'confirm' } | { mode: 'done' | 'error'; lines: string[] } | null>(null);
  /** 父母を並べて見る画面 */
  const [showParents, setShowParents] = useState(false);
  /** 牧場長のアドバイス（画面下の帯、2026-12-18）。開いたときに出す。チュートリアルの案内中は案内を優先して閉じておく */
  const [adviceOpen, setAdviceOpen] = useState(() => !isTutorialActive(s.progress.tutorial));
  const director = activeDirector(s.staff);
  const sire: SireOption | undefined = sires.find((x) => x.key === sireKey);
  const dam: MonsterEntity | undefined = dams.find((x) => x.monster.monsterId === damId)?.monster;
  const juveniles = juvenileSlotsUsed(s);
  const seasonNote = breedingSeasonNote(today);
  const pregnancies = s.progress.pregnancies ?? [];
  const preview = useMemo(() => (sire && dam ? previewPair(s, sire, dam, bm) : null), [sire?.key, dam?.monsterId, s]);

  /** 牧場長のアドバイス（帯に1行ずつ出す） */
  const advice: string[] = (() => {
    if (!preview) return ['父と母を選んでください。組み合わせの相性を見てみましょう。'];
    if (!preview.canBreed) return preview.restrictionErrors;
    const lines: string[] = [];
    const nicks = preview.nicks.category;
    lines.push(
      nicks === 'double'
        ? '血統の相性は抜群です！ 能力の伸びがかなり期待できますよ。'
        : nicks === 'single'
          ? '血統の相性が良いですね。能力の伸びが期待できます。'
          : nicks === 'reverse'
            ? 'うーん、血統の相性はあまり良くないですね。'
            : '血統の相性はふつうです。'
    );
    const crosses = preview.inbreeding.crosses.length;
    lines.push(crosses > 0 ? `近い血が${crosses}か所で重なっています。体質が弱くなるおそれがあります。` : '近い血の重なりはありません。安心して付けられます。');
    const top = preview.speciesInheritanceProbs[0];
    if (top) lines.push(`生まれそうなのは ${top.speciesName}（${Math.round(top.probPct)}%）あたりでしょう。`);
    if (sire) lines.push(sire.fee > 0 ? `配合料は ${fmtMil(sire.fee)} かかります。` : '自牧場の父なので、配合料はかかりません。');
    return lines;
  })();

  const breeding = useRef(false);
  const doBreed = async () => {
    if (!sire || !dam || breeding.current) return;
    breeding.current = true;
    try {
      await breedNow(sire, dam);
    } finally {
      breeding.current = false;
    }
  };
  const breedNow = async (sire: SireOption, dam: MonsterEntity) => {
    const r = executeBreeding(s, sire, dam, bm, childName, Date.now(), amulet && stock[amulet] > 0 ? amulet : null);
    if (!r.ok) {
      setBreedTalk({ mode: 'error', lines: ['すみません、この組み合わせでは種付けできません。', r.error] });
      return;
    }
    setChildName('');
    setAmulet(null);
    await props.onUpdate(r.snapshot, r.message);
    setBreedTalk({
      mode: 'done',
      lines: [`${dam.name} に ${sire.monster.name} を種付けしました！`, `子は ${birthDateLabel(r.dueDay)} に生まれて、幼年枠に入ります。`, '元気な子が生まれるといいですね。']
    });
  };

  /** 種付けの前に牧場長が確かめる言葉 */
  const confirmLines: string[] = (() => {
    if (!sire || !dam) return [];
    const lines = [`${dam.name} に ${sire.monster.name} を種付けしますね。`];
    const top = preview?.speciesInheritanceProbs[0];
    if (top) lines.push(`生まれそうなのは ${top.speciesName}（${Math.round(top.probPct)}%）あたりです。`);
    if (amulet) lines.push(`${dam.name} に ${AMULET_NAME[amulet]} を持たせます（生まれる子の潜在能力 +${Math.round(AMULET_POT_RATE[amulet] * 100)}%）。`);
    lines.push(sire.fee > 0 ? `配合料 ${fmtMil(sire.fee)} がかかります。よろしいですか？` : '自牧場の父なので配合料はかかりません。よろしいですか？');
    return lines;
  })();

  const cell = (m: MonsterEntity | undefined, label: string, extra?: string | null) => (
    <div class="g-panel is-clickable" style={{ flex: 1, display: 'flex', gap: '10px', alignItems: 'center' }} onClick={() => m && setShowParents(true)} title="クリックで父と母をくわしく見る">
      {m ? <Portrait monster={m} masters={masters} size={110} /> : <div style={{ width: '110px', height: '110px' }} />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span class="g-muted">{label}</span>
        <span style={{ fontSize: '22px' }}>{m ? `${m.name} ${sexMark(m.sex)}` : '未選択'}</span>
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
          <div class="g-panel" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '18px' }}>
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
          <div class="g-panel" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '20px' }}>
              {seasonNote && <div class="g-warn">{seasonNote}</div>}
              {sire && sire.fee > s.meta.playerMil && <div class="g-warn">お金が足りません（配合料 {fmtMil(sire.fee)}・所持金 {fmtMil(s.meta.playerMil)}）</div>}
              {pregnancies.map((p) => (
                <div key={p.damId}>
                  出産待ち：{p.damName} × {p.sireName} → {birthDateLabel(p.dueDay)}
                </div>
              ))}
              {!seasonNote && !(sire && sire.fee > s.meta.playerMil) && pregnancies.length === 0 && <div class="g-muted">組み合わせを選ぶと、牧場長が相性を教えてくれます。</div>}
            </div>
            <button type="button" class="g-btn" onClick={() => setAdviceOpen(true)}>
              牧場長のアドバイス
            </button>
          </div>
          {AMULET_GRADES.some((g) => stock[g] > 0) && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span class="g-muted">母に持たせるお守り</span>
              <button type="button" class={`g-btn is-small ${amulet === null ? 'is-on' : ''}`} onClick={() => setAmulet(null)}>
                持たせない
              </button>
              {AMULET_GRADES.filter((g) => stock[g] > 0).map((g) => (
                <button key={g} type="button" class={`g-btn is-small ${amulet === g ? 'is-on' : ''}`} onClick={() => setAmulet(g)} title={`生まれる子の潜在能力 +${Math.round(AMULET_POT_RATE[g] * 100)}%`}>
                  <AmuletIcon grade={g} size={22} /> {AMULET_LABEL[g]}（×{stock[g]}）
                </button>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <input
              type="text"
              maxLength={10}
              placeholder="子の名前（空なら種族名）"
              value={childName}
              onInput={(e) => setChildName((e.target as HTMLInputElement).value)}
              style={{ flex: 1, height: '48px', fontSize: '20px', fontFamily: 'inherit', borderRadius: '12px', padding: '0 12px' }}
            />
            <button
              type="button"
              class="g-btn is-primary is-big"
              disabled={!!seasonNote || !preview?.canBreed || !!sire?.note || dams.find((x) => x.monster.monsterId === damId)?.note != null || juveniles >= JUVENILE_MAX}
              onClick={() => {
                setAdviceOpen(false);
                setBreedTalk({ mode: 'confirm' });
              }}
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
      {adviceOpen && !breedTalk && (
        <StaffTalk role={2} staff={director} onClose={() => setAdviceOpen(false)}>
          {advice.map((line, i) => (
            <span key={i} class="stalk-line">
              {line}
            </span>
          ))}
          {seasonNote && <span class="stalk-line is-warn">{seasonNote}</span>}
          {sire && sire.fee > s.meta.playerMil && (
            <span class="stalk-line is-warn">
              お金が足りません（配合料 {fmtMil(sire.fee)}・所持金 {fmtMil(s.meta.playerMil)}）
            </span>
          )}
        </StaffTalk>
      )}
      {breedTalk && (
        <StaffTalk
          role={2}
          staff={director}
          modal
          onClose={() => setBreedTalk(null)}
          actions={
            breedTalk.mode === 'confirm' ? (
              <>
                <button type="button" class="g-btn is-primary" onClick={() => void doBreed()}>
                  種付けする
                </button>
                <button type="button" class="g-btn" onClick={() => setBreedTalk(null)}>
                  やめる
                </button>
              </>
            ) : undefined
          }
        >
          {(breedTalk.mode === 'confirm' ? confirmLines : breedTalk.lines).map((line, i) => (
            <span key={i} class={`stalk-line ${breedTalk.mode === 'error' && i > 0 ? 'is-warn' : ''}`}>
              {line}
            </span>
          ))}
        </StaffTalk>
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
        <div style={{ fontSize: '20px' }}>未選択</div>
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '17px' }}>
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
      <div style={{ fontSize: '17px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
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
