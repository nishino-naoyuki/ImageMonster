/**
 * コマ割りアニメをバトル画面で使うための部品（2026-12-13 追加）。
 *
 * 素材：public/sprites/frames_gpt/{種族ID}/
 *   {ID}_{属性}_walk.png（8コマ）・{ID}_{属性}_punch.png（6コマ）・{ID}_{属性}_special.png（8コマ）・{ID}.json
 *   2026-12-17 追加：_dodge（回避）・_guard（ガード）・_hurt（のけぞり）・_idle（待機）（各6コマ）。
 *   無い種族・属性は、その場面だけ従来どおり walk の1コマ目で見せる
 *   2026-12-18 追加：_down（負けて倒れる、6コマ。6コマ目が倒れきった姿）。無い・使わない組は従来の負けの姿勢（walk の1コマ目）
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

/** 相手の技への受け方（バトル画面が決める。2026-12-17 追加） */
export interface FrameReact {
  /** 回避を始めてからの秒数。回避していなければ null */
  dodgeLt: number | null;
  /** ガードの構えで相手の攻撃を待っている */
  guardHold: boolean;
  /** いま受けている攻撃（hit・bigHit）はガードで受けた */
  guarded: boolean;
}

const NO_REACT: FrameReact = { dodgeLt: null, guardHold: false, guarded: false };

/** その動きの定義とシートがそろっているか（どちらかが無ければ使わない） */
export function hasFrameAction(anim: FrameAnim, action: FrameAction): boolean {
  return !!anim.set.def.actions[action] && !!anim.set.sheets[action];
}

/** 動きの長さ（秒） */
export function frameActionLength(anim: FrameAnim, action: FrameAction): number {
  return (anim.set.def.actions[action]?.durations ?? []).reduce((a, b) => a + b, 0);
}

/** 回避を始めてから、一番よけたコマ（evadeFrame）になるまでの秒数。回避の素材が無ければ null */
export function dodgeLead(anim: FrameAnim): number | null {
  if (!hasFrameAction(anim, 'dodge')) return null;
  const d = anim.set.def.actions.dodge!;
  const k = d.evadeFrame ?? 2;
  return d.durations.slice(0, k).reduce((a, b) => a + b, 0);
}

/** durations の並びで、v 秒目のコマ番号（最後のコマで止まる） */
function indexAt(durations: readonly number[], v: number): number {
  let i = 0;
  let r = Math.max(0, v);
  while (i < durations.length - 1 && r >= (durations[i] ?? 0)) {
    r -= durations[i] ?? 0;
    i++;
  }
  return i;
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

/**
 * 回避・ガード・のけぞり・待機の素材のうち、歩きの絵と色がはっきりちがうため使わない組（種族ID_属性）。2026-12-17 の検品で決めた
 * （docs/design/26_回避ガードのけぞり待機アニメ検品報告.md の 4 章）。立ち止まるたびに体の色が変わって見えてしまうため、
 * この組は4つの動きとも従来の表示（歩きの1コマ目）にもどす。描き直した素材を置いたら、ここから外す
 */
export const NEW_ACTION_SKIP: ReadonlySet<string> = new Set([
  // 光属性：体が白っぽい（歩きは金色）
  '00_light', '02_light', '03_light', '05_light', '06_light', '08_light', '09_light', '10_light', '11_light', '13_light',
  '14_light', '16_light', '17_light', '18_light', '20_light', '21_light', '22_light', '23_light', '24_light',
  // 鳥：体の色が暗い・模様がちがう
  '01_water', '01_grass', '01_lightning', '01_dark',
  // 犬：水の色がくすむ
  '04_water',
  // 悪魔：髪の色が歩きとちがう
  '14_water', '14_grass', '14_lightning', '14_earth', '14_dark',
  // 有蹄類：角が茶色（歩きは属性の色）・体の色
  '17_water', '17_grass', '17_lightning', '17_dark',
  // プロト：結晶が青（歩きは属性の色）
  '24_fire', '24_grass', '24_lightning', '24_earth', '24_dark'
]);
const NEW_ACTIONS: readonly FrameAction[] = ['dodge', 'guard', 'hurt', 'idle'];

/**
 * ダウン（down）の素材のうち、歩きの絵と色がはっきりちがうため使わない組（種族ID_属性）。2026-12-18 の検品で決めた
 * （docs/design/27_ダウンアニメ検品報告.md の 3 章）。負けた瞬間に体の色が変わって見えてしまうので、従来の負けの姿勢にもどす。
 * 回避・ガードなどの NEW_ACTION_SKIP とは別の一覧（ダウンの絵は色ずれのある組がちがう）。描き直した素材を置いたら、ここから外す
 */
export const DOWN_SKIP: ReadonlySet<string> = new Set([
  // 光属性：体が白っぽい（歩きは金色）。差が小さい 02・04・12・21 は使う
  '00_light', '01_light', '03_light', '05_light', '06_light', '07_light', '08_light', '09_light', '10_light', '11_light',
  '13_light', '14_light', '15_light', '16_light', '17_light', '18_light', '19_light', '20_light', '22_light', '23_light',
  '24_light',
  // 悪魔：髪の色が歩きとちがう（歩きは全属性で紫）
  '14_water', '14_grass', '14_lightning', '14_earth',
  // プロト：結晶が青（歩きは属性の色）
  '24_fire', '24_grass', '24_lightning', '24_earth', '24_dark'
]);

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
        // 色が歩きとちがう組は、新しい4つの動きを使わない（従来の表示にもどす）
        if (NEW_ACTION_SKIP.has(key)) for (const a of NEW_ACTIONS) delete s.sheets[a];
        if (DOWN_SKIP.has(key)) delete s.sheets.down;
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
export function pickFrame(
  anim: FrameAnim,
  kind: ActionKind,
  lt: number,
  walking: boolean,
  t: number,
  speedM: number,
  react: FrameReact = NO_REACT
): FramePick {
  const acts = anim.set.def.actions;
  const timed = (action: FrameAction, at = lt): FramePick => {
    const d = acts[action];
    if (!d || !anim.set.sheets[action]) return { action: 'walk', frame: 0 };
    return { action, frame: indexAt(d.durations, at) };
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
    case 'defeat':
      // 負けた：倒れる（ダウン）。最後のコマ（倒れきった姿）で止めて、結果が出るまで見せる
      return hasFrameAction(anim, 'down') ? timed('down') : { action: 'walk', frame: 0 };
    case 'hit':
    case 'bigHit': {
      // ガードで受けた：受け止めたコマ（hitFrame）から、こらえて構えをとくまで
      if (react.guarded && hasFrameAction(anim, 'guard')) {
        const d = acts.guard!;
        const from = d.hitFrame ?? 2;
        return { action: 'guard', frame: Math.min(d.frames - 1, from + indexAt(d.durations.slice(from), lt)) };
      }
      if (hasFrameAction(anim, 'hurt')) {
        const d = acts.hurt!;
        if (kind === 'bigHit') {
          // 強い攻撃でひるんだ：一番のけぞるコマとその次を長く見せる（のけぞり全体 0.95 秒に合わせる）
          const p = d.peakFrame ?? 1;
          const dur = d.durations.map((x, i) => (i === p || i === p + 1 ? x + 0.2 : x));
          return { action: 'hurt', frame: indexAt(dur, lt) };
        }
        return timed('hurt');
      }
      return { action: 'walk', frame: 0 };
    }
    default:
      break;
  }
  if (kind !== 'idle') return { action: 'walk', frame: 0 };
  // 相手の技をよける（一番よけたコマが、相手の技の当たる時刻にくる）
  if (react.dodgeLt !== null && hasFrameAction(anim, 'dodge') && react.dodgeLt < frameActionLength(anim, 'dodge')) {
    return timed('dodge', react.dodgeLt);
  }
  // ガードの構え：構えのコマ（holdFrame）まで進めて、相手の攻撃が来るまで止めて待つ
  if (react.guardHold && hasFrameAction(anim, 'guard')) {
    const d = acts.guard!;
    const hold = d.holdFrame ?? 1;
    return { action: 'guard', frame: Math.min(hold, indexAt(d.durations, lt)) };
  }
  if (walking && acts.walk) {
    // 速い個体は足をすばやく、遅い個体はゆっくり運ぶ
    const rate = Math.max(0.6, Math.min(1.8, speedM / 3));
    return { action: 'walk', frame: frameAt(acts.walk, t * rate) };
  }
  // 立ち止まって相手と向き合う：待機をくり返す
  if (hasFrameAction(anim, 'idle')) return { action: 'idle', frame: frameAt(acts.idle!, t) };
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
  const fit = def.actions[pick.action]?.fit;
  if (fit) {
    // 大きさ・足元が walk とずれている素材を walk にそろえる（frameSprite.ts の fit）
    const [s, dy] = fit;
    ctx.translate(def.centerX * (1 - s), def.footY * (1 - s) + dy * s);
    ctx.scale(s, s);
  }
  // コマごとの縦ずれ（浮いている種族のダウン。frameSprite.ts の frameDy）
  const fdy = def.actions[pick.action]?.frameDy?.[pick.frame] ?? 0;
  if (fdy) ctx.translate(0, fdy);
  ctx.drawImage(sheet, pick.frame * cell, 0, cell, cell, 0, 0, cell, cell);
  ctx.restore();
  if (!face || !showsFace(anim, pick)) return;
  const p = facePos(anim, pick);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rot);
  ctx.drawImage(face.canvas, -face.anchor.x, -face.anchor.y);
  ctx.restore();
}

/** そのコマに顔パーツを重ねるか（JSON の noFace に入っているコマは、絵が顔を覆っているので重ねない） */
export function showsFace(anim: FrameAnim, pick: FramePick): boolean {
  return !anim.set.def.actions[pick.action]?.noFace?.includes(pick.frame);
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
