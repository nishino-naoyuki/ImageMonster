import { useEffect, useRef, useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { BattleStage, STAGE_H, STAGE_W } from '../../proto2d/battleStage.ts';
import { MonsterSprite } from '../../proto2d/monsterSprite.ts';
import type { AppMasters } from '../masterLoader.ts';
import { cpuAppearance } from './GameUi.tsx';

/**
 * デバッグ：カウンターのスロー・アップ演出を、試合をせずにその場で見る（2026-12-15 ユーザー依頼）。
 * 左＝自牧場の1体目（いなければ種族00）、右＝相手役。バトル画面と同じ BattleStage で、同じ呼び出し（playCounterClash：相手の技にかぶせるカウンター）を使う。
 * セーブは変わらない。
 */
type Kind = 'stance' | 'read' | 'double';

export function CounterFxPreview(props: { snapshot: Snap; masters: AppMasters; onClose: () => void }) {
  const { snapshot: s, masters } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<BattleStage | null>(null);
  const timers = useRef<number[]>([]);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState<Kind | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new BattleStage(canvas, () => undefined);
    stage.speed = 1.4;
    stageRef.current = stage;
    const mine = s.monsters.find((m) => m.lifeStage === 1) ?? s.monsters[0];
    const myApp = mine?.appearance ?? cpuAppearance(masters, '00', 0);
    const foeSpecies = masters.species.find((x) => !x.isRare && x.id !== (mine?.speciesId ?? '00'))?.id ?? '01';
    const foeAttr = ((mine?.attrId ?? 0) + 3) % 7;
    let cancelled = false;
    Promise.all([
      MonsterSprite.load({ snapshot: myApp, bodies: masters.bodies, commonParts: masters.commonParts }),
      MonsterSprite.load({ snapshot: cpuAppearance(masters, foeSpecies, foeAttr), bodies: masters.bodies, commonParts: masters.commonParts })
    ])
      .then(async ([a, b]) => {
        if (cancelled) return;
        stage.setActors(a, b);
        // 近距離で向き合わせる（カウンターは近い間合いで起きる）
        stage.setField([[-1.1, 0], [1.1, 0]], [false, false], [1, 1], 2.2, [3, 3]);
        stage.start();
        await Promise.race([stage.framesReady, new Promise((r) => setTimeout(r, 3000))]);
        if (!cancelled) setReady(true);
      })
      .catch(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
      timers.current.forEach((t) => clearTimeout(t));
      stage.stop();
    };
  }, []);

  const later = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));

  /** 演出が終わる（stage が暇になる）まで待ってから次へ */
  const whenIdle = (fn: () => void) => {
    const tick = () => (stageRef.current?.isBusy() ? later(100, tick) : fn());
    tick();
  };

  const counterScript = (sub: string) => ({
    damage: 84,
    hpAfterPct: 70,
    miss: false,
    crit: false,
    tier: 2 as const,
    counter: true,
    skillName: 'カウンター',
    skillSub: sub,
    fx: 'punch' as const,
    element: null,
    knockbackM: 1.2
  });
  /** 相手役（右）のたいあたり。カウンターに受け流される・かわされる */
  const foeTackle = (missText: string) => ({ damage: 0, hpAfterPct: 100, miss: true, crit: false, tier: 0 as const, skillName: 'たいあたり', skillSub: '', fx: 'tackle' as const, element: null, missText });

  const play = (kind: Kind) => {
    const stage = stageRef.current;
    if (!stage || playing) return;
    timers.current.forEach((t) => clearTimeout(t));
    timers.current = [];
    setPlaying(kind);
    stage.setHp(0, 100);
    stage.setHp(1, 100);
    stage.setField([[-1.1, 0], [1.1, 0]], [false, false], [1, 1], 2.2, [3, 3]);
    if (kind === 'stance') {
      // 試合と同じ：構え → 相手のたいあたりを受け流しながら、かぶせて反撃（2026-12-15 改訂）
      stage.popText(0, 'カウンターの構え');
      later(900, () => {
        stage.playCounterClash('attack', 1, foeTackle('受け流し！'), 'attack', counterScript('たいあたりを受け流して反撃！'));
        later(300, () => whenIdle(() => setPlaying(null)));
      });
    } else if (kind === 'double') {
      // カウンターのカウンター（器用さ800以上）：こちらのたいあたりに相手がカウンター → それをかわして返す（超スロー）
      const foeCounter = { damage: 0, hpAfterPct: 100, miss: true, crit: false, tier: 0 as const, counter: true, missText: 'かわした！', skillName: 'カウンター', skillSub: 'たいあたりを見切って反撃！', fx: 'punch' as const, element: null };
      const tackle = { ...foeTackle('かわした！'), hpAfterPct: 100 };
      stage.playCounterClash('attack', 0, tackle, 'attack', foeCounter, { ...counterScript('カウンターをかわして返した！'), damage: 262, hpAfterPct: 45, tier: 3 as const, knockbackM: 2 });
      later(300, () => whenIdle(() => setPlaying(null)));
    } else {
      // 見切り：相手のたいあたりをかわしながら、かぶせて反撃
      stage.playCounterClash('attack', 1, foeTackle('かわした！'), 'attack', counterScript('たいあたりを見切って反撃！'));
      later(300, () => whenIdle(() => setPlaying(null)));
    }
  };

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 1000, background: '#050a1a', display: 'flex', flexDirection: 'column' }}>
      <canvas ref={canvasRef} width={STAGE_W} height={STAGE_H} style={{ width: '100%', flex: 1, minHeight: 0, objectFit: 'contain' }} />
      <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', padding: '8px', flexWrap: 'wrap' }}>
        <button type="button" class="g-btn is-small" style={{ minHeight: '44px', color: '#0f1b33' }} disabled={!ready || !!playing} onClick={() => play('stance')}>
          ▶ 構えのカウンター
        </button>
        <button type="button" class="g-btn is-small" style={{ minHeight: '44px', color: '#0f1b33' }} disabled={!ready || !!playing} onClick={() => play('read')}>
          ▶ 見切りカウンター
        </button>
        <button type="button" class="g-btn is-small" style={{ minHeight: '44px', color: '#0f1b33' }} disabled={!ready || !!playing} onClick={() => play('double')}>
          ▶ カウンターのカウンター
        </button>
        <button type="button" class="g-btn is-small" style={{ minHeight: '44px' }} onClick={props.onClose}>
          閉じる
        </button>
        {!ready && <span class="g-muted">読み込み中…</span>}
      </div>
    </div>
  );
}
