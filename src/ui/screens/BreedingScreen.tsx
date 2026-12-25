import { AMULET_GRADES, AMULET_LABEL, AMULET_NAME, AMULET_POT_RATE, amuletStock, usableAmulet, type AmuletGrade } from '../../core/game/rival.ts';
import { AmuletIcon } from '../components/RivalUi.tsx';
import { useMemo, useRef, useState } from 'preact/hooks';
import { damOptions, defaultSireKey, executeBreeding, juvenileSlotsUsed, previewPair, sireOptions, type SireOption } from '../../app/breeding.ts';
import { birthDateLabel, breedingSeasonNote } from '../../core/game/breedingCycle.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import type { BreedingMasters } from '../../core/genetics/breedingService.ts';
import { activeDirector, type Snap } from '../../core/game/dayProcessor.ts';
import { isTutorialActive } from '../../core/game/tutorial.ts';
import { RARE_RECIPE_ORDER, knownRareRecipes, rareRecipeText } from '../../core/game/rareRecipes.ts';
import { RARE_RECIPES } from '../../core/genetics/pedigreeService.ts';
import { StaffTalk } from '../components/StaffTalk.tsx';
import { breedingAdvice } from '../../app/breedingAdvice.ts';
import { ParentPedigreeView } from '../components/ParentView.tsx';
import { JUVENILE_MAX } from '../../core/game/rules.ts';
import { districtName } from '../../core/game/tournamentDay.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import { GameFrame, Modal, Portrait, ageText, fmtMil, sexMark, speciesName } from '../components/GameUi.tsx';
import { SortTh, cmpBy, type SortState } from '../components/TournamentRanking.tsx';
import type { AppMasters } from '../masterLoader.ts';

/**
 * S09 交配。父（自牧場の繁殖オス／他牧場の繁殖オス）と母（自牧場の繁殖メス）を選び、
 * ニックス・インブリード・配合料を見てから配合する（体質の傾向と生まれる種族の確率は出さない、2026-12-20）。
 * 種付けは4月第1週〜5月最終週だけ。子は翌年の3月最終週に生まれて幼年枠に入る（DEC-20261212-36・37）。
 */
type SireSortKey = 'age' | 'name' | 'lineage' | 'fee';

/** 系統の名前（例：怪獣系）。系統は種族の番号で持っている */
function lineageName(masters: AppMasters, lineageId: number): string {
  return `${masters.species.find((x) => x.numId === lineageId)?.name ?? lineageId}系`;
}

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
  const [memoOpen, setMemoOpen] = useState(false);
  /** 牧場長のアドバイス（画面下の帯、2026-12-18）。開いたときに出す。チュートリアルの案内中は案内を優先して閉じておく */
  const [adviceOpen, setAdviceOpen] = useState(() => !isTutorialActive(s.progress.tutorial));
  const director = activeDirector(s.staff);
  /** 父の一覧の並べ替え（DEC-20261220-16：年齢・名前・系統・配合料の表、見出しを押すと並べ替え）。最初は配合料の高い順 */
  const [sireSort, setSireSort] = useState<SortState<SireSortKey>>({ key: 'fee', dir: -1 });
  const sortedSires = useMemo(() => {
    const get = (x: SireOption): number | string =>
      sireSort.key === 'age' ? today - x.monster.birthDay : sireSort.key === 'name' ? x.monster.name : sireSort.key === 'lineage' ? lineageName(masters, x.monster.lineageId) : x.fee;
    return [...sires].sort((a, b) => cmpBy(get, sireSort.dir)(a, b) || b.fee - a.fee || a.key.localeCompare(b.key));
  }, [sires, sireSort, today]);
  const sire: SireOption | undefined = sires.find((x) => x.key === sireKey);
  const dam: MonsterEntity | undefined = dams.find((x) => x.monster.monsterId === damId)?.monster;
  const juveniles = juvenileSlotsUsed(s);
  const seasonNote = breedingSeasonNote(today);
  const pregnancies = s.progress.pregnancies ?? [];
  const preview = useMemo(() => (sire && dam ? previewPair(s, sire, dam, bm) : null), [sire?.key, dam?.monsterId, s]);

  /** 牧場長のアドバイス（帯に1行ずつ出す）。中身は app/breedingAdvice.ts */
  const advice = breedingAdvice({ snapshot: s, sires, dams, sire, dam: dams.find((x) => x.monster.monsterId === damId), preview });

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
    const r = executeBreeding(s, sire, dam, bm, childName, Date.now(), usableAmulet(s.progress, amulet));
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
    if (amulet) lines.push(`${dam.name} に ${AMULET_NAME[amulet]} を持たせます（生まれる子の潜在能力 +${Math.round(AMULET_POT_RATE[amulet] * 100)}%）。`);
    lines.push(sire.fee > 0 ? `配合料 ${fmtMil(sire.fee)} がかかります。よろしいですか？` : '自牧場の父なので配合料はかかりません。よろしいですか？');
    return lines;
  })();

  const cell = (m: MonsterEntity | undefined, label: string, extra?: string | null, held?: AmuletGrade | null) => (
    <div class={`g-panel is-clickable ${held ? 'is-amulet-held' : ''}`} style={{ flex: 1, display: 'flex', gap: '10px', alignItems: 'center' }} onClick={() => m && setShowParents(true)} title="クリックで父と母をくわしく見る">
      <div style={{ position: 'relative', width: '110px', height: '110px', flex: 'none' }}>
        {m && <Portrait monster={m} masters={masters} size={110} />}
        {/* 母に持たせるお守り（2026-12-20：持たせているのが見てわかるように） */}
        {m && held && (
          <span class="g-amulet-held" title={`${AMULET_NAME[held]}を持たせています`}>
            <AmuletIcon grade={held} size={44} />
          </span>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span class="g-muted">{label}</span>
        <span style={{ fontSize: '24px' }}>{m ? `${m.name} ${sexMark(m.sex)}` : '未選択'}</span>
        {m && (
          <span class="g-muted">
            {speciesName(masters, m.speciesId)}・{ageText(today, m.birthDay)}・体質 {CONSTITUTION_LABEL[m.constitution]}
          </span>
        )}
        {extra && <span class="g-muted">{extra}</span>}
        {m && held && <span class="g-amulet-held-label">{AMULET_LABEL[held]}のお守りを持たせています（子の潜在能力 +{Math.round(AMULET_POT_RATE[held] * 100)}%）</span>}
      </div>
    </div>
  );

  // 父と母をくわしく見る（血統表・現役実績・産駒実績のタブ、2026-12-20）。◀ ▶ で切り替えると、ここで選んでいる父母も変わる
  if (showParents) {
    return (
      <ParentPedigreeView
        snapshot={s}
        masters={masters}
        sires={sires}
        sireKey={sireKey}
        onSire={setSireKey}
        dams={dams}
        damId={damId}
        onDam={setDamId}
        preview={preview}
        advice={advice}
        onClose={() => setShowParents(false)}
      />
    );
  }

  return (
    <GameFrame title="交配" subtitle={`${seasonNote ? '種付け期間外' : '種付け期間中（5月最終週まで）'}・幼年枠 ${juveniles} / ${JUVENILE_MAX}（出産待ちを含む）`} snapshot={s} onBack={props.onBack}>
      <div class="g-body">
        <div class="g-col" style={{ flex: 1, minWidth: 0, gap: '10px' }}>
          <div style={{ display: 'flex', gap: '12px' }}>
            {cell(sire?.monster, '父（♂）', sire ? (sire.external ? `${sire.location}の牧場・配合料 ${fmtMil(sire.fee)}` : '自牧場・配合料なし') : null)}
            {cell(dam, '母（♀）', null, amulet && stock[amulet] > 0 ? amulet : null)}
          </div>
          <button type="button" class="g-btn" disabled={!sire && !dam} onClick={() => setShowParents(true)}>
            父と母をくわしく見る（血統表・現役実績・産駒実績）
          </button>
          <div class="g-panel" style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: '6px 8px', fontSize: '24px', lineHeight: 1.2, flex: 'none' }}>
            <div>
              <h3>
                ニックス<span class="g-muted">（血統の相性）</span>
              </h3>
              {preview ? NICKS_LABEL[preview.nicks.category] ?? '―' : '―'}
            </div>
            <div>
              <h3>
                インブリード<span class="g-muted">（近い血の重なり）</span>
              </h3>
              {preview ? (preview.inbreeding.crosses.length > 0 ? `あり（${preview.inbreeding.crosses.length}件）` : 'なし') : '―'}
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'baseline', gap: '12px' }}>
              {/* 生まれる種族の確率は出さない（2026-12-20）。代わりに、分かっている希少種の配合方法の条件がそろっているかを出す */}
              <h3 style={{ flex: 'none', margin: 0 }}>希少種の配合方法</h3>
              {(() => {
                const ok = (preview?.rareRecipes ?? []).filter((r) => r.satisfied && knownRareRecipes(s.progress).includes(r.speciesId));
                return ok.length > 0 ? `条件がそろっています：${ok.map((r) => r.speciesName).join('・')}` : '―';
              })()}
            </div>
          </div>
          <div class="g-panel" style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, overflowY: 'auto', padding: '4px 14px' }}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '24px' }}>
              {seasonNote && <div class="g-warn">{seasonNote}</div>}
              {sire && sire.fee > s.meta.playerMil && <div class="g-warn">お金が足りません（配合料 {fmtMil(sire.fee)}・所持金 {fmtMil(s.meta.playerMil)}）</div>}
              {pregnancies.map((p) => (
                <div key={p.damId} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  出産待ち：{p.damName} × {p.sireName} → {birthDateLabel(p.dueDay)}
                  {p.amulet && (
                    <span class="g-amulet-held-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <AmuletIcon grade={p.amulet} size={26} />
                      {AMULET_LABEL[p.amulet]}のお守りを持たせています
                    </span>
                  )}
                </div>
              ))}
              {!seasonNote && !(sire && sire.fee > s.meta.playerMil) && pregnancies.length === 0 && <div class="g-muted">組み合わせを選ぶと、牧場長が相性を教えてくれます。</div>}
            </div>
            <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <button type="button" class="g-btn is-slim" onClick={() => setAdviceOpen(true)}>
                牧場長のアドバイス
              </button>
              <button type="button" class="g-btn is-slim" onClick={() => setMemoOpen(true)}>
                希少種の配合メモ
              </button>
            </div>
          </div>
          {AMULET_GRADES.some((g) => stock[g] > 0) && (
            <div class="g-panel g-amulet-pick">
              <h3>母にお守りを持たせる</h3>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'stretch', flexWrap: 'wrap' }}>
                <button type="button" class={`g-amulet-choice ${amulet === null ? 'is-on' : ''}`} onClick={() => setAmulet(null)}>
                  <span class="g-amulet-none">―</span>
                  持たせない
                </button>
                {AMULET_GRADES.filter((g) => stock[g] > 0).map((g) => (
                  <button key={g} type="button" class={`g-amulet-choice ${amulet === g ? 'is-on' : ''}`} onClick={() => setAmulet(g)} title={`生まれる子の潜在能力 +${Math.round(AMULET_POT_RATE[g] * 100)}%`}>
                    <AmuletIcon grade={g} size={40} />
                    {AMULET_LABEL[g]}（×{stock[g]}）
                    <small>潜在 +{Math.round(AMULET_POT_RATE[g] * 100)}%</small>
                  </button>
                ))}
              </div>
              <div class="g-muted">種付けしたときに1つ使います。子の潜在能力が上がります</div>
            </div>
          )}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <input
              type="text"
              maxLength={10}
              placeholder="子の名前（空なら種族名）"
              value={childName}
              onInput={(e) => setChildName((e.target as HTMLInputElement).value)}
              style={{ flex: 1, minWidth: 0, height: '48px', fontSize: '24px', fontFamily: 'inherit', borderRadius: '12px', padding: '0 12px' }}
            />
            <button
              type="button"
              class="g-btn is-primary is-big"
              style={{ flex: 'none', padding: '0 16px', whiteSpace: 'nowrap' }}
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
        <div class="g-col" style={{ width: '560px', flex: 'none' }}>
          <div class="g-panel is-scroll" style={{ flex: 'none', maxHeight: '170px' }}>
            <h3>母の候補（自牧場の繁殖メス）</h3>
            {dams.length === 0 && <div class="g-muted">繁殖牧場にメスがいません（現役を引退させると入ります）</div>}
            {dams.map((x) => (
              <button key={x.monster.monsterId} type="button" class={`g-monster-item ${damId === x.monster.monsterId ? 'is-active' : ''}`} style={{ width: '100%', marginBottom: '6px' }} onClick={() => setDamId(x.monster.monsterId)}>
                {x.monster.name} ♀ <span class="g-muted">{x.note ?? '配合できます'}</span>
              </button>
            ))}
          </div>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <h3>父の候補（{sires.length}体）</h3>
            {/* 全国の繁殖オスを表で出す（DEC-20261220-16）。行を押すと父に選ぶ */}
            <table class="g-table is-large g-sire-table" style={{ whiteSpace: 'nowrap' }}>
              <thead>
                <tr>
                  <SortTh label="年齢" k="age" sort={sireSort} onSort={setSireSort} />
                  <SortTh label="名前" k="name" sort={sireSort} onSort={setSireSort} />
                  <SortTh label="系統" k="lineage" sort={sireSort} onSort={setSireSort} />
                  <SortTh label="配合料" k="fee" sort={sireSort} onSort={setSireSort} firstDir={-1} />
                </tr>
              </thead>
              <tbody>
                {sortedSires.map((x) => (
                  <tr key={x.key} class={sireKey === x.key ? 'is-me' : ''} style={{ cursor: 'pointer' }} onClick={() => setSireKey(x.key)} title={x.external ? `${x.location}・${speciesName(masters, x.monster.speciesId)}` : '自牧場'}>
                    <td>{ageText(today, x.monster.birthDay)}</td>
                    <td>
                      {x.monster.name} ♂{!x.external && <span class="g-muted">（自牧場{x.note ? `・${x.note}` : ''}）</span>}
                    </td>
                    <td>{lineageName(masters, x.monster.lineageId)}</td>
                    <td>{x.fee > 0 ? fmtMil(x.fee) : '無料'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sires.length === 0 && <div class="g-muted">配合できる父がいません</div>}
          </div>
        </div>
      </div>
      {memoOpen && (
        <Modal title="希少種の配合メモ" wide onClose={() => setMemoOpen(false)} actions={<button type="button" class="g-btn is-primary" onClick={() => setMemoOpen(false)}>閉じる</button>}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '20px' }}>
            {RARE_RECIPE_ORDER.map((id) => {
              const def = RARE_RECIPES.find((r) => r.speciesId === id);
              if (!def) return null;
              const known = knownRareRecipes(s.progress).includes(id);
              const now = preview?.rareRecipes.find((r) => r.speciesId === id);
              return (
                <div key={id} class="g-panel">
                  <h3>
                    {known ? speciesName(masters, id) : '？？？'}
                    {known && now?.satisfied && <span class="g-good">（今の組み合わせで条件がそろっています）</span>}
                  </h3>
                  <div class={known ? '' : 'g-muted'}>{known ? rareRecipeText(def, (x) => speciesName(masters, x)) : 'まだ配合方法が分かっていません。3年目から、春（3月）と秋（9月）に少しずつ分かっていきます。'}</div>
                </div>
              );
            })}
          </div>
        </Modal>
      )}
      {adviceOpen && !breedTalk && (
        <StaffTalk role={2} staff={director} onClose={() => setAdviceOpen(false)}>
          {advice.map((line, i) => (
            <span key={i} class={`stalk-line ${line.warn ? 'is-warn' : ''}`}>
              {line.text}
            </span>
          ))}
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
