/**
 * バトルエンジン（1対1・80秒、09 §1〜§6、正本 §1.32〜1.35・§4）。
 * 計算は決定論的（seed と監督指示の時刻だけで再現できる）。表示（セルルック2D）とは分離し、
 * 画面は step() が返すイベントを演出に変換する。CPU同士の試合も同じエンジンで一気に計算する。
 *
 * 【仮決め】09 で未決の定数（A0・K・命中式・スタミナ・必殺ゲージ・行動間隔・指示の効果）は下の値で仮置き。
 * ノックバックは仮決めの式で実装（2026-12-12、DEC-20261212-33）。状態異常は 2026-12-13（DEC-20261213-10）に実装。地形は未実装。
 * 技の準備・硬直・ひるみ・カウンター（2026-12-13、DEC-20261213-09）：技は「準備（溜め）→実行→硬直（スキ）」の順に進み、
 * 準備中・硬直中・ひるみ中の相手に当てると「カウンター」で大きなダメージになる（正本 §4・09 §3「カウンター倍率 1.3」）。
 * 足の遅い側は、咆哮（ほうこう）で素早い相手をひるませて止める・カウンターの構えで殴りに来た相手に大きく反撃する・
 * 相手が技を出したあとのスキを狙う、の3つで対抗する。
 * 位置（2026-12-12 改訂）：闘技場は半径 ARENA_R メートルの円形リング（正本 §4・09 §2「円形リング、平面自由移動」）。
 * 両者は平面上を自由に動き、相手のまわりを回り込みながら、自分の使いたい技の「最適射程」へ寄る／離れる。
 * 技は「最大射程」より遠いと届かず、最適射程から離れるほど命中が下がる（09 §3 物理空間判定）。
 * 移動の速さは素早さで決まり、移動した距離ぶんスタミナが減る。スタミナが少ないと移動が遅くなる。
 * 間合いが NEAR_RANGE 以内なら「近い」、それより離れていれば「遠い」（ログ・表示用）。
 */
import { Mulberry32Rng } from '../rng/seededRng.ts';
import type { StatTuple8 } from '../types/monster.ts';
import type { AttributeDef } from '../types/master.ts';
import type { GoodsDef } from './goods.ts';
import { DAMAGE_STATUS, INITIAL_SKILL_IDS, STATUS_LABEL, learnableSkills, skillById, type SkillDef, type StatusKind } from './skills.ts';
export type { StatusKind } from './skills.ts';

/** 試合時間（秒、ゲーム内時間）【確定：DEC-20261212-31、2026-12-15 ユーザー依頼で 120→100、2026-12-19 ユーザー依頼で 100→80】 */
export const BATTLE_TIME_LIMIT = 80;
export const COMMAND_COOLDOWN = 10;
const COMMAND_DURATION = 10;
const DT = 0.1;
const A0 = 250;
const K = 250;
const ADV = 1.2;
/** 円形リングの半径（m）【仮決め：09 §2 でフィールド半径は未決】・近い／遠いの境目（m） */
export const ARENA_R = 10;
/** リングの縁からこれだけ内側までしか動かない（モンスターの体がリングの外・壁に重ならないように）【仮決め 2026-12-12】 */
const EDGE_MARGIN = 1.6;
export const NEAR_RANGE = 3;
/** 2体がこれ以上近づかない距離（m） */
const MIN_GAP = 0.9;
/** スタミナがこの割合を下回ると移動が遅くなる【仮決め】（正本 §4「低スタミナは主に移動に影響」） */
export const LOW_STA_RATIO = 0.25;
const LOW_STA_SPEED = 0.6;
/** 1m 移動するごとに減るスタミナ【仮決め】 */
const MOVE_STA_PER_M = 1.1;
/** 止まっている間に1秒あたり回復するスタミナ【仮決め】 */
const IDLE_STA_REGEN = 1.2;

/** 移動の速さ（m/秒）は素早さに比例：素早さ100で1.25、300で3.75、600で7.5（0.5〜9 に収める）【仮決め v2.3】 */
export const MOVE_PER_SPD = 1 / 80;
export function moveSpeed(spd: number): number {
  return Math.min(9, Math.max(0.5, Math.max(0, spd) * MOVE_PER_SPD));
}
/**
 * 対戦する2体の素早さの差を、移動の速さでは大きめに見せる係数【仮決め v2.4】。
 * 2体の平均の速さを基準に、（自分の素早さ÷平均）の3乗を掛ける（0.25〜3.2 倍に収める）。
 * 例：素早さ 180 と 220 → 速さの比 約1.8倍、150 と 250 → 約4.6倍、100 と 300 → 約13倍。（v2.6 で2乗→3乗）
 */
export const SPEED_CONTRAST = 3;
export function pairMoveSpeed(spd: number, foeSpd: number): number {
  const mine = Math.max(1, spd);
  const mean = (mine + Math.max(1, foeSpd)) / 2;
  const rel = Math.min(3.2, Math.max(0.25, Math.pow(mine / mean, SPEED_CONTRAST)));
  return Math.min(11, Math.max(0.3, moveSpeed(mean) * rel));
}
/** 必殺ゲージの蓄積係数（与ダメージ・被ダメージの相手最大HP比×100 に掛ける）【仮決め v2.3：09 §2 で未決】 */
export const GAUGE_DEALT = 1.5;
export const GAUGE_TAKEN = 1.8;
/**
 * 必殺技を覚えていない個体は、自分の属性の必殺技を威力を落として使う（覚えた必殺技は 130）【仮決め 2026-12-12 v3.5】。
 * 以前は全員「ギガインパクト」になり、CPU の多く（2歳未満は必殺技を覚えていない）が同じ技ばかり使って単調だった。
 */
const FALLBACK_ULT_POWER = 100;
const DISADV = 0.8;
/** スキ（準備中・硬直中・ひるみ中）に当てたときのダメージ倍率・会心率の加算【仮決め：正本 §4 の暫定倍率 1.3・＋20ポイント】 */
export const PUNISH_MULT = 1.3;
const PUNISH_CRIT = 0.2;
/** カウンターの構えで受け流して反撃したときの倍率【仮決め：正本 §4 の暫定倍率 1.3/1.5 の 1.3】。相手の技の威力÷200 も上乗せする */
export const STANCE_MULT = 1.3;
/** カウンターの構えを続ける秒数【仮決め】 */
const STANCE_SEC = 1.6;
/** 構えを見て近距離技を控える確率に掛ける（1＝以前どおり）。カウンターを決まりやすくする【仮決め 2026-12-15】 */
const STANCE_READ = 0.3;
/** カウンターの構えを選ぶ評価に掛ける。相手の方が遅くても構えるようにした（以前は 0.35）【仮決め 2026-12-15】 */
const STANCE_PICK = 2.2;
/**
 * 見切りカウンター【仮決め 2026-12-15 ユーザー依頼「カウンターは1試合に2回くらいあってもいい」】：
 * 近距離の技（必殺技以外）をよけた・ガードした直後、動ける状態なら、技を覚えていなくても反撃する。
 * 確率 = READ_P ×（0.4 ＋ 0.6 × 賢さ）×（0.6 ＋ 0.8 × 器用さ÷(器用さ＋600)）。威力はカウンター（60）× READ_MULT
 */
const READ_P = 1.6;
const READ_MULT = 1.1;
/**
 * 器用さが高いほどカウンターを出しやすい（2026-12-15 ユーザー依頼）【仮決め】。x＝器用さ÷(器用さ＋600)。
 * 見切り：確率 = READ_P ×（0.4 ＋ 0.6 × 賢さ）×（READ_DEX_BASE ＋ READ_DEX_GAIN × x）（器用さ100で約45％、250で約70％、500以上でほぼ必ず）。
 * 構え：構えを選ぶ評価に（STANCE_DEX_BASE ＋ STANCE_DEX_GAIN × x）を掛ける（器用さ250で以前と同じ、100で約0.75倍、800で約1.5倍）
 */
const READ_DEX_BASE = 0.2;
const READ_DEX_GAIN = 1.4;
const STANCE_DEX_BASE = 0.5;
const STANCE_DEX_GAIN = 1.7;
/**
 * カウンターのカウンター（2026-12-15 ユーザー依頼）【仮決め】：器用さ DOUBLE_DEX 以上の子が技を出し、相手にカウンター（構え・見切り）を
 * 合わされたとき、DOUBLE_P（3割）＋ 素早さで上回るぶん（500 上回ると＋DOUBLE_SPD）の確率で、そのカウンターをかわして返す。
 * 威力はカウンター（60）× DOUBLE_MULT（4倍）。相手のカウンターは当たらない
 */
const DOUBLE_DEX = 800;
const DOUBLE_P = 0.3;
const DOUBLE_SPD = 0.4;
const DOUBLE_MULT = 4;
/** 同じ技を続けて使いにくくする（直前・2つ前に使った技の評価に掛ける）【仮決め：たいあたりばかりにならないように】 */
const REPEAT_PENALTY = [0.55, 0.8] as const;
/** カウンターになる準備・硬直の長さ（秒）。ひっかきのような小さな溜め・スキは狙えない【仮決め】 */
const PREP_EXPOSED = 0.3;
const RECOV_EXPOSED = 0.6;
/** 咆哮を続けて使えない秒数【仮決め】 */
const ROAR_COOLDOWN = 7;
/**
 * 状態異常【仮決め 2026-12-13 DEC-20261213-10、v2 で長く・強く DEC-20261213-16】（正本 §4：2秒ごとに回復抽選、最終回は必ず回復、
 * 精神力で回復判定・拘束は筋力、行動系が治ったあと2秒はかからない、軟体は物理の拘束が効かない）。
 * 正本の「恐怖・麻痺は最長6秒」は、ユーザーの依頼（短い・効果が薄い）で10秒に変更（DEC-20261213-16）。
 * 長さ：最初の「必ず続く秒数」が過ぎたら、そこから2秒ごとに回復抽選。上限はダメージ系16秒・行動系10秒。
 * 精神力をはっきり効かせる（DEC-20261214-06）：x ＝ 能力÷(能力＋400)（拘束は筋力）として
 * 回復の確率 = 0.03 ＋ 1.3·x²（上限0.9、お守りで＋0.2）、必ず続く秒数 = 4 − 2.5·x（混乱は 6 − 3.5·x）。
 * 恐怖の平均：能力50で約9.4秒・250で約7.1秒・600で約4.4秒・900で約3.3秒。
 */
const STATUS_MAX_SEC = { damage: 16, action: 10 } as const;
const STATUS_FIRST_ROLL = 4;
const STATUS_FIRST_CUT = 2.5;
const CONF_FIRST_CUT = 3.5;
const STATUS_ROLL_SEC = 2;
const STATUS_IMMUNE_SEC = 2;
/**
 * 毒：最大HPの2.5％／秒・スタミナ2／秒、やけど：最大HPの1.8％／秒・物理の威力0.7倍、
 * 麻痺：しびれて動けず、技も出せない（スキあり）。治るまで恐怖と同じく何もできない（DEC-20261218-01）、
 * 混乱：技の命中率が3分の1。長く続く（最初の6秒は必ず続き、回復しにくく、最長20秒）（DEC-20261213-19）、
 * 拘束：動きが極端に遅くなり（足0.1倍。よける速さも0.1倍）、技の命中率が20分の1、スタミナ1.5／秒（DEC-20261218-01）
 */
const POISON_HP = 0.025;
const POISON_STA = 2.0;
const BURN_HP = 0.018;
const BURN_PHYS = 0.7;
/** 拘束：足の速さ（よける速さにも効く）と命中率の倍率（DEC-20261218-01） */
const BIND_SPEED = 0.1;
const BIND_HIT = 1 / 20;
/** 混乱：命中率の倍率・必ず続く秒数・最長秒数・回復抽選の確率の倍率（DEC-20261213-19） */
const CONF_HIT = 1 / 3;
const CONF_FIRST_ROLL = 6;
const CONF_MAX_SEC = 20;
const CONF_RECOVER = 0.5;
/** 拘束：縛られているあいだはスタミナが1.5／秒減る */
const BIND_STA = 1.5;
/** 種族の特性（旧 SPECIES_BALANCE「昆虫型：状態異常／蛇型：拘束」）：近距離の物理技が当たると 20％ でかける【仮決め】 */
const SPECIES_STATUS: Record<string, StatusKind> = { '07': 'poison', '09': 'bind' };
const SPECIES_STATUS_CHANCE = 0.2;
/**
 * かかりにくさ（2026-12-14 DEC-20261214-05）：かかる確率 ×（1 − STATUS_RESIST × 能力÷(能力＋600)）。
 * 能力は回復と同じく精神力（拘束だけ筋力）。能力250で約0.82倍、600で0.7倍。正本では「発生確率等は未決」のため【仮決め】。
 */
const STATUS_RESIST = 0.6;
/** ひるみの長さ：精神力が高いほど短い（×（1 − FLINCH_SPIRIT × 精神力÷(精神力＋600)））【仮決め】 */
const FLINCH_SPIRIT = 0.4;
const AMULET: Record<StatusKind, string> = { poison: 'anti_poison', burn: 'anti_burn', fear: 'anti_fear', para: 'anti_para', conf: 'anti_conf', bind: 'anti_bind' };

/** 状態異常の回復に使う能力の効き 0〜1（能力÷(能力＋400)）（DEC-20261214-06） */
function statusStatRatio(stat: number): number {
  const v = Math.max(0, stat);
  return v / (v + 400);
}

interface StatusState {
  kind: StatusKind;
  nextRoll: number;
  endBy: number;
}

/** 戦い方の賢さの未指定時の値 */
export const DEFAULT_TACTICS = 0.5;
/** ダッシュの速さ（相手が止まっている間に詰めるとき）【仮決め】 */
const DASH_MULT = 2.4;
/** 遅い側が前進中に飛び道具から受けるダメージ倍率 */
export const ADVANCE_GUARD = 0.6;
/** 遅い側が詰めるときの最低速度（相手の速さに対する割合） */
export const CHARGE_FLOOR = 0.45;
/** 腕の低いトレーナーの子が、ぼんやりして行動をむだにする割合（賢さ0のとき。賢さ1で0）【仮決め】 */
const IDLE_WASTE = 0.3;

/** ゴーレム（種族 06）のひるみ耐性の上乗せ（旧 SPECIES_BALANCE「ゴーレム型：ひるみ耐性」）【仮決め】 */
const GOLEM_FLINCH_RESIST = 0.2;

export type Distance = 'near' | 'far';
export type BattleCommand = 'attack' | 'defend' | 'keepAway' | 'approach' | 'ultimate';
export const COMMAND_LABEL: Record<BattleCommand, string> = {
  attack: '攻撃重視',
  defend: '防御重視',
  keepAway: '距離を取る',
  approach: '接近',
  ultimate: '必殺狙い'
};

export interface FighterInput {
  id: string;
  name: string;
  attrId: number;
  speciesId: string;
  /** 本来の現在能力8項目 */
  stats: StatTuple8;
  /** 大会開始時の疲労（戦闘実効能力倍率に使う） */
  fatigue: number;
  /** CPU競技バフ（0, 0.02, 0.03, 0.04 など。§6.3.17 C） */
  buff?: number;
  skillIds: number[];
  goods?: GoodsDef | null;
  /**
   * 戦い方の賢さ 0〜1【仮決め 2026-12-13 DEC-20261213-18】：育てたトレーナーの腕で決まる（総合ランク÷5、CPU は強豪度から）。
   * 高いほど作戦どおりに動き（速い子は遠距離とヒット＆アウェイ、遅い子は咆哮で足止め・カウンター、スキを見逃さない）、
   * 低いほど技をでたらめに選ぶ。未指定は 0.5。
   */
  tactics?: number;
}

interface SideState {
  input: FighterInput;
  eff: StatTuple8;
  maxHp: number;
  hp: number;
  maxSta: number;
  sta: number;
  gauge: number;
  nextActAt: number;
  guarding: boolean;
  pref: Distance;
  /** 位置（m、リング中心が原点） */
  x: number;
  y: number;
  /** 間合いを合わせるために移動中か */
  moving: boolean;
  /** 合わせたい間合い（m） */
  want: number;
  /** 回り込みの向き（+1=反時計回り） */
  orbit: 1 | -1;
  /** 回り込み（横移動）の残り距離（m） */
  strafe: number;
  /** 位置取り：攻撃のあとに跳びのく先（m）。着いたら null */
  dest: [number, number] | null;
  /** 最後に技を出した時刻（直後は少し止まる） */
  lastAttackAt: number;
  normals: SkillDef[];
  ultimate: SkillDef | null;
  cmd: BattleCommand | null;
  cmdUntil: number;
  cmdReadyAt: number;
  healUsed: boolean;
  energyUsed: boolean;
  /** 準備中の技（溜め）。at になったら出る */
  prep: { k: SkillDef; at: number } | null;
  /** 硬直（技のあとのスキ）が終わる時刻 */
  recovUntil: number;
  /** 大きなスキ（硬直 RECOV_EXPOSED 秒以上の技のあと）。小さなスキはカウンターにならない */
  recovExposed: boolean;
  /** ひるみが終わる時刻 */
  stunUntil: number;
  /** カウンターの構えが終わる時刻 */
  counterUntil: number;
  /** 最近使った技（新しい順に3つ） */
  recent: number[];
  lastRoarAt: number;
  /** 状態異常：ダメージ系（毒・やけど）と行動系（恐怖・麻痺・混乱・拘束）を1つずつ */
  dmgSt: StatusState | null;
  actSt: StatusState | null;
  /** 行動系が治ったあと、かからない時刻まで */
  actImmuneUntil: number;
}

/**
 * prep：重い技の溜め（表示用）。dodge：準備の間に相手が射程の外へ逃げて届かなかった。
 * roar：咆哮（stunSec 秒ひるませた／resisted なら効かなかった）。counterStance：カウンターの構え。
 */
export type BattleEventType = 'attack' | 'ultimate' | 'miss' | 'dodge' | 'prep' | 'roar' | 'counterStance' | 'status' | 'statusEnd' | 'statusAct' | 'guardStance' | 'move' | 'rest' | 'heal' | 'energy' | 'command';

export interface BattleEvent {
  t: number;
  side: 0 | 1;
  type: BattleEventType;
  skillName?: string;
  skillId?: number;
  /** 技を出したときの間合い（m） */
  gap?: number;
  damage?: number;
  crit?: boolean;
  guarded?: boolean;
  guardBreak?: boolean;
  effectiveness?: 'good' | 'bad' | null;
  /** 当たった相手を押し飛ばした距離（m）。0 か未設定なら飛ばしていない */
  knockback?: number;
  /** カウンター：punish＝スキ（準備中・硬直中・ひるみ中）に当てた、stance＝カウンターの構えで受け流して反撃した */
  /** punish：スキに当てた。stance：カウンターの構えで受け流して反撃。read：近距離の攻撃をよけた・ガードした直後の見切り反撃（DEC-20261215） */
  counter?: 'punish' | 'stance' | 'read' | 'double';
  /** double（カウンターのカウンター）のとき、相手が合わせてきたカウンターの種類 */
  counterBy?: 'stance' | 'read';
  /** stance・read のとき、受け流した（見切った）相手の技の名前。double のときは、自分が最初に出した技（相手がカウンターを合わせた技）の名前 */
  parried?: string;
  /** stance・read のとき、受け流した（見切った）相手の技の id。画面でカウンターを相手の技にかぶせて見せるのに使う（2026-12-15） */
  parriedId?: number;
  /** 当たった相手がひるんだ */
  flinched?: boolean;
  /** 相手の準備中の技を止めた */
  interrupted?: boolean;
  /** 咆哮でひるませた秒数 */
  stunSec?: number;
  /** 咆哮が効かなかった */
  resisted?: boolean;
  /** status：side がかかった状態異常／statusEnd：side が治った／statusAct：side が状態異常で動けなかった・でたらめに動いた */
  status?: StatusKind;
  hp: [number, number];
  maxHp: [number, number];
  distance: Distance;
  text?: string;
}

export interface BattleView {
  /** 位置（m、リング中心が原点）。y は画面の奥（−）〜手前（＋） */
  pos: [[number, number], [number, number]];
  /** 移動中（間合い合わせ・回り込み） */
  moving: [boolean, boolean];
  /** 今の間合い（m） */
  gap: number;
  sta: [number, number];
  maxSta: [number, number];
  /** 今の移動の速さ（m/秒、スタミナ低下を含む）。表示の走り方に使う */
  speed: [number, number];
  /** かかっている状態異常（ダメージ系・行動系の順、かかっていなければ空） */
  status: [StatusKind[], StatusKind[]];
  /** ガードの構えをとっている（表示のガードの構えに使う。2026-12-17 追加） */
  guarding: [boolean, boolean];
}

export interface BattleResult {
  winner: 0 | 1;
  reason: 'KO' | '時間切れ' | '同時KO' | '抽選';
  ko: boolean;
  durationSec: number;
  hp: [number, number];
  maxHp: [number, number];
  hpRatio: [number, number];
}

function goodsStat(g: GoodsDef | null | undefined, key: string): number {
  return g && g.effect.type === 'stat' && g.effect.key === key ? 1 + g.effect.pct / 100 : 1;
}

/** 戦闘実効能力：疲労補正 ceil((100−疲労)/10)/10 と CPU バフ（乗算順は【仮決め】疲労→バフ） */
export function effectiveStats(input: FighterInput): StatTuple8 {
  const cond = Math.ceil((100 - Math.max(0, Math.min(100, input.fatigue))) / 10) / 10;
  const buff = 1 + (input.buff ?? 0);
  const g = input.goods ?? null;
  const mul = [1, goodsStat(g, 'patk'), goodsStat(g, 'satk'), goodsStat(g, 'pdef'), goodsStat(g, 'sdef'), goodsStat(g, 'spd'), goodsStat(g, 'dex'), 1];
  return input.stats.map((s, k) => s * cond * buff * mul[k]!) as StatTuple8;
}

/**
 * 間合いが合っていないか。近距離の技を当てたい側は「最適射程の近く」でないと寄る。
 * 遠距離の技を当てたい側は、近づかれすぎた（NEAR_RANGE 未満）か、遠すぎるときだけ動く（その間は撃てる）【仮決め】
 */
function gapIsOff(gap: number, want: number): boolean {
  if (want >= NEAR_RANGE) return gap < NEAR_RANGE * 0.9 || gap > want * 1.4 + 0.5;
  return Math.abs(gap - want) > 0.35 * want + 0.5;
}

export class BattleEngine {
  readonly sides: [SideState, SideState];
  t = 0;
  distance: Distance;
  private rng: Mulberry32Rng;
  private attrs: AttributeDef[];
  private _result: BattleResult | null = null;

  constructor(a: FighterInput, b: FighterInput, seed: number, attributes: AttributeDef[]) {
    this.rng = new Mulberry32Rng(seed >>> 0 || 1);
    this.attrs = attributes;
    this.sides = [this.makeSide(a, 0), this.makeSide(b, 1)];
    this.sides[0].x = -ARENA_R * 0.5;
    this.sides[1].x = ARENA_R * 0.5;
    this.sides[0].y = (this.rng.nextFloat() - 0.5) * 6;
    this.sides[1].y = (this.rng.nextFloat() - 0.5) * 6;
    this.sides[0].orbit = 1;
    this.sides[1].orbit = this.rng.nextFloat() < 0.5 ? 1 : -1;
    this.distance = 'far';
  }

  private makeSide(input: FighterInput, side: 0 | 1): SideState {
    const eff = effectiveStats(input);
    const g = input.goods ?? null;
    // HP は試合が短すぎないよう2倍【仮決め 2026-12-12：平均40〜70秒程度になるよう調整】
    const maxHp = Math.round((120 + 1.6 * eff[0]) * 2 * goodsStat(g, 'hp'));
    const maxSta = Math.round((60 + 0.4 * eff[7]) * goodsStat(g, 'sta'));
    const ids = input.skillIds.length > 0 ? input.skillIds : [...INITIAL_SKILL_IDS];
    const skills = ids.map((id) => skillById(id)).filter((s): s is SkillDef => !!s);
    const normals = skills.filter((s) => !s.ultimate).slice(0, 4);
    if (normals.length === 0) normals.push(skillById(1)!);
    const learned = skills.find((s) => s.ultimate) ?? null;
    const own = learnableSkills(input.attrId).find((s) => s.ultimate && s.attrId !== null) ?? skillById(9);
    const ultimate = learned ?? (own ? { ...own, power: Math.min(own.power, FALLBACK_ULT_POWER) } : null);
    return {
      input,
      eff,
      maxHp,
      hp: maxHp,
      maxSta,
      sta: maxSta,
      gauge: 0,
      nextActAt: 0.6 + side * 0.35,
      guarding: false,
      pref: eff[1] >= eff[2] ? 'near' : 'far',
      x: 0,
      y: 0,
      moving: false,
      want: 1.5,
      orbit: 1,
      strafe: 0,
      dest: null,
      lastAttackAt: -9,
      normals,
      ultimate,
      cmd: null,
      cmdUntil: 0,
      cmdReadyAt: 0,
      healUsed: false,
      energyUsed: false,
      prep: null,
      recovUntil: 0,
      recovExposed: false,
      stunUntil: 0,
      counterUntil: 0,
      recent: [],
      lastRoarAt: -99,
      dmgSt: null,
      actSt: null,
      actImmuneUntil: 0
    };
  }

  get result(): BattleResult | null {
    return this._result;
  }

  get isOver(): boolean {
    return this._result !== null;
  }

  /** 監督指示（共通クールダウン10秒・暫定）。受け付けたら true */
  command(side: 0 | 1, cmd: BattleCommand): boolean {
    const s = this.sides[side];
    if (this._result || this.t < s.cmdReadyAt) return false;
    s.cmd = cmd;
    s.cmdUntil = this.t + COMMAND_DURATION;
    s.cmdReadyAt = this.t + COMMAND_COOLDOWN;
    if (cmd === 'keepAway') s.pref = 'far';
    if (cmd === 'approach') s.pref = 'near';
    if (cmd === 'keepAway' || cmd === 'approach') {
      s.want = this.wantGap(s);
      s.moving = true;
    }
    return true;
  }

  commandReadyIn(side: 0 | 1): number {
    return Math.max(0, this.sides[side].cmdReadyAt - this.t);
  }

  /** dt 秒進める。発生したイベントを返す */
  step(dt: number): BattleEvent[] {
    const events: BattleEvent[] = [];
    let remain = dt;
    while (remain > 1e-9 && !this._result) {
      const d = Math.min(DT, remain);
      remain -= d;
      this.t = Math.round((this.t + d) * 1000) / 1000;
      for (const side of [0, 1] as const) {
        const s = this.sides[side];
        if (s.cmd && this.t >= s.cmdUntil) {
          s.cmd = null;
          s.pref = s.eff[1] >= s.eff[2] ? 'near' : 'far';
        }
      }
      this.moveTick(d);
      this.statusTick(d, events);
      // 準備（溜め）の終わった技を出す（早い順）
      const ready = ([0, 1] as const).filter((x) => this.sides[x].prep && this.t >= this.sides[x].prep!.at - 1e-9);
      if (ready.length === 2 && this.sides[1].prep!.at < this.sides[0].prep!.at) ready.reverse();
      for (const side of ready) {
        const p = this.sides[side].prep;
        if (!this._result && p) this.execute(side, p.k, events);
      }
      // 行動の早い順（同時なら乱数）
      const order: (0 | 1)[] = this.sides[0].nextActAt === this.sides[1].nextActAt ? (this.rng.nextFloat() < 0.5 ? [0, 1] : [1, 0]) : this.sides[0].nextActAt < this.sides[1].nextActAt ? [0, 1] : [1, 0];
      for (const side of order) {
        if (this._result) break;
        const s = this.sides[side];
        if (this.t >= s.nextActAt) this.act(side, events);
      }
      this.checkEnd();
    }
    return events;
  }

  /** 決着まで一気に計算する（CPU同士の試合・スキップ） */
  runToEnd(): BattleResult {
    while (!this._result) this.step(5);
    return this._result!;
  }

  /** 画面用：位置・移動中か・間合い・スタミナ */
  view(): BattleView {
    const [a, b] = this.sides;
    return {
      pos: [
        [a.x, a.y],
        [b.x, b.y]
      ],
      moving: [a.moving || a.strafe > 0 || a.dest !== null, b.moving || b.strafe > 0 || b.dest !== null],
      gap: this.gap(),
      sta: [a.sta, b.sta],
      maxSta: [a.maxSta, b.maxSta],
      speed: [this.speedOf(a), this.speedOf(b)],
      status: [this.statusOf(a), this.statusOf(b)],
      guarding: [a.guarding, b.guarding]
    };
  }

  /** 今の間合い（m） */
  gap(): number {
    const [a, b] = this.sides;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  private updateDistance(): void {
    this.distance = this.gap() <= NEAR_RANGE + 1e-6 ? 'near' : 'far';
  }

  /** 今いちばん当てたい技（射程を考えない期待ダメージ最大の通常技） */
  private planSkill(s: SideState, o: SideState): SkillDef {
    let best = s.normals[0]!;
    let bestScore = -1;
    for (const k of s.normals) {
      if (k.special) continue;
      if (s.sta < this.staminaCost(s, k) && s.normals.some((x) => s.sta >= this.staminaCost(s, x))) continue;
      let sc = this.baseDamage(s, o, k) * this.elementMult(k, o) * this.hitChance(s, o, k, k.optRange);
      // 作戦：自分の方が速いなら、遠くから撃って近づかせない（賢いほど強く）
      if (k.range === 'far' && this.speedOf(s) > this.speedOf(o) * 1.15) sc *= 1 + 0.9 * this.tactics(s);
      if (sc > bestScore) {
        bestScore = sc;
        best = k;
      }
    }
    return best;
  }

  /** 合わせたい間合い（m）：監督指示 → 必殺技 → 当てたい技の最適射程 */
  private wantGap(s: SideState): number {
    const o = this.sides[s === this.sides[0] ? 1 : 0];
    if (s.cmd === 'approach') return Math.min(...s.normals.map((k) => k.optRange), 1.5);
    if (s.cmd === 'keepAway') return Math.max(7, ...s.normals.filter((k) => k.range === 'far' && !k.special).map((k) => k.optRange));
    if (s.ultimate && s.gauge >= 100) return s.ultimate.optRange;
    return this.planSkill(s, o).optRange;
  }

  private speedOf(s: SideState): number {
    const o = this.sides[s === this.sides[0] ? 1 : 0];
    return pairMoveSpeed(s.eff[5], o.eff[5]) * (s.sta < s.maxSta * LOW_STA_RATIO ? LOW_STA_SPEED : 1) * (s.actSt?.kind === 'bind' ? BIND_SPEED : 1);
  }

  /**
   * 移動中の側を平面上で動かす。相手のまわりを回り込みつつ、合わせたい間合いへ寄る／離れる。
   * 動いたぶんスタミナを減らし、止まっている側は少し回復する。
   */
  private moveTick(d: number): void {
    for (const side of [0, 1] as const) {
      const s = this.sides[side];
      const o = this.sides[(1 - side) as 0 | 1];
      // 溜め・硬直・ひるみ・構えの最中、恐怖・麻痺のあいだは動けない（拘束はとても遅いが動ける）
      if (this.busy(s) || s.actSt?.kind === 'fear' || s.actSt?.kind === 'para') continue;
      if (s.dest) {
        // 位置取り：決めた地点へ跳びのく
        const vx = s.dest[0] - s.x;
        const vy = s.dest[1] - s.y;
        const dist = Math.hypot(vx, vy);
        if (dist < 0.15 || s.sta < 0.5) {
          s.dest = null;
          continue;
        }
        const step = Math.min(dist, this.speedOf(s) * 1.15 * d, s.sta / MOVE_STA_PER_M);
        s.x += (vx / dist) * step;
        s.y += (vy / dist) * step;
        s.sta = Math.max(0, s.sta - step * MOVE_STA_PER_M);
        continue;
      }
      if (!s.moving && s.strafe <= 0) {
        // 技を出した少しあとなら、間合いがずれていれば自分から合わせに動く（相手が寄ってきたら下がる・離れたら詰める）
        const r0 = Math.hypot(s.x - o.x, s.y - o.y);
        // 離れすぎたら詰める。近づかれすぎたら、相手より足が速いときだけ下がる（遅いのに逃げても追いつかれるだけ）
        const canKite = this.speedOf(s) > this.speedOf(o) * 1.1;
        if (!s.guarding && s.sta >= 4 && this.t - s.lastAttackAt > 0.6 && (r0 > s.want || canKite) && gapIsOff(r0, s.want)) {
          s.moving = true;
        } else {
          s.sta = Math.min(s.maxSta, s.sta + IDLE_STA_REGEN * d);
          continue;
        }
      }
      if (s.sta < 0.5) {
        s.moving = false;
        s.strafe = 0;
        continue;
      }
      const dx = s.x - o.x;
      const dy = s.y - o.y;
      const r = Math.max(1e-3, Math.hypot(dx, dy));
      if (s.moving && Math.abs(r - s.want) < 0.25) s.moving = false;
      if (!s.moving && s.strafe <= 0) continue;
      const want = s.moving ? s.want : r;
      // 目標点：相手から見た今の角度を回り込みの向きへ少し回した、合わせたい間合いの位置
      const turn = s.moving ? 0.28 : 0.7;
      let ang = Math.atan2(dy, dx) + s.orbit * turn;
      let tx = o.x + Math.cos(ang) * want;
      let ty = o.y + Math.sin(ang) * want;
      const lim = ARENA_R - EDGE_MARGIN;
      if (Math.hypot(tx, ty) > lim) {
        // リングの端：回り込む向きを変えて、内側へ逃げる
        ang = Math.atan2(dy, dx) - s.orbit * turn;
        const t2x = o.x + Math.cos(ang) * want;
        const t2y = o.y + Math.sin(ang) * want;
        if (Math.hypot(t2x, t2y) < Math.hypot(tx, ty)) {
          s.orbit = s.orbit === 1 ? -1 : 1;
          tx = t2x;
          ty = t2y;
        }
        const rr = Math.hypot(tx, ty);
        if (rr > lim) {
          tx *= lim / rr;
          ty *= lim / rr;
        }
      }
      const vx = tx - s.x;
      const vy = ty - s.y;
      const dist = Math.hypot(vx, vy);
      if (dist < 0.03) {
        s.moving = false;
        s.strafe = 0;
        continue;
      }
      // ダッシュ（正本 §4「歩行・走行・ダッシュ」）：相手がひるみ・恐怖・拘束・しびれで止まっている間は、一気に詰める（DEC-20261213-18）
      const dash = s.moving && s.want < r && (this.t < o.stunUntil || o.actSt?.kind === 'fear' || o.actSt?.kind === 'para') ? DASH_MULT : 1;
      // 突進：遅い側が詰めるときは、相手の速さの一定割合までは踏み込める（DEC-20261213-18）
      const base = s.want < r ? Math.max(this.speedOf(s), this.speedOf(o) * CHARGE_FLOOR) : this.speedOf(s);
      const step = Math.min(dist, base * dash * d, s.sta / MOVE_STA_PER_M);
      let nx = s.x + (vx / dist) * step;
      let ny = s.y + (vy / dist) * step;
      // 相手に重ならない
      const gx = nx - o.x;
      const gy = ny - o.y;
      const g = Math.hypot(gx, gy);
      if (g < MIN_GAP) {
        nx = o.x + (gx / Math.max(1e-3, g)) * MIN_GAP;
        ny = o.y + (gy / Math.max(1e-3, g)) * MIN_GAP;
      }
      const moved = Math.hypot(nx - s.x, ny - s.y);
      if (moved < 1e-4) {
        s.moving = false;
        s.strafe = 0;
        continue;
      }
      s.x = nx;
      s.y = ny;
      s.sta = Math.max(0, s.sta - moved * MOVE_STA_PER_M);
      if (!s.moving) s.strafe -= moved;
    }
    this.updateDistance();
  }

  private snapshot(): { hp: [number, number]; maxHp: [number, number] } {
    return { hp: [this.sides[0].hp, this.sides[1].hp], maxHp: [this.sides[0].maxHp, this.sides[1].maxHp] };
  }

  private interval(s: SideState): number {
    // 行動間隔：テンポを上げるため短め（素早さ0で1.8秒、素早さ600以上で1.0秒）【仮決め v2.3】
    let iv = 1.8 - Math.min(0.8, s.eff[5] / 750);
    if (s.cmd === 'attack') iv *= 0.85;
    return iv * (0.9 + this.rng.nextFloat() * 0.2);
  }

  private act(side: 0 | 1, events: BattleEvent[]): void {
    const s = this.sides[side];
    const o = this.sides[(1 - side) as 0 | 1];
    s.guarding = false;
    const base = this.snapshot();

    // 回復グッズ（1試合1回）
    const g = s.input.goods;
    if (g?.effect.type === 'heal' && !s.healUsed && s.hp / s.maxHp <= g.effect.hpBelow) {
      s.healUsed = true;
      s.hp = Math.min(s.maxHp, s.hp + Math.round(s.maxHp * g.effect.healPct));
      events.push({ t: this.t, side, type: 'heal', ...this.snapshot(), distance: this.distance, text: `${g.name} 発動！` });
    }
    if (g?.effect.type === 'energy' && !s.energyUsed && s.sta / s.maxSta <= g.effect.staBelow) {
      s.energyUsed = true;
      s.sta = Math.min(s.maxSta, s.sta + Math.round(s.maxSta * g.effect.healPct));
      events.push({ t: this.t, side, type: 'energy', ...this.snapshot(), distance: this.distance, text: `${g.name} 発動！` });
    }

    if (s.prep) return;
    if (this.busy(s)) {
      s.nextActAt = Math.max(s.stunUntil, s.counterUntil, s.recovUntil) + 0.01;
      return;
    }
    // 状態異常：恐怖・麻痺は何もできない（動けず、技も出せない）
    if (s.actSt?.kind === 'fear' || s.actSt?.kind === 'para') {
      s.nextActAt = this.t + 0.4;
      return;
    }
    if (s.dest) {
      s.nextActAt = this.t + 0.3;
      return;
    }
    const gap = this.gap();
    // 必殺技（届く間合いなら撃つ。届かなければ寄る）
    if (s.ultimate && s.gauge >= 100) {
      if (gap <= s.ultimate.maxRange) {
        this.begin(side, s.ultimate, events);
        return;
      }
      if (s.sta >= 1) {
        if (!s.moving) events.push({ t: this.t, side, type: 'move', ...base, distance: this.distance, text: '必殺の間合いへ！' });
        s.want = s.ultimate.optRange;
        s.moving = true;
        s.nextActAt = this.t + 0.4;
        return;
      }
    }

    // 射程内で、スタミナが足りる技
    const usable = s.normals.filter((k) => gap <= k.maxRange && s.sta >= this.staminaCost(s, k));
    const plan = this.planSkill(s, o);
    const want = this.wantGap(s);
    const off = gapIsOff(gap, want);
    s.want = want;
    if (s.moving) {
      // 移動中：当てたい技の間合いに入ったら止まって攻撃。ほかの技が届けばたまに攻撃
      const planReady = usable.includes(plan) && !off;
      // 下がりながらでも、届く技があればときどき振り向いて撃つ
      const backing = want > gap;
      if (!(planReady && this.rng.nextFloat() < 0.8) && !(usable.length > 0 && this.rng.nextFloat() < (backing ? 0.4 : 0.12))) {
        s.want = want;
        s.nextActAt = this.t + 0.35;
        return;
      }
      s.moving = false;
      s.strafe = 0;
    }
    // 作戦：足の遅い子は、速い相手を咆哮で足止めしてから詰める（賢いほどよく使う）DEC-20261213-18
    const roarK = usable.find((k) => k.special === 'roar');
    const roarReach = this.planSkill(s, o).maxRange + 0.5 + this.speedOf(s) * DASH_MULT * 1.8;
    if (roarK && s.cmd !== 'keepAway' && gap <= roarReach && this.speedOf(o) > this.speedOf(s) * 1.15 && this.t >= o.stunUntil && this.t - s.lastRoarAt >= ROAR_COOLDOWN && !this.exposed(o) && this.rng.nextFloat() < 0.2 + 0.7 * this.tactics(s)) {
      this.begin(side, roarK, events);
      return;
    }
    const cmdMove = s.cmd === 'keepAway' || s.cmd === 'approach';
    // 近づかれすぎた遠距離型は、撃てる技があれば半々で「下がる」か「その場で撃つ」
    const retreat = want > gap;
    const faster = this.speedOf(s) > this.speedOf(o) * 1.1;
    const wantMove = off && s.sta >= 4 && (cmdMove || !usable.some((k) => !k.special) || this.rng.nextFloat() < (retreat ? (faster ? 0.8 : 0.3) : 0.6));
    if (wantMove) {
      s.want = want;
      s.moving = true;
      s.strafe = 0;
      events.push({ t: this.t, side, type: 'move', ...base, distance: this.distance, text: want < gap ? '接近！' : '距離を取る' });
      s.nextActAt = this.t + 0.35;
      return;
    }

    // ガード
    // 相手の方が速いときは、守ってスキを待つことが少し増える（ガードされた相手は硬直中にカウンターを受ける）
    const foeFaster = this.speedOf(o) > this.speedOf(s) * 1.15;
    const guardProb = s.cmd === 'defend' ? 0.5 : s.cmd === 'attack' ? 0 : this.exposed(o) ? 0 : foeFaster ? 0.2 : 0.12;
    if (this.rng.nextFloat() < guardProb && s.sta >= 8) {
      s.guarding = true;
      events.push({ t: this.t, side, type: 'guardStance', ...base, distance: this.distance });
      s.nextActAt = this.t + this.interval(s) * 0.8;
      return;
    }

    // 腕の低いトレーナーの子は、ときどきぼんやりして行動をむだにする
    if (this.rng.nextFloat() < IDLE_WASTE * (1 - this.tactics(s)) * (1 - this.tactics(s))) {
      s.strafe = 0.8 + this.rng.nextFloat() * 1.5;
      events.push({ t: this.t, side, type: 'move', ...base, distance: this.distance, text: 'きょろきょろ' });
      s.nextActAt = this.t + 0.8;
      return;
    }

    // 届く技がない・スタミナ不足なら静止して回復（静止待機のみ回復：09 §2.1）
    if (usable.length === 0) {
      s.sta = Math.min(s.maxSta, s.sta + 18 + s.eff[7] * 0.02);
      events.push({ t: this.t, side, type: 'rest', ...base, distance: this.distance, text: 'ひと休み' });
      s.nextActAt = this.t + 1.2;
      return;
    }

    const best = this.chooseSkill(s, o, usable, gap);
    if (!best) {
      if (this.t < o.counterUntil || s.sta < 4) {
        // 相手がカウンターの構え（またはスタミナ不足）：近距離技は出さずに、まわりを回って様子を見る
        s.strafe = 1 + this.rng.nextFloat() * 1.5;
        events.push({ t: this.t, side, type: 'move', ...base, distance: this.distance, text: '様子を見る' });
      } else {
        // 使える技が無い（咆哮は待ち時間中など）：当てたい技の間合いへ寄る
        s.want = this.planSkill(s, o).optRange;
        s.moving = true;
        events.push({ t: this.t, side, type: 'move', ...base, distance: this.distance, text: '接近！' });
      }
      s.nextActAt = this.t + 0.5;
      return;
    }
    this.begin(side, best, events);
  }

  /**
   * 使う技を選ぶ【仮決め 2026-12-13】。期待ダメージに揺らぎを掛け、直前に使った技は評価を下げる（同じ技ばかりにしない）。
   * 相手がスキを見せていて、溜めが間に合う技は高く評価する（スキ狙い）。相手の方が速いときは硬直の短い技を少し好む。
   * 咆哮：相手の方が速いとき・相手が技を溜めているときに高く評価。カウンターの構え：相手の方が速く、近距離技を持つとき。
   * 相手がカウンターの構えを見せたら、器用さに応じて読んで近距離技を控える（控えた結果、技が無ければ null）。
   */
  /** 戦い方の賢さ 0〜1 */
  private tactics(s: SideState): number {
    return Math.max(0, Math.min(1, s.input.tactics ?? DEFAULT_TACTICS));
  }

  private chooseSkill(s: SideState, o: SideState, usable: SkillDef[], gap: number): SkillDef | null {
    const T = this.tactics(s);
    // 腕の低いトレーナーの子は、ときどき技をでたらめに選ぶ（賢さ0で半分、1でなし）
    if (this.rng.nextFloat() < (1 - T) * 0.5) {
      const pick = usable.filter((k) => !(k.special === 'counter' && this.t < o.counterUntil));
      if (pick.length > 0) return pick[this.rng.nextInt(0, pick.length - 1)]!;
    }
    const foeFaster = this.speedOf(o) > this.speedOf(s) * 1.15;
    const iAmFaster = this.speedOf(s) > this.speedOf(o) * 1.15;
    const openFor = this.exposed(o) ? this.exposedUntil(o) - this.t : 0;
    const counterable = (k: SkillDef) => k.range === 'near' || k.fx === 'ultRush';
    let pool = usable;
    if (this.t < o.counterUntil && this.rng.nextFloat() < STANCE_READ * (0.45 + (s.eff[6] / (s.eff[6] + 600)) * 0.4) * (0.4 + 0.6 * T)) {
      pool = usable.filter((k) => !counterable(k) && k.special !== 'counter');
      if (pool.length === 0) return null;
    }
    const repeat = (k: SkillDef) => (s.recent[0] === k.id ? REPEAT_PENALTY[0] : s.recent[1] === k.id ? REPEAT_PENALTY[1] : 1);
    // 揺らぎ：賢いほど小さい（賢さ1で ±15％、0で ±55％）
    const jw = 0.15 + 0.4 * (1 - T);
    const jitter = () => 1 - jw + this.rng.nextFloat() * jw * 2;
    let best: SkillDef | null = null;
    let bestScore = -1;
    let bestDmg = 0;
    for (const k of pool) {
      if (k.special) continue;
      let sc = this.expectedDamage(s, o, k, gap) * jitter() * repeat(k);
      if (openFor > k.prep) sc *= 1 + (PUNISH_MULT - 1) * (0.5 + T);
      // 速い側はスキの小さい技で当てて離れる（遅い側に硬直を狙われないように）。遠距離技を多めに使う
      else if (iAmFaster) sc *= (1 - 0.45 * T * Math.min(1, k.recov / 1.1)) * (k.range === 'far' ? 1 + 0.8 * T : 1);
      bestDmg = Math.max(bestDmg, sc);
      if (sc > bestScore) {
        bestScore = sc;
        best = k;
      }
    }
    const base = bestDmg > 0 ? bestDmg : 10;
    const foeNear = o.normals.some((k) => counterable(k) && !k.special);
    for (const k of pool) {
      let sc = 0;
      if (k.special === 'roar') {
        if (this.t < o.stunUntil || this.t - s.lastRoarAt < ROAR_COOLDOWN || openFor > 0.4) continue;
        // ひるませたらすぐ殴れる間合い（当てたい技の射程＋0.5m）か、相手が技を溜めているときに使う
        // 相手の方が速いとき、賢い子はひるませてからダッシュで詰める前提で、遠めからでも使う
        const reach = this.planSkill(s, o).maxRange + 0.5 + (foeFaster ? this.speedOf(s) * DASH_MULT * 1.6 * T : 0);
        if (gap > reach && !o.prep) continue;
        sc = base * (foeFaster ? 0.8 + 1.2 * T : 0.3) * jitter() * repeat(k);
        if (o.prep && o.prep.at - this.t > k.prep) sc *= 1.6;
      } else if (k.special === 'counter') {
        if (openFor > 0 || !foeNear || gap > k.maxRange + 1) continue;
        const dx = Math.max(0, s.eff[6]) / (Math.max(0, s.eff[6]) + 600);
        sc = base * STANCE_PICK * (STANCE_DEX_BASE + STANCE_DEX_GAIN * dx) * (foeFaster ? 0.7 + 0.9 * T : 0.7) * jitter() * (s.recent.includes(k.id) ? 0.4 : 1);
      } else continue;
      if (sc > bestScore) {
        bestScore = sc;
        best = k;
      }
    }
    return best;
  }

  /** 溜め・硬直・ひるみ・カウンターの構えの最中（その場から動けない） */
  private busy(s: SideState): boolean {
    return s.prep !== null || this.t < s.recovUntil || this.t < s.stunUntil || this.t < s.counterUntil;
  }

  /** スキを見せている（準備中・硬直中・ひるみ中）：当てるとカウンター。回避の素早さ補正もなし（正本 §4） */
  private exposed(o: SideState): boolean {
    if (o.actSt?.kind === 'fear' || o.actSt?.kind === 'para') return true;
    return (o.prep !== null && o.prep.k.prep >= PREP_EXPOSED) || (o.recovExposed && this.t < o.recovUntil) || this.t < o.stunUntil;
  }

  private exposedUntil(o: SideState): number {
    if (!this.exposed(o)) return this.t;
    if (o.actSt?.kind === 'fear' || o.actSt?.kind === 'para') return Math.max(o.actSt.nextRoll, o.stunUntil);
    return o.prep ? o.prep.at : Math.max(o.recovExposed ? o.recovUntil : 0, o.stunUntil);
  }

  /** ひるみにくさ 0〜0.85【仮決め：正本 §4「重量・精神力等による耐性」。重さの代わりに体格（HP＋物理防御）】 */
  private flinchResist(o: SideState): number {
    const body = o.eff[4] + 0.5 * (o.eff[0] + o.eff[3]);
    let r = body / (body + 800);
    if (o.input.speciesId === '06') r += GOLEM_FLINCH_RESIST;
    if (o.input.goods?.id === 'stabilizer') r += 0.05;
    return Math.min(0.85, r);
  }

  /** ひるませる：溜めていた技は止まり、構えも解け、その場で止まる */
  private stun(o: SideState, sec: number): boolean {
    const interrupted = o.prep !== null;
    if (o.prep?.k.ultimate) o.gauge = Math.max(o.gauge, 70);
    o.prep = null;
    o.stunUntil = Math.max(o.stunUntil, this.t + sec);
    o.counterUntil = 0;
    o.guarding = false;
    o.moving = false;
    o.strafe = 0;
    o.dest = null;
    o.nextActAt = Math.max(o.nextActAt, o.stunUntil + 0.05);
    return interrupted;
  }

  /** 技を始める：スタミナを払い、溜めのある技は準備に入る（カウンターは構える） */
  private begin(side: 0 | 1, k: SkillDef, events: BattleEvent[]): void {
    const s = this.sides[side];
    s.moving = false;
    s.strafe = 0;
    s.dest = null;
    s.guarding = false;
    s.sta = Math.max(0, s.sta - this.staminaCost(s, k));
    if (k.ultimate) s.gauge = 0;
    s.recent = [k.id, ...s.recent].slice(0, 3);
    if (k.special === 'counter') {
      s.counterUntil = this.t + STANCE_SEC;
      s.lastAttackAt = this.t;
      s.nextActAt = s.counterUntil + 0.05;
      events.push({ t: this.t, side, type: 'counterStance', skillName: k.name, skillId: k.id, ...this.snapshot(), distance: this.distance, text: 'カウンターの構え' });
      return;
    }
    if (k.prep < 0.05) {
      this.execute(side, k, events);
      return;
    }
    s.prep = { k, at: Math.round((this.t + k.prep) * 1000) / 1000 };
    s.nextActAt = s.prep.at;
    if (k.prep >= 0.5 && !k.ultimate) events.push({ t: this.t, side, type: 'prep', skillName: k.name, skillId: k.id, ...this.snapshot(), distance: this.distance, text: '溜め…' });
  }

  /** 準備の終わった技を出す。出したあとは硬直（スキ）。相手はそのスキを狙って動く */
  private execute(side: 0 | 1, k: SkillDef, events: BattleEvent[]): void {
    const s = this.sides[side];
    const o = this.sides[(1 - side) as 0 | 1];
    s.prep = null;
    s.lastAttackAt = this.t;
    s.recovUntil = this.t + k.recov;
    s.recovExposed = k.recov >= RECOV_EXPOSED;
    s.nextActAt = Math.max(this.t + k.recov + 0.15, this.t + this.interval(s) - k.prep) + (k.ultimate ? 0.5 : 0);
    const gap = this.gap();
    const stance = skillById(8)!;
    if (gap > k.maxRange + 1e-6) {
      // 溜めている間に、相手が射程の外へ逃げた
      events.push({ t: this.t, side, type: 'dodge', skillName: k.name, skillId: k.id, gap, ...this.snapshot(), distance: this.distance, text: '届かない' });
    } else if (k.special === 'roar') {
      this.roar(side, k, events);
    } else if (this.t < o.counterUntil && (k.range === 'near' || k.fx === 'ultRush') && gap <= stance.maxRange) {
      this.stanceCounter((1 - side) as 0 | 1, k, events);
    } else {
      this.attack(side, k, events);
      if (!k.ultimate) this.hitAndAway(side, gap);
    }
    this.react((1 - side) as 0 | 1);
  }

  /** スキ狙い：相手の硬直・ひるみが続くうちに間に合うなら、器用さに応じた反応の速さで次の行動を前倒しする */
  private react(side: 0 | 1): void {
    const r = this.sides[side];
    const f = this.sides[(1 - side) as 0 | 1];
    if (this._result || this.busy(r) || r.dest) return;
    // 賢いほどスキを見逃さない（賢さ0で3割、1で必ず）
    if (!(this.rng.nextFloat() < 0.3 + 0.7 * this.tactics(r))) return;
    const open = this.exposedUntil(f) - this.t;
    if (open < 0.3) return;
    const delay = 0.12 + 0.3 * (300 / (Math.max(0, r.eff[6]) + 300));
    if (delay >= open) return;
    r.nextActAt = Math.min(r.nextActAt, this.t + delay);
  }

  /** 咆哮：届く範囲の相手をひるませる（精神力・体格で耐える）。ひるんだ相手は止まり、溜めていた技も止まる */
  private roar(side: 0 | 1, k: SkillDef, events: BattleEvent[]): void {
    const s = this.sides[side];
    const o = this.sides[(1 - side) as 0 | 1];
    const gap = this.gap();
    s.lastRoarAt = this.t;
    let p = 0.95 - this.flinchResist(o) * 0.4;
    if (s.input.goods?.id === 'impact_ring') p += 0.05;
    p = Math.max(0.3, Math.min(0.95, p));
    if (!(this.rng.nextFloat() < p)) {
      events.push({ t: this.t, side, type: 'roar', skillName: k.name, skillId: k.id, gap, resisted: true, ...this.snapshot(), distance: this.distance, text: 'ひるまない！' });
      return;
    }
    const sec = Math.round(Math.max(1.4, Math.min(3.0, 2.0 + (s.eff[0] + s.eff[1] - 2 * o.eff[4]) / 1000)) * 10) / 10;
    const interrupted = this.stun(o, sec);
    s.nextActAt = Math.min(s.nextActAt, this.t + k.recov + 0.1);
    events.push({ t: this.t, side, type: 'roar', skillName: k.name, skillId: k.id, gap, stunSec: sec, interrupted, ...this.snapshot(), distance: this.distance, text: interrupted ? '技が止まった！' : 'ひるんだ！' });
  }

  /**
   * カウンターの構えで受け流して反撃する。相手の技は当たらず、こちらの「カウンター」（威力60）が
   * 倍率 STANCE_MULT ＋ 相手の技の威力÷200 で当たる（相手の勢いを返す）。会心率＋20ポイント。相手は少しひるむ。
   */
  private stanceCounter(cSide: 0 | 1, parried: SkillDef, events: BattleEvent[]): void {
    if (this.doubleCounter((1 - cSide) as 0 | 1, parried, 'stance', events)) return;
    const c = this.sides[cSide];
    const a = this.sides[(1 - cSide) as 0 | 1];
    const ck = skillById(8)!;
    c.counterUntil = 0;
    c.recovUntil = this.t + ck.recov;
    c.recovExposed = false;
    c.lastAttackAt = this.t;
    c.nextActAt = Math.max(c.nextActAt, c.recovUntil + 0.2);
    const g = c.input.goods;
    const critRate = 0.05 + PUNISH_CRIT + (g?.effect.type === 'crit' ? g.effect.add : 0) + (g?.id === 'counter_ring' ? 0.05 : 0);
    const crit = this.rng.nextFloat() < critRate;
    const gap = this.gap();
    const dmg = this.baseDamage(c, a, ck) * (STANCE_MULT + parried.power / 200) * (0.9 + this.rng.nextFloat() * 0.2) * (crit ? 1.5 : 1);
    const dealt = Math.max(1, Math.round(dmg));
    a.hp = Math.max(0, a.hp - dealt);
    const knockback = this.applyKnockback(c, a, ck, dealt, false, crit);
    this.stun(a, 0.6);
    this.addGauge(c, a, dealt, false);
    events.push({ t: this.t, side: cSide, type: 'attack', skillName: ck.name, skillId: ck.id, gap, damage: dealt, crit, guarded: false, guardBreak: false, effectiveness: null, knockback, counter: 'stance', parried: parried.name, parriedId: parried.id, ...this.snapshot(), distance: this.distance });
  }

  private addGauge(s: SideState, o: SideState, dealt: number, ultimate: boolean): void {
    const gaugeMul = (x: SideState) => {
      const gg = x.input.goods;
      return (1 + (gg?.effect.type === 'gauge' ? gg.effect.pct / 100 : 0)) * (x.cmd === 'ultimate' ? 1.3 : 1);
    };
    if (!ultimate) s.gauge = Math.min(100, s.gauge + (dealt / o.maxHp) * 100 * GAUGE_DEALT * gaugeMul(s));
    o.gauge = Math.min(100, o.gauge + (dealt / o.maxHp) * 100 * GAUGE_TAKEN * gaugeMul(o));
  }

  /** 攻撃のあと、スタミナに余裕があれば位置を取り直す（ヒット＆アウェイ：相手のまわりを大きく回って離れる。硬直が解けてから動く）【仮決め】 */
  private hitAndAway(side: 0 | 1, gap: number): void {
    const s = this.sides[side];
    const o = this.sides[(1 - side) as 0 | 1];
    // 速い側は賢いほどヒット＆アウェイ（当てたら離れる）を多くする
    const away = this.speedOf(s) > this.speedOf(o) * 1.15 ? 0.3 + 0.5 * this.tactics(s) : 0.4;
    if (s.sta > s.maxSta * 0.55 && this.rng.nextFloat() < away) {
      const turn = 0.7 + this.rng.nextFloat() * 1.0;
      const r = Math.max(gap, s.want) + 1.5 + this.rng.nextFloat() * 3;
      const base0 = Math.atan2(s.y - o.y, s.x - o.x);
      // 回る向きは、リングの中央に近くなる方（端に追い込まれにくくする）
      const cand = ([1, -1] as const).map((dir) => {
        const ang = base0 + dir * turn;
        return { dir, x: o.x + Math.cos(ang) * r, y: o.y + Math.sin(ang) * r };
      });
      const [c0, c1] = cand as [(typeof cand)[number], (typeof cand)[number]];
      const pick = Math.hypot(c0.x, c0.y) <= Math.hypot(c1.x, c1.y) ? c0 : c1;
      s.orbit = pick.dir;
      let dx = pick.x;
      let dy = pick.y;
      const lim = ARENA_R - EDGE_MARGIN - 0.2;
      const rr = Math.hypot(dx, dy);
      if (rr > lim) {
        dx *= lim / rr;
        dy *= lim / rr;
      }
      s.dest = [dx, dy];
    } else if (s.sta > s.maxSta * 0.3 && this.rng.nextFloat() < 0.4) {
      s.strafe = 1.2 + this.rng.nextFloat() * 2.2;
    }
  }

  private staminaCost(s: SideState, k: SkillDef): number {
    const g = s.input.goods;
    const m = g?.effect.type === 'staminaCost' ? 1 + g.effect.pct / 100 : 1;
    return k.stamina * m;
  }

  private elementMult(k: SkillDef, defender: SideState): number {
    if (k.attrId === null) return 1;
    const atk = this.attrs.find((a) => a.numId === k.attrId);
    const def = this.attrs.find((a) => a.numId === defender.input.attrId);
    if (!atk || !def) return 1;
    if (atk.strongAgainst.includes(def.id)) return ADV;
    if (def.strongAgainst.includes(atk.id)) return DISADV;
    return 1;
  }

  private baseDamage(s: SideState, o: SideState, k: SkillDef): number {
    const A = k.kind === 'phys' ? s.eff[1] : s.eff[2];
    const B0 = k.kind === 'phys' ? o.eff[3] : o.eff[4];
    // 種族の必殺技「つらぬく」：相手の防御の一部を無視する（2026-12-20）
    const B = k.speciesFx?.type === 'pierce' ? B0 * (1 - k.speciesFx.value) : B0;
    const burn = k.kind === 'phys' && s.dmgSt?.kind === 'burn' ? BURN_PHYS : 1;
    return k.power * (Math.max(1, A) / A0) * ((2 * K) / (Math.max(0, B) + K)) * burn;
  }

  /** 命中率。gap は間合い（m）：最適射程から離れるほど下がる【仮決め：最大 −0.3】 */
  private hitChance(s: SideState, o: SideState, k: SkillDef, gap: number): number {
    const dex = s.eff[6];
    const spd = o.guarding || this.exposed(o) || this.t < o.counterUntil ? 0 : o.eff[5] * (o.actSt?.kind === 'bind' ? BIND_SPEED : 1);
    const g = s.input.goods;
    let p = 0.8 + k.accuracy + ((dex - spd) / (dex + spd + 100)) * 0.3;
    p -= Math.min(0.3, (Math.abs(gap - k.optRange) / Math.max(1, k.maxRange)) * 0.45);
    // 種族の必殺技「ほぼ必ず当たる」（2026-12-20）
    if (k.speciesFx?.type === 'sure') p = 0.98;
    if (g?.effect.type === 'acc') p += g.effect.add;
    // 混乱していると、狙いが定まらず命中率が3分の1（DEC-20261213-19）。拘束されていると20分の1（DEC-20261218-01）
    return Math.max(0.35, Math.min(0.98, p)) * (s.actSt?.kind === 'conf' ? CONF_HIT : s.actSt?.kind === 'bind' ? BIND_HIT : 1);
  }

  private expectedDamage(s: SideState, o: SideState, k: SkillDef, gap: number): number {
    return this.baseDamage(s, o, k) * this.elementMult(k, o) * this.hitChance(s, o, k, gap);
  }

  private attack(side: 0 | 1, k: SkillDef, events: BattleEvent[]): void {
    const s = this.sides[side];
    const o = this.sides[(1 - side) as 0 | 1];
    const punish = this.exposed(o);
    const type: BattleEventType = k.ultimate ? 'ultimate' : 'attack';
    const gap = this.gap();
    if (!(this.rng.nextFloat() < this.hitChance(s, o, k, gap))) {
      events.push({ t: this.t, side, type: 'miss', skillName: k.name, skillId: k.id, gap, ...this.snapshot(), distance: this.distance, text: s.actSt?.kind === 'conf' ? 'こんらんして外れた' : undefined });
      this.readCounter((1 - side) as 0 | 1, k, events);
      return;
    }
    const em = this.elementMult(k, o);
    const g = s.input.goods;
    const critRate = 0.05 + (g?.effect.type === 'crit' ? g.effect.add : 0) + (k.ultimate ? 0.05 : 0) + (punish ? PUNISH_CRIT + (g?.id === 'counter_ring' ? 0.05 : 0) : 0);
    const crit = this.rng.nextFloat() < critRate || k.speciesFx?.type === 'crit';
    let dmg = this.baseDamage(s, o, k) * em * (0.9 + this.rng.nextFloat() * 0.2) * (crit ? 1.5 : 1) * (punish ? PUNISH_MULT : 1);
    // 遅い側が飛び道具に身を固めて前進している間は受けるダメージを減らす（DEC-20261213-18）
    if (o.moving && o.want < gap && k.maxRange >= 4 && this.speedOf(o) * 1.15 < this.speedOf(s)) dmg *= ADVANCE_GUARD;
    let guarded = false;
    let guardBreak = false;
    if (o.guarding) {
      if (o.sta >= 8) {
        const og = o.input.goods;
        const red = 0.5 + (og?.effect.type === 'guard' ? og.effect.add : 0);
        dmg *= 1 - red;
        o.sta -= 8;
        guarded = true;
      } else {
        guardBreak = true;
        o.nextActAt = Math.max(o.nextActAt, this.t + 1.0);
      }
      o.guarding = false;
    }
    const dealt = Math.max(1, Math.round(dmg));
    o.hp = Math.max(0, o.hp - dealt);
    const knockback = this.applyKnockback(s, o, k, dealt, guarded, crit);
    this.addGauge(s, o, dealt, k.ultimate);
    // ひるみ（正本 §4：ノックバックとは別に判定し、ひるむと準備中の技が止まる）【仮決め】
    let flinched = false;
    let interrupted = false;
    if (!guarded && k.flinch > 0) {
      let p = (k.flinch / 100) * 0.6 * (1 - this.flinchResist(o)) * (o.prep ? 1.5 : 1);
      if (g?.id === 'impact_ring') p += 0.05;
      if (this.rng.nextFloat() < p) {
        flinched = true;
        interrupted = this.stun(o, (0.3 + k.flinch / 250) * (1 - FLINCH_SPIRIT * (o.eff[4] / (o.eff[4] + 600))));
      }
    }
    // 状態異常の追加効果（技の属性・種族の特性）。ガードされたら付かない
    const inflicted: BattleEvent[] = [];
    if (!guarded && o.hp > 0) {
      if (k.status) this.inflict(side, k.status.kind, k.status.chance, inflicted);
      if (k.status2) this.inflict(side, k.status2.kind, k.status2.chance, inflicted);
      const sp = SPECIES_STATUS[s.input.speciesId];
      if (sp && k.kind === 'phys' && (k.range === 'near' || k.fx === 'ultRush')) this.inflict(side, sp, SPECIES_STATUS_CHANCE, inflicted);
    }
    events.push({
      t: this.t,
      side,
      type,
      skillName: k.name,
      skillId: k.id,
      gap,
      damage: dealt,
      crit,
      guarded,
      guardBreak,
      effectiveness: em > 1 ? 'good' : em < 1 ? 'bad' : null,
      knockback,
      ...(punish ? { counter: 'punish' as const } : {}),
      ...(flinched ? { flinched } : {}),
      ...(interrupted ? { interrupted } : {}),
      ...this.snapshot(),
      distance: this.distance
    });
    events.push(...inflicted);
    this.speciesAfterHit(side, k, dealt, guarded, events);
    if (guarded) this.readCounter((1 - side) as 0 | 1, k, events);
  }

  /** 種族の必殺技の、当たったあとの働き（回復・スタミナ・ゲージ）（2026-12-20） */
  private speciesAfterHit(side: 0 | 1, k: SkillDef, dealt: number, guarded: boolean, events: BattleEvent[]): void {
    const fx = k.speciesFx;
    if (!fx) return;
    const s = this.sides[side];
    const o = this.sides[(1 - side) as 0 | 1];
    if (fx.type === 'drain' || fx.type === 'heal') {
      if (s.hp <= 0) return;
      const add = Math.round(fx.type === 'drain' ? dealt * fx.value : s.maxHp * fx.value);
      if (add <= 0 || s.hp >= s.maxHp) return;
      s.hp = Math.min(s.maxHp, s.hp + add);
      events.push({ t: this.t, side, type: 'heal', ...this.snapshot(), distance: this.distance, text: `${k.name}でHP回復！` });
    } else if (fx.type === 'staUp') {
      s.sta = Math.min(s.maxSta, s.sta + fx.value);
    } else if (!guarded && fx.type === 'staBreak') {
      o.sta = Math.max(0, o.sta - fx.value);
    } else if (!guarded && fx.type === 'gaugeBreak') {
      o.gauge = Math.max(0, o.gauge - fx.value);
    }
  }

  /**
   * カウンターのカウンター（DOUBLE_*）：技を出した側（aSide）が、合わせてきた相手のカウンターをかわして返す。返したら true。
   * 相手のカウンターは空振りで硬直し、こちらのカウンター（威力60×DOUBLE_MULT）が当たる。相手は少し長くひるむ
   */
  private doubleCounter(aSide: 0 | 1, first: SkillDef, by: 'stance' | 'read', events: BattleEvent[]): boolean {
    const a = this.sides[aSide];
    const c = this.sides[(1 - aSide) as 0 | 1];
    if (this._result || a.hp <= 0 || c.hp <= 0 || a.eff[6] < DOUBLE_DEX) return false;
    const st = a.actSt?.kind;
    if (st === 'fear' || st === 'bind' || st === 'para' || st === 'conf') return false;
    const p = DOUBLE_P + DOUBLE_SPD * Math.max(0, Math.min(1, (a.eff[5] - c.eff[5]) / 500));
    if (!(this.rng.nextFloat() < p)) return false;
    const ck = skillById(8)!;
    c.counterUntil = 0;
    c.guarding = false;
    c.lastAttackAt = this.t;
    c.recovUntil = this.t + ck.recov;
    c.recovExposed = false;
    c.nextActAt = Math.max(c.nextActAt, c.recovUntil + 0.2);
    a.recovUntil = this.t + ck.recov;
    a.recovExposed = false;
    a.lastAttackAt = this.t;
    a.nextActAt = Math.max(a.nextActAt, a.recovUntil + 0.2);
    const g = a.input.goods;
    const critRate = 0.05 + PUNISH_CRIT + (g?.effect.type === 'crit' ? g.effect.add : 0) + (g?.id === 'counter_ring' ? 0.05 : 0);
    const crit = this.rng.nextFloat() < critRate;
    const gap = this.gap();
    const dmg = this.baseDamage(a, c, ck) * DOUBLE_MULT * (0.9 + this.rng.nextFloat() * 0.2) * (crit ? 1.5 : 1);
    const dealt = Math.max(1, Math.round(dmg));
    c.hp = Math.max(0, c.hp - dealt);
    const knockback = this.applyKnockback(a, c, ck, dealt, false, crit);
    this.stun(c, 0.8);
    this.addGauge(a, c, dealt, false);
    events.push({ t: this.t, side: aSide, type: 'attack', skillName: ck.name, skillId: ck.id, gap, damage: dealt, crit, guarded: false, guardBreak: false, effectiveness: null, knockback, counter: 'double', counterBy: by, parried: first.name, parriedId: first.id, ...this.snapshot(), distance: this.distance });
    return true;
  }

  /** 見切りカウンター：近距離の技をよけた・ガードした側が、その場で反撃する（READ_P） */
  private readCounter(cSide: 0 | 1, parried: SkillDef, events: BattleEvent[]): void {
    const c = this.sides[cSide];
    const a = this.sides[(1 - cSide) as 0 | 1];
    if (this._result || c.hp <= 0 || a.hp <= 0) return;
    if (parried.ultimate || !(parried.range === 'near' || parried.fx === 'ultRush')) return;
    if (c.prep || this.t < c.stunUntil || this.t < c.recovUntil || c.sta < 4) return;
    const st = c.actSt?.kind;
    if (st === 'fear' || st === 'bind' || st === 'para' || st === 'conf') return;
    const ck = skillById(8)!;
    if (this.gap() > ck.maxRange + 0.4) return;
    const dex = Math.max(0, c.eff[6]);
    const p = READ_P * (0.4 + 0.6 * this.tactics(c)) * (READ_DEX_BASE + READ_DEX_GAIN * (dex / (dex + 600)));
    if (!(this.rng.nextFloat() < p)) return;
    if (this.doubleCounter((1 - cSide) as 0 | 1, parried, 'read', events)) return;
    c.guarding = false;
    c.counterUntil = 0;
    c.sta = Math.max(0, c.sta - 4);
    c.recovUntil = this.t + ck.recov;
    c.recovExposed = false;
    c.lastAttackAt = this.t;
    c.nextActAt = Math.max(c.nextActAt, c.recovUntil + 0.2);
    const g = c.input.goods;
    const critRate = 0.05 + PUNISH_CRIT + (g?.effect.type === 'crit' ? g.effect.add : 0) + (g?.id === 'counter_ring' ? 0.05 : 0);
    const crit = this.rng.nextFloat() < critRate;
    const gap = this.gap();
    const dmg = this.baseDamage(c, a, ck) * READ_MULT * (0.9 + this.rng.nextFloat() * 0.2) * (crit ? 1.5 : 1);
    const dealt = Math.max(1, Math.round(dmg));
    a.hp = Math.max(0, a.hp - dealt);
    const knockback = this.applyKnockback(c, a, ck, dealt, false, crit);
    this.stun(a, 0.4);
    this.addGauge(c, a, dealt, false);
    events.push({ t: this.t, side: cSide, type: 'attack', skillName: ck.name, skillId: ck.id, gap, damage: dealt, crit, guarded: false, guardBreak: false, effectiveness: null, knockback, counter: 'read', parried: parried.name, parriedId: parried.id, ...this.snapshot(), distance: this.distance });
  }

  private statusOf(s: SideState): StatusKind[] {
    return [s.dmgSt?.kind, s.actSt?.kind].filter((x): x is StatusKind => !!x);
  }

  /** 状態異常をかける（src の側が相手にかける）。同じ枠が埋まっていれば上書き・延長しない */
  private inflict(src: 0 | 1, kind: StatusKind, chance: number, events: BattleEvent[]): void {
    const tSide = (1 - src) as 0 | 1;
    const o = this.sides[tSide];
    const dmg = DAMAGE_STATUS.includes(kind);
    if (dmg ? o.dmgSt : o.actSt) return;
    if (!dmg && this.t < o.actImmuneUntil) return;
    if (kind === 'bind' && o.input.speciesId === '08') return;
    const resistStat = kind === 'bind' ? o.eff[1] : o.eff[4];
    if (!(this.rng.nextFloat() < chance * (1 - STATUS_RESIST * (resistStat / (resistStat + 600))))) return;
    const conf = kind === 'conf';
    const x = statusStatRatio(resistStat);
    const st: StatusState = { kind, nextRoll: this.t + (conf ? CONF_FIRST_ROLL - CONF_FIRST_CUT * x : STATUS_FIRST_ROLL - STATUS_FIRST_CUT * x), endBy: this.t + (conf ? CONF_MAX_SEC : dmg ? STATUS_MAX_SEC.damage : STATUS_MAX_SEC.action) };
    if (dmg) o.dmgSt = st;
    else {
      o.actSt = st;
      if (kind === 'fear' || kind === 'para') {
        o.prep = null;
        o.counterUntil = 0;
        o.guarding = false;
        o.moving = false;
        o.strafe = 0;
        o.dest = null;
      }
    }
    events.push({ t: this.t, side: tSide, type: 'status', status: kind, ...this.snapshot(), distance: this.distance, text: `${STATUS_LABEL[kind]}！` });
  }

  /** 状態異常の進行：毒・やけどのダメージと、2秒ごとの回復抽選（最終回は必ず治る） */
  private statusTick(d: number, events: BattleEvent[]): void {
    for (const side of [0, 1] as const) {
      const s = this.sides[side];
      if (s.hp <= 0) continue;
      if (s.dmgSt?.kind === 'poison') {
        s.hp = Math.max(0, s.hp - s.maxHp * POISON_HP * d);
        s.sta = Math.max(0, s.sta - POISON_STA * d);
      } else if (s.dmgSt?.kind === 'burn') s.hp = Math.max(0, s.hp - s.maxHp * BURN_HP * d);
      if (s.actSt?.kind === 'bind') s.sta = Math.max(0, s.sta - BIND_STA * d);
      for (const slot of ['dmgSt', 'actSt'] as const) {
        const st = s[slot];
        if (!st || this.t < st.nextRoll - 1e-9) continue;
        const stat = st.kind === 'bind' ? s.eff[1] : s.eff[4];
        const x = statusStatRatio(stat);
        const p = Math.min(0.9, 0.03 + 1.3 * x * x) * (st.kind === 'conf' ? CONF_RECOVER : 1) + (s.input.goods?.id === AMULET[st.kind] ? 0.2 : 0);
        if (this.t >= st.endBy - 1e-9 || this.rng.nextFloat() < p) {
          s[slot] = null;
          if (slot === 'actSt') s.actImmuneUntil = this.t + STATUS_IMMUNE_SEC;
          events.push({ t: this.t, side, type: 'statusEnd', status: st.kind, ...this.snapshot(), distance: this.distance, text: `${STATUS_LABEL[st.kind]}が治った` });
        } else st.nextRoll = Math.min(st.nextRoll + STATUS_ROLL_SEC, st.endBy);
      }
    }
  }

  /**
   * ノックバック（正本 §4「ひるみ・ノックバックは独立」、技パラメータ「ひるみ/ノックバック等」、
   * グッズ ブラストリング＋20％・アンカー−20％）。数式は 13 OPEN-S16 で未決のため【仮決め v2.5】：
   * 距離（m）＝ 技の基本値 ×（0.5 ＋ 与ダメージ÷相手最大HP×10、上限2）× 会心1.3 × 必殺1.5 × ガード0.3 × 体格 × グッズ、0〜4m。
   * 技の基本値：体当たり系（たいあたり・のしかかり・しっぽ・属性の物理技・必殺の突進）は威力÷40、ひっかきはその半分、
   * 遠距離技は威力÷80。体格（重さの代わり）＝ 1.25 −（HP＋物理防御）÷2000（0.6〜1.25）。
   * 押された側は攻撃した側から離れる向きへ動き、リングの端で止まる。移動の予定は取り消す。
   */
  private applyKnockback(s: SideState, o: SideState, k: SkillDef, dealt: number, guarded: boolean, crit: boolean): number {
    const fx = k.fx;
    const per = fx === 'ball' || fx === 'shot' || fx === 'psywave' || fx === 'ultShot' ? 80 : fx === 'scratch' ? 80 : 40;
    let dist = k.power / per;
    dist *= 0.5 + Math.min(1.5, (dealt / Math.max(1, o.maxHp)) * 10);
    if (crit) dist *= 1.3;
    if (k.ultimate) dist *= 1.5;
    if (guarded) dist *= 0.3;
    dist *= Math.min(1.25, Math.max(0.6, 1.25 - (o.eff[0] + o.eff[3]) / 2000));
    if (s.input.goods?.id === 'blast_ring') dist *= 1.2;
    if (o.input.goods?.id === 'anchor') dist *= 0.8;
    dist = Math.min(4, dist);
    if (dist < 0.2) return 0;
    let dx = o.x - s.x;
    let dy = o.y - s.y;
    const r = Math.hypot(dx, dy);
    if (r < 1e-3) {
      dx = s === this.sides[0] ? 1 : -1;
      dy = 0;
    } else {
      dx /= r;
      dy /= r;
    }
    let nx = o.x + dx * dist;
    let ny = o.y + dy * dist;
    const lim = ARENA_R - EDGE_MARGIN;
    const rr = Math.hypot(nx, ny);
    if (rr > lim) {
      nx *= lim / rr;
      ny *= lim / rr;
    }
    const moved = Math.hypot(nx - o.x, ny - o.y);
    o.x = nx;
    o.y = ny;
    o.dest = null;
    o.moving = false;
    o.strafe = 0;
    this.updateDistance();
    return Math.round(moved * 10) / 10;
  }

  private checkEnd(): void {
    if (this._result) return;
    const [a, b] = this.sides;
    const snap = this.snapshot();
    const ratio: [number, number] = [a.hp / a.maxHp, b.hp / b.maxHp];
    const done = (winner: 0 | 1, reason: BattleResult['reason'], ko: boolean) => {
      this._result = { winner, reason, ko, durationSec: Math.min(BATTLE_TIME_LIMIT, this.t), ...snap, hpRatio: ratio };
    };
    if (a.hp <= 0 && b.hp <= 0) {
      if (a.maxHp !== b.maxHp) done(a.maxHp > b.maxHp ? 0 : 1, '同時KO', true);
      else done(this.rng.nextFloat() < 0.5 ? 0 : 1, '抽選', true);
      return;
    }
    if (b.hp <= 0) return done(0, 'KO', true);
    if (a.hp <= 0) return done(1, 'KO', true);
    if (this.t >= BATTLE_TIME_LIMIT) {
      // 残存HP率（交差積で比較）→ 残存HP → 抽選（§1.35、最終判定は【仮決め】抽選）
      const l = a.hp * b.maxHp;
      const r = b.hp * a.maxHp;
      if (l !== r) return done(l > r ? 0 : 1, '時間切れ', false);
      if (a.hp !== b.hp) return done(a.hp > b.hp ? 0 : 1, '時間切れ', false);
      return done(this.rng.nextFloat() < 0.5 ? 0 : 1, '抽選', false);
    }
  }

  gauge(side: 0 | 1): number {
    return this.sides[side].gauge;
  }
  stamina(side: 0 | 1): [number, number] {
    return [this.sides[side].sta, this.sides[side].maxSta];
  }
}

/** 一気に決着まで計算する */
export function simulateBattle(a: FighterInput, b: FighterInput, seed: number, attributes: AttributeDef[]): BattleResult {
  return new BattleEngine(a, b, seed, attributes).runToEnd();
}
