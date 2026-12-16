import type { BoneName, KaijuModel } from './kaijuModel.ts';

/**
 * 簡易アニメーション制御（設計書08 §3.2 の idle / walk / happy 相当）。
 * キーフレームデータではなく、時間関数で各ボーンの回転・位置を作る手続き型。
 * クリップ切替時は 0.2 秒でクロスフェードする（§3.2 の crossFadeTo 0.15〜0.25s 相当）。
 */
export type ClipName = 'idle' | 'walk' | 'happy';

type BonePose = { rx: number; ry: number; rz: number; py: number; sy: number };
type Pose = Partial<Record<BoneName, Partial<BonePose>>>;

const TAIL: BoneName[] = ['tail0', 'tail1', 'tail2', 'tail3'];

function idle(t: number): Pose {
  const breath = Math.sin(t * 2.2);
  const p: Pose = {
    hips: { py: breath * 0.012 },
    chest: { sy: 1 + breath * 0.025, rx: breath * 0.02 },
    head: { rx: Math.sin(t * 1.1) * 0.05, rz: Math.sin(t * 0.7) * 0.06, ry: Math.sin(t * 0.5) * 0.12 },
    armL: { rz: 0.06 + breath * 0.05, rx: Math.sin(t * 1.1) * 0.05 },
    armR: { rz: -0.06 - breath * 0.05, rx: Math.sin(t * 1.1 + 1) * 0.05 }
  };
  TAIL.forEach((b, i) => (p[b] = { ry: Math.sin(t * 1.6 - i * 0.7) * 0.13 }));
  return p;
}

function walk(t: number): Pose {
  const w = t * 5;
  const s = Math.sin(w);
  const p: Pose = {
    root: { ry: 0 },
    hips: { py: Math.abs(Math.cos(w)) * 0.05, rz: s * 0.06 },
    chest: { rz: -s * 0.05, rx: 0.06 },
    head: { rz: s * 0.05, rx: -0.04 },
    legL: { rx: s * 0.5 },
    legR: { rx: -s * 0.5 },
    armL: { rx: -s * 0.45, rz: 0.1 },
    armR: { rx: s * 0.45, rz: -0.1 }
  };
  TAIL.forEach((b, i) => (p[b] = { ry: Math.sin(w * 0.5 - i * 0.8) * 0.22, rx: 0.04 }));
  return p;
}

function happy(t: number): Pose {
  const j = Math.max(0, Math.sin(t * 6));
  const p: Pose = {
    hips: { py: j * 0.22 },
    chest: { rx: -0.08 * j, sy: 1 + 0.04 * j },
    head: { rx: -0.25 - 0.1 * j, rz: Math.sin(t * 3) * 0.12 },
    armL: { rz: 1.1 + j * 0.5, rx: -0.3 },
    armR: { rz: -1.1 - j * 0.5, rx: -0.3 },
    legL: { rx: -0.2 * j },
    legR: { rx: -0.2 * j }
  };
  TAIL.forEach((b, i) => (p[b] = { ry: Math.sin(t * 9 - i * 0.6) * 0.3, rx: -0.15 }));
  return p;
}

const CLIPS: Record<ClipName, (t: number) => Pose> = { idle, walk, happy };
const FADE = 0.2;

export class KaijuAnimator {
  private current: ClipName = 'idle';
  private previous: ClipName | null = null;
  private fade = 1;
  private time = 0;
  speed = 1;

  constructor(private readonly model: KaijuModel) {}

  get clip(): ClipName {
    return this.current;
  }

  play(clip: ClipName): void {
    if (clip === this.current) return;
    this.previous = this.current;
    this.current = clip;
    this.fade = 0;
  }

  update(dt: number): void {
    this.time += dt * this.speed;
    this.fade = Math.min(1, this.fade + dt / FADE);
    const a = CLIPS[this.current](this.time);
    const b = this.previous && this.fade < 1 ? CLIPS[this.previous](this.time) : null;
    const k = this.fade;
    (Object.keys(this.model.bones) as BoneName[]).forEach((name) => {
      const bone = this.model.bones[name];
      const rest = this.model.rest[name];
      const pa = a[name] ?? {};
      const pb = b?.[name] ?? {};
      const mix = (key: keyof BonePose, def: number): number => {
        const va = pa[key] ?? def;
        return b ? (pb[key] ?? def) * (1 - k) + va * k : va;
      };
      bone.rotation.set(rest.rotation.x + mix('rx', 0), rest.rotation.y + mix('ry', 0), rest.rotation.z + mix('rz', 0));
      bone.position.y = rest.position.y + mix('py', 0);
      bone.scale.y = rest.scale.y * mix('sy', 1);
    });
  }
}
