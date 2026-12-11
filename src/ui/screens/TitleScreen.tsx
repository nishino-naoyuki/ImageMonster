import { useEffect, useRef, useState } from 'preact/hooks';
import type { WorldMetaRecord } from '../../core/ports/authorities.ts';
import { dayToCalendarDate } from '../../core/types/world.ts';
import type { AppMasters } from '../masterLoader.ts';
import '../styles/title-screen.css';

const LOGO_URL = '/assets/logo.png';

type TitleModalKind = 'continue' | 'options' | 'help' | null;

function PlayIcon() {
  return (
    <svg class="title-btn-svg is-play" viewBox="0 0 36 36" aria-hidden="true">
      <path
        d="M9 6.5 L30 18 L9 29.5 Z"
        fill="#ffffff"
        stroke="#0f1b33"
        stroke-width="4"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function BookmarkIcon() {
  return (
    <svg class="title-btn-svg" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M8 5 H24 V27 L16 21.5 L8 27 Z"
        fill="#ffffff"
        stroke="#0f1b33"
        stroke-width="3.2"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function WrenchIcon() {
  return (
    <svg class="title-btn-svg" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M23.5 5.5 A6.2 6.2 0 0 0 15.2 13.4 L6.4 22.2 A2.6 2.6 0 0 0 10.1 25.9 L18.9 17.1 A6.2 6.2 0 0 0 26.8 8.8 L23.2 12.4 L19.8 9.0 Z"
        fill="#ffffff"
        stroke="#0f1b33"
        stroke-width="2.8"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg class="title-btn-svg" viewBox="0 0 32 32" aria-hidden="true">
      <circle
        cx="16"
        cy="16"
        r="12.5"
        fill="#ffffff"
        stroke="#0f1b33"
        stroke-width="3"
      />
      <path
        d="M12.6 12.6 C12.6 10.4 14.2 9.1 16.2 9.1 C18.3 9.1 19.7 10.3 19.7 12.1 C19.7 13.5 18.8 14.4 17.3 15.3 C16.3 15.9 15.9 16.5 15.9 17.7 V18.2"
        fill="none"
        stroke="#0f1b33"
        stroke-width="3"
        stroke-linecap="round"
      />
      <circle cx="16" cy="22.4" r="1.8" fill="#0f1b33" />
    </svg>
  );
}

export function TitleScreen(props: {
  masters?: AppMasters;
  worlds: WorldMetaRecord[];
  onStartNew: () => void;
  onLoadWorld: (worldId: string) => void;
  onDeleteWorld: (worldId: string) => void;
  onExportWorld: (worldId: string) => void;
  onImportWorld: (jsonText: string) => void;
}) {
  const {
    worlds,
    onStartNew,
    onLoadWorld,
    onDeleteWorld,
    onExportWorld,
    onImportWorld
  } = props;

  const [activeModal, setActiveModal] = useState<TitleModalKind>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!activeModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal]);

  return (
    <div class="title-keyvisual-screen">
      {/* 右上：バージョン表記のみ（シンプル） */}
      <div class="title-version-label" aria-label="バージョン情報">
        Ver.0.172
      </div>

      {/* 中央上部：正式ロゴ＋キャッチコピー */}
      <section class="title-logo-cluster" aria-label="タイトルロゴ">
        <h1 class="title-logo-heading">
          <img
            src={LOGO_URL}
            alt="IMAMON PHOTO MONSTER BREEDING"
            class="title-hero-logo"
          />
        </h1>
        <p class="title-tagline-pop">写真から生まれる、キミだけのモンスター</p>
      </section>

      {/* 右下：添付画像準拠の縦4ボタンメニュー */}
      <nav class="title-menu-stack" aria-label="タイトルメニュー">
        <button
          type="button"
          class="title-menu-btn is-start"
          onClick={onStartNew}
        >
          <span class="title-menu-btn-inner">
            <PlayIcon />
            <span class="title-menu-btn-label">はじめる</span>
          </span>
        </button>

        <button
          type="button"
          class="title-menu-btn is-continue"
          onClick={() => setActiveModal('continue')}
        >
          <span class="title-menu-btn-inner">
            <BookmarkIcon />
            <span class="title-menu-btn-label">つづきから</span>
          </span>
        </button>

        <button
          type="button"
          class="title-menu-btn is-secondary"
          onClick={() => setActiveModal('options')}
        >
          <span class="title-menu-btn-inner">
            <WrenchIcon />
            <span class="title-menu-btn-label">オプション</span>
          </span>
        </button>

        <button
          type="button"
          class="title-menu-btn is-secondary"
          onClick={() => setActiveModal('help')}
        >
          <span class="title-menu-btn-inner">
            <HelpIcon />
            <span class="title-menu-btn-label">遊び方</span>
          </span>
        </button>
      </nav>

      {/* 左下：コピーライト */}
      <div class="title-copyright">© IMAMON Project</div>

      {/* JSONバックアップ読込用の隠しinput */}
      <input
        ref={importRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const input = e.currentTarget as HTMLInputElement;
          const file = input.files?.[0];
          if (!file) return;
          const text = await file.text();
          input.value = '';
          onImportWorld(text);
          setActiveModal(null);
        }}
      />

      {/* モーダル群（1280×720 ビューポート内に完全収容） */}
      {activeModal && (
        <div
          class="title-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveModal(null);
          }}
        >
          <div
            class="title-modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="title-modal-heading"
          >
            <div class="title-modal-header">
              <h2 id="title-modal-heading" class="title-modal-title">
                {activeModal === 'continue' && '🔖 セーブスロット（つづきから）'}
                {activeModal === 'options' && '🔧 オプション・データ管理'}
                {activeModal === 'help' && '❓ IMAMON の遊び方'}
              </h2>
              <button
                type="button"
                class="title-modal-close"
                onClick={() => setActiveModal(null)}
                aria-label="閉じる"
              >
                ✕
              </button>
            </div>

            {activeModal === 'continue' && (
              <div class="title-modal-body">
                <div class="title-save-scroll">
                  {worlds.length === 0 ? (
                    <div class="title-empty-slots">
                      <p class="title-empty-lead">まだ冒険の記録がありません</p>
                      {[1, 2, 3].map((slotNum) => (
                        <button
                          key={slotNum}
                          type="button"
                          class="title-empty-slot-card"
                          onClick={() => {
                            setActiveModal(null);
                            onStartNew();
                          }}
                        >
                          <span class="empty-slot-tag">SLOT 0{slotNum}</span>
                          <span class="empty-slot-text">＋ 新しい箱庭をつくる</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    worlds.map((w, idx) => {
                      const d = dayToCalendarDate(w.currentDay);
                      return (
                        <div key={w.worldId} class="title-save-card">
                          <div class="title-save-card-top">
                            <span class="save-slot-num">
                              SLOT {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span class="save-slot-mil">
                              💰 {w.playerMil.toLocaleString()} MIL
                            </span>
                          </div>
                          <div class="title-save-card-name">{w.slotName}</div>
                          <div class="title-save-card-meta">
                            第{d.year}年 {d.month}月 第{d.weekInMonth}週（{d.dayOfWeek}日目）
                          </div>
                          <div class="title-save-card-actions">
                            <button
                              type="button"
                              class="title-continue-btn"
                              onClick={() => {
                                setActiveModal(null);
                                onLoadWorld(w.worldId);
                              }}
                            >
                              ▶ つづきから
                            </button>
                            <button
                              type="button"
                              class="title-mini-btn"
                              title="JSONバックアップを保存"
                              onClick={() => onExportWorld(w.worldId)}
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              class="title-mini-btn is-danger"
                              title="このセーブデータを削除"
                              onClick={() => onDeleteWorld(w.worldId)}
                            >
                              削除
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div class="title-modal-footer">
                  <button
                    type="button"
                    class="title-import-btn"
                    onClick={() => importRef.current?.click()}
                  >
                    📤 バックアップ読込（JSON）
                  </button>
                </div>
              </div>
            )}

            {activeModal === 'options' && (
              <div class="title-modal-body">
                <div class="title-option-list">
                  <div class="title-option-card">
                    <div>
                      <div class="title-option-name">セーブデータのインポート</div>
                      <div class="title-option-desc">
                        書き出した JSON バックアップファイルから箱庭を復元します。
                      </div>
                    </div>
                    <button
                      type="button"
                      class="title-continue-btn is-compact"
                      onClick={() => importRef.current?.click()}
                    >
                      📤 読込
                    </button>
                  </div>

                  <div class="title-option-card">
                    <div>
                      <div class="title-option-name">画面表示モード</div>
                      <div class="title-option-desc">
                        仮想解像度 1280 × 720（16:9）等倍スケーリング固定で表示中
                      </div>
                    </div>
                    <span class="title-option-pill">16:9 固定</span>
                  </div>

                  <div class="title-option-card">
                    <div>
                      <div class="title-option-name">ファーストリリース仕様</div>
                      <div class="title-option-desc">
                        7属性（無属性なし）・1/256 プロト出現有効・擬似5代血統自動付与
                      </div>
                    </div>
                    <span class="title-option-pill">Ver.0.172</span>
                  </div>

                  <div class="title-option-card">
                    <div>
                      <div class="title-option-name">開発者向けシミュレータ</div>
                      <div class="title-option-desc">
                        写真解析・生成・交配・血統検証ツール（別タブで開きます）
                      </div>
                    </div>
                    <a
                      href="/debug.html"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="title-mini-btn is-link"
                    >
                      開く ↗
                    </a>
                  </div>
                </div>
              </div>
            )}

            {activeModal === 'help' && (
              <div class="title-modal-body">
                <ol class="title-help-steps">
                  <li class="title-help-step">
                    <span class="title-help-num">1</span>
                    <div>
                      <div class="title-help-heading">写真からキミだけのモンスターを誕生</div>
                      <p class="title-help-text">
                        手元の写真を選ぶと色合いや特徴を解析し、7属性・個性豊かな顔パーツを持つモンスターが生まれます（写真データは解析後に即破棄されます）。
                      </p>
                    </div>
                  </li>
                  <li class="title-help-step">
                    <span class="title-help-num">2</span>
                    <div>
                      <div class="title-help-heading">全国の地区に箱庭を開設して育成</div>
                      <p class="title-help-text">
                        7地域・47地区から拠点を選び、日送りでモンスターを育てながら最強のブリーダーを目指します。
                      </p>
                    </div>
                  </li>
                  <li class="title-help-step">
                    <span class="title-help-num">3</span>
                    <div>
                      <div class="title-help-heading">5代血統と交配で次世代へつなぐ</div>
                      <p class="title-help-text">
                        すべてのモンスターに5代血統が刻まれます。相性を見極めて交配し、伝説の血統を築き上げましょう。
                      </p>
                    </div>
                  </li>
                </ol>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
