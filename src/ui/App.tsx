import { useEffect, useRef, useState } from 'preact/hooks';
import { advanceWeekAndSave, findDistrict, formatHudWeek, startNewGame, type NewGameInput, type WeekAdvanceOutcome } from '../app/gameSession.ts';
import { enteredIds, ensureProgress, withEntry, type GameMasters, type Snap } from '../core/game/dayProcessor.ts';
import { clearDexFresh, hasDexNews, syncDex } from '../core/game/dex.ts';
import { DexNewsModal } from './components/DexPanel.tsx';
import { needsEntry } from '../app/tournamentEntry.ts';
import type { DailyPlan } from '../core/game/state.ts';
import { weekInfo, type Bracket } from '../core/game/tournament.ts';
import { currentEventTutorial, finishOpening, isOpeningActive, isTutorialActive, startEventTutorial, startTutorial, tutorialAct, tutorialHoldsDamOffer, tutorialHoldsHomeEvents, tutorialNext, tutorialSkip, withOpening } from '../core/game/tutorial.ts';
import { grantStarterGift } from '../app/starterGift.ts';
import { PHOTO_COIN_MAX, claimDailyPhotoCoin, spendPhotoCoin } from '../core/game/photoCoins.ts';
import { needsDamOffer } from '../app/damOffer.ts';
import { DamOfferModal } from './components/DamOfferModal.tsx';
import { needsYearEndReview } from '../app/yearEndReview.ts';
import { YearEndReviewModal } from './components/YearEndReviewModal.tsx';
import { nextGameEvent } from '../app/gameEvents.ts';
import { GameEventModal } from './components/GameEventModal.tsx';
import { RivalCorner } from './components/RivalUi.tsx';
import { RivalDecider } from './components/RivalDecider.tsx';
import { consumeAmulet, needsDecider, type AmuletGrade } from '../core/game/rival.ts';
import { isDebugMode } from '../app/debugEdit.ts';
import { DebugPanel } from './components/DebugPanel.tsx';
import { TutorialGuide } from './components/TutorialGuide.tsx';
import { OpeningTalk } from './components/OpeningTalk.tsx';
import { BirthScene } from './components/BirthScene.tsx';
import { JUVENILE_SLOT_MAX, countJuveniles, registerPhotoBirth, type PhotoBirthCandidate } from '../app/photoBirth.ts';
import type { WorldMetaRecord } from '../core/ports/authorities.ts';
import type { WorldSnapshot } from '../core/types/world.ts';
import { LocalDayAdvanceAuthority } from '../infra/authorities/localAuthorities.ts';
import { imamonDb } from '../infra/db/imamonDb.ts';
import {
  deleteWorld,
  exportWorldBackupJson,
  importWorldBackupJson,
  listWorldSummaries,
  loadWorldSnapshot,
  saveWorldSnapshot
} from '../infra/db/worldRepository.ts';
import { TitleScenicBackdrop } from './components/TitleScenicBackdrop.tsx';
import { loadAppMasters, type AppMasters } from './masterLoader.ts';
import { BattleScreen } from './screens/BattleScreen.tsx';
import { BreedingScreen } from './screens/BreedingScreen.tsx';
import { DetailScreen } from './screens/DetailScreen.tsx';
import { HomeScreen, type HomeTarget } from './screens/HomeScreen.tsx';
import { ManagementScreen } from './screens/ManagementScreen.tsx';
import { RecordsScreen } from './screens/RecordsScreen.tsx';
import { MonstersScreen } from './screens/MonstersScreen.tsx';
import { ShopScreen } from './screens/ShopScreen.tsx';
import { TournamentScreen } from './screens/TournamentScreen.tsx';
import { TrainingScreen } from './screens/TrainingScreen.tsx';
import { NewGameScreen } from './screens/NewGameScreen.tsx';
import { PhotoBirthScreen } from './screens/PhotoBirthScreen.tsx';
import { TitleScreen } from './screens/TitleScreen.tsx';
import { installUiSounds } from './sound.ts';

/**
 * 画面の切り替え：S01 タイトル → S02 新規箱庭作成 → S03 ホーム（2026-12-11、DEC-20261212-17）。
 * S01 の「つづきから」はセーブスロットを読み込んで S03 へ進む。
 * S03 の「誕生」→「写真から誕生」で S04 写真誕生へ進み、登録すると S03 へ戻る（2026-12-12）。
 * S05〜S11・SHOP（2026-12-12）：育成・詳細・大会・バトル・交配・経営・記録室・SHOP。
 * 進行データ（CPU箱庭など）は箱庭を開いたときに用意する（旧セーブにも後から付く）。
 */
type Screen = 'title' | 'newGame' | 'home' | 'photoBirth' | 'training' | 'detail' | 'tournament' | 'battle' | 'breeding' | 'management' | 'records' | 'shop' | 'monsters';

const STAGE_WIDTH = 1280;
const STAGE_HEIGHT = 720;
const LOGO_URL = '/assets/logo.png';

function computeViewportScale(): number {
  if (typeof window === 'undefined') return 1;
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  return Math.min(w / STAGE_WIDTH, h / STAGE_HEIGHT);
}

export function App() {
  const [masters, setMasters] = useState<AppMasters | null>(null);
  const [worlds, setWorlds] = useState<WorldMetaRecord[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewportScale, setViewportScale] = useState<number>(() => computeViewportScale());
  const [screen, setScreen] = useState<Screen>('title');
  const [world, setWorldRaw] = useState<Snap | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  /** 詳細（S06）から戻る先（モンスター一覧から開いたときは一覧へ戻す） */
  const [detailBack, setDetailBack] = useState<'home' | 'monsters'>('home');
  /** 大会（S07）から戻る先：大会への入り口はホーム・詳細・育成の3つ（2026-12-14） */
  const [tournamentBack, setTournamentBack] = useState<'home' | 'detail' | 'training'>('home');
  /** 記録室（S11）から戻る先（大会画面の「ランキング・成績」から来たときは大会へ戻す） */
  const [recordsBack, setRecordsBack] = useState<'home' | 'tournament'>('home');
  /** 記録室を開いたときのタブ（大会画面の「ランキング・成績」からはランキング、ほかは図鑑） */
  const [recordsTab, setRecordsTab] = useState<'dex' | 'ranking' | 'rival'>('dex');
  const openTournament = (from: 'home' | 'detail' | 'training', monsterId: string | null) => {
    setFocusId(monsterId);
    setTournamentBack(from);
    setScreen('tournament');
  };
  const [battleBracket, setBattleBracket] = useState<Bracket | null>(null);
  const [homeEvents, setHomeEvents] = useState<{ date: string; lines: string[] } | null>(null);
  const dayAuthorityRef = useRef(new LocalDayAdvanceAuthority());
  /** デバッグモード（?debug=1、DEC-20261212-43） */
  const [debugMode] = useState(() => isDebugMode());
  const [debugOpen, setDebugOpen] = useState(false);
  const gameMasters = (m: AppMasters): GameMasters => ({ calendar: m.calendar, regions: m.regions, species: m.species, attributes: m.attributes });
  /** 進行データ付きにしてから持つ（旧セーブ・新規箱庭にはここで付く） */
  const setWorld = (w: WorldSnapshot | null, newGame = false) => {
    if (!w) {
      setWorldRaw(null);
      return;
    }
    if (!masters) return;
    const had = Boolean(w.progress);
    const ensured = ensureProgress(w, gameMasters(masters));
    // ゲーム開始イベント：現役モンスターを譲ってもらう（DEC-20261212-19）
    const gift = grantStarterGift(ensured, masters);
    // チュートリアルは新規ゲームの開始時にだけ始める。その前に牧場長のオープニング（イマモンの説明）を出す（2026-12-19）
    const started = newGame ? withOpening(startTutorial(gift.snapshot)) : gift.snapshot;
    // 図鑑：旧セーブ・新規ゲームは今いる子とアーカイブをまとめて登録する（知らせは出さない、DEC-20261218-02）
    const synced = syncDex(started, { announce: Boolean(started.progress.dex) });
    // 写真コイン：ログインした日に1枚（上限30、DEC-20261218-06）
    const coin = claimDailyPhotoCoin(synced, new Date());
    const snap = coin.snapshot;
    if (coin.granted > 0) setToast(`今日の写真コインを${coin.granted}枚もらいました（${snap.progress.photoCoins?.balance ?? 0} / ${PHOTO_COIN_MAX}枚）`);
    setWorldRaw(snap);
    // 譲ってもらったことは、ホームのイベント画面（EV-G01・挿絵つき）で見せる（2026-12-13）
    if (!had || snap !== ensured) void saveWorldSnapshot(imamonDb, snap).then((saved) => setWorldRaw(saved as Snap));
  };

  // ボタンの操作音（決定・選択・キャンセル）。2026-12-17 効果音を追加
  useEffect(() => installUiSounds(), []);

  useEffect(() => {
    const onResize = () => setViewportScale(computeViewportScale());
    onResize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshWorldList = async () => {
    const list = await listWorldSummaries(imamonDb);
    setWorlds(list);
  };

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => undefined);
    }
    Promise.all([loadAppMasters(), listWorldSummaries(imamonDb)])
      .then(([m, w]) => {
        setMasters(m);
        setWorlds(w);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, []);

  const handleDeleteWorld = async (worldId: string) => {
    await deleteWorld(imamonDb, worldId);
    await refreshWorldList();
    setToast('セーブスロットを削除しました。');
  };

  const handleExportWorld = async (worldId: string) => {
    const json = await exportWorldBackupJson(imamonDb, worldId);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `imamon_${worldId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToast('バックアップJSONをダウンロードしました。');
  };

  const handleImportWorld = async (jsonText: string) => {
    try {
      const imported = await importWorldBackupJson(imamonDb, jsonText, true);
      await refreshWorldList();
      setToast(`「${imported.meta.slotName}」を復元しました。`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  };

  const handleLoadWorld = async (worldId: string) => {
    try {
      const loaded = await loadWorldSnapshot(imamonDb, worldId);
      if (!loaded) {
        setToast('セーブデータが見つかりませんでした。');
        await refreshWorldList();
        return;
      }
      setWorld(loaded.snapshot);
      setScreen('home');
      if (loaded.recoveredFromBackup) setToast('セーブデータが壊れていたため、バックアップから復旧しました。');
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDecideNewGame = async (input: NewGameInput) => {
    if (!masters) return;
    const created = await startNewGame({ db: imamonDb, regions: masters.regions, input });
    setWorld(created, true);
    setScreen('home');
    await refreshWorldList();
  };

  /** 保存を1つずつ順番に行う（行動の自動保存と週送りが前後しないように） */
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const p = saveChain.current.then(fn, fn);
    saveChain.current = p.catch(() => undefined);
    return p;
  };

  /** チュートリアルだけを進める。すぐ画面に反映し、保存は順番を待つ */
  const updateTutorial = (next: Snap) => {
    if (next === world) return;
    setWorldRaw(next);
    void serial(() => saveWorldSnapshot(imamonDb, next));
  };
  // 画面を開いただけで進むステップ（育成・大会・交配・写真誕生を開く）
  useEffect(() => {
    if (!world) return;
    if (screen === 'training') updateTutorial(tutorialAct(world, 'openTraining'));
    else if (screen === 'tournament') updateTutorial(tutorialAct(world, 'openTournament'));
    else if (screen === 'breeding') updateTutorial(tutorialAct(world, 'openBreeding'));
    else if (screen === 'photoBirth') updateTutorial(tutorialAct(world, 'openPhotoBirth'));
    // 大会の週を初めて迎えたときの案内（月例・夏・秋・冬・春、2026-12-18）はホームで始める
    else if (screen === 'home' && masters) updateTutorial(startEventTutorial(world, weekInfo(masters.calendar, world.meta.currentDay)));
  }, [screen, world?.progress.tutorial, world?.meta.currentDay]);

  /** 1週進め終えたら、チュートリアルの「1週進める」を済ませて保存する（大会の途中で止まったときはまだ） */
  const advanceWeekWithTutorial = async (params: Parameters<typeof advanceWeekAndSave>[0]): Promise<WeekAdvanceOutcome> => {
    const out = await advanceWeekAndSave(params);
    if (!out.applied || out.battle) return out;
    const next = tutorialAct(out.snapshot as Snap, 'advanceWeek');
    return next === out.snapshot ? out : { ...out, snapshot: await saveWorldSnapshot(imamonDb, next) };
  };

  /** 大会の前までに起きたできごと（バトル後にまとめて見せる） */
  const preBattleEvents = useRef<string[]>([]);

  /** 1週進める（DEC-20261212-18）。大会の日にプレイヤーが出る大会があれば、その日で止めてバトル画面へ（null を返す） */
  const handleAdvanceWeek = async (base?: Snap): Promise<WeekAdvanceOutcome | null> => {
    const w = base ?? world;
    if (!w || !masters) throw new Error('箱庭が読み込まれていません');
    const gm = gameMasters(masters);
    const out = await serial(() => advanceWeekWithTutorial({ db: imamonDb, snapshot: w, dayAuthority: dayAuthorityRef.current, calendar: masters.calendar, masters: gm }));
    if (out.applied) setWorldRaw(out.snapshot as Snap);
    if (out.battle) {
      preBattleEvents.current = out.events;
      finishedBrackets.current = [];
      nextBattle.current = null;
      setBattleBracket(out.battle);
      setScreen('battle');
      return null;
    }
    return out;
  };

  /** 同じ大会の日に、自牧場の別の個体が出る大会がまだ残っているとき（DEC-20261212-50） */
  const finishedBrackets = useRef<Bracket[]>([]);
  const nextBattle = useRef<Bracket | null>(null);

  const handleFinishBattle = async (bracket: Bracket): Promise<WeekAdvanceOutcome> => {
    if (!world || !masters) throw new Error('箱庭が読み込まれていません');
    const gm = gameMasters(masters);
    const w = world;
    const finished = [...finishedBrackets.current.filter((b) => b.key !== bracket.key), bracket];
    const out = await serial(() => advanceWeekWithTutorial({ db: imamonDb, snapshot: w, dayAuthority: dayAuthorityRef.current, calendar: masters.calendar, masters: gm, playerBracket: finished }));
    if (out.applied) setWorldRaw(out.snapshot as Snap);
    if (out.battle) {
      finishedBrackets.current = finished;
      nextBattle.current = out.battle;
    } else {
      finishedBrackets.current = [];
      nextBattle.current = null;
    }
    return out;
  };

  /** 画面での変更（装備・売却・施設強化など）を保存する */
  const handleUpdate = async (next: Snap, message: string) => {
    const saved = (await serial(() => saveWorldSnapshot(imamonDb, next))) as Snap;
    setWorldRaw(saved);
    if (message) setToast(message);
  };

  const withPlan = (w: Snap, monsterId: string, plan: DailyPlan): Snap =>
    tutorialAct({ ...w, progress: { ...w.progress, plans: { ...w.progress.plans, [monsterId]: plan } } }, 'choosePlan');

  const handleTrainingDecide = async (monsterId: string, plan: DailyPlan) => {
    if (!world) return null;
    const next = withPlan(world, monsterId, plan);
    return handleAdvanceWeek(next);
  };

  const openFromHome = (t: HomeTarget) => {
    setFocusId(null);
    setDetailBack('home');
    setTournamentBack('home');
    setRecordsBack('home');
    setRecordsTab('dex');
    setScreen(t);
  };

  /** 開いたまま日付が変わったとき：画面に戻ってきたら今日の1枚を配る（DEC-20261218-06） */
  useEffect(() => {
    if (!world) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const coin = claimDailyPhotoCoin(world, new Date());
      if (coin.snapshot === world) return;
      setWorldRaw(coin.snapshot);
      void serial(() => saveWorldSnapshot(imamonDb, coin.snapshot));
      if (coin.granted > 0) setToast(`今日の写真コインを${coin.granted}枚もらいました（${coin.snapshot.progress.photoCoins?.balance ?? 0} / ${PHOTO_COIN_MAX}枚）`);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [world]);

  /** 写真から誕生1回分のコインを使って、すぐ保存する（足りなければ false、DEC-20261218-06） */
  const handleSpendPhotoCoin = async (amulet: AmuletGrade | null): Promise<boolean> => {
    if (!world) return false;
    const paid = spendPhotoCoin(world);
    if (!paid) return false;
    // 能力アップお守りも一緒に使う（docs/design/27 §5）
    const next = amulet ? { ...paid, progress: consumeAmulet(paid.progress, amulet) ?? paid.progress } : paid;
    setWorldRaw(next);
    const saved = (await serial(() => saveWorldSnapshot(imamonDb, next))) as Snap;
    setWorldRaw({ ...saved, progress: saved.progress ?? next.progress });
    return true;
  };

  const handleRegisterPhotoBirth = async (candidate: PhotoBirthCandidate, name: string) => {
    if (!world || !masters) throw new Error('箱庭が読み込まれていません');
    const saved = await registerPhotoBirth({ db: imamonDb, snapshot: world, candidate, name, masters });
    // チュートリアルの「写真から誕生：1体迎える」は、登録できたら済ませる
    // 保存で図鑑の登録が進んでいるので、保存後の進行データを使う（DEC-20261218-02）
    const base: Snap = { ...(saved as Snap), progress: saved.progress ?? world.progress };
    const next = tutorialAct(base, 'photoRegister');
    setWorldRaw(next);
    if (next !== base) void serial(() => saveWorldSnapshot(imamonDb, next));
    setScreen('home');
    setToast(`「${name.trim()}」が幼年枠に入りました（幼年枠 ${countJuveniles(saved)} / ${JUVENILE_SLOT_MAX}）`);
  };

  const backToTitle = () => {
    setScreen('title');
    setWorld(null);
    void refreshWorldList();
  };

  if (loadError) {
    return (
      <div class="game-stage-shell">
        <div
          class="game-viewport-scaler"
          style={{
            width: `${STAGE_WIDTH * viewportScale}px`,
            height: `${STAGE_HEIGHT * viewportScale}px`
          }}
        >
          <main class="game-viewport" style={{ transform: `scale(${viewportScale})` }}>
            <div class="pop-panel" style={{ color: '#b91c1c', margin: 'auto', maxWidth: '560px' }}>
              起動エラー: {loadError}
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (!masters) {
    return (
      <div class="game-stage-shell">
        <div
          class="game-viewport-scaler"
          style={{
            width: `${STAGE_WIDTH * viewportScale}px`,
            height: `${STAGE_HEIGHT * viewportScale}px`
          }}
        >
          <main class="game-viewport" style={{ transform: `scale(${viewportScale})` }}>
            <div class="pop-panel" style={{ margin: 'auto', alignItems: 'center', padding: '1.5rem 2.2rem' }}>
              <img src={LOGO_URL} alt="IMAMON" style={{ height: '96px', width: 'auto' }} />
              <div style={{ fontWeight: 900 }}>マスターデータ読み込み中…</div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div class="game-stage-shell">
      <div
        class="game-viewport-scaler"
        style={{
          width: `${STAGE_WIDTH * viewportScale}px`,
          height: `${STAGE_HEIGHT * viewportScale}px`
        }}
      >
        <main
          class={`game-viewport ${screen === 'title' ? 'is-title-screen' : 'is-scene'}`}
          style={{ transform: `scale(${viewportScale})` }}
        >
          {screen === 'title' && (
            <>
              <TitleScenicBackdrop />
              <TitleScreen
                masters={masters}
                worlds={worlds}
                onStartNew={() => setScreen('newGame')}
                onLoadWorld={(id) => void handleLoadWorld(id)}
                onDeleteWorld={(id) => void handleDeleteWorld(id)}
                onExportWorld={(id) => void handleExportWorld(id)}
                onImportWorld={(txt) => void handleImportWorld(txt)}
              />
            </>
          )}

          {screen === 'newGame' && (
            <NewGameScreen
              regions={masters.regions}
              onBackToTitle={backToTitle}
              onDecide={handleDecideNewGame}
            />
          )}

          {screen === 'home' && world && (
            <HomeScreen
              snapshot={world}
              regionId={masters ? findDistrict(masters.regions, world.playerCenter.areaId)?.region.id ?? null : null}
              onAdvanceDay={() => handleAdvanceWeek()}
              onBackToTitle={backToTitle}
              onOpenPhotoBirth={() => setScreen('photoBirth')}
              onOpen={openFromHome}
              onOpenDetail={(id) => {
                setFocusId(id);
                setDetailBack('home');
                setScreen('detail');
              }}
              onRestartTutorial={() => updateTutorial(withOpening(startTutorial(world)))}
              pendingEvents={homeEvents}
              onPendingShown={() => setHomeEvents(null)}
              tournamentAlert={(() => {
                const w = weekInfo(masters.calendar, world.meta.currentDay);
                const hasActive = world.monsters.some((m) => m.lifeStage === 1);
                return hasActive && needsEntry(w) && enteredIds(world.progress, w.absWeek).length === 0 ? '今週 未登録' : null;
              })()}
              overlay={
                // オープニング（牧場長の説明）の間は、イベント（ベテランからの贈りものも）を出さない
                isOpeningActive(world.progress.tutorial) ? null : !tutorialHoldsDamOffer(world) && needsDamOffer(world) ? (
                  <DamOfferModal snapshot={world} masters={masters} onDone={handleUpdate} />
                ) : needsYearEndReview(world) ? (
                  <YearEndReviewModal snapshot={world} masters={masters} onDone={handleUpdate} />
                ) : (() => {
                    const ev = nextGameEvent(world, masters);
                    // 案内の最初の週は、開始イベント（G01）とデバッグで出したイベントだけ出す
                    if (ev && ev.id !== 'G01' && !world.progress.debugEvent && tutorialHoldsHomeEvents(world)) return null;
                    if (ev) return <GameEventModal key={ev.key} snapshot={world} masters={masters} event={ev} onDone={handleUpdate} />;
                    // 図鑑に新しく登録した子・節目の報酬の知らせ（DEC-20261218-02）。案内の途中は出さない
                    if (hasDexNews(world.progress) && !isTutorialActive(world.progress.tutorial)) {
                      return <DexNewsModal snapshot={world} masters={masters} onDone={() => void handleUpdate({ ...world, progress: clearDexFresh(world.progress) }, '')} onOpenDex={() => { void handleUpdate({ ...world, progress: clearDexFresh(world.progress) }, ''); openFromHome('records'); }} />;
                    }
                    return null;
                  })()
              }
            />
          )}

          {screen === 'training' && world && (
            <TrainingScreen
              snapshot={world}
              masters={masters}
              initialMonsterId={focusId}
              onBack={() => setScreen('home')}
              onDecide={handleTrainingDecide}
              onSavePlan={(id, plan) => void handleUpdate(withPlan(world, id, plan), '')}
              onOpenDetail={(id) => {
                setFocusId(id);
                setScreen('detail');
              }}
              onOpenTournament={(id) => openTournament('training', id)}
            />
          )}

          {screen === 'detail' && world && (
            <DetailScreen
              snapshot={world}
              masters={masters}
              initialMonsterId={focusId}
              onBack={() => setScreen(detailBack)}
              onUpdate={handleUpdate}
              onOpenTraining={(id) => {
                setFocusId(id);
                setScreen('training');
              }}
              onOpenTournament={(id) => openTournament('detail', id)}
            />
          )}

          {screen === 'tournament' && world && (
            <TournamentScreen
              snapshot={world}
              masters={masters}
              initialMonsterId={tournamentBack === 'home' ? null : focusId}
              backLabel={tournamentBack === 'detail' ? '詳細' : tournamentBack === 'training' ? '育成' : 'ホーム'}
              onBack={() => setScreen(tournamentBack)}
              onOpenRecords={() => {
                setRecordsBack('tournament');
                setRecordsTab('ranking');
                setScreen('records');
              }}
              onSetEntry={async (absWeek, monsterId, on) => {
                const entries = withEntry(world.progress, absWeek, monsterId, on);
                const next = { ...world, progress: { ...world.progress, entries } };
                await handleUpdate(on ? tutorialAct(next, 'enterTournament') : next, on ? 'エントリーしました' : 'エントリーを取り消しました');
              }}
            />
          )}

          {screen === 'battle' && world && battleBracket && (
            <BattleScreen
              key={battleBracket.key}
              snapshot={world}
              masters={masters}
              bracket={battleBracket}
              onFinish={handleFinishBattle}
              onExit={(after) => {
                if (nextBattle.current) {
                  // 次の個体の大会へ続ける
                  const nb = nextBattle.current;
                  nextBattle.current = null;
                  setBattleBracket(nb);
                  return;
                }
                setBattleBracket(null);
                const lines = [...preBattleEvents.current, ...after];
                preBattleEvents.current = [];
                // できごとの窓は出さず、ホームで週の帯を流す合図にだけ使う（大会の結果はバトル画面で見せている、2026-12-18）
                setHomeEvents(world ? { date: formatHudWeek(world.meta.currentDay), lines } : null);
                setScreen('home');
              }}
            />
          )}

          {screen === 'breeding' && world && <BreedingScreen snapshot={world} masters={masters} onBack={() => setScreen('home')} onUpdate={(next, message) => handleUpdate(tutorialAct(next, 'breed'), message)} />}

          {screen === 'management' && world && <ManagementScreen snapshot={world} masters={masters} onBack={() => setScreen('home')} onUpdate={handleUpdate} />}

          {screen === 'records' && world && (
            <RecordsScreen
              snapshot={world}
              masters={masters}
              initialTab={recordsTab}
              onBack={() => setScreen(recordsBack)}
              {...(recordsBack === 'tournament' ? { backLabel: '大会' } : {})}
              onOpenDetail={(id) => {
                setFocusId(id);
                setScreen('detail');
              }}
            />
          )}

          {screen === 'monsters' && world && (
            <MonstersScreen
              snapshot={world}
              masters={masters}
              onBack={() => setScreen('home')}
              onOpenDetail={(id) => {
                setFocusId(id);
                setDetailBack('monsters');
                setScreen('detail');
              }}
            />
          )}

          {screen === 'shop' && world && <ShopScreen snapshot={world} masters={masters} onBack={() => setScreen('home')} onUpdate={handleUpdate} />}

          {screen === 'photoBirth' && world && (
            <PhotoBirthScreen
              snapshot={world}
              masters={masters}
              onBack={() => setScreen('home')}
              onRegister={handleRegisterPhotoBirth}
              onSpendCoin={handleSpendPhotoCoin}
            />
          )}

          {/* ライバル牧場（docs/design/27）：ホームのすみの今年の勝率と、年末の決着戦 */}
          {screen === 'home' && world && masters && !needsDecider(world.progress) && (
            <RivalCorner
              snapshot={world}
              masters={masters}
              onOpen={() => {
                openFromHome('records');
                setRecordsTab('rival');
              }}
            />
          )}
          {screen === 'home' && world && masters && needsDecider(world.progress) && <RivalDecider snapshot={world} masters={masters} onUpdate={handleUpdate} />}

          {screen === 'home' && world && (world.progress.birthScenes?.length ?? 0) > 0 && (
            <BirthScene key={world.progress.birthScenes!.join(',')} snapshot={world} masters={masters} onDone={(next) => handleUpdate(next, '')} />
          )}

          {/* ゲーム開始時のオープニング：牧場長がイマモンの世界・流れ・目的・年間行事を説明してからチュートリアルへ（2026-12-19） */}
          {screen === 'home' && world && isOpeningActive(world.progress.tutorial) && <OpeningTalk snapshot={world} onDone={() => updateTutorial(finishOpening(world))} />}

          {world && (isTutorialActive(world.progress.tutorial) || currentEventTutorial(world.progress.tutorial)) && screen !== 'title' && screen !== 'newGame' && screen !== 'battle' && (
            <TutorialGuide snapshot={world} screen={screen} onNext={() => updateTutorial(tutorialNext(world))} onSkip={() => updateTutorial(tutorialSkip(world))} />
          )}

          {debugMode && world && screen !== 'title' && screen !== 'newGame' && screen !== 'battle' && (
            <button
              type="button"
              class="g-btn is-small"
              style={{ position: 'absolute', left: '8px', bottom: '8px', zIndex: 900, background: '#b91c1c', color: '#fff' }}
              onClick={() => setDebugOpen(true)}
            >
              DEBUG
            </button>
          )}
          {debugMode && debugOpen && world && <DebugPanel key={world.meta.currentDay} snapshot={world} masters={masters} onApply={handleUpdate} onClose={() => setDebugOpen(false)} />}

          {toast && (
            <button
              type="button"
              class="toast-banner"
              role="status"
              aria-live="polite"
              title="クリックして閉じる"
              onClick={() => setToast(null)}
            >
              <span>{toast}</span>
              <span class="toast-close" aria-hidden="true">✕</span>
            </button>
          )}
        </main>
      </div>
    </div>
  );
}
