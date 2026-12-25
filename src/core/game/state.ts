/**
 * S05〜S11 の進行データ（セーブに保存する。2026-12-12 追加、旧セーブには無い）。
 * WorldSnapshot.progress に入る。CPU箱庭（全国の現役）・大会成績・お金の記録・所持グッズなど。
 */
import type { PedigreeEntry } from '../genetics/pedigreeService.ts';
import type { GrowthType, MonsterEntity, StatTuple8 } from '../types/monster.ts';
import type { DexState } from './dex.ts';
import type { PhotoCoinState } from './photoCoins.ts';
import type { AmuletGrade, AmuletStock, RivalState } from './rival.ts';
import type { Intensity, SponsorTier } from './rules.ts';
import type { TutorialState } from './tutorial.ts';
import type { WeekTicketState } from './weekTickets.ts';

/** 成績の記録1件（直近50週ランキング用）。w=通算週、p=ポイント×10、m=賞金、e=ポイント対象大会か */
export interface ResultEntry {
  w: number;
  p: number;
  m: number;
  e: 0 | 1;
  /** その大会の試合数・勝利数（今季戦績用。旧データは未設定） */
  n?: number;
  v?: number;
}

/** CPU（全国の他トレセン）の個体。軽量に持つ（外見は種族の標準顔で描く【仮決め】） */
export interface CpuMonster {
  id: string;
  name: string;
  speciesId: string;
  attrId: number;
  sex: 0 | 1;
  district: string;
  birthDay: number;
  lifespanDays: number;
  growthType: GrowthType;
  pot: StatTuple8;
  cur: StatTuple8;
  fatigue: number;
  injuryDays: number;
  /** CPU区分 0:弱小 1:通常 2:中堅 3:強豪（§6.3.17 C） */
  tier: 0 | 1 | 2 | 3;
  skillIds: number[];
  /** 引退して繁殖入りしたら true（外部の種親候補） */
  retired: boolean;
  lineageId: number;
  constitution: 0 | 1 | 2 | 3 | 4;
  hist: ResultEntry[];
  matches: number;
  wins: number;
  titles: string[];
  /** プレイヤーから移籍した個体（売却）のとき元の個体情報を持つ */
  fromPlayer?: { centerName: string; soldDay: number };
  /** 引退日（繁殖入り）・最後に配合した日 */
  retiredDay?: number;
  lastBredDay?: number;
  /** ライバルのエース（rival.ts）。出られる大会に必ず出る。旧データには無い */
  rivalId?: string;
  /** 担当トレーナーの ID（ライバルのエースだけ。無ければ ID から決める） */
  trainerId?: string;
  /** 戦い方の賢さを決めて持つ（ライバルのエース）。無ければ区分から決める */
  tactics?: number;
  /**
   * 両親（CPU の種付けで生まれた子だけ、DEC-20261220-16）。無ければ親を持たない個体（血統は擬似血統で見せる）。
   * 祖先は progress.cpuAncestors に残す
   */
  sireId?: string;
  damId?: string;
  /** 配合で決まった成長5パラメータ・安定度・因子（無ければ成長型の標準値・3・0） */
  growthParams?: [number, number, number, number, number];
  stability?: 1 | 2 | 3 | 4 | 5;
  factorMask32?: number;
}

/** CPU 牧場の出産待ち（DEC-20261220-16）：4月に種付けし、dueDay（翌年3月最終週）に child が生まれる */
export interface CpuPregnancy {
  dueDay: number;
  child: CpuMonster;
}

/** 箱庭からいなくなった他牧場の子のうち、地域大会以上で優勝した子の短い記録（産駒実績に出す。cpuOffspringLog.ts、2026-12-21） */
export interface CpuOffspringRecord {
  id: string;
  name: string;
  sex: 0 | 1;
  speciesId: string;
  attrId: number;
  birthDay: number;
  sireId: string | null;
  damId: string | null;
  matches: number;
  wins: number;
  titles: string[];
  /** いなくなった日と理由 */
  endDay: number;
  reason: '引退' | '死亡';
}

/** 父ごとの、いなくなった他牧場の子（一覧に出さない子）の数と勝敗の合計（cpuOffspringLog.ts、2026-12-21） */
export type CpuOffspringStats = Record<string, { count: number; matches: number; wins: number }>;

export type PlanKind = 'auto' | 'train' | 'skill' | 'rest' | 'media';

/** 個体ごとの「毎日の行動」予定（S05 で選ぶ。未設定は「おまかせ」） */
export interface DailyPlan {
  kind: PlanKind;
  stat?: number;
  intensity?: Intensity;
  skillId?: number;
  mediaId?: string;
}

export interface LedgerEntry {
  day: number;
  amount: number;
  label: string;
}

export interface SponsorContract {
  tier: SponsorTier;
  startDay: number;
  endDay: number;
}

export interface OwnedGoods {
  uid: string;
  goodsId: string;
  durability: number;
  equippedTo: string | null;
}

export interface CareerStats {
  matches: number;
  wins: number;
  titles: string[];
  best: string | null;
  /** 生涯最高実績の強さ評価（§1.76 の表、0〜100） */
  bestScore: number;
  /** 産駒の実績ポイント（§1.78 の暫定表、繁殖評価用） */
  progenyPt: number;
}

export type RecordReason = '売却' | '死亡' | '引退';

/** 記録室（S11）のアーカイブ1件：売却・死亡した自牧場の個体 */
export interface ArchiveRecord {
  monsterId: string;
  name: string;
  speciesId: string;
  attrId: number;
  sex: 0 | 1;
  birthDay: number;
  endDay: number;
  reason: RecordReason;
  generation: number;
  career: CareerStats;
  prizeTotal: number;
  /** 売却先（移籍先の地区） */
  destination?: string;
}

/** 殿堂（S11）：全国大会・世界大会などの優勝記録【仮決め：全国以上の優勝で殿堂入り】 */
export interface HallEntry {
  monsterId: string;
  name: string;
  speciesId: string;
  title: string;
  day: number;
}

export interface MediaOffer {
  id: string;
  mediaId: string;
  monsterId: string;
  offeredDay: number;
  expiresDay: number;
}

export interface StaffCandidate {
  staffId: string;
  role: 1 | 2;
  name: string;
  overallRank: 0 | 1 | 2 | 3 | 4 | 5;
  coachingScores: number[];
  directorRanks: [0 | 1 | 2 | 3 | 4 | 5, 0 | 1 | 2 | 3 | 4 | 5, 0 | 1 | 2 | 3 | 4 | 5] | null;
  monthlySalary: number;
}

/** 予選を勝ち上がった個体（季節ごと） */
export interface QualifierPass {
  key: string;
  ids: { id: string; district: string; place: number; pts: number }[];
}

/** 大会の結果（プレイヤーが出た大会のみ詳しく残す） */
export interface PlayerTournamentRecord {
  day: number;
  title: string;
  monsterId: string;
  monsterName: string;
  placeLabel: string;
  prize: number;
  points10: number;
  matches: number;
  wins: number;
}

/**
 * 種付け済みで出産を待っている配合（DEC-20261212-37）。子の能力・外見は種付けの日に決まり、
 * dueDay（翌年3月最終週の1日目）に幼年枠へ入る。
 */
export interface Pregnancy {
  damId: string;
  damName: string;
  sireId: string;
  sireName: string;
  bredDay: number;
  dueDay: number;
  child: MonsterEntity;
  /** 母に持たせた能力アップお守り（rival.ts）。子の潜在能力にはもう効いている。配合が取り消されたら返す */
  amulet?: AmuletGrade;
}

export interface GameProgress {
  version: 1;
  cpu: CpuMonster[];
  cpuSeq: number;
  plans: Record<string, DailyPlan>;
  /** 大会エントリー：通算週 → 出る個体ID */
  /** 値は個体IDの配列（複数の現役、DEC-20261212-50）。旧データは1体の ID（文字列） */
  entries: Record<string, string | string[]>;
  playerHist: Record<string, ResultEntry[]>;
  careers: Record<string, CareerStats>;
  tournamentLog: PlayerTournamentRecord[];
  ledger: LedgerEntry[];
  sponsors: SponsorContract[];
  /** スポンサー条件の達成記録（tier → 最後に達成した日） */
  sponsorAchieved: Partial<Record<SponsorTier, number>>;
  goods: OwnedGoods[];
  goodsSeq: number;
  archive: ArchiveRecord[];
  hall: HallEntry[];
  mediaOffers: MediaOffer[];
  staffMarket: StaffCandidate[];
  staffMarketWeek: number;
  qualifiers: QualifierPass[];
  /** 年1回（第1週）の地区別現役数の集計（通常地区大会の原資配分用） */
  census: { year: number; counts: Record<string, number>; national: number } | null;
  /** 技習得の進み（個体ID → 技ID・日数） */
  skillProgress: Record<string, { skillId: number; days: number; /** 習得判定の失敗回数（DEC-20261213-14） */ fails?: number }>;
  /** 救済イベント（§1.85）を出したか */
  rescueOffered: boolean;
  /** 1歳になって選抜を待っている幼年の通知済みID */
  selectionNotified: string[];
  /** メディア出演区分ごとの初回オファー済み（個体ID → 出演ID） */
  mediaFirst: Record<string, string[]>;
  /** 最後に月初処理（給与・スポンサーなど）をした日 */
  lastMonthlyDay: number;
  /** ゲーム開始イベント（現役モンスターを譲ってもらう、DEC-20261212-19）を済ませたか。旧データには無い */
  starterGiven?: boolean;
  /** 出産待ちの配合（DEC-20261212-37）。旧データには無い */
  pregnancies?: Pregnancy[];
  /** CPU の出産予定：dueDay に地区ごとの数だけ生まれる（12月に引退した数、DEC-20261212-39）。旧データには無い */
  cpuBirths?: { dueDay: number; counts: Record<string, number> }[];
  /** CPU 牧場の出産待ち（DEC-20261220-16）。旧データには無い */
  cpuPregnancies?: CpuPregnancy[];
  /** CPU 牧場の種付けを済ませた年（0 始まりの年。DEC-20261220-16）。旧データには無い */
  cpuBreedYear?: number;
  /** CPU の子の血統のために残す祖先（CPU の親になった個体と、その祖先。DEC-20261220-16）。旧データには無い */
  cpuAncestors?: PedigreeEntry[];
  /** 引退・寿命でいなくなった他牧場の子の記録（産駒実績用、2026-12-21）。旧データには無い */
  cpuOffspringLog?: CpuOffspringRecord[];
  /** いなくなった他牧場の子のうち、記録を残さない子の父ごとの数と勝敗の合計（2026-12-21）。旧データには無い */
  cpuOffspringStats?: CpuOffspringStats;
  /** 1年目4月の繁殖用メス販売イベント（DEC-20261212-38）を済ませたか。旧データには無い */
  damOfferDone?: boolean;
  /** 12月の幼年売却イベント（DEC-20261212-42）を済ませた年。旧データには無い */
  juvenileSaleYear?: number;
  /** 12月の「年末の処遇」画面（DEC-20261212-51）を済ませた年。旧データには無い */
  yearEndReviewYear?: number;
  /** まだ誕生シーン（強制イベント、DEC-20261212-44）を見せていない自牧場の子の ID。旧データには無い */
  birthScenes?: string[];
  /**
   * その年の年初（1月第1週の1日目）の能力値（DEC-20261212-47）。年の途中で加わった個体は加わった日の値。
   * 成長が分かるよう、育成・詳細画面で今の値と並べて出す。旧データには無い
   */
  yearStartStats?: { year: number; stats: Record<string, StatTuple8> };
  /**
   * 済ませたイベント（docs/design/18_イベント一覧.md、DEC-20261213-07）。k=イベントのキー、w=済ませた週（通算週）。
   * 旧データには無い
   */
  eventLog?: { k: string; w: number }[];
  /** デバッグ画面で予約したイベント（すぐ出す、?debug=1 のときだけ）。旧データには無い */
  debugEvent?: string;
  /** ゲーム開始イベントで譲ってもらった子と、譲ってくれた人（イベント画面 EV-G01 で見せる）。旧データには無い */
  starterGift?: { monsterId: string; giver: string };
  /** チュートリアルの進行（tutorial.ts）。旧データには無い（ensureProgress が「出さない」状態を補う） */
  tutorial?: TutorialState;
  /** モンスター図鑑（dex.ts、DEC-20261218-02）。旧データには無い（syncDex が作る） */
  dex?: DexState;
  /** 写真コイン（photoCoins.ts、DEC-20261218-06）。旧データには無い（ログインの配布で作る） */
  photoCoins?: PhotoCoinState;
  /** ライバル牧場（rival.ts、docs/design/27）。旧データには無い */
  rival?: RivalState;
  /** 能力アップお守りの数（ライバルを倒したときだけもらえる）。旧データには無い */
  amulets?: AmuletStock;
  /** 能力アップお守りを一度でももらったか（もらうまで画面に出さない、2026-12-20） */
  amuletsSeen?: boolean;
  /** 時間進行チケット（weekTickets.ts、2026-12-20）。旧データには無い（ログインの配布で作る） */
  weekTickets?: WeekTicketState;
  /** 配合の方法が分かった希少種の種族 ID（rareRecipeEvents.ts、2026-12-20）。旧データには無い */
  rareRecipes?: string[];
}
