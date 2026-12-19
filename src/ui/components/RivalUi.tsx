import { useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import {
  AMULET_GRADES,
  AMULET_LABEL,
  AMULET_NAME,
  AMULET_POT_RATE,
  PERSONA_LABEL,
  RIVALS,
  STAGE_LABEL,
  STYLE_LABEL,
  amuletImagePath,
  amuletStock,
  isRevengeStep,
  rivalForStep,
  rivalMarkOf,
  rivalState,
  rivalTrainer,
  winRatePct,
  type AmuletGrade,
  type RivalDef
} from '../../core/game/rival.ts';
import type { GameProgress } from '../../core/game/state.ts';
import { wl } from '../../app/rivalEvents.ts';
import { Portrait, cpuAppearance } from './GameUi.tsx';
import { StaffPortrait } from './StaffPortrait.tsx';
import type { AppMasters } from '../masterLoader.ts';

/**
 * ライバル牧場の画面部品（docs/design/27 §6）。
 * - RivalTag：名前の横の札（こちらの代表＝青「代表」、ライバルのエース＝赤「ライバル」と顔の小さなアイコン）
 * - RivalCorner：ホームのすみの「いまのライバル」と今年の勝率（タップでライバル帳へ）
 * - RivalBook：記録室の「ライバル帳」タブ
 * - AmuletIcon：能力アップお守りの画像（無いときは色の丸）
 */

/** 代表・エースの札を付ける ID の表（トーナメント表など、たくさん出すところ用） */
export function rivalMarks(p: GameProgress): Record<string, 'delegate' | 'rival'> {
  const c = p.rival?.current;
  if (!c || c.outcome) return {};
  return { ...(c.delegateId ? { [c.delegateId]: 'delegate' as const } : {}), [c.aceId]: 'rival' as const };
}

/** いまのライバルの立ち絵のパス（札の小さな顔に使う） */
export function currentRivalFace(s: Snap, masters: AppMasters): string | null {
  const c = s.progress.rival?.current;
  if (!c || c.outcome) return null;
  return rivalTrainer(rivalForStep(c.step), s, masters.regions).portrait;
}

export function RivalTag(props: { progress: GameProgress; id: string; face?: string | null }) {
  const mark = rivalMarkOf(props.progress, props.id);
  if (!mark) return null;
  if (mark === 'delegate') {
    return (
      <span class="g-rival-tag is-delegate" title="ライバル対決の代表（今年の勝率はこの子の成績で数えます）">
        代表
      </span>
    );
  }
  const d = rivalForStep(props.progress.rival!.current!.step);
  return (
    <span class="g-rival-tag is-rival" title={`ライバル ${d.name} のエース`}>
      {props.face && <FaceImg src={props.face} />}
      ライバル
    </span>
  );
}

function FaceImg(props: { src: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return <img src={props.src} alt="" onError={() => setBroken(true)} />;
}

export function AmuletIcon(props: { grade: AmuletGrade; size?: number }) {
  const size = props.size ?? 40;
  const [failed, setFailed] = useState(false);
  const color = { normal: '#f4f1e8', mid: '#c8d2e0', high: '#ffd426' }[props.grade];
  if (!failed) return <img src={amuletImagePath(props.grade)} alt={AMULET_NAME[props.grade]} width={size} height={size} style={{ width: `${size}px`, height: `${size}px` }} onError={() => setFailed(true)} />;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: `${size}px`, height: `${size}px`, borderRadius: '30%', background: color, color: '#7a1020', border: '2px solid #0f1b33', fontWeight: 900, fontSize: `${Math.round(size * 0.45)}px` }}>
      守
    </span>
  );
}

/** ホームのすみ：いまのライバルの顔、代表とエースの顔、今年の勝率 */
export function RivalCorner(props: { snapshot: Snap; masters: AppMasters; onOpen: () => void }) {
  const { snapshot: s, masters } = props;
  const c = s.progress.rival?.current;
  if (!c || c.outcome) return null;
  const d = rivalForStep(c.step);
  const tr = rivalTrainer(d, s, masters.regions);
  const del = s.monsters.find((m) => m.monsterId === c.delegateId);
  const ace = s.progress.cpu.find((x) => x.id === c.aceId);
  return (
    <button type="button" class="rival-corner" onClick={props.onOpen} title="ライバル帳を開く">
      <div class="rival-corner-head">
        <StaffPortrait role={1} name={d.name} rank={tr.rank} width={46} src={tr.portrait} sex={d.sex} />
        <span>
          <small>{isRevengeStep(c.step) ? 'リベンジ' : `${STAGE_LABEL[d.stage]}の段`}　いまのライバル</small>
          <b>{d.name}</b>
        </span>
      </div>
      <div class="rival-corner-row">
        <span class="g-rival-tag is-delegate">代表</span>
        {del && <Portrait monster={del} masters={masters} size={30} />}
        <span class="rival-corner-rate">
          あなた <b>{winRatePct(c.player)}%</b>（{wl(c.player)}）
        </span>
      </div>
      <div class="rival-corner-row">
        <span class="g-rival-tag is-rival">ライバル</span>
        {ace && <Portrait monster={{ name: ace.name, appearance: cpuAppearance(masters, ace.speciesId, ace.attrId) }} masters={masters} size={30} />}
        <span class="rival-corner-rate">
          ライバル <b>{winRatePct(c.rival)}%</b>（{wl(c.rival)}）
        </span>
      </div>
    </button>
  );
}

/** 記録室「ライバル帳」：10人の一覧（未登場は ？？？）、対決中・打倒の状態、年ごとの記録、直接対決の成績 */
export function RivalBook(props: { snapshot: Snap; masters: AppMasters }) {
  const { snapshot: s, masters } = props;
  const st = rivalState(s.progress);
  const [sel, setSel] = useState<string | null>(st.current?.rivalId ?? null);
  const stock = amuletStock(s.progress);
  const statusOf = (d: RivalDef) => {
    if (st.defeated[d.id]) return { label: `打倒（${st.defeated[d.id]}年目）`, cls: 'is-defeated' };
    if (st.current && !st.current.outcome && st.current.rivalId === d.id) return { label: '対決中', cls: 'is-active' };
    if (st.appeared[d.id]) return { label: '再挑戦待ち', cls: 'is-active' };
    return null;
  };
  const selDef = RIVALS.find((d) => d.id === sel) ?? null;
  const years = [...st.history, ...(st.current ? [st.current] : [])].filter((y) => y.rivalId === sel);
  const h2h = selDef ? st.h2hTotal[selDef.id] : undefined;
  return (
    <div class="g-body" style={{ gap: '12px', minHeight: 0, flex: 1 }}>
      <div class="g-panel is-scroll" style={{ width: '520px', flex: 'none' }}>
        <h3>ライバル帳</h3>
        <div class="rival-book-grid">
          {RIVALS.map((d) => {
            const status = statusOf(d);
            const known = !!st.appeared[d.id];
            const tr = known ? rivalTrainer(d, s, masters.regions) : null;
            return (
              <button key={d.id} type="button" class={`rival-book-card ${sel === d.id ? 'is-sel' : ''} ${known ? '' : 'is-unknown'}`} disabled={!known} onClick={() => setSel(d.id)}>
                <small>
                  {STAGE_LABEL[d.stage]} {d.posInStage + 1}
                </small>
                {tr ? <StaffPortrait role={1} name={d.name} rank={tr.rank} width={70} src={tr.portrait} sex={d.sex} /> : <span class="rival-book-q">？</span>}
                <b>{known ? d.name : '？？？'}</b>
                {status && <span class={`rival-book-status ${status.cls}`}>{status.label}</span>}
                {st.defeated[d.id] && <span class="rival-book-stamp">打倒</span>}
              </button>
            );
          })}
        </div>
        <h3 style={{ marginTop: '12px' }}>持っているお守り</h3>
        <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
          {AMULET_GRADES.map((g) => (
            <span key={g} style={{ display: 'flex', alignItems: 'center', gap: '6px' }} title={`生まれる子の潜在能力 +${Math.round(AMULET_POT_RATE[g] * 100)}%`}>
              <AmuletIcon grade={g} size={36} />
              {AMULET_LABEL[g]} ×{stock[g]}
            </span>
          ))}
        </div>
        <div class="g-muted" style={{ marginTop: '6px' }}>お守りは交配（母に持たせる）か写真誕生で使えます。1回の誕生に1つ。</div>
      </div>
      <div class="g-panel is-scroll" style={{ flex: 1 }}>
        {!selDef ? (
          <div class="g-muted">2年目の1月から、ライバルが1年に1人ずつ現れます。春・夏・秋・冬の全員参加の大会の勝率で上回れば打倒です。</div>
        ) : (
          <>
            <h3>
              {selDef.name}（{selDef.ranchName}）
            </h3>
            <div>{selDef.catchphrase}</div>
            <div class="g-muted">
              性格：{PERSONA_LABEL[selDef.persona]}　戦い方：{STYLE_LABEL[selDef.style]}
            </div>
            {h2h && (
              <div>
                直接対決：{h2h.w}勝{h2h.l}敗
              </div>
            )}
            <table class="g-table" style={{ marginTop: '8px' }}>
              <thead>
                <tr>
                  <th>年</th>
                  <th>代表</th>
                  <th>あなた</th>
                  <th>エース</th>
                  <th>ライバル</th>
                  <th>結果</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => {
                  const ace = s.progress.cpu.find((x) => x.id === y.aceId);
                  return (
                    <tr key={`${y.year}`}>
                      <td>{y.year}年目</td>
                      <td>{y.delegateName}</td>
                      <td>
                        {winRatePct(y.player)}%（{wl(y.player)}）
                      </td>
                      <td style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {ace && <Portrait monster={{ name: ace.name, appearance: cpuAppearance(masters, ace.speciesId, ace.attrId) }} masters={masters} size={28} />}
                        {y.aceName}
                      </td>
                      <td>
                        {winRatePct(y.rival)}%（{wl(y.rival)}）
                      </td>
                      <td>
                        {y.outcome === 'win' ? '打倒' : y.outcome === 'lose' ? '打倒ならず' : '対決中'}
                        {y.decider?.done ? `（決着戦 ${y.decider.bouts.filter((b) => b === 'p').length}−${y.decider.bouts.filter((b) => b === 'r').length}）` : ''}
                        {y.h2h.w + y.h2h.l > 0 ? `・直接 ${y.h2h.w}勝${y.h2h.l}敗` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div class="g-muted" style={{ marginTop: '6px' }}>エースの能力は見られません。画像と戦績だけです。</div>
          </>
        )}
      </div>
    </div>
  );
}
