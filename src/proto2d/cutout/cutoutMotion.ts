/**
 * 切り絵アニメ：パーツごとの角度・位置で動きを作る（純粋関数）。
 * 角度はラジアン、正＝時計回り（画面座標）。キャラは右向き（相手は +x 側）として作る。
 * 腕の角度の目安：右腕は -1.0 で真横（相手の方）を向く。左腕は -1.9 で体の前を横切って相手の方を向く。
 *
 * 時間の区切りはバトル画面（motion.ts）の動作に合わせてある：
 *   物理技 attack（0.8秒・0.3秒で当たる）→ 殴る
 *   遠距離技 shoot（0.8秒・0.22秒で撃つ）→ 片手で気弾を撃つ
 *   必殺技 special（1.9秒・0.85秒まで溜め・1.4秒まで放出）→ 両手で溜めて放つ
 *   移動 → 歩く（速さで歩幅のテンポが変わる）
 */
import type { FaceState } from '../monsterSprite.ts';
import { SHOOT_FIRE, SHOOT_HIT, SPECIAL_CHARGE_END, SPECIAL_FIRE_END, type ActionKind } from '../motion.ts';
import { armRestAngle, CUTOUT_RIG, rigHas, walksOnLegs, type AimKey, type LimbKind, type PartId, type RigDef, type RigPose } from './cutoutRig.ts';

/**
 * 種族ごとの違いを動きの式へ渡すための情報。
 * 腕の目標角度は「サル型で調整した向き（画面上の絶対角）」を基準に、各種族の腕の休みの向きから回転量を計算する。
 * そのため腕の長さや付き方が違う種族でも、同じ式で「相手の方へ突き出す」「頭の上へ上げる」になる。
 */
export interface RigInfo {
  limbs: LimbKind;
  hasArms: boolean;
  hasLegs: boolean;
  hasWings: boolean;
  /** 腕の回転量（休みの姿勢から） */
  aim: Record<AimKey, number>;
  /** 溜め・振りの大きさ（手のある腕 1、前足・触手などは小さめ） */
  swing: number;
}

/** サル型で調整した腕の目標の向き（画面上の絶対角。0＝右＝相手の方、-π/2＝真上） */
const AIM_ABS: Record<AimKey, number> = {
  punchR: -0.136,
  shootR: -0.216,
  raiseL: -2.0,
  raiseR: -1.166,
  thrustL: 0.284,
  thrustR: -0.066,
  victoryL: -2.249,
  victoryR: -0.916
};

/** 前足：前へかき出す・踏み上げる程度 */
const AIM_PAWS: Record<AimKey, number> = {
  punchR: -0.55, shootR: -0.45, raiseL: 0.3, raiseR: -0.35, thrustL: -0.1, thrustR: -0.5, victoryL: 0.3, victoryR: -0.4
};
/** 触手・虫の脚・脇の頭：小さく振り上げる */
const AIM_APPENDAGES: Record<AimKey, number> = {
  punchR: -0.5, shootR: -0.4, raiseL: 0.35, raiseR: -0.35, thrustL: -0.2, thrustR: -0.45, victoryL: 0.35, victoryR: -0.35
};

const norm = (a: number) => {
  let v = a;
  while (v > Math.PI) v -= Math.PI * 2;
  while (v <= -Math.PI) v += Math.PI * 2;
  return v;
};

const infoCache = new WeakMap<RigDef, RigInfo>();

export function rigInfo(def: RigDef): RigInfo {
  const hit = infoCache.get(def);
  if (hit) return hit;
  const limbs = def.limbs ?? 'arms';
  const a0L = armRestAngle(def, 'L');
  const a0R = armRestAngle(def, 'R');
  const aim = {} as Record<AimKey, number>;
  for (const k of Object.keys(AIM_ABS) as AimKey[]) {
    const a0 = k.endsWith('L') ? a0L : a0R;
    if (limbs === 'arms' && a0 !== null) aim[k] = norm(AIM_ABS[k] - a0);
    else aim[k] = (limbs === 'paws' ? AIM_PAWS : AIM_APPENDAGES)[k];
    const o = def.aimRel?.[k];
    if (o !== undefined) aim[k] = o;
    aim[k] *= def.armRange ?? 1;
  }
  const info: RigInfo = {
    limbs,
    hasArms: rigHas(def, 'armR'),
    hasLegs: walksOnLegs(def),
    hasWings: rigHas(def, 'wingL'),
    aim,
    swing: def.windScale ?? (limbs === 'arms' ? 1 : 0.6)
  };
  infoCache.set(def, info);
  return info;
}

/** 試作ページの既定（サル型） */
const INFO_03: RigInfo = rigInfo(CUTOUT_RIG);

export type CutoutAction = 'idle' | 'walk' | 'punch' | 'shoot' | 'special';

export interface RootXf {
  /** 前方への移動（スプライトpx） */
  x: number;
  /** 上方向への移動（スプライトpx） */
  y: number;
  /** 足元中心での傾き（正＝前のめり） */
  tilt: number;
  /** 小刻みなゆれ幅（スプライトpx） */
  jitter: number;
}

export interface CutoutFrame {
  root: RootXf;
  rig: RigPose;
  face: FaceState;
  /** エフェクト用：殴りの当たり（0〜1）、技の溜め（0〜1）、技の放出の進み（0〜1、null は出していない） */
  fx: { punchHit: number; charge: number; release: number | null };
}

/** 動作の長さ（秒）。null はループ */
export const CUTOUT_LENGTH: Record<CutoutAction, number | null> = {
  idle: null,
  walk: null,
  punch: 0.8,
  shoot: 0.8,
  special: 1.9
};

/** 殴りが当たる時刻（motion.ts の IMPACTS.attack と同じ） */
export const PUNCH_HIT_T = 0.3;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const seg = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const easeIn = (k: number) => k * k;
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
/** 行き過ぎて戻る（打撃の手ごたえ用） */
const easeOutBack = (k: number) => {
  const c1 = 2.2;
  const c3 = c1 + 1;
  return 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2;
};

function neutralFace(): FaceState {
  return { eyes: 'open', eyeScaleY: 1, mouthScaleY: 1, mouthTilt: 0 };
}

function base(): CutoutFrame {
  return {
    root: { x: 0, y: 0, tilt: 0, jitter: 0 },
    rig: {},
    face: neutralFace(),
    fx: { punchHit: 0, charge: 0, release: null }
  };
}

function add(f: CutoutFrame, id: PartId, k: 'r' | 'dx' | 'dy', v: number): void {
  const p = (f.rig[id] ??= {});
  p[k] = (p[k] ?? 0) + v;
}

/** 待機の呼吸：胴が少し上下し、腕・しっぽ・頭がそれに遅れてゆれる */
function addIdle(f: CutoutFrame, t: number, w: number, seed = 0): void {
  if (w <= 0) return;
  const b = Math.sin((t / 1.6) * Math.PI * 2 + seed);
  const b2 = Math.sin((t / 1.6) * Math.PI * 2 - 0.9 + seed);
  add(f, 'torso', 'dy', 3 * b * w);
  add(f, 'head', 'r', 0.025 * b2 * w);
  add(f, 'armL', 'r', 0.04 * b2 * w);
  add(f, 'armR', 'r', -0.04 * b2 * w);
  add(f, 'tail', 'r', 0.08 * Math.sin((t / 2.3) * Math.PI * 2 + seed) * w);
  const flap = Math.sin((t / 1.1) * Math.PI * 2 + seed);
  add(f, 'wingL', 'r', 0.07 * flap * w);
  add(f, 'wingR', 'r', -0.07 * flap * w);
}

/** 羽ばたき（正＝翼を上げる） */
function addFlap(f: CutoutFrame, v: number): void {
  // 翼を下げる向きは小さく（翼の付け根の内側が外へ開き、すき間が見えるため）
  const k = v < 0 ? v * 0.25 : v;
  add(f, 'wingL', 'r', k);
  add(f, 'wingR', 'r', -k);
}

/**
 * 歩く：正面向きのまま左右の足を交互に上げ、胴は踏んだ側へ体重を移す。腕は振り子、しっぽは遅れてゆれる。
 * period は1歩×2（左右）の秒数。速い個体ほど短くする。
 */
function addWalk(f: CutoutFrame, t: number, period = 0.72, w = 1, info: RigInfo = INFO_03): void {
  const ph = (t / period) * Math.PI * 2;
  const s = Math.sin(ph);
  const liftL = Math.max(0, s) * w;
  const liftR = Math.max(0, -s) * w;
  const merge = (id: PartId, v: { r?: number; dx?: number; dy?: number; sy?: number }) => {
    const p = (f.rig[id] ??= {});
    p.r = (p.r ?? 0) + (v.r ?? 0);
    p.dx = (p.dx ?? 0) + (v.dx ?? 0);
    p.dy = (p.dy ?? 0) + (v.dy ?? 0);
    if (v.sy !== undefined) p.sy = (p.sy ?? 1) * v.sy;
  };
  merge('legL', { dy: -30 * liftL, sy: 1 - 0.06 * liftL, r: 0.07 * liftL });
  merge('legR', { dy: -30 * liftR, sy: 1 - 0.06 * liftR, r: -0.07 * liftR });
  addFlap(f, 0.14 * Math.sin(ph * 2) * w);
  // 足が上がりきる時に胴も上がり、踏んだ側へ体重を移す
  merge('torso', { dx: -7 * s * w, dy: (-8 * Math.abs(s) + 4) * w, r: -0.045 * s * w });
  merge('head', { r: (0.05 * s + 0.02 * Math.sin(ph * 2)) * w });
  if (info.limbs === 'paws') {
    // 前足は後ろ足と対角に踏み出す
    merge('armL', { dy: -22 * liftR, r: 0.1 * liftR });
    merge('armR', { dy: -22 * liftL, r: -0.1 * liftL });
  } else {
    const k = info.limbs === 'arms' ? 0.26 : 0.18;
    merge('armL', { r: k * Math.cos(ph) * w });
    merge('armR', { r: k * Math.cos(ph) * w });
  }
  merge('tail', { r: 0.16 * Math.sin(ph - 1.2) * w });
}

/** 殴る（0.8秒）：右腕を体へ引きつけて溜め → 相手の方へ一気に突き出す → 戻る。胴のひねりと踏み込みを足す */
function punchFrame(t: number, info: RigInfo = INFO_03): CutoutFrame {
  const f = base();
  const wind = easeOut(seg(t, 0, 0.2));
  const strike = easeIn(seg(t, 0.2, PUNCH_HIT_T));
  const ret = easeInOut(seg(t, 0.45, 0.8));
  const hitHold = t >= PUNCH_HIT_T && t < 0.45 ? easeOutBack(seg(t, PUNCH_HIT_T, 0.4)) : 1;

  const sw = info.swing;
  let armR = lerp(0, 0.55 * sw, wind);
  armR = lerp(armR, info.aim.punchR, strike);
  armR = lerp(armR, 0, ret);
  const reach = t < PUNCH_HIT_T ? 0 : 1 - ret;
  f.rig.armR = { r: armR, sx: 1 + 0.16 * reach * hitHold * Math.abs(sw), sy: 1 + 0.16 * reach * hitHold * Math.abs(sw), dx: 18 * reach };
  // 左腕（守りの腕）：溜めで外へ開き、打つ瞬間に体へ引く
  let armL = lerp(0, 0.4 * sw, wind);
  armL = lerp(armL, -0.25 * sw, strike);
  armL = lerp(armL, 0, ret);
  f.rig.armL = { r: armL };
  let tr = lerp(0, -0.09, wind);
  tr = lerp(tr, 0.11, strike);
  tr = lerp(tr, 0, ret);
  f.rig.torso = { r: tr, dy: 6 * wind * (1 - strike) + 3 * strike * (1 - ret) };
  f.rig.head = { r: lerp(lerp(0, -0.06, wind), 0.06, strike) * (1 - ret) };
  if (!info.hasArms) {
    // 腕のない種族：頭から突っ込む
    f.rig.head = { r: lerp(lerp(0, -0.06, wind), 0.07, strike) * (1 - ret), dx: lerp(lerp(0, -5, wind), 10, strike) * (1 - ret) };
  }
  addFlap(f, lerp(lerp(0, 0.28, wind), -0.15, strike) * (1 - ret));
  f.rig.legR = { dx: 14 * strike * (1 - ret), r: -0.08 * strike * (1 - ret) };
  f.rig.legL = { r: 0.05 * strike * (1 - ret) };
  if (!info.hasArms) {
    // 足は踏ん張ったまま（四つ足は前足を大きく動かすと継ぎ目が割れるため）
    f.rig.legR = { dx: 5 * strike * (1 - ret) };
    f.rig.legL = {};
    f.rig.torso.r = (f.rig.torso.r ?? 0) * 0.35;
  }
  f.rig.tail = { r: lerp(lerp(0, 0.25, wind), -0.3, strike) * (1 - ret) };
  f.root.x = lerp(lerp(0, -14, wind), 46, strike) * (1 - ret);
  f.face.mouthScaleY = lerp(lerp(1, 0.6, wind), 1.4, strike) * (1 - ret) + ret;
  f.fx.punchHit = t >= PUNCH_HIT_T ? 1 - seg(t, PUNCH_HIT_T, PUNCH_HIT_T + 0.25) : 0;
  return f;
}

/** 遠距離技（0.8秒）：右手を後ろへ引いて溜め → 撃つ瞬間に右手を相手の方へ突き出す → 戻る */
function shootFrame(t: number, info: RigInfo = INFO_03): CutoutFrame {
  const f = base();
  const wind = easeOut(seg(t, 0, SHOOT_FIRE));
  const fire = easeOutBack(seg(t, SHOOT_FIRE, SHOOT_FIRE + 0.1));
  const ret = easeInOut(seg(t, SHOOT_HIT, 0.8));
  const sw = info.swing;
  let armR = lerp(0, 0.7 * sw, wind);
  armR = lerp(armR, info.aim.shootR, fire);
  armR = lerp(armR, 0, ret);
  const out = t < SHOOT_FIRE ? 0 : 1 - ret;
  f.rig.armR = { r: armR, dx: 10 * out, sx: 1 + 0.08 * out, sy: 1 + 0.08 * out };
  f.rig.armL = { r: lerp(lerp(0, 0.3 * sw, wind), -0.15 * sw, fire) * (1 - ret) };
  addFlap(f, lerp(0.25 * wind, -0.12, fire) * (1 - ret));
  f.rig.torso = { r: lerp(lerp(0, -0.07, wind), 0.07, fire) * (1 - ret), dy: 5 * wind * (1 - fire) };
  f.rig.head = { r: lerp(-0.05 * wind, 0.04, fire) * (1 - ret) };
  if (!info.hasArms || info.limbs !== 'arms') {
    // 口から撃つ種族：頭を引いて → 突き出す
    f.rig.head = { r: lerp(-0.1 * wind, 0.08, fire) * (1 - ret), dx: lerp(-8 * wind, 16, fire) * (1 - ret) };
  }
  f.rig.tail = { r: lerp(0.2 * wind, -0.2, fire) * (1 - ret) };
  f.face.mouthScaleY = lerp(lerp(1, 0.7, wind), 1.4, fire) * (1 - ret) + ret;
  return f;
}

/** 必殺技（1.9秒）：両腕を頭の上へ上げて気を溜める（しゃがんで震える）→ 両腕を相手の方へ突き出して放つ → 戻る */
function specialFrame(t: number, info: RigInfo = INFO_03): CutoutFrame {
  const f = base();
  const up = easeOut(seg(t, 0, 0.4));
  const crouch = easeOut(seg(t, 0.2, 0.65));
  const thrust = easeOutBack(seg(t, SPECIAL_CHARGE_END, SPECIAL_CHARGE_END + 0.16));
  const ret = easeInOut(seg(t, SPECIAL_FIRE_END, 1.9));
  const charging = t < SPECIAL_CHARGE_END;

  const shake = charging ? Math.sin(t * 70) * 0.025 * crouch : 0;
  let armL = lerp(0, info.aim.raiseL, up) + shake;
  let armR = lerp(0, info.aim.raiseR, up) - shake;
  armL = lerp(armL, info.aim.thrustL, thrust);
  armR = lerp(armR, info.aim.thrustR, thrust);
  armL = lerp(armL, 0, ret);
  armR = lerp(armR, 0, ret);
  const fwd = thrust * (1 - ret);
  f.rig.armL = { r: armL, dx: 10 * fwd };
  f.rig.armR = { r: armR, dx: 14 * fwd, sx: 1 + 0.12 * fwd, sy: 1 + 0.12 * fwd };
  f.rig.torso = {
    dy: 16 * crouch * (charging ? 1 : 1 - thrust) + 2 * fwd,
    r: lerp(-0.05 * up, 0.1, thrust) * (1 - ret)
  };
  f.rig.head = { r: (lerp(-0.08 * up, 0.05, thrust) + shake) * (1 - ret) };
  f.rig.legL = { r: 0.09 * crouch * (1 - ret), dx: -4 * crouch * (1 - ret) };
  f.rig.legR = { r: -0.09 * crouch * (1 - ret) + -0.06 * fwd, dx: 4 * crouch * (1 - ret) + 10 * fwd };
  f.rig.tail = { r: (charging ? 0.35 * up + Math.sin(t * 30) * 0.06 * crouch : lerp(0.35, -0.25, thrust)) * (1 - ret) };
  // 腕を頭より上へ上げている間は、腕を頭より手前に描く
  if (charging && up > 0.4 && info.limbs === 'arms') f.rig.front = ['armL', 'armR'];
  // 翼：溜めで大きく広げて震わせ、放つ時に打ち下ろす
  addFlap(f, (charging ? 0.32 * up + Math.sin(t * 40) * 0.04 * crouch : lerp(0.32, -0.18, thrust)) * (1 - ret));
  if (!info.hasArms) {
    f.rig.head = { r: (lerp(-0.08 * up, 0.06, thrust) + shake) * (1 - ret), dx: 8 * fwd };
    f.rig.torso.r = (f.rig.torso.r ?? 0) * 0.35;
  }
  f.root.x = 24 * fwd;
  f.root.jitter = charging ? 2.5 * crouch : 0;
  f.face.mouthScaleY = charging ? lerp(1, 0.6, up) : lerp(1.5, 1, ret);
  f.fx.charge = charging ? seg(t, 0.2, SPECIAL_CHARGE_END) : 0;
  f.fx.release = t >= SPECIAL_CHARGE_END && t < SPECIAL_FIRE_END + 0.2 ? seg(t, SPECIAL_CHARGE_END, SPECIAL_FIRE_END + 0.2) : null;
  return f;
}

/** 被弾：両腕が外へはね、頭がのけぞる（体全体のゆれは motion.ts の hitPose が受け持つ） */
function hitFrame(t: number, big: boolean, info: RigInfo = INFO_03): CutoutFrame {
  const f = base();
  const len = big ? 0.95 : 0.6;
  const s = big ? 1.5 : 1;
  const env = easeOut(seg(t, 0, 0.1)) * (1 - easeInOut(seg(t, len * 0.4, len)));
  f.rig.armL = { r: 0.55 * s * env * info.swing };
  f.rig.armR = { r: -0.4 * s * env * info.swing };
  addFlap(f, 0.22 * s * env * Math.cos(t * 22));
  f.rig.head = { r: -0.14 * s * env };
  f.rig.torso = { r: -0.05 * s * env };
  f.rig.tail = { r: 0.35 * s * env * Math.cos(t * 18) };
  f.rig.legR = { dy: -10 * s * env };
  return f;
}

/** 勝利：両腕を交互に突き上げる */
function victoryFrame(t: number, info: RigInfo = INFO_03): CutoutFrame {
  const f = base();
  const ramp = easeOut(seg(t, 0, 0.3));
  const ph = t * Math.PI * 2 * 1.3;
  f.rig.armL = { r: (info.aim.victoryL + 0.35 * info.swing * Math.sin(ph)) * ramp };
  f.rig.armR = { r: (info.aim.victoryR - 0.35 * info.swing * Math.sin(ph + Math.PI)) * ramp };
  if (ramp > 0.5 && info.limbs === 'arms') f.rig.front = ['armL', 'armR'];
  addFlap(f, (0.2 + 0.15 * Math.sin(ph * 1.5)) * ramp);
  f.rig.tail = { r: 0.3 * Math.sin(ph * 0.5) * ramp };
  f.rig.head = { r: 0.05 * Math.sin(ph * 0.5) * ramp };
  return f;
}

/** 敗北：腕がだらりと下がり、頭がうなだれる */
function defeatFrame(t: number): CutoutFrame {
  const f = base();
  const k = easeOut(seg(t, 0, 0.7));
  f.rig.armL = { r: -0.18 * k, dy: 6 * k };
  f.rig.armR = { r: 0.18 * k, dy: 6 * k };
  f.rig.head = { r: 0.1 * k, dy: 10 * k };
  f.rig.torso = { dy: 10 * k };
  f.rig.tail = { r: -0.3 * k };
  addFlap(f, -0.25 * k);
  return f;
}

/** 試作ページ（cutout.html）用：1つの動作の1コマ */
export function cutoutFrame(action: CutoutAction, t: number, def?: RigDef): CutoutFrame {
  const info = def ? rigInfo(def) : INFO_03;
  let f: CutoutFrame;
  switch (action) {
    case 'walk':
      f = base();
      addWalk(f, t, 0.72, 1, info);
      f.root.tilt = 0.03;
      f.face.mouthScaleY = 1.05;
      addIdle(f, t, 0.3);
      break;
    case 'punch':
      f = punchFrame(t, info);
      addIdle(f, t, 0.2);
      break;
    case 'shoot':
      f = shootFrame(t, info);
      addIdle(f, t, 0.2);
      break;
    case 'special':
      f = specialFrame(t, info);
      addIdle(f, t, 0.2);
      break;
    default:
      f = base();
      addIdle(f, t, 1);
  }
  return f;
}

/**
 * バトル画面（battleStage.ts）用：今の動作・経過時間から、パーツの動きを返す。
 * 体全体の踏み込み・傾き・伸縮は従来どおり motion.ts の Pose が受け持ち、ここでは腕・足・頭・しっぽだけを動かす。
 * @param walking 歩いているか（待機中のみ有効）と、移動の速さ（m/秒）
 */
export function stageRigPose(
  kind: ActionKind,
  lt: number,
  simT: number,
  seed: number,
  walking: { on: boolean; speedM: number },
  def?: RigDef
): RigPose {
  const info = def ? rigInfo(def) : INFO_03;
  let f: CutoutFrame;
  switch (kind) {
    case 'attack':
      f = punchFrame(lt, info);
      break;
    case 'shoot':
      f = shootFrame(lt, info);
      break;
    case 'special':
      f = specialFrame(lt, info);
      break;
    case 'hit':
      f = hitFrame(lt, false, info);
      break;
    case 'bigHit':
      f = hitFrame(lt, true, info);
      break;
    case 'victory':
      f = victoryFrame(lt, info);
      break;
    case 'defeat':
      f = defeatFrame(lt);
      break;
    default:
      f = base();
  }
  if (kind === 'idle' && walking.on) {
    // 速い個体ほど小刻みに足を運ぶ（1往復 0.4〜0.9 秒）
    const period = Math.max(0.4, Math.min(0.9, 0.95 - walking.speedM * 0.07));
    addWalk(f, simT + seed, period, 1, info);
  }
  addIdle(f, simT, kind === 'idle' ? 1 : 0.25, seed);
  return f.rig;
}
