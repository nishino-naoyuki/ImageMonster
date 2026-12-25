/**
 * S03 ホームの上を、自分のモンスターが歩くレイヤ（2026-12-13 採用、DEC-20261213-13）。
 *
 * だれがどこにいるか：
 * - 現役（lifeStage 1）：噴水まわりの道とそこから延びる道を散歩する（ROAD_ROUTES）
 * - 幼年（lifeStage 0）：育成牧場の囲いの中を、小さめの体でちょこちょこ歩き回る（WANDER_ZONES.ranch）
 * - 引退（lifeStage 2）：繁殖繋養施設の芝で、ほとんど立ち止まってのんびり過ごす（WANDER_ZONES.breeding）
 *
 * スマホで軽く動かすための決まり：
 * - Canvas 1枚にまとめて描く（モンスターごとの DOM や img を作らない）。
 * - 描き直しは 1 秒に最大 30 回。歩きのコマは 1 コマ 0.09 秒なので 30 回で足りる。
 * - Canvas の解像度は「画面上の大きさ × 端末の画素比（最大 2）」。それ以上は細かくしない。
 * - 描くのは MAX_SHOWN 体まで（現役5・幼年4・引退3）。同時に歩くのは MAX_WALKING 体まで。ほかは立ち止まって交代で歩く。
 * - タブが裏に回ったとき・画面外に出たとき・モーダルが開いているときは止める（paused）。
 *
 * クリック（タップ）すると、そのモンスターの詳細画面へ飛ぶ（2026-12-18 ユーザーの指示）。
 * 当たり判定は「描いた絵の枠の中」かつ「Canvas のその場所に絵が描かれている（影より濃い）」とき。
 * 指でも押しやすいよう、押した点のまわり少しまで見る。重なっていたら手前（下）の子を選ぶ。
 *
 * 確認用の URL パラメータ（デバッグモード ?debug=1 のときだけ効く。ふだんはセーブの自分のモンスターだけが歩く）：
 *   ?walkdemo=12   セーブのモンスターの代わりに、種族・属性をばらばらにした仮のモンスターを 12 体出す（現役・幼年・引退に順に配る）
 *   ?walkstats=1   左下に fps・1回の描画時間・読み込んだ量を出し、歩き回る範囲を枠で示す
 *   ?walkfresh=1   焼いたシートの保存を消してから読む（はじめて開いたときの重さを測る）
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { MonsterAppearanceSnapshot } from '../../core/types/appearance.ts';
import type { WorldSnapshot } from '../../core/types/world.ts';
import { isDebugMode } from '../../app/debugEdit.ts';
import { loadAppMasters, type AppMasters } from '../masterLoader.ts';
import { ROAD_ROUTES, RouteWalker, WANDER_ZONES, randomPointIn, type Zone } from './walkPaths.ts';
import { playSe } from '../sound.ts';
import { BAKE, clearWalkerCache, loadWalkerSheet, walkerStats, type WalkerSheet } from './walkerSprites.ts';

const STAGE_W = 1280;
const STAGE_H = 720;
type Group = 'active' | 'juvenile' | 'retired';
const GROUP_MAX: Record<Group, number> = { active: 5, juvenile: 4, retired: 3 };
const MAX_SHOWN = 12;
const MAX_WALKING = 6;
const FPS_CAP = 30;
/** 1コマ（BAKE px）を、ステージ上でこの高さに描く。奥（上）ほど小さく */
const DRAW_NEAR = 92;
const DRAW_FAR = 70;
const Y_FAR = 200;
const Y_NEAR = 640;
/** 群れごとの大きさ・速さ・休み方 */
const STYLE: Record<Group, { scale: number; speed: [number, number]; walk: [number, number]; rest: [number, number]; anim: number }> = {
  active: { scale: 1, speed: [26, 37], walk: [4, 10], rest: [1.5, 4.5], anim: 1 },
  juvenile: { scale: 0.72, speed: [22, 32], walk: [1.2, 3], rest: [0.8, 2.5], anim: 1.25 },
  retired: { scale: 0.95, speed: [10, 14], walk: [1, 2.2], rest: [6, 14], anim: 0.6 }
};

interface Walker {
  id: string;
  group: Group;
  sheet: WalkerSheet;
  /** 道を歩く（現役） */
  path: RouteWalker | null;
  d: number;
  /** 区画の中を歩き回る（幼年・引退）。1体は1つの区画から出ない */
  zone: Zone | null;
  target: { x: number; y: number } | null;
  /** ステージ px / 秒 */
  speed: number;
  /** 立ち止まっている残り秒数（0 以下なら歩いている） */
  rest: number;
  walkLeft: number;
  facing: 1 | -1;
  phase: number;
  x: number;
  y: number;
}

interface Stats {
  fps: number;
  drawMs: number;
  shown: number;
  walking: number;
  loadMs: number;
  kb: number;
  files: number;
  cacheHits: number;
  baked: number;
  canvas: string;
}

const between = ([a, b]: [number, number]) => a + Math.random() * (b - a);

/** 確認用パラメータ。デバッグモードでなければ空（ふだんの遊びでは効かない） */
function params(): URLSearchParams {
  if (typeof location === 'undefined' || !isDebugMode()) return new URLSearchParams();
  return new URLSearchParams(location.search);
}

/** 確認用：種族・属性をばらばらにした仮のモンスター。現役・幼年・引退に順に配る */
function demoMonsters(masters: AppMasters, n: number): { id: string; group: Group; appearance: MonsterAppearanceSnapshot }[] {
  const out: { id: string; group: Group; appearance: MonsterAppearanceSnapshot }[] = [];
  const bodies = masters.bodies.filter((b) => masters.speciesDefaults[b.speciesId] && masters.speciesLayouts[b.speciesId]);
  const order: Group[] = ['active', 'juvenile', 'retired'];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < n && bodies.length > 0; i++) {
    const b = bodies[Math.floor(rnd() * bodies.length)]!;
    const profile = masters.speciesDefaults[b.speciesId]!;
    out.push({
      id: `demo-${i}`,
      group: order[i % 3]!,
      appearance: {
        appearanceVersion: 1,
        speciesId: b.speciesId,
        element: b.element,
        profile,
        baseline: profile,
        layout: masters.speciesLayouts[b.speciesId]!,
        genes: {} as MonsterAppearanceSnapshot['genes']
      }
    });
  }
  return out;
}

/** 群れごとの上限まで選ぶ（上限は GROUP_MAX、全体で MAX_SHOWN） */
function pickShown<T extends { group: Group }>(list: T[]): T[] {
  const used: Record<Group, number> = { active: 0, juvenile: 0, retired: 0 };
  const out: T[] = [];
  for (const m of list) {
    if (out.length >= MAX_SHOWN) break;
    if (used[m.group] >= GROUP_MAX[m.group]) continue;
    used[m.group]++;
    out.push(m);
  }
  return out;
}

function makeWalker(id: string, group: Group, sheet: WalkerSheet, index: number): Walker {
  const st = STYLE[group];
  const w: Walker = {
    id,
    group,
    sheet,
    path: null,
    d: 0,
    zone: null,
    target: null,
    speed: between(st.speed),
    rest: between(st.rest) * (index % 2 === 0 ? 0.2 : 1),
    walkLeft: between(st.walk),
    facing: index % 2 === 0 ? 1 : -1,
    phase: index * 0.13,
    x: 0,
    y: 0
  };
  if (group === 'active') {
    // 道に順番に割り当てる（輪の道に多めに）
    const route = ROAD_ROUTES[index % 5 === 4 ? 1 + (index % 3) : 0]!;
    w.path = new RouteWalker(route);
    w.d = ((index * 0.37) % 1) * w.path.cycle;
    const p = w.path.at(w.d);
    w.x = p.x;
    w.y = p.y;
  } else {
    const zones = WANDER_ZONES[group === 'juvenile' ? 'ranch' : 'breeding'];
    // 1体は1つの区画にいる（建物の向こう側へ横切らない）
    w.zone = zones[index % zones.length]!;
    const p = randomPointIn([w.zone]);
    w.x = p.x;
    w.y = p.y;
  }
  return w;
}

/** 1体の絵が占める枠（ステージ px）。draw() と同じ計算 */
function walkerBox(w: Walker): { left: number; right: number; top: number; bottom: number } {
  const s = w.sheet;
  const depth = Math.min(1, Math.max(0, (w.y - Y_FAR) / (Y_NEAR - Y_FAR)));
  const size = (DRAW_FAR + (DRAW_NEAR - DRAW_FAR) * depth) * STYLE[w.group].scale;
  const ks = size / BAKE;
  const left = w.facing === 1 ? w.x - s.footX * ks : w.x - (BAKE - s.footX) * ks;
  const right = w.facing === 1 ? w.x + (BAKE - s.footX) * ks : w.x + s.footX * ks;
  return { left, right, top: w.y - s.footY * ks, bottom: w.y + (BAKE - s.footY) * ks };
}

/** 押した点のまわり（ステージ px）を見る広さ。指で押しても当たるように */
const HIT_PAD = 10;
/** これより濃い画素があれば絵が描かれているとみなす（影は 0.22 ≒ 56 なので拾わない） */
const HIT_ALPHA = 90;

export function RanchWalkers(props: { snapshot: WorldSnapshot; paused: boolean; onSelect?: (monsterId: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onSelectRef = useRef(props.onSelect);
  onSelectRef.current = props.onSelect;
  const walkersRef = useRef<Walker[]>([]);
  const pausedRef = useRef(props.paused);
  pausedRef.current = props.paused;
  // ライバル対決の代表には小さな札（docs/design/27 §6）
  const delegateRef = useRef<string | null>(null);
  const rc = props.snapshot.progress?.rival?.current;
  delegateRef.current = rc && !rc.outcome ? rc.delegateId : null;
  const [stats, setStats] = useState<Stats | null>(null);
  const [showStats] = useState(() => params().get('walkstats') === '1');

  // 出すモンスターを決めて、歩きシートを読む
  const center = props.snapshot.playerCenter.centerId;
  const own = props.snapshot.monsters.filter((m) => m.centerId === center);
  const ownKey = own.map((m) => `${m.monsterId}:${m.lifeStage}`).join(',');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const t0 = performance.now();
      const p = params();
      if (p.get('walkfresh') === '1') await clearWalkerCache();
      const masters = await loadAppMasters();
      const demoN = Number(p.get('walkdemo') ?? 0);
      const groupOf = (s: number): Group => (s === 0 ? 'juvenile' : s === 2 ? 'retired' : 'active');
      const list =
        demoN > 0
          ? demoMonsters(masters, Math.min(demoN, 40))
          : own.map((m) => ({ id: m.monsterId, group: groupOf(m.lifeStage), appearance: m.appearance }));
      const pick = pickShown(list);
      const sheets = await Promise.all(
        pick.map((m) => loadWalkerSheet(m.appearance, masters.bodies, masters.commonParts))
      );
      if (cancelled) return;
      const walkers: Walker[] = [];
      const idx: Record<Group, number> = { active: 0, juvenile: 0, retired: 0 };
      pick.forEach((m, i) => {
        const sheet = sheets[i];
        if (sheet) walkers.push(makeWalker(m.id, m.group, sheet, idx[m.group]++));
      });
      walkersRef.current = walkers;
      const loadMs = performance.now() - t0;
      setStats((s) => ({
        ...(s ?? { fps: 0, drawMs: 0, shown: 0, walking: 0, canvas: '' }),
        loadMs,
        kb: walkerStats.fetchedBytes / 1024,
        files: walkerStats.fetchedFiles,
        cacheHits: walkerStats.cacheHits,
        baked: walkerStats.baked
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [ownKey]);

  // 描画ループ
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = 0;
    let lastDraw = 0;
    let visible = true;
    let frames = 0;
    let drawSum = 0;
    let statT = performance.now();

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver((es) => {
      visible = es.some((e) => e.isIntersecting);
    });
    io.observe(canvas);

    const step = (dt: number) => {
      const ws = walkersRef.current;
      let walking = ws.filter((w) => w.rest <= 0).length;
      for (const w of ws) {
        const st = STYLE[w.group];
        if (w.rest > 0) {
          w.rest -= dt;
          if (w.rest > 0) continue;
          // 歩く枠が空いていなければ、もう少し休む
          if (walking >= MAX_WALKING) {
            w.rest = 0.5;
            continue;
          }
          walking++;
          w.walkLeft = between(st.walk);
          if (w.zone) w.target = randomPointIn([w.zone]);
        }
        w.phase += dt * st.anim;
        w.walkLeft -= dt;
        if (w.path) {
          w.d += w.speed * dt;
          const p = w.path.at(w.d);
          w.x = p.x;
          w.y = p.y;
          if (Math.abs(p.dx) > 0.5) w.facing = p.dx >= 0 ? 1 : -1;
        } else if (w.target) {
          const dx = w.target.x - w.x;
          const dy = w.target.y - w.y;
          const dist = Math.hypot(dx, dy);
          const mv = w.speed * dt;
          if (dist <= mv) {
            w.x = w.target.x;
            w.y = w.target.y;
            w.target = null;
            w.walkLeft = 0;
          } else {
            w.x += (dx / dist) * mv;
            w.y += (dy / dist) * mv;
          }
          if (Math.abs(dx) > 1) w.facing = dx >= 0 ? 1 : -1;
        }
        if (w.walkLeft <= 0) {
          w.rest = between(st.rest);
          walking--;
        }
      }
      return walking;
    };

    const draw = () => {
      const t0 = performance.now();
      const sc = canvas.width / STAGE_W;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'medium';
      if (showStats) {
        ctx.strokeStyle = 'rgba(255,40,40,0.7)';
        ctx.lineWidth = 2;
        for (const z of [...WANDER_ZONES.ranch, ...WANDER_ZONES.breeding]) ctx.strokeRect(z[0] * sc, z[1] * sc, z[2] * sc, z[3] * sc);
      }
      const ws = [...walkersRef.current].sort((a, b) => a.y - b.y);
      for (const w of ws) {
        const s = w.sheet;
        const depth = Math.min(1, Math.max(0, (w.y - Y_FAR) / (Y_NEAR - Y_FAR)));
        const size = (DRAW_FAR + (DRAW_NEAR - DRAW_FAR) * depth) * STYLE[w.group].scale;
        const k = (size / BAKE) * sc;
        let frame = 0;
        if (w.rest <= 0) {
          const total = s.durations.reduce((a, b) => a + b, 0);
          let v = w.phase % total;
          while (frame < s.frames - 1 && v >= (s.durations[frame] ?? 0)) {
            v -= s.durations[frame] ?? 0;
            frame++;
          }
        }
        const x = w.x * sc;
        const y = w.y * sc;
        // 影
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = '#1b2a10';
        ctx.beginPath();
        ctx.ellipse(x, y, size * 0.24 * sc, size * 0.07 * sc, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.setTransform(w.facing * k, 0, 0, k, x, y);
        ctx.drawImage(s.image, frame * BAKE, 0, BAKE, BAKE, -s.footX, -s.footY, BAKE, BAKE);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (delegateRef.current && w.id === delegateRef.current) {
          const fs = Math.max(20, 20 * sc);
          const ty = y - s.footY * k * 0.8;
          ctx.font = `900 ${fs}px sans-serif`;
          const tw = ctx.measureText('代表').width + fs * 0.8;
          ctx.fillStyle = '#3d8bfd';
          ctx.strokeStyle = '#0f1b33';
          ctx.lineWidth = Math.max(1.5, 2 * sc);
          ctx.beginPath();
          ctx.roundRect(x - tw / 2, ty - fs * 1.2, tw, fs * 1.4, fs * 0.3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.fillText('代表', x, ty - fs * 0.05);
          ctx.textAlign = 'start';
        }
      }
      return performance.now() - t0;
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (pausedRef.current || !visible || document.hidden) {
        last = now;
        return;
      }
      if (now - lastDraw < 1000 / FPS_CAP - 2) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      lastDraw = now;
      const walking = step(dt);
      drawSum += draw();
      frames++;
      if (showStats && now - statT > 1000) {
        const fps = (frames * 1000) / (now - statT);
        const drawMs = drawSum / Math.max(1, frames);
        setStats((s) => ({
          ...(s ?? { loadMs: 0, kb: 0, files: 0, cacheHits: 0, baked: 0 }),
          fps,
          drawMs,
          shown: walkersRef.current.length,
          walking,
          canvas: `${canvas.width}×${canvas.height}`
        }));
        frames = 0;
        drawSum = 0;
        statT = now;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [showStats]);

  /** 画面上の点（clientX/Y）にいるモンスター。いなければ null */
  const hitAt = (clientX: number, clientY: number): Walker | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const sx = ((clientX - r.left) / r.width) * STAGE_W;
    const sy = ((clientY - r.top) / r.height) * STAGE_H;
    const near = walkersRef.current
      .filter((w) => !w.id.startsWith('demo-'))
      .filter((w) => {
        const b = walkerBox(w);
        return sx >= b.left - HIT_PAD && sx <= b.right + HIT_PAD && sy >= b.top - HIT_PAD && sy <= b.bottom + HIT_PAD;
      })
      .sort((a, b) => b.y - a.y);
    const front = near[0];
    if (!front) return null;
    // 枠の中でも透明なところは外す（Canvas に描いた絵の濃さで見る）
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return front;
      const k = canvas.width / STAGE_W;
      const pad = Math.max(1, Math.round(HIT_PAD * k));
      const data = ctx.getImageData(Math.round(sx * k) - pad, Math.round(sy * k) - pad, pad * 2 + 1, pad * 2 + 1).data;
      for (let i = 3; i < data.length; i += 4) {
        if ((data[i] ?? 0) > HIT_ALPHA) return front;
      }
      return null;
    } catch {
      return front;
    }
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        class={`s03-walkers${props.onSelect ? ' is-clickable' : ''}`}
        width={STAGE_W}
        height={STAGE_H}
        aria-hidden="true"
        onPointerMove={(e) => {
          if (!onSelectRef.current || e.pointerType !== 'mouse') return;
          (e.currentTarget as HTMLCanvasElement).style.cursor = hitAt(e.clientX, e.clientY) ? 'pointer' : '';
        }}
        onClick={(e) => {
          const select = onSelectRef.current;
          if (!select) return;
          const w = hitAt(e.clientX, e.clientY);
          if (!w) return;
          playSe('decide');
          select(w.id);
        }}
      />
      {showStats && stats && (
        <div class="s03-walk-stats">
          {stats.fps.toFixed(0)}fps・描画 {stats.drawMs.toFixed(2)}ms・{stats.shown}体（歩き{stats.walking}）・{stats.canvas}
          <br />
          読込 {stats.loadMs.toFixed(0)}ms・{stats.kb.toFixed(0)}KB／{stats.files}件・保存から{stats.cacheHits}・新規{stats.baked}
        </div>
      )}
    </>
  );
}
