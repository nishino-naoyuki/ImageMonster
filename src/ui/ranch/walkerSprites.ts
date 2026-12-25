/**
 * ホーム画面の「散歩するモンスター」用の軽い歩きスプライト（2026-12-13、DEC-20261213-13）。
 *
 * 重い素材を読まないための工夫：
 * - 歩きシートは frames_gpt の 512px コマ（1枚 約1MB の PNG）ではなく、1コマ 128px に縮めた WebP（平均 約39KB）を読む。
 *   public/sprites/walk_s/{ID}/{ID}_{属性}_walk.webp
 * - 顔パーツも 1/4 に縮めた WebP（public/sprites/walk_s/parts/{パーツID}.webp、全158枚で 約0.5MB）を使う。
 * - ボディ画像（1枚 約450KB）は読まない。顔の位置合わせに要る「ボディの下端」は manifest.json に測っておいた値を使う。
 * - 1体ごとに「顔つきの歩き8コマ」を小さなシート（8×BAKE px）に1回だけ焼いて、あとはそれを貼るだけにする。
 *   焼いたシートは CacheStorage にも WebP で残し、次に開いたときは素材を読まずにそれだけを読む。
 *
 * 位置合わせの計算は src/proto2d/frames/frameAnim.ts の loadFrameAnim と同じ（バトル側のファイルは変えない）。
 */
import { isPartPaired } from '../../core/appearance/appearanceGenetics.ts';
import { withFaceLayoutFix } from '../../core/appearance/faceLayoutFix.ts';
import { loadElementDef } from '../../proto2d/frames/frameSprite.ts';
import type {
  AppearancePartCategory,
  BodyAssetDef,
  CommonPartDef,
  MonsterAppearanceSnapshot
} from '../../core/types/appearance.ts';

const BASE = '/sprites/walk_s/';
/** 焼いたシートの1コマの大きさ（px）。800×800 のスプライト座標をこの大きさに縮める */
export const BAKE = 112;
// 2026-12-19：描き直した歩きの絵と属性ごとの顔位置にしたので v2 へ（端末に残った古い焼き済みシートを使わない）。2026-12-20：炎の11〜13の顔位置を直したので v3 へ。同日、歩きの顔位置の直しとネコ（05）の絵の鼻・口消しで v4 へ
const CACHE_NAME = 'imamon-ranch-walk-v4';
const DRAW_ORDER: AppearancePartCategory[] = ['ears', 'horns', 'crests', 'eyes', 'noses', 'mouths'];
/** frameAnim.ts と同じ：絵の縮尺が仕様（0.64）より小さい種族 */
const ART_SCALE: Record<string, number> = { '03': 0.606, '18': 0.595, '19': 0.584, '20': 0.59 };

interface Manifest {
  cell: number;
  srcCell: number;
  partScale: number;
  parts: Record<string, string>;
  bodyBBox: Record<string, [number, number, number, number]>;
}

interface WalkDef {
  cell: number;
  footY: number;
  centerX: number;
  actions: { walk?: { frames: number; durations: number[] } };
  face: { walk?: [number, number, number][] };
  /** 属性ごとの上書き（{ID}_{属性}.json）を使った（その属性のボディ画像が基準の絵。2026-12-19） */
  ownArt?: boolean;
}

/** 焼き上がった歩きシート */
export interface WalkerSheet {
  image: CanvasImageSource;
  frames: number;
  /** 1コマの秒数 */
  durations: number[];
  /** 足もと（シートの1コマ内の px） */
  footX: number;
  footY: number;
  /** 読み込みにかかった時間と、どこから来たか（計測用） */
  ms: number;
  source: 'cache' | 'baked';
  bytes: number;
}

/** 計測用：このページで読んだ素材のバイト数 */
export const walkerStats = { fetchedBytes: 0, fetchedFiles: 0, cacheHits: 0, baked: 0 };

const imgCache = new Map<string, Promise<HTMLImageElement>>();
async function loadImg(url: string): Promise<HTMLImageElement> {
  let p = imgCache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`読めません: ${url}`);
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) throw new Error(`画像ではありません: ${url}`);
      walkerStats.fetchedBytes += blob.size;
      walkerStats.fetchedFiles++;
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode();
      return img;
    })();
    imgCache.set(url, p);
  }
  return p;
}

let manifestP: Promise<Manifest> | null = null;
function loadManifest(): Promise<Manifest> {
  manifestP ??= fetch(`${BASE}manifest.json`).then((r) => r.json() as Promise<Manifest>);
  return manifestP;
}

const defCache = new Map<string, Promise<WalkDef>>();
type FaceFix = Record<string, { walk?: [number, number, number][] }>;
let faceFixP: Promise<FaceFix> | null = null;
function loadWalkDef(speciesId: string, element: string): Promise<WalkDef> {
  const key = `${speciesId}_${element}`;
  let p = defCache.get(key);
  if (!p) {
    faceFixP ??= fetch('/sprites/frames_gpt/face_fix.json')
      .then((r) => r.json())
      .then((j: { species?: FaceFix }) => j.species ?? {})
      .catch(() => ({}));
    p = Promise.all([
      fetch(`/sprites/frames_gpt/${speciesId}/${speciesId}.json`).then(async (r) =>
        JSON.parse((await r.text()).replace(/^\uFEFF/, '')) as WalkDef
      ),
      faceFixP,
      // 属性ごとの上書き（2026-12-19 の描き直し素材。炎には無い）
      loadElementDef('frames_gpt', speciesId, element)
    ]).then(([def, fix, el]) => {
      if (el?.face.walk) {
        def.face = { ...def.face, walk: el.face.walk };
        def.ownArt = true;
      } else {
        const f = fix[speciesId]?.walk;
        if (f) def.face = { ...def.face, walk: f };
      }
      return def;
    });
    defCache.set(key, p);
  }
  return p;
}

/** 見た目が同じなら同じキー（焼いたシートの保存キー） */
function appearanceKey(a: MonsterAppearanceSnapshot): string {
  const s = JSON.stringify([a.speciesId, a.element, a.profile, a.layout.faceWidth, a.layout.anchors, BAKE]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${a.speciesId}_${a.element}_${(h >>> 0).toString(36)}`;
}

const sheetCache = new Map<string, Promise<WalkerSheet | null>>();

/**
 * 1体ぶんの歩きシートを用意する。素材が無い種族は null。
 * @param bodies マスターのボディ定義（assets.json）。切り抜き範囲だけを使い、画像は読まない
 */
export function loadWalkerSheet(
  appearance: MonsterAppearanceSnapshot,
  bodies: BodyAssetDef[],
  commonParts: Record<string, CommonPartDef>
): Promise<WalkerSheet | null> {
  // 顔の置き場所の直し（古いセーブのモンスターにも効かせる）
  appearance = withFaceLayoutFix(appearance);
  const key = appearanceKey(appearance);
  let p = sheetCache.get(key);
  if (!p) {
    p = loadOrBake(key, appearance, bodies, commonParts).catch((e) => {
      console.warn('[ranch] 歩きシートを作れません', key, e);
      return null;
    });
    sheetCache.set(key, p);
  }
  return p;
}

async function loadOrBake(
  key: string,
  appearance: MonsterAppearanceSnapshot,
  bodies: BodyAssetDef[],
  commonParts: Record<string, CommonPartDef>
): Promise<WalkerSheet | null> {
  const t0 = performance.now();
  const def = await loadWalkDef(appearance.speciesId, appearance.element);
  const walk = def.actions.walk;
  if (!walk) return null;
  const meta = (): Omit<WalkerSheet, 'image' | 'ms' | 'source' | 'bytes'> & { footX: number; footY: number } => ({
    frames: walk.frames,
    durations: walk.durations,
    ...footPos(def, appearance, bodies, null)
  });

  // 1) CacheStorage に焼いたシートがあればそれだけ読む
  const url = `/__ranch-walk__/${key}.webp`;
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const hit = await cache?.match(url);
  if (hit) {
    const blob = await hit.blob();
    const footHdr = hit.headers.get('x-foot');
    const image = await createImageBitmap(blob);
    walkerStats.cacheHits++;
    const m = meta();
    if (footHdr) {
      const [fx, fy] = footHdr.split(',').map(Number);
      m.footX = fx ?? m.footX;
      m.footY = fy ?? m.footY;
    }
    return { ...m, image, ms: performance.now() - t0, source: 'cache', bytes: blob.size };
  }

  // 2) 無ければ縮小素材から焼く
  const manifest = await loadManifest();
  const sheet = await loadImg(`${BASE}${appearance.speciesId}/${appearance.speciesId}_${appearance.element}_walk.webp`);
  const layers: { category: AppearancePartCategory; def: CommonPartDef; img: HTMLImageElement }[] = [];
  await Promise.all(
    DRAW_ORDER.map(async (category) => {
      const pl = appearance.profile[category];
      if (!pl || pl.id === 'none') return;
      const pdef = commonParts[pl.id];
      const file = manifest.parts[pl.id];
      if (!pdef || !file) return;
      layers.push({ category, def: pdef, img: await loadImg(BASE + file) });
    })
  );
  layers.sort((a, b) => DRAW_ORDER.indexOf(a.category) - DRAW_ORDER.indexOf(b.category));

  const tf = frameTransform(def, appearance, bodies, manifest);
  const canvas = document.createElement('canvas');
  canvas.width = BAKE * walk.frames;
  canvas.height = BAKE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const k = BAKE / 800;
  const srcCell = manifest.cell;
  const unit = srcCell / def.cell; // 512px コマ座標 → 縮小シートの px
  const anchor = appearance.layout.anchors.eyes;
  for (let i = 0; i < walk.frames; i++) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(i * BAKE, 0, BAKE, BAKE);
    ctx.clip();
    ctx.setTransform(k, 0, 0, k, i * BAKE, 0);
    // コマの絵
    ctx.save();
    ctx.transform(tf.sx, 0, 0, tf.sy, tf.tx, tf.ty);
    ctx.drawImage(sheet, i * srcCell, 0, srcCell, srcCell, 0, 0, srcCell / unit, srcCell / unit);
    ctx.restore();
    // 顔
    const o = def.face.walk?.[i] ?? [0, 0, 0];
    const px = tf.sx * (tf.anchor512.x + o[0]) + tf.tx;
    const py = tf.sy * (tf.anchor512.y + o[1]) + tf.ty;
    ctx.translate(px, py);
    ctx.rotate((o[2] * Math.PI) / 180);
    ctx.translate(-anchor[0], -anchor[1]);
    drawFace(ctx, appearance, layers, commonParts, manifest.partScale);
    ctx.restore();
  }
  const foot = footPos(def, appearance, bodies, tf);
  walkerStats.baked++;

  // 焼いたシートを残す（失敗しても表示は続ける）
  let bytes = 0;
  if (cache) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.85));
    if (blob) {
      bytes = blob.size;
      void cache
        .put(url, new Response(blob, { headers: { 'content-type': blob.type, 'x-foot': `${foot.footX},${foot.footY}` } }))
        .catch(() => undefined);
    }
  }
  return {
    image: canvas,
    frames: walk.frames,
    durations: walk.durations,
    ...foot,
    ms: performance.now() - t0,
    source: 'baked',
    bytes
  };
}

interface FrameTf {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  anchor512: { x: number; y: number };
}

/** コマ（512px 座標）→ スプライト（800 座標）の変換。frameAnim.ts の loadFrameAnim と同じ式 */
function frameTransform(def: WalkDef, a: MonsterAppearanceSnapshot, bodies: BodyAssetDef[], manifest: Manifest | null): FrameTf {
  const body = bodies.find((b) => b.speciesId === a.speciesId && b.element === a.element);
  // 顔の基準点は、炎の絵が基準の素材では炎のボディ画像、属性ごとに描き直した素材ではその属性のボディ画像で求める
  const fire = (def.ownArt ? body : bodies.find((b) => b.speciesId === a.speciesId && b.element === 'fire')) ?? body;
  const src = body?.sourceCrop ?? [0, 0, 800, 800];
  const dst = body?.destinationRect ?? [0, 0, 800, 800];
  const bbox = manifest?.bodyBBox[`${a.speciesId}_${a.element}`] ?? [0, 0, 800, 800];
  const cx = dst[2] / Math.max(1, src[2]);
  const cy = dst[3] / Math.max(1, src[3]);
  const rawBottom = src[1] + (bbox[3] - dst[1]) / cy;
  const k = ART_SCALE[a.speciesId] ?? 0.64;
  const sx = cx / k;
  const sy = cy / k;
  const tx = dst[0] + cx * (400 - src[0]) - def.centerX * sx;
  const ty = dst[1] + cy * (rawBottom - src[1]) - def.footY * sy;
  const fs = fire?.sourceCrop ?? src;
  const fd = fire?.destinationRect ?? dst;
  const anchor = a.layout.anchors.eyes;
  const ax = fs[0] + ((anchor[0] - fd[0]) * fs[2]) / Math.max(1, fd[2]);
  const ay = fs[1] + ((anchor[1] - fd[1]) * fs[3]) / Math.max(1, fd[3]);
  return { sx, sy, tx, ty, anchor512: { x: ax * 0.64, y: ay * 0.64 } };
}

function footPos(def: WalkDef, a: MonsterAppearanceSnapshot, bodies: BodyAssetDef[], tf: FrameTf | null): { footX: number; footY: number } {
  const t = tf ?? frameTransform(def, a, bodies, null);
  const k = BAKE / 800;
  return { footX: (t.sx * def.centerX + t.tx) * k, footY: (t.sy * def.footY + t.ty) * k };
}

/** 顔パーツを 800 座標で描く（monsterSprite.ts の drawFace の「ふつうの顔」だけを抜き出したもの） */
function drawFace(
  ctx: CanvasRenderingContext2D,
  a: MonsterAppearanceSnapshot,
  layers: { category: AppearancePartCategory; def: CommonPartDef; img: HTMLImageElement }[],
  commonParts: Record<string, CommonPartDef>,
  partScale: number
): void {
  const lay = a.layout;
  const f = lay.faceWidth / 100;
  for (const { category, def, img } of layers) {
    const pl = a.profile[category];
    const anchor = lay.anchors[category];
    const cx = anchor[0] + pl.x * f;
    const cy = anchor[1] + pl.y * f;
    const targetW = pl.w * f;
    const rad = (pl.a * Math.PI) / 180;
    const piece = (bb: [number, number, number, number], px: number, ang: number, ww: number) => {
      const bw = bb[2] - bb[0];
      const bh = bb[3] - bb[1];
      if (bw <= 0 || bh <= 0 || ww <= 0) return;
      const hh = (ww * bh) / bw;
      ctx.save();
      ctx.translate(px, cy);
      ctx.rotate(ang);
      ctx.drawImage(img, bb[0] * partScale, bb[1] * partScale, bw * partScale, bh * partScale, -ww / 2, -hh / 2, ww, hh);
      ctx.restore();
    };
    if (isPartPaired(category, pl.id, pl.layout, commonParts) && def.halves.length === 2) {
      const ew = targetW / 2;
      const off = (ew + pl.gap * f) / 2;
      piece(def.halves[0]!, cx - off, -rad, ew);
      piece(def.halves[1]!, cx + off, rad, ew);
    } else {
      piece(def.bounds, cx, rad, targetW);
    }
  }
}

/** 焼いたシートを全部消す（計測で「はじめて開いたとき」を測り直す用） */
export async function clearWalkerCache(): Promise<void> {
  sheetCache.clear();
  if (typeof caches !== 'undefined') await caches.delete(CACHE_NAME);
}
