import { useMemo, useRef } from 'preact/hooks';
import type { WorldMetaRecord } from '../../core/ports/authorities.ts';
import type {
  AppearanceGeneticData,
  AppearancePartCategory,
  MonsterAppearanceSnapshot
} from '../../core/types/appearance.ts';
import { dayToCalendarDate } from '../../core/types/world.ts';
import { MonsterPortrait } from '../components/MonsterPortrait.tsx';
import type { AppMasters } from '../masterLoader.ts';

function buildShowcaseSnapshots(masters: AppMasters): MonsterAppearanceSnapshot[] {
  const cats: AppearancePartCategory[] = ['eyes', 'noses', 'mouths', 'ears', 'horns', 'crests'];
  const targetElements = ['fire', 'water', 'grass'] as const;
  const result: MonsterAppearanceSnapshot[] = [];

  for (let i = 0; i < 3; i++) {
    const sp = masters.species[i % masters.species.length];
    if (!sp) continue;
    const profile = masters.speciesDefaults[sp.id];
    const layout = masters.speciesLayouts[sp.id];
    if (!profile || !layout) continue;
    const preferredEl = targetElements[i]!;
    const bodyMatch =
      masters.bodies.find((b) => b.speciesId === sp.id && b.element === preferredEl) ??
      masters.bodies.find((b) => b.speciesId === sp.id);
    const element = bodyMatch?.element ?? preferredEl;

    const genes = {} as AppearanceGeneticData;
    for (const cat of cats) {
      genes[cat] = {
        id: profile[cat].id,
        layout: profile[cat].layout,
        wRatio: 1,
        xDelta: 0,
        yDelta: 0,
        aDelta: 0,
        gapRatio: 1,
        gapDelta: 0,
        present: Boolean(profile[cat].id)
      };
    }

    result.push({
      appearanceVersion: 1,
      speciesId: sp.id,
      element,
      profile,
      baseline: profile,
      layout,
      genes
    });
  }
  return result;
}

export function TitleScreen(props: {
  masters: AppMasters;
  worlds: WorldMetaRecord[];
  onStartNew: () => void;
  onLoadWorld: (worldId: string) => void;
  onDeleteWorld: (worldId: string) => void;
  onExportWorld: (worldId: string) => void;
  onImportWorld: (jsonText: string) => void;
}) {
  const {
    masters,
    worlds,
    onStartNew,
    onLoadWorld,
    onDeleteWorld,
    onExportWorld,
    onImportWorld
  } = props;
  const importRef = useRef<HTMLInputElement | null>(null);

  const mascots = useMemo(() => buildShowcaseSnapshots(masters), [masters]);

  return (
    <div class="landscape-grid">
      <section class="hero-stage" style={{ padding: '0.75rem 0.9rem' }}>
        <div class="stage-top-badges">
          <span class="hud-pill is-sun">PHOTO MONSTER BREEDING</span>
          <span class="hud-pill is-sky">7属性・5代血統</span>
        </div>

        <div class="stage-center-art" style={{ gap: '0.2rem' }}>
          <h1
            style={{
              margin: 0,
              fontSize: 'clamp(1.9rem, 3.8vw, 2.8rem)',
              fontWeight: 900,
              letterSpacing: '0.06em',
              lineHeight: 1.05,
              color: '#ff6b1a',
              textShadow: '3px 3px 0 #162033, -2px -2px 0 #ffffff, 2px -2px 0 #162033'
            }}
          >
            IMAMON
          </h1>
          <div
            style={{
              padding: '0.12rem 0.7rem',
              borderRadius: '999px',
              background: '#ffffff',
              border: '2px solid var(--ink)',
              fontWeight: 900,
              fontSize: '0.75rem',
              boxShadow: '2px 2px 0 var(--ink)'
            }}
          >
            写真から生まれるキミだけのモンスター
          </div>

          <div class="title-trio-row hero-bob" style={{ marginBlockStart: '0.25rem' }}>
            {mascots.map((snap, idx) => (
              <div
                key={snap.speciesId}
                class={`title-trio-item${idx === 1 ? ' is-center' : ''}`}
              >
                <MonsterPortrait
                  snapshot={snap}
                  bodies={masters.bodies}
                  commonParts={masters.commonParts}
                  variant="stage"
                />
              </div>
            ))}
          </div>
          <div class="stage-ground-shadow" aria-hidden="true" />
        </div>

        <div class="stage-bottom-bar" style={{ justifyContent: 'center', padding: '0.45rem 0.7rem' }}>
          <button type="button" class="pop-btn is-orange is-lg is-full" onClick={onStartNew}>
            ＋ 新しい箱庭を始める
          </button>
        </div>
      </section>

      <section class="pop-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flex: 'none'
          }}
        >
          <h2 style={{ fontSize: '1.05rem', whiteSpace: 'nowrap' }}>
            セーブスロット（{worlds.length}件）
          </h2>
          <div>
            <button
              type="button"
              class="pop-btn is-sm is-teal"
              onClick={() => importRef.current?.click()}
            >
              バックアップ読込
            </button>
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
              }}
            />
          </div>
        </div>

        <div class="panel-scroll">
          {worlds.length === 0 ? (
            <div class="pop-subbox" style={{ textAlign: 'center', padding: '1.5rem 0.8rem' }}>
              <p style={{ margin: '0 0 0.45rem', fontWeight: 900, fontSize: '0.92rem' }}>
                セーブデータがまだありません
              </p>
              <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: '0.8rem' }}>
                左の「＋ 新しい箱庭を始める」から地域と地区を選んでスタートできます。
              </p>
            </div>
          ) : (
            worlds.map((w) => {
              const d = dayToCalendarDate(w.currentDay);
              return (
                <div key={w.worldId} class="slot-card">
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 900,
                        fontSize: '0.92rem',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {w.slotName}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)', fontWeight: 700 }}>
                      第{d.year}年{d.month}月{d.weekInMonth}週({d.dayOfWeek}日) ／{' '}
                      <strong style={{ color: 'var(--ink)' }}>{w.playerMil.toLocaleString()} MIL</strong>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem', flexShrink: 0 }}>
                    <button
                      type="button"
                      class="pop-btn is-sm is-blue"
                      onClick={() => onLoadWorld(w.worldId)}
                    >
                      ▶ 遊ぶ
                    </button>
                    <button
                      type="button"
                      class="pop-btn is-sm"
                      onClick={() => onExportWorld(w.worldId)}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      class="pop-btn is-sm is-danger"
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
      </section>
    </div>
  );
}
