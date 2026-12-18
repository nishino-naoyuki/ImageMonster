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
import type { Snap } from './dayProcessor.ts';
import { birthDateLabel, dueDayFor, isBreedingSeason } from './breedingCycle.ts';
import { DAYS_PER_WEEK } from './rules.ts';

/** 写真誕生の幼年枠（app/photoBirth.ts の JUVENILE_SLOT_MAX・countJuveniles と同じ。core から app は読めないので同じ数え方を持つ） */
const JUVENILE_SLOT_MAX = 3;
function countTutorialJuveniles(s: Snap): number {
  return s.monsters.filter((m) => m.lifeStage === 0 && m.centerId === s.playerCenter.centerId).length;
}

export type TutorialStepId =
  | 'welcome'
  | 'openTraining'
  | 'choosePlan'
  | 'openTournament'
  | 'enterTournament'
  | 'advanceWeek'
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
  | 'advanceWeek'
  | 'openBreeding'
  | 'breed'
  | 'openPhotoBirth'
  | 'photoRegister';

/** 案内を出す画面（App の Screen のうち、チュートリアルで使うもの） */
export type TutorialScreen = 'home' | 'training' | 'tournament' | 'breeding' | 'photoBirth';

export interface TutorialState {
  /** none：始めていない（旧セーブ）／active：案内中／done：最後まで見た／skipped：スキップした */
  status: 'none' | 'active' | 'done' | 'skipped';
  step: TutorialStepId;
  /** 始めた日（通算日） */
  startDay: number;
}

export interface TutorialStep {
  id: TutorialStepId;
  /** 大きな区切り（1〜5）。あいさつ・おわりは 0 */
  chapter: 0 | 1 | 2 | 3 | 4 | 5;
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
  { id: 'choosePlan', chapter: 1, screens: ['training'], speaker: 1, title: '育成：今週の行動を選ぶ', waitFor: 'choosePlan', goTo: 'ホームの「育成」を開いてください' },
  { id: 'openTournament', chapter: 2, screens: ['home', 'training'], speaker: 1, title: '大会：画面を開く', waitFor: 'openTournament', goTo: 'ホームの「大会」を開いてください' },
  { id: 'enterTournament', chapter: 2, screens: ['tournament'], speaker: 1, title: '大会：登録する', waitFor: 'enterTournament', goTo: 'ホームの「大会」を開いてください' },
  { id: 'advanceWeek', chapter: 3, screens: ['home'], speaker: 1, title: '1週進める', waitFor: 'advanceWeek', goTo: 'ホームに戻って「次の週へ」を押してください' },
  { id: 'openBreeding', chapter: 4, screens: ['home'], speaker: 2, title: '種付け：画面を開く', waitFor: 'openBreeding', goTo: 'ホームの「誕生」→「交配」を開いてください' },
  { id: 'breed', chapter: 4, screens: ['breeding'], speaker: 2, title: '種付け：父と母を選ぶ', waitFor: 'breed', goTo: 'ホームの「誕生」→「交配」を開いてください' },
  { id: 'birth', chapter: 4, screens: ['home', 'breeding'], speaker: 2, title: '出産の時期', goTo: 'ホームに戻ってください' },
  { id: 'openPhotoBirth', chapter: 5, screens: ['home'], speaker: 2, title: '写真から誕生：画面を開く', waitFor: 'openPhotoBirth', goTo: 'ホームに戻ってください' },
  // ホームでも出す：写真を選ばずに戻ったとき・幼年枠がいっぱいのときに「次へ」で先へ進めるように
  { id: 'photoRegister', chapter: 5, screens: ['photoBirth', 'home'], speaker: 2, title: '写真から誕生：1体迎える', waitFor: 'photoRegister', goTo: 'ホームに戻ってください' },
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

/** 今のステップ（案内中でなければ null） */
export function currentTutorialStep(t: TutorialState | undefined): TutorialStep | null {
  if (!isTutorialActive(t)) return null;
  return TUTORIAL_STEPS[indexOf(t.step)] ?? null;
}

/** 次のステップへ。最後のステップなら完了にする */
export function nextTutorialStep(t: TutorialState): TutorialState {
  if (!isTutorialActive(t)) return t;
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

/** 操作を箱庭に反映する。進まないときは同じ参照を返す（保存が要るかの判定に使う） */
export function tutorialAct(s: Snap, action: TutorialAction): Snap {
  return s.progress.tutorial ? withTutorial(s, applyTutorialAction(s.progress.tutorial, action)) : s;
}
export function tutorialNext(s: Snap): Snap {
  return s.progress.tutorial ? withTutorial(s, nextTutorialStep(s.progress.tutorial)) : s;
}
export function tutorialSkip(s: Snap): Snap {
  return s.progress.tutorial ? withTutorial(s, skipTutorial(s.progress.tutorial)) : s;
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

// ───────────────────────── 文言 ─────────────────────────

/**
 * 1週進めるのに使うトークンの数。トークン制はまだゲームに入っていないので null（案内でも触れない）。
 * トークン制を入れるときに数を入れると、「1週進める」の案内に消費の説明が出る。
 */
export const WEEK_TOKEN_COST: number | null = null;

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
      return '今日からよろしくお願いします！ 牧場の1年を、実際に動かしながら案内しますね。育成 → 大会 → 1週進める → 種付け → 写真から誕生 の順に見ていきましょう。';
    case 'openTraining':
      return 'まずは育成です。下の「育成」を押してください。';
    case 'choosePlan':
      return '伸ばしたい能力の「軽・普・強」を押すと、今週の練習が決まります。強いほどよく伸びますが、疲労もたまります。疲れたら「休養」、迷ったら「おまかせ」で大丈夫です。';
    case 'openTournament':
      return '練習が決まりました！ 次は大会です。この画面の「大会に登録」か、ホームの「大会」を押してください。';
    case 'enterTournament':
      return '大会は毎週の最終日に開かれます。カレンダーで今週を選び、出す子を選んで「バトルに登録」を押しましょう。賞金とランキングのポイントがもらえます。';
    case 'advanceWeek':
      return (
        '「次の週へ」を押すと1週間進み、決めた練習をして、登録した大会の日にはバトルが始まります。進めるたびに自動でセーブされます。' +
        (tokenCost === null ? '' : `1週進めるごとにトークンを${tokenCost}つ使います。押す前に、育成と大会の登録を確かめましょう。`)
      );
    case 'openBreeding':
      return inSeason
        ? '4月第1週〜5月最終週は種付けの季節です。「誕生」を押して「交配」を選んでください。'
        : '種付けができるのは4月第1週〜5月最終週だけです。今は期間外ですが、画面を見ておきましょう。「誕生」を押して「交配」を選んでください。';
    case 'breed':
      if (!inSeason) return '右で母と父を選ぶと、相性や生まれそうな種族が分かります。種付けできるのは4月第1週〜5月最終週です。季節が来たら試してみましょう。「次へ」で進みます。';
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
