/**
 * S03 ホームで、モンスターが歩く道（1280×720 座標）。2026-12-13、DEC-20261213-13。季節の背景（DEC 背景差分）も同じ構図なのでそのまま使える。
 * 下絵（public/assets/s03/background.jpg）の土の道を目で測った値。施設の絵に隠れない部分だけを通す。
 *
 * 現役は道（ROAD_ROUTES）、幼年・引退は区画の中（WANDER_ZONES）を歩く（DEC-20261213-13）。
 */

export type Pt = readonly [x: number, y: number];

/** 噴水を囲む輪の道（時計回り）。中心 (648, 365) */
function ring(cx: number, cy: number, rx: number, ry: number, n: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
  }
  return pts;
}

export interface WalkRoute {
  id: string;
  /** 折れ線。loop なら最後の点から最初の点へ戻る。そうでなければ端で折り返す */
  points: Pt[];
  loop: boolean;
}

export const ROAD_ROUTES: WalkRoute[] = [
  { id: 'fountain-ring', points: ring(648, 368, 192, 78, 28), loop: true },
  // 輪の下から入口（画面下中央）へ下りる道
  {
    id: 'gate',
    points: [
      [648, 446],
      [640, 520],
      [636, 590],
      [640, 640]
    ],
    loop: false
  },
  // 輪の左下から左手前（ベンチのあたり）へ
  {
    id: 'left-lower',
    points: [
      [500, 420],
      [440, 490],
      [380, 520],
      [330, 535]
    ],
    loop: false
  },
  // 輪の右下から右手前へ
  {
    id: 'right-lower',
    points: [
      [800, 420],
      [850, 490],
      [920, 525],
      [980, 540]
    ],
    loop: false
  }
];

/** 道の長さと、距離 d の位置・進む向き */
export class RouteWalker {
  private readonly seg: number[] = [];
  readonly length: number;
  constructor(readonly route: WalkRoute) {
    const p = route.points;
    const n = route.loop ? p.length : p.length - 1;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const a = p[i]!;
      const b = p[(i + 1) % p.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.seg.push(l);
      total += l;
    }
    this.length = total;
  }

  /** d は 0〜length（折り返しの道は 0〜2·length を往復として扱う） */
  at(d: number): { x: number; y: number; dx: number } {
    const L = this.length;
    let dist: number;
    let dir = 1;
    if (this.route.loop) {
      dist = ((d % L) + L) % L;
    } else {
      const m = ((d % (2 * L)) + 2 * L) % (2 * L);
      dist = m <= L ? m : 2 * L - m;
      dir = m <= L ? 1 : -1;
    }
    const p = this.route.points;
    for (let i = 0; i < this.seg.length; i++) {
      const l = this.seg[i]!;
      if (dist <= l || i === this.seg.length - 1) {
        const a = p[i]!;
        const b = p[(i + 1) % p.length]!;
        const t = l > 0 ? Math.min(1, dist / l) : 0;
        return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) * dir };
      }
      dist -= l;
    }
    const a = p[0]!;
    return { x: a[0], y: a[1], dx: 1 };
  }

  /** 往復の道は 2 倍の長さで一周 */
  get cycle(): number {
    return this.route.loop ? this.length : this.length * 2;
  }
}

/** 矩形 [x, y, 幅, 高さ]（足もとの位置がこの中に入る） */
export type Zone = readonly [x: number, y: number, w: number, h: number];

/**
 * 区画の中を歩き回る場所（2026-12-13）。施設の絵（Lv1）を重ねた全景で測った、建物・干し草に足がかからない芝の部分。
 * - ranch：育成牧場の囲いの中。幼年がちょこちょこ歩き回る
 * - breeding：繁殖繋養施設（温室）の左右の芝。引退したモンスターがのんびり過ごす
 */
export const WANDER_ZONES: Record<'ranch' | 'breeding', Zone[]> = {
  ranch: [
    [122, 214, 330, 28],
    [120, 192, 92, 22],
    [410, 196, 44, 20]
  ],
  breeding: [
    [846, 410, 84, 84],
    [1106, 410, 92, 78]
  ]
};

/** ゾーンのどこかの点（広いゾーンほど選ばれやすい） */
export function randomPointIn(zones: Zone[], rnd: () => number = Math.random): { x: number; y: number } {
  const total = zones.reduce((a, z) => a + z[2] * z[3], 0);
  let r = rnd() * total;
  for (const z of zones) {
    r -= z[2] * z[3];
    if (r <= 0) return { x: z[0] + rnd() * z[2], y: z[1] + rnd() * z[3] };
  }
  const z = zones[0]!;
  return { x: z[0] + z[2] / 2, y: z[1] + z[3] / 2 };
}
