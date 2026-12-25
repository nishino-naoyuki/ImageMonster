/**
 * チュートリアルの進行（画面を持たない純粋なロジック）。
 * 新規ゲームの開始時にだけ始まり、実際の画面を順番に案内する：
 *   育成 → 大会 → 1週進める → 種付け → 出産の時期 → 写真から1体誕生させる
 * - 進行状態は GameProgress.tutorial に保存する。旧セーブには ensureProgress が「出さない」状態を補う。
 * - 操作を待つステップ（waitFor）は、プレイヤーがその操作をすると自動で次へ進む。
 *   操作できないとき（怪我・繁殖メスを買わなかった等）に止まらないよう、どのステップも「次へ」で進められる。
 * - 文言は【仮決め】。
 */
import { PHOTO_COIN_COST, PHOTO_COIN_DAILY, PHOTO_COIN_MAX } from './photoCoins.ts';
import { WEEK_TICKET_COST, WEEK_TICKET_DAILY, WEEK_TICKET_MAX } from './weekTickets.ts';
import { goodsById } from './goods.ts';
import { SKILL_KIND_GUIDE, STAT_GUIDE } from './guides.ts';
import type { Snap } from './dayProcessor.ts';
import { birthDateLabel, dueDayFor, isBreedingSeason } from './breedingCycle.ts';
import { DAYS_PER_WEEK, DAYS_PER_YEAR, isCompetitionAge } from './rules.ts';
import type { WeekInfo } from './tournament.ts';

/** 写真誕生の幼年枠（app/photoBirth.ts の JUVENILE_SLOT_MAX・countJuveniles と同じ。core から app は読めないので同じ数え方を持つ） */
const JUVENILE_SLOT_MAX = 3;
function countTutorialJuveniles(s: Snap): number {
  return s.monsters.filter((m) => m.lifeStage === 0 && m.centerId === s.playerCenter.centerId).length;
}

export type TutorialStepId =
  | 'welcome'
  | 'openTraining'
  | 'stats'
  | 'choosePlan'
  | 'openTournament'
  | 'enterTournament'
  | 'openShop'
  | 'buyGoods'
  | 'equipGoods'
  | 'advanceWeek'
  | 'buyDam'
  | 'openBreeding'
  | 'breed'
  | 'birth'
  | 'openPhotoBirth'
  | 'photoRegister'
  | 'finish';

/** チュートリアルが見ているプレイヤーの操作 */
export type TutorialAction =
  | 'openTraining'
  | 'choosePlan'
  | 'openTournament'
  | 'enterTournament'
  | 'openShop'
  | 'buyGoods'
  | 'equipGoods'
  | 'advanceWeek'
  | 'openBreeding'
  | 'breed'
  | 'openPhotoBirth'
  | 'photoRegister';

/** 案内を出す画面（App の Screen のうち、チュートリアルで使うもの） */
export type TutorialScreen = 'home' | 'training' | 'tournament' | 'breeding' | 'photoBirth' | 'shop';

export interface TutorialState {
  /** none：始めていない（旧セーブ）／active：案内中／done：最後まで見た／skipped：スキップした */
  status: 'none' | 'active' | 'done' | 'skipped';
  step: TutorialStepId;
  /** 始めた日（通算日） */
  startDay: number;
  /** 大会の初回案内（一回限り、2026-12-18）で見終えたもの。「もう一度見る」で空に戻る。旧データには無い */
  seenEvents?: EventTutorialId[];
  /** 案内中の大会の初回案内（step は EVENT_TUTORIALS の何番目か）。旧データには無い */
  event?: { id: EventTutorialId; step: number };
  /** true のあいだは、チュートリアルの前に牧場長のオープニング（イマモンの説明）を出す（2026-12-19）。旧データには無い */
  opening?: boolean;
}

// ───────────────────────── 大会の初回案内（2026-12-18） ─────────────────────────

/**
 * 大会の週を初めて迎えたときに一度だけ出す案内。話すのは牧場長。
 * - 月例地区大会：大会の趣旨を説明してから、実際に登録まで案内する（大会を開く → 登録する）。
 * - 夏・秋・冬・春の地区予選：大会の説明だけ。
 * 基本のチュートリアルを最後まで見た（またはスキップした）あとにだけ出す。旧セーブ（status none）には出さない。
 */
export type EventTutorialId = 'monthly' | 'summer' | 'autumn' | 'winter' | 'spring';

export interface EventTutorialStep {
  key: 'intro' | 'rules' | 'open' | 'enter' | 'after';
  screens: readonly TutorialScreen[];
  title: string;
  waitFor?: TutorialAction;
  /** 光らせるボタン（tutorial.css の tut-at-○○ と同じ名前） */
  highlight?: TutorialStepId;
  goTo: string;
}

function qualifierSteps(title: string): EventTutorialStep[] {
  return [
    { key: 'intro', screens: ['home', 'tournament'], title, goTo: 'ホームに戻ってください' },
    { key: 'rules', screens: ['home', 'tournament'], title: `${title.replace('初めての', '')}：賞金とポイント`, goTo: 'ホームに戻ってください' }
  ];
}

export const EVENT_TUTORIALS: Record<EventTutorialId, readonly EventTutorialStep[]> = {
  monthly: [
    { key: 'intro', screens: ['home', 'tournament'], title: '初めての月例地区大会', goTo: 'ホームに戻ってください' },
    { key: 'rules', screens: ['home', 'tournament'], title: '月例大会：出かたと賞金', goTo: 'ホームに戻ってください' },
    { key: 'open', screens: ['home'], title: '月例大会：大会画面を開く', waitFor: 'openTournament', highlight: 'openTournament', goTo: 'ホームの「大会」を開いてください' },
    { key: 'enter', screens: ['tournament'], title: '月例大会：登録する', waitFor: 'enterTournament', highlight: 'enterTournament', goTo: 'ホームの「大会」を開いてください' },
    { key: 'after', screens: ['home', 'tournament'], title: '月例大会：登録できました', goTo: 'ホームに戻ってください' }
  ],
  summer: qualifierSteps('初めての夏の地区大会'),
  autumn: qualifierSteps('初めての秋の地区大会'),
  winter: qualifierSteps('初めての冬の地区大会'),
  spring: qualifierSteps('初めての春の大会')
};

/** その週の大会に対応する初回案内（無ければ null） */
export function eventTutorialFor(week: Pick<WeekInfo, 'kind' | 'season'>): EventTutorialId | null {
  if (week.kind === 'monthly') return 'monthly';
  if (week.kind === 'qualifier' && week.season) return week.season;
  return null;
}

/** 案内中の大会の初回案内のステップ（無ければ null）。基本のチュートリアルの案内中は出さない */
export function currentEventTutorial(t: TutorialState | undefined): { id: EventTutorialId; index: number; step: EventTutorialStep } | null {
  if (!t?.event || isTutorialActive(t)) return null;
  const step = EVENT_TUTORIALS[t.event.id][t.event.step];
  return step ? { id: t.event.id, index: t.event.step, step } : null;
}

function finishEvent(t: TutorialState): TutorialState {
  if (!t.event) return t;
  const seen = t.seenEvents ?? [];
  const { event, ...rest } = t;
  return { ...rest, seenEvents: seen.includes(event.id) ? seen : [...seen, event.id] };
}

function nextEventStep(t: TutorialState): TutorialState {
  if (!t.event) return t;
  return EVENT_TUTORIALS[t.event.id][t.event.step + 1] ? { ...t, event: { ...t.event, step: t.event.step + 1 } } : finishEvent(t);
}

export interface TutorialStep {
  id: TutorialStepId;
  /** 大きな区切り（1〜6）。あいさつ・おわりは 0 */
  chapter: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** 案内を出す画面。ほかの画面にいるときは goTo を出す */
  screens: readonly TutorialScreen[];
  /** 話す人：1 トレーナー／2 牧場長 */
  speaker: 1 | 2;
  title: string;
  /** この操作をすると自動で次へ進む。無いステップは「次へ」だけで進む */
  waitFor?: TutorialAction;
  /** 対象の画面にいないときの案内 */
  goTo: string;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { id: 'welcome', chapter: 0, screens: ['home'], speaker: 1, title: 'ようこそ！', goTo: 'ホームに戻ってください' },
  { id: 'openTraining', chapter: 1, screens: ['home'], speaker: 1, title: '育成：画面を開く', waitFor: 'openTraining', goTo: 'ホームの「育成」を開いてください' },
  // 各パラメータの説明（2026-12-20 ユーザーの依頼。その後もシステム →「パラメータの説明」で見られる）
  { id: 'stats', chapter: 1, screens: ['training'], speaker: 1, title: '育成：能力の見かた', goTo: 'ホームの「育成」を開いてください' },
  { id: 'choosePlan', chapter: 1, screens: ['training'], speaker: 1, title: '育成：今週の行動を選ぶ', waitFor: 'choosePlan', goTo: 'ホームの「育成」を開いてください' },
  { id: 'openTournament', chapter: 2, screens: ['home', 'training'], speaker: 1, title: '大会：画面を開く', waitFor: 'openTournament', goTo: 'ホームの「大会」を開いてください' },
  { id: 'enterTournament', chapter: 2, screens: ['tournament'], speaker: 1, title: '大会：登録する', waitFor: 'enterTournament', goTo: 'ホームの「大会」を開いてください' },
  // 道具（グッズ）：SHOP で1つ買って装備する（2026-12-20 ユーザーの依頼「試しに○○リングを買ってみましょう」）
  { id: 'openShop', chapter: 3, screens: ['home', 'tournament'], speaker: 1, title: 'グッズ：SHOP を開く', waitFor: 'openShop', goTo: 'ホームの上の「SHOP」を開いてください' },
  { id: 'buyGoods', chapter: 3, screens: ['shop'], speaker: 1, title: 'グッズ：1つ買ってみる', waitFor: 'buyGoods', goTo: 'ホームの上の「SHOP」を開いてください' },
  { id: 'equipGoods', chapter: 3, screens: ['shop'], speaker: 1, title: 'グッズ：装備する', waitFor: 'equipGoods', goTo: 'ホームの上の「SHOP」を開いてください' },
  { id: 'advanceWeek', chapter: 4, screens: ['home'], speaker: 1, title: '1週進める', waitFor: 'advanceWeek', goTo: 'ホームに戻って「次の週へ」を押してください' },
  // 大会のあとに、繁殖用のメスの購入（DEC-20261212-38）を牧場長が説明してから出す（2026-12-19 ユーザー指示）
  { id: 'buyDam', chapter: 5, screens: ['home'], speaker: 2, title: '繁殖：繁殖用のメスを迎える', goTo: 'ホームに戻ってください' },
  { id: 'openBreeding', chapter: 5, screens: ['home'], speaker: 2, title: '種付け：画面を開く', waitFor: 'openBreeding', goTo: 'ホームの「誕生」→「交配」を開いてください' },
  { id: 'breed', chapter: 5, screens: ['breeding'], speaker: 2, title: '種付け：父と母を選ぶ', waitFor: 'breed', goTo: 'ホームの「誕生」→「交配」を開いてください' },
  { id: 'birth', chapter: 5, screens: ['home', 'breeding'], speaker: 2, title: '出産の時期', goTo: 'ホームに戻ってください' },
  { id: 'openPhotoBirth', chapter: 6, screens: ['home'], speaker: 2, title: '写真から誕生：画面を開く', waitFor: 'openPhotoBirth', goTo: 'ホームに戻ってください' },
  // ホームでも出す：写真を選ばずに戻ったとき・幼年枠がいっぱいのときに「次へ」で先へ進めるように
  { id: 'photoRegister', chapter: 6, screens: ['photoBirth', 'home'], speaker: 2, title: '写真から誕生：1体迎える', waitFor: 'photoRegister', goTo: 'ホームに戻ってください' },
  { id: 'finish', chapter: 0, screens: ['home', 'breeding'], speaker: 1, title: 'チュートリアルはここまで！', goTo: 'ホームに戻ってください' }
];

const indexOf = (id: TutorialStepId) => TUTORIAL_STEPS.findIndex((x) => x.id === id);

/** 旧セーブに補う既定値：途中のゲームに突然チュートリアルを出さない */
export function defaultTutorial(): TutorialState {
  return { status: 'none', step: 'welcome', startDay: 0 };
}

export function isTutorialActive(t: TutorialState | undefined): t is TutorialState & { status: 'active' } {
  return t?.status === 'active';
}

/** 今のステップ（案内中でなければ null）。オープニングの間はまだ始まっていないので null */
export function currentTutorialStep(t: TutorialState | undefined): TutorialStep | null {
  if (!isTutorialActive(t) || t.opening) return null;
  return TUTORIAL_STEPS[indexOf(t.step)] ?? null;
}

/** 次のステップへ。最後のステップなら完了にする（オープニングの間はオープニングを終える） */
export function nextTutorialStep(t: TutorialState): TutorialState {
  if (!isTutorialActive(t)) return t;
  if (t.opening) return finishOpeningState(t);
  const next = TUTORIAL_STEPS[indexOf(t.step) + 1];
  return next ? { ...t, step: next.id } : { ...t, status: 'done' };
}

/** プレイヤーの操作を伝える。今のステップが待っている操作のときだけ次へ進む */
export function applyTutorialAction(t: TutorialState, action: TutorialAction): TutorialState {
  return currentTutorialStep(t)?.waitFor === action ? nextTutorialStep(t) : t;
}

export function skipTutorial(t: TutorialState): TutorialState {
  return isTutorialActive(t) ? { ...t, status: 'skipped' } : t;
}

// ───────────────────────── 箱庭（Snap）への適用 ─────────────────────────

function withTutorial(s: Snap, next: TutorialState): Snap {
  return next === s.progress.tutorial ? s : { ...s, progress: { ...s.progress, tutorial: next } };
}

/** チュートリアルを最初から始める（新規ゲームの開始時・「もう一度見る」） */
export function startTutorial(s: Snap): Snap {
  return withTutorial(s, { status: 'active', step: 'welcome', startDay: s.meta.currentDay });
}

// ───────────────────────── オープニング（2026-12-19） ─────────────────────────

/** オープニングを出す状態か（チュートリアルの案内中で、まだオープニングを見終えていない） */
export function isOpeningActive(t: TutorialState | undefined): boolean {
  return isTutorialActive(t) && t.opening === true;
}

function finishOpeningState(t: TutorialState): TutorialState {
  const { opening: _done, ...rest } = t;
  return rest;
}

/** チュートリアルの前にオープニングを付ける（新規ゲームの開始時・「もう一度見る」） */
export function withOpening(s: Snap): Snap {
  const t = s.progress.tutorial;
  if (!isTutorialActive(t) || t.opening) return s;
  return withTutorial(s, { ...t, opening: true });
}

/** オープニングを終えて、チュートリアル（トレーナーのあいさつ）へ進む */
export function finishOpening(s: Snap): Snap {
  const t = s.progress.tutorial;
  if (!t?.opening) return s;
  return withTutorial(s, finishOpeningState(t));
}

export type OpeningSection = 'welcome' | 'world' | 'flow' | 'goal' | 'calendar' | 'start';

/** オープニングの区切り（画面の上の進み具合に出す） */
export const OPENING_SECTIONS: readonly { id: OpeningSection; label: string }[] = [
  { id: 'welcome', label: 'ようこそ' },
  { id: 'world', label: '世界観' },
  { id: 'flow', label: 'ゲームの流れ' },
  { id: 'goal', label: 'ゲームの目的' },
  { id: 'calendar', label: '年間行事' },
  { id: 'start', label: 'はじめよう' }
];

export interface OpeningPage {
  section: OpeningSection;
  /** 牧場長のせりふ。\n は改行 */
  text: string;
  /** せりふの上に出す説明の板（流れ・年間行事など） */
  board?: { title: string; rows: readonly (readonly [string, string])[] };
}

/**
 * オープニングで牧場長が話す内容（2026-12-19 ユーザー指示：「ようこそ！イマモンの世界へ」と話しかけ、
 * 世界観・ゲームの流れ・ゲームの目的・年間行事を説明してからチュートリアルに入る）。
 * 数字は実際のルール（rules.ts・breedingCycle.ts・tournament.ts・gameEvents.ts）に合わせる。文言は【仮決め】。
 */
export function openingPages(s: Snap): OpeningPage[] {
  const owner = s.playerCenter.ownerName?.trim();
  const you = owner ? `${owner}さん` : 'オーナー';
  const center = s.playerCenter.name?.trim();
  const district = s.playerCenter.districtName?.trim();
  const giftPending = !!s.progress.starterGift && !(s.progress.eventLog ?? []).some((e) => e.k === 'G01');
  return [
    {
      section: 'welcome',
      text: `ようこそ！ イマモンの世界へ！\nわたしはこの牧場の牧場長です。今日から${you}が、${center ? `「${center}」` : 'この牧場'}のオーナーですよ。どうぞよろしく！`
    },
    {
      section: 'world',
      text: 'この世界には「イマモン」と呼ばれるモンスターがいます。\nイマモンは写真から生まれます。写真の色で属性が、写真の雰囲気で顔つきが決まり、同じ写真からは同じ姿の子が生まれるんです。'
    },
    {
      section: 'world',
      text: `日本の47の地区には、イマモンを育てる牧場がたくさんあります。${district ? `ここ${district}でも、たくさんの牧場が腕を競っていますよ。` : ''}\nどの牧場も、自慢のイマモンを鍛えて大会に出し、日本一・世界一を目指しているんです。`
    },
    {
      section: 'world',
      text: 'イマモンは1歳から「現役」として大会に出られます。\n引退したあとは繁殖牧場で親になり、次の世代へ血をつなぎます。強い親から強い子へ……血統を重ねていくのも、この世界の楽しみです。'
    },
    {
      section: 'flow',
      text: '牧場の時間は1週ずつ進みます。1年は50週です。\n毎週やることは、上の3つだけ。これをくり返して、イマモンを強くしていきます。',
      board: {
        title: '毎週の流れ',
        rows: [
          ['① 育成', '今週の練習を決める（疲れたら休養）'],
          ['② 大会', '週の最終日の大会に登録する'],
          ['③ 次の週へ', '1週進む。大会の日はバトルで作戦を指示']
        ]
      }
    },
    {
      section: 'flow',
      text: '大会で勝つと賞金（MIL）とランキングのポイントがもらえます。\n賞金でスタッフを雇い、施設を広げ、グッズをそろえる。牧場の経営もあなたの腕の見せどころです。'
    },
    {
      section: 'goal',
      text: 'まず目指すのは「日本一」――夏か冬の全国大会での優勝です！\nその先には、2年に1度、世界の強豪64体が集まる「世界大会」が待っています。',
      board: {
        title: 'ゲームの目的',
        rows: [
          ['目標', '全国大会で優勝して日本一になる'],
          ['その先', '世界大会で優勝して世界一になる'],
          ['やり込み', '名血統を作る・図鑑を埋める']
        ]
      }
    },
    {
      section: 'calendar',
      text: '1年の行事も覚えておきましょう。まずは春から夏です。\n大会は毎週の最終日にあり、月例地区大会（1・2・4・5・7・8・10月の最終週）ではランキングのポイントがもらえます。',
      board: {
        title: '年間行事（春〜夏）',
        rows: [
          ['4〜5月', '種付けの季節（4月第1週〜5月最終週）・お花見'],
          ['6月', '夏の全国大会 地区予選 → 6月第5週 夏の全国大会'],
          ['7〜8月', '夏合宿のおさそい・2年に1度の世界大会（7月）'],
          ['9月', '秋の地区予選 → 秋の地域大会・台風に注意']
        ]
      }
    },
    {
      section: 'calendar',
      text: '続いて秋から次の春までです。\n12月は1年の締めくくり。引退させた子は繁殖牧場に入り、春の種付けで親になれます。3月の終わりには、春に種付けした子が生まれますよ。',
      board: {
        title: '年間行事（冬〜春）',
        rows: [
          ['11月', '冬の全国大会 地区予選 → 冬の地域予選'],
          ['12月', '冬の全国大会（第5週）・年間表彰式・引退の見直し'],
          ['1〜2月', '初詣・幼年が1歳になり現役デビュー・特別講習'],
          ['3月', '春の地区予選 → 春の地域大会・最終週に子が誕生']
        ]
      }
    },
    {
      section: 'start',
      text: giftPending
        ? 'お話はここまで！ 実際の動かし方は、トレーナーが画面を動かしながら案内してくれます。\n……おや、さっそくお客さんが訪ねてきたようですよ。'
        : 'お話はここまで！ 実際の動かし方は、トレーナーが画面を動かしながら案内してくれます。\nそれでは、イマモンの世界を楽しんでくださいね！'
    }
  ];
}

/** 操作を箱庭に反映する。進まないときは同じ参照を返す（保存が要るかの判定に使う） */
export function tutorialAct(s: Snap, action: TutorialAction): Snap {
  const t = s.progress.tutorial;
  if (!t) return s;
  if (isTutorialActive(t)) return withTutorial(s, applyTutorialAction(t, action));
  const ev = currentEventTutorial(t);
  if (!ev) return s;
  // 大会の初回案内は、週を進めたら（その週の大会が済んだら）終わりにする
  if (action === 'advanceWeek') return withTutorial(s, finishEvent(t));
  return ev.step.waitFor === action ? withTutorial(s, nextEventStep(t)) : s;
}
export function tutorialNext(s: Snap): Snap {
  const t = s.progress.tutorial;
  if (!t) return s;
  if (isTutorialActive(t)) return withTutorial(s, nextTutorialStep(t));
  return currentEventTutorial(t) ? withTutorial(s, nextEventStep(t)) : s;
}
export function tutorialSkip(s: Snap): Snap {
  const t = s.progress.tutorial;
  if (!t) return s;
  if (isTutorialActive(t)) return withTutorial(s, skipTutorial(t));
  return currentEventTutorial(t) ? withTutorial(s, finishEvent(t)) : s;
}

/** 大会に出られる現役（現役・1歳以上・治療中でない・疲労100未満） */
function eligibleActives(s: Snap) {
  return s.monsters.filter((m) => m.lifeStage === 1 && isCompetitionAge(s.meta.currentDay, m.birthDay) && m.injuryDaysLeft === 0 && m.fatigue < 100);
}

function enteredThisWeek(s: Snap): boolean {
  const v = s.progress.entries[String(Math.floor(s.meta.currentDay / DAYS_PER_WEEK))];
  return v !== undefined && (Array.isArray(v) ? v.length > 0 : true);
}

/**
 * 今週の大会の初回案内を始める（ホームを開いたときに呼ぶ）。始めないときは同じ参照を返す。
 * - 基本のチュートリアルを見終えた（スキップした）箱庭だけ。旧セーブ（none）・案内中は始めない。
 * - 月例ですでに今週の登録が済んでいるときは、登録の案内を飛ばして最後の説明だけ出す。
 */
export function startEventTutorial(s: Snap, week: Pick<WeekInfo, 'kind' | 'season'>): Snap {
  const t = s.progress.tutorial;
  if (!t || (t.status !== 'done' && t.status !== 'skipped') || t.event) return s;
  const id = eventTutorialFor(week);
  if (!id || (t.seenEvents ?? []).includes(id)) return s;
  const step = id === 'monthly' && enteredThisWeek(s) ? EVENT_TUTORIALS.monthly.length - 1 : 0;
  return withTutorial(s, { ...t, event: { id, step } });
}

/** 大会の初回案内の文言（実際のルール：tournament.ts・tournamentDay.ts・calendar.json に合わせる）。\n は段落の区切り */
export function eventTutorialText(s: Snap, id: EventTutorialId, key: EventTutorialStep['key']): string {
  const eligibleNote = '出られるのは1歳以上の現役で、治療中・疲労100の子は出られません。';
  const fixedNote = 'ここで得たポイントも直近50週のランキングに入ります。';
  const qualifierPrize =
    '賞金は優勝 60,000／準優勝 40,000／ベスト4 25,000／ベスト8 20,000／ベスト16 15,000 MIL、それより下も 10,000 MIL もらえます。\n' +
    `ポイントは優勝 50・準優勝 30・ベスト4 20・ベスト8 10・ベスト16 5。${fixedNote}\n` +
    eligibleNote;
  const qualifierIntro = (name: string) => `今週の最終日は「${name}」です。地区の現役全員が自動で出場します（登録はいりません）。ランキング上位8体はシードになります。\n`;
  switch (id) {
    case 'monthly':
      if (key === 'intro')
        return (
          '今週の最終日は「月例地区大会」です！ 1・2・4・5・7・8・10月の最終週に開かれる、地区のランキングを決める大会です。\n' +
          '毎週の通常地区大会は賞金だけですが、月例ではランキングのポイントがもらえます。ポイントは直近50週の合計で順位が決まり、16体ごとのランク（A〜G）・地区予選のシード・世界大会の代表選びに使われます。'
        );
      if (key === 'rules')
        return (
          '出るには登録が必要で、自分のランクの大会に出ます。\n' +
          '賞金は「参加数 × ランクの単価（A 5,625〜G 3,375 MIL）」を上位半分で分けます。ポイントはランクが高いほど増えます（A 2倍・B 1.5倍・C 1.2倍）。優勝するとスポンサー（地方企業）が付きます。\n' +
          `試合のたびに疲労が10たまり、怪我をすることもあります。${eligibleNote}`
        );
      if (key === 'open')
        return eligibleActives(s).length > 0
          ? 'さっそく登録してみましょう。下の「大会」を押してください。'
          : `今は出られる現役がいないので、登録はまた今度にしましょう。${eligibleNote}「次へ」で進みます。`;
      if (key === 'enter')
        return eligibleActives(s).length > 0
          ? 'カレンダーで今週（月例）を選び、出す子を選んで「バトルに登録」を押してください。来週より先の大会にも前もって登録できます。'
          : `今は出られる現役がいません。${eligibleNote}「次へ」で進みます。`;
      return '大会は今週の最終日です。「次の週へ」を押すと大会の日にバトルが始まり、作戦を指示しながら戦えます。ランキングは大会画面の「ランキング・成績」で見られます。来月の月例も忘れずに登録しましょう！';
    case 'summer':
      if (key === 'rules') return qualifierPrize;
      return (
        qualifierIntro('夏の全国大会 地区予選') +
        '夏は地区で優勝した1体だけが、翌週（6月第5週）の「夏の全国大会」に出られます。全国大会は優勝 300,000 MIL。出場するだけでスポンサー（中堅企業）の条件になります。疲れを抜いて臨みましょう。'
      );
    case 'autumn':
      if (key === 'rules') return qualifierPrize;
      return (
        qualifierIntro('秋の地区予選') +
        '決勝に残った上位2体は、翌週（9月第4週）の「秋の地域大会」に進みます。地域大会は優勝 150,000／準優勝 90,000／ベスト4 45,000／ベスト8 22,500 MIL（1勝もできないと賞金なし）。'
      );
    case 'winter':
      if (key === 'rules') return qualifierPrize;
      return (
        qualifierIntro('冬の全国大会 地区予選') +
        '上位2体は翌週（11月第4週）の「冬の地域予選」へ。そこで地域ごとの枠（全国32枠を地域の現役数で分けます）に入ると、12月第5週の「冬の全国大会」に出られます。地域予選は優勝 100,000 MIL、全国大会は優勝 300,000 MIL です。'
      );
    case 'spring':
      if (key === 'rules') return `${qualifierPrize}1月に1歳になったばかりの子も出られます。`;
      return (
        qualifierIntro('春の地区予選') +
        '決勝に残った上位2体は、翌週（3月第4週）の「春の地域大会」に進みます。地域大会は優勝 150,000／準優勝 90,000／ベスト4 45,000／ベスト8 22,500 MIL（1勝もできないと賞金なし）。'
      );
  }
}

/**
 * ホームの季節イベント（お花見・繁殖メスの販売など）をまだ出さないか。
 * 4月1日開始では最初の週にイベントが重なるので、育成・大会の案内が済むまで待たせる。
 * 始めた週が過ぎたら、案内の途中でも待たせない（その週だけのイベントを逃さないため）。
 */
export function tutorialHoldsHomeEvents(s: Snap): boolean {
  const t = s.progress.tutorial;
  if (!isTutorialActive(t)) return false;
  if (Math.floor(s.meta.currentDay / DAYS_PER_WEEK) !== Math.floor(t.startDay / DAYS_PER_WEEK)) return false;
  return indexOf(t.step) < indexOf('openBreeding');
}

/**
 * 繁殖用のメスの購入（app/damOffer.ts）をまだ出さないか（2026-12-19 ユーザー指示：まず大会登録 → 大会、そのあとに購入）。
 * 案内中は「繁殖用のメスを迎える」の説明を見終えるまで待たせる。案内を進めないまま4週たったら待たせない。
 */
export function tutorialHoldsDamOffer(s: Snap): boolean {
  const t = s.progress.tutorial;
  if (!isTutorialActive(t)) return false;
  if (Math.floor(s.meta.currentDay / DAYS_PER_WEEK) - Math.floor(t.startDay / DAYS_PER_WEEK) >= 4) return false;
  return t.opening === true || indexOf(t.step) <= indexOf('buyDam');
}

// ───────────────────────── 文言 ─────────────────────────

/**
 * 1週進めるのに使うチケットの数（時間進行チケット weekTickets.ts、2026-12-20）。
 * null にすると「1週進める」の案内で消費の説明を出さない。
 */
export const WEEK_TOKEN_COST: number | null = WEEK_TICKET_COST;

/** チュートリアルで試しに買うグッズ（2026-12-20 ユーザーの例「試しにXXXリングを買ってみましょう」）。800 MIL・戦術のタブ */
export const TUTORIAL_GOODS_ID = 'crit_ring';

/** ステップの説明の板（能力の見かたなど）。無いステップは null */
export function tutorialBoard(id: TutorialStepId): { title: string; rows: readonly (readonly [string, string])[] } | null {
  if (id === 'stats') return { title: '8つの能力と技の種類', rows: [...STAT_GUIDE.map((r) => [r.name, r.short] as const), ...SKILL_KIND_GUIDE.slice(0, 2).map((r) => [r.name, r.short] as const)] };
  return null;
}

/** ステップの説明文（箱庭の状態で変わる）。\n は段落の区切り（画面では改行して見せる） */
export function tutorialText(s: Snap, id: TutorialStepId, tokenCost: number | null = WEEK_TOKEN_COST): string {
  const day = s.meta.currentDay;
  const inSeason = isBreedingSeason(day);
  const pregnancy = (s.progress.pregnancies ?? [])[0];
  const hasDam = s.monsters.some((m) => m.lifeStage === 2 && m.sex === 1);
  const juveniles = countTutorialJuveniles(s);
  const slotFree = juveniles < JUVENILE_SLOT_MAX;
  switch (id) {
    case 'welcome':
      return '今日からよろしくお願いします！ 牧場の1年を、実際に動かしながら案内しますね。育成 → 大会 → グッズ → 1週進める → 種付け → 写真から誕生 の順に見ていきましょう。';
    case 'openTraining':
      return 'まずは育成です。下の「育成」を押してください。';
    case 'stats':
      return '練習の前に、能力の見かたを覚えましょう。モンスターには8つの能力があります。\n技には「物理技」と「特殊技」があります。物理技（体を使う技）は筋力で強くなり、相手の頑丈さで弱まります。特殊技（離れて撃つ技が多い）は知力で強くなり、相手の精神力で弱まります。\n今の値は練習で伸び、「潜在」の値が伸びられる上限です。くわしい説明は、あとでもホームの「システム」→「パラメータの説明」で見られます。';
    case 'choosePlan':
      return '伸ばしたい能力の「軽・普・強」を押すと、今週の練習が決まります。強いほどよく伸びますが、疲労もたまります。疲れたら「休養」、迷ったら「おまかせ」で大丈夫です。';
    case 'openTournament':
      return '練習が決まりました！ 次は大会です。この画面の「大会に登録」か、ホームの「大会」を押してください。';
    case 'enterTournament':
      return '大会は毎週の最終日に開かれます。カレンダーで今週を選び、出す子を選んで「バトルに登録」を押しましょう。賞金とランキングのポイントがもらえます。';
    case 'openShop':
      return '大会の前に、グッズで準備しましょう。グッズを装備すると、バトルで能力が上がったり、特別な効果が出たりします。ホームの上の「SHOP」を押してください。';
    case 'buyGoods': {
      const g = goodsById(TUTORIAL_GOODS_ID);
      return g
        ? `試しに「${g.name}」を買ってみましょう。「${g.category}」のタブにあります（${g.description}、${g.price.toLocaleString()} MIL）。「${g.price.toLocaleString()} MIL で買う」を押してください。` +
            (s.meta.playerMil < g.price ? '\n今はお金が足りないので、「次へ」で進みましょう。' : '')
        : 'グッズを1つ買ってみましょう。';
    }
    case 'equipGoods':
      return s.monsters.some((m) => m.lifeStage === 1)
        ? '買ったグッズは、右の「持っているグッズ」に入ります。「○○に装備」を押して、現役の子に着けましょう。\n装備できるのは1体に1個まで。大会に1回出るたびに耐久が1減り、0になると壊れます。持ち物はホームの上の「持ち物」でも確かめられます。'
        : '買ったグッズは、右の「持っているグッズ」に入ります。今は現役の子がいないので装備はまた今度。「次へ」で進みます。';
    case 'advanceWeek':
      return (
        '「次の週へ」を押すと1週間進み、決めた練習をして、登録した大会の日にはバトルが始まります。進めるたびに自動でセーブされます。' +
        (tokenCost === null
          ? ''
          : `\n1週進めるごとに時間進行チケットを${tokenCost}枚使います。残りの枚数は「次の週へ」の上に出ています（毎日${WEEK_TICKET_DAILY}枚もらえて、${WEEK_TICKET_MAX}枚まで持てます）。押す前に、育成と大会の登録を確かめましょう。`)
      );
    case 'buyDam': {
      // 繁殖メスの販売は1年目に1回だけ（app/damOffer.ts の needsDamOffer と同じ条件。core から app は読めない）
      const offerPending = !s.progress.damOfferDone && day < DAYS_PER_YEAR;
      const head = '大会おつかれさまでした！ ここからは、次の世代を育てる「繁殖」の話です。\n';
      if (offerPending)
        return (
          head +
          'ちょうど近所の牧場主さんが、引退した繁殖用のメスを紹介してくれるそうです。メスを1体迎えると、繁殖牧場の母として、この春のうちに種付けができます。\n' +
          '「次へ」を押すと紹介が始まります。買わずに断ることもできますよ。'
        );
      return hasDam
        ? head + '繁殖牧場にいるメスが母になり、ほかの牧場の種牡（父）と種付けして子を産みます。'
        : head + '今は母になるメスが繁殖牧場にいません。12月に現役のメスを引退させると、繁殖牧場に入って次の春から母になれます。';
    }
    case 'openBreeding':
      return inSeason
        ? '4月第1週〜5月最終週は種付けの季節です。「誕生」を押して「交配」を選んでください。'
        : '種付けができるのは4月第1週〜5月最終週だけです。今は期間外ですが、画面を見ておきましょう。「誕生」を押して「交配」を選んでください。';
    case 'breed':
      if (!inSeason) return '右で母と父を選ぶと、血統の相性や近い血の重なりが分かります。種付けできるのは4月第1週〜5月最終週です。季節が来たら試してみましょう。「次へ」で進みます。';
      if (!hasDam) return '今は母になるメスが繁殖牧場にいないので、種付けはできません。12月に現役のメスを引退させると、次の春から種付けできます。「次へ」で進みます。';
      return '右で母と父を選び、相性を見て「種付けする」を押します。父の配合料は一覧の下ほど安いので、所持金と相談しましょう。くわしい配合の話は記録室で。';
    case 'birth':
      if (pregnancy) return `${pregnancy.damName} の子は ${birthDateLabel(pregnancy.dueDay)} に生まれます。生まれた子は幼年として牧場で育ち、次の年の1月に1歳になると大会に出られます。`;
      return (
        '春に種付けした子は、次の年の3月最終週に生まれます' +
        (inSeason ? `（今種付けすると ${birthDateLabel(dueDayFor(day))}）` : '') +
        '。生まれた子は幼年として牧場で育ち、その次の年の1月に1歳になると大会に出られます。'
      );
    case 'openPhotoBirth':
      return slotFree
        ? '仲間は写真からも生まれます。実際に1体迎えてみましょう。「誕生」を押して「写真から誕生」を選んでください。'
        : `仲間は写真からも生まれますが、今は幼年枠がいっぱい（${juveniles} / ${JUVENILE_SLOT_MAX}）なので迎えられません。幼年が1歳になって現役に上がると空きます。「次へ」で進みます。`;
    case 'photoRegister':
      return (
        (slotFree
          ? '「カメラで撮る」か「ファイルから選ぶ」で写真を選び、「解析スタート」を押します。\n生まれたら名前を付けて「幼年枠に登録する」を押しましょう。やめるときは「次へ」で先へ進めます。\n'
          : '今は幼年枠がいっぱいなので、写真から誕生は枠が空いてから試してみましょう。\n「次へ」で進みます。\n') +
        '属性は写真の色で、顔つきは写真の雰囲気で決まり、種族は写真ごとに決まります。同じ写真なら同じ姿ですが、能力は生まれるたびに変わります。\n' +
        `1回に写真コインを${PHOTO_COIN_COST}枚使います（ログインした日に${PHOTO_COIN_DAILY}枚もらえて、${PHOTO_COIN_MAX}枚まで持てます）。お金はかからず、日付も進みません。幼年枠は交配で生まれた子と共通で${JUVENILE_SLOT_MAX}体まで（今 ${juveniles} / ${JUVENILE_SLOT_MAX}）。写真は読み取ったらすぐ消え、保存されません。`
      );
    case 'finish':
      return '毎週「育成」と「大会」を決めて「次の週へ」。これが基本の流れです。春には種付け、写真から誕生はいつでもできます。もう一度見たいときは「システム」からどうぞ。';
  }
}
