import { useEffect, useRef, useState } from 'preact/hooks';
import type { SyntheticPedigreeResult } from '../core/genetics/syntheticPedigree.ts';
import type { WorldMetaRecord } from '../core/ports/authorities.ts';
import { toMonsterPublicView } from '../core/types/monster.ts';
import { dayToCalendarDate, type WorldSnapshot } from '../core/types/world.ts';
import { advanceOneDay } from '../core/world/dayAdvanceService.ts';
import { LocalDayAdvanceAuthority } from '../infra/authorities/localAuthorities.ts';
import { imamonDb, type MonsterArchiveRecord } from '../infra/db/imamonDb.ts';
import {
  createNewWorld,
  deleteWorld,
  exportWorldBackupJson,
  importWorldBackupJson,
  listWorldSummaries,
  loadWorldSnapshot,
  saveWorldSnapshot
} from '../infra/db/worldRepository.ts';
import { NavDrawer, type DrawerAction } from './components/NavDrawer.tsx';
import { TitleScenicBackdrop } from './components/TitleScenicBackdrop.tsx';
import { loadAppMasters, type AppMasters } from './masterLoader.ts';
import { HomeScreen } from './screens/HomeScreen.tsx';
import { MonsterDetailScreen } from './screens/MonsterDetailScreen.tsx';
import { NewGameScreen } from './screens/NewGameScreen.tsx';
import { PhotoBirthScreen } from './screens/PhotoBirthScreen.tsx';
import { TitleScreen } from './screens/TitleScreen.tsx';

type ScreenId = 'title' | 'new_game' | 'home' | 'photo_birth' | 'detail';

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
  const [currentWorld, setCurrentWorld] = useState<WorldSnapshot | null>(null);
  const [screen, setScreen] = useState<ScreenId>('title');
  const [selectedMonsterId, setSelectedMonsterId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [viewportScale, setViewportScale] = useState<number>(() => computeViewportScale());

  const dayAuthRef = useRef(new LocalDayAdvanceAuthority());
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);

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

  const handleCreateWorld = async (params: {
    slotName: string;
    centerName: string;
    areaId: string;
    districtName: string;
  }) => {
    const created = await createNewWorld({
      db: imamonDb,
      ...params
    });
    await refreshWorldList();
    setCurrentWorld(created);
    setScreen('home');
    setToast(`「${created.playerCenter.name}」（${created.playerCenter.districtName}）を開設しました！`);
  };

  const handleLoadWorld = async (worldId: string) => {
    try {
      const loaded = await loadWorldSnapshot(imamonDb, worldId);
      if (!loaded) {
        setToast('指定されたセーブデータが見つかりません。');
        return;
      }
      setCurrentWorld(loaded.snapshot);
      setScreen('home');
      setToast(
        loaded.recoveredFromBackup
          ? 'データ破損を検知したため、直前のバックアップから自動復旧しました。'
          : `「${loaded.snapshot.meta.slotName}」をロードしました。`
      );
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  };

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

  const handleRegisterBirth = async (result: SyntheticPedigreeResult) => {
    if (!currentWorld) return;
    const worldId = currentWorld.meta.worldId;

    // 擬似5代祖先を a_monster_archives へ保存（リロード後も DexiePedigreeResolver で透過参照可能）
    const archiveRecords: MonsterArchiveRecord[] = result.ancestors.map((anc) => ({
      monsterId: anc.monsterId,
      worldId,
      name: anc.name,
      sex: 0,
      speciesId: anc.speciesId,
      attrId: anc.attrId,
      lineageId: anc.lineageId,
      sireId: anc.sireId,
      damId: anc.damId,
      generation: 0,
      birthDay: 0,
      deathDay: 0,
      potentialStatsF32: new Float32Array(anc.potentialStats),
      growthParamsF32: new Float32Array(anc.growthParams),
      stability: anc.stability,
      constitution: anc.constitution,
      factorMask32: anc.factorMask32 >>> 0,
      careerSummary: { totalPrizeMil: 0, bestStrengthPt: 0 }
    }));

    if (archiveRecords.length > 0) {
      await imamonDb.a_monster_archives.bulkPut(archiveRecords);
    }

    const updatedWorld = await saveWorldSnapshot(
      imamonDb,
      {
        ...currentWorld,
        monsters: [...currentWorld.monsters, result.founder]
      },
      true
    );
    await refreshWorldList();
    setCurrentWorld(updatedWorld);
    setScreen('home');
    setToast(`「${result.founder.name}」が幼年枠に加わりました！（オートセーブ完了）`);
  };

  const handleAdvanceDay = async () => {
    if (!currentWorld || isAdvancing) return;
    setIsAdvancing(true);
    try {
      const res = await advanceOneDay({
        meta: currentWorld.meta,
        monsters: currentWorld.monsters,
        dayAuthority: dayAuthRef.current
      });
      if (!res.applied) {
        setToast(res.reason ?? '進行できませんでした');
        return;
      }
      const createBackup = res.dateInfo.dayOfWeek === 7;
      const saved = await saveWorldSnapshot(
        imamonDb,
        {
          ...currentWorld,
          meta: res.nextMeta,
          monsters: res.nextMonsters
        },
        createBackup
      );
      setCurrentWorld(saved);
      await refreshWorldList();
      setToast(
        res.events.length > 0
          ? res.events.join(' ／ ')
          : `第${res.dateInfo.year}年 ${res.dateInfo.month}月 第${res.dateInfo.weekInMonth}週 ${res.dateInfo.dayOfWeek}日目に進みました（保存済み）`
      );
    } finally {
      setIsAdvancing(false);
    }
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

  const publicMonsters = currentWorld ? currentWorld.monsters.map(toMonsterPublicView) : [];
  const selectedEntity =
    currentWorld?.monsters.find((m) => m.monsterId === selectedMonsterId) ?? null;

  const inWorldView = Boolean(currentWorld && screen !== 'title' && screen !== 'new_game');
  const isTitleScreen = screen === 'title';
  const dateInfo = currentWorld ? dayToCalendarDate(currentWorld.meta.currentDay) : null;

  const drawerActions: DrawerAction[] = inWorldView && currentWorld
    ? [
        {
          id: 'home',
          label: '🏠 ホーム（箱庭ステージ）',
          disabled: screen === 'home',
          onSelect: () => setScreen('home')
        },
        {
          id: 'photo_birth',
          label: '📷 写真から誕生させる',
          disabled: screen === 'photo_birth',
          onSelect: () => setScreen('photo_birth')
        },
        {
          id: 'advance_day',
          label: isAdvancing ? '⏳ 1日進行中...' : '▶ 次の日へ進む',
          disabled: isAdvancing,
          onSelect: () => void handleAdvanceDay()
        },
        {
          id: 'export_world',
          label: '📤 バックアップ保存',
          onSelect: () => void handleExportWorld(currentWorld.meta.worldId)
        },
        {
          id: 'title',
          label: '📁 タイトル / セーブ一覧へ',
          onSelect: () => {
            void refreshWorldList();
            setScreen('title');
          }
        }
      ]
    : [
        {
          id: 'title',
          label: '📁 タイトル / セーブ一覧',
          disabled: screen === 'title',
          onSelect: () => {
            void refreshWorldList();
            setScreen('title');
          }
        },
        {
          id: 'new_game',
          label: '＋ 新しい箱庭を始める',
          disabled: screen === 'new_game',
          onSelect: () => setScreen('new_game')
        }
      ];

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
          class={`game-viewport${isTitleScreen ? ' is-title-screen' : ''}`}
          style={{ transform: `scale(${viewportScale})` }}
        >
          {isTitleScreen && <TitleScenicBackdrop />}

          {!isTitleScreen && (
            <header class="game-hud">
              <div class="hud-left">
                <div class="hud-logo-slot">
                  <img src={LOGO_URL} alt="IMAMON" class="hud-logo-img" />
                </div>
                {inWorldView && currentWorld && dateInfo && (
                  <>
                    <span class="hud-pill">
                      {currentWorld.playerCenter.name}（{currentWorld.playerCenter.districtName}）
                    </span>
                    <span class="hud-pill is-sky">
                      第{dateInfo.year}年 {dateInfo.month}月 第{dateInfo.weekInMonth}週 {dateInfo.dayOfWeek}日目
                    </span>
                  </>
                )}
              </div>

              <div class="hud-right">
                {inWorldView && currentWorld && (
                  <span class="hud-pill is-sun">
                    💰 {currentWorld.meta.playerMil.toLocaleString()} MIL
                  </span>
                )}
                <button
                  ref={hamburgerRef}
                  type="button"
                  class="hamburger-btn"
                  aria-expanded={drawerOpen}
                  onClick={() => setDrawerOpen(true)}
                >
                  ☰ メニュー
                </button>
              </div>
            </header>
          )}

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

          {screen === 'title' && (
            <TitleScreen
              masters={masters}
              worlds={worlds}
              onStartNew={() => setScreen('new_game')}
              onLoadWorld={(id) => void handleLoadWorld(id)}
              onDeleteWorld={(id) => void handleDeleteWorld(id)}
              onExportWorld={(id) => void handleExportWorld(id)}
              onImportWorld={(txt) => void handleImportWorld(txt)}
            />
          )}

          {screen === 'new_game' && (
            <NewGameScreen
              regionsMaster={masters.regions}
              onCancel={() => setScreen('title')}
              onCreate={(p) => void handleCreateWorld(p)}
            />
          )}

          {screen === 'home' && currentWorld && (
            <HomeScreen
              world={currentWorld}
              publicMonsters={publicMonsters}
              masters={masters}
              isAdvancing={isAdvancing}
              onAdvanceDay={() => void handleAdvanceDay()}
              onGoPhotoBirth={() => setScreen('photo_birth')}
              onOpenMonsterDetail={(id) => {
                setSelectedMonsterId(id);
                setScreen('detail');
              }}
              onBackToTitle={() => {
                void refreshWorldList();
                setScreen('title');
              }}
            />
          )}

          {screen === 'photo_birth' && currentWorld && (
            <PhotoBirthScreen
              world={currentWorld}
              masters={masters}
              onCancel={() => setScreen('home')}
              onRegisterBirth={handleRegisterBirth}
            />
          )}

          {screen === 'detail' && currentWorld && selectedEntity && (
            <MonsterDetailScreen
              worldId={currentWorld.meta.worldId}
              currentDay={currentWorld.meta.currentDay}
              monster={toMonsterPublicView(selectedEntity)}
              sireId={selectedEntity.sireId}
              damId={selectedEntity.damId}
              masters={masters}
              onBack={() => setScreen('home')}
            />
          )}
        </main>
      </div>

      <NavDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        triggerRef={hamburgerRef}
        worldLabel={
          currentWorld
            ? `${currentWorld.meta.slotName} / ${currentWorld.playerCenter.districtName}`
            : undefined
        }
        actions={drawerActions}
      />
    </div>
  );
}
