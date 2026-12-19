/**
 * セルルック2D試作：既存の「ボディ画像＋共通顔パーツ」から、顔の状態つきの 800×800 スプライトを合成する。
 * 既存の canvasRenderer.ts と同じ配置計算を使い、顔パーツごとに伸縮・差し替えを加える。
 * 素材の追加はしない（ボディ175枚・共通顔パーツのみで動く）。
 */
import { isPartPaired } from '../core/appearance/appearanceGenetics.ts';
import { withFaceLayoutFix } from '../core/appearance/faceLayoutFix.ts';
import type {
  AppearancePartCategory,
  BodyAssetDef,
  CommonPartDef,
  MonsterAppearanceSnapshot
} from '../core/types/appearance.ts';

const ASSET_BASE = '/assets/appearance/';
const DRAW_ORDER: AppearancePartCategory[] = ['ears', 'horns', 'crests', 'eyes', 'noses', 'mouths'];

/**
 * 目の状態。open 以外は目パーツを隠して線で描く（閉じ目・ダメージ目・喜び目のパーツが素材にないため）。
 * ko（×目）は負けて倒れたとき（ダウンのコマ割り）に使う。2026-12-18 追加
 */
export type EyeMode = 'open' | 'closed' | 'hurt' | 'happy' | 'ko';

export interface FaceState {
  eyes: EyeMode;
  /** 目パーツの縦の伸縮（まばたきの途中経過用。1=通常） */
  eyeScaleY: number;
  /** 口パーツの縦の伸縮（口の開閉の代用。1=通常、<1 で閉じ気味、>1 で大きく開く） */
  mouthScaleY: number;
  /** 口パーツの傾き（ラジアン。ダメージ時のゆがみ） */
  mouthTilt: number;
}

export const NEUTRAL_FACE: FaceState = { eyes: 'open', eyeScaleY: 1, mouthScaleY: 1, mouthTilt: 0 };

interface LoadedLayer {
  category: AppearancePartCategory;
  def: CommonPartDef;
  img: HTMLImageElement;
  placement: MonsterAppearanceSnapshot['profile'][AppearancePartCategory];
}

/** 目1つぶんの位置（スプライト座標） */
export interface EyeSpot {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** 傾き（ラジアン） */
  a: number;
  /** 左右どちらの目か（-1=左、1=右、0=単眼） */
  side: -1 | 0 | 1;
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src);
  if (cached) return cached;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`画像を読み込めません: ${src}`));
    img.src = src;
  });
  imageCache.set(src, p);
  return p;
}

export class MonsterSprite {
  readonly canvas: HTMLCanvasElement;
  /** 白フラッシュ用の白抜きシルエット */
  readonly flashCanvas: HTMLCanvasElement;
  /** 残像用の単色シルエット */
  readonly ghostCanvas: HTMLCanvasElement;
  /**
   * 顔パーツだけ（ボディなし）を同じ 800×800 座標に描いたもの。表情（閉じ目など）も入る。
   * コマ割りアニメ（frames/frameAnim.ts）で、顔の無いコマの上に重ねるのに使う。2026-12-13 追加
   */
  readonly faceCanvas: HTMLCanvasElement;
  /** ボディの不透明部分の外接矩形（スプライト座標） */
  bbox = { x0: 0, y0: 0, x1: 800, y1: 800 };
  /** 顔の中心（目アンカー）・口の位置（スプライト座標） */
  faceCenter = { x: 400, y: 260 };
  mouthPoint = { x: 400, y: 330 };
  /** このスプライトで出せない顔表現（報告用） */
  readonly limitations: string[] = [];
  /** 残像の色（属性色） */
  ghostColor = '#ffffff';
  private lastFaceKey = '';

  private constructor(
    readonly snapshot: MonsterAppearanceSnapshot,
    /** ボディ画像の定義（元画像の切り抜き範囲と、800×800 への置き場所） */
    readonly body: BodyAssetDef,
    private readonly bodyImg: HTMLImageElement,
    private readonly layers: LoadedLayer[]
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 800;
    this.canvas.height = 800;
    this.flashCanvas = document.createElement('canvas');
    this.flashCanvas.width = 800;
    this.flashCanvas.height = 800;
    this.ghostCanvas = document.createElement('canvas');
    this.ghostCanvas.width = 800;
    this.ghostCanvas.height = 800;
    this.faceCanvas = document.createElement('canvas');
    this.faceCanvas.width = 800;
    this.faceCanvas.height = 800;
    this.measureBody();
    const lay = snapshot.layout;
    this.faceCenter = { x: lay.anchors.eyes[0], y: lay.anchors.eyes[1] };
    const m = snapshot.profile.mouths;
    const f = lay.faceWidth / 100;
    this.mouthPoint = { x: lay.anchors.mouths[0] + m.x * f, y: lay.anchors.mouths[1] + m.y * f };
    if (snapshot.profile.eyes.id === 'none') this.limitations.push('目パーツなし：まばたき・表情目は出ない');
    if (snapshot.profile.mouths.id === 'none') this.limitations.push('口パーツなし：口の開閉は出ない');
  }

  static async load(params: {
    snapshot: MonsterAppearanceSnapshot;
    bodies: BodyAssetDef[];
    commonParts: Record<string, CommonPartDef>;
  }): Promise<MonsterSprite> {
    const { bodies, commonParts } = params;
    // 顔の置き場所の直し（古いセーブのモンスターにも効かせる。core/appearance/faceLayoutFix.ts）
    const snapshot = withFaceLayoutFix(params.snapshot);
    const body = bodies.find((b) => b.speciesId === snapshot.speciesId && b.element === snapshot.element);
    if (!body) throw new Error(`ボディ素材がありません: ${snapshot.speciesId}_${snapshot.element}`);
    const bodyImg = await loadImage(ASSET_BASE + body.file);
    const layers: LoadedLayer[] = [];
    for (const category of DRAW_ORDER) {
      const placement = snapshot.profile[category];
      if (!placement || placement.id === 'none') continue;
      const def = commonParts[placement.id];
      if (!def) continue;
      const img = await loadImage(ASSET_BASE + def.file);
      layers.push({ category, def, img, placement });
    }
    const sprite = new MonsterSprite(snapshot, body, bodyImg, layers);
    sprite.render(NEUTRAL_FACE);
    return sprite;
  }

  private measureBody(): void {
    const c = document.createElement('canvas');
    c.width = 200;
    c.height = 200;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    this.drawBody(ctx, 0.25);
    const data = ctx.getImageData(0, 0, 200, 200).data;
    let x0 = 200;
    let y0 = 200;
    let x1 = 0;
    let y1 = 0;
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        if ((data[(y * 200 + x) * 4 + 3] ?? 0) > 40) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 > x0 && y1 > y0) this.bbox = { x0: x0 * 4, y0: y0 * 4, x1: (x1 + 1) * 4, y1: (y1 + 1) * 4 };
  }

  private drawBody(ctx: CanvasRenderingContext2D, scale = 1): void {
    const b = this.body;
    ctx.drawImage(
      this.bodyImg,
      b.sourceCrop[0],
      b.sourceCrop[1],
      b.sourceCrop[2],
      b.sourceCrop[3],
      b.destinationRect[0] * scale,
      b.destinationRect[1] * scale,
      b.destinationRect[2] * scale,
      b.destinationRect[3] * scale
    );
  }

  /** 目の位置一覧（線で描く表情目・エフェクトの基準に使う） */
  eyeSpots(): EyeSpot[] {
    const layer = this.layers.find((l) => l.category === 'eyes');
    if (!layer) return [];
    const { def, placement } = layer;
    const lay = this.snapshot.layout;
    const f = lay.faceWidth / 100;
    const anchor = lay.anchors.eyes;
    const cx = anchor[0] + placement.x * f;
    const cy = anchor[1] + placement.y * f;
    const targetW = placement.w * f;
    const rad = (placement.a * Math.PI) / 180;
    const paired = isPartPaired('eyes', placement.id, placement.layout, { [def.id]: def });
    if (paired && def.halves.length === 2) {
      const ew = targetW / 2;
      const offset = (ew + placement.gap * f) / 2;
      const h0 = def.halves[0]!;
      const eh = (ew * (h0[3] - h0[1])) / (h0[2] - h0[0]);
      return [
        { cx: cx - offset, cy, w: ew, h: eh, a: -rad, side: -1 },
        { cx: cx + offset, cy, w: ew, h: eh, a: rad, side: 1 }
      ];
    }
    const bb = def.bounds;
    const h = (targetW * (bb[3] - bb[1])) / (bb[2] - bb[0]);
    return [{ cx, cy, w: targetW, h, a: rad, side: 0 }];
  }

  /** 顔の状態を反映してスプライトを描き直す */
  render(face: FaceState): void {
    const key = `${face.eyes}|${face.eyeScaleY.toFixed(2)}|${face.mouthScaleY.toFixed(2)}|${face.mouthTilt.toFixed(2)}|${this.ghostColor}`;
    if (key === this.lastFaceKey) return;
    this.lastFaceKey = key;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 800, 800);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    this.drawBody(ctx);
    this.drawFace(ctx, face);

    const fctx = this.faceCanvas.getContext('2d');
    if (fctx) {
      fctx.clearRect(0, 0, 800, 800);
      fctx.imageSmoothingEnabled = true;
      fctx.imageSmoothingQuality = 'high';
      this.drawFace(fctx, face);
    }

    this.updateSilhouettes();
  }

  /** 顔パーツ（と、目パーツの代わりに描く線の目）を描く */
  private drawFace(ctx: CanvasRenderingContext2D, face: FaceState): void {
    const lay = this.snapshot.layout;
    const f = lay.faceWidth / 100;
    for (const layer of this.layers) {
      const { category, placement, def, img } = layer;
      if (category === 'eyes' && face.eyes !== 'open') continue;
      const anchor = lay.anchors[category];
      const cx = anchor[0] + placement.x * f;
      const cy = anchor[1] + placement.y * f;
      const targetW = placement.w * f;
      const rad = (placement.a * Math.PI) / 180;
      let sy = 1;
      let extraRot = 0;
      /** 縦伸縮の基準：目は中心、口は上端（上あごを固定して下あごが開閉する見え方） */
      let pivot: 'center' | 'top' = 'center';
      if (category === 'eyes') sy = face.eyeScaleY;
      if (category === 'mouths') {
        sy = face.mouthScaleY;
        extraRot = face.mouthTilt;
        pivot = 'top';
      }

      const drawPiece = (bb: [number, number, number, number], px: number, ang: number, ww: number) => {
        const bw = bb[2] - bb[0];
        const bh = bb[3] - bb[1];
        if (bw <= 0 || bh <= 0 || ww <= 0) return;
        const hh = (ww * bh) / bw;
        ctx.save();
        ctx.translate(px, cy);
        ctx.rotate(ang + extraRot);
        if (pivot === 'top') {
          ctx.translate(0, -hh / 2);
          ctx.scale(1, sy);
          ctx.drawImage(img, bb[0], bb[1], bw, bh, -ww / 2, 0, ww, hh);
        } else {
          ctx.scale(1, sy);
          ctx.drawImage(img, bb[0], bb[1], bw, bh, -ww / 2, -hh / 2, ww, hh);
        }
        ctx.restore();
      };

      const paired = isPartPaired(category, placement.id, placement.layout, { [def.id]: def });
      if (paired && def.halves.length === 2) {
        const ew = targetW / 2;
        const offset = (ew + placement.gap * f) / 2;
        drawPiece(def.halves[0]!, cx - offset, -rad, ew);
        drawPiece(def.halves[1]!, cx + offset, rad, ew);
      } else {
        drawPiece(def.bounds, cx, rad, targetW);
      }
    }

    if (face.eyes !== 'open') this.drawLineEyes(ctx, face.eyes);
  }

  /** 素材にない「閉じ目・ダメージ目・喜び目・×目」を、目の位置と大きさから太線で描く */
  private drawLineEyes(ctx: CanvasRenderingContext2D, mode: Exclude<EyeMode, 'open'>): void {
    const spots = this.eyeSpots();
    const lw = Math.max(6, this.snapshot.layout.faceWidth * 0.035);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of spots) {
      const hw = s.w * 0.34;
      const hh = Math.max(s.h * 0.22, hw * 0.45);
      ctx.save();
      ctx.translate(s.cx, s.cy);
      ctx.rotate(s.a);
      ctx.beginPath();
      if (mode === 'closed') {
        // 閉じ目：下向きのゆるい弧
        ctx.moveTo(-hw, -hh * 0.1);
        ctx.quadraticCurveTo(0, hh * 0.9, hw, -hh * 0.1);
      } else if (mode === 'ko') {
        // ×目（目を回して倒れた）
        const r = Math.max(hw, hh) * 0.85;
        ctx.moveTo(-r, -r);
        ctx.lineTo(r, r);
        ctx.moveTo(r, -r);
        ctx.lineTo(-r, r);
      } else if (mode === 'happy') {
        // 喜び目：上向きの弧（＾）
        ctx.moveTo(-hw, hh * 0.45);
        ctx.quadraticCurveTo(0, -hh * 1.2, hw, hh * 0.45);
      } else {
        // ダメージ目：＞＜（顔の内側を向く）
        const dir = s.side === 0 ? 1 : -s.side;
        ctx.moveTo(-hw * dir, -hh);
        ctx.lineTo(hw * dir, 0);
        ctx.lineTo(-hw * dir, hh);
      }
      // 白フチ→黒線の順で描き、どんな体色の上でも読めるようにする
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = lw + 7;
      ctx.stroke();
      ctx.strokeStyle = '#1a1020';
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private updateSilhouettes(): void {
    for (const [cv, color] of [
      [this.flashCanvas, '#ffffff'],
      [this.ghostCanvas, this.ghostColor]
    ] as const) {
      const c = cv.getContext('2d');
      if (!c) continue;
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, 800, 800);
      c.drawImage(this.canvas, 0, 0);
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = color;
      c.fillRect(0, 0, 800, 800);
      c.globalCompositeOperation = 'source-over';
    }
  }
}
