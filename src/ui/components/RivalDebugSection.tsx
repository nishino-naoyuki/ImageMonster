import { useState } from 'preact/hooks';
import {
  RIVAL_DEBUG_PRESETS,
  RIVAL_DEBUG_STEPS,
  debugAddAmulets,
  debugResetRival,
  debugSetRivalTally,
  debugStartDecider,
  debugStartRival,
  type RivalDebugPreset
} from '../../app/rivalDebug.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { amuletStock, delegateCandidates, judgeRivalYear, rivalForStep, rivalState, winRatePct, type RivalTally } from '../../core/game/rival.ts';
import type { AppMasters } from '../masterLoader.ts';

/**
 * デバッグパネルの「ライバル牧場」の欄（docs/design/27）。
 * 段を選んですぐ対決を始める・今年の勝率を勝ち／負け／同率に切りかえる・決着戦を始める・お守りを足す・記録を消す。
 * イベント（予告〜結果発表）は、パネルの「イベントを今すぐ出す」のボタンで出す。
 */
const btn = { minHeight: '40px', color: '#0f1b33' };
const numStyle = { width: '64px', height: '28px', fontFamily: 'inherit', fontSize: '17px', borderRadius: '6px', padding: '0 4px' };

export function RivalDebugSection(props: { snapshot: Snap; masters: AppMasters | null; onApply: (next: Snap, message: string) => Promise<void>; onClose: () => void }) {
  const s = props.snapshot;
  const st = rivalState(s.progress);
  const c = st.current && !st.current.outcome ? st.current : null;
  const cands = delegateCandidates(s);
  const [step, setStep] = useState(Math.min(st.step, 10));
  const [delegateId, setDelegateId] = useState(cands[0]?.monsterId ?? '');
  const [tally, setTally] = useState<{ p: RivalTally; r: RivalTally }>(() => ({ p: c?.player ?? { n: 0, v: 0 }, r: c?.rival ?? { n: 0, v: 0 } }));
  const amu = amuletStock(s.progress);
  const apply = async (next: Snap, msg: string) => {
    await props.onApply(next, msg);
    props.onClose();
  };
  const judge = c ? judgeRivalYear(c) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
      <b style={{ color: '#ffe066' }}>ライバル牧場（ボタンを押すとすぐ保存されます。上の書きかえは保存されません）</b>
      <div class="g-muted">
        いま：{st.step + 1}人目の段（{rivalForStep(st.step).name}）／
        {c
          ? `${c.year}年目の対決中　代表 ${c.delegateName} ${c.player.v}勝${c.player.n - c.player.v}敗（${winRatePct(c.player)}%）・エース ${c.aceName} ${c.rival.v}勝${c.rival.n - c.rival.v}敗（${winRatePct(c.rival)}%）→ ${judge === 'win' ? '打倒' : judge === 'lose' ? '打倒ならず' : '決着戦'}${c.decider ? `（決着戦 ${c.decider.bouts.join('')}${c.decider.done ? '・終了' : ''}）` : ''}`
          : '対決していない'}
        ／打倒 {Object.keys(st.defeated).length}人／お守り 普通{amu.normal}・中等{amu.mid}・上等{amu.high}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
        <select value={step} onChange={(e) => setStep(Number((e.target as HTMLSelectElement).value))} style={{ ...numStyle, width: '260px' }}>
          {RIVAL_DEBUG_STEPS.map((o) => (
            <option key={o.step} value={o.step}>
              {o.label}
            </option>
          ))}
        </select>
        <span>代表</span>
        <select value={delegateId} onChange={(e) => setDelegateId((e.target as HTMLSelectElement).value)} style={{ ...numStyle, width: '180px' }}>
          {cands.map((m) => (
            <option key={m.monsterId} value={m.monsterId}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="g-btn is-small"
          style={btn}
          disabled={!props.masters || !delegateId}
          title={!delegateId ? '代表に出せる現役がいません' : undefined}
          onClick={() => props.masters && apply(debugStartRival(s, { step, delegateId, regions: props.masters.regions, species: props.masters.species }), `デバッグ：${RIVAL_DEBUG_STEPS.find((o) => o.step === step)?.label ?? ''}との対決を始めました`)}
        >
          この段で今すぐ対決を始める
        </button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
        {(Object.keys(RIVAL_DEBUG_PRESETS) as RivalDebugPreset[]).map((k) => (
          <button key={k} type="button" class="g-btn is-small" style={btn} disabled={!c} onClick={() => apply(debugSetRivalTally(s, RIVAL_DEBUG_PRESETS[k].player, RIVAL_DEBUG_PRESETS[k].rival), `デバッグ：今年の成績を「${RIVAL_DEBUG_PRESETS[k].label}」にしました`)}>
            {RIVAL_DEBUG_PRESETS[k].label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
        <span>代表</span>
        <input type="number" value={tally.p.v} style={numStyle} onInput={(e) => setTally({ ...tally, p: { ...tally.p, v: Number((e.target as HTMLInputElement).value) } })} />勝／
        <input type="number" value={tally.p.n} style={numStyle} onInput={(e) => setTally({ ...tally, p: { ...tally.p, n: Number((e.target as HTMLInputElement).value) } })} />試合　
        <span>エース</span>
        <input type="number" value={tally.r.v} style={numStyle} onInput={(e) => setTally({ ...tally, r: { ...tally.r, v: Number((e.target as HTMLInputElement).value) } })} />勝／
        <input type="number" value={tally.r.n} style={numStyle} onInput={(e) => setTally({ ...tally, r: { ...tally.r, n: Number((e.target as HTMLInputElement).value) } })} />試合
        <button
          type="button"
          class="g-btn is-small"
          style={btn}
          disabled={!c}
          onClick={() => {
            const fix = (t: RivalTally): RivalTally => ({ n: Math.max(0, Math.round(t.n)), v: Math.max(0, Math.min(Math.round(t.n), Math.round(t.v))) });
            void apply(debugSetRivalTally(s, fix(tally.p), fix(tally.r)), 'デバッグ：今年の成績を書きかえました');
          }}
        >
          この数にする
        </button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
        <button type="button" class="g-btn is-small" style={btn} disabled={!c} onClick={() => apply(debugStartDecider(s), 'デバッグ：決着戦を始めます（ホームで決着戦の画面が出ます）')}>
          決着戦を今すぐ始める
        </button>
        <button type="button" class="g-btn is-small" style={btn} onClick={() => apply(debugAddAmulets(s), 'デバッグ：お守りを3等級1個ずつ足しました')}>
          お守りを1個ずつ足す
        </button>
        <button type="button" class="g-btn is-small" style={btn} onClick={() => apply(debugResetRival(s), 'デバッグ：ライバルの記録を消しました（また予告から始まります）')}>
          ライバルの記録を消す
        </button>
      </div>
      <div class="g-muted">
        流れの確かめ方：①「この段で今すぐ対決を始める」→ ②下の「イベントを今すぐ出す」で 大会前・結果報告 を出す → ③成績を勝ち／負け／同率にする → ④「年末の結果発表」（同率なら「決着戦の申し込み」）を出す。
      </div>
    </div>
  );
}
