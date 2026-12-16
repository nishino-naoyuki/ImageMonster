/**
 * 大会ごとのスタジアム背景画像（2026-12-12 DEC-20261212-46）。
 * 置き場所：public/stadium/<名前>.png（.jpg も可）。無い画像は、次の候補 → 絵で描いた夜のスタジアムの順に使う。
 *
 * | 大会 | ファイル名 | 次の候補 |
 * |---|---|---|
 * | 通常の地区大会 ランクA〜G | district_a 〜 district_g | district |
 * | 月例の地区大会 | district_monthly | district |
 * | 地区予選（夏・冬の予選） | qualifier | district |
 * | 地域大会 | regional | national |
 * | 全国大会 | national | — |
 * | 世界大会 | world | national |
 *
 * 画像の上に石の円形リングを描き重ねる。リングまで描き込んだ画像を使うときは、名前の後ろに「_full」を付ける
 * （例：national_full.png）。_full があればそちらを優先し、リングは描き重ねない。
 *
 * public/stadium/stadiums.json に画像ごとの「リングの床の位置」を書くと、その画像はリングまで描いた画像として扱い、
 * 床がゲームのリング（モンスターの動ける範囲）にぴったり重なるように位置と大きさを合わせて描く（2026-12-12）。
 */
import type { Bracket } from '../core/game/tournament.ts';

const EXTS = ['png', 'jpg'] as const;

export function stadiumKeys(b: Pick<Bracket, 'kind' | 'rankIndex'>): string[] {
  switch (b.kind) {
    case 'normal': {
      const r = 'abcdefg'[Math.max(0, Math.min(6, b.rankIndex ?? 6))]!;
      return [`district_${r}`, 'district'];
    }
    case 'monthly':
      return ['district_monthly', 'district'];
    case 'qualifier':
    case 'winterRegionalQ':
      return ['qualifier', 'district'];
    case 'regional':
      return ['regional', 'national'];
    case 'national':
      return ['national'];
    case 'world':
      return ['world', 'national'];
    default:
      return ['district'];
  }
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

type Floor = [number, number, number, number];
type Manifest = Record<string, { file?: string; floor?: Floor; size?: [number, number]; crowd?: number[] } | string>;
let manifestP: Promise<Manifest> | null = null;
/** public/stadium/stadiums.json（画像ごとのファイル名と、画像の中のリングの床の位置）。無ければ空 */
function manifest(): Promise<Manifest> {
  manifestP ??= fetch('/stadium/stadiums.json')
    .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : {}))
    .catch(() => ({}));
  return manifestP;
}

export interface StadiumImage {
  img: HTMLImageElement;
  /** リングまで描き込んだ画像か（true ならリングを描き重ねない） */
  full: boolean;
  /** 画像の中のリングの床 [中心x, 中心y, 横半径, 縦半径]（画像 px）。あればゲームのリングに合わせて描く */
  floor: [number, number, number, number] | null;
  /** 観客席の帯 [上y, 下y, 除く左x, 除く右x]（画像 px）。観客エフェクトを置く場所 */
  crowd: number[] | null;
  key: string;
}

/** 候補を順に探して、最初に見つかった画像を返す。stadiums.json に載っていればその指定を使う */
export async function loadStadium(keys: string[]): Promise<StadiumImage | null> {
  const mf = await manifest();
  for (const key of keys) {
    const ent = mf[key];
    if (ent && typeof ent === 'object') {
      const img = await loadImage(`/stadium/${ent.file ?? `${key}.png`}`);
      if (img) {
        // 測ったときと同じ大きさの画像なら書いてある床の位置を使い、違えば（差し替えた画像）自動で探す
        const same = !ent.size || (ent.size[0] === img.naturalWidth && ent.size[1] === img.naturalHeight);
        const floor = ent.floor && same ? ent.floor : detectFloor(img);
        return { img, full: !!floor, floor, crowd: same && ent.crowd ? ent.crowd : null, key };
      }
    }
    for (const full of [true, false]) {
      for (const ext of EXTS) {
        const name = `${key}${full ? '_full' : ''}`;
        const img = await loadImage(`/stadium/${name}.${ext}`);
        if (!img) continue;
        const floor = detectFloor(img);
        if (floor) return { img, full: true, floor, crowd: null, key: name };
        return { img, full, floor: null, crowd: null, key: name };
      }
    }
  }
  return null;
}

/**
 * 画像の中のリングの砂の床を自動で探す（縮小して砂色の画素の一番大きなかたまりを楕円とみなす）。
 * 見つからない・形が楕円らしくないときは null。
 */
export function detectFloor(img: HTMLImageElement): Floor | null {
  try {
    const W = 480;
    const H = Math.round((img.naturalHeight * W) / img.naturalWidth);
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data;
    const mask = new Uint8Array(W * H);
    for (let y = Math.floor(H * 0.33); y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = px[i]!;
        const gg = px[i + 1]!;
        const b = px[i + 2]!;
        if (r > 170 && gg > 135 && b > 80 && r - b > 45 && r - b < 130 && r >= gg && gg > b) mask[y * W + x] = 1;
      }
    }
    // 一番大きなかたまり
    const lab = new Int32Array(W * H);
    let best = 0;
    let bestN = 0;
    let cur = 0;
    const stack: number[] = [];
    for (let p = 0; p < W * H; p++) {
      if (!mask[p] || lab[p]) continue;
      cur++;
      let n = 0;
      stack.push(p);
      lab[p] = cur;
      while (stack.length) {
        const q = stack.pop()!;
        n++;
        const qx = q % W;
        for (const nb of [q - W, q + W, qx > 0 ? q - 1 : -1, qx < W - 1 ? q + 1 : -1]) {
          if (nb >= 0 && nb < W * H && mask[nb] && !lab[nb]) {
            lab[nb] = cur;
            stack.push(nb);
          }
        }
      }
      if (n > bestN) {
        bestN = n;
        best = cur;
      }
    }
    if (bestN < W * H * 0.05) return null;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let p = 0; p < W * H; p++) {
      if (lab[p] === best) {
        xs.push(p % W);
        ys.push(Math.floor(p / W));
      }
    }
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const pct = (arr: number[], q: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * q)))]!;
    const x0 = pct(xs, 0.005);
    const x1 = pct(xs, 0.995);
    const y0 = pct(ys, 0.005);
    const y1 = pct(ys, 0.995);
    const rx = (x1 - x0) / 2;
    const ry = (y1 - y0) / 2;
    const fill = bestN / (Math.PI * rx * ry);
    if (rx < W * 0.15 || ry < 5 || fill < 0.8 || fill > 1.25 || ry / rx > 0.6) return null;
    const s = img.naturalWidth / W;
    return [Math.round(((x0 + x1) / 2) * s), Math.round(((y0 + y1) / 2) * s), Math.round(rx * s), Math.round(ry * s)];
  } catch {
    return null;
  }
}
