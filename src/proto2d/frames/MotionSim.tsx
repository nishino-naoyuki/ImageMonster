/**
 * 動きのシミュレーター（sim.html、2026-12-17 追加）。
 * 2体を向かい合わせに立たせ、ボタンで「歩く・パンチ・必殺技・回避・ガード・のけぞり」をさせて、
 * コマ割りアニメ（public/sprites/frames_gpt/）の動きを確かめる開発用ページ。ゲームの処理には触れない。
 * 「攻める → 受ける」のボタンは、攻撃が当たるコマ（hitFrame / fireFrame）に、受ける側の
 * ガード（hitFrame）・回避（evadeFrame）・のけぞりの始まりが重なるように時刻をそろえて再生する。
 * 描き方は frames.html と同じ部品（frameAnim.ts）を使う。
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId } from '../../core/types/appearance.ts';
import { loadAppMasters, type AppMasters } from '../../ui/masterLoader.ts';
import { MonsterSprite, type FaceState } from '../monsterSprite.ts';
import { dodgeLead, drawFrameAnim, hasFrameAction, loadFrameAnim, type FrameAnim, type FramePick } from './frameAnim.ts';
import type { FrameAction, FrameActionDef } from './frameSprite.ts';

const ELEMENTS: { id: AppearanceElementId; name: string }[] = [
  { id: 'fire', name: '炎' },
  { id: 'water', name: '水' },
  { id: 'grass', name: '草' },
  { id: 'lightning', name: '雷' },
  { id: 'earth', name: '土' },
  { id: 'light', name: '光' },
  { id: 'dark', name: '闇' }
];
const SPECIES = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
const LABEL: Record<FrameAction, string> = {
  walk: '歩き',
  punch: 'パンチ',
  shoot: '遠距離',
  special: '必殺技',
  dodge: '回避',
  guard: 'ガード',
  hurt: 'のけぞり',
  idle: '待機',
  down: 'ダウン'
};

/** ステージの大きさ（px）と、スプライト（800×800）を描く倍率 */
const W = 1000;
const H = 520;
const GROUND = 490;
const S = 0.55;
/** 2体の間をこれより近づけない（px） */
const MIN_GAP = 170;
const WALK_PX = 170;
const WALK_SEC = 0.8;

type Side = 'L' | 'R';
type Reaction = 'guard' | 'dodge' | 'hurt';

/** いまの動き。t0 はシミュレーター時刻（秒） */
type Act =
  | { kind: 'idle'; t0: number }
  | { kind: 'walk'; t0: number; dir: 1 | -1 }
  | { kind: 'once'; t0: number; action: FrameAction }
  /** ガード：構えのコマ（holdFrame）で releaseAt まで止め、そのあと受け止めたコマ（hitFrame）から最後まで */
  | { kind: 'guard'; t0: number; releaseAt: number };

interface Actor {
  sprite: MonsterSprite;
  anim: FrameAnim;
  x: number;
  act: Act;
}

interface Pop {
  side: Side;
  text: string;
  color: string;
  at: number;
}

const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);

/** durations の並びで v 秒目のコマ番号。最後まで行ったら null */
function indexOrEnd(d: readonly number[], v: number): number | null {
  let r = v;
  for (let i = 0; i < d.length; i++) {
    if (r < (d[i] ?? 0)) return i;
    r -= d[i] ?? 0;
  }
  return null;
}

/** くり返す動きの v 秒目のコマ番号 */
function loopIndex(d: readonly number[], v: number): number {
  const total = Math.max(0.001, sum(d));
  return indexOrEnd(d, ((v % total) + total) % total) ?? 0;
}

function def(anim: FrameAnim, a: FrameAction): FrameActionDef | null {
  return hasFrameAction(anim, a) ? anim.set.def.actions[a]! : null;
}

/** 攻撃を始めてから当たるまでの秒数 */
function hitTime(anim: FrameAnim, a: 'punch' | 'special'): number {
  const d = def(anim, a);
  if (!d) return 0.25;
  const k = a === 'punch' ? (d.hitFrame ?? 2) : (d.fireFrame ?? 4);
  return sum(d.durations.slice(0, k));
}

/** ガードを始めてから構えのコマ（holdFrame）に入るまでの秒数 */
function guardLead(anim: FrameAnim): number {
  const d = def(anim, 'guard');
  return d ? sum(d.durations.slice(0, d.holdFrame ?? 1)) : 0;
}

/** その時刻に見せるコマ。動きが終わっていれば done */
function pickAt(A: Actor, t: number): { pick: FramePick; done: boolean; missing: boolean } {
  const act = A.act;
  const lt = t - act.t0;
  const walk = A.anim.set.def.actions.walk!;
  if (act.kind === 'walk') return { pick: { action: 'walk', frame: loopIndex(walk.durations, lt * 1.3) }, done: lt >= WALK_SEC, missing: false };
  if (act.kind === 'idle') {
    const d = def(A.anim, 'idle');
    return d
      ? { pick: { action: 'idle', frame: loopIndex(d.durations, lt) }, done: false, missing: false }
      : { pick: { action: 'walk', frame: 0 }, done: false, missing: true };
  }
  const action = act.kind === 'guard' ? 'guard' : act.action;
  const d = def(A.anim, action);
  if (!d) return { pick: { action: 'walk', frame: 0 }, done: lt >= 0.6, missing: true };
  if (act.kind === 'guard') {
    const hold = d.holdFrame ?? 1;
    const from = d.hitFrame ?? 2;
    if (t < act.releaseAt) return { pick: { action, frame: Math.min(hold, indexOrEnd(d.durations, lt) ?? hold) }, done: false, missing: false };
    const i = indexOrEnd(d.durations.slice(from), t - act.releaseAt);
    return { pick: { action, frame: i === null ? d.frames - 1 : from + i }, done: i === null, missing: false };
  }
  const i = indexOrEnd(d.durations, lt);
  return { pick: { action, frame: i ?? d.frames - 1 }, done: i === null, missing: false };
}

/** 動き・コマに合わせた表情 */
function faceFor(A: Actor, pick: FramePick, t: number): FaceState {
  const a = A.anim.set.def.actions[pick.action];
  let mouth = 1;
  if (pick.action === 'punch' && a?.hitFrame !== undefined && pick.frame >= a.hitFrame && pick.frame <= a.hitFrame + 1) mouth = 1.35;
  if (pick.action === 'special' && a?.fireFrame !== undefined) {
    if (pick.frame >= a.fireFrame && pick.frame <= a.fireFrame + 1) mouth = 1.5;
    else if (pick.frame >= 2 && pick.frame < a.fireFrame) mouth = 0.75;
  }
  if (pick.action === 'hurt') return { eyes: 'hurt', eyeScaleY: 1, mouthScaleY: 1.2, mouthTilt: 0 };
  return { eyes: 'open', eyeScaleY: t % 3.2 < 0.13 ? 0.12 : 1, mouthScaleY: mouth, mouthTilt: 0 };
}

interface Pick {
  sp: string;
  el: AppearanceElementId;
}

export function MotionSim() {
  const [masters, setMasters] = useState<AppMasters | null>(null);
  const [err, setErr] = useState('');
  const [left, setLeft] = useState<Pick>({ sp: '00', el: 'fire' });
  const [right, setRight] = useState<Pick>({ sp: '04', el: 'water' });
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [showFace, setShowFace] = useState(true);
  const [attacker, setAttacker] = useState<Side>('L');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const actors = useRef<Partial<Record<Side, Actor>>>({});
  const queue = useRef<{ at: number; run: () => void }[]>([]);
  const pops = useRef<Pop[]>([]);
  const simT = useRef(0);
  const live = useRef({ speed, paused, showFace });
  live.current = { speed, paused, showFace };

  useEffect(() => {
    loadAppMasters().then(setMasters, (e: unknown) => setErr(String(e)));
  }, []);

  // 左右それぞれのスプライトとコマ割り素材を読む
  const useActor = (side: Side, p: Pick) =>
    useEffect(() => {
      if (!masters) return;
      let cancelled = false;
      (async () => {
        const base = masters.speciesDefaults[p.sp];
        const layout = masters.speciesLayouts[p.sp];
        if (!base || !layout) throw new Error(`種族 ${p.sp} の顔データがありません`);
        const snap = createAppearanceSnapshot(p.sp, p.el, base, base, layout);
        const sprite = await MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts });
        const anim = await loadFrameAnim(sprite, sprite.faceCenter);
        if (cancelled) return;
        if (!anim) throw new Error(`public/sprites/frames_gpt/${p.sp}/ のコマ割り素材（${p.sp}_${p.el}_walk.png など）が読めません`);
        const old = actors.current[side];
        actors.current[side] = { sprite, anim, x: old?.x ?? (side === 'L' ? 330 : 670), act: { kind: 'idle', t0: simT.current } };
        setErr('');
      })().catch((e: unknown) => !cancelled && setErr(e instanceof Error ? e.message : String(e)));
      return () => {
        cancelled = true;
      };
    }, [masters, p.sp, p.el]);
  useActor('L', left);
  useActor('R', right);

  /** その時刻に動きを始める（at を省くといますぐ） */
  const start = (side: Side, make: (t: number) => Act, at = simT.current) => {
    queue.current.push({
      at,
      run: () => {
        const A = actors.current[side];
        if (A) A.act = make(at);
      }
    });
  };
  const pop = (side: Side, text: string, color: string, at: number) =>
    queue.current.push({ at, run: () => pops.current.push({ side, text, color, at }) });

  const solo = (side: Side, action: FrameAction) => {
    const A = actors.current[side];
    if (!A) return;
    if (action === 'guard') {
      // 単独のガード：構えて 0.6 秒こらえてから構えをとく
      start(side, (t) => ({ kind: 'guard', t0: t, releaseAt: t + guardLead(A.anim) + 0.6 }));
    } else start(side, (t) => ({ kind: 'once', t0: t, action }));
  };
  const walk = (side: Side, dir: 1 | -1) => start(side, (t) => ({ kind: 'walk', t0: t, dir }));

  /** 攻める側が技を出し、受ける側が当たる瞬間に合わせて受ける */
  const exchange = (move: 'punch' | 'special', react: Reaction) => {
    const atkSide = attacker;
    const defSide: Side = atkSide === 'L' ? 'R' : 'L';
    const atk = actors.current[atkSide];
    const dfd = actors.current[defSide];
    if (!atk || !dfd) return;
    const hit = hitTime(atk.anim, move);
    // 受ける側が当たる前から動き始める分だけ、攻撃の始まりを遅らせる
    const lead = react === 'dodge' ? (dodgeLead(dfd.anim) ?? 0) : react === 'guard' ? guardLead(dfd.anim) : 0;
    const t0 = simT.current + Math.max(0, lead - hit) + 0.05;
    const tHit = t0 + hit;
    start(atkSide, (t) => ({ kind: 'once', t0: t, action: move }), t0);
    if (react === 'guard') {
      start(defSide, (t) => ({ kind: 'guard', t0: t, releaseAt: tHit }), tHit - lead);
      pop(defSide, 'ガード！', '#9fd3ff', tHit);
    } else if (react === 'dodge') {
      start(defSide, (t) => ({ kind: 'once', t0: t, action: 'dodge' }), tHit - lead);
      pop(defSide, 'よけた！', '#b6ffb0', tHit);
    } else {
      start(defSide, (t) => ({ kind: 'once', t0: t, action: 'hurt' }), tHit);
      pop(defSide, move === 'special' ? '大ダメージ！' : 'ヒット！', '#ffb36b', tHit);
    }
  };

  /** 1フレームぶん時間を進める（歩きの移動・予約した動き・終わった動きの片づけ） */
  const advance = (dt: number) => {
    const t1 = simT.current + dt;
    const due = queue.current.filter((q) => q.at <= t1).sort((a, b) => a.at - b.at);
    queue.current = queue.current.filter((q) => q.at > t1);
    simT.current = t1;
    for (const q of due) q.run();
    for (const side of ['L', 'R'] as const) {
      const A = actors.current[side];
      if (!A) continue;
      if (A.act.kind === 'walk') {
        const face = side === 'L' ? 1 : -1;
        A.x += A.act.dir * face * WALK_PX * dt;
      }
      if (pickAt(A, t1).done) A.act = { kind: 'idle', t0: t1 };
    }
    // 2体が重ならないように・画面から出ないように
    const L = actors.current.L;
    const R = actors.current.R;
    if (L) L.x = Math.max(110, Math.min(W - 110 - MIN_GAP, L.x));
    if (R) R.x = Math.max(110 + MIN_GAP, Math.min(W - 110, R.x));
    if (L && R && R.x - L.x < MIN_GAP) {
      const mid = (L.x + R.x) / 2;
      L.x = mid - MIN_GAP / 2;
      R.x = mid + MIN_GAP / 2;
    }
    pops.current = pops.current.filter((p) => t1 - p.at < 0.7);
  };

  /** 一時停止中：どちらかのコマが変わるところまで進める */
  const stepFrame = () => {
    const key = () =>
      (['L', 'R'] as const)
        .map((s) => {
          const A = actors.current[s];
          if (!A) return '';
          const { pick } = pickAt(A, simT.current);
          return `${A.act.kind}:${pick.action}:${pick.frame}`;
        })
        .join('|');
    const k0 = key();
    for (let i = 0; i < 480 && key() === k0; i++) advance(1 / 240);
  };

  // 描画ループ
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const Lv = live.current;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!Lv.paused) advance(dt * Lv.speed);
      const cv = canvasRef.current;
      const ctx = cv?.getContext('2d');
      if (cv && ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        for (const side of ['L', 'R'] as const) {
          const A = actors.current[side];
          if (!A) continue;
          ctx.beginPath();
          ctx.ellipse(A.x, GROUND, 120, 16, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        for (const side of ['L', 'R'] as const) {
          const A = actors.current[side];
          if (!A) continue;
          const t = simT.current;
          const { pick, missing } = pickAt(A, t);
          A.sprite.render(faceFor(A, pick, t));
          const flip = side === 'R';
          // スプライトの横の中心（400）を A.x に、足元を GROUND にそろえる
          ctx.setTransform(flip ? -S : S, 0, 0, S, A.x + (flip ? 400 : -400) * S, GROUND - A.sprite.bbox.y1 * S);
          drawFrameAnim(ctx, A.anim, pick, Lv.showFace ? { canvas: A.sprite.faceCanvas, anchor: A.sprite.faceCenter } : null);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          const d = A.anim.set.def.actions[pick.action];
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(255,255,255,0.9)';
          ctx.fillText(
            missing ? `${LABEL[A.act.kind === 'once' ? A.act.action : A.act.kind === 'guard' ? 'guard' : 'idle']}（素材なし）` : `${LABEL[pick.action]} ${pick.frame + 1}/${d?.frames ?? 1}`,
            A.x,
            H - 6
          );
        }
        for (const p of pops.current) {
          const A = actors.current[p.side];
          if (!A) continue;
          const age = simT.current - p.at;
          ctx.globalAlpha = Math.max(0, 1 - age / 0.7);
          ctx.font = 'bold 40px sans-serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 6;
          ctx.strokeStyle = '#1b2638';
          ctx.strokeText(p.text, A.x, 120 - age * 60);
          ctx.fillStyle = p.color;
          ctx.fillText(p.text, A.x, 120 - age * 60);
          ctx.globalAlpha = 1;
        }
        ctx.textAlign = 'left';
        ctx.font = '14px sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillText(`時刻 ${simT.current.toFixed(2)} 秒　速さ ×${Lv.speed.toFixed(2)}${Lv.paused ? '　一時停止中' : ''}`, 10, 20);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // キーボード：スペース＝一時停止、→＝コマ送り
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (e.key === ' ') {
        e.preventDefault();
        setPaused((v) => !v);
      } else if (e.key === 'ArrowRight' && live.current.paused) {
        e.preventDefault();
        stepFrame();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const speciesName = (id: string) => masters?.species.find((s) => s.id === id)?.name ?? '';
  const sidePanel = (side: Side, p: Pick, set: (p: Pick) => void) => (
    <div class="sim-side">
      <h2>{side === 'L' ? '左（右向き）' : '右（左向き）'}</h2>
      <div class="fr-bar">
        <select value={p.sp} onChange={(e) => set({ ...p, sp: (e.target as HTMLSelectElement).value })}>
          {SPECIES.map((s) => (
            <option value={s}>
              {s} {speciesName(s)}
            </option>
          ))}
        </select>
        <select value={p.el} onChange={(e) => set({ ...p, el: (e.target as HTMLSelectElement).value as AppearanceElementId })}>
          {ELEMENTS.map((x) => (
            <option value={x.id}>{x.name}</option>
          ))}
        </select>
      </div>
      <div class="fr-bar">
        <button onClick={() => walk(side, 1)}>前へ歩く</button>
        <button onClick={() => walk(side, -1)}>下がる</button>
        {(['punch', 'special', 'dodge', 'guard', 'hurt'] as const).map((a) => (
          <button onClick={() => solo(side, a)}>{LABEL[a]}</button>
        ))}
      </div>
    </div>
  );

  return (
    <div class="fr-page">
      <h1>IMAMON 動きのシミュレーター</h1>
      <div class="fr-bar">
        <label class="fr-slider">
          速さ
          <input type="range" min={0.1} max={2} step={0.05} value={speed} onInput={(e) => setSpeed(Number((e.target as HTMLInputElement).value))} />
          <b>×{speed.toFixed(2)}</b>
        </label>
        <button onClick={() => setSpeed(1)}>等速</button>
        <button onClick={() => setSpeed(0.25)}>スロー</button>
        <button onClick={() => setPaused(!paused)}>{paused ? '再生' : '一時停止'}</button>
        {paused && <button onClick={stepFrame}>コマ送り ▶</button>}
        <label>
          <input type="checkbox" checked={showFace} onChange={() => setShowFace(!showFace)} /> 顔を重ねる
        </label>
        <a href="/frames.html" style={{ color: '#9fd3ff' }}>
          動きの一覧（frames.html）
        </a>
      </div>
      {err && <div class="fr-err">{err}</div>}
      <canvas ref={canvasRef} class="sim-canvas" width={W} height={H} />
      <div class="sim-sides">
        {sidePanel('L', left, setLeft)}
        {sidePanel('R', right, setRight)}
        <div class="sim-side">
          <h2>攻める → 受ける（当たる瞬間を合わせて再生）</h2>
          <div class="fr-bar">
            攻める側
            <button class={attacker === 'L' ? 'on' : ''} onClick={() => setAttacker('L')}>
              左
            </button>
            <button class={attacker === 'R' ? 'on' : ''} onClick={() => setAttacker('R')}>
              右
            </button>
          </div>
          {(['punch', 'special'] as const).map((m) => (
            <div class="fr-bar">
              <b style={{ minWidth: '4em' }}>{LABEL[m]}</b>
              <button onClick={() => exchange(m, 'hurt')}>→ 当たる</button>
              <button onClick={() => exchange(m, 'guard')}>→ ガード</button>
              <button onClick={() => exchange(m, 'dodge')}>→ よける</button>
            </div>
          ))}
        </div>
      </div>
      <p class="sim-note">
        スペースキーで一時停止、一時停止中は → キーでコマ送り。素材の無い動き（色ちがいで使わない組を含む）は「素材なし」と出て、歩きの1コマ目で見せます。
        炎以外の6属性は 2026-12-19 に描き直した素材で、顔の位置は属性ごとの測定値（{'{ID}_{属性}.json'}）を使います。
      </p>
    </div>
  );
}
