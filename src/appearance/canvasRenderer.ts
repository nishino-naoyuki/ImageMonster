import { isPartPaired } from '../core/appearance/appearanceGenetics.ts';
import { withFaceLayoutFix } from '../core/appearance/faceLayoutFix.ts';
import type {
  AppearancePartCategory,
  BodyAssetDef,
  CommonPartDef,
  MonsterAppearanceSnapshot
} from '../core/types/appearance.ts';

const DRAW_ORDER: AppearancePartCategory[] = [
  'ears',
  'horns',
  'crests',
  'eyes',
  'noses',
  'mouths'
];

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src);
  if (cached) return cached;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
  imageCache.set(src, p);
  return p;
}

export async function renderMonsterAppearance(params: {
  canvas: HTMLCanvasElement;
  snapshot: MonsterAppearanceSnapshot;
  body: BodyAssetDef;
  commonParts: Record<string, CommonPartDef>;
  assetBaseUrl?: string;
}): Promise<void> {
  const { canvas, body, commonParts, assetBaseUrl = '/assets/appearance/' } = params;
  // 顔の置き場所の直し（古いセーブのモンスターにも効かせる）
  const snapshot = withFaceLayoutFix(params.snapshot);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const baseImg = await loadImage(assetBaseUrl + body.file);
  const layers = await Promise.all(
    DRAW_ORDER.map(async (k) => {
      const p = snapshot.profile[k];
      if (!p || p.id === 'none') return null;
      const def = commonParts[p.id];
      if (!def) return null;
      const img = await loadImage(assetBaseUrl + def.file);
      return { category: k, placement: p, def, img };
    })
  );

  ctx.clearRect(0, 0, 800, 800);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    baseImg,
    body.sourceCrop[0],
    body.sourceCrop[1],
    body.sourceCrop[2],
    body.sourceCrop[3],
    body.destinationRect[0],
    body.destinationRect[1],
    body.destinationRect[2],
    body.destinationRect[3]
  );

  const f = snapshot.layout.faceWidth / 100;

  for (const layer of layers) {
    if (!layer) continue;
    const { category, placement, def, img } = layer;
    const anchor = snapshot.layout.anchors[category];
    const cx = anchor[0] + placement.x * f;
    const cy = anchor[1] + placement.y * f;
    const targetW = placement.w * f;
    const rad = (placement.a * Math.PI) / 180;

    const drawPiece = (
      bb: [number, number, number, number],
      px: number,
      ang: number,
      ww: number
    ) => {
      const bw = bb[2] - bb[0];
      const bh = bb[3] - bb[1];
      if (bw <= 0 || bh <= 0 || ww <= 0) return;
      const hh = (ww * bh) / bw;
      ctx.save();
      ctx.translate(px, cy);
      ctx.rotate(ang);
      ctx.drawImage(img, bb[0], bb[1], bw, bh, -ww / 2, -hh / 2, ww, hh);
      ctx.restore();
    };

    const paired = isPartPaired(category, placement.id, placement.layout, commonParts);
    if (paired && def.halves.length === 2) {
      const ew = targetW / 2;
      const offset = (ew + placement.gap * f) / 2;
      drawPiece(def.halves[0]!, cx - offset, -rad, ew);
      drawPiece(def.halves[1]!, cx + offset, rad, ew);
    } else {
      drawPiece(def.bounds, cx, rad, targetW);
    }
  }
}
