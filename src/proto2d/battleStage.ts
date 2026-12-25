/**
 * セルルック2D試作：バトル画面のステージ（1280×720 固定座標の Canvas）。
 * 背景・モンスター・演出（白フラッシュ／画面ゆれ／ヒットストップ／残像／集中線／技エフェクト／カメラズーム）を描く。
 */
import type { AppearanceElementId } from '../core/types/appearance.ts';
import type { MonsterSprite } from './monsterSprite.ts';
import { cutoutFor, drawRig, pointOn, shootsFromHands, walksOnLegs, type CutoutRig, type RigPose } from './cutout/cutoutRig.ts';
import { stageRigPose } from './cutout/cutoutMotion.ts';
import { dodgeLead, drawFrameAnim, facePos, frameActionLength, hasFrameAction, loadFrameAnim, pickFrame, type FrameAnim, type FramePick } from './frames/frameAnim.ts';
import {
  ACTION_LENGTH,
  IMPACTS,
  SHOOT_FIRE,
  SHOOT_HIT,
  SPECIAL_CHARGE_END,
  SPECIAL_FIRE_END,
  actionPose,
  applyBlink,
  applyFaceOverride,
  applyIdle,
  type ActionKind,
  type FaceOverride,
  type Pose
} from './motion.ts';

export const STAGE_W = 1280;
export const STAGE_H = 720;

export interface EffectToggles {
  idle: boolean;
  flash: boolean;
  shake: boolean;
  hitstop: boolean;
  afterimage: boolean;
  speedlines: boolean;
  skillFx: boolean;
  zoom: boolean;
}

export const DEFAULT_TOGGLES: EffectToggles = {
  idle: true,
  flash: true,
  shake: true,
  hitstop: true,
  afterimage: true,
  speedlines: true,
  skillFx: true,
  zoom: true
};

export const ELEMENT_COLOR: Record<AppearanceElementId, string> = {
  fire: '#ff5a3c',
  water: '#3fb4ff',
  grass: '#52b52f',
  lightning: '#ffd426',
  earth: '#b07a3c',
  light: '#fff27a',
  dark: '#8a4fe0'
};

const ELEMENT_PALETTE: Record<AppearanceElementId, [string, string, string]> = {
  fire: ['#fff27a', '#ffb347', '#ff5a3c'],
  water: ['#e6f7ff', '#8fd8ff', '#1f8fe0'],
  grass: ['#e8ffc8', '#b9f08a', '#3f9a23'],
  lightning: ['#ffffff', '#fff27a', '#f5b400'],
  earth: ['#f1d7a8', '#c99a5b', '#7d5530'],
  light: ['#ffffff', '#fffbd1', '#ffd426'],
  dark: ['#e6d1ff', '#a36bf0', '#4a1f8a']
};

const NEUTRAL_COLOR = '#ffb400';
const NEUTRAL_PALETTE: [string, string, string] = ['#ffffff', '#ffe9a8', '#ffb400'];
const palOf = (el: AppearanceElementId | null): [string, string, string] => (el ? ELEMENT_PALETTE[el] : NEUTRAL_PALETTE);
const colorOf = (el: AppearanceElementId | null): string => (el ? ELEMENT_COLOR[el] : NEUTRAL_COLOR);
const easeOutK = (k: number) => 1 - (1 - k) ** 3;
/** 技の見た目から、体の動き（突進・発射・必殺技）を決める */
const actionOf = (kind: 'attack' | 'special', fx: StageSkillFx): ActionKind =>
  fx === 'ball' || fx === 'psywave' || fx === 'shot' ? 'shoot' : fx === 'ultShot' || fx === 'ultRush' || kind === 'special' ? 'special' : 'attack';
const FONT = "'M PLUS Rounded 1c','Hiragino Maru Gothic ProN','Segoe UI',sans-serif";

/** 技の見た目（core/game/skills.ts の SkillFx と同じ） */
export type StageSkillFx = 'tackle' | 'scratch' | 'slam' | 'tail' | 'ball' | 'psywave' | 'shot' | 'punch' | 'ultShot' | 'ultRush';

/** ゲーム本編から渡す「この攻撃の結果と見せ方」 */
export interface ScriptedAttack {
  damage: number;
  hpAfterPct: number;
  miss: boolean;
  crit: boolean;
  banner?: string;
  skillName?: string;
  /** 技名の下に出す説明（例：物理・射程 2.6m） */
  skillSub?: string;
  fx?: StageSkillFx;
  /** 技の属性（null＝無属性） */
  element?: AppearanceElementId | null;
  /** ダメージの大きさの段階 0〜3（大きいほど派手） */
  tier?: 0 | 1 | 2 | 3;
  /** 最大射程（m）。足元に射程の輪を出す */
  maxRangeM?: number;
  effectiveness?: 'good' | 'bad' | null;
  guarded?: boolean;
  /** 当たった相手が押し飛ばされる距離（m）。位置はエンジンが決め、表示は当たった瞬間に滑らせる */
  knockbackM?: number;
  /** カウンター（構えからの反撃）なら true。スローモーションで2体に寄る演出を出す（2026-12-15 ユーザー依頼） */
  counter?: boolean;
  /** 外れたときに出す言葉（既定は「MISS」）。カウンターの構えで受け流された技は「受け流し！」 */
  missText?: string;
  /**
   * 外れた技を、相手がよけて見せるか（既定 true）。相手が射程の外へ逃げて届かなかった技（エンジンの dodge）は false。
   * よける動き（回避のコマ割り）が無い種族は従来どおり「MISS」の文字だけ（2026-12-17 追加）
   */
  evade?: boolean;
}

/** 属性の漢字1文字（技の属性表示用） */
const ELEMENT_KANJI: Record<AppearanceElementId, string> = { fire: '炎', water: '水', grass: '草', lightning: '雷', earth: '土', light: '光', dark: '闇' };
/** 必殺技のカットインを見せている間は、技の動きを始めずに待つ（秒）。カットインと技の動き・ダメージが重ならないように */
const ULT_CUTIN_HOLD = 0.8;
/**
 * カウンターのスロー・アップ演出（2026-12-15 ユーザー依頼「カウンターが入ったときがわかりづらい」）【仮決め】
 * 反撃の動きが始まったら 2体の間へ寄り（ズーム）、当たるまでスロー、当たった瞬間に白く光らせて「COUNTER!!」、
 * そのあと COUNTER_AFTER 秒（実時間）さらにスローで余韻を見せてから元に戻す。上下に黒帯を出して「特別な瞬間」と分かるように。
 */
/** 寄りの強さ。2体とも画面に収まり、相手の技とこちらのかわし・反撃が両方見える程度（2026-12-15 改訂 1.55→1.4） */
const COUNTER_ZOOM = 1.4;
/** 当たるまでの再生速度（1＝ふつう）。2026-12-15 ユーザー依頼「スローモーションはもっとゆっくりでもいい」で 0.3→0.15 */
const COUNTER_SLOW_BEFORE = 0.15;
/** 当たったあとの再生速度（0.22→0.1） */
const COUNTER_SLOW_AFTER = 0.1;
/** 当たったあと、スロー・アップを続ける実時間（秒）（1.0→1.5） */
const COUNTER_AFTER = 1.5;
/** 当たらないまま続いたときの打ち切り（実時間・秒） */
const COUNTER_MAX = 8;
/**
 * カウンターの「かわし」（2026-12-15 ユーザー依頼「相手が攻撃しようとして、それをかわしながら攻撃してる感じに」）【仮決め】：
 * 相手の技が当たる COUNTER_DODGE 秒（試合内の時間）前に、こちらは身を沈めてのけぞり（残像つき）相手の技をかわし始める。
 * 相手の技は空を切り（受け流し・かわした・ガード）、のびきったところへ、こちらの踏み込みが当たる。
 * カウンターの動き（attack）は予備動作 0.2 秒・当たり 0.3 秒なので、相手の技が当たってから 0.3−COUNTER_DODGE 秒後に当たる
 */
const COUNTER_DODGE = 0.22;
/**
 * カウンターのカウンター（2026-12-15 ユーザー依頼）【仮決め】：相手のカウンターが動き出してから、この秒数（相手のカウンターの経過）で
 * こちらもかわし始める。こちらの技が空を切った直後に身を沈め、相手のカウンターをくぐってから返す
 */
const RECOUNTER_START = 0.24;
/** カウンターのカウンター中の再生速度（超スロー）と、当たったあとの余韻・打ち切り（実時間・秒） */
const DOUBLE_SLOW_BEFORE = 0.08;
const DOUBLE_SLOW_AFTER = 0.05;
const DOUBLE_AFTER = 2.0;
const DOUBLE_MAX = 16;
/** ダメージの数字などを、上の HUD（体力表示）に隠れない高さより下に出す（画面 px） */
const POPUP_MIN_Y = 215;

/** 闘技場の座標：1m あたりの横 px・奥行き px、リング中心の画面位置 */
const PX_PER_M = 50;
const DEPTH_PER_M = 17;
const RING_CX = STAGE_W / 2;
const RING_CY = 478;

const INK = '#0f1b33';
/** 咆哮の演出：身を引く溜め（秒）・音の波が相手に届くまで（秒）・吠える動き全体（秒）。2026-12-19 */
const ROAR_WINDUP = 0.14;
const ROAR_HIT = 0.32;
const ROAR_LIFE = 1.0;
/** 状態異常の見た目（2026-12-13 DEC-20261213-10）：体の色・頭の上の札・まわりの粒 */
export type StageStatus = 'poison' | 'burn' | 'fear' | 'para' | 'conf' | 'bind';

/**
 * 効果音を鳴らすきっかけ（2026-12-17 追加）。ステージは音を鳴らさず、onSfx に知らせるだけ（鳴らすのはゲーム画面側）。
 * hit：技が当たった瞬間（連続で当たる技は1回ごと。last は最後の1発）。miss：外れた技が届いた瞬間。
 * （hit の crit は会心の一撃。2026-12-18 追加）。counterSlow：カウンターのスロー演出が始まった。roar：咆哮。ult：必殺技のカットインが出た
 */
export type StageSfx =
  | { kind: 'hit'; fx: StageSkillFx; element: AppearanceElementId | null; tier: 0 | 1 | 2 | 3; guarded: boolean; counter: boolean; last: boolean; crit: boolean }
  | { kind: 'miss' }
  | { kind: 'counterSlow'; double: boolean }
  | { kind: 'roar' }
  | { kind: 'ult'; element: AppearanceElementId | null };
const STATUS_LOOK: Record<StageStatus, { label: string; color: string }> = {
  poison: { label: '毒', color: '#a04cff' },
  burn: { label: 'やけど', color: '#ff6a1f' },
  fear: { label: '恐怖', color: '#4a6cff' },
  para: { label: '麻痺', color: '#ffd426' },
  conf: { label: '混乱', color: '#ff6ad5' },
  bind: { label: '拘束', color: '#3fbf5f' }
};
/** しなり用作業キャンバスの左右の余白（スプライトpx） */
const BEND_PAD = 220;
/** 切り絵キャラを描く作業キャンバスの余白（スプライトpx）。腕を突き出すと 800px の外へはみ出すため */
const RIG_PAD_X = 260;
const RIG_PAD_Y = 200;

interface Ghost {
  pose: Pose;
  age: number;
  /** 走りの残像：残した場所（px）と寿命。無ければ攻撃の残像（その場・0.16秒） */
  at?: { x: number; y: number; size: number };
  life?: number;
  /** 切り絵キャラの残像：その時のパーツの姿勢 */
  rigPose?: RigPose;
  /** コマ割りキャラの残像：その時のコマ */
  framePick?: FramePick;
}

interface Actor {
  sprite: MonsterSprite;
  /**
   * 切り絵（パーツを関節で動かす）の切り分け。種族の定義が cutout/cutoutRig.ts の CUTOUT_RIGS にあれば使い、
   * 無ければ null（従来どおり1枚絵を弾ませる）。2026-12-12 追加
   */
  rig: CutoutRig | null;
  /** 今のパーツの姿勢 */
  rigPose?: RigPose;
  /**
   * コマ割りアニメ（public/sprites/frames_gpt/ の素材）。読み込めた種族は切り絵より優先して使う。
   * 読み込みは非同期なので、読み込み終わるまでは切り絵か1枚絵で動く。2026-12-13 追加
   */
  frames?: FrameAnim | null;
  /** 今見せているコマ */
  framePick?: FramePick;
  /** 回避（相手の外れた技をよける）を始めた時刻（simT）。2026-12-17 追加 */
  dodgeStart?: number;
  /** ガードの構えで待っている（エンジンの guarding） */
  guarding?: boolean;
  /** 今の被弾（hit・bigHit）をガードで受けた */
  hitGuarded?: boolean;
  side: 0 | 1;
  facing: 1 | -1;
  homeX: number;
  groundY: number;
  size: number;
  action: ActionKind;
  actionStart: number;
  seed: number;
  nextBlink: number;
  blinkStart: number | null;
  face: FaceOverride;
  ghosts: Ghost[];
  ghostTimer: number;
  lastPose: Pose | null;
  hp: number;
  /** ゲーム本編：位置の目標（px）・歩いているか・スタミナ（0〜1）。試作ページでは使わない */
  targetX?: number;
  walking?: boolean;
  staRatio?: number;
  /** 今の移動の速さ（m/秒）。速いほど小刻みに走って残像を残し、遅いほどのっしのっしと歩く */
  moveSpeedM?: number;
  /** 足音（砂ぼこり）のタイマー */
  stepTimer?: number;
  targetY?: number;
  targetSize?: number;
  /** 相手へ向かう向き（画面上の単位ベクトル）。踏み込みはこの向きに出る */
  ux: number;
  uy: number;
  /** 疲れの演出（汗・ハァハァ）のタイマー */
  tiredTimer: number;
  /** 画面上の移動速度（px/秒）と向き。速いほど残像・集中線を出す */
  vel?: { x: number; y: number; v: number };
  dashTimer?: number;
  /** 今出している技の見た目 */
  cur?: { fx: StageSkillFx; el: AppearanceElementId | null; tier: 0 | 1 | 2 | 3 };
  /** ゲーム本編（S08）から渡された「この攻撃の結果」。無ければ試作どおりの乱数ダメージ */
  pending?: {
    total: number;
    hpTo: number;
    impacts: number;
    done: number;
    miss: boolean;
    crit: boolean;
    tier: 0 | 1 | 2 | 3;
    eff: 'good' | 'bad' | null;
    guarded: boolean;
    knock: number;
    counter: boolean;
    missText?: string;
    evade: boolean;
  };
  /** 相手の攻撃が当たるまで待たせている移動先（ノックバック等で動いた位置を、当たった瞬間に反映する） */
  deferred?: { x: number; y: number; size: number };
  /** ノックバックで滑っている間（simT がこの時刻まで）。この間は速く寄せ、砂ぼこりを出す */
  knockUntil?: number;
}

interface Slash {
  x: number;
  y: number;
  age: number;
  life: number;
  ang: number;
  len: number;
  color: string;
  kind: 'claw' | 'arc';
}

interface Wave {
  x: number;
  y: number;
  age: number;
  life: number;
  r: number;
  color: string;
}

/**
 * 咆哮の演出（2026-12-19 追加）：吠えた側の体のふくらみ・口から相手へ広がる音の波、
 * ひるんだ側のびくっとした動きと頭の上を回る星（ひるみの秒数だけ）
 */
interface RoarFx {
  from: 0 | 1;
  age: number;
  /** 吠える動きと音の波の長さ（秒） */
  life: number;
  /** 音の波が届く距離（m） */
  rM: number;
  stunned: boolean;
  /** ひるみ（星）を見せる秒数 */
  stunSec: number;
}

interface RangeRing {
  x: number;
  y: number;
  rM: number;
  age: number;
  life: number;
  color: string;
  label: string;
}

interface Particle {
  kind: 'flame' | 'bubble' | 'leaf' | 'rock' | 'star' | 'orb' | 'spark' | 'confetti' | 'sweat';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  age: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  color2: string;
  gravity: number;
}

interface Burst {
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

interface Popup {
  text: string;
  x: number;
  y: number;
  age: number;
  big: boolean;
  /** 文字の大きさ（px）と色。省略時は big で決める */
  sizePx?: number;
  color?: string;
  life?: number;
  /** 文字の縁の色（属性色など） */
  edge?: string;
}

/** 技を出した側の頭の上に出す技名の札（通常技用。属性の漢字を色つきの丸で出す） */
interface SkillTag {
  side: 0 | 1;
  name: string;
  sub: string;
  el: AppearanceElementId | null;
  color: string;
  age: number;
  life: number;
}

export interface HudState {
  hp: [number, number];
}

export class BattleStage {
  toggles: EffectToggles = { ...DEFAULT_TOGGLES };
  speed = 1;
  /** 切り絵の定義がある種族を切り絵で動かすか（false なら全員1枚絵。比較・不具合時の逃げ道）。setActors の前に設定する */
  useCutout = true;
  /** コマ割りアニメの素材がある種族をコマ割りで動かすか（切り絵より優先）。setActors の前に設定する */
  useFrames = true;

  private ctx: CanvasRenderingContext2D;
  private bendCanvas: HTMLCanvasElement;
  private bendCtx: CanvasRenderingContext2D;
  /** 切り絵キャラを1体ぶん描く作業キャンバス（白フラッシュ・残像の色付けにも使う） */
  /** かかっている状態異常（表示の左右） */
  private statusFx: [StageStatus[], StageStatus[]] = [[], []];
  private statusTimer = [0, 0];
  private tintCanvas: HTMLCanvasElement | null = null;
  private tintColor = '#ffffff';
  private rigCanvas: HTMLCanvasElement;
  private rigCtx: CanvasRenderingContext2D;
  private actors: Actor[] = [];
  private simT = 0;
  private realLast = 0;
  private hitstop = 0;
  private shakeAmp = 0;
  private shakeX = 0;
  private shakeY = 0;
  private zoom = 1;
  private zoomTarget = 1;
  private focusX = STAGE_W / 2;
  private focusY = STAGE_H / 2;
  private focusTargetX = STAGE_W / 2;
  private focusTargetY = STAGE_H / 2;
  private speedLinesUntil = 0;
  private speedLineCenter = { x: STAGE_W / 2, y: 420 };
  private particles: Particle[] = [];
  private bursts: Burst[] = [];
  private popups: Popup[] = [];
  private banner: { text: string; age: number; life: number; color: string } | null = null;
  private winBanner: { side: 0 | 1; age: number } | null = null;
  private boltSeed = 1;
  private raf = 0;
  private running = false;
  private onHud: (h: HudState) => void;
  /** 効果音のきっかけを受け取る（無ければ何もしない。2026-12-17） */
  onSfx: ((cue: StageSfx) => void) | null = null;
  private autoTimers: number[] = [];
  /** ゲーム本編で位置を渡されたか（渡されたらスタミナゲージも描く） */
  private fieldMode = false;
  private dustTimer = 0;
  private slashes: Slash[] = [];
  private waves: Wave[] = [];
  private rings: RangeRing[] = [];
  private roars: RoarFx[] = [];
  private caption: { name: string; sub: string; side: 0 | 1; color: string; age: number; life: number; ult: boolean } | null = null;
  private tags: SkillTag[] = [];
  /** 必殺技のカットインが終わったら出す技名の札 */
  private ultTag: SkillTag | null = null;
  private screenFlash: { age: number; life: number; color: string; alpha: number } | null = null;
  /** スローモーションの残り時間（実時間の秒） */
  private slowmo = 0;
  /** カウンターのスロー・アップ演出中（age・hitAge は実時間の秒。hitAge は当たってからの秒、当たる前は null） */
  private counterCam: { side: 0 | 1; age: number; hitAge: number | null } | null = null;
  /**
   * 相手の技にかぶせて出すのを待っているカウンター（playCounterClash）。相手の技の経過（lt）が startAt になったら出す。
   * 必殺技の突進のように当たるまで長い技は、相手の技が当たる直前まで待ってから踏み込む
   */
  private counterQueue: { from: 0 | 1; kind: 'attack' | 'special'; r: ScriptedAttack; startAt: number; then?: ScriptedAttack } | null = null;
  /** カウンターのカウンターを見せている間（超スロー・「DOUBLE COUNTER!!」） */
  private doubleCounter = false;
  /** 観客の盛り上がり 0〜1 */
  private excite = 0.2;
  private bgCanvas: HTMLCanvasElement | null = null;
  /** 大会ごとのスタジアム画像（public/stadium/）。null なら絵を描いた夜のスタジアム */
  private stadium: HTMLImageElement | null = null;
  /** 画像の上にリング（石の円形リング）を描き重ねるか */
  private stadiumRing = true;
  /** 画像の中のリングの床の楕円（画像 px：中心x・中心y・横半径・縦半径）。あれば、その床がゲームのリングに重なるように合わせて描く */
  private stadiumFloor: [number, number, number, number] | null = null;
  /** 観客エフェクトの量（0＝なし、1＝最大）と、その観客たち（スタジアム画像の観客席の上に重ねる） */
  private crowdLevel = 0;
  /** 画像の中の観客席の帯 [上y, 下y, 除く左x, 除く右x]（画像 px）。観客エフェクトはこの帯の中に置く */
  private stadiumCrowd: number[] | null = null;
  private crowdFx: { x: number; y: number; s: number; ph: number; kind: 'fan' | 'light' | 'flag'; color: string }[] = [];
  private crowd: { x: number; y: number; r: number; color: string; ph: number }[] = [];
  private camFlashes: { x: number; y: number; age: number }[] = [];
  /** 今の間合い（m）。画面に表示する */
  private gapM: number | null = null;

  constructor(canvas: HTMLCanvasElement, onHud: (h: HudState) => void) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D が使えません');
    this.ctx = ctx;
    this.onHud = onHud;
    this.bendCanvas = document.createElement('canvas');
    this.bendCanvas.width = 800 + BEND_PAD * 2;
    this.bendCanvas.height = 800;
    const bctx = this.bendCanvas.getContext('2d');
    if (!bctx) throw new Error('Canvas 2D が使えません');
    this.bendCtx = bctx;
    this.rigCanvas = document.createElement('canvas');
    this.rigCanvas.width = 800 + RIG_PAD_X * 2;
    this.rigCanvas.height = 800 + RIG_PAD_Y;
    const rctx = this.rigCanvas.getContext('2d');
    if (!rctx) throw new Error('Canvas 2D が使えません');
    this.rigCtx = rctx;
  }

  setActors(left: MonsterSprite, right: MonsterSprite): void {
    const mk = (sprite: MonsterSprite, side: 0 | 1): Actor => ({
      sprite,
      rig: this.useCutout ? cutoutFor(sprite) : null,
      side,
      facing: side === 0 ? 1 : -1,
      homeX: side === 0 ? 430 : 830,
      groundY: side === 0 ? 562 : 552,
      size: side === 0 ? 270 : 250,
      action: 'idle',
      actionStart: this.simT,
      seed: side === 0 ? 0 : 2.1,
      nextBlink: this.simT + 1 + side * 0.9,
      blinkStart: null,
      face: this.actors[side]?.face ?? 'auto',
      ghosts: [],
      ghostTimer: 0,
      lastPose: null,
      hp: this.actors[side]?.hp ?? 100,
      ux: side === 0 ? 1 : -1,
      uy: 0,
      tiredTimer: 0
    });
    left.ghostColor = ELEMENT_COLOR[left.snapshot.element];
    right.ghostColor = ELEMENT_COLOR[right.snapshot.element];
    this.actors = [mk(left, 0), mk(right, 1)];
    this.emitHud();
    if (this.useFrames) this.framesReady = Promise.all(this.actors.map((a) => this.attachFrames(a))).then(() => undefined);
  }

  /** setActors のあと、コマ割りアニメの読み込みが終わる（素材が無い種族は何もしない）と解決する */
  framesReady: Promise<void> = Promise.resolve();

  /** コマ割りアニメの素材を読み、あればその役に付ける（切り絵より優先） */
  private async attachFrames(a: Actor): Promise<void> {
    const anim = await loadFrameAnim(a.sprite, a.sprite.faceCenter);
    if (!anim || !this.actors.includes(a)) return;
    a.frames = anim;
    a.rig = null;
    a.rigPose = undefined;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.realLast = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - this.realLast) / 1000);
      this.realLast = now;
      this.update(dt);
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.clearAuto();
  }

  setFace(side: 0 | 1, mode: FaceOverride): void {
    const a = this.actors[side];
    if (a) a.face = mode;
  }

  /** 攻撃（normal）・技（special）を出す */
  play(kind: 'attack' | 'special', from: 0 | 1): void {
    const a = this.actors[from];
    const b = this.actors[1 - from];
    if (!a || !b) return;
    if (a.action === 'victory' || a.action === 'defeat' || b.action === 'victory' || b.action === 'defeat') {
      this.reset(false);
    }
    this.setAction(a, kind);
    if (b.action !== 'idle') this.setAction(b, 'idle');
    if (kind === 'special') {
      const el = a.sprite.snapshot.element;
      const name = { fire: '炎', water: '水', grass: '草', lightning: '雷', earth: '土', light: '光', dark: '闇' }[el];
      this.banner = { text: `${name}の技 発動！`, age: 0, life: 1.6, color: ELEMENT_COLOR[el] };
    }
  }

  /**
   * ゲーム本編用：バトルエンジンが決めた結果どおりに攻撃を見せる（2026-12-12 追加・改訂）。
   * 技ごとの見た目（fx）・属性・ダメージの段階（tier）で演出を変え、技名を大きく出し、足元に射程の輪を出す。
   */
  playScripted(kind: 'attack' | 'special', from: 0 | 1, r: ScriptedAttack, overlap = false): void {
    const a = this.actors[from];
    const b = this.actors[1 - from];
    if (!a || !b) return;
    if (a.action === 'victory' || a.action === 'defeat' || b.action === 'victory' || b.action === 'defeat') this.reset(false);
    const fx: StageSkillFx = r.fx ?? (kind === 'special' ? 'ultShot' : 'tackle');
    const action = actionOf(kind, fx);
    this.setAction(a, action);
    // overlap：相手の技を止めずに重ねて出す（カウンターを相手の技にかぶせるとき）
    if (!overlap && (b.action === 'attack' || b.action === 'shoot' || b.action === 'special')) this.setAction(b, 'idle');
    const el = r.element === undefined ? a.sprite.snapshot.element : r.element;
    const tier = r.tier ?? 1;
    a.cur = { fx, el, tier };
    a.pending = {
      total: r.damage,
      hpTo: r.hpAfterPct,
      impacts: IMPACTS[action]?.length ?? 1,
      done: 0,
      miss: r.miss,
      crit: r.crit,
      tier,
      eff: r.effectiveness ?? null,
      guarded: !!r.guarded,
      knock: r.knockbackM ?? 0,
      counter: !!r.counter,
      ...(r.missText ? { missText: r.missText } : {}),
      evade: r.evade !== false
    };
    if (r.counter) {
      if (this.counterCam?.side !== from || this.counterCam.hitAge !== null) {
        this.counterCam = { side: from, age: 0, hitAge: null };
        this.onSfx?.({ kind: 'counterSlow', double: this.doubleCounter });
      }
      this.excite = Math.min(1, this.excite + 0.3);
    }
    const ult = action === 'special';
    if (r.skillName) {
      // 必殺技：先に大きなカットインだけを見せ、消えてから技の動きを始める。通常技：頭の上に技名の札
      const tag: SkillTag = { side: from, name: r.skillName, sub: r.skillSub ?? '', el, color: colorOf(el), age: 0, life: ult ? 1.6 : 1.3 };
      this.tags = this.tags.filter((x) => x.side !== from);
      if (ult) {
        this.caption = { name: r.skillName, sub: r.skillSub ?? '', side: from, color: colorOf(el), age: 0, life: ULT_CUTIN_HOLD + 0.2, ult };
        this.ultTag = tag;
        this.onSfx?.({ kind: 'ult', element: el });
      } else this.tags.push(tag);
      this.banner = null;
    } else if (r.banner) this.banner = { text: r.banner, age: 0, life: 1.6, color: colorOf(el) };
    if (r.maxRangeM) this.rings.push({ x: a.homeX, y: a.groundY, rM: r.maxRangeM, age: 0, life: ult ? 1.6 : 0.9, color: colorOf(el), label: `射程 ${r.maxRangeM}m` });
    if (ult) this.excite = Math.min(1, this.excite + 0.3);
  }

  /**
   * カウンターの打ち合い（2026-12-15 ユーザー依頼「カウンターは相手の攻撃にこっちの攻撃をかぶせるもの」）：
   * 相手（attacker）の技を出させ、その技が当たる COUNTER_DODGE 秒前から、こちらは身をかわしつつカウンターの踏み込みを始める。
   * 相手の技が空を切った直後、のびきった相手にカウンターが当たる。必殺技の突進のように連続で当たる技は、
   * 途中でカウンターが当たると残りは止まる（cutOff）。通常技なら相手の出だしからスローで見せる。
   */
  playCounterClash(attackKind: 'attack' | 'special', attacker: 0 | 1, attack: ScriptedAttack, counterKind: 'attack' | 'special', counter: ScriptedAttack, reCounter?: ScriptedAttack): void {
    this.counterQueue = null;
    // reCounter：カウンターのカウンター。相手のカウンター（counter）は空振りにして、それをかわした attacker が reCounter を返す
    this.doubleCounter = !!reCounter;
    this.playScripted(attackKind, attacker, attack);
    const a = this.actors[attacker];
    if (!a) return;
    const atkImpact = IMPACTS[a.action]?.[0]?.t ?? 0.3;
    this.counterQueue = { from: (1 - attacker) as 0 | 1, kind: counterKind, r: counter, startAt: atkImpact - COUNTER_DODGE, ...(reCounter ? { then: reCounter } : {}) };
    // 通常技：相手が技を出そうとするところからスロー・アップで見せる（必殺技はカットインのあと、こちらが動き出してから）
    if (a.action !== 'special') {
      this.counterCam = { side: (1 - attacker) as 0 | 1, age: 0, hitAge: null };
      this.onSfx?.({ kind: 'counterSlow', double: this.doubleCounter });
    }
    this.launchQueuedCounter();
  }

  /** 待たせているカウンターを、相手の技の経過に合わせて出す（出したら true） */
  private launchQueuedCounter(): boolean {
    const q = this.counterQueue;
    if (!q) return false;
    const att = this.actors[1 - q.from];
    const attacking = !!att && (att.action === 'attack' || att.action === 'shoot' || att.action === 'special');
    const lt = attacking ? this.simT - att.actionStart : Infinity;
    if (lt < q.startAt) return false;
    this.counterQueue = null;
    this.playScripted(q.kind, q.from, q.r, true);
    const c = this.actors[q.from];
    if (c) {
      const h = this.headPoint(c);
      this.popups.push({ text: q.then === undefined && this.doubleCounter ? 'さらに見切った！' : '見切った！', x: h.x, y: h.y - 30, age: 0, big: false, sizePx: 32, color: '#ffd426', life: 1.4 });
    }
    // カウンターのカウンター：相手のカウンターが動き出したら、こちらもかわして返す準備
    if (q.then) this.counterQueue = { from: (1 - q.from) as 0 | 1, kind: 'attack', r: q.then, startAt: RECOUNTER_START };
    return true;
  }

  /** カウンターが先に当たって止まった相手の技の結果を、その場で見せる（外れ・受け流し、またはガードしたダメージ） */
  private cutOff(att: Actor, victim: Actor): void {
    const p = att.pending;
    if (!p) return;
    att.pending = undefined;
    const h = this.headPoint(victim);
    if (p.miss) {
      this.popups.push({ text: p.missText ?? 'MISS', x: h.x, y: h.y - 60, age: 0, big: false, color: '#9fb0d0' });
      return;
    }
    victim.hp = p.hpTo;
    this.emitHud();
    this.popups.push({ text: `${p.total}`, x: h.x, y: h.y - 60, age: 0, big: false, sizePx: 40, color: '#ffffff' });
    if (p.guarded) this.popups.push({ text: 'ガード！', x: h.x, y: h.y - 20, age: -0.05, big: false, sizePx: 30, color: '#8fd8ff', life: 1.3 });
  }

  /**
   * スタジアムの背景画像を差し替える（2026-12-12 DEC-20261212-46）。
   * 画像は 16:9（推奨 1920×1080）。画面 1280×720 の外側に上下左右 5％ずつはみ出す大きさ（1408×792 相当）に引き伸ばして描く
   * （カメラの寄り・画面ゆれで端が見えないように）。drawRing が true なら画像の上に石の円形リングを描き重ねる。
   */
  setStadium(img: HTMLImageElement | null, drawRing = true, floor: [number, number, number, number] | null = null, crowd: number[] | null = null): void {
    this.stadium = img;
    this.stadiumRing = drawRing;
    this.stadiumFloor = floor;
    this.stadiumCrowd = crowd;
    if (this.crowdLevel > 0) this.setCrowd(this.crowdLevel);
    this.bgCanvas = null;
  }

  /**
   * 観客エフェクトの量を決める（2026-12-12 DEC-20261212-48）。0〜1。大会の格とラウンドで決める。
   * 画像の観客席の帯（stadiums.json の crowd）に、揺れるペンライトと旗を並べ、
   * 盛り上がり（大ダメージ・必殺技で上がる）に合わせて激しく動かす。カメラのフラッシュも増やす。
   */
  setCrowd(level: number): void {
    this.crowdLevel = Math.max(0, Math.min(1, level));
    const n = Math.round(this.crowdLevel * 170);
    // 観客を置く帯（画面 px）。画像に観客席の帯が書いてあればそこへ、無ければ既定の帯
    let y0 = 186;
    let y1 = 262;
    let ex: [number, number] | null = null;
    const band = this.stadiumCrowd;
    if (this.stadium && band && band.length >= 2) {
      const a = this.imgToStage(0, band[0]!);
      const b = this.imgToStage(0, band[1]!);
      y0 = Math.max(196, a.y);
      y1 = Math.max(y0 + 20, b.y);
      if (band.length >= 4) ex = [this.imgToStage(band[2]!, 0).x, this.imgToStage(band[3]!, 0).x];
    }
    let seed = 97;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const colors = ['#ff5a3c', '#ffd426', '#3fb4ff', '#7ed957', '#ff7ad9', '#ffffff', '#a36bf0'];
    this.crowdFx = [];
    for (let i = 0; i < n; i++) {
      const k = rnd();
      const r = rnd();
      let x = -20 + rnd() * (STAGE_W + 40);
      if (ex && x > ex[0] && x < ex[1]) x = rnd() < 0.5 ? ex[0] - rnd() * 60 : ex[1] + rnd() * 60;
      this.crowdFx.push({
        x,
        y: y0 + k * (y1 - y0),
        s: 0.7 + k * 0.5,
        ph: rnd() * 6.28,
        kind: r < 0.75 ? 'light' : 'flag', // 観客の影は絵のタッチに合わないため使わない（2026-12-12）
        color: colors[Math.floor(rnd() * colors.length)]!
      });
    }
    // 奥（上の列）から描く
    this.crowdFx.sort((a, b) => a.y - b.y);
  }

  /** 画像の座標（px）→ 画面の座標（背景を描くときと同じ合わせ方） */
  private imgToStage(x: number, y: number): { x: number; y: number } {
    const img = this.stadium;
    if (!img) return { x, y };
    const fl = this.stadiumFloor;
    if (fl) {
      const sx = (10 * PX_PER_M) / fl[2];
      const sy = Math.min(sx * 1.08, Math.max(sx * 0.92, (10 * DEPTH_PER_M) / fl[3]));
      return { x: RING_CX + (x - fl[0]) * sx, y: RING_CY + (y - fl[1]) * sy };
    }
    const sc = Math.max((STAGE_W * 1.1) / img.naturalWidth, (STAGE_H * 1.1) / img.naturalHeight);
    return { x: (STAGE_W - img.naturalWidth * sc) / 2 + x * sc, y: (STAGE_H - img.naturalHeight * sc) / 2 + y * sc };
  }

  /** 観客エフェクト（スタジアム画像の観客席の上に重ねる） */
  private drawCrowdFx(ctx: CanvasRenderingContext2D): void {
    if (this.crowdFx.length === 0) return;
    const t = this.simT;
    const ex = this.excite;
    const speed = 5 + ex * 8;
    ctx.save();
    ctx.lineCap = 'round';
    for (const p of this.crowdFx) {
      const s = p.s;
      const jump = Math.max(0, Math.sin(t * speed + p.ph)) * (1.5 + ex * 9) * s;
      const y = p.y - jump;
      if (p.kind === 'fan') {
        // 観客の影：頭と肩。盛り上がると腕を上げて振る
        ctx.fillStyle = 'rgba(14,18,40,0.82)';
        ctx.beginPath();
        ctx.arc(p.x, y - 9 * s, 5.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(p.x, y + 2 * s, 9 * s, 7 * s, 0, Math.PI, 0);
        ctx.fill();
        if (ex > 0.3 || (p.ph * 10) % 3 < 1) {
          const wave = Math.sin(t * (speed * 1.3) + p.ph) * 0.5;
          ctx.strokeStyle = 'rgba(14,18,40,0.82)';
          ctx.lineWidth = 3 * s;
          ctx.beginPath();
          ctx.moveTo(p.x - 6 * s, y - 2 * s);
          ctx.lineTo(p.x - 10 * s + wave * 6 * s, y - 18 * s);
          ctx.moveTo(p.x + 6 * s, y - 2 * s);
          ctx.lineTo(p.x + 10 * s - wave * 6 * s, y - 18 * s);
          ctx.stroke();
        }
      } else if (p.kind === 'light') {
        // ペンライト：左右に振る。光の帯を太く薄く＋細く明るく
        const ang = Math.sin(t * (3 + ex * 6) + p.ph) * (0.35 + ex * 0.6);
        const len = 18 * s;
        const tx = p.x + Math.sin(ang) * len;
        const ty = y - Math.cos(ang) * len;
        ctx.globalAlpha = 0.35 + ex * 0.3;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 9 * s;
        ctx.beginPath();
        ctx.moveTo(p.x, y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3 * s;
        ctx.beginPath();
        ctx.moveTo(p.x, y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      } else {
        // 旗：竿と、はためく三角の布
        const sway = Math.sin(t * (4 + ex * 6) + p.ph);
        const top = y - 30 * s;
        ctx.strokeStyle = 'rgba(14,18,40,0.9)';
        ctx.lineWidth = 2 * s;
        ctx.beginPath();
        ctx.moveTo(p.x, y);
        ctx.lineTo(p.x, top);
        ctx.stroke();
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(p.x, top);
        ctx.quadraticCurveTo(p.x + 10 * s, top + 3 * s + sway * 4 * s, p.x + (20 + sway * 3) * s, top + 6 * s + sway * 3 * s);
        ctx.lineTo(p.x, top + 13 * s);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(14,18,40,0.9)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** HP（0〜100）を直接合わせる（回復・試合開始時） */
  setHp(side: 0 | 1, pct: number): void {
    const a = this.actors[side];
    if (!a) return;
    a.hp = Math.max(0, Math.min(100, pct));
    this.emitHud();
  }

  /**
   * ゲーム本編用：バトルエンジンの位置（m、リング中心が原点）・移動中か・スタミナ率・間合いを渡す（2026-12-12 改訂）。
   * 円形リングを斜め上から見た形に置く（x は左右、y は奥〜手前）。手前ほど大きく描く。
   */
  setField(posM: [[number, number], [number, number]], moving: [boolean, boolean], staRatio: [number, number], gapM?: number, speedM?: [number, number]): void {
    const first = !this.fieldMode;
    this.fieldMode = true;
    this.gapM = gapM ?? null;
    const tx = posM.map((p) => RING_CX + p[0] * PX_PER_M);
    const ty = posM.map((p) => RING_CY + p[1] * DEPTH_PER_M);
    // 画面で重なりすぎないよう、奥行きが近いときは左右に少し離して描く（見た目だけ）
    const minSep = 220;
    const dxp = tx[1]! - tx[0]!;
    if (Math.abs(ty[1]! - ty[0]!) < 110 && Math.abs(dxp) < minSep) {
      const mid = (tx[0]! + tx[1]!) / 2;
      const dir = dxp === 0 ? 1 : Math.sign(dxp);
      tx[0] = mid - (dir * minSep) / 2;
      tx[1] = mid + (dir * minSep) / 2;
    }
    // 見た目で離したぶん、リングの外へはみ出さないようにする（床の楕円の内側 86％まで）
    for (const i of [0, 1]) {
      const dy = (ty[i]! - RING_CY) / (10 * DEPTH_PER_M);
      const half = Math.sqrt(Math.max(0, 1 - dy * dy)) * 10 * PX_PER_M * 0.86;
      tx[i] = Math.max(RING_CX - half, Math.min(RING_CX + half, tx[i]!));
    }
    for (const a of this.actors) {
      const size = 250 * (1 + posM[a.side]![1] * 0.028);
      // 相手の攻撃がまだ当たっていないなら、押し飛ばされた位置は当たった瞬間まで待たせる
      const incoming = this.actors[1 - a.side]?.pending;
      if (!first && ((incoming && !incoming.miss) || this.counterQueue?.from === 1 - a.side)) {
        a.deferred = { x: tx[a.side]!, y: ty[a.side]!, size };
        a.walking = false;
        a.staRatio = Math.max(0, Math.min(1, staRatio[a.side]));
        if (speedM) a.moveSpeedM = speedM[a.side];
        continue;
      }
      a.deferred = undefined;
      a.targetX = tx[a.side]!;
      a.targetY = ty[a.side]!;
      a.targetSize = size;
      if (first) {
        a.homeX = a.targetX;
        a.groundY = a.targetY;
        a.size = a.targetSize;
      }
      a.walking = moving[a.side];
      a.staRatio = Math.max(0, Math.min(1, staRatio[a.side]));
      if (speedM) a.moveSpeedM = speedM[a.side];
    }
  }

  /** 攻撃の動きを見せている途中か（エンジンはこの間止めて、動きと結果をずらさない） */
  isBusy(): boolean {
    if (this.hitstop > 0 || this.counterCam || this.counterQueue) return true;
    return this.actors.some((a) => a.pending !== undefined || ((a.action === 'attack' || a.action === 'shoot' || a.action === 'special') && this.simT - a.actionStart < (ACTION_LENGTH[a.action] ?? 0)));
  }

  /** 画面中央に大きな文字を出す（「試合開始！」など） */
  announce(text: string, color = '#ffd426', life = 1.4): void {
    this.banner = { text, age: 0, life, color };
  }

  /**
   * 咆哮（2026-12-13 DEC-20261213-09）：画面をゆらし、届く範囲の輪を広げ、技名の札を出す。
   * stunned が true なら相手の頭の上に「ひるんだ！」と出して痛がる顔にする（ひるみの秒数だけ）。
   */
  roar(from: 0 | 1, rangeM: number, name: string, stunned: boolean, resultText: string, stunSec = 1): void {
    const a = this.actors[from];
    const b = this.actors[1 - from];
    if (!a || !b) return;
    if (this.toggles.shake) this.shakeAmp = Math.max(this.shakeAmp, 30);
    this.onSfx?.({ kind: 'roar' });
    this.rings.push({ x: a.homeX, y: a.groundY, rM: rangeM, age: 0, life: 1.1, color: '#ffb347', label: '咆哮' });
    // 2026-12-19：吠えたと分かるように、体をふくらませ・口から音の波・集中線・「ガオォォッ!!」の文字を出す
    this.roars = this.roars.filter((r) => r.from !== from);
    this.roars.push({ from, age: 0, life: ROAR_LIFE, rM: rangeM, stunned, stunSec: Math.max(0.4, stunSec) });
    const ha = this.headPoint(a);
    const mouth = { x: ha.x + a.facing * a.size * 0.12, y: ha.y + a.size * 0.05 };
    for (let i = 0; i < 3; i++) this.waves.push({ x: mouth.x, y: mouth.y, age: ROAR_WINDUP - i * 0.1, life: 0.5, r: 120 + i * 40, color: '#ffb347' });
    if (this.toggles.speedlines) {
      this.speedLinesUntil = this.simT + ROAR_WINDUP + 0.55;
      this.speedLineCenter = mouth;
    }
    if (this.toggles.flash) this.screenFlash = { age: 0, life: 0.3, color: '#ffb347', alpha: 0.3 };
    this.popups.push({ text: 'ガオォォッ!!', x: ha.x - a.facing * a.size * 0.15, y: ha.y - 110, age: -ROAR_WINDUP, big: false, sizePx: 58, color: '#ff9a2e', edge: '#fff2b0', life: 1.2 });
    this.tags = this.tags.filter((x) => x.side !== from);
    this.tags.push({ side: from, name, sub: '妨害　ひるませる', el: a.sprite.snapshot.element, color: '#ffb347', age: 0, life: 1.2 });
    const hb = this.headPoint(b);
    this.popups.push({ text: resultText, x: hb.x, y: hb.y - 60, age: -ROAR_HIT, big: false, sizePx: 34, color: stunned ? '#ffd426' : '#9fb0d0', life: 1.4 });
    if (stunned) {
      b.face = 'hurt';
      window.setTimeout(() => {
        if (b.face === 'hurt') b.face = 'auto';
      }, Math.max(400, stunSec * 1000 / Math.max(0.1, this.speed)));
    }
  }

  /** 状態異常を見た目に出す（表示の左右で渡す）。体の色が脈打ち、頭の上に大きな札、まわりに粒が出る */
  setStatus(side: 0 | 1, kinds: readonly StageStatus[]): void {
    this.statusFx[side] = [...kinds];
  }

  /** 状態異常にかかった瞬間：大きな文字と、その色のはじける粒 */
  statusHit(side: 0 | 1, kind: StageStatus): void {
    const a = this.actors[side];
    if (!a) return;
    const look = STATUS_LOOK[kind];
    const h = this.headPoint(a);
    this.popups.push({ text: `${look.label}！`, x: h.x, y: h.y - 70, age: 0, big: false, sizePx: 44, color: look.color, life: 1.4 });
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      this.spawn('orb', a.homeX, a.groundY - a.size * 0.35, Math.cos(ang) * 260, Math.sin(ang) * 200 - 80, 0.6, 18, look.color, look.color, 200);
    }
  }

  /**
   * ガードの構え（エンジンの guarding）を見た目に出す（表示の左右で渡す）。2026-12-17 追加。
   * 構えている間はガードのコマ割りの「構え」のコマで止めて待つ（素材が無い種族は何も変わらない）
   */
  setGuarding(side: 0 | 1, on: boolean): void {
    const a = this.actors[side];
    if (!a || !!a.guarding === on) return;
    a.guarding = on;
    // 構え始めからコマを進める（待機中に構えたとき）
    if (on && a.action === 'idle') a.actionStart = this.simT;
  }

  /** 短い文字を頭の上に出す（ガード・回復など） */
  popText(side: 0 | 1, text: string): void {
    const a = this.actors[side];
    if (!a) return;
    const h = this.headPoint(a);
    this.popups.push({ text, x: h.x, y: h.y - 60, age: 0, big: false });
  }

  victory(winner: 0 | 1): void {
    const w = this.actors[winner];
    const l = this.actors[1 - winner];
    if (!w || !l) return;
    this.setAction(w, 'victory');
    this.setAction(l, 'defeat');
    this.winBanner = { side: winner, age: 0 };
    this.caption = null;
    this.tags = [];
    this.ultTag = null;
    this.excite = 1;
    for (let i = 0; i < 70; i++) {
      this.particles.push({
        kind: 'confetti',
        x: Math.random() * STAGE_W,
        y: -20 - Math.random() * 200,
        vx: (Math.random() - 0.5) * 80,
        vy: 120 + Math.random() * 120,
        life: 3.5,
        age: 0,
        size: 8 + Math.random() * 8,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 10,
        color: ['#ffd426', '#ff5a3c', '#3fb4ff', '#7ed957', '#ffffff'][i % 5]!,
        color2: INK,
        gravity: 40
      });
    }
  }

  reset(full = true): void {
    this.clearAuto();
    for (const a of this.actors) {
      this.setAction(a, 'idle');
      if (full) a.hp = 100;
    }
    this.winBanner = null;
    this.banner = null;
    this.particles = [];
    this.bursts = [];
    this.popups = [];
    this.slashes = [];
    this.waves = [];
    this.rings = [];
    this.roars = [];
    this.caption = null;
    this.tags = [];
    this.ultTag = null;
    this.screenFlash = null;
    this.slowmo = 0;
    this.counterCam = null;
    this.counterQueue = null;
    this.doubleCounter = false;
    this.hitstop = 0;
    this.speedLinesUntil = 0;
    this.emitHud();
  }

  /** おまかせ再生：攻撃→被弾→技→勝利を順に流す */
  autoPlay(): void {
    this.reset();
    const seq: [number, () => void][] = [
      [400, () => this.play('attack', 0)],
      [1500, () => this.play('attack', 1)],
      [2700, () => this.play('special', 0)],
      [5000, () => this.victory(0)]
    ];
    for (const [ms, fn] of seq) this.autoTimers.push(window.setTimeout(fn, ms / this.speed));
  }

  private clearAuto(): void {
    for (const id of this.autoTimers) clearTimeout(id);
    this.autoTimers = [];
  }

  private setAction(a: Actor, kind: ActionKind): void {
    a.action = kind;
    a.actionStart = this.simT;
  }

  private emitHud(): void {
    this.onHud({ hp: [this.actors[0]?.hp ?? 100, this.actors[1]?.hp ?? 100] });
  }

  // ───────────────────────── 更新 ─────────────────────────

  private reach(a: Actor, b: Actor): number {
    const wa = ((a.sprite.bbox.x1 - a.sprite.bbox.x0) * a.size) / 800;
    const wb = ((b.sprite.bbox.x1 - b.sprite.bbox.x0) * b.size) / 800;
    const dist = Math.hypot(b.homeX - a.homeX, b.groundY - a.groundY);
    return Math.max(40, dist - (wa + wb) * 0.46 * Math.abs(a.ux) - 50 * Math.abs(a.uy));
  }

  /** 踏み込み・のけぞりの画面上のずれ（相手へ向かう向き） */
  private offX(a: Actor, pose: Pose | null): number {
    return (pose?.x ?? 0) * a.ux;
  }
  private offY(a: Actor, pose: Pose | null): number {
    return (pose?.x ?? 0) * a.uy;
  }

  private update(realDt: number): void {
    // 大ダメージの瞬間・カウンターはスローモーション
    const cc = this.counterCam;
    if (cc) {
      cc.age += realDt;
      if (cc.hitAge !== null) cc.hitAge += realDt;
      const dbl = this.doubleCounter;
      if ((cc.hitAge !== null && cc.hitAge >= (dbl ? DOUBLE_AFTER : COUNTER_AFTER)) || cc.age >= (dbl ? DOUBLE_MAX : COUNTER_MAX)) {
        this.counterCam = null;
        if (!this.counterQueue) this.doubleCounter = false;
      }
    }
    const slowBefore = this.doubleCounter ? DOUBLE_SLOW_BEFORE : COUNTER_SLOW_BEFORE;
    const slowAfter = this.doubleCounter ? DOUBLE_SLOW_AFTER : COUNTER_SLOW_AFTER;
    const slow = this.counterCam ? (this.counterCam.hitAge === null ? slowBefore : slowAfter) : this.slowmo > 0 ? 0.35 : 1;
    if (this.slowmo > 0) this.slowmo -= realDt;
    const dt = realDt * this.speed * slow;
    this.updateStatusFx(dt);
    this.excite = Math.max(0.15, this.excite - realDt * 0.12);
    if (this.screenFlash) {
      this.screenFlash.age += realDt;
      if (this.screenFlash.age > this.screenFlash.life) this.screenFlash = null;
    }
    // 画面ゆれはヒットストップ中も続ける
    if (this.toggles.shake && this.shakeAmp > 0.3) {
      this.shakeX = (Math.random() * 2 - 1) * this.shakeAmp;
      this.shakeY = (Math.random() * 2 - 1) * this.shakeAmp * 0.6;
      this.shakeAmp *= Math.exp(-dt * 9);
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
      this.shakeAmp = 0;
    }
    if (this.hitstop > 0) {
      // カウンターのスロー中は、止めの長さだけはスローにしない（止めで余韻の時間を使い切らないように）
      this.hitstop -= this.counterCam ? realDt * this.speed : dt;
      return;
    }
    const prevT = this.simT;
    this.simT += dt;
    const t = this.simT;
    // 必殺技のカットイン中は技の動きを止めておく（カットインが消えてから溜め・発射）
    if (this.caption?.ult && this.caption.age < ULT_CUTIN_HOLD) {
      const ua = this.actors[this.caption.side];
      if (ua && ua.action === 'special') ua.actionStart = t;
    } else if (this.ultTag) {
      this.tags = this.tags.filter((x) => x.side !== this.ultTag!.side);
      this.tags.push(this.ultTag);
      this.ultTag = null;
    }

    // 相手の技にかぶせるカウンター：相手の技が当たる直前に当たるタイミングで踏み込む
    this.launchQueuedCounter();
    for (const a of this.actors) {
      const other = this.actors[1 - a.side];
      const len = ACTION_LENGTH[a.action];
      const lt = t - a.actionStart;
      const plt = prevT - a.actionStart;
      // 属性つきの通常技：出している間、体のまわりに属性の粒（炎・泡・葉など）をまとう
      const curEl = a.cur?.el ?? null;
      if (this.fieldMode && curEl && (a.action === 'attack' || a.action === 'shoot') && lt < 0.55 && Math.random() < 0.8) {
        const c = this.bodyCenter(a);
        const pk: Particle['kind'] = curEl === 'fire' ? 'flame' : curEl === 'water' ? 'bubble' : curEl === 'grass' ? 'leaf' : curEl === 'earth' ? 'rock' : curEl === 'light' || curEl === 'lightning' ? 'star' : 'orb';
        const pal = palOf(curEl);
        const ang = Math.random() * Math.PI * 2;
        this.spawn(pk, c.x + Math.cos(ang) * 70, c.y + Math.sin(ang) * 60, Math.cos(ang) * 40, -90 - Math.random() * 80, 0.55, 9 + Math.random() * 8, pal[1], pal[2], pk === 'rock' ? 400 : -40);
      }
      // 当たり判定（時刻を跨いだら発火）
      const imps = IMPACTS[a.action];
      // 外れる技：相手は、一番よけたコマが技の当たる時刻にくるように、少し前からよけ始める（回避のコマ割りがある種族だけ。2026-12-17）
      const pm = a.pending;
      if (imps && other && pm?.miss && pm.evade && pm.done === 0 && other.frames && other.action === 'idle' && other.dodgeStart === undefined) {
        const lead = dodgeLead(other.frames);
        const first = imps[0];
        if (lead !== null && first && plt < first.t - lead && lt >= first.t - lead) other.dodgeStart = t;
      }
      if (imps && other) {
        for (const imp of imps) {
          if (plt < imp.t && lt >= imp.t) this.impact(a, other, imp.power);
        }
      }
      if (a.action === 'special') this.specialFx(a, other, lt, dt);
      if (a.action === 'shoot') this.shootFx(a, other, lt, dt);
      if (len !== null && lt >= len) this.setAction(a, 'idle');
      if (a.dodgeStart !== undefined && (a.action !== 'idle' || !a.frames || t - a.dodgeStart >= frameActionLength(a.frames, 'dodge'))) a.dodgeStart = undefined;
      // まばたきの予定
      if (a.blinkStart === null && t >= a.nextBlink) a.blinkStart = t;
      if (a.blinkStart !== null && t - a.blinkStart > 0.16) {
        a.blinkStart = null;
        a.nextBlink = t + 1.8 + Math.random() * 3;
      }
      // 残像
      for (const g of a.ghosts) g.age += dt;
      a.ghosts = a.ghosts.filter((g) => g.age < (g.life ?? 0.16));
    }

    // 位置（ゲーム本編）：目標へなめらかに寄せる。歩いていれば砂ぼこり
    if (this.fieldMode) {
      const k0 = 1 - Math.exp(-dt * 10);
      const kKnock = 1 - Math.exp(-dt * 7);
      this.dustTimer += dt;
      for (const a of this.actors) {
        if (a.targetX === undefined) continue;
        const knocking = (a.knockUntil ?? 0) > this.simT;
        const k = knocking ? kKnock : k0;
        if (knocking && Math.random() < 0.7) {
          // 押し飛ばされて地面を滑る砂ぼこり
          this.spawn('rock', a.homeX + (Math.random() - 0.5) * 50, a.groundY - 4, (Math.random() - 0.5) * 160, -80 - Math.random() * 120, 0.45, 6 + Math.random() * 7, '#c99a5b', '#7d5530', 500);
        }
        const px = a.homeX;
        const py = a.groundY;
        a.homeX += (a.targetX - a.homeX) * k;
        if (a.targetY !== undefined) a.groundY += (a.targetY - a.groundY) * k;
        // 速さ（px/秒、なめらかに）。速く走るほど残像を多く残す
        if (dt > 0) {
          const vx = (a.homeX - px) / dt;
          const vy = (a.groundY - py) / dt;
          const pv = a.vel ?? { x: 0, y: 0, v: 0 };
          const m = 1 - Math.exp(-dt * 12);
          const nx = pv.x + (vx - pv.x) * m;
          const ny = pv.y + (vy - pv.y) * m;
          a.vel = { x: nx, y: ny, v: Math.hypot(nx, ny * 2.5) };
          a.dashTimer = (a.dashTimer ?? 0) + dt;
          const gapT = a.vel.v > 260 ? 0.04 : 0.07;
          const fastRunner = a.moveSpeedM === undefined || a.moveSpeedM >= 3;
          if (this.toggles.afterimage && fastRunner && a.action === 'idle' && a.vel.v > 70 && a.dashTimer >= gapT && a.lastPose) {
            a.dashTimer = 0;
            a.ghosts.push({ pose: { ...a.lastPose, ghost: false, flash: 0 }, age: 0, at: { x: a.homeX, y: a.groundY, size: a.size }, life: Math.min(0.34, 0.12 + a.vel.v / 1400), rigPose: a.rigPose, framePick: a.framePick });
            if (a.ghosts.length > 7) a.ghosts.shift();
          }
        }
        if (a.targetSize !== undefined) a.size += (a.targetSize - a.size) * k;
        // 足音の砂ぼこり：速い個体は細かく軽く、遅い個体は間をあけて大きく
        const spM = a.moveSpeedM ?? 3;
        a.stepTimer = (a.stepTimer ?? 0) + dt;
        const stepGap = spM >= 3 ? 0.06 : spM >= 1.6 ? 0.14 : 0.3;
        if (a.walking && a.stepTimer > stepGap) {
          a.stepTimer = 0;
          const heavy = spM < 1.6;
          const n = heavy ? 4 : 1;
          for (let i = 0; i < n; i++) {
            this.particles.push({
              kind: 'rock',
              x: a.homeX - a.facing * 30 + (Math.random() - 0.5) * (heavy ? 70 : 30),
              y: a.groundY - 4,
              vx: (heavy ? (Math.random() - 0.5) * 120 : -a.facing * (60 + spM * 25 + Math.random() * 60)),
              vy: (heavy ? -40 : -60) - Math.random() * 60,
              life: heavy ? 0.6 : 0.4,
              age: 0,
              size: (heavy ? 8 : 4) + Math.random() * 5,
              rot: Math.random() * 6,
              vr: (Math.random() - 0.5) * 8,
              color: '#c99a5b',
              color2: '#7d5530',
              gravity: 300
            });
          }
        }
      }
      if (this.dustTimer > 0.09) this.dustTimer = 0;
      // 向き：相手のいる側を向く
      for (const a of this.actors) {
        const o = this.actors[1 - a.side];
        if (!o) continue;
        const dx = o.homeX - a.homeX;
        const dy = o.groundY - a.groundY;
        if (Math.abs(dx) > 10 && a.action !== 'attack' && a.action !== 'shoot' && a.action !== 'special') a.facing = dx > 0 ? 1 : -1;
        const len = Math.max(1, Math.hypot(dx, dy));
        a.ux = dx / len;
        a.uy = dy / len;
        if (Math.sign(a.ux) !== a.facing) a.ux = a.facing * 0.2;
      }
      this.tiredFx(dt);
    }

    // カメラ
    this.updateCamera();
    // カウンターの寄りはスロー中でも素早く寄せる（スローの dt だと寄り切る前に終わるので実時間で動かす）
    const camDt = this.counterCam ? realDt * this.speed : dt;
    const kz = 1 - Math.exp(-camDt * (this.zoomTarget > this.zoom ? 5 : 8));
    this.zoom += (this.zoomTarget - this.zoom) * kz;
    this.focusX += (this.focusTargetX - this.focusX) * kz;
    this.focusY += (this.focusTargetY - this.focusY) * kz;

    // パーティクル
    for (const p of this.particles) {
      p.age += dt;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    for (const b of this.bursts) b.age += dt;
    this.bursts = this.bursts.filter((b) => b.age < b.life);
    for (const p of this.popups) p.age += dt;
    this.popups = this.popups.filter((p) => p.age < (p.life ?? 1.0));
    for (const x of this.slashes) x.age += dt;
    this.slashes = this.slashes.filter((x) => x.age < x.life);
    for (const x of this.waves) x.age += dt;
    this.waves = this.waves.filter((x) => x.age < x.life);
    for (const x of this.rings) x.age += dt;
    this.rings = this.rings.filter((x) => x.age < x.life);
    for (const x of this.roars) x.age += dt;
    this.roars = this.roars.filter((x) => x.age < Math.max(x.life, x.stunned ? ROAR_HIT + x.stunSec : 0));
    if (this.caption) {
      this.caption.age += dt;
      if (this.caption.age > this.caption.life) this.caption = null;
    }
    for (const x of this.tags) x.age += dt;
    this.tags = this.tags.filter((x) => x.age < x.life);
    // 攻撃が当たり終わったら、待たせていた移動先（ノックバック）を反映する
    for (const a of this.actors) {
      if (a.deferred && !this.actors[1 - a.side]?.pending) {
        a.targetX = a.deferred.x;
        a.targetY = a.deferred.y;
        a.targetSize = a.deferred.size;
        a.deferred = undefined;
      }
    }
    for (const f of this.camFlashes) f.age += realDt;
    this.camFlashes = this.camFlashes.filter((f) => f.age < 0.18);
    if (this.fieldMode && Math.random() < realDt * (1 + this.excite * 14) * (1 + this.crowdLevel * 3)) {
      this.camFlashes.push({ x: Math.random() * STAGE_W, y: 150 + Math.random() * 150, age: 0 });
    }
    if (this.banner) {
      this.banner.age += dt;
      if (this.banner.age > this.banner.life) this.banner = null;
    }
    if (this.winBanner) this.winBanner.age += dt;
    this.boltSeed = Math.floor(t * 20);
  }

  private updateCamera(): void {
    let z = 1;
    let fx = STAGE_W / 2;
    let fy = STAGE_H / 2;
    if (this.toggles.zoom) {
      for (const a of this.actors) {
        const lt = this.simT - a.actionStart;
        if (a.action === 'special' && lt < SPECIAL_CHARGE_END) {
          z = 1.3;
          fx = a.homeX + a.facing * 40;
          fy = a.groundY - 140;
        } else if (a.action === 'special' && lt < SPECIAL_FIRE_END) {
          z = 1.12;
          fx = (this.actors[0]!.homeX + this.actors[1]!.homeX) / 2;
          fy = 420;
        } else if (a.action === 'victory') {
          z = 1.18;
          fx = a.homeX;
          fy = a.groundY - 150;
        }
      }
    }
    // カウンター：反撃した側と受けた側のあいだ（頭の高さ）へ大きく寄る
    const cc = this.counterCam;
    const ca = cc ? this.actors[cc.side] : undefined;
    const cb = cc ? this.actors[1 - cc.side] : undefined;
    if (this.toggles.zoom && ca && cb) {
      const ha = this.headPoint(ca);
      const hb = this.headPoint(cb);
      z = COUNTER_ZOOM;
      fx = ca.homeX * 0.4 + cb.homeX * 0.6;
      fy = Math.min(ca.groundY, cb.groundY) * 0.35 + ((ha.y + hb.y) / 2) * 0.65;
    }
    this.zoomTarget = z;
    this.focusTargetX = fx;
    this.focusTargetY = fy;
  }

  private headPoint(a: Actor): { x: number; y: number } {
    const s = a.size / 800;
    const fc = a.sprite.faceCenter;
    const footX = (a.sprite.bbox.x0 + a.sprite.bbox.x1) / 2;
    return {
      x: a.homeX + (fc.x - footX) * s * a.facing,
      y: a.groundY - (a.sprite.bbox.y1 - fc.y) * s
    };
  }

  private bodyCenter(a: Actor): { x: number; y: number } {
    const s = a.size / 800;
    const bb = a.sprite.bbox;
    return { x: a.homeX, y: a.groundY - ((bb.y1 - bb.y0) * s) / 2 };
  }

  /** 口の位置（ステージ座標、現在の姿勢を反映） */
  private mouthPoint(a: Actor): { x: number; y: number } {
    // コマ割りキャラは、そのコマの顔の位置に合わせた口から出す
    if (a.frames && a.framePick) {
      const fp = facePos(a.frames, a.framePick);
      const fc = a.sprite.faceCenter;
      const mp = a.sprite.mouthPoint;
      const c = Math.cos(fp.rot);
      const sn = Math.sin(fp.rot);
      const dx = mp.x - fc.x;
      const dy = mp.y - fc.y;
      return this.rigPointToStage(a, [fp.x + dx * c - dy * sn, fp.y + dx * sn + dy * c]);
    }
    // 切り絵キャラの遠距離技・必殺技は、口ではなく突き出した手から出す（必殺技は両手の間）
    if (a.rig && a.rigPose && (a.action === 'shoot' || a.action === 'special') && shootsFromHands(a.rig.def) && a.rig.def.handR && a.rig.def.handL) {
      const d = a.rig.def;
      const r = pointOn('armR', a.rigPose, a.rig.def.handR, d);
      if (a.action === 'shoot') return this.rigPointToStage(a, [r[0] + 40, r[1]]);
      const l = pointOn('armL', a.rigPose, a.rig.def.handL, d);
      return this.rigPointToStage(a, [(r[0] + l[0]) / 2 + 40, (r[1] + l[1]) / 2]);
    }
    const s = a.size / 800;
    const pose = a.lastPose;
    const mp = a.sprite.mouthPoint;
    const footX = (a.sprite.bbox.x0 + a.sprite.bbox.x1) / 2;
    const footY = a.sprite.bbox.y1;
    const h = Math.max(1, footY - a.sprite.bbox.y0);
    const k = Math.pow(Math.max(0, (footY - mp.y) / h), 1.6);
    const lx = (mp.x - footX) * s * (pose?.sx ?? 1) + (pose?.bend ?? 0) * k;
    const ly = -(footY - mp.y) * s * (pose?.sy ?? 1);
    const ang = (pose?.tilt ?? 0) * a.facing;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const rx = lx * a.facing;
    return {
      x: a.homeX + this.offX(a, pose) + rx * cos - ly * sin,
      y: a.groundY - (pose?.y ?? 0) + this.offY(a, pose) + rx * sin + ly * cos
    };
  }

  private impact(from: Actor, to: Actor, power: 'light' | 'heavy' | 'final'): void {
    const T = this.toggles;
    let dmg = power === 'light' ? 4 + Math.floor(Math.random() * 3) : power === 'heavy' ? 12 + Math.floor(Math.random() * 5) : 18 + Math.floor(Math.random() * 6);
    const pend = from.pending;
    let tier: 0 | 1 | 2 | 3 = power === 'light' ? 0 : power === 'heavy' ? 1 : 2;
    let last = true;
    if (pend) {
      pend.done += 1;
      last = pend.done >= pend.impacts;
      if (pend.miss) {
        if (last) from.pending = undefined;
        if (last) {
          const h = this.headPoint(to);
          this.onSfx?.({ kind: 'miss' });
          this.popups.push({ text: pend.missText ?? 'MISS', x: h.x, y: h.y - 60, age: 0, big: false, color: '#9fb0d0' });
          // 外れた技も届いたことが分かるように小さく散らす
          this.waves.push({ x: h.x, y: h.y + 20, age: 0, life: 0.3, r: 60, color: '#9fb0d0' });
        }
        return;
      }
      const share = last ? pend.total - Math.round((pend.total * (pend.done - 1)) / pend.impacts) : Math.round(pend.total / pend.impacts);
      dmg = Math.max(0, share);
      to.hp = last ? pend.hpTo : to.hp + ((pend.hpTo - to.hp) * 1) / (pend.impacts - pend.done + 1);
      tier = last ? pend.tier : (Math.max(0, pend.tier - 2) as 0 | 1);
      if (pend.guarded) tier = Math.min(tier, 1) as 0 | 1;
      if (last) from.pending = undefined;
      if (last && pend.knock >= 0.2) {
        to.knockUntil = this.simT + 0.25 + Math.min(0.45, pend.knock * 0.12);
        if (to.deferred) {
          to.targetX = to.deferred.x;
          to.targetY = to.deferred.y;
          to.targetSize = to.deferred.size;
          to.deferred = undefined;
        }
      }
    } else to.hp = Math.max(0, to.hp - dmg);
    this.emitHud();
    const fx = from.cur?.fx ?? 'tackle';
    const el = from.cur ? from.cur.el : from.sprite.snapshot.element;
    const col = colorOf(el);
    const pal = palOf(el);
    this.onSfx?.({ kind: 'hit', fx, element: el ?? null, tier, guarded: !!pend?.guarded, counter: !!pend?.counter, last, crit: !!pend?.crit });
    // カウンターが相手の技より先に当たった：相手の技はここで止まる（結果だけその場で見せる）
    if (pend?.counter && last && to.pending) this.cutOff(to, from);
    // 逆に、カウンターを出している最中に相手の技が先に届いた（速さを上げたときなど）：カウンターの動きは止めない
    if (to.action !== 'victory' && to.action !== 'defeat' && !to.pending?.counter) {
      this.setAction(to, tier >= 2 ? 'bigHit' : 'hit');
      // コマ割り：ガードで受けたらガードの「受け止め」、そうでなければのけぞり（2026-12-17）
      to.hitGuarded = !!pend?.guarded;
      to.guarding = false;
      to.dodgeStart = undefined;
    }
    // ダメージの段階で、止め・ゆれ・寄り・集中線・画面の光・スローを強くする
    if (T.hitstop) this.hitstop = [0.05, 0.1, 0.16, 0.24][tier]!;
    if (T.shake) this.shakeAmp = Math.max(this.shakeAmp, [8, 16, 26, 40][tier]!);
    const hp = this.headPoint(to);
    const c = this.bodyCenter(to);
    const contact = { x: hp.x - to.ux * 20, y: (hp.y + c.y) / 2 };
    if (T.zoom && tier >= 1) {
      this.zoom = Math.max(this.zoom, [1, 1.08, 1.17, 1.3][tier]!);
      this.focusX = (this.focusX + hp.x) / 2;
      this.focusY = (this.focusY + hp.y) / 2;
    }
    if (T.speedlines) {
      this.speedLinesUntil = this.simT + [0.12, 0.28, 0.45, 0.7][tier]!;
      this.speedLineCenter = hp;
    }
    if (T.flash && tier >= 1) this.screenFlash = { age: 0, life: [0, 0.14, 0.28, 0.5][tier]!, color: tier === 3 ? col : '#ffffff', alpha: [0, 0.28, 0.5, 0.8][tier]! };
    if (tier === 3 && last) this.slowmo = 0.45;
    if (pend?.counter && last) this.counterHit(contact);
    this.excite = Math.min(1, this.excite + [0.03, 0.08, 0.25, 0.5][tier]!);
    // 技ごとの当たりの形
    if (fx === 'scratch') {
      for (let i = 0; i < 3; i++) this.slashes.push({ x: contact.x + (i - 1) * 26, y: contact.y + (i - 1) * 8, age: -i * 0.03, life: 0.32, ang: -0.9 * to.facing, len: 120 + tier * 30, color: '#ffffff', kind: 'claw' });
    } else if (fx === 'tail') {
      this.slashes.push({ x: contact.x, y: contact.y, age: 0, life: 0.3, ang: from.facing > 0 ? 0 : Math.PI, len: 110 + tier * 30, color: col, kind: 'arc' });
    } else if (fx === 'slam' || fx === 'ultRush') {
      this.waves.push({ x: to.homeX, y: to.groundY, age: 0, life: 0.5, r: 160 + tier * 50, color: '#c99a5b' });
      for (let i = 0; i < 8 + tier * 4; i++) this.spawn('rock', to.homeX + (Math.random() - 0.5) * 120, to.groundY - 6, (Math.random() - 0.5) * 500, -250 - Math.random() * 350, 0.7, 9 + Math.random() * 9, '#c99a5b', '#7d5530', 900);
    } else if (fx === 'psywave') {
      for (let i = 0; i < 3; i++) this.waves.push({ x: contact.x, y: contact.y, age: -i * 0.06, life: 0.45, r: 90 + tier * 30, color: '#d77bff' });
    }
    // 属性の粒をはじけさせる（属性つきの技・遠距離技・必殺技）
    if (el) {
      const kind: Particle['kind'] = el === 'fire' ? 'flame' : el === 'water' ? 'bubble' : el === 'grass' ? 'leaf' : el === 'earth' ? 'rock' : el === 'light' || el === 'lightning' ? 'star' : 'orb';
      for (let i = 0; i < 6 + tier * 6; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 150 + Math.random() * (200 + tier * 120);
        this.spawn(kind, contact.x, contact.y, Math.cos(ang) * sp, Math.sin(ang) * sp - 80, 0.5, 10 + Math.random() * 10, pal[1], pal[2], kind === 'rock' ? 700 : 120);
      }
    }
    // ヒットスパーク（どの技でも出る共通の打撃表現）
    this.bursts.push({
      x: contact.x + (Math.random() - 0.5) * 30,
      y: contact.y + (Math.random() - 0.5) * 30,
      age: 0,
      life: [0.18, 0.26, 0.34, 0.45][tier]!,
      size: [60, 110, 160, 230][tier]!,
      color: tier >= 2 ? '#ffd426' : col
    });
    if (tier === 3) this.bursts.push({ x: contact.x, y: contact.y, age: -0.06, life: 0.5, size: 300, color: col });
    if (tier >= 2) this.waves.push({ x: contact.x, y: contact.y, age: 0, life: 0.4, r: 140 + tier * 50, color: '#ffffff' });
    const n = [5, 12, 20, 32][tier]!;
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 250 + Math.random() * (350 + tier * 150);
      this.spawn('spark', contact.x, contact.y, Math.cos(ang) * sp, Math.sin(ang) * sp, 0.3 + tier * 0.05, 6 + Math.random() * 6 + tier * 2, '#ffffff', '#ffd426', 600, ang);
    }
    // ダメージの数字：大きく、縁を技の属性色にして、相手の頭の上に出す（HUD に隠れないよう描くときに下げる）
    this.popups.push({
      text: pend?.crit && last ? `${dmg}!` : `${dmg}`,
      x: hp.x + (Math.random() - 0.5) * 30,
      y: hp.y - 50,
      age: 0,
      big: tier >= 1,
      sizePx: [46, 56, 70, 90][tier]!,
      color: tier === 3 ? '#ffd426' : tier === 2 ? '#ffe9a8' : '#ffffff',
      edge: el ? col : undefined,
      life: tier >= 2 ? 1.4 : 1.2
    });
    if (pend && last) {
      const words: [string, string][] = [];
      if (pend.knock >= 1.5) words.push(['ふっとんだ！', '#ffffff']);
      if (pend.guarded) words.push(['ガード！', '#8fd8ff']);
      if (pend.crit) words.push(['会心の一撃！', '#ff5a3c']);
      if (pend.eff === 'good') words.push(['効果ばつぐん！', '#ffd426']);
      if (pend.eff === 'bad') words.push(['いまひとつ…', '#9fb0d0']);
      if (tier === 3) words.push(['超ダメージ!!', '#ff3b3b']);
      else if (tier === 2) words.push(['大ダメージ！', '#ff8a1f']);
      // 言葉はダメージの数字と重ならないよう、相手の横（攻撃した側の反対）に並べる
      const wx = Math.max(140, Math.min(STAGE_W - 140, hp.x - to.facing * 170));
      words.forEach(([w, color], i) => this.popups.push({ text: w, x: wx, y: hp.y - 10 + i * 38, age: -0.05 * i, big: false, sizePx: 30, color, life: 1.3 }));
    }
  }

  /** カウンターが当たった瞬間：長めの止め・白い光・大きな衝撃の輪と「COUNTER!!」 */
  private counterHit(contact: { x: number; y: number }): void {
    const cc = this.counterCam;
    if (!cc) return;
    cc.hitAge = 0;
    if (this.toggles.hitstop) this.hitstop = Math.max(this.hitstop, 0.28);
    if (this.toggles.shake) this.shakeAmp = Math.max(this.shakeAmp, 30);
    if (this.toggles.flash) this.screenFlash = { age: 0, life: 0.35, color: '#ffffff', alpha: 0.85 };
    if (this.toggles.speedlines) {
      this.speedLinesUntil = this.simT + 0.6;
      this.speedLineCenter = contact;
    }
    this.bursts.push({ x: contact.x, y: contact.y, age: 0, life: 0.55, size: 280, color: '#ffffff' });
    for (let i = 0; i < 3; i++) this.waves.push({ x: contact.x, y: contact.y, age: -i * 0.08, life: 0.6, r: 180 + i * 70, color: i === 1 ? '#ffd426' : '#ffffff' });
    this.excite = Math.min(1, this.excite + 0.4);
  }

  /** カウンターのスロー・アップ中：上下の黒帯・まわりを暗くする・「COUNTER!!」の文字（画面固定） */
  private drawCounterCam(ctx: CanvasRenderingContext2D): void {
    const cc = this.counterCam;
    if (!cc) return;
    // 出だし 0.18 秒で帯を入れ、終わりの 0.25 秒で抜く
    const inK = Math.min(1, cc.age / 0.18);
    const remain = cc.hitAge !== null ? COUNTER_AFTER - cc.hitAge : COUNTER_MAX - cc.age;
    const outK = Math.min(1, Math.max(0, remain / 0.25));
    const k = inK * outK;
    const barH = 64 * k;
    ctx.save();
    // まわりを暗く（中央は明るいまま）
    const g = ctx.createRadialGradient(STAGE_W / 2, STAGE_H / 2, STAGE_H * 0.3, STAGE_W / 2, STAGE_H / 2, STAGE_W * 0.65);
    g.addColorStop(0, 'rgba(5,10,26,0)');
    g.addColorStop(1, `rgba(5,10,26,${0.55 * k})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, STAGE_W, barH);
    ctx.fillRect(0, STAGE_H - barH, STAGE_W, barH);
    // 当たる前：下の帯に小さく「COUNTER」、当たったら画面に大きく「COUNTER!!」
    if (cc.hitAge === null) {
      ctx.globalAlpha = k;
      ctx.font = "900 28px 'M PLUS Rounded 1c','Hiragino Maru Gothic ProN','Segoe UI',sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffd426';
      ctx.fillText(this.doubleCounter ? '―― COUNTER × COUNTER ――' : '―― COUNTER ――', STAGE_W / 2, STAGE_H - barH / 2);
    } else {
      const h = cc.hitAge;
      const pop = h < 0.12 ? 0.4 + (h / 0.12) * 0.9 : h < 0.22 ? 1.3 - ((h - 0.12) / 0.1) * 0.3 : 1;
      const side = this.actors[cc.side];
      const x = this.doubleCounter ? STAGE_W / 2 : Math.max(260, Math.min(STAGE_W - 260, side ? this.toScreen(side.homeX, 0).x : STAGE_W / 2));
      ctx.globalAlpha = outK;
      ctx.translate(x, STAGE_H * 0.3);
      ctx.rotate(-0.08);
      ctx.scale(pop, pop);
      const label = this.doubleCounter ? 'DOUBLE COUNTER!!' : 'COUNTER!!';
      ctx.font = `italic 900 ${this.doubleCounter ? 84 : 104}px 'M PLUS Rounded 1c','Hiragino Maru Gothic ProN','Segoe UI',sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.fillStyle = INK;
      ctx.fillText(label, 6, 10);
      ctx.lineWidth = 14;
      ctx.strokeStyle = INK;
      ctx.strokeText(label, 0, 0);
      const tg = ctx.createLinearGradient(0, -50, 0, 50);
      tg.addColorStop(0, '#fff6b0');
      tg.addColorStop(0.5, '#ffd426');
      tg.addColorStop(1, '#ff7a1f');
      ctx.fillStyle = tg;
      ctx.fillText(label, 0, 0);
    }
    ctx.restore();
  }

  private spawn(kind: Particle['kind'], x: number, y: number, vx: number, vy: number, life: number, size: number, color: string, color2: string, gravity: number, rot = Math.random() * 6): void {
    this.particles.push({ kind, x, y, vx, vy, life, age: 0, size, rot, vr: (Math.random() - 0.5) * 10, color, color2, gravity });
  }

  /** スタミナが少ない側：汗が飛び、「ハァハァ」と息が上がる。ほぼ切れると頭の上に縦線 */
  private tiredFx(dt: number): void {
    for (const a of this.actors) {
      const r = a.staRatio ?? 1;
      if (r >= 0.3 || a.action === 'victory' || a.action === 'defeat') continue;
      a.tiredTimer += dt;
      const h = this.headPoint(a);
      if (Math.random() < dt * (r < 0.1 ? 9 : 4)) {
        const dir = Math.random() < 0.5 ? -1 : 1;
        this.spawn('sweat', h.x + dir * (30 + Math.random() * 30), h.y - 30 + Math.random() * 30, dir * (80 + Math.random() * 80), -140 - Math.random() * 80, 0.6, 9 + Math.random() * 4, '#bfe9ff', '#3fb4ff', 700, 0);
      }
      if (a.tiredTimer > (r < 0.1 ? 1.3 : 2.2)) {
        a.tiredTimer = 0;
        this.popups.push({ text: r < 0.1 ? 'ゼェ…ゼェ…' : 'ハァハァ', x: h.x + a.facing * 70, y: h.y - 30, age: 0, big: false, sizePx: 24, color: '#bfe9ff', life: 1.0 });
      }
    }
  }

  /** 遠距離技：撃つ前に口元へ溜め、撃ったら技ごとの弾が相手へ飛ぶ */
  private shootFx(a: Actor, b: Actor | undefined, lt: number, dt: number): void {
    if (!this.toggles.skillFx || !b || !a.cur) return;
    const el = a.cur.el;
    const pal = palOf(el);
    const m = this.mouthPoint(a);
    if (lt < SHOOT_FIRE) {
      if (Math.random() < dt * 40) {
        const ang = Math.random() * Math.PI * 2;
        this.spawn('orb', m.x + Math.cos(ang) * 70, m.y + Math.sin(ang) * 70, -Math.cos(ang) * 300, -Math.sin(ang) * 300, 0.22, 6 + Math.random() * 5, pal[1], pal[2], 0);
      }
      return;
    }
    if (lt > SHOOT_HIT) return;
    const p = this.shotPos(a, b, lt);
    if (a.cur.fx === 'shot' && el !== 'lightning') {
      const kind: Particle['kind'] = el === 'fire' ? 'flame' : el === 'water' ? 'bubble' : el === 'grass' ? 'leaf' : el === 'earth' ? 'rock' : el === 'light' ? 'star' : 'orb';
      const count = Math.round(dt * 60) + 1;
      for (let i = 0; i < count; i++) this.spawn(kind, p.x + (Math.random() - 0.5) * 30, p.y + (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 120, (Math.random() - 0.5) * 120, 0.25, 12 + Math.random() * 10, pal[Math.floor(Math.random() * 2)]!, pal[2], 0);
    } else if (a.cur.fx === 'ball' && Math.random() < dt * 50) {
      this.spawn('star', p.x, p.y, (Math.random() - 0.5) * 80, (Math.random() - 0.5) * 80, 0.3, 5 + Math.random() * 4, '#ffffff', '#b9f08a', 0);
    }
  }

  /** 遠距離技の弾の位置（口 → 相手の胸） */
  private shotPos(a: Actor, b: Actor, lt: number): { x: number; y: number; k: number } {
    const m = this.mouthPoint(a);
    const h = this.headPoint(b);
    const c = this.bodyCenter(b);
    const k = Math.max(0, Math.min(1, (lt - SHOOT_FIRE) / (SHOOT_HIT - SHOOT_FIRE)));
    const tx = h.x;
    const ty = (h.y + c.y) / 2;
    return { x: m.x + (tx - m.x) * k, y: m.y + (ty - m.y) * k - Math.sin(Math.PI * k) * 30, k };
  }

  private specialFx(a: Actor, b: Actor | undefined, lt: number, dt: number): void {
    if (!this.toggles.skillFx || !b) return;
    const el = a.cur ? a.cur.el : a.sprite.snapshot.element;
    const pal = palOf(el);
    if (lt < SPECIAL_CHARGE_END) {
      // 溜め：属性色の粒が体へ集まる
      const c = this.bodyCenter(a);
      const rate = 40;
      const n = Math.random() < rate * dt ? 1 : 0;
      for (let i = 0; i < n + (Math.random() < rate * dt ? 1 : 0); i++) {
        const ang = Math.random() * Math.PI * 2;
        const r = 170 + Math.random() * 60;
        this.particles.push({
          kind: el === 'lightning' || el === null ? 'star' : 'orb',
          x: c.x + Math.cos(ang) * r,
          y: c.y + Math.sin(ang) * r * 0.8,
          vx: -Math.cos(ang) * r * 2.2,
          vy: -Math.sin(ang) * r * 0.8 * 2.2,
          life: 0.42,
          age: 0,
          size: 7 + Math.random() * 7,
          rot: 0,
          vr: 4,
          color: pal[1],
          color2: pal[2],
          gravity: 0
        });
      }
      if (this.toggles.speedlines && lt > 0.25) {
        this.speedLinesUntil = this.simT + 0.05;
        this.speedLineCenter = this.headPoint(a);
      }
    } else if (lt < SPECIAL_FIRE_END - 0.04) {
      // 放出：口から相手へ
      const m = this.mouthPoint(a);
      const target = this.headPoint(b);
      const tc = this.bodyCenter(b);
      const tx = target.x;
      const ty = (target.y + tc.y) / 2;
      if (el === 'lightning') return; // 雷は描画時に稲妻を引く
      const kind: Particle['kind'] =
        el === 'fire' ? 'flame' : el === 'water' ? 'bubble' : el === 'grass' ? 'leaf' : el === 'earth' ? 'rock' : el === 'light' || el === null ? 'star' : 'orb';
      const count = Math.round(dt * (el === 'earth' ? 28 : 70)) + 1;
      for (let i = 0; i < count; i++) {
        const travel = 0.32 + Math.random() * 0.08;
        const spread = 40;
        this.particles.push({
          kind,
          x: m.x,
          y: m.y,
          vx: (tx - m.x) / travel + (Math.random() - 0.5) * spread * 3,
          vy: (ty - m.y) / travel + (Math.random() - 0.5) * spread * 3,
          life: travel + 0.06,
          age: 0,
          size: (el === 'earth' || el === 'fire' ? 18 : 14) + Math.random() * 12,
          rot: Math.random() * 6,
          vr: (Math.random() - 0.5) * 12,
          color: pal[Math.floor(Math.random() * 2)]!,
          color2: pal[2],
          gravity: 0
        });
      }
    }
  }

  // ───────────────────────── 描画 ─────────────────────────

  private draw(): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);

    // カメラ（ズーム＋画面ゆれ）
    ctx.save();
    ctx.translate(STAGE_W / 2 + this.shakeX, STAGE_H / 2 + this.shakeY);
    ctx.scale(this.zoom, this.zoom);
    const fx = STAGE_W / 2 + (this.focusX - STAGE_W / 2) * Math.min(1, (this.zoom - 1) * 4);
    const fy = STAGE_H / 2 + (this.focusY - STAGE_H / 2) * Math.min(1, (this.zoom - 1) * 4);
    ctx.translate(-fx, -fy);

    this.drawBackground(ctx);
    this.drawRings(ctx);
    this.drawWaves(ctx, true);

    // 必殺技の溜め中は背景を暗くする
    const ultCharge = this.actors.find((a) => a.action === 'special' && this.simT - a.actionStart < SPECIAL_FIRE_END);
    if (ultCharge) {
      const lt = this.simT - ultCharge.actionStart;
      ctx.save();
      ctx.globalAlpha = 0.5 * Math.min(1, lt / 0.25) * (lt > SPECIAL_FIRE_END - 0.3 ? (SPECIAL_FIRE_END - lt) / 0.3 : 1);
      ctx.fillStyle = '#050a1a';
      ctx.fillRect(-300, -300, STAGE_W + 600, STAGE_H + 600);
      ctx.restore();
    }

    // 奥（上）にいる方から先に描く。奥行きがほぼ同じなら攻撃している側を手前に
    const t = this.simT;
    const poses: Pose[] = [];
    for (const a of this.actors) poses[a.side] = this.computePose(a, t);
    const busy = (a: Actor) => (a.action === 'attack' || a.action === 'shoot' || a.action === 'special' ? 1 : 0);
    const order = [...this.actors].sort((p, q) => (Math.abs(p.groundY - q.groundY) < 12 ? busy(p) - busy(q) : p.groundY - q.groundY));
    for (const a of order) {
      const pose = poses[a.side];
      if (pose) this.drawShadow(ctx, a, pose);
    }
    for (const a of order) {
      const pose = poses[a.side];
      if (!pose) continue;
      this.drawActor(ctx, a, pose);
      this.drawTired(ctx, a);
    }
    this.drawRoars(ctx);
    this.drawBolts(ctx);
    this.drawShots(ctx);
    this.drawParticles(ctx, false);
    this.drawWaves(ctx, false);
    this.drawSlashes(ctx);
    this.drawBursts(ctx);
    this.drawParticles(ctx, true);
    if (this.fieldMode) this.drawStaminaBars(ctx);
    this.drawTags(ctx);
    this.drawStatusBadges(ctx);
    if (!this.fieldMode) this.drawPopups(ctx);
    ctx.restore();

    // 画面固定の演出
    if (this.toggles.speedlines && this.simT < this.speedLinesUntil) this.drawSpeedLines(ctx);
    if (this.screenFlash) {
      const f = this.screenFlash;
      ctx.save();
      ctx.globalAlpha = f.alpha * (1 - f.age / f.life);
      ctx.fillStyle = f.color;
      ctx.fillRect(0, 0, STAGE_W, STAGE_H);
      ctx.restore();
    }
    this.drawCounterCam(ctx);
    this.drawCaption(ctx);
    // ゲーム本編：ダメージの数字はカットインや集中線より手前に、画面の座標で描く
    if (this.fieldMode) this.drawPopups(ctx, true);
    this.drawBanner(ctx);
  }

  /**
   * 咆哮の体の動き（2026-12-19）：吠える側は一度身を引いてから前へ乗り出し、体をふくらませて口を大きく開け、小刻みにふるえる。
   * ひるんだ側は音の波が届いた瞬間にびくっとのけぞり、ひるんでいる間ふらふら揺れる
   */
  private applyRoarPose(a: Actor, pose: Pose, t: number): void {
    for (const r of this.roars) {
      if (r.from === a.side && r.age < r.life) {
        const k = r.age;
        if (k < ROAR_WINDUP) {
          const w = easeOutK(k / ROAR_WINDUP);
          pose.x -= 22 * w;
          pose.tilt -= 0.14 * w;
          pose.sy *= 1 - 0.06 * w;
        } else {
          const end = Math.max(0, Math.min(1, (r.life - k) / 0.25));
          const w = Math.min(1, (k - ROAR_WINDUP) / 0.06) * end;
          pose.x += 16 * w + Math.sin(t * 90) * 5 * w;
          pose.y += Math.cos(t * 77) * 3 * w;
          pose.tilt += 0.1 * w;
          pose.sx *= 1 + 0.13 * w;
          pose.sy *= 1 + 0.1 * w;
          pose.face.mouthScaleY = Math.max(pose.face.mouthScaleY, 1 + 1.6 * w);
        }
      } else if (r.from !== a.side && r.stunned && r.age >= ROAR_HIT) {
        const k = r.age - ROAR_HIT;
        if (k > r.stunSec) continue;
        const jolt = Math.max(0, 1 - k / 0.3);
        pose.x -= 26 * jolt;
        pose.tilt -= 0.18 * jolt;
        pose.sy *= 1 + 0.06 * jolt;
        const fade = Math.min(1, (r.stunSec - k) / 0.2);
        pose.tilt += 0.07 * Math.sin(t * 9) * (1 - jolt) * fade;
      }
    }
  }

  /** 咆哮の音の波（吠えた口から相手の方へ広がる弧）と、ひるんだ側の頭の上を回る星・びくっとした線 */
  private drawRoars(ctx: CanvasRenderingContext2D): void {
    for (const r of this.roars) {
      const a = this.actors[r.from];
      const b = this.actors[1 - r.from];
      if (!a || !b) continue;
      const ha = this.headPoint(a);
      const mx = ha.x + a.facing * a.size * 0.12;
      const my = ha.y + a.size * 0.05;
      const reach = Math.max(260, Math.min(640, r.rM * PX_PER_M));
      ctx.save();
      ctx.lineCap = 'round';
      // 口から出る音の波：0.09 秒おきに6本、前へ広がりながら薄くなる
      for (let i = 0; i < 6; i++) {
        const k = (r.age - ROAR_WINDUP - i * 0.09) / 0.55;
        if (k < 0 || k > 1) continue;
        const rad = 30 + reach * easeOutK(k);
        const half = 0.55 + 0.15 * k;
        const base = a.facing === 1 ? 0 : Math.PI;
        ctx.globalAlpha = (1 - k) * 0.95;
        for (const [lw, col] of [[16 * (1 - k) + 4, INK], [9 * (1 - k) + 2, i % 2 ? '#fff2b0' : '#ffb347']] as const) {
          ctx.beginPath();
          ctx.ellipse(mx, my, rad, rad * 0.75, 0, base - half, base + half);
          ctx.lineWidth = lw;
          ctx.strokeStyle = col;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      // 口のまわりのぎざぎざ（叫んでいる線）
      const sk = r.age - ROAR_WINDUP;
      if (sk >= 0 && sk < r.life - ROAR_WINDUP - 0.2) {
        const flick = Math.floor(this.simT / 0.05);
        for (let i = 0; i < 5; i++) {
          const ang = (a.facing === 1 ? 0 : Math.PI) + (i - 2) * 0.38 + ((flick + i) % 3) * 0.05;
          const r0 = a.size * 0.1 + 10;
          const r1 = r0 + 34 + ((flick * 7 + i * 13) % 20);
          ctx.beginPath();
          ctx.moveTo(mx + Math.cos(ang) * r0, my + Math.sin(ang) * r0);
          ctx.lineTo(mx + Math.cos(ang) * r1, my + Math.sin(ang) * r1);
          ctx.lineWidth = 9;
          ctx.strokeStyle = INK;
          ctx.stroke();
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
      }
      // ひるんだ側：びくっとした線と、頭の上を回る星（ひるみの秒数だけ）
      const hk = r.age - ROAR_HIT;
      if (r.stunned && hk >= 0 && hk <= r.stunSec && b.action !== 'defeat') {
        const hb = this.headPoint(b);
        if (hk < 0.35) {
          const w = 1 - hk / 0.35;
          ctx.globalAlpha = w;
          for (let i = 0; i < 3; i++) {
            const ang = -Math.PI / 2 + (i - 1) * 0.5 - b.facing * 0.3;
            const r0 = 70;
            const r1 = 70 + 40 * (0.5 + w * 0.5);
            ctx.beginPath();
            ctx.moveTo(hb.x + Math.cos(ang) * r0, hb.y + Math.sin(ang) * r0);
            ctx.lineTo(hb.x + Math.cos(ang) * r1, hb.y + Math.sin(ang) * r1);
            ctx.lineWidth = 10;
            ctx.strokeStyle = INK;
            ctx.stroke();
            ctx.lineWidth = 5;
            ctx.strokeStyle = '#ffd426';
            ctx.stroke();
          }
        }
        ctx.globalAlpha = Math.min(1, (r.stunSec - hk) / 0.2, hk / 0.1);
        ctx.font = `900 30px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < 3; i++) {
          const ang = this.simT * 6 + (i * Math.PI * 2) / 3;
          const sx = hb.x + Math.cos(ang) * 56;
          const sy = hb.y - 50 + Math.sin(ang) * 14;
          ctx.lineWidth = 6;
          ctx.strokeStyle = INK;
          ctx.strokeText('★', sx, sy);
          ctx.fillStyle = '#ffe66b';
          ctx.fillText('★', sx, sy);
        }
      }
      ctx.restore();
    }
  }

  /** ワールド座標 → 画面座標（カメラのズーム・ゆれを含む） */
  private toScreen(x: number, y: number): { x: number; y: number } {
    const fx = STAGE_W / 2 + (this.focusX - STAGE_W / 2) * Math.min(1, (this.zoom - 1) * 4);
    const fy = STAGE_H / 2 + (this.focusY - STAGE_H / 2) * Math.min(1, (this.zoom - 1) * 4);
    return { x: STAGE_W / 2 + this.shakeX + (x - fx) * this.zoom, y: STAGE_H / 2 + this.shakeY + (y - fy) * this.zoom };
  }

  /** 技名の札：技を出した側の頭の上（相手と反対側に少しずらす）。属性は色つきの丸に漢字1文字 */
  private drawTags(ctx: CanvasRenderingContext2D): void {
    for (const g of this.tags) {
      const a = this.actors[g.side];
      if (!a) continue;
      const h = this.headPoint(a);
      const inK = Math.min(1, g.age / 0.12);
      const alpha = g.age > g.life - 0.25 ? Math.max(0, (g.life - g.age) / 0.25) : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `900 30px ${FONT}`;
      const nameW = ctx.measureText(g.name).width;
      ctx.font = `800 20px ${FONT}`;
      const subW = g.sub ? ctx.measureText(g.sub).width : 0;
      const chip = 46;
      const w = Math.max(nameW, subW) + chip + 34;
      const hgt = g.sub ? 78 : 52;
      const cx = Math.max(w / 2 + 10, Math.min(STAGE_W - w / 2 - 10, h.x - a.facing * 60));
      const cy = h.y - 70 - hgt / 2;
      ctx.translate(cx, cy);
      ctx.scale(0.7 + 0.3 * inK, 0.7 + 0.3 * inK);
      ctx.beginPath();
      ctx.roundRect(-w / 2, -hgt / 2, w, hgt, 14);
      ctx.fillStyle = 'rgba(15,27,51,0.88)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = g.color;
      ctx.stroke();
      // 属性の丸
      const chx = -w / 2 + 12 + chip / 2;
      ctx.beginPath();
      ctx.arc(chx, 0, chip / 2, 0, Math.PI * 2);
      ctx.fillStyle = g.el ? g.color : '#8a93a8';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${g.el ? 26 : 22}px ${FONT}`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = INK;
      const ch = g.el ? ELEMENT_KANJI[g.el] : '無';
      ctx.strokeText(ch, chx, 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ch, chx, 1);
      // 技名と説明
      const tx = chx + chip / 2 + 10;
      ctx.textAlign = 'left';
      ctx.font = `900 30px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(g.name, tx, g.sub ? -13 : 1);
      if (g.sub) {
        ctx.font = `800 20px ${FONT}`;
        ctx.fillStyle = '#ffe9a8';
        ctx.fillText(g.sub, tx, 20);
      }
      ctx.restore();
    }
  }

  private computePose(a: Actor, t: number): Pose {
    const other = this.actors[1 - a.side];
    const lt = t - a.actionStart;
    const pose = actionPose(a.action, lt, other ? this.reach(a, other) : 200);
    // カウンターのかわし：予備動作のあいだ大きく身を沈めてのけぞり、残像を残して相手の技をくぐる。踏み込みで元に戻る
    if (a.pending?.counter && a.action === 'attack' && lt < 0.3) {
      const k = easeOutK(Math.min(1, lt / 0.1)) * (1 - Math.max(0, Math.min(1, (lt - 0.2) / 0.08)));
      pose.x -= 46 * k;
      pose.sy *= 1 - 0.18 * k;
      pose.sx *= 1 + 0.1 * k;
      pose.tilt -= 0.22 * k;
      pose.bend -= 26 * k;
      pose.ghost = true;
    }
    // 待機のコマ割りがあれば、息づかいは絵が受け持つので、体全体の呼吸は弱くする
    const idleFrames = !!a.frames && a.action === 'idle' && !a.walking && hasFrameAction(a.frames, 'idle');
    // 負けてダウンのコマ割りで倒れる（2026-12-18）。倒れる動きは絵が受け持つので、体全体の傾き・伸び縮み・呼吸はつけない
    const downFrames = !!a.frames && a.action === 'defeat' && hasFrameAction(a.frames, 'down');
    if (downFrames) {
      pose.tilt = 0;
      pose.sx = 1;
      pose.sy = 1;
      // 倒れたあとは目を×にする（倒れ始めはダメージ目のまま）
      if (lt >= 0.34) pose.face.eyes = 'ko';
    }
    const idleW = !this.toggles.idle || downFrames ? 0 : a.action === 'idle' ? (idleFrames ? 0.3 : 1) : a.action === 'victory' ? 0.3 : 0.35;
    applyIdle(pose, t, a.seed, idleW);
    if (a.walking && a.action === 'idle' && (a.frames || (a.rig && walksOnLegs(a.rig.def)))) {
      // 切り絵・コマ割り：足を交互に上げて歩く（足の動きは絵の側）。体全体はわずかに前のめりにするだけ
      pose.tilt += 0.03;
    } else if (a.walking && a.action === 'idle') {
      // 歩く：ぴょこぴょこ跳ねて前のめり
      // 速い個体は小刻みに軽く、遅い個体はゆっくり大きく体をゆらして歩く
      const sp = Math.max(0.5, Math.min(9, a.moveSpeedM ?? 3));
      const freq = 6 + sp * 2.6;
      const ph = Math.abs(Math.sin(t * freq + a.seed));
      pose.y += ph * Math.max(7, 20 - sp * 2);
      pose.tilt += (sp < 1.6 ? 0.11 : 0.05) * Math.sin(t * freq + a.seed);
      pose.sy *= 1 - (sp < 1.6 ? 0.08 : 0.04) * (1 - ph);
    }
    // スタミナ切れ：肩で息をする（大きく上下）・前かがみ・目が半分
    const r = a.staRatio ?? 1;
    if (this.fieldMode && r < 0.3 && a.action !== 'victory' && a.action !== 'defeat') {
      const k = Math.min(1, (0.3 - r) / 0.25);
      const br = Math.sin(t * 9 + a.seed);
      pose.sy *= 1 - 0.045 * k * (0.5 + 0.5 * br);
      pose.sx *= 1 + 0.025 * k * (0.5 + 0.5 * br);
      pose.tilt += 0.09 * k;
      pose.bend += 14 * k;
      pose.face.eyeScaleY *= 1 - 0.45 * k;
      pose.face.mouthScaleY = Math.max(pose.face.mouthScaleY, 1 + 0.4 * k * (0.6 + 0.4 * br));
    }
    this.applyRoarPose(a, pose, t);
    if (!this.toggles.flash) pose.flash = 0;
    if (!this.toggles.afterimage) pose.ghost = false;
    // 顔：手動切り替え → 自動まばたき
    let blinkPhase: number | null = null;
    if (a.face !== 'auto' && (a.action === 'idle' || a.face === 'talk' || a.face === 'blink')) {
      blinkPhase = applyFaceOverride(pose.face, a.face, t);
    } else if (a.blinkStart !== null && a.action !== 'victory') {
      blinkPhase = (t - a.blinkStart) / 0.16;
    }
    applyBlink(pose.face, blinkPhase);
    a.sprite.render(pose.face);
    if (a.frames) {
      // コマ割り：体の動きはコマの絵が受け持つ。しなり（帯ずらし）はコマの絵には使わない
      pose.bend = 0;
      const dodgeLt = a.dodgeStart !== undefined && a.action === 'idle' ? t - a.dodgeStart : null;
      a.framePick = pickFrame(a.frames, a.action, lt, !!a.walking && a.action === 'idle', t, a.moveSpeedM ?? 3, {
        dodgeLt,
        // 相手のガードされる技が当たるまでは、構えのまま待つ（エンジンはもう構えを解いていることがある）
        guardHold: !!a.guarding || !!other?.pending?.guarded,
        guarded: !!a.hitGuarded
      });
      const pk = a.framePick.action;
      if (pk === 'hurt' || pk === 'guard') {
        // のけぞり・ガードの傾きは絵が受け持つ。体ごとの傾きは弱くし、押される距離（x）とゆれは残す
        pose.tilt *= 0.25;
      }
      if (pk === 'dodge' && dodgeLt !== null) {
        // 回避：絵はその場でよけるだけなので、体ごと少しうしろへ下がる（一番よけたコマで最大）。残像つき
        const lead = dodgeLead(a.frames) ?? 0.14;
        const len = frameActionLength(a.frames, 'dodge');
        const k = dodgeLt < lead ? easeOutK(dodgeLt / Math.max(0.01, lead)) : 1 - Math.min(1, (dodgeLt - lead - 0.1) / Math.max(0.05, len - lead - 0.1));
        pose.x -= 36 * Math.max(0, Math.min(1, k));
        pose.ghost = this.toggles.afterimage && dodgeLt < lead + 0.12;
      }
    } else if (a.rig) {
      // 切り絵：腕・足・頭・しっぽを動かす。上半身のしなり（bend）は胴の傾きに置き換える（帯ずらしは切り絵では継ぎ目が割れるため）
      a.rig.refreshHead();
      const rp = stageRigPose(a.action, lt, t, a.seed, { on: !!a.walking && a.action === 'idle', speedM: a.moveSpeedM ?? 3 }, a.rig.def);
      const s = a.size / 800;
      const torso = (rp.torso ??= {});
      torso.r = (torso.r ?? 0) + Math.max(-0.25, Math.min(0.25, pose.bend / (s * 420)));
      pose.bend = 0;
      a.rigPose = rp;
    }
    a.lastPose = pose;
    // 残像の記録
    if (pose.ghost && t - a.ghostTimer >= 0.035) {
      a.ghosts.push({ pose: { ...pose, ghost: false }, age: 0, rigPose: a.rigPose, framePick: a.framePick });
      a.ghostTimer = t;
      if (a.ghosts.length > 4) a.ghosts.shift();
    }
    return pose;
  }

  /** 背景：夜のスタジアム（照明塔・観客席・横断幕・石の円形リング）。動かない部分は1回だけ描いておく */
  private drawBackground(ctx: CanvasRenderingContext2D): void {
    const ext = 300;
    if (!this.bgCanvas) this.bgCanvas = this.buildBackground(ext);
    ctx.drawImage(this.bgCanvas, -ext, -ext);
    // 観客（盛り上がるほど大きく跳ねる）
    const t = this.simT;
    const amp = 1.5 + this.excite * 9;
    for (const p of this.crowd) {
      const j = Math.max(0, Math.sin(t * (6 + this.excite * 6) + p.ph)) * amp;
      ctx.beginPath();
      ctx.arc(p.x, p.y - j, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = INK;
      ctx.stroke();
      if (this.excite > 0.55 && p.ph % 1 < 0.25) {
        // 腕を上げて応援
        ctx.beginPath();
        ctx.moveTo(p.x - p.r, p.y - j);
        ctx.lineTo(p.x - p.r * 1.6, p.y - j - p.r * 1.8);
        ctx.moveTo(p.x + p.r, p.y - j);
        ctx.lineTo(p.x + p.r * 1.6, p.y - j - p.r * 1.8);
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    if (this.stadium) this.drawCrowdFx(ctx);
    // 観客席の前の壁（観客の手前に描く）。スタジアム画像のときは画像にまかせる
    if (!this.stadium) {
    ctx.fillStyle = '#26306b';
    ctx.fillRect(-ext, 286, STAGE_W + ext * 2, 26);
    ctx.fillStyle = '#ffd426';
    ctx.fillRect(-ext, 286, STAGE_W + ext * 2, 4);
    for (let i = 0; i < 9; i++) {
      const x = 40 + i * 150;
      ctx.fillStyle = ['#e8262d', '#1f8fe0', '#52b52f', '#ff8a1f'][i % 4]!;
      ctx.fillRect(x, 292, 120, 18);
      ctx.font = `900 13px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(['IMAMON', 'BATTLE', 'ARENA', 'FIGHT!'][i % 4]!, x + 60, 306);
    }
    }
    // カメラのフラッシュ
    for (const f of this.camFlashes) {
      ctx.save();
      ctx.globalAlpha = 1 - f.age / 0.18;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rr = i % 2 === 0 ? 14 : 3;
        const ang = (i / 8) * Math.PI * 2;
        ctx.lineTo(f.x + Math.cos(ang) * rr, f.y + Math.sin(ang) * rr);
      }
      ctx.fill();
      ctx.restore();
    }
    // リングのかがり火（スタジアム画像のときは描かない）
    if (!this.stadium) for (const [x, y] of [
      [RING_CX - 590, RING_CY - 60],
      [RING_CX + 590, RING_CY - 60],
      [RING_CX - 470, RING_CY + 120],
      [RING_CX + 470, RING_CY + 120]
    ] as const) {
      ctx.fillStyle = '#5a5f73';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 18, y);
      ctx.lineTo(x + 18, y);
      ctx.lineTo(x + 10, y + 34);
      ctx.lineTo(x - 10, y + 34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      for (let i = 0; i < 3; i++) {
        const fl = 1 + 0.25 * Math.sin(t * 17 + i * 2 + x);
        ctx.beginPath();
        const r = (16 - i * 4) * fl;
        ctx.moveTo(x, y - r * 2.4);
        ctx.quadraticCurveTo(x + r, y - r * 0.4, x, y + 2);
        ctx.quadraticCurveTo(x - r, y - r * 0.4, x, y - r * 2.4);
        ctx.fillStyle = ['#ff5a3c', '#ffb347', '#fff27a'][i]!;
        ctx.fill();
        if (i === 0) ctx.stroke();
      }
    }
  }

  private buildBackground(ext: number): HTMLCanvasElement {
    const cv = document.createElement('canvas');
    cv.width = STAGE_W + ext * 2;
    cv.height = STAGE_H + ext * 2;
    const g = cv.getContext('2d')!;
    g.translate(ext, ext);
    if (this.stadium) {
      // スタジアム画像：16:9 の画像を画面より 5％大きく、中央に合わせて描く
      g.fillStyle = '#05070f';
      g.fillRect(-ext, -ext, STAGE_W + ext * 2, STAGE_H + ext * 2);
      const img = this.stadium;
      const fl = this.stadiumFloor;
      if (fl) {
        // 画像のリングの床を、ゲームのリング（中心・横半径・縦半径）に重ねる。縦横の伸び方の差は ±8％まで
        const ringRx = 10 * PX_PER_M;
        const ringRy = 10 * DEPTH_PER_M;
        const sx = ringRx / fl[2];
        const sy = Math.min(sx * 1.08, Math.max(sx * 0.92, ringRy / fl[3]));
        g.drawImage(img, RING_CX - fl[0] * sx, RING_CY - fl[1] * sy, img.naturalWidth * sx, img.naturalHeight * sy);
      } else {
        const W = STAGE_W * 1.1;
        const H = STAGE_H * 1.1;
        const sc = Math.max(W / img.naturalWidth, H / img.naturalHeight);
        const dw = img.naturalWidth * sc;
        const dh = img.naturalHeight * sc;
        g.drawImage(img, (STAGE_W - dw) / 2, (STAGE_H - dh) / 2, dw, dh);
      }
      this.crowd = [];
      if (!this.stadiumRing) return cv;
    }
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    if (!this.stadium) {
    // 夜空
    const sky = g.createLinearGradient(0, -ext, 0, 300);
    sky.addColorStop(0, '#0b1030');
    sky.addColorStop(1, '#3a2a7a');
    g.fillStyle = sky;
    g.fillRect(-ext, -ext, STAGE_W + ext * 2, STAGE_H + ext * 2);
    for (let i = 0; i < 70; i++) {
      g.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.6})`;
      g.fillRect(-ext + rnd() * (STAGE_W + ext * 2), -ext + rnd() * (ext + 90), 2, 2);
    }
    // 照明塔と光の筋
    for (const x of [90, 420, 860, 1190]) {
      g.fillStyle = '#1b2150';
      g.fillRect(x - 6, 20, 12, 140);
      g.fillStyle = '#2b3170';
      g.fillRect(x - 46, 0, 92, 34);
      g.strokeStyle = INK;
      g.lineWidth = 3;
      g.strokeRect(x - 46, 0, 92, 34);
      for (let i = 0; i < 4; i++) {
        g.beginPath();
        g.arc(x - 33 + i * 22, 17, 8, 0, Math.PI * 2);
        g.fillStyle = '#fffbd1';
        g.fill();
      }
      const beam = g.createLinearGradient(x, 20, RING_CX, RING_CY);
      beam.addColorStop(0, 'rgba(255,251,209,0.32)');
      beam.addColorStop(1, 'rgba(255,251,209,0)');
      g.fillStyle = beam;
      g.beginPath();
      g.moveTo(x - 40, 20);
      g.lineTo(x + 40, 20);
      g.lineTo(RING_CX + (x - RING_CX) * 0.2 + 220, RING_CY + 80);
      g.lineTo(RING_CX + (x - RING_CX) * 0.2 - 220, RING_CY + 80);
      g.closePath();
      g.fill();
      const glow = g.createRadialGradient(x, 17, 0, x, 17, 90);
      glow.addColorStop(0, 'rgba(255,251,209,0.55)');
      glow.addColorStop(1, 'rgba(255,251,209,0)');
      g.fillStyle = glow;
      g.fillRect(x - 90, -73, 180, 180);
    }
    // 観客席（段々）
    for (let row = 0; row < 6; row++) {
      const y = 150 + row * 24;
      g.fillStyle = row % 2 === 0 ? '#2e2a6e' : '#36327c';
      g.fillRect(-ext, y, STAGE_W + ext * 2, 24);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(-ext, y, STAGE_W + ext * 2, 2);
    }
    // 観客の位置（毎フレーム跳ねさせるので配置だけ決める）
    this.crowd = [];
    const colors = ['#ff5a3c', '#ffd426', '#3fb4ff', '#7ed957', '#ff8ad8', '#ffffff', '#ffb347', '#a36bf0'];
    for (let row = 0; row < 6; row++) {
      for (let x = -40 + (row % 2) * 14; x < STAGE_W + 40; x += 28) {
        if (rnd() < 0.12) continue;
        this.crowd.push({ x: x + rnd() * 6, y: 166 + row * 24, r: 8 + row * 0.6, color: colors[Math.floor(rnd() * colors.length)]!, ph: rnd() * 6.28 });
      }
    }
    // 地面（リングの外）
    const ground = g.createLinearGradient(0, 312, 0, STAGE_H + ext);
    ground.addColorStop(0, '#3d6b3a');
    ground.addColorStop(1, '#24452a');
    g.fillStyle = ground;
    g.fillRect(-ext, 312, STAGE_W + ext * 2, STAGE_H + ext);
    }
    // 円形リング：外周の石・縁・砂の床・中央の紋章
    const rx = 10 * PX_PER_M;
    const ry = 10 * DEPTH_PER_M;
    g.beginPath();
    g.ellipse(RING_CX, RING_CY + 22, rx + 70, ry + 52, 0, 0, Math.PI * 2);
    g.fillStyle = INK;
    g.fill();
    g.beginPath();
    g.ellipse(RING_CX, RING_CY + 14, rx + 64, ry + 44, 0, 0, Math.PI * 2);
    g.fillStyle = '#8a8296';
    g.fill();
    // 石の継ぎ目
    g.strokeStyle = '#5e5870';
    g.lineWidth = 3;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      g.beginPath();
      g.moveTo(RING_CX + Math.cos(a) * (rx + 4), RING_CY + 6 + Math.sin(a) * (ry + 4));
      g.lineTo(RING_CX + Math.cos(a) * (rx + 62), RING_CY + 14 + Math.sin(a) * (ry + 42));
      g.stroke();
    }
    g.beginPath();
    g.ellipse(RING_CX, RING_CY, rx + 8, ry + 8, 0, 0, Math.PI * 2);
    g.fillStyle = INK;
    g.fill();
    const sand = g.createRadialGradient(RING_CX, RING_CY - 20, 40, RING_CX, RING_CY, rx);
    sand.addColorStop(0, '#f6e3b0');
    sand.addColorStop(1, '#d9b877');
    g.beginPath();
    g.ellipse(RING_CX, RING_CY, rx, ry, 0, 0, Math.PI * 2);
    g.fillStyle = sand;
    g.fill();
    g.save();
    g.beginPath();
    g.ellipse(RING_CX, RING_CY, rx, ry, 0, 0, Math.PI * 2);
    g.clip();
    for (let i = 0; i < 260; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(160,120,60,0.25)' : 'rgba(255,255,255,0.25)';
      g.fillRect(RING_CX - rx + rnd() * rx * 2, RING_CY - ry + rnd() * ry * 2, 3, 2);
    }
    g.restore();
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.beginPath();
    g.ellipse(RING_CX, RING_CY, rx * 0.62, ry * 0.62, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(RING_CX, RING_CY - ry);
    g.lineTo(RING_CX, RING_CY + ry);
    g.stroke();
    // 中央の紋章（星）
    g.save();
    g.translate(RING_CX, RING_CY);
    g.scale(1, DEPTH_PER_M / PX_PER_M);
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 === 0 ? 120 : 52;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
    g.fillStyle = 'rgba(232,38,45,0.55)';
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.stroke();
    g.restore();
    return cv;
  }

  private drawShadow(ctx: CanvasRenderingContext2D, a: Actor, pose: Pose): void {
    const s = a.size / 800;
    const w = (a.sprite.bbox.x1 - a.sprite.bbox.x0) * s * 0.42;
    const lift = Math.min(1, pose.y / 80);
    ctx.save();
    ctx.globalAlpha = 0.28 * (1 - lift * 0.5);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(a.homeX + this.offX(a, pose), a.groundY + this.offY(a, pose) + 2, w * (1 - lift * 0.3) * pose.sx, 14 * (a.size / 260) * (1 - lift * 0.3), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** 1枚絵を足元基準で伸縮・傾け・上半身をしならせて描く（横帯に分割してずらす） */
  private drawSpriteImage(
    ctx: CanvasRenderingContext2D,
    a: Actor,
    pose: Pose,
    img: HTMLCanvasElement,
    alpha: number
  ): void {
    const s = a.size / 800;
    const bb = a.sprite.bbox;
    const footX = (bb.x0 + bb.x1) / 2;
    const footY = bb.y1;
    const jit = pose.jitter * Math.sin(this.simT * 95 + a.seed * 10);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(a.homeX + this.offX(a, pose) + jit * a.facing, a.groundY - pose.y + this.offY(a, pose));
    ctx.rotate(pose.tilt * a.facing);
    ctx.scale(a.facing * s * pose.sx, s * pose.sy);
    // しなりは等倍の作業用キャンバス上で横帯をずらして作り、最後に1回だけ拡大縮小して描く（帯の継ぎ目を出さない）
    const top = Math.max(0, bb.y0 - 4);
    const h = Math.max(1, footY - top);
    const bendLocal = Math.max(-BEND_PAD + 4, Math.min(BEND_PAD - 4, pose.bend / (s * pose.sx)));
    const bctx = this.bendCtx;
    bctx.clearRect(0, 0, 800 + BEND_PAD * 2, 800);
    const step = 4;
    for (let y = top; y < Math.min(800, footY + 4); y += step) {
      const mid = Math.min(footY, y + step / 2);
      const k = Math.pow(Math.max(0, (footY - mid) / h), 1.6);
      const dx = Math.round(bendLocal * k * 2) / 2;
      const sh = Math.min(step, 800 - y);
      bctx.drawImage(img, 0, y, 800, sh, BEND_PAD + dx, y, 800, sh);
    }
    ctx.drawImage(this.bendCanvas, -footX - BEND_PAD, -footY);
    ctx.restore();
  }

  private drawActor(ctx: CanvasRenderingContext2D, a: Actor, pose: Pose): void {
    // 残像（古い順）
    for (const g of a.ghosts) {
      const life = g.life ?? 0.16;
      const alpha = (g.at ? 0.26 : 0.32) * (1 - g.age / life);
      if (g.at) {
        const hx = a.homeX;
        const gy = a.groundY;
        const sz = a.size;
        a.homeX = g.at.x;
        a.groundY = g.at.y;
        a.size = g.at.size;
        this.drawActorImage(ctx, a, g.pose, 'ghost', alpha, g.rigPose, g.framePick);
        a.homeX = hx;
        a.groundY = gy;
        a.size = sz;
      } else this.drawActorImage(ctx, a, g.pose, 'ghost', alpha, g.rigPose, g.framePick);
    }
    this.drawDashLines(ctx, a);
    this.drawActorImage(ctx, a, pose, 'body', 1, a.rigPose, a.framePick);
    if (pose.flash > 0) this.drawActorImage(ctx, a, pose, 'flash', pose.flash, a.rigPose, a.framePick);
    // 状態異常：体をその色で脈打たせる（行動系を優先、2つなら交互）
    const st = this.statusFx[a.side];
    if (st.length > 0 && a.action !== 'victory' && a.action !== 'defeat') {
      const pick = st.length > 1 && Math.floor(this.simT / 1.2) % 2 === 1 ? st[0]! : st[st.length - 1]!;
      this.tintColor = STATUS_LOOK[pick].color;
      this.drawActorImage(ctx, a, pose, 'tint', 0.28 + 0.2 * Math.sin(this.simT * 6), a.rigPose, a.framePick);
    }
  }

  /** 白い影絵に色を付けた作業キャンバス（1枚絵の個体の状態異常の色） */
  private tinted(silhouette: HTMLCanvasElement): HTMLCanvasElement {
    if (!this.tintCanvas) {
      this.tintCanvas = document.createElement('canvas');
      this.tintCanvas.width = silhouette.width;
      this.tintCanvas.height = silhouette.height;
    }
    const c = this.tintCanvas;
    const tc = c.getContext('2d')!;
    tc.globalCompositeOperation = 'source-over';
    tc.clearRect(0, 0, c.width, c.height);
    tc.drawImage(silhouette, 0, 0);
    tc.globalCompositeOperation = 'source-in';
    tc.fillStyle = this.tintColor;
    tc.fillRect(0, 0, c.width, c.height);
    tc.globalCompositeOperation = 'source-over';
    return c;
  }

  /** 状態異常の札（頭の上・大きめ。スマホでも読める大きさ）と、拘束のつる・混乱の星 */
  private drawStatusBadges(ctx: CanvasRenderingContext2D): void {
    for (const a of this.actors) {
      const st = this.statusFx[a.side];
      if (st.length === 0 || a.action === 'victory' || a.action === 'defeat') continue;
      const h = this.headPoint(a);
      ctx.save();
      ctx.font = 'bold 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const widths = st.map((k) => ctx.measureText(STATUS_LOOK[k].label).width + 30);
      let x = h.x - (widths.reduce((p, q) => p + q, 0) + (st.length - 1) * 8) / 2;
      const y = Math.max(POPUP_MIN_Y - 20, h.y - 150) + Math.sin(this.simT * 4) * 4;
      st.forEach((k, i) => {
        const w = widths[i]!;
        const look = STATUS_LOOK[k];
        ctx.beginPath();
        ctx.roundRect(x, y - 24, w, 48, 24);
        ctx.fillStyle = look.color;
        ctx.fill();
        ctx.lineWidth = 5;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.fillStyle = k === 'para' ? INK : '#ffffff';
        ctx.fillText(look.label, x + w / 2, y + 1);
        x += w + 8;
      });
      if (st.includes('bind')) {
        // 体に巻きつくつる
        ctx.lineWidth = 9;
        ctx.strokeStyle = '#2d8a45';
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
          const cy = a.groundY - a.size * (0.12 + i * 0.16);
          ctx.beginPath();
          ctx.ellipse(a.homeX, cy, a.size * 0.3, a.size * 0.06, 0.12 * (i - 1), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (st.includes('conf')) {
        // 頭のまわりを回る星
        ctx.fillStyle = '#fff27a';
        for (let i = 0; i < 3; i++) {
          const ang = this.simT * 4 + (i * Math.PI * 2) / 3;
          ctx.font = 'bold 30px sans-serif';
          ctx.fillText('★', h.x + Math.cos(ang) * 60, h.y - 40 + Math.sin(ang) * 16);
        }
      }
      ctx.restore();
    }
  }

  /** 状態異常のまわりの粒（毒の泡・やけどの炎・麻痺の火花・恐怖の汗） */
  private updateStatusFx(dt: number): void {
    for (const a of this.actors) {
      const st = this.statusFx[a.side];
      if (st.length === 0) continue;
      this.statusTimer[a.side] = (this.statusTimer[a.side] ?? 0) - dt;
      if (this.statusTimer[a.side]! > 0) continue;
      this.statusTimer[a.side] = 0.12;
      const x = a.homeX + (Math.random() - 0.5) * a.size * 0.5;
      const y = a.groundY - Math.random() * a.size * 0.6;
      for (const k of st) {
        const c = STATUS_LOOK[k].color;
        if (k === 'poison') this.spawn('bubble', x, y, (Math.random() - 0.5) * 30, -90, 0.9, 14, c, '#d9b3ff', -40);
        else if (k === 'burn') this.spawn('flame', x, y, (Math.random() - 0.5) * 40, -140, 0.6, 22, '#fff27a', c, -60);
        else if (k === 'para') this.spawn('spark', x, y, (Math.random() - 0.5) * 260, (Math.random() - 0.5) * 260, 0.25, 12, '#ffffff', c, 0);
        else if (k === 'fear') this.spawn('sweat', x, a.groundY - a.size * 0.7, (Math.random() - 0.5) * 80, -60, 0.7, 14, '#bfe9ff', c, 400);
      }
    }
  }

  /** 本体・白フラッシュ・残像を描く。コマ割りの種族はコマ＋顔、切り絵の種族はパーツを組んで描き、それ以外は従来の1枚絵 */
  private drawActorImage(
    ctx: CanvasRenderingContext2D,
    a: Actor,
    pose: Pose,
    kind: 'body' | 'flash' | 'ghost' | 'tint',
    alpha: number,
    rigPose: RigPose | undefined,
    framePick?: FramePick
  ): void {
    const frames = a.frames ?? null;
    if (!frames && !a.rig) {
      const img = kind === 'body' ? a.sprite.canvas : kind === 'flash' ? a.sprite.flashCanvas : kind === 'tint' ? this.tinted(a.sprite.flashCanvas) : a.sprite.ghostCanvas;
      this.drawSpriteImage(ctx, a, pose, img, alpha);
      return;
    }
    const rc = this.rigCtx;
    rc.setTransform(1, 0, 0, 1, 0, 0);
    rc.globalCompositeOperation = 'source-over';
    rc.clearRect(0, 0, this.rigCanvas.width, this.rigCanvas.height);
    rc.imageSmoothingEnabled = true;
    rc.imageSmoothingQuality = 'high';
    rc.translate(RIG_PAD_X, RIG_PAD_Y);
    if (frames) drawFrameAnim(rc, frames, framePick ?? { action: 'walk', frame: 0 }, { canvas: a.sprite.faceCanvas, anchor: a.sprite.faceCenter });
    else if (a.rig) drawRig(rc, a.rig, rigPose ?? {});
    rc.setTransform(1, 0, 0, 1, 0, 0);
    if (kind !== 'body') {
      rc.globalCompositeOperation = 'source-atop';
      rc.fillStyle = kind === 'flash' ? '#ffffff' : kind === 'tint' ? this.tintColor : a.sprite.ghostColor;
      rc.fillRect(0, 0, this.rigCanvas.width, this.rigCanvas.height);
      rc.globalCompositeOperation = 'source-over';
    }
    const s = a.size / 800;
    const bb = a.sprite.bbox;
    const footX = (bb.x0 + bb.x1) / 2;
    const footY = bb.y1;
    const jit = pose.jitter * Math.sin(this.simT * 95 + a.seed * 10);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(a.homeX + this.offX(a, pose) + jit * a.facing, a.groundY - pose.y + this.offY(a, pose));
    ctx.rotate(pose.tilt * a.facing);
    ctx.scale(a.facing * s * pose.sx, s * pose.sy);
    ctx.drawImage(this.rigCanvas, -footX - RIG_PAD_X, -footY - RIG_PAD_Y);
    ctx.restore();
  }

  /** 切り絵キャラの体の1点（スプライト座標）を、今の姿勢での画面座標にする */
  private rigPointToStage(a: Actor, p: [number, number]): { x: number; y: number } {
    const s = a.size / 800;
    const pose = a.lastPose;
    const footX = (a.sprite.bbox.x0 + a.sprite.bbox.x1) / 2;
    const footY = a.sprite.bbox.y1;
    const lx = (p[0] - footX) * s * (pose?.sx ?? 1);
    const ly = -(footY - p[1]) * s * (pose?.sy ?? 1);
    const ang = (pose?.tilt ?? 0) * a.facing;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const rx = lx * a.facing;
    return {
      x: a.homeX + this.offX(a, pose) + rx * cos - ly * sin,
      y: a.groundY - (pose?.y ?? 0) + this.offY(a, pose) + rx * sin + ly * cos
    };
  }

  /** 走っているときの集中線（体の後ろへ流れる白い線）。速いほど長く多い */
  private drawDashLines(ctx: CanvasRenderingContext2D, a: Actor): void {
    const v = a.vel;
    if (!v || v.v < 120 || a.action !== 'idle') return;
    const k = Math.min(1, (v.v - 120) / 330);
    const len = Math.hypot(v.x, v.y) || 1;
    const ux = -v.x / len;
    const uy = -v.y / len;
    const cx = a.homeX;
    const cy = a.groundY - a.size * 0.38;
    ctx.save();
    ctx.lineCap = 'round';
    const n = 4 + Math.round(k * 5);
    for (let i = 0; i < n; i++) {
      const ph = (this.simT * 7 + i * 0.37 + a.seed) % 1;
      const off = (((i * 97 + a.seed * 13) % 100) / 100 - 0.5) * a.size * 0.75;
      const sx = cx + ux * a.size * (0.25 + ph * 0.35) - uy * off;
      const sy = cy + uy * a.size * (0.25 + ph * 0.35) + ux * off;
      const l = a.size * (0.25 + 0.5 * k) * (1 - ph * 0.5);
      ctx.globalAlpha = (0.35 + 0.4 * k) * (1 - ph);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3 + 3 * k;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + ux * l, sy + uy * l);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawBolts(ctx: CanvasRenderingContext2D): void {
    if (!this.toggles.skillFx) return;
    for (const a of this.actors) {
      const b = this.actors[1 - a.side];
      const el = a.cur ? a.cur.el : a.sprite.snapshot.element;
      if (!b || el !== 'lightning') continue;
      const lt = this.simT - a.actionStart;
      let tx: number;
      let ty: number;
      if (a.action === 'special') {
        if (lt < SPECIAL_CHARGE_END || lt > SPECIAL_FIRE_END - 0.02) continue;
        const h = this.headPoint(b);
        const c = this.bodyCenter(b);
        tx = h.x;
        ty = (h.y + c.y) / 2;
      } else if (a.action === 'shoot' && a.cur?.fx === 'shot') {
        if (lt < SHOOT_FIRE || lt > SHOOT_HIT + 0.08) continue;
        const p = this.shotPos(a, b, lt);
        tx = p.x;
        ty = p.y;
      } else continue;
      const m = this.mouthPoint(a);
      let seed = this.boltSeed * 9301 + 49297;
      const rnd = () => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
      };
      for (let bolt = 0; bolt < 3; bolt++) {
        const pts: [number, number][] = [[m.x, m.y]];
        const n = 9;
        for (let i = 1; i < n; i++) {
          const k = i / n;
          pts.push([m.x + (tx - m.x) * k + (rnd() - 0.5) * 50, m.y + (ty - m.y) * k + (rnd() - 0.5) * 70]);
        }
        pts.push([tx + (rnd() - 0.5) * 30, ty + (rnd() - 0.5) * 30]);
        for (const [w, col] of [
          [18, INK],
          [12, '#f5b400'],
          [5, '#ffffff']
        ] as const) {
          ctx.beginPath();
          ctx.moveTo(pts[0]![0], pts[0]![1]);
          for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
          ctx.lineWidth = bolt === 0 ? w : w * 0.6;
          ctx.strokeStyle = col;
          ctx.lineJoin = 'miter';
          ctx.stroke();
        }
      }
    }
  }

  /** パーティクルの形（パスだけ作る）。r は大きさ */
  private particlePath(ctx: CanvasRenderingContext2D, p: Particle): void {
    const k = p.age / p.life;
    ctx.beginPath();
    switch (p.kind) {
      case 'flame': {
        const r = p.size * (0.7 + k * 1.1);
        ctx.moveTo(0, r * 1.5);
        ctx.quadraticCurveTo(r * 1.1, r * 0.2, 0, -r);
        ctx.quadraticCurveTo(-r * 1.1, r * 0.2, 0, r * 1.5);
        break;
      }
      case 'bubble':
        ctx.arc(0, 0, p.size * (0.7 + k * 0.4), 0, Math.PI * 2);
        break;
      case 'leaf':
        ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, Math.PI * 2);
        break;
      case 'rock': {
        const r = p.size;
        ctx.moveTo(-r, -r * 0.3);
        ctx.lineTo(-r * 0.2, -r);
        ctx.lineTo(r, -r * 0.4);
        ctx.lineTo(r * 0.7, r * 0.8);
        ctx.lineTo(-r * 0.6, r * 0.7);
        ctx.closePath();
        break;
      }
      case 'star':
      case 'spark': {
        const r = p.size * (p.kind === 'spark' ? 1 - k : 1);
        for (let i = 0; i < 8; i++) {
          const rr = i % 2 === 0 ? r * 1.6 : r * 0.5;
          const ang = (i / 8) * Math.PI * 2;
          ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
        }
        ctx.closePath();
        break;
      }
      case 'orb':
        ctx.arc(0, 0, p.size * (1 - k * 0.5), 0, Math.PI * 2);
        break;
      case 'confetti':
        ctx.rect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        break;
      case 'sweat': {
        const r = p.size;
        ctx.moveTo(0, -r * 1.6);
        ctx.quadraticCurveTo(r, 0, 0, r);
        ctx.quadraticCurveTo(-r, 0, 0, -r * 1.6);
        break;
      }
    }
  }

  private placeParticle(ctx: CanvasRenderingContext2D, p: Particle): void {
    ctx.translate(p.x, p.y);
    if (p.kind === 'flame' || p.kind === 'sweat') ctx.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2);
    else ctx.rotate(p.rot);
  }

  /**
   * セル調にするため 2 回に分けて描く：先に全部の黒フチ（太線）→ 次に全部の色。
   * 重なった粒がひと続きの形になり、線がごちゃつかない。
   */
  private drawParticles(ctx: CanvasRenderingContext2D, front: boolean): void {
    const list = this.particles.filter((p) => (p.kind === 'spark' || p.kind === 'confetti') === front);
    ctx.save();
    ctx.lineJoin = 'round';
    for (const p of list) {
      if (p.kind === 'spark') continue;
      ctx.save();
      this.placeParticle(ctx, p);
      this.particlePath(ctx, p);
      ctx.lineWidth = p.kind === 'confetti' || p.kind === 'sweat' ? 3 : 7;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.restore();
    }
    for (const p of list) {
      const k = p.age / p.life;
      ctx.save();
      this.placeParticle(ctx, p);
      this.particlePath(ctx, p);
      ctx.fillStyle =
        p.kind === 'flame' ? (k < 0.3 ? p.color : p.color2) : p.kind === 'spark' || p.kind === 'bubble' || p.kind === 'leaf' || p.kind === 'orb' || p.kind === 'sweat' ? p.color2 : p.color;
      ctx.fill();
      // ハイライト（内側の明るい色）
      if (p.kind === 'flame') {
        const r = p.size * (0.7 + k * 1.1);
        ctx.beginPath();
        ctx.ellipse(0, r * 0.35, r * 0.42, r * 0.6, 0, 0, Math.PI * 2);
        ctx.fillStyle = k < 0.5 ? '#ffffff' : '#fff27a';
        ctx.fill();
      } else if (p.kind === 'bubble') {
        const r = p.size * (0.7 + k * 0.4);
        ctx.beginPath();
        ctx.arc(-r * 0.35, -r * 0.35, r * 0.3, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      } else if (p.kind === 'orb') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (1 - k * 0.5) * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.fill();
      } else if (p.kind === 'leaf') {
        ctx.beginPath();
        ctx.moveTo(-p.size, 0);
        ctx.lineTo(p.size, 0);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private drawBursts(ctx: CanvasRenderingContext2D): void {
    for (const b of this.bursts) {
      if (b.age < 0) continue;
      const k = b.age / b.life;
      const r = b.size * (0.5 + 0.7 * Math.min(1, k * 2.5));
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.globalAlpha = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      // 外側：トゲトゲの星（セル調の打撃マーク）
      const spikes = 12;
      const path = (scale: number) => {
        ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) {
          const ang = (i / (spikes * 2)) * Math.PI * 2 + 0.2;
          const rr = (i % 2 === 0 ? r : r * 0.45) * scale * (i % 4 === 0 ? 1.15 : 1);
          ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
        }
        ctx.closePath();
      };
      path(1);
      ctx.fillStyle = INK;
      ctx.fill();
      path(0.9);
      ctx.fillStyle = b.color;
      ctx.fill();
      path(0.55);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    }
  }

  private drawPopups(ctx: CanvasRenderingContext2D, screen = false): void {
    for (const p of this.popups) {
      if (p.age < 0) continue;
      const k = p.age;
      const life = p.life ?? 1;
      const pop = k < 0.12 ? 1.5 - (k / 0.12) * 0.5 : 1;
      let px = p.x;
      let y = p.y - Math.min(1, k * 3) * 30;
      if (screen) {
        const sp = this.toScreen(px, y);
        px = Math.max(80, Math.min(STAGE_W - 80, sp.x));
        y = Math.max(POPUP_MIN_Y, sp.y);
      }
      ctx.save();
      ctx.globalAlpha = k > life - 0.25 ? Math.max(0, (life - k) / 0.25) : 1;
      ctx.translate(px, y);
      ctx.scale(pop, pop);
      ctx.font = `900 ${p.sizePx ?? (p.big ? 50 : 34)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK;
      ctx.fillText(p.text, 0, 5);
      ctx.lineWidth = 7;
      ctx.strokeStyle = INK;
      ctx.lineJoin = 'round';
      ctx.strokeText(p.text, 0, 0);
      if (p.edge) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = p.edge;
        ctx.strokeText(p.text, 0, 0);
      }
      ctx.fillStyle = p.color ?? '#ffffff';
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
  }

  /** 足元の射程の輪（技を出した瞬間に広がって消える） */
  private drawRings(ctx: CanvasRenderingContext2D): void {
    for (const r of this.rings) {
      const k = r.age / r.life;
      const grow = Math.min(1, r.age / 0.18);
      const rx = r.rM * PX_PER_M * grow;
      const ry = r.rM * DEPTH_PER_M * grow;
      ctx.save();
      ctx.globalAlpha = k < 0.7 ? 0.9 : (1 - k) / 0.3;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = r.color + '22';
      ctx.fill();
      ctx.setLineDash([16, 10]);
      ctx.lineWidth = 5;
      ctx.strokeStyle = r.color;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `900 24px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = INK;
      ctx.strokeText(r.label, r.x, r.y + ry + 44);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(r.label, r.x, r.y + ry + 44);
      ctx.restore();
    }
  }

  /** 衝撃波（floor=true は地面の輪、false は空中の輪） */
  private drawWaves(ctx: CanvasRenderingContext2D, floor: boolean): void {
    for (const w of this.waves) {
      if (w.age < 0) continue;
      const isFloor = w.color === '#c99a5b';
      if (isFloor !== floor) continue;
      const k = w.age / w.life;
      const r = w.r * (0.3 + 0.9 * (1 - (1 - k) ** 2));
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.beginPath();
      if (floor) ctx.ellipse(w.x, w.y, r * 1.4, r * 0.35, 0, 0, Math.PI * 2);
      else ctx.ellipse(w.x, w.y, r, r * 0.8, 0, 0, Math.PI * 2);
      ctx.lineWidth = 12 * (1 - k) + 2;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.lineWidth = 7 * (1 - k) + 1;
      ctx.strokeStyle = w.color;
      ctx.stroke();
      ctx.restore();
    }
  }

  /** ひっかき（3本の爪あと）・しっぽ（三日月の弧） */
  private drawSlashes(ctx: CanvasRenderingContext2D): void {
    for (const sl of this.slashes) {
      if (sl.age < 0) continue;
      const k = sl.age / sl.life;
      const draw = Math.min(1, k * 4);
      ctx.save();
      ctx.globalAlpha = k < 0.6 ? 1 : (1 - k) / 0.4;
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.ang);
      ctx.lineCap = 'round';
      if (sl.kind === 'claw') {
        const L = sl.len * draw;
        for (const [w, c] of [
          [16, INK],
          [8, sl.color]
        ] as const) {
          ctx.beginPath();
          ctx.moveTo(-sl.len / 2, 0);
          ctx.quadraticCurveTo(-sl.len / 2 + L / 2, -14, -sl.len / 2 + L, 0);
          ctx.lineWidth = w;
          ctx.strokeStyle = c;
          ctx.stroke();
        }
      } else {
        const a0 = -1.2;
        const a1 = a0 + 2.4 * draw;
        for (const [w, c] of [
          [26, INK],
          [16, sl.color],
          [6, '#ffffff']
        ] as const) {
          ctx.beginPath();
          ctx.arc(0, 0, sl.len, a0, a1);
          ctx.lineWidth = w;
          ctx.strokeStyle = c;
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  /** 遠距離技の弾（エナジーボール＝光る玉、サイコウェーブ＝輪、属性の弾は粒で描く） */
  private drawShots(ctx: CanvasRenderingContext2D): void {
    if (!this.toggles.skillFx) return;
    for (const a of this.actors) {
      const b = this.actors[1 - a.side];
      if (!b || a.action !== 'shoot' || !a.cur) continue;
      const lt = this.simT - a.actionStart;
      const pal = palOf(a.cur.el);
      if (lt < SHOOT_FIRE) {
        const m = this.mouthPoint(a);
        const r = 10 + (lt / SHOOT_FIRE) * 26;
        ctx.save();
        ctx.beginPath();
        ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(m.x, m.y, r - 4, 0, Math.PI * 2);
        ctx.fillStyle = pal[1];
        ctx.fill();
        ctx.beginPath();
        ctx.arc(m.x, m.y, (r - 4) * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
        continue;
      }
      if (lt > SHOOT_HIT) continue;
      const p = this.shotPos(a, b, lt);
      if (a.cur.fx === 'ball') {
        const r = 34;
        ctx.save();
        const gl = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.2);
        gl.addColorStop(0, 'rgba(185,240,138,0.8)');
        gl.addColorStop(1, 'rgba(185,240,138,0)');
        ctx.fillStyle = gl;
        ctx.fillRect(p.x - r * 2.2, p.y - r * 2.2, r * 4.4, r * 4.4);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, r - 5, 0, Math.PI * 2);
        ctx.fillStyle = '#7ed957';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x - 6, p.y - 6, r * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
      } else if (a.cur.fx === 'psywave') {
        const m = this.mouthPoint(a);
        const ang = Math.atan2(p.y - m.y, p.x - m.x);
        ctx.save();
        for (let i = 0; i < 4; i++) {
          const kk = Math.max(0, p.k - i * 0.12);
          if (kk <= 0) continue;
          const x = m.x + (p.x - m.x) * (kk / Math.max(0.01, p.k));
          const y = m.y + (p.y - m.y) * (kk / Math.max(0.01, p.k));
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.ellipse(0, 0, 14 + kk * 14, 30 + kk * 40, 0, -1.2, 1.2);
          ctx.lineWidth = 12;
          ctx.strokeStyle = INK;
          ctx.stroke();
          ctx.lineWidth = 6;
          ctx.strokeStyle = i % 2 === 0 ? '#d77bff' : '#ff8ad8';
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }
    }
  }

  /** スタミナ切れの見た目：頭の上に縦線（どんより） */
  private drawTired(ctx: CanvasRenderingContext2D, a: Actor): void {
    const r = a.staRatio ?? 1;
    if (!this.fieldMode || r >= 0.15 || a.action === 'victory' || a.action === 'defeat') return;
    const h = this.headPoint(a);
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const x = h.x - 36 + i * 24;
      const y0 = h.y - 110 + (i % 2) * 10;
      ctx.beginPath();
      for (let y = 0; y <= 50; y += 5) ctx.lineTo(x + Math.sin(y * 0.3 + this.simT * 6 + i) * 3, y0 + y);
      ctx.lineWidth = 7;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#8a7bff';
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 技名のカットイン（攻撃した側から画面に差し込む帯） */
  private drawCaption(ctx: CanvasRenderingContext2D): void {
    const c = this.caption;
    if (!c) return;
    const inK = Math.min(1, c.age / 0.14);
    const outK = c.age > c.life - 0.2 ? Math.max(0, (c.life - c.age) / 0.2) : 1;
    const left = (this.actors[c.side]?.homeX ?? (c.side === 0 ? 0 : STAGE_W)) < STAGE_W / 2;
    ctx.save();
    ctx.globalAlpha = outK;
    const y = c.ult ? 300 : 210;
    const h = c.ult ? 170 : 84;
    const slide = (1 - inK) * (left ? -900 : 900);
    ctx.translate(slide, 0);
    // 帯
    ctx.beginPath();
    if (c.ult) {
      ctx.moveTo(-40, y - h / 2 + 18);
      ctx.lineTo(STAGE_W + 40, y - h / 2 - 18);
      ctx.lineTo(STAGE_W + 40, y + h / 2 - 18);
      ctx.lineTo(-40, y + h / 2 + 18);
    } else {
      const x0 = left ? -40 : STAGE_W * 0.42;
      const x1 = left ? STAGE_W * 0.58 : STAGE_W + 40;
      ctx.moveTo(x0, y - h / 2);
      ctx.lineTo(x1 + (left ? 40 : 0), y - h / 2);
      ctx.lineTo(x1 - (left ? 0 : 0), y + h / 2);
      ctx.lineTo(x0 - (left ? 0 : 40), y + h / 2);
    }
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
    // 必殺技：帯の中を流れる線と、技を出すモンスターの顔のカットイン
    const sp = this.actors[c.side]?.sprite;
    if (c.ult) {
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = c.color;
      ctx.lineCap = 'round';
      for (let i = 0; i < 16; i++) {
        const ph = (c.age * 2.4 + i * 0.173) % 1;
        const ly = y - h / 2 - 20 + ((i * 53) % 100) / 100 * (h + 40);
        const lx = (left ? ph : 1 - ph) * (STAGE_W + 400) - 200;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 3 + (i % 3) * 3;
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + (left ? -220 : 220), ly);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (sp) {
        const sz = 400;
        const px = left ? 30 : STAGE_W - 30 - sz;
        const py = y - sz * 0.42 + (1 - inK) * 30;
        ctx.save();
        ctx.translate(px + sz / 2, 0);
        ctx.scale(left ? 1 : -1, 1);
        ctx.drawImage(sp.canvas, -sz / 2, py, sz, sz);
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.lineWidth = 6;
    ctx.strokeStyle = c.color;
    ctx.stroke();
    // 文字
    const cx = c.ult ? (left ? STAGE_W * 0.62 : STAGE_W * 0.38) : left ? STAGE_W * 0.27 : STAGE_W * 0.73;
    const pop = c.age < 0.22 ? 1.35 - (c.age / 0.22) * 0.35 : 1;
    ctx.translate(cx, y - (c.sub ? 8 : 0));
    ctx.scale(pop, pop);
    ctx.font = `900 ${c.ult ? 70 : 52}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 12;
    ctx.strokeStyle = INK;
    const text = c.ult ? c.name : c.name;
    if (c.ult) {
      ctx.save();
      ctx.font = `900 34px ${FONT}`;
      ctx.lineWidth = 8;
      ctx.strokeText('必殺！', 0, -62);
      ctx.fillStyle = '#ff3b30';
      ctx.fillText('必殺！', 0, -62);
      ctx.restore();
      // 名前が長いと帯からはみ出すので縮める
      const w = ctx.measureText(text).width;
      if (w > 700) ctx.scale(700 / w, 700 / w);
    }
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = c.color;
    ctx.fillText(text, 0, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 0, 0);
    if (c.sub) {
      ctx.font = `800 24px ${FONT}`;
      ctx.lineWidth = 5;
      ctx.strokeText(c.sub, 0, c.ult ? 52 : 38);
      ctx.fillStyle = '#ffe9a8';
      ctx.fillText(c.sub, 0, c.ult ? 52 : 38);
    }
    ctx.restore();
  }

  private drawSpeedLines(ctx: CanvasRenderingContext2D): void {
    // 集中線：画面の外周から中心へ向かう細いくさび。60ms ごとに配置を変えてちらつかせる
    const cx = STAGE_W / 2 + (this.speedLineCenter.x - STAGE_W / 2) * this.zoom;
    const cy = STAGE_H / 2 + (this.speedLineCenter.y - STAGE_H / 2) * this.zoom;
    let seed = Math.floor(this.simT / 0.06) * 7919 + 13;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const outer = 1500;
    ctx.save();
    ctx.fillStyle = 'rgba(15,27,51,0.85)';
    const n = 64;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + rnd() * 0.08;
      const inner = 250 + rnd() * 150;
      const w = 0.006 + rnd() * 0.012;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
      ctx.lineTo(cx + Math.cos(ang - w) * outer, cy + Math.sin(ang - w) * outer);
      ctx.lineTo(cx + Math.cos(ang + w) * outer, cy + Math.sin(ang + w) * outer);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /** 足元のスタミナゲージ（ゲーム本編のみ）。少ないと赤く点滅、切れると「スタミナ切れ！」 */
  private drawStaminaBars(ctx: CanvasRenderingContext2D): void {
    for (const a of this.actors) {
      const r = a.staRatio ?? 1;
      const w = 120 * (a.size / 250);
      const x = a.homeX - w / 2;
      const y = a.groundY + 18;
      ctx.save();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.roundRect(x - 3, y - 3, w + 6, 14, 7);
      ctx.fill();
      const low = r < 0.25;
      ctx.fillStyle = low ? (Math.floor(this.simT * 6) % 2 === 0 ? '#ff5a3c' : '#ffb347') : a.walking ? '#7ed957' : '#3fb4ff';
      ctx.beginPath();
      ctx.roundRect(x, y, Math.max(0, w * r), 8, 4);
      ctx.fill();
      if (r < 0.1) {
        ctx.font = `900 24px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ff5a3c';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 4;
        ctx.strokeText('スタミナ切れ！', a.homeX, y + 34);
        ctx.fillText('スタミナ切れ！', a.homeX, y + 34);
      }
      ctx.restore();
    }
    // 間合い（m）：2体の足元を点線で結んで表示
    if (this.gapM !== null && this.actors.length === 2 && !this.winBanner) {
      const [p, q] = this.actors as [Actor, Actor];
      ctx.save();
      ctx.globalAlpha = 0.75;
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(p.homeX, p.groundY + 4);
      ctx.lineTo(q.homeX, q.groundY + 4);
      ctx.stroke();
      ctx.setLineDash([]);
      const mx = (p.homeX + q.homeX) / 2;
      const my = (p.groundY + q.groundY) / 2 + 4;
      const label = `${this.gapM.toFixed(1)}m`;
      ctx.font = `900 24px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = INK;
      ctx.globalAlpha = 1;
      ctx.strokeText(label, mx, my - 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, mx, my - 6);
      ctx.restore();
    }
  }

  private drawBanner(ctx: CanvasRenderingContext2D): void {
    if (this.banner) {
      const b = this.banner;
      const inK = Math.min(1, b.age / 0.12);
      const outK = b.age > b.life - 0.2 ? (b.life - b.age) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, outK);
      ctx.translate(STAGE_W / 2 + (1 - inK) * -500, 200);
      ctx.font = "900 40px 'M PLUS Rounded 1c','Hiragino Maru Gothic ProN','Segoe UI',sans-serif";
      const w = ctx.measureText(b.text).width + 60;
      ctx.beginPath();
      ctx.roundRect(-w / 2, -34, w, 68, 16);
      ctx.fillStyle = INK;
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-w / 2 + 4, -34 + 4, w - 8, 68 - 14, 12);
      ctx.fillStyle = b.color;
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = INK;
      ctx.lineJoin = 'round';
      ctx.strokeText(b.text, 0, -4);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(b.text, 0, -4);
      ctx.restore();
    }
    if (this.winBanner) {
      const k = this.winBanner.age;
      const pop = k < 0.2 ? 0.3 + (k / 0.2) * 0.9 : k < 0.3 ? 1.2 - ((k - 0.2) / 0.1) * 0.2 : 1;
      const x = this.actors[this.winBanner.side]?.homeX ?? (this.winBanner.side === 0 ? 430 : 830);
      ctx.save();
      ctx.translate(x, 200);
      ctx.rotate(-0.06);
      ctx.scale(pop, pop);
      ctx.font = "900 96px 'M PLUS Rounded 1c','Hiragino Maru Gothic ProN','Segoe UI',sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK;
      ctx.fillText('WIN!', 0, 8);
      ctx.lineWidth = 12;
      ctx.strokeStyle = INK;
      ctx.lineJoin = 'round';
      ctx.strokeText('WIN!', 0, 0);
      ctx.fillStyle = '#ffd426';
      ctx.fillText('WIN!', 0, 0);
      ctx.restore();
    }
  }
}
