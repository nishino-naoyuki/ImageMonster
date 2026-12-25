import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { formatHudWeek, formatWeekBand, type DayAdvanceOutcome } from '../../app/gameSession.ts';
import { JUVENILE_SLOT_MAX, countJuveniles } from '../../app/photoBirth.ts';
import { PHOTO_COIN_MAX, photoCoinsOf } from '../../core/game/photoCoins.ts';
import { WEEK_TICKET_COST, WEEK_TICKET_DAILY, WEEK_TICKET_MAX, weekTicketsOf } from '../../core/game/weekTickets.ts';
import { dayToCalendarDate, type WorldSnapshot } from '../../core/types/world.ts';
import {
  S03_BACKGROUND,
  S03_FACILITY_LAYERS,
  facilityImage,
  facilityRect
} from '../layout/s03Layout.ts';
import '../styles/s03.css';
import { SkillListModal } from '../components/SkillListModal.tsx';
import { RanchWalkers } from '../ranch/RanchWalkers.tsx';
import { PhotoCoinIcon, TicketIcon } from '../components/ItemIcons.tsx';
import { StatGuideModal, TypeChartModal } from '../components/SystemGuides.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { ranchBackgroundUrl } from '../ranch/ranchBackground.ts';
import { playSe } from '../sound.ts';

/**
 * S03 ホーム（メイン画面）。2026-12-11 作り直し。
 * - 構図：施設5つを見渡す引いた構図（DEC-20261211-06）。全景の下絵＋施設ごとの Lv 別画像（DEC-08）。
 * - 自分のモンスターが歩く（DEC-20261213-13、DEC-20261212-13 の「置かない」を変更）：現役は道、幼年は育成牧場、引退は繁殖繋養施設。
 * - 上部 HUD：ロゴ／施設名／日付／所持MIL／SHOP／システム（DEC-05、SHOP はシステムのそば DEC-20261212-15）。
 * - 下部：次の週へ／育成／大会／誕生／経営／記録室。
 *   【暫定】育成ボタン（DEC-20261212-14）の位置・並び順は未決のため、「次の週へ」の右に仮置きしている。
 *   ほかの5ボタンの並びは DEC-05 のとおり。見た目は S03 モックに合わせた。
 * - 「次の週へ」1回で1週進む（DEC-20261212-18、DEC-20261212-13 の1日送りを置き換え）。進めたら自動セーブする。
 * - 「誕生」は「写真から誕生（S04）」と「交配（S09）」を選ぶメニューを開く（交配は誕生から入る：DEC-20261211-14）。
 * - 育成（S05）・大会（S07）・経営（S10）・記録室（S11）・SHOP は 2026-12-12 につないだ。週の途中の大会の日に S08 へ進む。
 *   【仮置き】メニューの見た目はモック未作成のため S03 のモーダルを流用。
 */

const LOGO_URL = '/assets/logo_hud.png';

/** 下絵の確認用：?bgregion=normitia&bgmonth=1 で地域・月を差し替えて見る（セーブは変えない） */
const BG_PREVIEW = (() => {
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search);
  const m = Number(q?.get('bgmonth'));
  return { region: q?.get('bgregion') ?? undefined, month: m >= 1 && m <= 12 ? m : undefined };
})();

export type HomeTarget = 'training' | 'tournament' | 'breeding' | 'management' | 'records' | 'shop' | 'monsters' | 'items';

function NextDayIcon() {
  return (
    <svg width="50" height="40" viewBox="0 0 50 40" aria-hidden="true">
      <path d="M4 4l20 16L4 36z" fill="#ffe066" stroke="#0f1b33" stroke-width="3.5" stroke-linejoin="round" />
      <path d="M24 4l20 16-20 16z" fill="#ffe066" stroke="#0f1b33" stroke-width="3.5" stroke-linejoin="round" />
    </svg>
  );
}

function TrainingIcon() {
  return (
    <svg width="48" height="40" viewBox="0 0 48 40" aria-hidden="true">
      <rect x="15" y="17" width="18" height="6" rx="2" fill="#ffffff" stroke="#0f1b33" stroke-width="3" />
      <rect x="7" y="8" width="9" height="24" rx="3" fill="#ffffff" stroke="#0f1b33" stroke-width="3" />
      <rect x="32" y="8" width="9" height="24" rx="3" fill="#ffffff" stroke="#0f1b33" stroke-width="3" />
      <rect x="2" y="13" width="6" height="14" rx="2" fill="#ffe066" stroke="#0f1b33" stroke-width="3" />
      <rect x="40" y="13" width="6" height="14" rx="2" fill="#ffe066" stroke="#0f1b33" stroke-width="3" />
    </svg>
  );
}

function TrophyIcon() {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true">
      <path d="M13 6h20v10a10 10 0 0 1-20 0z" fill="#ffc21a" stroke="#0f1b33" stroke-width="3" stroke-linejoin="round" />
      <path d="M13 9H7a5 5 0 0 0 6 9M33 9h6a5 5 0 0 1-6 9" fill="none" stroke="#0f1b33" stroke-width="3" stroke-linecap="round" />
      <path d="M23 26v7M16 40h14l-2-7H18z" fill="#ffc21a" stroke="#0f1b33" stroke-width="3" stroke-linejoin="round" />
    </svg>
  );
}

function EggIcon() {
  return (
    <svg width="40" height="48" viewBox="0 0 40 48" aria-hidden="true">
      <path d="M20 3C10 3 4 18 4 29a16 16 0 0 0 32 0C36 18 30 3 20 3z" fill="#ffffff" stroke="#0f1b33" stroke-width="3" />
      <circle cx="14" cy="22" r="3.5" fill="#3fb4ff" />
      <circle cx="25" cy="31" r="4.5" fill="#3fb4ff" />
      <circle cx="27" cy="17" r="2.5" fill="#3fb4ff" />
      <circle cx="13" cy="35" r="2.5" fill="#3fb4ff" />
    </svg>
  );
}

function HouseIcon() {
  return (
    <svg width="46" height="44" viewBox="0 0 46 44" aria-hidden="true">
      <path d="M8 18v22h30V18L23 7z" fill="#ffffff" stroke="#0f1b33" stroke-width="3" stroke-linejoin="round" />
      <path d="M4 20L23 5l19 15" fill="none" stroke="#0f1b33" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="18" y="26" width="10" height="14" fill="#2f6fd6" stroke="#0f1b33" stroke-width="2.5" />
      <rect x="11" y="22" width="6" height="6" fill="#8fd8ff" stroke="#0f1b33" stroke-width="2" />
      <rect x="29" y="22" width="6" height="6" fill="#8fd8ff" stroke="#0f1b33" stroke-width="2" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg width="50" height="40" viewBox="0 0 50 40" aria-hidden="true">
      <path d="M25 9C19 5 10 4 4 6v28c6-2 15-1 21 3 6-4 15-5 21-3V6c-6-2-15-1-21 3z" fill="#fff3d6" stroke="#0f1b33" stroke-width="3" stroke-linejoin="round" />
      <path d="M25 9v28" stroke="#0f1b33" stroke-width="3" />
      <path d="M9 13c4-1 8-1 11 1M9 19c4-1 8-1 11 1M30 14c3-2 7-2 11-1M30 20c3-2 7-2 11-1" stroke="#c49a5a" stroke-width="2" stroke-linecap="round" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="6" width="26" height="23" rx="5" fill="#ffffff" stroke="#0f1b33" stroke-width="2.5" />
      <rect x="3" y="6" width="26" height="8" rx="4" fill="#ef4444" stroke="#0f1b33" stroke-width="2.5" />
      <path d="M10 3v6M22 3v6" stroke="#0f1b33" stroke-width="3" stroke-linecap="round" />
      <path d="M9 19h4M15 19h4M21 19h2M9 24h4M15 24h4" stroke="#0f1b33" stroke-width="2.4" stroke-linecap="round" />
    </svg>
  );
}

function CoinIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="#f5b400" stroke="#0f1b33" stroke-width="2.5" />
      <circle cx="16" cy="16" r="8.5" fill="#ffd426" stroke="#c98a00" stroke-width="2" />
      <path d="M13 12.5h6M16 12v8M13 16h6" stroke="#9a6200" stroke-width="2.4" stroke-linecap="round" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0f1b33" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

function MenuIcon(props: { open: boolean }) {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0f1b33" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
      {props.open ? (
        <path d="M6 6l12 12M18 6L6 18" />
      ) : (
        <path d="M4 7h16M4 12h16M4 17h16" />
      )}
    </svg>
  );
}

function PawIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
      <ellipse cx="12" cy="16" rx="5.5" ry="4.5" fill="#ff8a1f" stroke="#0f1b33" stroke-width="2" />
      <circle cx="5.5" cy="10" r="2.4" fill="#ff8a1f" stroke="#0f1b33" stroke-width="2" />
      <circle cx="9.5" cy="5.5" r="2.4" fill="#ff8a1f" stroke="#0f1b33" stroke-width="2" />
      <circle cx="14.5" cy="5.5" r="2.4" fill="#ff8a1f" stroke="#0f1b33" stroke-width="2" />
      <circle cx="18.5" cy="10" r="2.4" fill="#ff8a1f" stroke="#0f1b33" stroke-width="2" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 8h14l-1.2 12.2a1.5 1.5 0 0 1-1.5 1.3H7.7a1.5 1.5 0 0 1-1.5-1.3z" fill="#ff8a1f" stroke="#0f1b33" stroke-width="2.2" stroke-linejoin="round" />
      <path d="M9 10V6.5a3 3 0 0 1 6 0V10" fill="none" stroke="#0f1b33" stroke-width="2.2" stroke-linecap="round" />
    </svg>
  );
}

export function HomeScreen(props: {
  snapshot: WorldSnapshot;
  /** システムの「タイプ相性表」に使う */
  masters: AppMasters;
  /** 活動拠点の地域ID（regions_districts.json の id）。下絵の季節・地域差分に使う */
  regionId?: string | null;
  /** null は「大会画面へ移ったので日付はまだ進めていない」 */
  onAdvanceDay: () => Promise<DayAdvanceOutcome | null>;
  onBackToTitle: () => void;
  onOpenPhotoBirth: () => void;
  onOpen: (target: HomeTarget) => void;
  /** 歩いているモンスターをクリックしたとき、その子の詳細画面を開く（2026-12-18） */
  onOpenDetail?: (monsterId: string) => void;
  /** システム →「チュートリアルをもう一度見る」 */
  onRestartTutorial: () => void;
  /** 大会のあとホームに戻ったとき：週の帯（「○年目 ○月 ○週目」）を流す（できごとの窓は出さない、2026-12-18） */
  pendingEvents?: { date: string; lines: string[] } | null;
  onPendingShown?: () => void;
  /** ホームに重ねて出すイベント（1年目4月の繁殖メス販売など） */
  overlay?: ComponentChildren;
  /** 大会ボタンに付ける札（今週の大会にまだ誰も登録していないときなど、2026-12-14） */
  tournamentAlert?: string | null;
}) {
  const { snapshot, onAdvanceDay, onBackToTitle, onOpenPhotoBirth, onOpen } = props;
  const [birthMenuOpen, setBirthMenuOpen] = useState(false);
  const juveniles = countJuveniles(snapshot);
  const [busy, setBusy] = useState(false);
  const [dayPop, setDayPop] = useState<{ key: number; text: string } | null>(() =>
    props.pendingEvents ? { key: props.snapshot.meta.currentDay, text: formatWeekBand(props.snapshot.meta.currentDay) } : null
  );
  useEffect(() => {
    if (props.pendingEvents) props.onPendingShown?.();
  }, []);
  const [systemOpen, setSystemOpen] = useState(false);
  // 右上のハンバーガーメニュー（2026-12-20 ユーザー案）
  const [menuOpen, setMenuOpen] = useState(false);
  const [skillListOpen, setSkillListOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState<'stats' | 'types' | null>(null);
  const tickets = weekTicketsOf(snapshot.progress);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dayPop) return;
    // 日付が進んだらクリック音（2026-12-18 ユーザー案「クリック音があればいい」。決定ボタンの音を使う）
    playSe('decide');
    const t = window.setTimeout(() => setDayPop(null), 1150);
    return () => window.clearTimeout(t);
  }, [dayPop]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(t);
  }, [notice]);

  const center = snapshot.playerCenter;
  const facilities = snapshot.facilities;
  const hudDate = formatHudWeek(snapshot.meta.currentDay);
  const bgUrl = ranchBackgroundUrl(BG_PREVIEW.region ?? props.regionId, BG_PREVIEW.month ?? dayToCalendarDate(snapshot.meta.currentDay).month);

  const advance = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const out = await onAdvanceDay();
      if (!out) return;
      if (!out.applied) {
        setError(out.reason ?? '日付を進められませんでした');
        return;
      }
      // 「今日のできごと」の窓は出さず、週の帯を左から流す（2026-12-18 ユーザー指示）
      setDayPop({ key: out.snapshot.meta.currentDay, text: formatWeekBand(out.snapshot.meta.currentDay) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };


  return (
    <div class="s03">
      <img
        class="s03-bg"
        src={bgUrl}
        alt=""
        aria-hidden="true"
        onError={(e) => {
          // 季節・地域の絵が読めないときは共通の下絵に戻す
          const img = e.currentTarget as HTMLImageElement;
          if (!img.src.endsWith(S03_BACKGROUND)) img.src = S03_BACKGROUND;
        }}
      />

      {S03_FACILITY_LAYERS.map((layer, i) => {
        const lv = facilities[layer.lvField];
        const [x, y, w, h] = facilityRect(layer, lv);
        return (
          <img
            key={layer.key}
            class="s03-facility"
            src={facilityImage(layer.key, lv)}
            alt={`${layer.name} Lv${lv}`}
            style={{ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, zIndex: 10 + i }}
          />
        );
      })}

      {/* 散歩するモンスター（DEC-20261213-13） */}
      <RanchWalkers
        snapshot={snapshot}
        paused={birthMenuOpen || menuOpen || systemOpen || skillListOpen || !!guideOpen || !!props.overlay}
        {...(props.onOpenDetail ? { onSelect: props.onOpenDetail } : {})}
      />

      {S03_FACILITY_LAYERS.map((layer) => (
        <div
          key={`label-${layer.key}`}
          class="s03-facility-label"
          style={{ left: `${layer.label[0]}px`, top: `${layer.label[1]}px` }}
        >
          <span>{layer.name}</span>
          <span class="s03-lv">Lv{facilities[layer.lvField]}</span>
        </div>
      ))}

      {/* 上部 HUD（2026-12-20 ユーザー依頼「画面上部がごちゃついてきた」）：
          牧場名と地区は2段、日付と所持金は1つの箱にまとめ、メニューはハンバーガーにまとめて横幅を空ける */}
      <header class="s03-hud">
        <img class="s03-hud-logo" src={LOGO_URL} alt="IMAMON" />
        <div class="s03-hud-box s03-hud-center" title={center.ownerName ? `プレイヤー：${center.ownerName}` : ''}>
          <span class="s03-hud-center-name">{center.name}</span>
          <span class="s03-hud-district">{center.districtName}</span>
        </div>
        <div class="s03-hud-box s03-hud-status">
          <span class="s03-hud-date">
            <CalendarIcon />
            {hudDate}
          </span>
          <span class="s03-hud-sep" aria-hidden="true" />
          <span class="s03-hud-mil">
            <CoinIcon />
            {snapshot.meta.playerMil.toLocaleString()} MIL
          </span>
        </div>
        {/* モンスター・持ち物・SHOP・システムは、ハンバーガーメニューの中にまとめる（2026-12-20 ユーザー案「ハンバーガーメニューとかでもっとスッキリ」） */}
        <button
          type="button"
          class={`s03-menu-btn ${menuOpen ? 'is-open' : ''}`}
          aria-expanded={menuOpen}
          aria-label="メニュー"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <MenuIcon open={menuOpen} />
          <span>メニュー</span>
        </button>
      </header>
      {menuOpen && (
        <>
          <div class="s03-menu-backdrop" onClick={() => setMenuOpen(false)} />
          <nav class="s03-menu" aria-label="メニュー">
            {/* 所持モンスター一覧（2026-12-13 DEC-20261213-12） */}
            <button type="button" class="s03-menu-item" onClick={() => { setMenuOpen(false); onOpen('monsters'); }}>
              <PawIcon />
              モンスター
            </button>
            <button type="button" class="s03-menu-item" onClick={() => { setMenuOpen(false); onOpen('items'); }}>
              <TicketIcon kind="week" size={30} />
              持ち物
            </button>
            <button type="button" class="s03-menu-item is-shop" onClick={() => { setMenuOpen(false); onOpen('shop'); }}>
              <BagIcon />
              SHOP
            </button>
            <button type="button" class="s03-menu-item" onClick={() => { setMenuOpen(false); setSystemOpen(true); }}>
              <GearIcon />
              システム
            </button>
          </nav>
        </>
      )}

      <nav class="s03-nav" aria-label="メインメニュー">
        <button
          type="button"
          class="s03-btn is-next"
          data-se="none"
          style={{ position: 'relative' }}
          disabled={busy}
          title={`時間進行チケット：1週に${WEEK_TICKET_COST}枚使います（毎日${WEEK_TICKET_DAILY}枚もらえて、${WEEK_TICKET_MAX}枚まで持てます）`}
          onClick={() => void advance()}
        >
          {/* 時間進行チケットの残り（2026-12-20）。週を進めるたびに減る */}
          <span class={`s03-ticket ${tickets < WEEK_TICKET_COST ? 'is-empty' : tickets <= 5 ? 'is-low' : ''}`} aria-label={`時間進行チケット 残り${tickets}枚`}>
            <TicketIcon kind="week" size={34} />
            残り<b>{tickets}</b>枚
          </span>
          <NextDayIcon />
          次の週へ
        </button>
        <button type="button" class="s03-btn is-training" onClick={() => onOpen('training')}>
          <TrainingIcon />
          育成
        </button>
        <button type="button" class="s03-btn is-tournament" style={{ position: 'relative' }} onClick={() => onOpen('tournament')}>
          {props.tournamentAlert && <span class="s03-alert">{props.tournamentAlert}</span>}
          <TrophyIcon />
          大会
        </button>
        <button type="button" class="s03-btn is-birth" onClick={() => setBirthMenuOpen(true)}>
          <EggIcon />
          誕生
        </button>
        <button type="button" class="s03-btn is-management" onClick={() => onOpen('management')}>
          <HouseIcon />
          経営
        </button>
        <button type="button" class="s03-btn is-records" onClick={() => onOpen('records')}>
          <BookIcon />
          記録室
        </button>
      </nav>

      {dayPop && (
        <div key={dayPop.key} class="s03-weekband" aria-live="polite">
          <span>{dayPop.text}</span>
        </div>
      )}

      {notice && (
        <button type="button" class="s03-notice" onClick={() => setNotice(null)}>
          {notice}
        </button>
      )}

      {error && (
        <button type="button" class="s03-notice is-error" role="alert" onClick={() => setError(null)}>
          {error}
        </button>
      )}

      {!birthMenuOpen && props.overlay}

      {birthMenuOpen && (
        <div class="s03-modal-backdrop" onClick={(e) => e.target === e.currentTarget && setBirthMenuOpen(false)}>
          <div class="s03-modal" role="dialog" aria-modal="true" aria-labelledby="s03-birth-title">
            <h2 id="s03-birth-title" class="s03-modal-title">
              誕生
            </h2>
            <p class="s03-modal-text">
              幼年枠 {juveniles} / {JUVENILE_SLOT_MAX}　<span class="s03-coin-inline"><PhotoCoinIcon size={30} label="写真コイン" />写真コイン {photoCoinsOf(snapshot.progress)} / {PHOTO_COIN_MAX}</span>
              {juveniles >= JUVENILE_SLOT_MAX && (
                <>
                  <br />
                  幼年枠がいっぱいのため、いまは誕生できません
                </>
              )}
            </p>
            <div class="s03-birth-choices">
              <button
                type="button"
                class="s03-modal-btn is-primary s03-birth-choice"
                disabled={juveniles >= JUVENILE_SLOT_MAX}
                onClick={() => {
                  setBirthMenuOpen(false);
                  onOpenPhotoBirth();
                }}
              >
                <EggIcon />
                写真から誕生
              </button>
              <button
                type="button"
                class="s03-modal-btn s03-birth-choice"
                onClick={() => {
                  setBirthMenuOpen(false);
                  onOpen('breeding');
                }}
              >
                交配
              </button>
            </div>
            <button type="button" class="s03-modal-btn" onClick={() => setBirthMenuOpen(false)}>
              閉じる
            </button>
          </div>
        </div>
      )}

      {skillListOpen && <SkillListModal onClose={() => setSkillListOpen(false)} />}
      {guideOpen === 'stats' && <StatGuideModal onClose={() => setGuideOpen(null)} />}
      {guideOpen === 'types' && <TypeChartModal masters={props.masters} onClose={() => setGuideOpen(null)} />}
      {systemOpen && (
        <div class="s03-modal-backdrop" onClick={(e) => e.target === e.currentTarget && setSystemOpen(false)}>
          <div class="s03-modal" role="dialog" aria-modal="true" aria-labelledby="s03-system-title">
            <h2 id="s03-system-title" class="s03-modal-title">
              システム
            </h2>
            <p class="s03-modal-text">
              「次の週へ」を押すたびに自動でセーブしています。
              <br />
              時間進行チケット：残り {tickets} 枚（1週に{WEEK_TICKET_COST}枚。毎日{WEEK_TICKET_DAILY}枚もらえて、{WEEK_TICKET_MAX}枚まで持てます）
              <br />
              セーブ名：{snapshot.meta.slotName}
            </p>
            <div class="s03-modal-actions" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                class="s03-modal-btn"
                onClick={() => {
                  setSystemOpen(false);
                  setSkillListOpen(true);
                }}
              >
                技・必殺技の一覧
              </button>
              <button
                type="button"
                class="s03-modal-btn"
                onClick={() => {
                  setSystemOpen(false);
                  setGuideOpen('stats');
                }}
              >
                パラメータの説明
              </button>
              <button
                type="button"
                class="s03-modal-btn"
                onClick={() => {
                  setSystemOpen(false);
                  setGuideOpen('types');
                }}
              >
                タイプ相性表
              </button>
              <button
                type="button"
                class="s03-modal-btn"
                onClick={() => {
                  setSystemOpen(false);
                  props.onRestartTutorial();
                }}
              >
                チュートリアルをもう一度見る
              </button>
              <button type="button" class="s03-modal-btn" onClick={onBackToTitle}>
                タイトルへ戻る
              </button>
              <button type="button" class="s03-modal-btn is-primary" onClick={() => setSystemOpen(false)}>
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
