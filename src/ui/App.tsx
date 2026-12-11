import { useEffect, useState } from 'preact/hooks';
import type { WorldMetaRecord } from '../core/ports/authorities.ts';
import { imamonDb } from '../infra/db/imamonDb.ts';
import {
  deleteWorld,
  exportWorldBackupJson,
  importWorldBackupJson,
  listWorldSummaries
} from '../infra/db/worldRepository.ts';
import { TitleScenicBackdrop } from './components/TitleScenicBackdrop.tsx';
import { loadAppMasters, type AppMasters } from './masterLoader.ts';
import { TitleScreen } from './screens/TitleScreen.tsx';

/**
 * 2026-12-11：S01（タイトル）以外の画面UIは、設計からやり直すため破棄した（DOC-15 DEC-20261211-10）。
 * S02 以降の画面は未実装のため、「はじめる」「つづきから」は案内メッセージだけを表示する。
 */
const SCREEN_REBUILD_NOTICE = 'この先の画面は設計からやり直し中です（S01 タイトル以外は未実装）。';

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
        <main class="game-viewport is-title-screen" style={{ transform: `scale(${viewportScale})` }}>
          <TitleScenicBackdrop />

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

          <TitleScreen
            masters={masters}
            worlds={worlds}
            onStartNew={() => setToast(SCREEN_REBUILD_NOTICE)}
            onLoadWorld={() => setToast(SCREEN_REBUILD_NOTICE)}
            onDeleteWorld={(id) => void handleDeleteWorld(id)}
            onExportWorld={(id) => void handleExportWorld(id)}
            onImportWorld={(txt) => void handleImportWorld(txt)}
          />
        </main>
      </div>
    </div>
  );
}
