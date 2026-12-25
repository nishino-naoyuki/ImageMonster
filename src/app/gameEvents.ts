/**
 * ホームで起きるイベント（第1弾、DEC-20261213-07、一覧は docs/design/18_イベント一覧.md）。
 *
 * - 決まった時期に起きる「固定イベント」と、週ごとに抽選する「ランダムイベント」と、
 *   条件を満たしたときに起きる「条件イベント」がある。
 * - 週送りの処理（dayProcessor）は変えない。ホームを開いたときに今の箱庭の状態から「いま出すイベント」を決める
 *   （繁殖メス販売イベントと同じ作り）。済ませたイベントは progress.eventLog に残す。
 * - ランダムイベントは1週に最大1つ・その週にほかのイベントを済ませていたら出さない・同じものは8週あける。
 * - 抽選はすべて hashSeed（箱庭ID・週）で決めるので、開き直しても結果は変わらない。
 * 数値はすべて【仮決め】。
 */
import { buildTournamentContext, coachRankFor, type GameMasters, type Snap } from '../core/game/dayProcessor.ts';
import { applyMoney, emptyCareer } from '../core/game/economy.ts';
import { GOODS, GOODS_DURABILITY, goodsById } from '../core/game/goods.ts';
import { suggestMonsterName } from '../core/game/names.ts';
import { FACILITY_NAMES, JUVENILE_MAX, SKILL_LEARN_DAYS, STAT_NAMES, type FacilityKey } from '../core/game/rules.ts';
import { skillById, skillLearnDays } from '../core/game/skills.ts';
import type { GameProgress } from '../core/game/state.ts';
import { hashSeed } from '../core/game/tournament.ts';
import { districtRanking, nationalRanking } from '../core/game/tournamentDay.ts';
import { sha256Hex } from '../core/photo/hashUtils.ts';
import { analyzeRgbaPixels } from '../core/photo/photoAnalyzerCore.ts';
import type { PhotoMonsterMasters } from '../core/photo/photoMonsterGenerator.ts';
import type { MonsterEntity, StatTuple8 } from '../core/types/monster.ts';
import { dayToCalendarDate } from '../core/types/world.ts';
import { juvenileSlotsUsed } from './breeding.ts';
import { createPhotoBirthCandidate } from '../core/game/photoBirth.ts';
import { RARE_RECIPES } from '../core/genetics/pedigreeService.ts';
import { learnRareRecipe, nextRareRecipe, rareRecipeEventDue, rareRecipeText } from '../core/game/rareRecipes.ts';
import { RIVAL_IMAGES, debugRivalEvent, resolveRivalEvent, rivalFixedEvent, type RivalEventId } from './rivalEvents.ts';

export type EventMasters = GameMasters & PhotoMonsterMasters;

export type GameEventId =
  | 'G01' | 'S01' | 'S02' | 'S03' | 'S04' | 'S05' | 'S06' | 'S07' | 'S08' | 'S09'
  | 'R01' | 'R02' | 'R03' | 'R04' | 'R07' | 'M02' | 'M05' | 'M06' | 'M08' | 'T05' | 'K01'
  | RivalEventId;

/** 選択肢。pick は選ぶ前に決めるもの（個体を複数・個体1体と能力1つ） */
export interface GameEventChoice {
  id: string;
  label: string;
  /** 押せないときの理由（押せるときは null） */
  disabled: string | null;
  /** delegate：ライバル対決の代表（現役1体） */
  pick?: 'actives' | 'monsterAndStat' | 'delegate';
  primary?: boolean;
}

export interface GameEvent {
  key: string;
  id: GameEventId;
  title: string;
  /** 挿絵（public/assets/events/{image}）。無いときは emoji と季節の色で代わりに出す */
  image: string;
  emoji: string;
  /** 挿絵の下中央に重ねる個体 */
  monsterId?: string;
  text: string;
  choices: GameEventChoice[];
  /** S04（夏合宿）の1体あたりの費用など、画面で使う値 */
  unitCost?: number;
  goodsId?: string;
  goodsPrice?: number;
  /** 挿絵の左に立たせる人（ライバルのトレーナー、docs/design/27）。silhouette は顔を隠す（予告） */
  trainer?: { name: string; src: string; sex: 'm' | 'f'; rank: number; silhouette?: boolean };
  /** ライバル対決の今の成績（代表とエースを並べ、勝率の棒を出す） */
  rivalView?: {
    delegateId: string | null;
    aceName: string;
    aceSpeciesId: string | null;
    /** エースの個体 ID（顔を決める。旧データには無い） */
    aceId?: string | null;
    aceAttrId: number;
    player: { n: number; v: number };
    rival: { n: number; v: number };
    bars: boolean;
    bouts?: ('p' | 'r')[];
  };
}

export type GameEventOutcome = { ok: true; snapshot: Snap; message: string } | { ok: false; error: string };

// ───────────────────────── 数値【仮決め】 ─────────────────────────
// 2026-12-20 イベントを増やしたので（ユーザーの指摘「イベントがマンネリ」）25 → 35 に上げた
export const EVENT_RANDOM_RATE = 35; // 1週あたり %
export const EVENT_RANDOM_GAP_WEEKS = 8;
export const CAMP_COST = 15000;
export const CAMP_STAT_GAIN = 5;
export const CAMP_FATIGUE = 20;
export const TYPHOON_COST_PER_LV = 3000;
export const TYPHOON_DIY_FATIGUE = 15;
export const LECTURE_COST = 30000;
export const LECTURE_GAIN = 15;
export const AWARD_DISTRICT_TOP = 20000;
export const AWARD_NATIONAL_TOP10 = 50000;
export const STRAY_REWARD = 3000;
export const TITLE_GIFT = 10000;
const STRAY_MAX_PER_PLAY = 3;
// 2026-12-20 追加したイベント（docs/design/18 の「予定」）
export const RAIN_REST_FATIGUE = -15;
export const RAIN_INDOOR_GAIN = 1;
export const RAIN_INDOOR_FATIGUE = 10;
export const FESTIVAL_PAY = 5000;
export const FESTIVAL_FATIGUE = 5;
export const HARVEST_GAIN = 3;
export const SNOW_JUV_FATIGUE = -20;
export const TOUR_PAY = 2000;
export const BREAKDOWN_COST = 5000;
export const BREAKDOWN_FATIGUE = 10;
export const GIFT_FATIGUE = -10;
export const ESCAPE_SPD = 2;
export const ESCAPE_FATIGUE = 10;
export const BIRTHDAY_FATIGUE = -15;
const PEDDLER_DISCOUNT = 0.5;

const IMAGES: Record<Exclude<GameEventId, RivalEventId>, string> = {
  G01: 'ev_g01_hajimari.jpg',
  S01: 'ev_s01_hatsumode.jpg',
  S02: 'ev_s02_hanami.jpg',
  S04: 'ev_s04_gasshuku.jpg',
  S06: 'ev_s06_taifu.jpg',
  S09: 'ev_s09_hyoshoshiki.jpg',
  R01: 'ev_r01_maigo.jpg',
  R03: 'ev_r03_gyoshonin.jpg',
  M02: 'ev_m02_hirameki.jpg',
  M08: 'ev_m08_hatsushori.jpg',
  T05: 'ev_t05_koshu.jpg',
  S03: 'ev_s03_tsuyu.jpg',
  S05: 'ev_s05_natsumatsuri.jpg',
  S07: 'ev_s07_shukaku.jpg',
  S08: 'ev_s08_hatsuyuki.jpg',
  R02: 'ev_r02_kengaku.jpg',
  R04: 'ev_r04_koshou.jpg',
  R07: 'ev_r07_sashiire.jpg',
  M05: 'ev_m05_dasso.jpg',
  M06: 'ev_m06_tanjobi.jpg',
  K01: 'ev_k01_kiroku.jpg'
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const absWeekOf = (day: number) => Math.floor(day / 7);
const log = (s: Snap) => s.progress.eventLog ?? [];
const isDone = (s: Snap, key: string) => log(s).some((e) => e.k === key);

function markDone(s: Snap, key: string): Snap {
  const entry = { k: key, w: absWeekOf(s.meta.currentDay) };
  return { ...s, progress: { ...s.progress, eventLog: [...log(s), entry].slice(-400) } };
}

function money(s: Snap, amount: number, label: string): Snap {
  const moved = applyMoney(s, s.progress, amount, label);
  return { ...moved.snapshot, progress: moved.progress };
}

/** 疲労を一律に変える（繁殖牧場の個体は除く） */
function shiftFatigue(s: Snap, delta: number, filter: (m: MonsterEntity) => boolean = () => true): Snap {
  return {
    ...s,
    monsters: s.monsters.map((m) => (m.lifeStage === 2 || !filter(m) ? m : { ...m, fatigue: round2(Math.max(0, Math.min(100, m.fatigue + delta))) }))
  };
}

function capStat(m: MonsterEntity, k: number, add: number): number {
  const cur = m.currentStats[k]!;
  return round2(Math.max(cur, Math.min(m.potentialStats[k]!, cur + add)));
}

// ───────────────────────── 固定イベント ─────────────────────────

function omikuji(s: Snap, year: number): { label: string; money: number; fatigue: number; line: string } {
  const r = hashSeed(s.meta.worldId, 'S01', year) % 100;
  if (r < 15) return { label: '大吉', money: 10000, fatigue: -10, line: '「願いごと、かなう」。お賽銭箱の横で、地元の人がお年玉までくれました' };
  if (r < 50) return { label: '吉', money: 5000, fatigue: 0, line: '「努力は実を結ぶ」。帰りに商店街からお年玉をもらいました' };
  if (r < 85) return { label: '小吉', money: 2000, fatigue: 0, line: '「焦らずいこう」。おみくじと一緒にささやかなお年玉をもらいました' };
  return { label: '凶', money: 0, fatigue: 0, line: '「油断大敵」。今年は気を引きしめていこう' };
}

function typhoonFacility(s: Snap, year: number): FacilityKey {
  const keys: FacilityKey[] = ['trainingLv', 'restLv', 'medicalLv', 'nurseryLv'];
  return keys[hashSeed(s.meta.worldId, 'S06-fac', year) % keys.length]!;
}

/** 台風が来る年なら9月の何週目か（来ない年は null）。7割の年に来る */
function typhoonWeek(s: Snap, year: number): number | null {
  const h = hashSeed(s.meta.worldId, 'S06', year);
  if (h % 10 >= 7) return null;
  return 1 + ((h >>> 8) % 4);
}

function nonBreeding(s: Snap) {
  return s.monsters.filter((m) => m.lifeStage !== 2);
}

// 各イベントの中身（時期の判定はしない）。固定・ランダム・デバッグから共通で使う

/** ゲーム開始イベント（DEC-20261212-19）：ベテラントレーナーから現役を1体譲ってもらう。譲るのは starterGift.ts、ここは見せるだけ */
function buildG01(s: Snap, key: string): GameEvent | null {
  const g = s.progress.starterGift;
  const m = g ? s.monsters.find((x) => x.monsterId === g.monsterId) : s.monsters.find((x) => x.lifeStage === 1);
  if (!m) return null;
  const giver = g?.giver ?? 'ベテラントレーナー';
  return {
    key,
    id: 'G01',
    title: 'ベテランからの贈りもの',
    image: IMAGES.G01,
    emoji: '🤝',
    monsterId: m.monsterId,
    text: `牧場を開いたその日、引退するベテラントレーナーの ${giver} さんが訪ねてきました。\n「長年いっしょに戦ってきた仲間の子だ。この子を頼むよ」\n現役モンスター「${m.name}」を譲ってもらいました！ さっそく大会に出られます。「育成」で鍛えて、「大会」でエントリーしましょう。`,
    choices: [{ id: 'ok', label: '大切に育てます！', disabled: null, primary: true }]
  };
}

function buildS01(s: Snap, key: string): GameEvent {
  const y = dayToCalendarDate(s.meta.currentDay).year;
  return {
    key,
    id: 'S01',
    title: '初詣とおみくじ',
    image: IMAGES.S01,
    emoji: '🎍',
    text: `新しい年（${y}年目）が始まりました。牧場のみんなで、ふもとの神社へ初詣に行きます。せっかくなので、おみくじを引いてみましょう。`,
    choices: [{ id: 'draw', label: 'おみくじを引く', disabled: null, primary: true }]
  };
}

function buildT05(s: Snap, key: string): GameEvent {
  const mil = s.meta.playerMil;
  return {
    key,
    id: 'T05',
    title: '名トレーナーの特別講習',
    image: IMAGES.T05,
    emoji: '🎓',
    text: `昔、全国大会を何度も制した名トレーナーが、この地区で特別講習を開くそうです。1体だけ受けられます（${LECTURE_COST.toLocaleString()} MIL）。選んだ能力の今の値が +${LECTURE_GAIN} 伸びます（潜在の値までしか伸びません）。`,
    choices: [
      { id: 'join', label: `受ける（${LECTURE_COST.toLocaleString()} MIL）`, disabled: mil < LECTURE_COST ? 'お金が足りません' : null, pick: 'monsterAndStat', primary: true },
      { id: 'skip', label: '今回は見送る', disabled: null }
    ]
  };
}

function buildS02(_s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'S02',
    title: '桜の下でお花見',
    image: IMAGES.S02,
    emoji: '🌸',
    text: '牧場の丘の桜が満開になりました。今日はみんなでお花見です。',
    choices: [{ id: 'ok', label: 'のんびり過ごす', disabled: null, primary: true }]
  };
}

function buildS04(_s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'S04',
    title: '夏合宿のおさそい',
    image: IMAGES.S04,
    emoji: '⛺',
    unitCost: CAMP_COST,
    text: `高原の合宿所から、夏合宿の案内が届きました。現役を連れて行けます（1体 ${CAMP_COST.toLocaleString()} MIL）。参加した子は全能力が +${CAMP_STAT_GAIN} 伸びますが（潜在の値まで）、疲労が +${CAMP_FATIGUE} たまります。けがをしている子は行けません。`,
    choices: [
      { id: 'join', label: '参加する', disabled: null, pick: 'actives', primary: true },
      { id: 'skip', label: '今年は見送る', disabled: null }
    ]
  };
}

function buildS06(s: Snap, key: string): GameEvent {
  const y = dayToCalendarDate(s.meta.currentDay).year;
  const fac = typhoonFacility(s, y);
  const cost = s.facilities[fac] * TYPHOON_COST_PER_LV;
  return {
    key,
    id: 'S06',
    title: '台風接近',
    image: IMAGES.S06,
    emoji: '🌀',
    text: `大きな台風が通りすぎました。${FACILITY_NAMES[fac]}の施設が傷んでいます。業者に頼めば ${cost.toLocaleString()} MIL で直せます。みんなで直せばお金はかかりませんが、モンスターたちも手伝うので疲労が +${TYPHOON_DIY_FATIGUE} たまります。`,
    choices: [
      { id: 'pay', label: `業者に頼む（${cost.toLocaleString()} MIL）`, disabled: s.meta.playerMil < cost ? 'お金が足りません' : null, primary: true },
      { id: 'diy', label: 'みんなで直す', disabled: null }
    ]
  };
}

function buildS09(s: Snap, masters: GameMasters, key: string): GameEvent {
  const y = dayToCalendarDate(s.meta.currentDay).year;
  const aw = awardInfo(s, masters);
  return {
    key,
    id: 'S09',
    title: `${y}年目 年間表彰式`,
    image: IMAGES.S09,
    emoji: '🏆',
    monsterId: aw.mine[0]?.id,
    text: aw.text,
    choices: [{ id: 'ok', label: aw.total > 0 ? `表彰を受ける（+${aw.total.toLocaleString()} MIL）` : '拍手を送る', disabled: null, primary: true }]
  };
}

function buildR01(s: Snap, key: string): GameEvent {
  const full = juvenileSlotsUsed(s) >= JUVENILE_MAX;
  return {
    key,
    id: 'R01',
    title: '迷子のモンスター',
    image: IMAGES.R01,
    emoji: '🥚',
    text: `夕方、牧場の門の前に小さなモンスターがうずくまっていました。どこから来たのか分かりません。引き取って育てるか、持ち主を探してあげるか決めましょう。${full ? '（いまは幼年枠がいっぱいなので引き取れません）' : ''}`,
    choices: [
      { id: 'adopt', label: '引き取って育てる', disabled: full ? `幼年枠がいっぱいです（出産待ちを含めて${JUVENILE_MAX}体まで）` : null, primary: true },
      { id: 'return', label: `持ち主を探す（お礼 +${STRAY_REWARD.toLocaleString()} MIL）`, disabled: null }
    ]
  };
}

function buildR03(s: Snap, key: string): GameEvent {
  const g = peddlerGoods(s);
  const def = goodsById(g.goodsId)!;
  return {
    key,
    id: 'R03',
    title: '行商人のキャラバン',
    image: IMAGES.R03,
    emoji: '🛒',
    goodsId: g.goodsId,
    goodsPrice: g.price,
    text: `旅の行商人が牧場に立ち寄りました。「${def.name}（${def.description}）を、今日だけ半額の ${g.price.toLocaleString()} MIL で売るよ」（ふだんは ${def.price.toLocaleString()} MIL）`,
    choices: [
      { id: 'buy', label: `買う（${g.price.toLocaleString()} MIL）`, disabled: s.meta.playerMil < g.price ? 'お金が足りません' : null, primary: true },
      { id: 'skip', label: 'いらない', disabled: null }
    ]
  };
}

function buildM02(s: Snap, key: string): GameEvent {
  const t = inspirationTarget(s);
  if (!t) {
    return {
      key,
      id: 'M02',
      title: 'ひらめき',
      image: IMAGES.M02,
      emoji: '💡',
      text: '（技の習得訓練をしている子がいないため、効果はありません。育成で「技」を選んで習得中にすると、習得が進みます）',
      choices: [{ id: 'ok', label: 'OK', disabled: null, primary: true }]
    };
  }
  const name = skillById(t.skillId)?.name ?? '技';
  return {
    key,
    id: 'M02',
    title: 'ひらめき',
    image: IMAGES.M02,
    emoji: '💡',
    monsterId: t.m.monsterId,
    text: `練習中、${t.m.name} が何かをつかんだようです。「${name}」の習得がぐっと進みました（${t.days}/${t.need}日 → ${Math.min(t.need - 1, t.days + Math.ceil((t.need - t.days) / 2))}/${t.need}日）。`,
    choices: [{ id: 'ok', label: 'その調子！', disabled: null, primary: true }]
  };
}

function buildM08(key: string, m: MonsterEntity, kind: 'title' | 'win', tournamentTitle: string): GameEvent {
  return kind === 'title'
    ? {
        key,
        id: 'M08',
        title: 'はじめての優勝！',
        image: IMAGES.M08,
        emoji: '🎉',
        monsterId: m.monsterId,
        text: `${m.name} が ${tournamentTitle} で、はじめて優勝しました！ 牧場のみんなでお祝いです。地元の商店街からもお祝い金が届きました（+${TITLE_GIFT.toLocaleString()} MIL）。`,
        choices: [{ id: 'ok', label: 'おめでとう！', disabled: null, primary: true }]
      }
    : {
        key,
        id: 'M08',
        title: 'はじめての勝利！',
        image: IMAGES.M08,
        emoji: '🎉',
        monsterId: m.monsterId,
        text: `${m.name} が ${tournamentTitle} で、はじめて試合に勝ちました！ スタッフみんなが拍手で迎えます。`,
        choices: [{ id: 'ok', label: 'よくがんばった！', disabled: null, primary: true }]
      };
}


// ───────────────────────── 2026-12-20 追加のイベント ─────────────────────────

function speciesLabel(masters: { species: { id: string; name: string }[] }, id: string): string {
  return masters.species.find((x) => x.id === id)?.name ?? id;
}

/** 希少種の配合方法が分かる（3年目から3月・9月に1種類ずつ、rareRecipes.ts） */
function buildK01(s: Snap, masters: GameMasters, key: string): GameEvent | null {
  const def = nextRareRecipe(s.progress);
  if (!def) return null;
  const name = speciesLabel(masters, def.speciesId);
  return {
    key,
    id: 'K01',
    title: `古い配合の記録：${name}`,
    image: IMAGES.K01,
    emoji: '📜',
    text: `牧場長が、引退した名ブリーダーの家から古い配合の記録を借りてきました。\n「オーナー、これを見てください！ 希少種『${name}』の生まれる血統が書いてあります」\n${rareRecipeText(def, (id) => speciesLabel(masters, id))}\n（交配の画面の「希少種の配合メモ」でいつでも見られます）`,
    choices: [{ id: 'ok', label: 'メモしておく', disabled: null, primary: true }]
  };
}

/** 梅雨の長雨（6月。6割の年。練習施設 Lv3 以上なら屋内で練習できるので起きない） */
function rainWeek(s: Snap, year: number): number | null {
  const h = hashSeed(s.meta.worldId, 'S03', year);
  if (h % 10 >= 6) return null;
  return 1 + ((h >>> 8) % 4);
}
function buildS03(_s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'S03',
    title: '梅雨の長雨',
    image: IMAGES.S03,
    emoji: '☔',
    text: `一週間、雨が降りつづいています。外の練習場は水びたしです。思いきって休むか、納屋の中でできる練習をするか決めましょう。`,
    choices: [
      { id: 'rest', label: `休みにする（疲労 ${RAIN_REST_FATIGUE}）`, disabled: null, primary: true },
      { id: 'indoor', label: `屋内で練習（全能力 +${RAIN_INDOOR_GAIN}・疲労 +${RAIN_INDOOR_FATIGUE}）`, disabled: null }
    ]
  };
}

/** 夏祭りに出る子：現役のうち、疲れのいちばん少ない子 */
function festivalStar(s: Snap): MonsterEntity | null {
  const list = s.monsters.filter((m) => m.lifeStage === 1 && m.injuryDaysLeft === 0);
  return list.sort((a, b) => a.fatigue - b.fatigue)[0] ?? null;
}
function buildS05(s: Snap, key: string): GameEvent | null {
  const m = festivalStar(s);
  if (!m) return null;
  return {
    key,
    id: 'S05',
    title: '夏祭りのステージ',
    image: IMAGES.S05,
    emoji: '🏮',
    monsterId: m.monsterId,
    text: `町の夏祭りから「ステージで技を見せてほしい」と頼まれました。${m.name} が出れば、出演料 ${FESTIVAL_PAY.toLocaleString()} MIL がもらえます（疲労 +${FESTIVAL_FATIGUE}）。`,
    choices: [
      { id: 'join', label: `出る（+${FESTIVAL_PAY.toLocaleString()} MIL）`, disabled: null, primary: true },
      { id: 'skip', label: '今年は断る', disabled: null }
    ]
  };
}

function buildS07(_s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'S07',
    title: '実りの秋・収穫祭',
    image: IMAGES.S07,
    emoji: '🍠',
    text: `牧場の畑が実りの季節をむかえました。今日は収穫祭です。とれたての野菜と果物をみんなでお腹いっぱい食べました。`,
    choices: [{ id: 'ok', label: `いただきます！（生命力・持久力 +${HARVEST_GAIN}）`, disabled: null, primary: true }]
  };
}

/** 初雪の日（1〜2月のどこか1週） */
function snowWeek(s: Snap, year: number): { month: 1 | 2; week: number } {
  const h = hashSeed(s.meta.worldId, 'S08', year);
  return { month: h % 2 === 0 ? 1 : 2, week: 2 + ((h >>> 8) % 3) };
}
function buildS08(s: Snap, key: string): GameEvent {
  const juv = s.monsters.filter((m) => m.lifeStage === 0);
  return {
    key,
    id: 'S08',
    title: '初雪の日',
    image: IMAGES.S08,
    emoji: '⛄',
    monsterId: juv[0]?.monsterId,
    text: juv.length > 0
      ? `朝起きると、牧場が一面の雪におおわれていました。幼年の子たちは大はしゃぎで雪の上を走りまわっています。（幼年の疲労 ${SNOW_JUV_FATIGUE}・素早さ +1）`
      : `朝起きると、牧場が一面の雪におおわれていました。みんなで雪だるまを作って、ひと休み。（疲労 ${GIFT_FATIGUE}）`,
    choices: [{ id: 'ok', label: '雪遊びをする', disabled: null, primary: true }]
  };
}

function buildR02(_s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'R02',
    title: '見学ツアー',
    image: IMAGES.R02,
    emoji: '🚌',
    text: `近くの小学校の子どもたちが、牧場の見学にやってきました。モンスターたちも少し照れくさそうです。見学料として ${TOUR_PAY.toLocaleString()} MIL をいただきました。`,
    choices: [{ id: 'ok', label: 'また来てね！', disabled: null, primary: true }]
  };
}

function buildR04(s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'R04',
    title: '設備の故障',
    image: IMAGES.R04,
    emoji: '🔧',
    text: `練習場の器具がこわれてしまいました。すぐに直すには ${BREAKDOWN_COST.toLocaleString()} MIL かかります。直さずにがまんすると、練習がしにくくてみんな疲れがたまります（疲労 +${BREAKDOWN_FATIGUE}）。`,
    choices: [
      { id: 'pay', label: `すぐ直す（${BREAKDOWN_COST.toLocaleString()} MIL）`, disabled: s.meta.playerMil < BREAKDOWN_COST ? 'お金が足りません' : null, primary: true },
      { id: 'endure', label: 'しばらくがまんする', disabled: null }
    ]
  };
}

function buildR07(_s: Snap, key: string): GameEvent {
  return {
    key,
    id: 'R07',
    title: 'ご近所の差し入れ',
    image: IMAGES.R07,
    emoji: '🧺',
    text: `近所のおばあさんが「いつも元気をもらってるからね」と、かごいっぱいの果物を届けてくれました。みんなでおいしくいただきました。（疲労 ${GIFT_FATIGUE}）`,
    choices: [{ id: 'ok', label: 'ありがとうございます！', disabled: null, primary: true }]
  };
}

/** 脱走騒ぎの子（幼年。週で決まる） */
function escapee(s: Snap): MonsterEntity | null {
  const juv = s.monsters.filter((m) => m.lifeStage === 0);
  if (juv.length === 0) return null;
  return juv[hashSeed(s.meta.worldId, 'M05', absWeekOf(s.meta.currentDay)) % juv.length]!;
}
function buildM05(s: Snap, key: string): GameEvent | null {
  const m = escapee(s);
  if (!m) return null;
  return {
    key,
    id: 'M05',
    title: '脱走騒ぎ',
    image: IMAGES.M05,
    emoji: '🏃',
    monsterId: m.monsterId,
    text: `大変！ ${m.name} が柵のすき間から抜け出して、裏の森まで走っていってしまいました。スタッフ総出で探しまわり、夕方やっと見つかりました。たっぷり走りまわったようです。（素早さ +${ESCAPE_SPD}・疲労 +${ESCAPE_FATIGUE}）`,
    choices: [{ id: 'ok', label: 'もう、心配したよ！', disabled: null, primary: true }]
  };
}

/** 今週がお誕生日の子（生まれた日から何年かたった同じ週。1週に1体まで） */
function birthdayMonster(s: Snap): MonsterEntity | null {
  const w = absWeekOf(s.meta.currentDay);
  const yearWeeks = 50;
  if (log(s).some((e) => e.k.startsWith('M06:') && e.w === w)) return null;
  return (
    s.monsters.find((m) => m.lifeStage !== 2 && w > absWeekOf(m.birthDay) && (w - absWeekOf(m.birthDay)) % yearWeeks === 0 && !isDone(s, `M06:${m.monsterId}:${w}`)) ?? null
  );
}
function buildM06(m: MonsterEntity, s: Snap, key: string): GameEvent {
  const years = Math.round((absWeekOf(s.meta.currentDay) - absWeekOf(m.birthDay)) / 50);
  return {
    key,
    id: 'M06',
    title: 'お誕生日',
    image: IMAGES.M06,
    emoji: '🎂',
    monsterId: m.monsterId,
    text: `今週は ${m.name} の${years > 0 ? `${years}回目の` : ''}お誕生日です！ スタッフがケーキを用意してくれました。（${m.name} の疲労 ${BIRTHDAY_FATIGUE}）`,
    choices: [{ id: 'ok', label: 'おめでとう！', disabled: null, primary: true }]
  };
}

function fixedEvent(s: Snap, masters: EventMasters): GameEvent | null {
  const c = dayToCalendarDate(s.meta.currentDay);
  const y = c.year;
  if (s.progress.starterGift && !isDone(s, 'G01')) {
    const g = buildG01(s, 'G01');
    if (g) return g;
  }
  if (c.month === 1 && !isDone(s, `S01:${y}`)) return buildS01(s, `S01:${y}`);
  // ライバル牧場（docs/design/27）：結果発表は年間表彰式（S09）より前、予告は S09 のあと
  const rival = rivalFixedEvent(s, masters);
  if (rival) return rival;
  if (c.month === 2 && c.weekInMonth >= 2 && !isDone(s, `T05:${y}`) && nonBreeding(s).length > 0) return buildT05(s, `T05:${y}`);
  // 希少種の配合方法（3年目から3月・9月に1種類ずつ、2026-12-20）
  if (rareRecipeEventDue(s.progress, y, c.month) && !log(s).some((e) => e.k.startsWith('K01:') && e.w === absWeekOf(s.meta.currentDay))) {
    const k = buildK01(s, masters, `K01:${nextRareRecipe(s.progress)?.speciesId}`);
    if (k) return k;
  }
  const snow = snowWeek(s, y);
  if (c.month === snow.month && c.weekInMonth >= snow.week && !isDone(s, `S08:${y}`) && nonBreeding(s).length > 0) return buildS08(s, `S08:${y}`);
  if (c.month === 4 && !isDone(s, `S02:${y}`)) return buildS02(s, `S02:${y}`);
  if (((c.month === 7 && c.weekInMonth >= 4) || (c.month === 8 && c.weekInMonth <= 2)) && !isDone(s, `S04:${y}`) && s.monsters.some((m) => m.lifeStage === 1)) {
    return buildS04(s, `S04:${y}`);
  }
  const rw = rainWeek(s, y);
  if (c.month === 6 && rw !== null && c.weekInMonth >= rw && s.facilities.trainingLv < 3 && !isDone(s, `S03:${y}`) && nonBreeding(s).length > 0) return buildS03(s, `S03:${y}`);
  if (c.month === 8 && c.weekInMonth >= 2 && !isDone(s, `S05:${y}`) && festivalStar(s)) return buildS05(s, `S05:${y}`)!;
  const tw = typhoonWeek(s, y);
  if (c.month === 9 && tw !== null && c.weekInMonth >= tw && !isDone(s, `S06:${y}`)) return buildS06(s, `S06:${y}`);
  if (c.month === 10 && c.weekInMonth >= 2 && !isDone(s, `S07:${y}`) && nonBreeding(s).length > 0) return buildS07(s, `S07:${y}`);
  if (c.month === 12 && c.weekInMonth === 5 && !isDone(s, `S09:${y}`)) return buildS09(s, masters, `S09:${y}`);
  return null;
}

/** 年間表彰式：全国上位3体と、自牧場の子の表彰 */
export function awardInfo(s: Snap, masters: GameMasters): { text: string; total: number; mine: { id: string; label: string; amount: number }[] } {
  const ctx = buildTournamentContext(s, masters);
  const w = ctx.week.absWeek;
  const nat = nationalRanking(ctx, w);
  const dist = districtRanking(ctx, s.playerCenter.areaId, w);
  const top3 = nat.slice(0, 3).filter((r) => r.stats.total10 > 0);
  const mine: { id: string; label: string; amount: number }[] = [];
  const natPos = new Map(nat.map((r, i) => [r.id, i + 1]));
  const top = dist[0];
  if (top?.isPlayer && top.stats.total10 > 0) mine.push({ id: top.id, label: `${top.name}：地区ランキング1位`, amount: AWARD_DISTRICT_TOP });
  for (const r of nat.slice(0, 10)) {
    if (r.isPlayer && r.stats.total10 > 0) mine.push({ id: r.id, label: `${r.name}：全国ランキング${natPos.get(r.id)}位`, amount: AWARD_NATIONAL_TOP10 });
  }
  const total = mine.reduce((a, b) => a + b.amount, 0);
  const lines = ['今年いちばん活躍したモンスターたちの表彰式です。'];
  if (top3.length > 0) lines.push(`全国の上位：${top3.map((r, i) => `${i + 1}位 ${r.name}${r.isPlayer ? '（自牧場）' : ''}`).join('、')}`);
  if (mine.length > 0) lines.push(`自牧場の表彰：${mine.map((m) => `${m.label}（+${m.amount.toLocaleString()} MIL）`).join('、')}`);
  else lines.push('今年は自牧場から表彰される子はいませんでした。来年こそ表彰台へ！（地区1位で +20,000 MIL、全国10位以内で +50,000 MIL）');
  return { text: lines.join('\n'), total, mine };
}

// ───────────────────────── 条件イベント ─────────────────────────

/** 今週（直近7日）に初勝利・初優勝した自牧場の子。お誕生日の子（2026-12-20） */
function milestoneEvent(s: Snap): GameEvent | null {
  const bd = birthdayMonster(s);
  if (bd) return buildM06(bd, s, `M06:${bd.monsterId}:${absWeekOf(s.meta.currentDay)}`);
  const today = s.meta.currentDay;
  const logs = s.progress.tournamentLog;
  for (const m of s.monsters) {
    const mine = logs.filter((l) => l.monsterId === m.monsterId);
    const recent = mine.filter((l) => l.day >= today - 7);
    if (recent.length === 0) continue;
    const firstTitle = mine.find((l) => l.placeLabel === '優勝');
    if (firstTitle && firstTitle.day >= today - 7 && !isDone(s, `M08t:${m.monsterId}`)) {
      return buildM08(`M08t:${m.monsterId}`, m, 'title', firstTitle.title);
    }
    const firstWin = mine.find((l) => l.wins > 0);
    if (firstWin && firstWin.day >= today - 7 && !isDone(s, `M08w:${m.monsterId}`) && !isDone(s, `M08t:${m.monsterId}`)) {
      return buildM08(`M08w:${m.monsterId}`, m, 'win', firstWin.title);
    }
  }
  return null;
}

// ───────────────────────── ランダムイベント ─────────────────────────

interface RandomCandidate {
  id: 'R01' | 'R02' | 'R03' | 'R04' | 'R07' | 'M02' | 'M05';
  weight: number;
}

function lastWeekOf(s: Snap, id: string): number | null {
  const hits = log(s).filter((e) => e.k.startsWith(`${id}:`));
  return hits.length ? Math.max(...hits.map((e) => e.w)) : null;
}

/** 技習得の途中で、残りが2日以上ある子 */
function inspirationTarget(s: Snap): { m: MonsterEntity; skillId: number; days: number; need: number } | null {
  const base = SKILL_LEARN_DAYS[coachRankFor(s.staff, 8)];
  for (const m of s.monsters) {
    if (m.lifeStage !== 1) continue;
    const sp = s.progress.skillProgress[m.monsterId];
    if (!sp || m.skillIds.includes(sp.skillId)) continue;
    // 習得難易度で日数が変わる（DEC-20261213-12）
    const need = skillLearnDays(base, sp.skillId);
    if (need - sp.days >= 2) return { m, skillId: sp.skillId, days: sp.days, need };
  }
  return null;
}

function randomCandidates(s: Snap): RandomCandidate[] {
  const out: RandomCandidate[] = [];
  const y = dayToCalendarDate(s.meta.currentDay).year;
  const strays = log(s).filter((e) => e.k.startsWith('R01:')).length;
  const strayThisYear = log(s).some((e) => e.k.startsWith('R01:') && dayToCalendarDate(e.w * 7).year === y);
  if (strays < STRAY_MAX_PER_PLAY && !strayThisYear) out.push({ id: 'R01', weight: 1 });
  const peddlerThisYear = log(s).filter((e) => e.k.startsWith('R03:') && dayToCalendarDate(e.w * 7).year === y).length;
  if (peddlerThisYear < 3) out.push({ id: 'R03', weight: 3 });
  if (inspirationTarget(s)) out.push({ id: 'M02', weight: 4 });
  // 2026-12-20 追加
  out.push({ id: 'R02', weight: 2 });
  if (nonBreeding(s).length > 0) out.push({ id: 'R04', weight: 2 }, { id: 'R07', weight: 3 });
  if (escapee(s)) out.push({ id: 'M05', weight: 2 });
  return out;
}

/** 迷子の幼体（同じ週なら何度呼んでも同じ子） */
export function strayMonster(s: Snap, masters: PhotoMonsterMasters): { monster: MonsterEntity; ancestors: ReturnType<typeof createPhotoBirthCandidate>['ancestors'] } {
  const w = absWeekOf(s.meta.currentDay);
  const seed = hashSeed(s.meta.worldId, 'R01-stray', w);
  const px = 8;
  const rgba = new Uint8Array(px * px * 4);
  for (let k = 0; k < px * px; k++) rgba.set([seed & 0xff, (seed >>> 8) & 0xff, (seed >>> 16) & 0xff, 255], k * 4);
  const { color, impression } = analyzeRgbaPixels(rgba, px, px);
  const analysis = { photoHashHex: sha256Hex(new TextEncoder().encode(`stray:${s.meta.worldId}:${w}`)), byteLength: rgba.length, color, impression };
  const cand = createPhotoBirthCandidate({
    analysis,
    snapshot: s,
    masters,
    birthUtcMs: seed,
    monsterId: `m-${s.meta.worldId}-stray${w}`,
    provisionalName: suggestMonsterName(seed ^ 0x3c3c)
  });
  return { monster: { ...cand.monster, lifeStage: 0 }, ancestors: cand.ancestors };
}

function peddlerGoods(s: Snap): { goodsId: string; price: number } {
  const w = absWeekOf(s.meta.currentDay);
  const pricey = GOODS.filter((g) => g.price >= 800);
  const g = pricey[hashSeed(s.meta.worldId, 'R03', w) % pricey.length]!;
  return { goodsId: g.id, price: Math.round((g.price * PEDDLER_DISCOUNT) / 10) * 10 };
}

function randomEvent(s: Snap): GameEvent | null {
  const w = absWeekOf(s.meta.currentDay);
  if (log(s).some((e) => e.w === w)) return null; // 今週はもうイベントを済ませた
  if (hashSeed(s.meta.worldId, 'ev-rand', w) % 100 >= EVENT_RANDOM_RATE) return null;
  const cands = randomCandidates(s).filter((c) => {
    const last = lastWeekOf(s, c.id);
    return last === null || w - last >= EVENT_RANDOM_GAP_WEEKS;
  });
  if (cands.length === 0) return null;
  const totalW = cands.reduce((a, c) => a + c.weight, 0);
  let r = hashSeed(s.meta.worldId, 'ev-pick', w) % totalW;
  let pick = cands[0]!;
  for (const c of cands) {
    if (r < c.weight) {
      pick = c;
      break;
    }
    r -= c.weight;
  }
  const key = `${pick.id}:${w}`;
  if (pick.id === 'R01') return buildR01(s, key);
  if (pick.id === 'R03') return buildR03(s, key);
  if (pick.id === 'R02') return buildR02(s, key);
  if (pick.id === 'R04') return buildR04(s, key);
  if (pick.id === 'R07') return buildR07(s, key);
  if (pick.id === 'M05') return buildM05(s, key);
  return buildM02(s, key);
}

// ───────────────────────── 公開する関数 ─────────────────────────

/** 実装済みのイベント（デバッグ画面の一覧に使う） */
export const GAME_EVENT_LIST: { id: GameEventId; name: string }[] = [
  { id: 'G01', name: 'ベテランからの贈りもの' },
  { id: 'S01', name: '初詣とおみくじ' },
  { id: 'T05', name: '名トレーナーの特別講習' },
  { id: 'S02', name: '桜の下でお花見' },
  { id: 'S04', name: '夏合宿のおさそい' },
  { id: 'S06', name: '台風接近' },
  { id: 'S09', name: '年間表彰式' },
  { id: 'R01', name: '迷子のモンスター' },
  { id: 'R03', name: '行商人のキャラバン' },
  { id: 'M02', name: 'ひらめき' },
  { id: 'M08', name: 'はじめての優勝' },
  { id: 'K01', name: '古い配合の記録（希少種）' },
  { id: 'S03', name: '梅雨の長雨' },
  { id: 'S05', name: '夏祭りのステージ' },
  { id: 'S07', name: '実りの秋・収穫祭' },
  { id: 'S08', name: '初雪の日' },
  { id: 'R02', name: '見学ツアー' },
  { id: 'R04', name: '設備の故障' },
  { id: 'R07', name: 'ご近所の差し入れ' },
  { id: 'M05', name: '脱走騒ぎ' },
  { id: 'M06', name: 'お誕生日' },
  { id: 'T12', name: 'ライバルの予告' },
  { id: 'T01', name: 'ライバル宣言（代表を選ぶ・本当に始まる）' },
  { id: 'T13', name: 'ライバル：大会前のひとこと' },
  { id: 'T14', name: 'ライバル：大会後の結果報告' },
  { id: 'T15', name: 'ライバル：決着戦の申し込み' },
  { id: 'T09', name: 'ライバル：年末の結果発表' }
];

/**
 * デバッグ用：時期や条件に関係なく、そのイベントを今すぐ出す（?debug=1 のときだけ使う）。
 * 出せないとき（必要な子がいない）は理由を返す。済ませても本来のイベントの記録には残らない
 */
export function debugGameEvent(s: Snap, masters: EventMasters, id: GameEventId): GameEvent | string {
  const key = `debug:${id}`;
  const lead = s.monsters.find((m) => m.lifeStage === 1) ?? s.monsters.find((m) => m.lifeStage === 0);
  switch (id) {
    case 'G01': return buildG01(s, key) ?? '現役がいません';
    case 'S01': return buildS01(s, key);
    case 'T05': return nonBreeding(s).length > 0 ? buildT05(s, key) : '現役か幼年がいません';
    case 'S02': return buildS02(s, key);
    case 'S04': return s.monsters.some((m) => m.lifeStage === 1) ? buildS04(s, key) : '現役がいません';
    case 'S06': return buildS06(s, key);
    case 'S09': return buildS09(s, masters, key);
    case 'R01': return buildR01(s, key);
    case 'R03': return buildR03(s, key);
    case 'M02': return buildM02(s, key);
    case 'M08': return lead ? buildM08(key, lead, 'title', 'デバッグ杯') : 'モンスターがいません';
    case 'K01': return buildK01(s, masters, key) ?? '希少種の配合方法はすべて分かっています';
    case 'S03': return buildS03(s, key);
    case 'S05': return buildS05(s, key) ?? '出られる現役がいません';
    case 'S07': return buildS07(s, key);
    case 'S08': return buildS08(s, key);
    case 'R02': return buildR02(s, key);
    case 'R04': return buildR04(s, key);
    case 'R07': return buildR07(s, key);
    case 'M05': return buildM05(s, key) ?? '幼年がいません';
    case 'M06': return lead ? buildM06(lead, s, key) : 'モンスターがいません';
    default: return debugRivalEvent(s, masters, id, key);
  }
}

/** デバッグ用：そのイベントを今出せないときの理由（出せるときは null） */
export function debugEventBlocker(s: Snap, id: GameEventId): string | null {
  if (id === 'G01' && !s.monsters.some((m) => m.lifeStage === 1)) return '現役がいません';
  if (id === 'T05' && nonBreeding(s).length === 0) return '現役か幼年がいません';
  if (id === 'S04' && !s.monsters.some((m) => m.lifeStage === 1)) return '現役がいません';
  if (id === 'M08' && nonBreeding(s).length === 0) return 'モンスターがいません';
  if (id === 'M06' && nonBreeding(s).length === 0) return 'モンスターがいません';
  if (id === 'S05' && !festivalStar(s)) return '出られる現役がいません';
  if (id === 'M05' && !escapee(s)) return '幼年がいません';
  if (id === 'K01' && !nextRareRecipe(s.progress)) return '希少種の配合方法はすべて分かっています';
  if ((id === 'T01' || id === 'T13' || id === 'T14' || id === 'T15' || id === 'T09') && !s.monsters.some((m) => m.lifeStage === 1)) return '現役がいません';
  return null;
}

/** デバッグ用：次にホームへ来たとき（すぐ）出すイベントを予約する */
export function requestDebugEvent(s: Snap, id: GameEventId): Snap {
  return { ...s, progress: { ...s.progress, debugEvent: id } };
}

function clearDebugEvent(s: Snap): Snap {
  const { debugEvent: _d, ...rest } = s.progress;
  return { ...s, progress: rest };
}

/** いまホームで出すイベント（無ければ null）。固定 → 条件 → ランダムの順 */
export function nextGameEvent(s: Snap, masters: EventMasters): GameEvent | null {
  const dbg = s.progress.debugEvent;
  if (dbg) {
    const ev = GAME_EVENT_LIST.some((e) => e.id === dbg) ? debugGameEvent(s, masters, dbg as GameEventId) : '不明なイベント';
    if (typeof ev !== 'string') return ev;
  }
  return fixedEvent(s, masters) ?? milestoneEvent(s) ?? randomEvent(s);
}

/** 選んだ結果を反映する。opts は pick の答え */
export function resolveGameEvent(s: Snap, masters: EventMasters, ev: GameEvent, choiceId: string, opts: { monsterIds?: string[]; stat?: number } = {}): GameEventOutcome {
  const choice = ev.choices.find((c) => c.id === choiceId);
  if (!choice) return { ok: false, error: '選択肢が見つかりません' };
  if (choice.disabled) return { ok: false, error: choice.disabled };
  const isDebug = ev.key.startsWith('debug:');
  if (!isDebug && isDone(s, ev.key)) return { ok: false, error: 'このイベントは終わっています' };
  const y = dayToCalendarDate(s.meta.currentDay).year;
  let n: Snap = s;
  let message = '';

  if (ev.id in RIVAL_IMAGES) {
    const r = resolveRivalEvent(s, masters, ev, opts);
    if (!r.ok) return r;
    return { ok: true, snapshot: isDebug ? clearDebugEvent(r.snapshot) : markDone(r.snapshot, ev.key), message: r.message };
  }

  switch (ev.id) {
    case 'G01': {
      message = 'さあ、いっしょに全国の頂点をめざそう！';
      break;
    }
    case 'S01': {
      const o = omikuji(s, y);
      if (o.money) n = money(n, o.money, `初詣のお年玉（${o.label}）`);
      if (o.fatigue) n = shiftFatigue(n, o.fatigue);
      message = `おみくじは【${o.label}】！ ${o.line}${o.money ? `（+${o.money.toLocaleString()} MIL）` : ''}${o.fatigue ? '。みんなの疲れも少しとれました' : ''}`;
      break;
    }
    case 'S02': {
      n = shiftFatigue(n, -20);
      n = { ...n, monsters: n.monsters.map((m) => (m.injuryDaysLeft > 0 ? { ...m, injuryDaysLeft: Math.max(1, m.injuryDaysLeft - 1) } : m)) };
      message = '満開の桜の下で、みんなのんびり過ごしました。疲労が20減り、けがの治りも少し早まりました';
      break;
    }
    case 'S04': {
      if (choiceId === 'skip') {
        message = '今年の夏合宿は見送りました';
        break;
      }
      const ids = [...new Set(opts.monsterIds ?? [])];
      const targets = n.monsters.filter((m) => ids.includes(m.monsterId) && m.lifeStage === 1);
      if (targets.length === 0) return { ok: false, error: '連れて行く現役を選んでください' };
      if (targets.some((m) => m.injuryDaysLeft > 0)) return { ok: false, error: 'けがをしている子は連れて行けません' };
      const cost = CAMP_COST * targets.length;
      if (n.meta.playerMil < cost) return { ok: false, error: 'お金が足りません' };
      n = {
        ...n,
        monsters: n.monsters.map((m) =>
          ids.includes(m.monsterId)
            ? { ...m, currentStats: m.currentStats.map((_, k) => capStat(m, k, CAMP_STAT_GAIN)) as StatTuple8, fatigue: Math.min(100, round2(m.fatigue + CAMP_FATIGUE)) }
            : m
        )
      };
      n = money(n, -cost, `夏合宿（${targets.length}体）`);
      message = `${targets.map((m) => m.name).join('・')} が夏合宿でたくましくなりました（全能力 +${CAMP_STAT_GAIN}・疲労 +${CAMP_FATIGUE}）`;
      break;
    }
    case 'S06': {
      if (choiceId === 'pay') {
        const key = typhoonFacility(s, y);
        const cost = s.facilities[key] * TYPHOON_COST_PER_LV;
        n = money(n, -cost, `台風の修理：${FACILITY_NAMES[key]}`);
        message = `業者に頼んで、${FACILITY_NAMES[key]}の施設を直してもらいました（-${cost.toLocaleString()} MIL）`;
      } else {
        n = shiftFatigue(n, TYPHOON_DIY_FATIGUE);
        message = `みんなで力を合わせて直しました。おつかれさま（疲労 +${TYPHOON_DIY_FATIGUE}）`;
      }
      break;
    }
    case 'S09': {
      const aw = awardInfo(s, masters);
      for (const m of aw.mine) n = money(n, m.amount, `年間表彰：${m.label}`);
      message = aw.total > 0 ? `年間表彰で ${aw.total.toLocaleString()} MIL を受け取りました` : '来年は表彰台をめざそう！';
      break;
    }
    case 'T05': {
      if (choiceId === 'skip') {
        message = '特別講習は見送りました';
        break;
      }
      const m = n.monsters.find((x) => x.monsterId === opts.monsterIds?.[0] && x.lifeStage !== 2);
      const k = opts.stat;
      if (!m) return { ok: false, error: '講習を受ける子を選んでください' };
      if (k === undefined || k < 0 || k > 7) return { ok: false, error: '伸ばす能力を選んでください' };
      const nv = capStat(m, k, LECTURE_GAIN);
      if (nv <= m.currentStats[k]!) return { ok: false, error: `${m.name} の${STAT_NAMES[k]}はもう潜在の値まで伸びています` };
      const cur = [...m.currentStats] as StatTuple8;
      cur[k] = nv;
      n = { ...n, monsters: n.monsters.map((x) => (x.monsterId === m.monsterId ? { ...x, currentStats: cur } : x)) };
      n = money(n, -LECTURE_COST, `特別講習：${m.name}`);
      message = `${m.name} が特別講習を受け、${STAT_NAMES[k]}が ${round2(nv - m.currentStats[k]!)} 伸びました`;
      break;
    }
    case 'M08': {
      if (ev.key.startsWith('M08t:')) {
        n = money(n, TITLE_GIFT, `初優勝のお祝い金`);
        if (!isDebug) n = markDone(n, `M08w:${ev.monsterId}`);
        message = `初優勝のお祝い金 +${TITLE_GIFT.toLocaleString()} MIL を受け取りました`;
      } else message = '次は優勝をめざそう！';
      break;
    }
    case 'R01': {
      if (choiceId === 'adopt') {
        if (juvenileSlotsUsed(n) >= JUVENILE_MAX) return { ok: false, error: '幼年枠がいっぱいです' };
        const st = strayMonster(s, masters);
        if (n.monsters.some((m) => m.monsterId === st.monster.monsterId)) return { ok: false, error: 'すでに引き取っています' };
        const progress: GameProgress = { ...n.progress, careers: { ...n.progress.careers, [st.monster.monsterId]: emptyCareer() } };
        n = { ...n, monsters: [...n.monsters, st.monster], pedigreeAncestors: [...(n.pedigreeAncestors ?? []), ...st.ancestors], progress };
        message = `${st.monster.name} を引き取りました。幼年枠に入ります`;
      } else {
        n = money(n, STRAY_REWARD, '迷子を届けたお礼');
        message = `持ち主が見つかりました。お礼に ${STRAY_REWARD.toLocaleString()} MIL をもらいました`;
      }
      break;
    }
    case 'R03': {
      if (choiceId === 'skip') {
        message = '行商人は次の町へ旅立っていきました';
        break;
      }
      const def = goodsById(ev.goodsId ?? '');
      const price = ev.goodsPrice ?? 0;
      if (!def) return { ok: false, error: 'グッズが見つかりません' };
      if (n.meta.playerMil < price) return { ok: false, error: 'お金が足りません' };
      const seq = n.progress.goodsSeq + 1;
      n = { ...n, progress: { ...n.progress, goodsSeq: seq, goods: [...n.progress.goods, { uid: `g${seq}`, goodsId: def.id, durability: GOODS_DURABILITY, equippedTo: null }] } };
      n = money(n, -price, `行商人：${def.name}`);
      message = `${def.name} を買いました（育成・詳細画面で装備できます）`;
      break;
    }
    case 'K01': {
      const def = isDebug ? nextRareRecipe(s.progress) : RARE_RECIPES.find((r) => `K01:${r.speciesId}` === ev.key);
      if (!def) return { ok: false, error: '配合の記録が見つかりません' };
      n = { ...n, progress: learnRareRecipe(n.progress, def.speciesId) };
      message = `希少種「${speciesLabel(masters, def.speciesId)}」の配合方法が分かりました（交配の画面の「希少種の配合メモ」）`;
      break;
    }
    case 'S03': {
      if (choiceId === 'indoor') {
        n = { ...n, monsters: n.monsters.map((m) => (m.lifeStage === 2 ? m : { ...m, currentStats: m.currentStats.map((_, k) => capStat(m, k, RAIN_INDOOR_GAIN)) as StatTuple8 })) };
        n = shiftFatigue(n, RAIN_INDOOR_FATIGUE);
        message = `納屋の中で練習しました（全能力 +${RAIN_INDOOR_GAIN}・疲労 +${RAIN_INDOOR_FATIGUE}）`;
      } else {
        n = shiftFatigue(n, RAIN_REST_FATIGUE);
        message = `雨の音を聞きながら、みんなでゆっくり休みました（疲労 ${RAIN_REST_FATIGUE}）`;
      }
      break;
    }
    case 'S05': {
      if (choiceId === 'skip') {
        message = '今年の夏祭りは見に行くだけにしました';
        break;
      }
      const m = n.monsters.find((x) => x.monsterId === ev.monsterId);
      if (!m) return { ok: false, error: '出る子がいません' };
      n = shiftFatigue(n, FESTIVAL_FATIGUE, (x) => x.monsterId === m.monsterId);
      n = money(n, FESTIVAL_PAY, `夏祭りの出演料：${m.name}`);
      message = `${m.name} のステージは大盛り上がり！ 出演料 ${FESTIVAL_PAY.toLocaleString()} MIL をもらいました`;
      break;
    }
    case 'S07': {
      n = { ...n, monsters: n.monsters.map((m) => (m.lifeStage === 2 ? m : { ...m, currentStats: m.currentStats.map((v, k) => (k === 0 || k === 7 ? capStat(m, k, HARVEST_GAIN) : v)) as StatTuple8 })) };
      message = `みんなお腹いっぱい！ 生命力と持久力が ${HARVEST_GAIN} 伸びました（潜在の値まで）`;
      break;
    }
    case 'S08': {
      const juv = n.monsters.some((m) => m.lifeStage === 0);
      if (juv) {
        n = shiftFatigue(n, SNOW_JUV_FATIGUE, (m) => m.lifeStage === 0);
        n = { ...n, monsters: n.monsters.map((m) => (m.lifeStage === 0 ? { ...m, currentStats: m.currentStats.map((v, k) => (k === 5 ? capStat(m, k, 1) : v)) as StatTuple8 } : m)) };
        message = '雪の上を走りまわって、幼年の子たちはすっかり元気に（疲労 -20・素早さ +1）';
      } else {
        n = shiftFatigue(n, GIFT_FATIGUE);
        message = `雪だるまが3つできました（疲労 ${GIFT_FATIGUE}）`;
      }
      break;
    }
    case 'R02': {
      n = money(n, TOUR_PAY, '見学ツアーの見学料');
      message = `見学料 ${TOUR_PAY.toLocaleString()} MIL をいただきました`;
      break;
    }
    case 'R04': {
      if (choiceId === 'pay') {
        if (n.meta.playerMil < BREAKDOWN_COST) return { ok: false, error: 'お金が足りません' };
        n = money(n, -BREAKDOWN_COST, '練習器具の修理');
        message = `器具を直しました（-${BREAKDOWN_COST.toLocaleString()} MIL）`;
      } else {
        n = shiftFatigue(n, BREAKDOWN_FATIGUE);
        message = `しばらくがまんして練習しました（疲労 +${BREAKDOWN_FATIGUE}）`;
      }
      break;
    }
    case 'R07': {
      n = shiftFatigue(n, GIFT_FATIGUE);
      message = `果物で元気になりました（疲労 ${GIFT_FATIGUE}）`;
      break;
    }
    case 'M05': {
      const m = n.monsters.find((x) => x.monsterId === ev.monsterId);
      if (!m) return { ok: false, error: 'その子が見つかりません' };
      n = { ...n, monsters: n.monsters.map((x) => (x.monsterId === m.monsterId ? { ...x, currentStats: x.currentStats.map((v, k) => (k === 5 ? capStat(x, k, ESCAPE_SPD) : v)) as StatTuple8 } : x)) };
      n = shiftFatigue(n, ESCAPE_FATIGUE, (x) => x.monsterId === m.monsterId);
      message = `${m.name} の素早さが ${ESCAPE_SPD} 伸びました（疲労 +${ESCAPE_FATIGUE}）`;
      break;
    }
    case 'M06': {
      const m = n.monsters.find((x) => x.monsterId === ev.monsterId);
      if (!m) return { ok: false, error: 'その子が見つかりません' };
      n = shiftFatigue(n, BIRTHDAY_FATIGUE, (x) => x.monsterId === m.monsterId);
      message = `${m.name} はケーキをぺろりと食べました（疲労 ${BIRTHDAY_FATIGUE}）`;
      break;
    }
    case 'M02': {
      const t = inspirationTarget(s);
      if (!t) {
        message = 'ひらめきは、またの機会に';
        break;
      }
      const days = Math.min(t.need - 1, t.days + Math.ceil((t.need - t.days) / 2));
      n = { ...n, progress: { ...n.progress, skillProgress: { ...n.progress.skillProgress, [t.m.monsterId]: { skillId: t.skillId, days } } } };
      message = `${t.m.name} の「${skillById(t.skillId)?.name ?? '技'}」の習得が進みました（${days}/${t.need}日）`;
      break;
    }
  }
  n = isDebug ? clearDebugEvent(n) : markDone(n, ev.key);
  return { ok: true, snapshot: n, message };
}

/** 夏合宿に連れて行ける現役 */
export function campCandidates(s: Snap): MonsterEntity[] {
  return s.monsters.filter((m) => m.lifeStage === 1 && m.injuryDaysLeft === 0);
}

/** 特別講習を受けられる子（現役・幼年） */
export function lectureCandidates(s: Snap): MonsterEntity[] {
  return s.monsters.filter((m) => m.lifeStage !== 2);
}
