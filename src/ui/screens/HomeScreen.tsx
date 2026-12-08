import { useState } from 'preact/hooks';
import type { MonsterPublicViewDTO } from '../../core/types/monster.ts';
import type { WorldSnapshot } from '../../core/types/world.ts';
import { MonsterPortrait } from '../components/MonsterPortrait.tsx';
import type { AppMasters } from '../masterLoader.ts';

function formatAgeLabel(currentDay: number, birthDay: number): string {
  const days = Math.max(0, currentDay - birthDay);
  const years = Math.floor(days / 350);
  const weeks = Math.floor((days % 350) / 7);
  return `${years}歳${weeks}週`;
}

function MysteryEggSvg() {
  return (
    <svg
      viewBox="0 0 180 180"
      width="150"
      height="150"
      class="hero-bob"
      role="img"
      aria-label="モンスターのタマゴ"
    >
      <defs>
        <linearGradient id="eggGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fffbeb" />
          <stop offset="65%" stop-color="#fde047" />
          <stop offset="100%" stop-color="#f59e0b" />
        </linearGradient>
      </defs>
      {/* Sparkles */}
      <path d="M28 52 L33 40 L38 52 L50 57 L38 62 L33 74 L28 62 L16 57 Z" fill="#facc15" stroke="#162033" stroke-width="2.5" />
      <path d="M142 36 L146 27 L150 36 L159 40 L150 44 L146 53 L142 44 L133 40 Z" fill="#38bdf8" stroke="#162033" stroke-width="2.5" />
      <circle cx="152" cy="105" r="7" fill="#f472b6" stroke="#162033" stroke-width="2.5" />
      {/* Egg body */}
      <path
        d="M90 22 C56 22 38 72 38 112 C38 144 61 162 90 162 C119 162 142 144 142 112 C142 72 124 22 90 22 Z"
        fill="url(#eggGrad)"
        stroke="#162033"
        stroke-width="4.5"
      />
      {/* Egg patterns */}
      <circle cx="70" cy="78" r="11" fill="#fb923c" stroke="#162033" stroke-width="2.5" />
      <circle cx="114" cy="96" r="14" fill="#38bdf8" stroke="#162033" stroke-width="2.5" />
      <circle cx="78" cy="126" r="9" fill="#f472b6" stroke="#162033" stroke-width="2.5" />
      {/* Gloss */}
      <ellipse cx="72" cy="48" rx="9" ry="15" transform="rotate(-24 72 48)" fill="#ffffff" opacity="0.82" />
    </svg>
  );
}

export function HomeScreen(props: {
  world: WorldSnapshot;
  publicMonsters: MonsterPublicViewDTO[];
  masters: AppMasters;
  isAdvancing: boolean;
  onAdvanceDay: () => void;
  onGoPhotoBirth: () => void;
  onOpenMonsterDetail: (monsterId: string) => void;
  onBackToTitle?: () => void;
}) {
  const {
    world,
    publicMonsters,
    masters,
    isAdvancing,
    onAdvanceDay,
    onGoPhotoBirth,
    onOpenMonsterDetail
  } = props;

  const activeMonster = publicMonsters.find((m) => m.lifeStage === 1) ?? null;
  const nurseryMonsters = publicMonsters.filter((m) => m.lifeStage === 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const featured =
    publicMonsters.find((m) => m.monsterId === selectedId) ??
    activeMonster ??
    nurseryMonsters[0] ??
    null;

  const spName = (id: string) => masters.species.find((s) => s.id === id)?.name ?? id;
  const attrName = (id: number) =>
    masters.attributes.find((a) => a.numId === id)?.name ?? String(id);
  const lineageName = (id: number) =>
    `${masters.species.find((s) => s.numId === id)?.name ?? id}系`;

  const fatigueColor =
    !featured || featured.fatigue < 40
      ? '#16a34a'
      : featured.fatigue < 70
        ? '#eab308'
        : '#dc2626';

  return (
    <div class="landscape-grid">
      {/* 左：キャラクター主役の箱庭ステージ */}
      <section class="hero-stage">
        {featured ? (
          <>
            <div class="stage-top-badges">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                <span class="hud-pill is-sun">
                  {featured.lifeStage === 1 ? '現役' : '幼年'}
                </span>
                <span
                  style={{
                    fontWeight: 900,
                    fontSize: '1.12rem',
                    color: 'var(--ink)',
                    textShadow: '2px 2px 0 #ffffff'
                  }}
                >
                  {featured.name} {featured.sex === 0 ? '♂' : '♀'}
                </span>
                <span class="hud-pill">
                  {formatAgeLabel(world.meta.currentDay, featured.birthDay)}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                <span class="hud-pill is-sky">{spName(featured.speciesId)}</span>
                <span class="hud-pill">{attrName(featured.attrId)}</span>
                <span class="hud-pill">{lineageName(featured.lineageId)}</span>
              </div>
            </div>

            <div class="stage-center-art">
              <div class="hero-bob">
                <MonsterPortrait
                  snapshot={featured.appearance}
                  bodies={masters.bodies}
                  commonParts={masters.commonParts}
                  variant="stage"
                />
              </div>
              <div class="stage-ground-shadow" aria-hidden="true" />
            </div>

            <div class="stage-bottom-bar">
              <div style={{ flex: '1 1 160px', minWidth: '140px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.76rem',
                    fontWeight: 900,
                    marginBlockEnd: '0.15rem'
                  }}
                >
                  <span>疲労コンディション</span>
                  <span>{featured.fatigue} / 100</span>
                </div>
                <div class="meter-track">
                  <div
                    class="meter-fill"
                    style={{
                      width: `${Math.min(100, featured.fatigue)}%`,
                      background: fatigueColor
                    }}
                  />
                </div>
              </div>

              <button
                type="button"
                class="pop-btn is-blue is-sm"
                onClick={() => onOpenMonsterDetail(featured.monsterId)}
              >
                詳細・血統を見る
              </button>
            </div>
          </>
        ) : (
          <>
            <div class="stage-top-badges">
              <span class="hud-pill is-sun">はじめのパートナーを迎えよう</span>
            </div>

            <div class="stage-center-art">
              <MysteryEggSvg />
              <div class="stage-ground-shadow" aria-hidden="true" />
            </div>

            <div class="stage-bottom-bar" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 900, fontSize: '0.86rem' }}>
                写真から最初のモンスターを誕生させよう！
              </span>
              <button type="button" class="pop-btn is-pink" onClick={onGoPhotoBirth}>
                写真から誕生させる
              </button>
            </div>
          </>
        )}
      </section>

      {/* 右：日送り・写真誕生・在籍モンスター一覧（アクションボタンは常に上部固定） */}
      <aside class="pop-panel">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', flex: 'none' }}>
          <button
            type="button"
            class="pop-btn is-orange is-lg is-full"
            disabled={isAdvancing}
            onClick={onAdvanceDay}
          >
            {isAdvancing ? '1日進行中...' : '▶ 次の日へ進む'}
          </button>

          <button type="button" class="pop-btn is-teal is-full" onClick={onGoPhotoBirth}>
            写真からモンスター誕生
          </button>
        </div>

        <div
          class="pop-subbox"
          style={{
            flex: '1 1 auto',
            display: 'flex',
            flexDirection: 'column',
            minBlockSize: 0,
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBlockEnd: '0.45rem',
              flex: 'none'
            }}
          >
            <h3 style={{ fontSize: '0.92rem', whiteSpace: 'nowrap' }}>センター在籍モンスター</h3>
            <span class="hud-pill">{publicMonsters.length}体</span>
          </div>

          <div class="panel-scroll">
            {publicMonsters.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                まだモンスターがいません。「写真からモンスター誕生」から新しい仲間を迎え入れましょう。
              </p>
            ) : (
              publicMonsters.map((m) => {
                const isSelected = featured?.monsterId === m.monsterId;
                return (
                  <div
                    key={m.monsterId}
                    class={`slot-card${isSelected ? ' is-selected' : ''}`}
                    style={{ cursor: 'pointer', padding: '0.4rem 0.55rem' }}
                    onClick={() => setSelectedId(m.monsterId)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                      <MonsterPortrait
                        snapshot={m.appearance}
                        bodies={masters.bodies}
                        commonParts={masters.commonParts}
                        variant="thumb"
                      />
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 900,
                            fontSize: '0.86rem',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }}
                        >
                          {m.name} {m.sex === 0 ? '♂' : '♀'}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)', fontWeight: 700 }}>
                          {m.lifeStage === 1 ? '現役' : '幼年'} ／ {spName(m.speciesId)} ／{' '}
                          {attrName(m.attrId)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      class="pop-btn is-sm is-blue"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMonsterDetail(m.monsterId);
                      }}
                    >
                      詳細
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
