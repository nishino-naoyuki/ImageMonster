/**
 * 技マスター【仮決め】（正本 §4・旧 SKILL_DESIGN：通常技4＋必殺技1を装備。技の一覧・性能は未決）。
 * 一覧：共通技（無属性）8種＋属性技（各属性5種）＋属性必殺技（各属性3種）＋共通必殺技1種。
 * 2026-12-13 DEC-20261213-12：属性技を各属性2種→5種、属性必殺技を各属性1種→3種に増やし、習得難易度（★1〜5）を付けた。
 * 属性技は自身の属性のみ習得できる（正本 §4）。
 * 一覧（読みもの）は docs/design/21_技・必殺技一覧.md。
 */
/** 物理・特殊・妨害（正本 §4「物理/特殊/妨害」）。妨害はダメージを与えず相手の動きを止める */
export type SkillKind = 'phys' | 'spec' | 'disrupt';
export type SkillRange = 'near' | 'far';
/** 技の見た目（S08 の演出の種類）【仮決め 2026-12-12】 */
export type SkillFx = 'tackle' | 'scratch' | 'slam' | 'tail' | 'ball' | 'psywave' | 'shot' | 'punch' | 'ultShot' | 'ultRush' | 'roar' | 'counter';

/**
 * 技の特別な働き【仮決め 2026-12-13 DEC-20261213-09】
 * - roar：咆哮。届く範囲の相手をひるませて動きを止める（準備中の技も止める）。ダメージなし。
 * - counter：カウンターの構え。構えている間に近距離技で攻撃されると、受け流して大きく反撃する。
 */
export type SkillSpecial = 'roar' | 'counter';

/**
 * 状態異常（正本 §4・09 §4.1：毒・火傷・恐怖・麻痺・混乱・拘束の6種）【2026-12-13 DEC-20261213-10】。
 * 毒・やけどはダメージ系、残り4つは行動系。ダメージ系1つ＋行動系1つまで同時にかかる。
 */
export type StatusKind = 'poison' | 'burn' | 'fear' | 'para' | 'conf' | 'bind';
export const STATUS_LABEL: Record<StatusKind, string> = { poison: '毒', burn: 'やけど', fear: '恐怖', para: '麻痺', conf: '混乱', bind: '拘束' };
export const STATUS_DESC: Record<StatusKind, string> = {
  poison: 'HPとスタミナがどんどん減る（最長16秒）',
  burn: 'HPがどんどん減り、物理技の威力が3割下がる（最長16秒）',
  fear: 'こわくて何もできない（最長10秒）',
  para: 'しびれて動けず、技も出せない。スキだらけ（最長10秒）',
  conf: '狙いが定まらず、技の命中率が3分の1になる。治りにくく長く続く（最長20秒）',
  bind: '体を縛られて、動きがとても遅くなり（10分の1）、技がほとんど当たらない（命中率20分の1）。スタミナも減る（最長10秒）'
};
export const DAMAGE_STATUS: readonly StatusKind[] = ['poison', 'burn'];
/** 属性技の追加効果（属性 numId 順：炎・水・草・雷・地・光・闇）。水・地はなし【仮決め】 */
export const ATTR_STATUS: readonly (StatusKind | null)[] = ['burn', null, 'poison', 'para', null, 'conf', 'fear'];
/** 追加効果の確率：通常の属性技・必殺技【仮決め】 */
export const STATUS_CHANCE = { normal: 0.25, ultimate: 0.6 } as const;

export const SKILL_KIND_LABEL: Record<SkillKind, string> = { phys: '物理', spec: '特殊', disrupt: '妨害' };

export interface SkillDef {
  id: number;
  name: string;
  kind: SkillKind;
  power: number;
  /** 命中の補正（加算、0.0 が標準） */
  accuracy: number;
  range: SkillRange;
  /** スタミナ消費 */
  stamina: number;
  /** null は無属性（共通技）。数値は属性 numId */
  attrId: number | null;
  ultimate: boolean;
  /**
   * 最大射程・最適射程（m）【仮決め 2026-12-12】。正本 §4・09 §3「最大/最適射程」の数値が未決のため仮置き。
   * 最大射程より遠いと使えない（届かない）。最適射程から離れるほど命中が下がる。
   */
  maxRange: number;
  optRange: number;
  fx: SkillFx;
  /**
   * 準備・硬直（秒）【仮決め 2026-12-13 DEC-20261213-09】（正本 §4「準備・実行・硬直」）。
   * 準備中はその場で溜め、硬直中は動けない。準備中・硬直中に攻撃を受けると「カウンター」になり大きなダメージを受ける。
   * 準備中に相手が最大射程の外へ逃げると届かない。重い技ほど長い。
   */
  prep: number;
  recov: number;
  /** ひるみ値（0〜100）【仮決め】。当たったときに相手をひるませる強さ（ひるむと準備中の技が止まる） */
  flinch: number;
  special?: SkillSpecial;
  /** 追加効果の状態異常（当たったとき chance の確率でかける） */
  status?: { kind: StatusKind; chance: number };
  /**
   * 習得難易度（★1〜5）【仮決め 2026-12-13 DEC-20261213-12】。
   * 技習得訓練の日数＝技術指導スタッフのランクで決まる日数（SKILL_LEARN_DAYS）＋ DIFFICULTY_EXTRA_DAYS[★]。
   */
  difficulty: SkillDifficulty;
  /** 一覧・画面に出す短い説明 */
  desc: string;
  /** 写真技：写真から生まれた子だけが生まれつき持つ。練習では覚えられず、子にも受け継がない（DEC-20261218-04） */
  photoOnly?: boolean;
  /** 種族の必殺技：この種族（種族ID）の子だけが覚えられる（2026-12-20 ユーザーの依頼） */
  speciesId?: string;
  /** 種族の必殺技の特別な働き（battleEngine.ts で使う） */
  speciesFx?: SpeciesFx;
  /** 2つ目の追加効果（多頭獣など） */
  status2?: { kind: StatusKind; chance: number };
}

/**
 * 種族の必殺技の働き【仮決め 2026-12-20】
 * - drain：与えたダメージの value 倍だけ自分の HP が回復する
 * - pierce：相手の防御（頑丈さ・精神力）を value の割合だけ無視する
 * - sure：ほぼ必ず当たる（相手の素早さ・間合いのずれを無視）
 * - heal：当てると自分の最大HPの value 倍だけ回復する
 * - staUp：当てると自分のスタミナが value 回復する
 * - staBreak：当てると相手のスタミナを value 減らす
 * - gaugeBreak：当てると相手の必殺技ゲージを value 減らす
 * - crit：必ずクリティカルになる
 */
export type SpeciesFx = { type: 'drain' | 'pierce' | 'heal' | 'staUp' | 'staBreak' | 'gaugeBreak'; value: number } | { type: 'sure' | 'crit' };

export type SkillDifficulty = 1 | 2 | 3 | 4 | 5;
/** 習得難易度ごとに、技習得訓練へ足す日数【仮決め DEC-20261213-12】 */
export const DIFFICULTY_EXTRA_DAYS: Record<SkillDifficulty, number> = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4 };

/** その技を覚えるのに要る日数（base は技術指導スタッフのランクで決まる日数） */
export function skillLearnDays(base: number, skillId: number): number {
  const d = skillById(skillId)?.difficulty ?? 2;
  return base + DIFFICULTY_EXTRA_DAYS[d];
}

/**
 * 習得難易度の段階と習得確率【仮決め 2026-12-13 DEC-20261213-14】。
 * 習得訓練の日数を終えた日に、この確率で「覚えた」かを判定する。失敗したら次の日も訓練を続け、
 * 失敗1回ごとに LEARN_FAIL_BONUS ずつ上がる（上限 LEARN_CHANCE_MAX）。
 */
export const LEARN_TIER: Record<SkillDifficulty, { label: string; chance: number }> = {
  1: { label: 'かんたん', chance: 0.9 },
  2: { label: 'ふつう', chance: 0.7 },
  3: { label: 'むずかしい', chance: 0.5 },
  4: { label: 'とてもむずかしい', chance: 0.35 },
  5: { label: '秘伝', chance: 0.2 }
};
export const LEARN_FAIL_BONUS = 0.1;
export const LEARN_CHANCE_MAX = 0.95;

/** その技を覚えられる確率（fails＝これまでの失敗回数） */
export function skillLearnChance(skillId: number, fails = 0): number {
  const d = skillById(skillId)?.difficulty ?? 2;
  return Math.min(LEARN_CHANCE_MAX, LEARN_TIER[d].chance + LEARN_FAIL_BONUS * Math.max(0, fails));
}

/** 習得難易度の表示（★★★☆☆） */
export function difficultyStars(d: SkillDifficulty): string {
  return '★'.repeat(d) + '☆'.repeat(5 - d);
}

const COMMON: SkillDef[] = [
  { id: 1, name: 'たいあたり', kind: 'phys', power: 40, accuracy: 0.05, range: 'near', stamina: 6, attrId: null, ultimate: false, maxRange: 2.6, optRange: 1.4, fx: 'tackle', prep: 0.35, recov: 0.7, flinch: 30, difficulty: 1, desc: '体ごとぶつかる基本の技。あとのスキがやや大きい' },
  { id: 2, name: 'ひっかき', kind: 'phys', power: 32, accuracy: 0.1, range: 'near', stamina: 4, attrId: null, ultimate: false, maxRange: 2.0, optRange: 1.2, fx: 'scratch', prep: 0.12, recov: 0.25, flinch: 10, difficulty: 1, desc: '出が速くスキが小さい。反撃を受けにくい' },
  { id: 3, name: 'エナジーボール', kind: 'spec', power: 36, accuracy: 0.0, range: 'far', stamina: 7, attrId: null, ultimate: false, maxRange: 11, optRange: 6, fx: 'ball', prep: 0.5, recov: 0.5, flinch: 15, difficulty: 2, desc: '遠くから撃つ光の玉' },
  { id: 4, name: 'のしかかり', kind: 'phys', power: 55, accuracy: -0.1, range: 'near', stamina: 10, attrId: null, ultimate: false, maxRange: 1.8, optRange: 1.0, fx: 'slam', prep: 0.6, recov: 1.1, flinch: 60, difficulty: 3, desc: '重い一撃。よくひるませるが、溜めとスキが大きい' },
  { id: 5, name: 'しっぽうち', kind: 'phys', power: 45, accuracy: 0.0, range: 'near', stamina: 8, attrId: null, ultimate: false, maxRange: 3.0, optRange: 2.0, fx: 'tail', prep: 0.3, recov: 0.6, flinch: 35, difficulty: 2, desc: '少し離れた相手にも届く' },
  { id: 6, name: 'サイコウェーブ', kind: 'spec', power: 50, accuracy: -0.08, range: 'far', stamina: 10, attrId: null, ultimate: false, maxRange: 8, optRange: 4.5, fx: 'psywave', prep: 0.7, recov: 0.7, flinch: 25, difficulty: 3, desc: '念の波。溜めが長い' },
  { id: 7, name: 'ほうこう', kind: 'disrupt', power: 0, accuracy: 0, range: 'far', stamina: 9, attrId: null, ultimate: false, maxRange: 8, optRange: 4, fx: 'roar', prep: 0.4, recov: 0.5, flinch: 100, special: 'roar', difficulty: 3, desc: '咆哮で相手をひるませて動きを止める。素早い相手の足止めに' },
  { id: 8, name: 'カウンター', kind: 'phys', power: 60, accuracy: 0, range: 'near', stamina: 7, attrId: null, ultimate: false, maxRange: 2.6, optRange: 1.4, fx: 'counter', prep: 0, recov: 0.4, flinch: 60, special: 'counter', difficulty: 4, desc: '構えて待ち、近づいて殴ってきた相手を受け流して大きく反撃する' }
];

/**
 * 属性技の名前（属性 numId 順：炎・水・草・雷・地・光・闇）。
 * [遠距離, 近距離, 必殺技（遠距離）] は初期実装の3つ。
 * 追加（DEC-20261213-12）：[速い近距離, 重い近距離, 重い遠距離, 突進の必殺技, 速撃ちの必殺技]
 */
const ATTR_SKILLS: [string, string, string][] = [
  ['ほのおのいき', 'フレイムパンチ', 'ボルケーノバースト'],
  ['みずでっぽう', 'アクアテール', 'タイダルウェーブ'],
  ['はっぱカッター', 'ツタムチ', 'フォレストストーム'],
  ['でんきショック', 'ボルトタックル', 'サンダーボルテージ'],
  ['いわおとし', 'グランドクラッシュ', 'アースクエイク'],
  ['ひかりのつぶて', 'シャインアタック', 'ジャッジメントレイ'],
  ['シャドーボール', 'ダークファング', 'ナイトメアホール']
];
const ATTR_SKILLS_ADD: [string, string, string, string, string][] = [
  ['ヒートクロー', 'バーニングボディ', 'フレアブレス', 'プロミネンスダイブ', 'インフェルノ'],
  ['アクアクロー', 'ハイドロプレス', 'バブルストリーム', 'スプラッシュダイブ', 'アクアカノン'],
  ['リーフエッジ', 'ウッドスマッシュ', 'シードショット', 'ジャングルラッシュ', 'ポイズンブルーム'],
  ['スパーククロー', 'ライトニングドロップ', 'エレキキャノン', 'ライジングボルト', 'ギガボルトキャノン'],
  ['ロッククロー', 'メガトンプレス', 'ストーンバレット', 'ガイアブレイク', 'メテオフォール'],
  ['フラッシュクロー', 'ホーリーナックル', 'プリズムレーザー', 'シャイニングダイブ', 'ホーリーノヴァ'],
  ['シャドウスラッシュ', 'ナイトクラッシュ', 'カースウェーブ', 'ファントムラッシュ', 'エクリプス']
];
const ATTR_NAMES = ['炎', '水', '草', '雷', '地', '光', '闇'];
/** 必殺技の説明（一覧・画面用） */
const ULT_DESC = ['炎の大噴火を相手へ叩きつける', '大波で相手を押し流す', '木の葉の嵐で包み込む', '雷の柱を落とす', '大地を割って揺さぶる', '天からの光で撃ち抜く', '闇の穴へ引きずり込む'];
/** 突進の必殺技の説明 */
const RUSH_DESC = ['炎をまとって飛びかかる', '水しぶきを上げて体ごと突っ込む', 'つるを伸ばして一気に詰め寄り、打ちのめす', '稲妻のように突き上げる', '岩の体で地面ごと砕く', '光をまとって急降下する', '影から現れて連続で襲いかかる'];
/** 速撃ちの必殺技の説明 */
const QUICK_ULT_DESC = ['一面を火の海にする', '水の大砲を撃ち出す', '毒の花粉をまき散らす', '極太の雷光を撃ち出す', '空から岩を降らせる', '光の大爆発を起こす', '光を呑み込む闇で包む'];

function attrSkills(): SkillDef[] {
  const out: SkillDef[] = [];
  ATTR_SKILLS.forEach(([sp, ph, ult], attrId) => {
    const an = ATTR_NAMES[attrId]!;
    const st = ATTR_STATUS[attrId] ?? null;
    const add = ATTR_SKILLS_ADD[attrId]!;
    const withSt = (chance: number) => (st ? { status: { kind: st, chance } } : {});
    const norm = withSt(STATUS_CHANCE.normal);
    const ultSt = withSt(STATUS_CHANCE.ultimate);
    const id = (n: number) => 100 + attrId * 10 + n;
    out.push({ id: id(1), name: sp, kind: 'spec', power: 46, accuracy: 0.0, range: 'far', stamina: 8, attrId, ultimate: false, maxRange: 10, optRange: 5.5, fx: 'shot', prep: 0.45, recov: 0.55, flinch: 20, ...norm, difficulty: 2, desc: `${an}属性の遠距離技` });
    out.push({ id: id(2), name: ph, kind: 'phys', power: 50, accuracy: 0.0, range: 'near', stamina: 9, attrId, ultimate: false, maxRange: 2.4, optRange: 1.3, fx: 'punch', prep: 0.3, recov: 0.65, flinch: 40, ...norm, difficulty: 2, desc: `${an}属性の近距離技` });
    // 自分の属性の必殺技を覚えていない個体が使う必殺技（威力100）は、各属性の最初の必殺技（この技）
    out.push({ id: id(9), name: ult, kind: attrId % 2 === 0 ? 'spec' : 'phys', power: 130, accuracy: 0.1, range: 'far', stamina: 0, attrId, ultimate: true, maxRange: 14, optRange: 7, fx: 'ultShot', prep: 0.8, recov: 1.4, flinch: 80, ...ultSt, difficulty: 4, desc: ULT_DESC[attrId] ?? '' });
    // ここから DEC-20261213-12 で追加
    out.push({ id: id(3), name: add[0], kind: 'phys', power: 32, accuracy: 0.08, range: 'near', stamina: 5, attrId, ultimate: false, maxRange: 2.0, optRange: 1.2, fx: 'scratch', prep: 0.15, recov: 0.3, flinch: 15, ...norm, difficulty: 2, desc: `${an}属性の速い近距離技。出が速くスキが小さい` });
    out.push({ id: id(4), name: add[1], kind: 'phys', power: 75, accuracy: -0.05, range: 'near', stamina: 11, attrId, ultimate: false, maxRange: 2.2, optRange: 1.2, fx: 'slam', prep: 0.45, recov: 0.8, flinch: 70, ...norm, difficulty: 3, desc: `${an}属性の重い近距離技。よくひるませるが、スキがやや大きい` });
    out.push({ id: id(5), name: add[2], kind: 'spec', power: 58, accuracy: -0.06, range: 'far', stamina: 11, attrId, ultimate: false, maxRange: 9, optRange: 5, fx: 'shot', prep: 0.7, recov: 0.8, flinch: 30, ...withSt(0.4), difficulty: 4, desc: `${an}属性の重い遠距離技。溜めが長いぶん強く、追加効果も出やすい` });
    out.push({ id: id(7), name: add[3], kind: 'phys', power: 140, accuracy: 0.05, range: 'near', stamina: 0, attrId, ultimate: true, maxRange: 3.5, optRange: 1.5, fx: 'ultRush', prep: 0.8, recov: 1.4, flinch: 90, ...ultSt, difficulty: 4, desc: `${RUSH_DESC[attrId] ?? ''}。突進なので近づかないと届かない` });
    out.push({ id: id(8), name: add[4], kind: 'spec', power: 110, accuracy: 0.15, range: 'far', stamina: 0, attrId, ultimate: true, maxRange: 12, optRange: 6, fx: 'ultShot', prep: 0.5, recov: 1.1, flinch: 70, ...withSt(0.75), difficulty: 5, desc: `${QUICK_ULT_DESC[attrId] ?? ''}。溜めが短く止められにくい。威力はやや低い` });
  });
  return out;
}

/**
 * 写真技（DEC-20261218-04）【仮決め】：写真から生まれた子が属性ごとに1つ生まれつき持つ。
 * 通常技の枠に入り、通常技（最大75）より強く、必殺技（110〜140）より弱い。追加効果も出やすい。
 */
const PHOTO_SKILL_NAMES = ['フォトフレア', 'フォトスプラッシュ', 'フォトブルーム', 'フォトスパーク', 'フォトクエイク', 'フォトフラッシュ', 'フォトシャドウ'];
export const PHOTO_SKILL_BASE_ID = 180;
function photoSkills(): SkillDef[] {
  return PHOTO_SKILL_NAMES.map((name, attrId) => {
    const st = ATTR_STATUS[attrId] ?? null;
    return {
      id: PHOTO_SKILL_BASE_ID + attrId,
      name,
      kind: 'spec' as const,
      power: 88,
      accuracy: 0.05,
      range: 'far' as const,
      stamina: 12,
      attrId,
      ultimate: false,
      maxRange: 9,
      optRange: 5,
      fx: 'shot' as const,
      prep: 0.45,
      recov: 0.6,
      flinch: 50,
      ...(st ? { status: { kind: st, chance: 0.4 } } : {}),
      difficulty: 5 as const,
      desc: `写真から生まれた子だけが持つ${ATTR_NAMES[attrId]}属性の技。練習では覚えられず、子にも受け継がない`,
      photoOnly: true
    };
  });
}

/** その属性の写真技 */
export function photoSkillFor(attrId: number): SkillDef | undefined {
  return skillById(PHOTO_SKILL_BASE_ID + attrId);
}

/**
 * 種族の必殺技（2026-12-20 ユーザーの依頼「種族特有の必殺技が欲しい。その種族の特徴を表すような効果」）【仮決め】。
 * 25種族に1つずつ。無属性（属性の相性は付かない）で、その種族の子だけが技の練習で覚えられる（★4）。
 * 威力は属性の必殺技（110〜140）と同じくらいで、種族らしい働き（speciesFx・追加効果）が付く。
 * 一覧（読みもの）は docs/design/21_技・必殺技一覧.md。
 */
export const SPECIES_SKILL_BASE_ID = 200;
/** 種族の名前（public/master/species.json と同じ。技の説明に使う） */
export const SPECIES_SKILL_OWNER: Record<string, string> = {
  '00': '怪獣', '01': '鳥', '02': 'フェアリー', '03': 'サル', '04': '犬', '05': '猫', '06': 'ゴーレム', '07': '昆虫', '08': '軟体', '09': '蛇', '10': '魚類', '11': '植物', '12': '機械',
  '13': 'ゴースト', '14': '悪魔', '15': '甲羅', '16': '触手', '17': '有蹄類', '18': 'ドラゴン', '19': 'グリフォン', '20': 'フェニックス', '21': '機獣', '22': '幻獣', '23': '多頭獣', '24': 'プロト'
};
type SpRow = [sid: string, name: string, kind: SkillKind, power: number, near: boolean, fx: SpeciesFx | null, status: StatusKind | null, chance: number, desc: string, prep?: number];
const SPECIES_ROWS: SpRow[] = [
  ['00', 'カイジュウストンプ', 'phys', 135, true, null, 'fear', 0.5, '大地をゆらす踏みつけ。重く、よくひるませ、相手をこわがらせる'],
  ['01', 'ゲイルダイブ', 'phys', 115, true, { type: 'sure' }, null, 0, '空高くから急降下する。ほぼ必ず当たる'],
  ['02', 'フェアリーダンス', 'spec', 105, false, { type: 'heal', value: 0.15 }, 'conf', 0.5, '舞いながら光をふりまく。当たると自分のHPが回復し、相手をこんらんさせる'],
  ['03', 'モンキーラッシュ', 'phys', 115, true, { type: 'crit' }, null, 0, 'すばやく何度もたたく連撃。必ずクリティカルになり、溜めが短い', 0.35],
  ['04', 'ハウンドチェイス', 'phys', 120, true, { type: 'staBreak', value: 30 }, null, 0, 'どこまでも追いかけてかみつく。相手のスタミナを大きく減らす'],
  ['05', 'シャドウクロー', 'phys', 110, true, { type: 'crit' }, null, 0, '気配を消して急所を引きさく。必ずクリティカルになる', 0.4],
  ['06', 'ゴーレムプレス', 'phys', 145, true, null, null, 0, '巨体でおしつぶす。とても重くよくひるませるが、溜めが長い', 1.1],
  ['07', 'ヴェノムスティング', 'phys', 110, true, null, 'poison', 0.9, '毒針でさす。ほぼ必ず毒にする'],
  ['08', 'スライムバインド', 'phys', 105, true, { type: 'staBreak', value: 25 }, 'bind', 0.6, 'ぬるぬるの体でからみつく。相手のスタミナを減らし、拘束しやすい'],
  ['09', 'サーペントコイル', 'phys', 110, true, null, 'bind', 0.9, '長い体で巻きついてしめあげる。ほぼ必ず拘束する'],
  ['10', 'タイダルスラッシュ', 'spec', 120, false, { type: 'staBreak', value: 25 }, null, 0, '水しぶきを刃のように飛ばす。相手のスタミナを減らす'],
  ['11', 'ルートドレイン', 'spec', 110, false, { type: 'drain', value: 0.5 }, 'poison', 0.3, '根をのばして相手の力を吸う。与えたダメージの半分だけHPが回復する'],
  ['12', 'オーバードライブ', 'phys', 120, true, { type: 'pierce', value: 0.5 }, 'para', 0.3, '回路を全開にした一撃。相手の防御を半分つらぬく'],
  ['13', 'ポルターガイスト', 'spec', 110, false, { type: 'sure' }, 'fear', 0.7, 'どこからともなくおそいかかる霊のいたずら。ほぼ必ず当たり、こわがらせる'],
  ['14', 'デビルズキス', 'spec', 115, false, { type: 'drain', value: 0.35 }, 'fear', 0.4, '魂を吸いとる口づけ。与えたダメージの一部だけHPが回復する'],
  ['15', 'シェルリベンジ', 'phys', 115, true, { type: 'heal', value: 0.2 }, null, 0, '甲羅にこもって力をためてからぶつかる。当たると自分のHPが大きく回復する'],
  ['16', 'テンタクルホールド', 'phys', 105, true, { type: 'drain', value: 0.3 }, 'bind', 0.6, '何本もの触手でつかまえる。拘束しやすく、HPを少し吸いとる'],
  ['17', 'スタンピード', 'phys', 130, true, { type: 'staUp', value: 40 }, null, 0, '地ひびきを立てて駆けぬける。当たると自分のスタミナが回復する'],
  ['18', 'ドラゴンブレス', 'spec', 145, false, { type: 'pierce', value: 0.3 }, 'burn', 0.5, '竜の息吹。とても強く、相手の防御を少しつらぬき、やけどさせやすい'],
  ['19', 'スカイハンター', 'phys', 130, true, { type: 'sure' }, null, 0, '空から獲物をとらえるかぎづめ。ほぼ必ず当たる'],
  ['20', 'リバースフレイム', 'spec', 120, false, { type: 'heal', value: 0.3 }, 'burn', 0.6, 'よみがえりの炎。当たると自分のHPが大きく回復し、やけどさせやすい'],
  ['21', 'メカニカルバスター', 'phys', 130, true, { type: 'pierce', value: 0.6 }, null, 0, '機械の体で全力の一撃。相手の防御を大きくつらぬく'],
  ['22', 'ミラージュ', 'spec', 115, false, { type: 'gaugeBreak', value: 50 }, 'conf', 0.5, 'まぼろしで相手をまどわす。相手の必殺技ゲージを大きく減らす'],
  ['23', 'ヒドラファング', 'phys', 125, true, null, 'poison', 0.6, 'いくつもの首でかみつく。毒と恐怖の両方をかけやすい'],
  ['24', 'オリジンフレア', 'spec', 125, false, { type: 'gaugeBreak', value: 30 }, null, 0, 'すべての始まりの光。相手の必殺技ゲージを減らす']
];
function speciesSkills(): SkillDef[] {
  return SPECIES_ROWS.map(([sid, name, kind, power, near, fx, st, chance, desc, prep]) => ({
    id: SPECIES_SKILL_BASE_ID + Number(sid),
    name,
    kind,
    power,
    accuracy: 0.05,
    range: near ? ('near' as const) : ('far' as const),
    stamina: 0,
    attrId: null,
    ultimate: true,
    maxRange: near ? 3.5 : 12,
    optRange: near ? 1.5 : 6,
    fx: near ? ('ultRush' as const) : ('ultShot' as const),
    prep: prep ?? 0.8,
    recov: 1.3,
    flinch: sid === '00' || sid === '06' ? 100 : 80,
    ...(st ? { status: { kind: st, chance } } : {}),
    ...(sid === '23' ? { status2: { kind: 'fear' as const, chance: 0.6 } } : {}),
    ...(fx ? { speciesFx: fx } : {}),
    difficulty: 4 as const,
    desc: `${SPECIES_SKILL_OWNER[sid] ?? ''}型だけが覚えられる種族の必殺技。${desc}`,
    speciesId: sid
  }));
}

/** その種族の必殺技 */
export function speciesSkillFor(speciesId: string): SkillDef | undefined {
  return skillById(SPECIES_SKILL_BASE_ID + Number(speciesId));
}

const COMMON_ULT: SkillDef = { id: 9, name: 'ギガインパクト', kind: 'phys', power: 115, accuracy: 0.05, range: 'near', stamina: 0, attrId: null, ultimate: true, maxRange: 3.5, optRange: 1.5, fx: 'ultRush', prep: 0.8, recov: 1.4, flinch: 90, difficulty: 4, desc: '全身でぶつかる無属性の必殺技。近づかないと届かない' };

export const SKILLS: readonly SkillDef[] = [...COMMON, COMMON_ULT, ...attrSkills(), ...photoSkills(), ...speciesSkills()];
const BY_ID = new Map(SKILLS.map((s) => [s.id, s]));

export function skillById(id: number): SkillDef | undefined {
  return BY_ID.get(id);
}

/** 必殺技の一覧（属性順、無属性のギガインパクト、最後に種族の必殺技） */
export function ultimateSkills(): SkillDef[] {
  return [...SKILLS.filter((s) => s.ultimate && s.attrId !== null), COMMON_ULT, ...SKILLS.filter((s) => s.speciesId !== undefined)];
}

/** 生まれたときに覚えている技【仮決め】：たいあたり・ひっかき */
export const INITIAL_SKILL_IDS = [1, 2] as const;

/**
 * その個体が習得できる技（共通技＋自身の属性の技＋自身の種族の必殺技）。写真技は練習では覚えられない。
 * speciesId を渡さないときは、種族の必殺技は入らない
 */
export function learnableSkills(attrId: number, speciesId?: string): SkillDef[] {
  return SKILLS.filter((s) => !s.photoOnly && (s.speciesId !== undefined ? s.speciesId === speciesId : s.attrId === null || s.attrId === attrId));
}

/** 装備の自動補完：通常技4・必殺技1まで、覚えた順に装備する */
export function autoEquip(skillIds: readonly number[], equipped: readonly number[]): number[] {
  const out = equipped.filter((id) => skillIds.includes(id));
  const normals = out.filter((id) => !skillById(id)?.ultimate);
  const ults = out.filter((id) => skillById(id)?.ultimate);
  for (const id of skillIds) {
    const s = skillById(id);
    if (!s || out.includes(id)) continue;
    if (s.ultimate && ults.length < 1) {
      ults.push(id);
      out.push(id);
    } else if (!s.ultimate && normals.length < 4) {
      normals.push(id);
      out.push(id);
    }
  }
  return out;
}
