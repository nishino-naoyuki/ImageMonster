/**
 * 切り絵アニメ試作：1枚絵（800×800 のボディ＋顔パーツ合成済みスプライト）を
 * 頭・胴・腕・足・しっぽのパーツに切り分け、関節（ピボット）で動かす。
 *
 * - 新しい絵は描かない。切り分けは多角形（スプライト座標）で行う。
 * - 他のパーツに隠れていた部分は「近くの色をにじませて埋める」簡易補完のみ。
 * - 試作対象は種族 03（サル型）。腕・足・しっぽが胴から離れていて切りやすいため。
 *   7属性とも同じ線画なので、同じ切り分けをそのまま使える。
 */
import type { FaceState, MonsterSprite } from '../monsterSprite.ts';
import { SPECIES_RIGS } from './cutoutSpecies.ts';

export type Pt = [number, number];
export type Poly = Pt[];

export type PartId = 'tail' | 'legL' | 'legR' | 'torso' | 'armL' | 'armR' | 'collar' | 'head' | 'wingL' | 'wingR';

/**
 * 腕パーツ（armL / armR）の種類。
 *   arms        手のある腕（殴る・両手を上げて溜める・手から撃つ）
 *   paws        四つ足の前足（前足で引っかく・踏み出す。歩くときも足として動く）
 *   appendages  触手・虫の脚・脇の頭など（小さく振る・伸ばす）
 */
export type LimbKind = 'arms' | 'paws' | 'appendages';

/** 腕の動きの目標。値は休みの姿勢からの回転（ラジアン、正＝時計回り） */
export type AimKey = 'punchR' | 'shootR' | 'raiseL' | 'raiseR' | 'thrustL' | 'thrustR' | 'victoryL' | 'victoryR';

export interface FillSpec {
  poly: Poly;
  /** 塗る色を取る位置（元の絵の座標。周り 5×5 の平均） */
  sample: Pt;
  /** 範囲内に残った暗い画素（隣のパーツの輪郭線の切れ端）も塗りつぶす */
  replaceDark?: boolean;
  /** poly の代わりに範囲をマスクで渡す（自動処理用） */
  mask?: Uint8Array;
  /** 1色で塗らず、元の絵（腕など）を胴の色に寄せて暗くしたもので埋める（線や陰影が残り、影のように見える） */
  shade?: boolean;
}

export interface PartDef {
  id: PartId;
  /** 表示名（確認ページ用） */
  label: string;
  /** このパーツが受け持つ範囲。先に並んだパーツが優先（torso は残り全部） */
  claim: Poly | null;
  /** 他パーツの範囲だが、継ぎ目を隠すためにこのパーツにも複製して持たせる範囲（下に重ねる用） */
  underlap?: Poly[];
  /** 隠れていた部分の簡易補完（範囲を近くの色1色で塗り、外周に線を引く） */
  fill?: FillSpec[];
  /** 隣のパーツより手前に描くパーツは、継ぎ目のすき間が出ないよう少し広めに切る */
  overlapPx?: number;
  /** 関節の位置（スプライト座標） */
  pivot: Pt;
  /** 親パーツ。親が動くと一緒に動く。null はルート（足元）直下 */
  parent: PartId | null;
}

/** 左右反転（線画のほぼ中心 x=440 で折り返す） */
const mir = (p: Poly): Poly => p.map(([x, y]) => [880 - x, y] as Pt);

/** 円を多角形で近似 */
const circle = (cx: number, cy: number, rx: number, ry = rx, n = 20): Poly =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as Pt;
  });

const ARM_L: Poly = [
  [318, 302], [390, 302], [386, 338], [379, 348], [379, 422], [370, 430], [338, 452], [306, 480], [298, 498],
  [294, 520], [291, 537], [268, 549], [248, 566], [228, 574], [208, 564], [198, 545], [197, 500], [203, 468],
  [212, 448], [250, 395], [258, 372], [285, 358], [305, 338]
];
// 右手は握りこぶしが左より外へ張り出しているので、外側だけ広げる
const ARM_R: Poly = [
  [562, 302], [490, 302], [494, 338], [501, 348], [501, 422], [510, 430], [540, 436], [548, 440], [566, 460],
  [579, 480], [587, 500], [589, 520], [592, 540], [597, 560], [600, 580], [606, 594], [625, 594], [662, 590],
  [692, 572], [712, 540], [710, 478], [688, 438], [648, 385], [634, 362], [606, 348], [580, 328]
];
const LEG_L: Poly = [
  [300, 470], [330, 488], [360, 505], [400, 520], [440, 530], [440, 800], [180, 800], [180, 600], [260, 600],
  [292, 560], [296, 500]
];
/** 足の付け根より上（胴の下端）を足にも複製して持たせ、足を動かしても継ぎ目が開かないようにする */
const LEG_L_UNDERLAP: Poly = [[318, 440], [440, 440], [440, 540], [300, 520], [300, 470]];

/** 1種族ぶんの切り分け定義。種族を増やすときは、これを作って CUTOUT_RIGS に登録する */
export interface RigDef {
  speciesId: string;
  parts: PartDef[];
  /** 奥 → 手前の描く順 */
  drawOrder: PartId[];
  /** 足元の y と、体の中心の x（スプライト座標） */
  footY: number;
  centerX: number;
  /** 打撃・技の出どころにする点（右手の握りこぶしの中心。右腕パーツ上の座標）。腕のない種族は省略 */
  handR?: Pt;
  handL?: Pt;
  /** 腕パーツの種類（既定は arms） */
  limbs?: LimbKind;
  /** 腕の動きの目標を種族ごとに上書きする（休みの姿勢からの回転） */
  aimRel?: Partial<Record<AimKey, number>>;
  /** 溜め（振りかぶり）の大きさの倍率。腕が上向きに付いている種族は負にする */
  windScale?: number;
  /** 腕の振りの大きさの倍率（腕が胴の前に重なっている種族は小さくして、腕の下の穴を目立たせない） */
  armRange?: number;
  /**
   * 継ぎ目の自動処理（サル型以外の種族用）。
   *  - 胴より奥のパーツ（足・しっぽ・翼）：胴との境目から少し内側まで胴の絵を複製して持たせ、動かしてもすき間が出ないようにする
   *  - 胴より手前のパーツ（腕・頭）：関節のまわりの胴の穴を、近くの胴の色で埋める（半径 px）
   */
  autoSeam?: { underlapPx: number; fillR: number };
}

/** 腕の休みの姿勢の向き（関節 → 手先、ラジアン） */
export function armRestAngle(def: RigDef, side: 'L' | 'R'): number | null {
  const part = def.parts.find((p) => p.id === (side === 'L' ? 'armL' : 'armR'));
  const hand = side === 'L' ? def.handL : def.handR;
  if (!part || !hand) return null;
  return Math.atan2(hand[1] - part.pivot[1], hand[0] - part.pivot[0]);
}

export function rigHas(def: RigDef, id: PartId): boolean {
  return def.parts.some((p) => p.id === id);
}

/** 手から気弾を撃つ種族か（手のある腕を持つ） */
export function shootsFromHands(def: RigDef): boolean {
  return (def.limbs ?? 'arms') === 'arms' && !!def.handR && rigHas(def, 'armR');
}

/** 足を交互に上げて歩ける種族か（足が無い種族は従来どおり体ごと弾んで進む） */
export function walksOnLegs(def: RigDef): boolean {
  return rigHas(def, 'legL') && rigHas(def, 'legR');
}

const RIG_03: RigDef = {
  speciesId: '03',
  handR: [655, 535],
  handL: [235, 530],
  footY: 772,
  centerX: 440,
  parts: [
    {
      id: 'head',
      label: '頭',
      claim: [
        [200, 0], [710, 0], [710, 275], [600, 272], [560, 285], [515, 298], [440, 306], [365, 298], [320, 285],
        [290, 265], [240, 215], [200, 200]
      ],
      pivot: [440, 298],
      parent: 'torso',
      overlapPx: 2
    },
    { id: 'armL', label: '左腕', claim: ARM_L, pivot: [360, 332], parent: 'torso', overlapPx: 2 },
    { id: 'armR', label: '右腕', claim: ARM_R, pivot: [520, 332], parent: 'torso', overlapPx: 2 },
    {
      id: 'tail',
      label: 'しっぽ',
      claim: [
        [60, 180], [300, 180], [300, 290], [318, 302], [305, 338], [285, 358], [258, 372], [250, 395], [212, 448],
        [203, 468], [197, 500], [198, 545], [208, 564], [228, 574], [248, 566], [268, 549], [291, 537], [293, 556],
        [262, 600], [150, 600], [60, 600]
      ],
      // 左の握りこぶしの裏に隠れていた、しっぽの付け根側
      fill: [
        {
          poly: [
            [198, 455], [224, 448], [226, 500], [234, 534], [254, 550], [282, 554], [286, 572], [250, 580], [220, 568],
            [204, 542], [196, 500]
          ],
          sample: [182, 470],
          replaceDark: true
        }
      ],
      pivot: [262, 582],
      parent: 'torso'
    },
    {
      id: 'legL',
      label: '左足',
      claim: LEG_L,
      underlap: [LEG_L_UNDERLAP],
      // 握りこぶしと接していた太ももの外側に、輪郭線を足し直す
      fill: [{ poly: [[298, 498], [294, 520], [291, 537], [287, 552], [282, 552], [286, 537], [289, 520], [293, 498]], sample: [294, 515] }],
      pivot: [372, 520],
      parent: null
    },
    {
      id: 'legR',
      label: '右足',
      claim: mir(LEG_L),
      underlap: [mir(LEG_L_UNDERLAP)],
      fill: [
        {
          poly: [[587, 500], [589, 520], [592, 540], [597, 560], [600, 580], [606, 594], [611, 594], [605, 580], [602, 560], [597, 540], [594, 520], [592, 500]],
          sample: [589, 525]
        }
      ],
      pivot: [508, 520],
      parent: null
    },
    {
      id: 'torso',
      label: '胴',
      claim: null,
      // 腕の付け根（肩）と、頭の下（あご下）を埋める
      fill: [
        { poly: circle(362, 338, 30, 34), sample: [352, 372] },
        { poly: circle(518, 338, 30, 34), sample: [528, 372] },
        { poly: circle(440, 284, 62, 20), sample: [440, 330] }
      ],
      overlapPx: 2,
      pivot: [440, 520],
      parent: null
    },
    {
      // えり毛：胴の一部だが、腕の付け根を隠すために腕より手前へもう一度描く
      id: 'collar',
      label: 'えり毛',
      claim: null,
      underlap: [
        [
          [314, 300], [330, 288], [550, 288], [566, 300], [548, 322], [520, 338], [500, 348], [480, 362], [400, 362],
          [380, 348], [360, 338], [332, 322]
        ]
      ],
      pivot: [440, 520],
      parent: 'torso'
    }
  ],
  drawOrder: ['tail', 'legL', 'legR', 'torso', 'armL', 'armR', 'collar', 'head']
};

export interface PartImage {
  def: PartDef;
  canvas: HTMLCanvasElement;
  /** canvas の左上がスプライト座標のどこか */
  ox: number;
  oy: number;
}

function pathOf(ctx: CanvasRenderingContext2D, poly: Poly): void {
  ctx.beginPath();
  poly.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

function maskOf(polys: Poly[]): Uint8Array {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 800;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  for (const p of polys) {
    pathOf(ctx, p);
    ctx.fill();
  }
  const d = ctx.getImageData(0, 0, 800, 800).data;
  const m = new Uint8Array(800 * 800);
  for (let i = 0; i < m.length; i++) m[i] = (d[i * 4 + 3] ?? 0) > 127 ? 1 : 0;
  return m;
}

/**
 * 簡易補完：fill 範囲の透明な画素（と、指定があれば暗い画素）を、元の絵の sample 位置の色1色で塗る。
 * セル塗りの絵なので、にじませるより1色で塗るほうがなじむ。
 * 塗った範囲の外周 3px には輪郭線（濃い色）を引き、切り絵の縁が浮かないようにする。
 */
function inpaint(data: Uint8ClampedArray, src: Uint8ClampedArray, spec: FillSpec): void {
  const W = 800;
  const H = 800;
  const fill = spec.mask ?? maskOf([spec.poly]);
  let r = 0, g = 0, b = 0, n = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const j = ((spec.sample[1] + dy) * W + spec.sample[0] + dx) * 4;
      r += src[j]!; g += src[j + 1]!; b += src[j + 2]!; n++;
    }
  }
  r /= n; g /= n; b /= n;
  if (spec.shade) {
    for (let i = 0; i < fill.length; i++) {
      if (!fill[i] || (data[i * 4 + 3] ?? 0) > 200) continue;
      const j = i * 4;
      data[j] = (r * 0.55 + src[j]! * 0.45) * 0.8;
      data[j + 1] = (g * 0.55 + src[j + 1]! * 0.45) * 0.8;
      data[j + 2] = (b * 0.55 + src[j + 2]! * 0.45) * 0.8;
      data[j + 3] = src[j + 3]!;
    }
    return;
  }
  const filled = new Uint8Array(W * H);
  for (let i = 0; i < fill.length; i++) {
    if (!fill[i]) continue;
    const a = data[i * 4 + 3]!;
    const dark = data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]! < 200;
    if (a > 200 && !(spec.replaceDark && dark)) continue;
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
    filled[i] = 1;
  }
  const R = 3;
  for (let i = 0; i < filled.length; i++) {
    if (!filled[i]) continue;
    const x = i % W;
    const y = (i / W) | 0;
    let edge = false;
    for (let dy = -R; dy <= R && !edge; dy++) {
      for (let dx = -R; dx <= R && !edge; dx++) {
        if (dx * dx + dy * dy > R * R) continue;
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if ((data[(yy * W + xx) * 4 + 3] ?? 0) < 100) edge = true;
      }
    }
    if (edge) {
      data[i * 4] = 20;
      data[i * 4 + 1] = 10;
      data[i * 4 + 2] = 12;
    }
  }
}

function dilate(m: Uint8Array, r: number): Uint8Array {
  const W = 800;
  const tmp = new Uint8Array(m.length);
  const out = new Uint8Array(m.length);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let d = -r; d <= r && !v; d++) {
        const xx = x + d;
        if (xx >= 0 && xx < W && m[y * W + xx]) v = 1;
      }
      tmp[y * W + x] = v;
    }
  }
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let d = -r; d <= r && !v; d++) {
        const yy = y + d;
        if (yy >= 0 && yy < W && tmp[yy * W + x]) v = 1;
      }
      out[y * W + x] = v;
    }
  }
  return out;
}

function cropToContent(src: HTMLCanvasElement, def: PartDef): PartImage {
  const ctx = src.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, 800, 800).data;
  let x0 = 800, y0 = 800, x1 = -1, y1 = -1;
  for (let y = 0; y < 800; y++) {
    for (let x = 0; x < 800; x++) {
      if ((d[(y * 800 + x) * 4 + 3] ?? 0) > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0) {
    x0 = 0; y0 = 0; x1 = 1; y1 = 1;
  }
  const c = document.createElement('canvas');
  c.width = x1 - x0 + 1;
  c.height = y1 - y0 + 1;
  c.getContext('2d')!.drawImage(src, -x0, -y0);
  return { def, canvas: c, ox: x0, oy: y0 };
}

/** 切り分け定義のある種族（種族ID → 定義）。ここに無い種族は今の1枚絵の動きのまま */
export const CUTOUT_RIGS: Record<string, RigDef> = {
  ...SPECIES_RIGS,
  '03': RIG_03
};

/** 試作ページ用（サル型） */
export const CUTOUT_RIG = RIG_03;

/** 切り分けの結果を種族・属性ごとに使い回す（切り分けは1回 0.1〜0.3 秒かかるため） */
const rigCache = new WeakMap<MonsterSprite, CutoutRig>();

/** このスプライトに切り絵の定義があれば切り分けて返す。無ければ null */
export function cutoutFor(sprite: MonsterSprite): CutoutRig | null {
  const def = CUTOUT_RIGS[sprite.snapshot.speciesId];
  if (!def) return null;
  const hit = rigCache.get(sprite);
  if (hit) return hit;
  try {
    const rig = new CutoutRig(sprite, def);
    rigCache.set(sprite, rig);
    return rig;
  } catch (e) {
    console.warn('切り絵の切り分けに失敗。1枚絵で表示します', e);
    return null;
  }
}

/**
 * スプライトを切り分けたパーツ一式。顔の表情が変わったら頭だけ切り直す。
 */
export class CutoutRig {
  readonly parts = new Map<PartId, PartImage>();
  private claimMasks = new Map<PartId, Uint8Array>();
  /** 頭の切り抜き型（表情が変わるたびに、これで合成済みスプライトから頭を抜き直す） */
  private headMask: HTMLCanvasElement | null = null;
  private headBox = { x: 0, y: 0, w: 1, h: 1 };

  constructor(
    readonly sprite: MonsterSprite,
    readonly def: RigDef = RIG_03
  ) {
    this.build();
  }

  private build(): void {
    const src = this.sprite.canvas;
    const srcData = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, 800, 800);
    const taken = new Uint8Array(800 * 800);
    // 1) 優先順に受け持ち範囲を確定（torso は残り全部）
    for (const def of this.def.parts) {
      let m: Uint8Array;
      if (def.claim) {
        m = maskOf([def.claim]);
        for (let i = 0; i < m.length; i++) if (taken[i]) m[i] = 0;
      } else if (def.id === 'torso') {
        m = new Uint8Array(800 * 800);
        for (let i = 0; i < m.length; i++) m[i] = taken[i] ? 0 : 1;
      } else {
        m = new Uint8Array(800 * 800);
      }
      for (let i = 0; i < m.length; i++) if (m[i]) taken[i] = 1;
      this.claimMasks.set(def.id, m);
    }
    // 2) 各パーツの画素を作る：受け持ち＋複製範囲 → 補完
    for (const def of this.def.parts) {
      this.parts.set(def.id, this.cutPart(def, srcData));
    }
    // 3) 頭の切り抜き型を作っておく
    const head = this.parts.get('head');
    const hdef = this.def.parts.find((p) => p.id === 'head');
    if (head && hdef && !hdef.fill) {
      const own = this.ownMask(hdef);
      const box = { x: head.ox, y: head.oy, w: head.canvas.width, h: head.canvas.height };
      const mc = document.createElement('canvas');
      mc.width = box.w;
      mc.height = box.h;
      const mctx = mc.getContext('2d')!;
      const img = mctx.createImageData(box.w, box.h);
      for (let y = 0; y < box.h; y++) {
        for (let x = 0; x < box.w; x++) {
          if (own[(y + box.y) * 800 + x + box.x]) img.data[(y * box.w + x) * 4 + 3] = 255;
        }
      }
      mctx.putImageData(img, 0, 0);
      this.headMask = mc;
      this.headBox = box;
    }
  }

  private ownMask(def: PartDef): Uint8Array {
    // 受け持ち範囲を少し広げて切る（隣のパーツと少し重ね、拡大縮小時に継ぎ目のすき間が見えないようにする）
    const claim = this.claimMasks.get(def.id)!;
    const own = def.overlapPx ? dilate(claim, def.overlapPx) : new Uint8Array(claim);
    const seam = this.def.autoSeam;
    if (def.underlap) {
      const u = maskOf(def.underlap);
      // 自動処理の種族では、複製するのは胴の絵だけ（腕などを複製すると、腕を動かした時に切れ端が残る）
      const torsoClaim = seam ? this.claimMasks.get('torso') : undefined;
      for (let i = 0; i < own.length; i++) if (u[i] && (!torsoClaim || torsoClaim[i])) own[i] = 1;
    }
    const order = this.def.drawOrder;
    if (seam && def.id !== 'torso' && def.claim && order.indexOf(def.id) < order.indexOf('torso')) {
      const torso = this.claimMasks.get('torso');
      if (torso) {
        // 胴と頭の絵を複製（頭が動いても、奥の翼などとの間にすき間が出ない）
        const head = def.id === 'head' ? undefined : this.claimMasks.get('head');
        const near = dilate(claim, seam.underlapPx);
        for (let i = 0; i < own.length; i++) if (near[i] && (torso[i] || head?.[i])) own[i] = 1;
      }
    }
    return own;
  }

  /** 胴の手前に描くパーツの関節まわりを、胴の色で埋める指定を作る */
  private autoTorsoFills(srcData: ImageData): FillSpec[] {
    const seam = this.def.autoSeam;
    const torso = this.claimMasks.get('torso');
    if (!seam || !torso) return [];
    const order = this.def.drawOrder;
    const ti = order.indexOf('torso');
    const s = srcData.data;
    const out: FillSpec[] = [];
    for (const p of this.def.parts) {
      if (p.id === 'torso' || p.id === 'collar' || !p.claim || order.indexOf(p.id) < ti) continue;
      // 関節に一番近い、胴の明るい画素を色見本にする（輪郭線の黒は避ける）
      let best: Pt | null = null;
      let bestD = Infinity;
      const [px, py] = p.pivot;
      const R = seam.fillR * 3;
      for (let y = Math.max(2, py - R); y < Math.min(798, py + R); y += 2) {
        for (let x = Math.max(2, px - R); x < Math.min(798, px + R); x += 2) {
          const i = y * 800 + x;
          if (!torso[i]) continue;
          // 周り 5×5 がすべて胴・不透明・暗すぎない
          let ok = true;
          for (let dy = -2; dy <= 2 && ok; dy++) {
            for (let dx = -2; dx <= 2 && ok; dx++) {
              const j = i + dy * 800 + dx;
              if (!torso[j] || s[j * 4 + 3]! < 250 || s[j * 4]! + s[j * 4 + 1]! + s[j * 4 + 2]! < 160) ok = false;
            }
          }
          if (!ok) continue;
          const d = (x - px) ** 2 + (y - py) ** 2;
          if (d < bestD) {
            bestD = d;
            best = [x, y];
          }
        }
      }
      if (!best) continue;
      // 胴との境目から fillR の幅の帯（そのパーツの範囲内・元の絵で不透明な所）を埋める
      const claim = this.claimMasks.get(p.id)!;
      const near = dilate(torso, seam.fillR);
      const band = new Uint8Array(800 * 800);
      const lim = (seam.fillR * 3) ** 2;
      for (let i = 0; i < band.length; i++) {
        if (!near[i] || !claim[i] || s[i * 4 + 3]! <= 200) continue;
        const x = i % 800;
        const y = (i / 800) | 0;
        if ((x - px) ** 2 + (y - py) ** 2 <= lim) band[i] = 1;
      }
      // 腕が胴の前に重なっている種族：腕の下（左右を他のパーツの絵にはさまれた所）も埋める。腕を動かしても胴に穴が開かない
      if (p.id !== 'head') {
        const SPAN = 220;
        for (let y = 0; y < 800; y++) {
          const row = y * 800;
          for (let x = 0; x < 800; x++) {
            const i = row + x;
            if (!claim[i] || s[i * 4 + 3]! <= 200 || band[i]) continue;
            let l = false;
            let r = false;
            for (let d = 1; d <= SPAN && !(l && r); d++) {
              if (!l && x - d >= 0 && !claim[i - d] && s[(i - d) * 4 + 3]! > 200) l = true;
              if (!r && x + d < 800 && !claim[i + d] && s[(i + d) * 4 + 3]! > 200) r = true;
            }
            if (l && r) band[i] = 1;
          }
        }
      }
      out.push({ poly: [], sample: best, mask: band, shade: true });
    }
    return out;
  }

  private cutPart(def: PartDef, srcData: ImageData): PartImage {
    const own = this.ownMask(def);
    const out = new ImageData(800, 800);
    const s = srcData.data;
    const o = out.data;
    for (let i = 0; i < own.length; i++) {
      if (!own[i]) continue;
      o[i * 4] = s[i * 4]!;
      o[i * 4 + 1] = s[i * 4 + 1]!;
      o[i * 4 + 2] = s[i * 4 + 2]!;
      o[i * 4 + 3] = s[i * 4 + 3]!;
    }
    for (const f of def.fill ?? []) inpaint(o, s, f);
    if (def.id === 'torso') for (const f of this.autoTorsoFills(srcData)) inpaint(o, s, f);
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 800;
    c.getContext('2d', { willReadFrequently: true })!.putImageData(out, 0, 0);
    return cropToContent(c, def);
  }

  /**
   * 合成済みスプライト（sprite.canvas）の今の顔で、頭を抜き直す。
   * 呼ぶ前に sprite.render(face) しておく。描画のたびに呼んでも軽い（画像2回の重ね描きだけ）。
   */
  refreshHead(): void {
    const head = this.parts.get('head');
    if (!head || !this.headMask) return;
    const b = this.headBox;
    const ctx = head.canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(this.sprite.canvas, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(this.headMask, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** 顔の状態を変えて頭だけ切り直す（口の開閉・まばたきなど） */
  setFace(face: FaceState): void {
    this.sprite.render(face);
    this.refreshHead();
  }
}

/** パーツごとの動き（ピボット中心の回転・移動・拡大） */
export interface PartXf {
  r: number;
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

export const IDENTITY_XF: PartXf = { r: 0, dx: 0, dy: 0, sx: 1, sy: 1 };

export type RigPose = Partial<Record<PartId, Partial<PartXf>>> & {
  /** 一番手前へ出すパーツ（腕を頭の上へ上げた時など） */
  front?: PartId[];
};

/** 親子関係をたどって、パーツの座標変換（スプライト座標→キャラ座標）を作る */
export function partMatrix(id: PartId, pose: RigPose, rigDef: RigDef = RIG_03): DOMMatrix {
  const def = rigDef.parts.find((p) => p.id === id);
  if (!def) return new DOMMatrix();
  const base = def.parent ? partMatrix(def.parent, pose, rigDef) : new DOMMatrix();
  const x: PartXf = { ...IDENTITY_XF, ...(pose[id] ?? {}) };
  if (id === 'collar') return base; // えり毛は胴と同じ動き
  const [px, py] = def.pivot;
  return base
    .translate(px + x.dx, py + x.dy)
    .rotate((x.r * 180) / Math.PI)
    .scale(x.sx, x.sy)
    .translate(-px, -py);
}

/** パーツの中の1点（スプライト座標）が、今の姿勢でどこにあるか */
export function pointOn(id: PartId, pose: RigPose, p: Pt, rigDef: RigDef = RIG_03): Pt {
  const m = partMatrix(id, pose, rigDef);
  const q = m.transformPoint(new DOMPoint(p[0], p[1]));
  return [q.x, q.y];
}

/** キャラの描画（ctx は呼び出し側で足元基準・スプライト座標系に合わせておく） */
export function drawRig(
  ctx: CanvasRenderingContext2D,
  rig: CutoutRig,
  pose: RigPose,
  opts: { guides?: boolean; explode?: number } = {}
): void {
  const explode = opts.explode ?? 0;
  const EXPLODE_DIR: Partial<Record<PartId, Pt>> = {
    head: [0, -1], armL: [-1, 0], armR: [1, 0], tail: [-1, -0.6], legL: [-0.4, 1], legR: [0.4, 1], wingL: [-1, -0.5], wingR: [1, -0.5]
  };
  const front = pose.front ?? [];
  const order = [...rig.def.drawOrder.filter((id) => !front.includes(id)), ...front];
  for (const id of order) {
    const part = rig.parts.get(id);
    if (!part) continue;
    const m = partMatrix(id, pose, rig.def);
    ctx.save();
    const dir = EXPLODE_DIR[id];
    if (explode && dir) ctx.translate(dir[0] * explode, dir[1] * explode);
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(part.canvas, part.ox, part.oy);
    if (opts.guides && id !== 'collar') {
      const def = part.def;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0, 200, 255, 0.9)';
      ctx.strokeRect(part.ox, part.oy, part.canvas.width, part.canvas.height);
      ctx.fillStyle = '#ff2d6f';
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      ctx.arc(def.pivot[0], def.pivot[1], 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}
