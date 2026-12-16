/**
 * 全国の CPU トレーナーの見た目（一人ずつの立ち絵のプロンプト用、DEC-20261214-02）。
 * プロンプト集：docs/design/23_全国トレーナーの立ち絵プロンプト（コピペ用）/、作り直し：tools/trainer-portraits/generate.ts
 *
 * - 見た目はトレーナー ID（tr-地区-区分-番号）だけで決まる。箱庭（セーブ）が変わっても同じ人は同じ絵。
 *   名前・ランクは箱庭ごとに変わるので、絵には入れない（ランクは画面の枠の色で出す。docs/design/20 と同じ）。
 * - 男女は cpuTrainerSex()（名前の「名」もこれに合わせて選ばれる）。
 * - 区分（弱小・通常・中堅・強豪）は ID に入っていて変わらないので、年代のかたよりにだけ使う（強豪ほどベテランが多い）。
 * - 地方の気候（北国・温帯・南国。S03 の下絵と同じ分け方）で、肌の色・小物を少し寄せる。
 */
import { cpuTrainerSex } from '../core/game/cpuTrainers.ts';
import { hashSeed } from '../core/game/tournament.ts';

export type TrainerClimate = 'north' | 'temperate' | 'south';

export interface CpuTrainerLook {
  id: string;
  sex: 'm' | 'f';
  age: string;
  build: string;
  skin: string;
  hair: string;
  hairColor: string;
  face: string;
  expression: string;
  eyewear: string | null;
  headwear: string | null;
  prop: string;
  wear: string;
  stripe: string;
  extra: string | null;
}

/** 年代（若い順）。区分ごとの重み：弱小は若手、強豪はベテランが多い */
const AGES = ['20代前半', '20代後半', '30代', '40代', '50代', '60代', '70代'] as const;
const AGE_WEIGHTS: Record<0 | 1 | 2 | 3, readonly number[]> = {
  0: [30, 28, 20, 10, 6, 4, 2],
  1: [14, 20, 24, 20, 12, 7, 3],
  2: [6, 12, 22, 24, 18, 12, 6],
  3: [2, 6, 14, 22, 24, 20, 12]
};

const BUILD_M = ['細身', '中肉中背', 'がっしりした体格', '長身でひょろりとした体格', '小柄', 'ぽっちゃりした体格', '筋肉質で肩幅が広い', '背が高くがっしりした体格'];
const BUILD_F = ['細身', '中肉中背', 'すらりと背が高い', '小柄', 'ふっくらした体格', '引きしまったスポーティーな体格', '少しぽっちゃり', '背が高くがっしりした体格'];

const SKIN: Record<TrainerClimate, readonly string[]> = {
  north: ['色白の肌', '色白の肌', '明るい肌', '明るい肌', 'ふつうの肌色', '少し日焼けした肌'],
  temperate: ['色白の肌', '明るい肌', 'ふつうの肌色', 'ふつうの肌色', '日焼けした肌', '褐色の肌'],
  south: ['ふつうの肌色', '日焼けした肌', '日焼けした肌', 'よく日焼けした小麦色の肌', '褐色の肌', '褐色の肌']
};

const HAIR_M = [
  '短く刈ったスポーツ刈り',
  'さっぱりした短髪',
  'ツンツンに立てた短髪',
  '前髪を上げたさわやかな短髪',
  '耳にかかるくらいの少し長めの髪',
  'うしろで小さく結んだ長めの髪',
  'くせ毛のもじゃもじゃ頭',
  '七三分け',
  'オールバック',
  'センター分けのマッシュ',
  '坊主頭',
  'ドレッド風に細く編んだ髪をうしろで束ねる',
  'ゆるいパーマの髪',
  '刈り上げにトップを長めに残した髪'
];
const HAIR_F = [
  '高い位置のポニーテール',
  '低い位置で一つに結んだ髪',
  'あご下のボブ',
  'ベリーショート',
  '肩までのストレート',
  '長いストレートをおろす',
  'ゆるく巻いたセミロング',
  '三つ編み1本を肩の前に垂らす',
  '左右の三つ編み',
  'おだんごヘア',
  'サイドテール',
  'ふんわりしたショートカット',
  'ハーフアップ',
  'うしろでまとめたシニヨン'
];
/** 60代以上は髪の色を白髪寄りにする */
const HAIR_COLOR_YOUNG = ['黒髪', '黒髪', 'こげ茶の髪', '明るい茶色の髪', '赤茶色の髪', '金色に染めた髪', '青みがかった黒髪', 'アッシュグレーに染めた髪'];
const HAIR_COLOR_MIDDLE = ['黒髪', 'こげ茶の髪', '白髪まじりの黒髪', '白髪まじりの茶色の髪', '明るい茶色の髪', '赤茶色の髪'];
const HAIR_COLOR_OLD = ['白髪', '銀色の白髪', '白髪まじりのグレーの髪', 'グレーの髪'];

const FACE_M = ['太くて濃い眉', 'たれ目', 'つり目', '細い目', '大きな丸い目', 'あごひげ', '口ひげ', '無精ひげ', 'もみあげが長い', '頬にそばかす', '鼻の上に小さな絆創膏', '額に小さな傷あと', 'えくぼ', '目元のほくろ', '四角いあご', '丸顔', '面長', 'ぎょろりとした目'];
const FACE_F = ['太めのきりっとした眉', 'たれ目', 'つり目', '細い目', '大きな丸い目', '長いまつげ', '頬にそばかす', '口元のほくろ', '目元のほくろ', 'えくぼ', '丸顔', '面長', 'りりしい切れ長の目', '頬がほんのり赤い', '鼻の上に小さな絆創膏', 'ぱっちりした目'];

const EXPRESSION = [
  '元気いっぱいの笑顔',
  '落ち着いたほほえみ',
  '自信満々のにやりとした笑み',
  '真剣で集中した表情',
  '照れくさそうな笑顔',
  '豪快に口を開けて笑う',
  '優しいまなざし',
  'クールで涼しい表情',
  '気合いの入った熱血な表情',
  'ちょっと得意げなドヤ顔',
  'おだやかで眠そうな目',
  'いたずらっぽいウインク',
  'きびしい目つきだが口元は少し笑う',
  'わくわくした表情で目を輝かせる'
];

const EYEWEAR = ['四角いメガネ', '丸メガネ', '細いフレームのメガネ', '太い黒ぶちメガネ', 'サングラスを頭の上にのせる', 'スポーツ用のサングラスを首にかける'];
const HEADWEAR_COMMON = ['青いキャップ', 'キャップを後ろ向きにかぶる', '白いハチマキ', 'スポーツ用のヘアバンド', 'バンダナを頭に巻く', 'サンバイザー', 'ヘッドセット（片耳のマイクつき）'];
const HEADWEAR_NORTH = ['ニット帽', '耳あて'];
const HEADWEAR_SOUTH = ['麦わら帽子', 'つばの広いハット'];

const PROP = [
  '首からホイッスルを下げる',
  'クリップボードを胸の前で持つ',
  'ストップウォッチを握る',
  'タブレット端末を持つ（画面は無地）',
  '首にタオルをかける',
  '腕を組む',
  '拳をぐっと握る',
  '片手を腰に当てる',
  'ピースサインをする',
  '水筒を肩から下げる',
  'メガホンを持つ',
  '双眼鏡を首から下げる',
  'モンスター用の大きなブラシを持つ',
  'こちらを指さす',
  '親指を立てる',
  'ノートとペンを持つ',
  'おにぎりを片手に持つ',
  'ボールを小脇にかかえる'
];

/** 青いトレーニングジャケットの着こなし（役職の色は docs/design/20 と同じ青にそろえる） */
const WEAR = ['前を少し開けて着る', '前をきっちり閉めて着る', '前を全開にして着る', '袖をひじまでまくって着る', '肩に羽織る', '襟を立てて着る'];
/** 牧場ごとの差し色（ジャケットのラインの色） */
const STRIPE = ['白', '黄色', 'オレンジ', '赤', '緑', '水色', '金色', 'ピンク'];

const EXTRA: Record<TrainerClimate, readonly (string | null)[]> = {
  north: ['首にマフラーを巻く', 'ジャケットの下に白いタートルネック', '手に厚手の手袋', null, null, null],
  temperate: [null, null, null, null, '腕にリストバンド', '肩から小さなかばん'],
  south: ['腕にリストバンド', '首から花のレイ風の飾り（小さめ）', 'ジャケットの下にタンクトップ', null, null, null]
};

/** 地方 → 気候（S03 の下絵 src/ui/ranch/ranchBackground.ts の climateOfRegion と同じ分け方） */
export function trainerClimateOfRegion(regionId: string): TrainerClimate {
  if (regionId === 'normitia') return 'north';
  if (regionId === 'shicorte' || regionId === 'tsukushion') return 'south';
  return 'temperate';
}

/** ハッシュの下の桁のかたよりを散らす（似た ID・項目名どうしで同じ値になりにくくする） */
function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function pick<T>(list: readonly T[], h: number): T {
  return list[h % list.length]!;
}

function pickWeighted(weights: readonly number[], h: number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = h % total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/** ID（tr-D13-2-0）から区分を読む */
export function tierOfTrainerId(id: string): 0 | 1 | 2 | 3 {
  const t = Number(id.split('-')[2]);
  return (t >= 0 && t <= 3 ? t : 1) as 0 | 1 | 2 | 3;
}

/**
 * トレーナーの見た目。salt は、同じ見た目の人がほかにいたとき（生成スクリプトが検出）にずらすためのもの。
 */
export function cpuTrainerLook(id: string, climate: TrainerClimate, salt = 0): CpuTrainerLook {
  const sex = cpuTrainerSex(id);
  const tier = tierOfTrainerId(id);
  const h = (k: string) => mix32(hashSeed('cpu-trainer-look', id, k, salt));
  const ageIdx = pickWeighted(AGE_WEIGHTS[tier], h('age'));
  const age = AGES[ageIdx]!;
  const hairColor = ageIdx >= 5 ? pick(HAIR_COLOR_OLD, h('hairColor')) : ageIdx >= 3 ? pick(HAIR_COLOR_MIDDLE, h('hairColor')) : pick(HAIR_COLOR_YOUNG, h('hairColor'));
  const hasEyewear = h('eyewear?') % 100 < (ageIdx >= 4 ? 50 : 25);
  const headPool = climate === 'north' ? [...HEADWEAR_COMMON, ...HEADWEAR_NORTH] : climate === 'south' ? [...HEADWEAR_COMMON, ...HEADWEAR_SOUTH] : HEADWEAR_COMMON;
  const hasHeadwear = h('headwear?') % 100 < 40;
  return {
    id,
    sex,
    age,
    build: pick(sex === 'm' ? BUILD_M : BUILD_F, h('build')),
    skin: pick(SKIN[climate], h('skin')),
    hair: pick(sex === 'm' ? HAIR_M : HAIR_F, h('hair')),
    hairColor,
    face: pick(sex === 'm' ? FACE_M : FACE_F, h('face')),
    expression: pick(EXPRESSION, h('expression')),
    eyewear: hasEyewear ? pick(EYEWEAR, h('eyewearKind')) : null,
    headwear: hasHeadwear ? pick(headPool, h('headwearKind')) : null,
    prop: pick(PROP, h('prop')),
    wear: pick(WEAR, h('wear')),
    stripe: pick(STRIPE, h('stripe')),
    extra: pick(EXTRA[climate], h('extra'))
  };
}

/** 見た目が「同じ人に見える」かを比べるための鍵（男女・年代・髪型・髪の色・顔の特徴） */
export function lookKey(l: CpuTrainerLook): string {
  return [l.sex, l.age, l.hair, l.hairColor, l.face].join('|');
}

/** 「この人物」欄の箇条書き */
export function lookLines(l: CpuTrainerLook): string[] {
  const lines = [
    `${l.sex === 'm' ? '男性' : '女性'}、${l.age}、${l.build}、${l.skin}`,
    `髪：${l.hairColor}、${l.hair}`,
    `顔の特徴：${l.face}`,
    `表情：${l.expression}`
  ];
  const wearing = [l.eyewear, l.headwear, l.extra].filter((x): x is string => !!x);
  if (wearing.length > 0) lines.push(`身につけているもの：${wearing.join('、')}`);
  lines.push(`しぐさ・小物：${l.prop}`);
  lines.push(`ジャケットは${l.wear}。ジャケットのラインは${l.stripe}`);
  return lines;
}

/** 1人分のプロンプト（docs/design/20 の決まりをそのまま含む。1ブロックをまるごとコピーして使える） */
export function trainerPrompt(l: CpuTrainerLook): string {
  return `ゲームの「全国のトレーナー」一覧に出す、人物の立ち絵を1枚描いてください。

【サイズと形式】
・縦長 768×1024 ピクセル（3:4）、PNG、背景は完全に透過（背景・床・影は描かない）

【構図】
・腰から上（バストアップより少し広く、腰まで）を描く
・体は少し左を向き、顔はこちら（正面に近い斜め）を向く
・人物を画面の左右中央に置く。頭のてっぺんは画面の上から約8%、腰の下端は画面の下端で切れてよい
・同じシリーズのほかの人物と、頭の大きさ・位置・体の向きをそろえる（頭の高さが画面の約22%）
・顔は画面の上半分（上から8〜35%あたり）に入れる（ゲームでは胸から上を切り抜いて使う）

【絵柄】
・明るいアニメ調のモバイルゲームのキャラクターイラスト
・太めの濃い茶色の輪郭線、あざやかで明るい彩色、セル画風のくっきりした陰影、やわらかいハイライト
・等身は現実に近い（7頭身くらい）、表情豊かで親しみやすい顔
・（見本の画像を添付した場合）見本と同じ絵柄・塗り・線の太さ・頭の大きさにそろえる。ただし顔・髪型・体格は下の【この人物】のとおりに描き、見本の人物には似せない

【服装（役職ごとに必ずそろえる）】
・モンスターを鍛える「トレーナー」。鮮やかな青（ロイヤルブルー）のトレーニングジャケット、下に白いTシャツ、紺のトレーニングパンツ
・ジャケットの左胸に、無地の金色の丸いエンブレム（文字なし）

【この人物】
${lookLines(l)
  .map((x) => `・${x}`)
  .join('\n')}

【描かないもの】
・文字・数字・ロゴは入れない
・モンスターや動物は描かない
・背景・地面・落ち影・枠・エフェクトは描かない`;
}
