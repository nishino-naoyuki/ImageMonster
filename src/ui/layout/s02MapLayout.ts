/**
 * S02 地図の配置データ（1280×720 座標）。
 *
 * 【暫定】文字の入っていない地図素材がまだ無いため、S02-B・S02-C の画面イメージ（ChatGPT 作成、採用方向）を
 * 地図レイヤとしてそのまま使い、画像に描かれた島・地区名の位置に操作できる当たり判定を重ねている。
 * 座標は画面イメージを目視で計測した値（2026-12-11）。地図素材を差し替えるときは、この表だけを直す。
 */

export interface MapHotspot {
  /** 当たり判定の中心（地区名・地域名ラベルの位置） */
  x: number;
  y: number;
}

/** 地域ID（regions_districts.json の id）→ 全国マップ（S02-B）上の島ラベル位置と当たり判定の楕円 */
export const S02B_REGION_SPOTS: Record<
  string,
  { label: MapHotspot; hit: { cx: number; cy: number; rx: number; ry: number }; icon: string; color: string }
> = {
  normitia: { label: { x: 498, y: 152 }, hit: { cx: 460, cy: 170, rx: 175, ry: 90 }, icon: '❄', color: '#3fa9f5' },
  bandria: { label: { x: 410, y: 384 }, hit: { cx: 400, cy: 360, rx: 105, ry: 85 }, icon: '🏙', color: '#2f6fd6' },
  alcent: { label: { x: 672, y: 322 }, hit: { cx: 640, cy: 320, rx: 150, ry: 120 }, icon: '⛰', color: '#f06a00' },
  miyakol: { label: { x: 905, y: 374 }, hit: { cx: 885, cy: 350, rx: 90, ry: 65 }, icon: '⛩', color: '#7c4dde' },
  sanyol: { label: { x: 1090, y: 216 }, hit: { cx: 1015, cy: 260, rx: 160, ry: 70 }, icon: '🍃', color: '#2fa84f' },
  shicorte: { label: { x: 888, y: 494 }, hit: { cx: 845, cy: 495, rx: 100, ry: 55 }, icon: '〰', color: '#1f8fe0' },
  tsukushion: { label: { x: 1152, y: 452 }, hit: { cx: 1110, cy: 465, rx: 140, ry: 95 }, icon: '✿', color: '#e0418f' }
};

/** 地域ID → S02-C 地域マップ画像と、地区ID → 地区名ラベルの位置 */
export const S02C_REGION_MAPS: Record<string, { image: string; districts: Record<string, MapHotspot> }> = {
  normitia: {
    image: '/assets/s02/s02c_normitia.jpg',
    districts: {
      D01: { x: 650, y: 170 },
      D02: { x: 915, y: 208 },
      D03: { x: 730, y: 265 },
      D04: { x: 932, y: 330 },
      D05: { x: 785, y: 375 },
      D06: { x: 757, y: 468 },
      D07: { x: 945, y: 525 }
    }
  },
  bandria: {
    image: '/assets/s02/s02c_bandria.jpg',
    districts: {
      D08: { x: 807, y: 318 },
      D09: { x: 1092, y: 327 },
      D10: { x: 1008, y: 463 },
      D11: { x: 552, y: 355 },
      D12: { x: 622, y: 183 },
      D13: { x: 958, y: 202 },
      D14: { x: 693, y: 478 }
    }
  },
  alcent: {
    image: '/assets/s02/s02c_alcent.jpg',
    districts: {
      D15: { x: 637, y: 186 },
      D16: { x: 931, y: 214 },
      D17: { x: 730, y: 276 },
      D18: { x: 962, y: 316 },
      D19: { x: 570, y: 368 },
      D20: { x: 771, y: 382 },
      D21: { x: 1052, y: 410 },
      D22: { x: 636, y: 480 },
      D23: { x: 948, y: 502 }
    }
  },
  miyakol: {
    image: '/assets/s02/s02c_miyakol.jpg',
    districts: {
      D24: { x: 868, y: 490 },
      D25: { x: 780, y: 312 },
      D26: { x: 1023, y: 328 },
      D27: { x: 630, y: 388 },
      D28: { x: 522, y: 274 },
      D29: { x: 688, y: 160 },
      D30: { x: 978, y: 182 }
    }
  },
  sanyol: {
    image: '/assets/s02/s02c_sanyol.jpg',
    districts: {
      D31: { x: 640, y: 205 },
      D32: { x: 968, y: 236 },
      D33: { x: 795, y: 328 },
      D34: { x: 606, y: 445 },
      D35: { x: 987, y: 462 }
    }
  },
  shicorte: {
    image: '/assets/s02/s02c_shicorte.jpg',
    districts: {
      D36: { x: 625, y: 240 },
      D37: { x: 968, y: 218 },
      D38: { x: 660, y: 383 },
      D39: { x: 985, y: 425 }
    }
  },
  tsukushion: {
    image: '/assets/s02/s02c_tsukushion.jpg',
    districts: {
      D40: { x: 663, y: 216 },
      D41: { x: 923, y: 205 },
      D42: { x: 588, y: 303 },
      D43: { x: 840, y: 302 },
      D44: { x: 1063, y: 328 },
      D45: { x: 575, y: 400 },
      D46: { x: 810, y: 440 },
      D47: { x: 1003, y: 482 }
    }
  }
};
