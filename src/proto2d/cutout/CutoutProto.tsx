/**
 * 切り絵アニメ試作ページ（cutout.html）。
 * 左：今の方式（1枚絵を丸ごと弾ませる・しならせる。motion.ts の式をそのまま使う）
 * 右：切り絵（1枚絵を頭・胴・腕・足・しっぽに切り分け、関節で動かす）
 *
 * URL パラメータ（デバッグ用）
 *   action=idle|walk|punch|special  最初に見せる動き（既定 walk）
 *   el=fire|water|grass|lightning|earth|light|dark  属性（既定 fire）
 *   speed=0.25〜1  再生速度
 *   guides=1  パーツの範囲と関節を表示
 *   explode=1 パーツを少し離して表示（分解図）
 *   t=秒      その時刻で止める（比較画像用）
 *   manual=1  自動再生しない（window.__cutoutRenderAt(秒) で1コマずつ描く。動画書き出し用）
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId } from '../../core/types/appearance.ts';
import { loadAppMasters } from '../../ui/masterLoader.ts';
import { MonsterSprite } from '../monsterSprite.ts';
import { actionPose, applyIdle, type Pose } from '../motion.ts';
import { CUTOUT_RIG, CutoutRig, drawRig, pointOn, type RigPose } from './cutoutRig.ts';
import { CUTOUT_LENGTH, cutoutFrame, PUNCH_HIT_T, type CutoutAction } from './cutoutMotion.ts';

const W = 1280;
const H = 600;
const HALF = W / 2;
const GROUND = 560;
/** キャラの表示倍率（800px のスプライト → 約 470px） */
const S = 0.6;
/** 動作の後に待機をはさむ時間（秒） */
const GAP = 0.7;
/** 歩く：往復の幅（片側）と速さ（px/秒） */
const WALK_RANGE = 120;
const WALK_SPEED = 120;

const ELEMENTS: { id: AppearanceElementId; name: string }[] = [
  { id: 'fire', name: '炎' },
  { id: 'water', name: '水' },
  { id: 'grass', name: '草' },
  { id: 'lightning', name: '雷' },
  { id: 'earth', name: '土' },
  { id: 'light', name: '光' },
  { id: 'dark', name: '闇' }
];

const ACTIONS: { id: CutoutAction; label: string }[] = [
  { id: 'walk', label: '歩く' },
  { id: 'punch', label: '殴る' },
  { id: 'special', label: '技を出す' },
  { id: 'idle', label: '待機' }
];

const FX_COLOR: Record<AppearanceElementId, string> = {
  fire: '#ff7a2a',
  water: '#3fb4ff',
  grass: '#62d64a',
  lightning: '#ffd426',
  earth: '#c98a4a',
  light: '#fff6b0',
  dark: '#b061ff'
};

const params = new URLSearchParams(location.search);
const qAction = params.get('action') as CutoutAction | null;
const qEl = params.get('el') as AppearanceElementId | null;
const qT = params.get('t');
const MANUAL = params.get('manual') === '1';

interface Loaded {
  oneSprite: MonsterSprite;
  rig: CutoutRig;
}

/** 歩く：往復運動。向き（1=右、-1=左）と位置を返す */
function walkPath(t: number): { x: number; facing: 1 | -1 } {
  const lap = (WALK_RANGE * 4) / WALK_SPEED;
  const u = ((t % lap) + lap) % lap;
  const half = lap / 2;
  if (u < half) return { x: -WALK_RANGE + (u / half) * WALK_RANGE * 2, facing: 1 };
  return { x: WALK_RANGE - ((u - half) / half) * WALK_RANGE * 2, facing: -1 };
}

/** 1回の動作＋待機をくり返す時の、今の動作と経過時間 */
function loopTime(action: CutoutAction, t: number): { act: CutoutAction; lt: number } {
  const len = CUTOUT_LENGTH[action];
  if (len === null) return { act: action, lt: t };
  const cyc = len + GAP;
  const u = t % cyc;
  return u < len ? { act: action, lt: u } : { act: 'idle', lt: u - len };
}

function drawBackdrop(ctx: CanvasRenderingContext2D): void {
  for (let i = 0; i < 2; i++) {
    const x0 = i * HALF;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#9fdcff');
    g.addColorStop(0.62, '#dff4ff');
    g.addColorStop(0.62, '#8fd06a');
    g.addColorStop(1, '#5aa83e');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, HALF, H);
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(x0, GROUND - 2, HALF, 3);
  }
  ctx.fillStyle = '#0f1b33';
  ctx.fillRect(HALF - 3, 0, 6, H);
}

function drawLabel(ctx: CanvasRenderingContext2D, x: number, title: string, sub: string): void {
  ctx.save();
  ctx.font = '900 24px "M PLUS Rounded 1c", "Meiryo", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#0f1b33';
  ctx.lineWidth = 6;
  ctx.lineJoin = 'round';
  ctx.strokeText(title, x + 18, 40);
  ctx.fillText(title, x + 18, 40);
  ctx.font = '800 15px "M PLUS Rounded 1c", "Meiryo", sans-serif';
  ctx.lineWidth = 4;
  ctx.strokeText(sub, x + 18, 64);
  ctx.fillText(sub, x + 18, 64);
  ctx.restore();
}

function drawShadow(ctx: CanvasRenderingContext2D, x: number, lift: number): void {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(x, GROUND + 2, 150 * (1 - Math.min(0.4, lift / 300)), 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 打撃の当たり：星形の白い光と放射線 */
function drawImpact(ctx: CanvasRenderingContext2D, x: number, y: number, k: number, color: string): void {
  if (k <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = Math.min(1, k * 1.4);
  const r = 40 + 50 * (1 - k);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** 気の玉 */
function drawBall(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, t: number): void {
  if (r <= 1) return;
  ctx.save();
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 1.8);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, color);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    const a = t * 9 + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.arc(x, y, r * (1.05 + 0.15 * Math.sin(t * 20 + i)), a, a + 1.2);
    ctx.stroke();
  }
  ctx.restore();
}

/** 左：今の方式。motion.ts の姿勢を、battleStage と同じ「足元基準＋上ほど横にずらす（しなり）」で描く */
function drawOneImage(
  ctx: CanvasRenderingContext2D,
  sprite: MonsterSprite,
  bend: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D },
  cx: number,
  facing: 1 | -1,
  pose: Pose
): void {
  const bb = sprite.bbox;
  const footX = (bb.x0 + bb.x1) / 2;
  const footY = bb.y1;
  const PAD = 220;
  ctx.save();
  ctx.translate(cx + pose.x * facing, GROUND - pose.y);
  ctx.rotate(pose.tilt * facing);
  ctx.scale(facing * S * pose.sx, S * pose.sy);
  const top = Math.max(0, bb.y0 - 4);
  const h = Math.max(1, footY - top);
  const bendLocal = Math.max(-PAD + 4, Math.min(PAD - 4, pose.bend / (S * pose.sx)));
  bend.ctx.clearRect(0, 0, 800 + PAD * 2, 800);
  for (let y = top; y < Math.min(800, footY + 4); y += 4) {
    const mid = Math.min(footY, y + 2);
    const k = Math.pow(Math.max(0, (footY - mid) / h), 1.6);
    const dx = Math.round(bendLocal * k * 2) / 2;
    const sh = Math.min(4, 800 - y);
    bend.ctx.drawImage(sprite.canvas, 0, y, 800, sh, PAD + dx, y, 800, sh);
  }
  ctx.drawImage(bend.canvas, -footX - PAD, -footY);
  ctx.restore();
}

export function CutoutProto() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const [element, setElement] = useState<AppearanceElementId>(
    qEl && ELEMENTS.some((e) => e.id === qEl) ? qEl : 'fire'
  );
  const [action, setAction] = useState<CutoutAction>(
    qAction && ACTIONS.some((a) => a.id === qAction) ? qAction : 'walk'
  );
  const [speed, setSpeed] = useState(Number(params.get('speed') ?? 1) || 1);
  const [guides, setGuides] = useState(params.get('guides') === '1');
  const [explode, setExplode] = useState(params.get('explode') === '1');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const stateRef = useRef({ action, speed, guides, explode, element, t0: performance.now(), simT: 0, last: performance.now() });

  useEffect(() => {
    stateRef.current.action = action;
    stateRef.current.simT = 0;
  }, [action]);
  useEffect(() => {
    Object.assign(stateRef.current, { speed, guides, explode, element });
  }, [speed, guides, explode, element]);

  // 素材を読み込み、切り分ける
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      const masters = await loadAppMasters();
      const sp = CUTOUT_RIG.speciesId;
      const baseline = masters.speciesDefaults[sp];
      const layout = masters.speciesLayouts[sp];
      if (!baseline || !layout) throw new Error(`種族 ${sp} の顔データがありません`);
      const snap = createAppearanceSnapshot(sp, element, baseline, baseline, layout);
      const [a, b] = await Promise.all([
        MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts }),
        MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts })
      ]);
      if (cancelled) return;
      loadedRef.current = { oneSprite: a, rig: new CutoutRig(b) };
      setReady(true);
      setError(null);
    })().catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [element]);

  // 描画
  useEffect(() => {
    if (!ready) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const bendCanvas = document.createElement('canvas');
    bendCanvas.width = 800 + 440;
    bendCanvas.height = 800;
    const bend = { canvas: bendCanvas, ctx: bendCanvas.getContext('2d')! };
    let lastFaceKey = '';

    const renderAt = (simT: number) => {
      const L = loadedRef.current;
      if (!L) return;
      const st = stateRef.current;
      const color = FX_COLOR[st.element];
      ctx.clearRect(0, 0, W, H);
      drawBackdrop(ctx);

      const { act, lt } = loopTime(st.action, simT);
      const walk = st.action === 'walk' ? walkPath(simT) : { x: 0, facing: 1 as const };
      const baseX0 = HALF / 2 + walk.x - (st.action === 'walk' ? 0 : 40);

      // ---- 左：今の方式 ----
      const oneKind = act === 'punch' ? 'attack' : act === 'special' ? 'special' : 'idle';
      const pose = actionPose(oneKind, lt, 70);
      applyIdle(pose, simT, 0.7, act === 'idle' || act === 'walk' ? 1 : 0.35);
      if (act === 'walk') {
        // battleStage の歩き（ぴょこぴょこ跳ねて前のめり）と同じ式
        const sp = 3;
        const freq = 6 + sp * 2.6;
        const ph = Math.abs(Math.sin(simT * freq));
        pose.y += ph * Math.max(7, 20 - sp * 2);
        pose.tilt += 0.05 * Math.sin(simT * freq);
        pose.sy *= 1 - 0.04 * (1 - ph);
      }
      L.oneSprite.render(pose.face);
      ctx.save();
      // 左半分からはみ出さないように切る
      ctx.beginPath();
      ctx.rect(0, 0, HALF - 3, H);
      ctx.clip();
      drawShadow(ctx, baseX0 + pose.x * walk.facing, pose.y);
      drawOneImage(ctx, L.oneSprite, bend, baseX0, walk.facing, pose);
      const bodyFrontX = baseX0 + (pose.x + 150) * walk.facing;
      if (act === 'punch') {
        const k = lt >= 0.3 ? 1 - Math.min(1, (lt - 0.3) / 0.25) : 0;
        drawImpact(ctx, bodyFrontX + 40 * walk.facing, GROUND - 260, k, color);
      }
      if (act === 'special') {
        const chest = { x: baseX0 + (pose.x + 90) * walk.facing, y: GROUND - 300 };
        if (lt < 0.85) drawBall(ctx, chest.x + 30, chest.y, 40 * Math.min(1, lt / 0.85), color, simT);
        else if (lt < 1.6) {
          const k = (lt - 0.85) / 0.75;
          drawBall(ctx, chest.x + 30 + k * 330, chest.y, 42, color, simT);
        }
      }
      ctx.restore();
      drawLabel(ctx, 0, '今の方式（1枚絵）', '絵全体を弾ませる・傾ける・しならせる');

      // ---- 右：切り絵 ----
      const f = cutoutFrame(act, lt);
      const faceKey = `${f.face.mouthScaleY.toFixed(2)}|${f.face.eyes}`;
      if (faceKey !== lastFaceKey) {
        L.rig.setFace(f.face);
        lastFaceKey = faceKey;
      }
      const baseX1 = HALF + HALF / 2 + walk.x - (st.action === 'walk' ? 0 : 40);
      const facing = walk.facing;
      const jit = f.root.jitter * Math.sin(simT * 95);
      const rootX = baseX1 + (f.root.x * S + jit) * facing;
      const rootY = GROUND - f.root.y * S;
      ctx.save();
      // 右半分からはみ出さないように切る
      ctx.beginPath();
      ctx.rect(HALF + 3, 0, HALF - 3, H);
      ctx.clip();
      drawShadow(ctx, rootX, f.root.y * S);
      ctx.save();
      ctx.translate(rootX, rootY);
      ctx.rotate(f.root.tilt * facing);
      ctx.scale(facing * S, S);
      ctx.translate(-CUTOUT_RIG.centerX, -CUTOUT_RIG.footY);
      const rigPose: RigPose = f.rig;
      drawRig(ctx, L.rig, rigPose, { guides: st.guides, explode: st.explode ? 60 : 0 });
      ctx.restore();
      // エフェクト（スプライト座標 → 画面座標）
      const toScreen = (p: [number, number]): [number, number] => {
        const lx = (p[0] - CUTOUT_RIG.centerX) * S;
        const ly = (p[1] - CUTOUT_RIG.footY) * S;
        const a = f.root.tilt * facing;
        const rx = lx * facing;
        return [rootX + rx * Math.cos(a) - ly * Math.sin(a), rootY + rx * Math.sin(a) + ly * Math.cos(a)];
      };
      const fistR = toScreen(pointOn('armR', rigPose, [655, 535]));
      const fistL = toScreen(pointOn('armL', rigPose, [235, 530]));
      if (act === 'punch' && lt >= PUNCH_HIT_T) drawImpact(ctx, fistR[0] + 30 * facing, fistR[1], f.fx.punchHit, color);
      if (act === 'special') {
        if (f.fx.charge > 0) {
          const mx = (fistR[0] + fistL[0]) / 2;
          const my = Math.min(fistR[1], fistL[1]) - 30;
          drawBall(ctx, mx, my, 44 * f.fx.charge, color, simT);
        } else if (f.fx.release !== null) {
          const k = f.fx.release;
          const sx = (fistR[0] + fistL[0]) / 2 + 50 * facing;
          const sy = (fistR[1] + fistL[1]) / 2;
          drawBall(ctx, sx + k * 330 * facing, sy, 46, color, simT);
        }
      }
      ctx.restore();
      drawLabel(ctx, HALF, '切り絵（パーツを関節で動かす）', '頭・胴・腕・足・しっぽを切り分けて回す');
      // 今の動きの名前（画面下中央）
      const name = ACTIONS.find((a) => a.id === st.action)?.label ?? '';
      ctx.save();
      ctx.font = '900 22px "M PLUS Rounded 1c", "Meiryo", sans-serif';
      ctx.textAlign = 'center';
      const tw = ctx.measureText(name).width + 36;
      ctx.fillStyle = '#ffd426';
      ctx.strokeStyle = '#0f1b33';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(HALF - tw / 2, H - 46, tw, 36, 18);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0f1b33';
      ctx.fillText(name, HALF, H - 20);
      ctx.restore();
    };

    (window as unknown as { __cutoutRenderAt?: (t: number) => void }).__cutoutRenderAt = (t: number) => renderAt(t);

    if (qT !== null) {
      renderAt(Number(qT));
      return;
    }
    if (MANUAL) {
      renderAt(0);
      return;
    }
    let raf = 0;
    const st = stateRef.current;
    st.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - st.last) / 1000);
      st.last = now;
      st.simT += dt * st.speed;
      renderAt(st.simT);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  return (
    <div class="p2d-page">
      <div class="p2d-frame" style={{ width: `${W}px`, maxWidth: '100%' }}>
        <canvas ref={canvasRef} width={W} height={H} style={{ width: '100%', display: 'block' }} />
        {error && <div class="p2d-error">{error}</div>}
      </div>
      <div class="p2d-panel">
        <div class="p2d-col">
          <h2>動き</h2>
          <div class="p2d-row">
            {ACTIONS.map((a) => (
              <button
                key={a.id}
                class={`p2d-chipbtn${action === a.id ? ' is-on' : ''}`}
                onClick={() => {
                  setAction(a.id);
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
          <div class="p2d-row">
            <span class="p2d-lbl">速さ</span>
            {[0.25, 0.5, 1].map((v) => (
              <button key={v} class={`p2d-chipbtn${speed === v ? ' is-on' : ''}`} onClick={() => setSpeed(v)}>
                {v === 1 ? '等速' : `${v}倍`}
              </button>
            ))}
          </div>
        </div>
        <div class="p2d-col">
          <h2>表示</h2>
          <div class="p2d-row">
            <span class="p2d-lbl">属性</span>
            <select value={element} onChange={(e) => setElement((e.target as HTMLSelectElement).value as AppearanceElementId)}>
              {ELEMENTS.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>
          <div class="p2d-row">
            <label class="p2d-check">
              <input type="checkbox" checked={guides} onChange={(e) => setGuides((e.target as HTMLInputElement).checked)} />
              パーツの範囲と関節
            </label>
            <label class="p2d-check">
              <input type="checkbox" checked={explode} onChange={(e) => setExplode((e.target as HTMLInputElement).checked)} />
              分解図
            </label>
          </div>
        </div>
        <div class="p2d-col">
          <h2>この試作について</h2>
          <p class="p2d-note">
            対象はサル型（種族03）1体。新しい絵は描かず、今の1枚絵を多角形で切り分けています。腕の裏に隠れていたしっぽや肩の付け根は、近くの色をにじませて埋めただけの簡易補完です。
          </p>
        </div>
      </div>
    </div>
  );
}
