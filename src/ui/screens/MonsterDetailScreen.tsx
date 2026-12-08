import { useEffect, useState } from 'preact/hooks';
import type { MonsterPublicViewDTO, PedigreeNode } from '../../core/types/monster.ts';
import { DexiePedigreeResolver } from '../../infra/db/worldRepository.ts';
import { imamonDb } from '../../infra/db/imamonDb.ts';
import { CONSTITUTION_LABELS, decodeFactors, STAT_NAMES } from '../../debug/debugWidgets.tsx';
import { MonsterPortrait } from '../components/MonsterPortrait.tsx';
import type { AppMasters } from '../masterLoader.ts';

export function MonsterDetailScreen(props: {
  worldId: string;
  currentDay: number;
  monster: MonsterPublicViewDTO;
  sireId: string | null;
  damId: string | null;
  masters: AppMasters;
  onBack: () => void;
}) {
  const { worldId, currentDay, monster, sireId, damId, masters, onBack } = props;
  const [parents, setParents] = useState<{ sire: PedigreeNode | null; dam: PedigreeNode | null }>({
    sire: null,
    dam: null
  });

  useEffect(() => {
    const resolver = new DexiePedigreeResolver(imamonDb);
    Promise.all([
      sireId ? resolver.getPedigreeNode(worldId, sireId) : Promise.resolve(null),
      damId ? resolver.getPedigreeNode(worldId, damId) : Promise.resolve(null)
    ])
      .then(([sire, dam]) => setParents({ sire, dam }))
      .catch(() => setParents({ sire: null, dam: null }));
  }, [worldId, sireId, damId]);

  const spName = (id: string) => masters.species.find((s) => s.id === id)?.name ?? id;
  const attrName = (id: number) =>
    masters.attributes.find((a) => a.numId === id)?.name ?? String(id);
  const lineageName = (id: number) =>
    `${masters.species.find((s) => s.numId === id)?.name ?? id}系`;

  const ageDays = Math.max(0, currentDay - monster.birthDay);
  const ageYears = Math.floor(ageDays / 350);
  const ageWeeks = Math.floor((ageDays % 350) / 7);
  const factors = decodeFactors(monster.factorMask32);

  // 表示用の最大値目安（現在能力バーの視覚スケーリング専用・隠し潜在値は一切参照しない）
  const maxCurrent = Math.max(250, ...monster.currentStats);

  return (
    <div class="landscape-grid">
      {/* 左：キャラクター主役ステージ */}
      <section class="hero-stage">
        <div class="stage-top-badges">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <span class="hud-pill is-sun">
              {monster.lifeStage === 1 ? '現役' : monster.lifeStage === 0 ? '幼年' : '引退'}
            </span>
            <strong style={{ fontSize: '1.25rem' }}>
              {monster.name} {monster.sex === 0 ? '♂' : '♀'}
            </strong>
            <span class="hud-pill">
              {ageYears}歳{ageWeeks}週 ／ 第{monster.generation}世代
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
            <span class="hud-pill is-sky">{spName(monster.speciesId)}</span>
            <span class="hud-pill">{attrName(monster.attrId)}</span>
            <span class="hud-pill">{lineageName(monster.lineageId)}</span>
          </div>
        </div>

        <div class="stage-center-art">
          <MonsterPortrait
            snapshot={monster.appearance}
            bodies={masters.bodies}
            commonParts={masters.commonParts}
            variant="stage"
          />
          <div class="stage-ground-shadow" aria-hidden="true" />
        </div>

        <div class="stage-bottom-bar">
          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span
              class={`hud-pill ${
                monster.fatigue < 40 ? 'is-ok' : monster.fatigue < 70 ? 'is-warn' : 'is-danger'
              }`}
            >
              疲労 {Math.round(monster.fatigue)}/100
            </span>
            <span class="hud-pill">体質: {CONSTITUTION_LABELS[monster.constitution]}</span>
            <span class="hud-pill">
              {monster.injuryDaysLeft > 0 ? `怪我治療中（残${monster.injuryDaysLeft}日）` : '健康'}
            </span>
          </div>

          <button type="button" class="pop-btn is-sm" onClick={onBack}>
            ← ホームへ戻る
          </button>
        </div>
      </section>

      {/* 右：現在能力8項目＋因子・血統概要（MonsterPublicViewDTOのみ） */}
      <aside class="pop-panel">
        <h2 style={{ fontSize: '1.05rem', flex: 'none' }}>現在能力＆血統プロフィール</h2>

        <div class="panel-scroll">
          <div class="pop-subbox" style={{ marginBlockEnd: '0.55rem' }}>
            <h3 style={{ margin: '0 0 0.45rem', fontSize: '0.9rem' }}>現在能力（8項目）</h3>
          {STAT_NAMES.map((statName, idx) => {
            const val = monster.currentStats[idx]!;
            const pct = Math.min(100, Math.round((val / maxCurrent) * 100));
            return (
              <div key={statName} class="stat-bar-row">
                <strong>{statName}</strong>
                <div class="meter-track">
                  <div
                    class="meter-fill"
                    style={{ width: `${pct}%`, background: 'var(--blue)' }}
                  />
                </div>
                <strong style={{ textAlign: 'end' }}>{Math.round(val)}</strong>
              </div>
            );
          })}
        </div>

        <div class="pop-subbox">
          <div style={{ marginBlockEnd: '0.5rem' }}>
            <strong style={{ fontSize: '0.86rem' }}>保有因子: </strong>
            {factors.length > 0 ? (
              factors.map((f) => (
                <span
                  key={f}
                  class="hud-pill is-sun"
                  style={{ marginInlineEnd: '0.3rem', fontSize: '0.76rem' }}
                >
                  ★{f}
                </span>
              ))
            ) : (
              <span style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>なし</span>
            )}
          </div>
          <div style={{ fontSize: '0.85rem', fontWeight: 700 }}>
            <strong>5代血統（直近両親）: </strong>
            父:{' '}
            {parents.sire
              ? `${spName(parents.sire.speciesId)}（${lineageName(parents.sire.lineageId)}）`
              : '初代以前'}{' '}
            ／ 母:{' '}
            {parents.dam
              ? `${spName(parents.dam.speciesId)}（${lineageName(parents.dam.lineageId)}）`
              : '初代以前'}
          </div>
        </div>
        </div>
      </aside>
    </div>
  );
}
