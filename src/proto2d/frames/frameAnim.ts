/**
 * コマ割りアニメをバトル画面で使うための部品（2026-12-13 追加）。
 *
 * 素材：public/sprites/frames_gpt/{種族ID}/
 *   {ID}_{属性}_walk.png（8コマ）・{ID}_{属性}_punch.png（6コマ）・{ID}_{属性}_special.png（8コマ）・{ID}.json
 *   1コマ 512×512、足の裏 y=footY、体の中心 x=centerX、右向き、顔は描かれていない。
 *
 * 描き方：コマの絵をボディ画像と同じ 800×800 の座標へ拡大して置き、その上に MonsterSprite.faceCanvas
 * （顔パーツだけの絵）を、JSON の face[動き][コマ] = [横ずれ, 縦ずれ, 回転] だけずらして重ねる。
 * 800 座標へ置くので、バトル画面のほかの処理（大きさ・向き・残像・白フラッシュ・傾き）はそのまま使える。
 */
import type { AppearanceElementId } from '../../core/types/appearance.ts';
import type { ActionKind } from '../motion.ts';
import type { MonsterSprite } from '../monsterSprite.ts';
import { frameAt, loadFrameSet, type FrameAction, type FrameSet } from './frameSprite.ts';

/** 素材のフォルダ（public/sprites/ の下） */
export const FRAMES_DIR = 'frames_gpt';

/** 1体ぶんのコマ割りアニメ */
export interface FrameAnim {
  set: FrameSet;
  /** コマの絵の縮尺（元のボディ画像 → コマ）。仕様では 0.64 だが、素材によって少し小さいものがある */
  k: number;
  /** コマ px → スプライト（800×800）座標：x' = sx·x + tx、y' = sy·y + ty */
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  /** 顔の基準点（目のアンカー）を、元のボディ画像を 0.64 倍に縮めた座標にしたもの（コマ px） */
  anchor512: { x: number; y: number };
}

/** いま見せるコマ */
export interface FramePick {
  action: FrameAction;
  frame: number;
}

const setCache = new Map<string, Promise<FrameSet | null>>();

type FaceTable = FrameSet['def']['face'];
let faceFixP: Promise<Record<string, Partial<FaceTable>>> | null = null;
/**
 * 顔の位置の補正値（public/sprites/frames_gpt/face_fix.json）。
 * 素材の JSON の face は種族によって 20〜30px（コマ px）ずれていたので、各コマの「顔の空白部分」の位置を
 * 画像から測りなおした値（2026-12-13）。空白部分をうまく測れなかった種族は入っていない（JSON のまま）。
 */
function loadFaceFix(): Promise<Record<string, Partial<FaceTable>>> {
  faceFixP ??= fetch(`/sprites/${FRAMES_DIR}/face_fix.json`)
    .then((r) => r.json())
    .then((j: { species?: Record<string, Partial<FaceTable>> }) => j.species ?? {})
    .catch(() => ({}));
  return faceFixP;
}

type Crop = [number, number, number, number];
let fireCropsP: Promise<Map<string, { src: Crop; dst: Crop }>> | null = null;
/**
 * 炎属性のボディ画像の切り抜き範囲（種族ID → sourceCrop / destinationRect）。
 * コマの絵は全属性で同じ形（色ちがい）で、炎のボディ画像に合わせて作られている。
 * 属性ごとのボディ画像は炎の画像と形・大きさが少しちがう種族（07・09・17 など）があるので、
 * 顔の位置は炎のボディ画像を基準に求める。
 */
function loadFireCrops(): Promise<Map<string, { src: Crop; dst: Crop }>> {
  fireCropsP ??= fetch('/master/appearance/assets.json')
    .then((r) => r.json())
    .then((j: { bodies: { speciesId: string; element: string; sourceCrop: Crop; destinationRect: Crop }[] }) => {
      const m = new Map<string, { src: Crop; dst: Crop }>();
      for (const b of j.bodies) if (b.element === 'fire') m.set(b.speciesId, { src: b.sourceCrop, dst: b.destinationRect });
      return m;
    })
    .catch(() => new Map());
  return fireCropsP;
}

/** 種族・属性のコマ割り素材を読む。無ければ null（その種族は切り絵か1枚絵で動かす） */
export function loadFrameSetCached(speciesId: string, element: AppearanceElementId): Promise<FrameSet | null> {
  const key = `${speciesId}_${element}`;
  let p = setCache.get(key);
  if (!p) {
    p = Promise.all([loadFrameSet(FRAMES_DIR, speciesId, element), loadFaceFix()])
      .then(([s, fix]) => {
        if (!(s.sheets.walk && s.sheets.punch && s.sheets.special)) return null;
        // 顔の位置の補正値があれば、JSON の face をそれで置きかえる
        const f = fix[speciesId];
        if (f) s.def.face = { ...s.def.face, ...f };
        return s;
      })
      .catch(() => null);
    setCache.set(key, p);
  }
  return p;
}

/**
 * 絵の縮尺が仕様（0.64）より小さい種族。v2 素材を元のボディ画像と比べて測った値（2026-12-13、縦横とも一致）。
 * 03・18・19・20 は、腕を突き出すコマが枠からはみ出さないように全体を縮めてある。
 */
const ART_SCALE: Record<string, number> = { '03': 0.606, '18': 0.595, '19': 0.584, '20': 0.59 };

/**
 * スプライト（ボディの大きさ）に合わせたコマ割りアニメを作る。素材が無ければ null。
 *
 * 座標の関係：
 *   元のボディ画像（bodies/{ID}/{ID}_{属性}.png、800×800）を 0.64 倍に縮め、足の裏を y=footY にそろえたものがコマの絵。
 *   ゲームのスプライトは、元のボディ画像の sourceCrop を destinationRect へ拡大して置いている（小さい種族は大きく）。
 *   なので「コマ → 元のボディ画像 → スプライト」の順に変換する。
 */
export async function loadFrameAnim(sprite: MonsterSprite, anchor: { x: number; y: number }): Promise<FrameAnim | null> {
  const set = await loadFrameSetCached(sprite.snapshot.speciesId, sprite.snapshot.element);
  if (!set || !set.sheets.walk) return null;
  const def = set.def;
  const { sourceCrop: src, destinationRect: dst } = sprite.body;
  // 元画像 → スプライトの倍率
  const cx = dst[2] / Math.max(1, src[2]);
  const cy = dst[3] / Math.max(1, src[3]);
  // スプライトの外接矩形（ボディだけ）を元画像の座標に戻す
  const rawBottom = src[1] + (sprite.bbox.y1 - dst[1]) / cy;
  const k = ART_SCALE[sprite.snapshot.speciesId] ?? 0.64;
  // コマ (fx, fy) → 元画像 ((fx - centerX)/k + 400, (fy - footY)/k + rawBottom) → スプライト
  const sx = cx / k;
  const sy = cy / k;
  const tx = dst[0] + cx * (400 - src[0]) - def.centerX * sx;
  const ty = dst[1] + cy * (rawBottom - src[1]) - def.footY * sy;
  // 顔の基準点を元画像の座標へ。炎のボディ画像の切り抜き範囲で戻す（コマの絵は炎の画像が基準のため）
  const fire = (await loadFireCrops()).get(sprite.snapshot.speciesId);
  const fs = fire?.src ?? src;
  const fd = fire?.dst ?? dst;
  const anchorRaw = {
    x: fs[0] + ((anchor.x - fd[0]) * fs[2]) / Math.max(1, fd[2]),
    y: fs[1] + ((anchor.y - fd[1]) * fs[3]) / Math.max(1, fd[3])
  };
  return { set, k, sx, sy, tx, ty, anchor512: { x: anchorRaw.x * 0.64, y: anchorRaw.y * 0.64 } };
}

const SHOOT_SEQ: [number, number][] = [
  // [この時刻まで, special のコマ]。遠距離技は必殺技の「溜め→突き出し→戻り」を短く使う（撃つ瞬間 0.22 秒）
  [0.11, 2],
  [0.22, 3],
  [0.45, 4],
  [0.6, 5],
  [0.7, 6]
];

/**
 * バトルの動作と経過時間から、見せるコマを決める。
 * @param lt 動作を始めてからの秒数
 * @param t  ステージの時刻（歩きのくり返しに使う）
 */
export function pickFrame(anim: FrameAnim, kind: ActionKind, lt: number, walking: boolean, t: number, speedM: number): FramePick {
  const acts = anim.set.def.actions;
  const timed = (action: FrameAction): FramePick => {
    const d = acts[action];
    if (!d) return { action: 'walk', frame: 0 };
    let v = Math.max(0, lt);
    let i = 0;
    while (i < d.durations.length - 1 && v >= (d.durations[i] ?? 0)) {
      v -= d.durations[i] ?? 0;
      i++;
    }
    return { action, frame: i };
  };
  switch (kind) {
    case 'attack':
      return timed('punch');
    case 'special':
      return timed('special');
    case 'shoot': {
      const hit = SHOOT_SEQ.find(([until]) => lt < until);
      return { action: 'special', frame: hit ? hit[1] : 7 };
    }
    case 'victory':
      // 両腕を広げたコマ（必殺技の1コマ目）で勝ちほこる
      return { action: 'special', frame: 1 };
    default:
      break;
  }
  if (walking && kind === 'idle' && acts.walk) {
    // 速い個体は足をすばやく、遅い個体はゆっくり運ぶ
    const rate = Math.max(0.6, Math.min(1.8, speedM / 3));
    return { action: 'walk', frame: frameAt(acts.walk, t * rate) };
  }
  return { action: 'walk', frame: 0 };
}

/**
 * コマ1枚と顔を、800×800 のスプライト座標へ描く。
 * @param face 顔パーツだけの絵（MonsterSprite.faceCanvas）と、その目のアンカー。null なら顔を描かない
 */
export function drawFrameAnim(
  ctx: CanvasRenderingContext2D,
  anim: FrameAnim,
  pick: FramePick,
  face: { canvas: HTMLCanvasElement; anchor: { x: number; y: number } } | null
): void {
  const def = anim.set.def;
  const sheet = anim.set.sheets[pick.action];
  if (!sheet) return;
  const cell = def.cell;
  ctx.save();
  ctx.transform(anim.sx, 0, 0, anim.sy, anim.tx, anim.ty);
  ctx.drawImage(sheet, pick.frame * cell, 0, cell, cell, 0, 0, cell, cell);
  ctx.restore();
  if (!face) return;
  const p = facePos(anim, pick);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rot);
  ctx.drawImage(face.canvas, -face.anchor.x, -face.anchor.y);
  ctx.restore();
}

/** コマ px の点をスプライト座標にする */
export function frameToSprite(anim: FrameAnim, x: number, y: number): { x: number; y: number } {
  return { x: anim.sx * x + anim.tx, y: anim.sy * y + anim.ty };
}

/**
 * 顔の基準点（目のアンカー）をそのコマで置く位置（スプライト座標）と回転（ラジアン）。
 * JSON の face は「元のボディ画像を 512px に縮めたときの顔の位置」からのずれ（コマ px）。
 * 足の裏を footY にそろえるために絵を上下にずらした分も、このずれに入っている。
 */
export function facePos(anim: FrameAnim, pick: FramePick): { x: number; y: number; rot: number } {
  const o = anim.set.def.face[pick.action]?.[pick.frame] ?? [0, 0, 0];
  const p = frameToSprite(anim, anim.anchor512.x + o[0], anim.anchor512.y + o[1]);
  return { x: p.x, y: p.y, rot: (o[2] * Math.PI) / 180 };
}
