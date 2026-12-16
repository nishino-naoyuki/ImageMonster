/**
 * セルルック2D試作：1枚絵を「動いて見せる」ための姿勢計算（純粋関数）。
 * どの種族のボディでも同じ式で動く（ボディの外接矩形と足元だけを使う）。
 */
import type { FaceState } from './monsterSprite.ts';

export type ActionKind = 'idle' | 'attack' | 'shoot' | 'special' | 'hit' | 'bigHit' | 'victory' | 'defeat';

/** 顔の手動切り替え（試作ページのボタン用） */
export type FaceOverride = 'auto' | 'blink' | 'talk' | 'hurt' | 'happy';

export interface Pose {
  /** 前方（相手の方向）への移動量（ステージpx） */
  x: number;
  /** 上方向への移動量（ステージpx） */
  y: number;
  /** 足元基準の横・縦の伸縮 */
  sx: number;
  sy: number;
  /** 足元を軸にした傾き（ラジアン、正=前のめり） */
  tilt: number;
  /** 上半身のしなり：頭の位置が前方へずれる量（ステージpx、足元は固定） */
  bend: number;
  /** 白フラッシュの強さ 0〜1 */
  flash: number;
  /** 残像を出すか */
  ghost: boolean;
  /** 被弾時の小刻みなゆれ幅（ステージpx） */
  jitter: number;
  face: FaceState;
}

/** 遠距離技（shoot）：撃つ時刻・当たる時刻（2026-12-12 追加） */
export const SHOOT_FIRE = 0.22;
export const SHOOT_HIT = 0.5;

/** 動作の長さ（秒）。null はループ */
export const ACTION_LENGTH: Record<ActionKind, number | null> = {
  idle: null,
  attack: 0.8,
  shoot: 0.8,
  special: 1.9,
  hit: 0.6,
  bigHit: 0.95,
  victory: null,
  defeat: null
};

/** 動作中に相手へ当たる時刻（秒）と強さ */
export const IMPACTS: Partial<Record<ActionKind, { t: number; power: 'light' | 'heavy' | 'final' }[]>> = {
  attack: [{ t: 0.3, power: 'heavy' }],
  shoot: [{ t: SHOOT_HIT, power: 'heavy' }],
  special: [
    { t: 0.98, power: 'light' },
    { t: 1.1, power: 'light' },
    { t: 1.22, power: 'light' },
    { t: 1.36, power: 'final' }
  ]
};

/** 技の区間（エフェクト用）：溜め・放出 */
export const SPECIAL_CHARGE_END = 0.85;
export const SPECIAL_FIRE_END = 1.4;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const seg = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const easeIn = (k: number) => k * k;
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

function basePose(): Pose {
  return {
    x: 0,
    y: 0,
    sx: 1,
    sy: 1,
    tilt: 0,
    bend: 0,
    flash: 0,
    ghost: false,
    jitter: 0,
    face: { eyes: 'open', eyeScaleY: 1, mouthScaleY: 1, mouthTilt: 0 }
  };
}

function attackPose(t: number, reach: number): Pose {
  const p = basePose();
  const a = seg(t, 0, 0.2);
  const l = seg(t, 0.2, 0.3);
  const r = seg(t, 0.48, 0.8);
  if (t < 0.2) {
    // 予備動作：沈み込んで後ろへ溜める
    const k = easeOut(a);
    p.x = -18 * k;
    p.bend = -30 * k;
    p.sy = 1 - 0.1 * k;
    p.sx = 1 + 0.07 * k;
    p.face.mouthScaleY = 1 - 0.4 * k;
  } else if (t < 0.48) {
    // 踏み込み：一気に前へ。横に伸びる
    const k = easeIn(l);
    p.x = lerp(-18, reach, k);
    const hold = seg(t, 0.3, 0.48);
    p.bend = lerp(lerp(-30, 48, k), 22, hold);
    p.sx = lerp(lerp(1.07, 1.12, k), 1, hold);
    p.sy = lerp(lerp(0.9, 0.93, k), 1, hold);
    p.tilt = 0.06 * k * (1 - hold);
    p.face.mouthScaleY = 1.35;
    p.ghost = t < 0.36;
  } else {
    // 戻り
    const k = easeInOut(r);
    p.x = lerp(reach, 0, k);
    p.bend = lerp(22, 0, k);
    p.face.mouthScaleY = lerp(1.35, 1, k);
    p.ghost = r < 0.35;
  }
  return p;
}

function hitPose(t: number, big: boolean): Pose {
  const p = basePose();
  const len = big ? 0.95 : 0.6;
  const s = big ? 1.7 : 1;
  const env = easeOut(seg(t, 0, 0.16)) * (1 - easeInOut(seg(t, len * 0.45, len)));
  p.x = -55 * s * env;
  p.tilt = -0.13 * s * env;
  p.bend = -34 * s * env;
  p.jitter = (1 - seg(t, 0, len * 0.55)) * 9 * s;
  const sq = 1 - seg(t, 0, 0.22);
  p.sx = 1 + 0.08 * sq * s;
  p.sy = 1 - 0.1 * sq * s;
  // 白フラッシュ：最初に強く光り、点滅して消える
  p.flash = t < 0.07 ? 1 : t < 0.12 ? 0 : t < 0.17 ? 0.75 : t < 0.21 ? 0 : t < 0.25 ? 0.4 : 0;
  if (t < len * 0.85) {
    p.face.eyes = 'hurt';
    p.face.mouthScaleY = 0.72;
    p.face.mouthTilt = 0.12 * Math.sin(t * 40) * (1 - t / len);
  }
  return p;
}

/** 遠距離技：のけぞって溜め → 前へ押し出して撃つ → 戻る */
function shootPose(t: number): Pose {
  const p = basePose();
  if (t < SHOOT_FIRE) {
    const k = easeOut(seg(t, 0, SHOOT_FIRE));
    p.x = -14 * k;
    p.bend = -26 * k;
    p.sy = 1 - 0.07 * k;
    p.sx = 1 + 0.05 * k;
    p.jitter = 2 * k;
    p.face.mouthScaleY = 1 - 0.3 * k;
  } else if (t < SHOOT_HIT) {
    const k = easeOut(seg(t, SHOOT_FIRE, SHOOT_FIRE + 0.08));
    p.x = lerp(-14, 16, k);
    p.bend = lerp(-26, 30, k);
    p.tilt = 0.04 * k;
    p.face.mouthScaleY = 1.6;
  } else {
    const k = easeInOut(seg(t, SHOOT_HIT, 0.8));
    p.x = lerp(16, 0, k);
    p.bend = lerp(30, 0, k);
    p.tilt = lerp(0.04, 0, k);
    p.face.mouthScaleY = lerp(1.6, 1, k);
  }
  return p;
}

function specialPose(t: number): Pose {
  const p = basePose();
  if (t < SPECIAL_CHARGE_END) {
    // 溜め：沈んで震える。後半で口を大きく開ける
    const k = easeOut(seg(t, 0, 0.3));
    p.sy = 1 - 0.09 * k;
    p.sx = 1 + 0.06 * k;
    p.bend = -18 * k;
    p.jitter = 2.5 * k;
    p.face.mouthScaleY = t < 0.6 ? 1 - 0.35 * k : lerp(0.65, 1.55, seg(t, 0.6, 0.75));
  } else if (t < SPECIAL_FIRE_END) {
    // 放出：前へ押し出し、反動で小刻みにゆれる
    const k = easeOut(seg(t, SPECIAL_CHARGE_END, 0.95));
    p.x = 26 * k;
    p.bend = lerp(-18, 36, k);
    p.sx = lerp(1.06, 1.05, k);
    p.sy = lerp(0.91, 1.02, k);
    p.tilt = 0.05 * k;
    p.jitter = 2;
    p.face.mouthScaleY = 1.55;
  } else {
    const k = easeInOut(seg(t, SPECIAL_FIRE_END, 1.9));
    p.x = lerp(26, 0, k);
    p.bend = lerp(36, 0, k);
    p.sx = lerp(1.05, 1, k);
    p.sy = lerp(1.02, 1, k);
    p.tilt = lerp(0.05, 0, k);
    p.face.mouthScaleY = lerp(1.55, 1, k);
  }
  return p;
}

function victoryPose(t: number): Pose {
  const p = basePose();
  const period = 0.78;
  const ph = (t % period) / period;
  const ramp = seg(t, 0, 0.25);
  if (ph >= 0.18 && ph < 0.78) {
    const k = (ph - 0.18) / 0.6;
    p.y = 62 * Math.sin(Math.PI * k) * ramp;
    p.sy = 1 + 0.07 * Math.sin(Math.PI * k);
    p.sx = 1 - 0.04 * Math.sin(Math.PI * k);
  } else {
    // 着地のつぶれ
    const k = ph < 0.18 ? 1 - ph / 0.18 : (ph - 0.78) / 0.22;
    p.sy = 1 - 0.11 * k * ramp;
    p.sx = 1 + 0.08 * k * ramp;
  }
  p.tilt = 0.06 * Math.sin((t / period) * Math.PI) * ramp;
  p.face.eyes = 'happy';
  p.face.mouthScaleY = 1.25;
  return p;
}

function defeatPose(t: number): Pose {
  const p = basePose();
  const k = easeOut(seg(t, 0, 0.7));
  p.x = -24 * k;
  p.tilt = -0.2 * k + 0.02 * Math.sin(t * 2.2) * k;
  p.bend = -24 * k;
  p.sy = 1 - 0.1 * k;
  p.sx = 1 + 0.05 * k;
  p.face.eyes = 'hurt';
  p.face.mouthScaleY = 0.7;
  p.face.mouthTilt = 0.1 * k;
  return p;
}

export function actionPose(kind: ActionKind, t: number, reach: number): Pose {
  switch (kind) {
    case 'attack':
      return attackPose(t, reach);
    case 'shoot':
      return shootPose(t);
    case 'special':
      return specialPose(t);
    case 'hit':
      return hitPose(t, false);
    case 'bigHit':
      return hitPose(t, true);
    case 'victory':
      return victoryPose(t);
    case 'defeat':
      return defeatPose(t);
    default:
      return basePose();
  }
}

/** 待機の呼吸・上下ゆれ・しなりを重ねる（どの動作中にも弱く乗る） */
export function applyIdle(p: Pose, t: number, seed: number, weight: number): void {
  if (weight <= 0) return;
  const b = Math.sin((t / 1.7) * Math.PI * 2 + seed);
  p.sy *= 1 + 0.028 * b * weight;
  p.sx *= 1 - 0.016 * b * weight;
  p.y += 2.5 * (b + 1) * 0.5 * weight;
  p.bend += 7 * Math.sin((t / 3.3) * Math.PI * 2 + seed * 1.7) * weight;
  p.tilt += 0.012 * Math.sin((t / 4.1) * Math.PI * 2 + seed * 0.6) * weight;
}

/** まばたき：phase 0〜1 の間、目を縦につぶし、中ほどで閉じ目の線に替える */
export function applyBlink(face: FaceState, phase: number | null): void {
  if (phase === null || face.eyes !== 'open') return;
  const k = Math.sin(Math.PI * clamp01(phase));
  face.eyeScaleY = Math.max(0.08, 1 - k);
  if (k > 0.75) face.eyes = 'closed';
}

/** 手動の顔切り替え */
export function applyFaceOverride(face: FaceState, mode: FaceOverride, t: number): number | null {
  switch (mode) {
    case 'blink': {
      const ph = (t % 0.9) / 0.9;
      return ph < 0.22 ? ph / 0.22 : null;
    }
    case 'talk':
      face.mouthScaleY = 0.5 + 0.8 * Math.abs(Math.sin(t * 9));
      return null;
    case 'hurt':
      face.eyes = 'hurt';
      face.mouthScaleY = 0.72;
      face.mouthTilt = 0.08 * Math.sin(t * 6);
      return null;
    case 'happy':
      face.eyes = 'happy';
      face.mouthScaleY = 1.25;
      return null;
    default:
      return null;
  }
}
