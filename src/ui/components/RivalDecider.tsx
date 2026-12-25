import { useMemo, useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { rivalForStep } from '../../core/game/rival.ts';
import { deciderBracket, forfeitDecider, recordDeciderMatch } from '../../core/game/rivalDecider.ts';
import { FightView } from '../screens/BattleScreen.tsx';
import type { AppMasters } from '../masterLoader.ts';

/**
 * 年末の決着戦（docs/design/27 §4-3、EV-T15 のあと）：代表とエースの3本勝負。先に2本取ったほうの勝ち。
 * 闘技場は今のバトル画面（FightView）をそのまま使い、VS 画面の帯に「1本目」「2本目」「決着の3本目」と星取り（●○）を出す。
 * 1本ごとに体力・スタミナ・状態異常は全快（疲労0で組む）。公式戦ではないので、勝率・ランキング・疲労・けが・賞金には関係しない。
 * 1本終わるごとに保存する（途中で閉じても続きから）。
 */
const BOUT_LABEL = ['1本目', '2本目', '決着の3本目'];

export function RivalDecider(props: { snapshot: Snap; masters: AppMasters; onUpdate: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const c = s.progress.rival?.current;
  const bouts = c?.decider?.bouts ?? [];
  const [phase, setPhase] = useState<'intro' | 'fight' | 'between'>('intro');
  const [busy, setBusy] = useState(false);
  const d = c ? rivalForStep(c.step) : null;

  const bracket = useMemo(() => deciderBracket(s), [c?.year, bouts.length]);

  if (!c || !d) return null;
  const stars = [0, 1, 2].map((i) => (bouts[i] === 'p' ? '●' : bouts[i] === 'r' ? '○' : '・')).join('');
  const pw = bouts.filter((b) => b === 'p').length;
  const rw = bouts.filter((b) => b === 'r').length;

  if (!bracket) {
    // 代表かエースがいない（ふつうは起きない）：残っているほうの勝ちで終える
    const finish = async () => {
      await props.onUpdate(forfeitDecider(s), '決着戦は相手がそろわず、不戦の扱いになりました');
    };
    return (
      <div class="ge-full" style={{ zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <button type="button" class="ge-choice is-primary" onClick={() => void finish()}>
          決着戦を終える
        </button>
      </div>
    );
  }

  if (phase === 'fight') {
    const m0 = bracket.matches[0]!;
    return (
      <div style={{ position: 'absolute', inset: 0, zIndex: 95 }}>
        <FightView
          key={bracket.key}
          snapshot={s}
          masters={masters}
          bracket={bracket}
          match={m0}
          banner={`決着戦　${BOUT_LABEL[bouts.length] ?? ''}　${stars}`}
          onDone={() => {
            setBusy(true);
            void props.onUpdate(recordDeciderMatch(s, m0.winner === 0 ? 0 : 1), '').then(() => {
              setBusy(false);
              setPhase('between');
            });
          }}
        />
      </div>
    );
  }

  const last = bouts[bouts.length - 1];
  return (
    <div class="ge-full" role="dialog" aria-modal="true" aria-label="ライバル決着戦" style={{ zIndex: 95, background: 'linear-gradient(160deg,#3a0a10,#0f1b33)' }}>
      <div class="ge-head">
        <h2 class="ge-title">ライバル決着戦：{d.name}</h2>
      </div>
      <div class="ge-band">
        <div class="ge-band-main">
          <p class="ge-text">
            {phase === 'intro' || bouts.length === 0
              ? `代表 ${bracket.entrants[0]!.name} と、エース ${bracket.entrants[1]!.name} の3本勝負。先に2本取ったほうの勝ちです。1本ごとに体力は全回復します。`
              : `${BOUT_LABEL[bouts.length - 1]}は${last === 'p' ? bracket.entrants[0]!.name : bracket.entrants[1]!.name}の勝ち！（${pw}−${rw}）`}
          </p>
          <div class="ge-rival-bouts" style={{ textAlign: 'left' }}>{stars}</div>
        </div>
        <div class="ge-choices">
          <button type="button" class="ge-choice is-primary" disabled={busy} onClick={() => setPhase('fight')}>
            {BOUT_LABEL[bouts.length] ?? '次へ'}を始める
          </button>
        </div>
      </div>
    </div>
  );
}
