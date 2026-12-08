import type { AppearanceElementId } from '../types/appearance.ts';

export type ImpressionKind = 'cute' | 'cool' | 'creepy';

export interface PhotoImpressionScores {
  cute: number;
  cool: number;
  creepy: number;
  dominant: ImpressionKind;
}

export interface PhotoColorFeatures {
  dominantColorsHex: string[];
  meanHue: number;
  meanSat: number;
  meanVal: number;
  contrast: number;
  edgeDensity: number;
  /** 8属性スコア（0:fire, 1:water, 2:grass, 3:lightning, 4:earth, 5:light, 6:dark, 7:neutral） */
  attributeScores: [number, number, number, number, number, number, number, number];
  recommendedColoredAttrId: number;
  recommended8AttrId: number;
}

export interface PhotoAnalysisResult {
  photoHashHex: string;
  byteLength: number;
  color: PhotoColorFeatures;
  impression: PhotoImpressionScores;
}

const COLORED_ATTR_TO_ELEMENT: Record<number, AppearanceElementId> = {
  0: 'fire',
  1: 'water',
  2: 'grass',
  3: 'lightning',
  4: 'earth',
  5: 'light',
  6: 'dark'
};

export function attrIdToAppearanceElement(
  attrId: number,
  fallbackDigestByte = 0
): AppearanceElementId {
  const mapped = COLORED_ATTR_TO_ELEMENT[attrId];
  if (mapped) return mapped;
  const idx = fallbackDigestByte % 7;
  return COLORED_ATTR_TO_ELEMENT[idx] ?? 'water';
}

function rgbToHsv(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d > 1e-6) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function toHexColor(r: number, g: number, b: number): string {
  return (
    '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0')
  );
}

/**
 * 縮小RGBAピクセル配列から色ヒストグラム・8属性スコア・軽量印象スコア（かわいい/かっこいい/不気味）を抽出する。
 * 純粋関数のため DOM 非依存で単体テスト可能。
 */
export function analyzeRgbaPixels(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): { color: PhotoColorFeatures; impression: PhotoImpressionScores } {
  const pixelCount = Math.max(1, Math.min(width * height, Math.floor(rgba.length / 4)));
  const attrScores: [number, number, number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0, 0, 0
  ];
  const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();

  let sinSum = 0;
  let cosSum = 0;
  let satSum = 0;
  let valSum = 0;
  let valSqSum = 0;
  let validCount = 0;
  let warmPastelRatio = 0;
  let sharpVividRatio = 0;
  let eerieToneRatio = 0;

  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4;
    const r = rgba[base] ?? 0;
    const g = rgba[base + 1] ?? 0;
    const b = rgba[base + 2] ?? 0;
    const a = rgba[base + 3] ?? 255;
    if (a < 32) continue;

    validCount++;
    const [h, s, v] = rgbToHsv(r, g, b);
    const rad = (h * Math.PI) / 180;
    sinSum += Math.sin(rad) * s;
    cosSum += Math.cos(rad) * s;
    satSum += s;
    valSum += v;
    valSqSum += v * v;

    // 量子化パレット集計（上位5色抽出用）
    const key = ((r >>> 4) << 8) | ((g >>> 4) << 4) | (b >>> 4);
    const prev = buckets.get(key);
    if (prev) {
      prev.count++;
      prev.rSum += r;
      prev.gSum += g;
      prev.bSum += b;
    } else {
      buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }

    // 8属性分類（暫定ヒューリスティック：OPEN-S01）
    if (v <= 0.2) {
      attrScores[6] += 1.0; // 闇
    } else if (v >= 0.82 && s <= 0.24) {
      attrScores[5] += 1.0; // 光
    } else if (s <= 0.14) {
      attrScores[7] += 1.0; // 無（中間無彩色）
      if (v >= 0.6) attrScores[5] += 0.35;
      else attrScores[6] += 0.35;
    } else if (h < 22 || h >= 336) {
      attrScores[0] += 0.7 + 0.5 * s; // 炎
    } else if (h >= 22 && h < 46) {
      if (v < 0.62 || s < 0.55) {
        attrScores[4] += 0.9; // 地（茶・黄土・テラコッタ）
      } else {
        attrScores[0] += 0.55;
        attrScores[3] += 0.45;
      }
    } else if (h >= 46 && h < 72) {
      if (v >= 0.55) attrScores[3] += 0.8 + 0.4 * s; // 雷
      else attrScores[4] += 0.8; // 地
    } else if (h >= 72 && h < 168) {
      attrScores[2] += 0.8 + 0.4 * s; // 草
    } else if (h >= 168 && h < 256) {
      attrScores[1] += 0.8 + 0.4 * s; // 水
    } else {
      // 256..336（紫・マゼンタ帯）
      if (v < 0.62) {
        attrScores[6] += 0.95; // 闇
      } else {
        attrScores[5] += 0.5;
        attrScores[6] += 0.5;
      }
    }

    // 印象特徴カウンタ
    if (v >= 0.58 && s >= 0.15 && s <= 0.72 && (h <= 70 || h >= 290 || (h >= 150 && h <= 210))) {
      warmPastelRatio++;
    }
    if (s >= 0.58 && (v >= 0.65 || v <= 0.35)) {
      sharpVividRatio++;
    }
    if (v <= 0.35 || (h >= 255 && h <= 325) || (h >= 85 && h <= 140 && v <= 0.55)) {
      eerieToneRatio++;
    }
  }

  const denom = Math.max(1, validCount);
  const meanSat = satSum / denom;
  const meanVal = valSum / denom;
  const varianceVal = Math.max(0, valSqSum / denom - meanVal * meanVal);
  const contrast = Math.min(1, Math.sqrt(varianceVal) * 2.5);
  let meanHue = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  if (meanHue < 0) meanHue += 360;

  // 簡易エッジ密度（隣接輝度差）
  let edgeAcc = 0;
  let edgeSamples = 0;
  if (width >= 2 && height >= 2) {
    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const idx = (y * width + x) * 4;
        const right = idx + 4;
        const down = idx + width * 4;
        const lum = ((rgba[idx] ?? 0) * 3 + (rgba[idx + 1] ?? 0) * 6 + (rgba[idx + 2] ?? 0)) / 2550;
        const lumR = ((rgba[right] ?? 0) * 3 + (rgba[right + 1] ?? 0) * 6 + (rgba[right + 2] ?? 0)) / 2550;
        const lumD = ((rgba[down] ?? 0) * 3 + (rgba[down + 1] ?? 0) * 6 + (rgba[down + 2] ?? 0)) / 2550;
        edgeAcc += Math.abs(lum - lumR) + Math.abs(lum - lumD);
        edgeSamples++;
      }
    }
  }
  const edgeDensity = edgeSamples > 0 ? Math.min(1, (edgeAcc / edgeSamples) * 3.0) : 0.25;

  // スコア正規化（合計100%）
  const totalAttrScore = attrScores.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < 8; i++) {
    attrScores[i] = Math.round((attrScores[i]! / totalAttrScore) * 1000) / 10;
  }

  let bestColored = 0;
  for (let i = 1; i < 7; i++) {
    if (attrScores[i]! > attrScores[bestColored]!) bestColored = i;
  }
  let best8 = bestColored;
  if (attrScores[7]! > attrScores[bestColored]!) best8 = 7;

  const sortedPalette = [...buckets.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[0] - b[0])
    .slice(0, 5)
    .map(([, b]) =>
      toHexColor(
        Math.round(b.rSum / b.count),
        Math.round(b.gSum / b.count),
        Math.round(b.bSum / b.count)
      )
    );

  // 軽量印象評価（かわいい・かっこいい・不気味 0〜100：SPK-02 / OPEN-S01）
  const cuteRaw =
    30 +
    (warmPastelRatio / denom) * 45 +
    meanVal * 25 -
    edgeDensity * 15 -
    Math.max(0, contrast - 0.55) * 20;
  const coolRaw =
    25 +
    (sharpVividRatio / denom) * 35 +
    contrast * 28 +
    edgeDensity * 22 +
    meanSat * 12;
  const creepyRaw =
    20 +
    (eerieToneRatio / denom) * 42 +
    (1 - meanVal) * 24 +
    contrast * 16 +
    edgeDensity * 10;

  const clampScore = (n: number) => Math.max(5, Math.min(100, Math.round(n)));
  const cute = clampScore(cuteRaw);
  const cool = clampScore(coolRaw);
  const creepy = clampScore(creepyRaw);

  let dominant: ImpressionKind = 'cute';
  if (cool > cute && cool >= creepy) dominant = 'cool';
  else if (creepy > cute && creepy > cool) dominant = 'creepy';

  return {
    color: {
      dominantColorsHex: sortedPalette.length > 0 ? sortedPalette : ['#808080'],
      meanHue: Math.round(meanHue * 10) / 10,
      meanSat: Math.round(meanSat * 1000) / 1000,
      meanVal: Math.round(meanVal * 1000) / 1000,
      contrast: Math.round(contrast * 1000) / 1000,
      edgeDensity: Math.round(edgeDensity * 1000) / 1000,
      attributeScores: attrScores,
      recommendedColoredAttrId: bestColored,
      recommended8AttrId: best8
    },
    impression: {
      cute,
      cool,
      creepy,
      dominant
    }
  };
}
