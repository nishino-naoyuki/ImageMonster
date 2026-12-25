import { useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { breedingCapacity } from '../../core/game/roster.ts';
import { DAYS_PER_WEEK, DAYS_PER_YEAR } from '../../core/game/rules.ts';
import { GameFrame, Portrait, Tabs, ageText, fmtMil, sexMark, speciesName } from '../components/GameUi.tsx';
import { CpuTrainerList } from '../components/CpuTrainerList.tsx';
import { RivalBook } from '../components/RivalUi.tsx';
import { DexPanel } from '../components/DexPanel.tsx';
import { dexOf, dexOwnedCount, dexTotal } from '../../core/game/dex.ts';
import { TournamentLog, TournamentRanking } from '../components/TournamentRanking.tsx';
import type { AppMasters } from '../masterLoader.ts';
import '../styles/skills.css';

/**
 * S11 記録室：図鑑（DEC-20261218-02、最初のタブ）・繁殖牧場（引退した個体）・殿堂（全国・世界大会の優勝）・アーカイブ（売却・死亡した個体）・全国のトレーナー（DEC-20261213-17）
 * 2026-12-14：大会画面にあったランキングと大会成績をここへ移した（大会画面はカレンダーと登録に絞る）。
 */
type Tab = 'dex' | 'ranking' | 'log' | 'rival' | 'farm' | 'hall' | 'archive' | 'trainers';

function dateText(day: number): string {
  return `${Math.floor(day / DAYS_PER_YEAR) + 1}年目 第${Math.floor((day % DAYS_PER_YEAR) / DAYS_PER_WEEK) + 1}週`;
}

export function RecordsScreen(props: { snapshot: Snap; masters: AppMasters; onBack: () => void; onOpenDetail: (monsterId: string) => void; initialTab?: Tab; backLabel?: string }) {
  const { snapshot: s, masters } = props;
  const [tab, setTab] = useState<Tab>(props.initialTab ?? 'dex');
  const farm = s.monsters.filter((m) => m.lifeStage === 2);
  return (
    <GameFrame title="記録室" snapshot={s} onBack={props.onBack} backLabel={props.backLabel}>
      <div class="g-body is-records" style={{ flexDirection: 'column' }}>
        <Tabs<Tab>
          tabs={[
            ['dex', `図鑑（${dexOwnedCount(dexOf(s.progress))}/${dexTotal(masters.species.map((x) => x.id))}）`],
            ['ranking', 'モンスター'], // 2026-12-20 ユーザー指示：「ランキング」→「モンスター」（モンスターの数もここに出す）
            ['log', '大会成績'],
            ['rival', 'ライバル'],
            ['farm', `繁殖牧場（${farm.length}/${breedingCapacity(s)}）`],
            ['hall', '殿堂'],
            ['archive', 'アーカイブ'],
            ['trainers', 'トレーナー']
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'dex' && <DexPanel snapshot={s} masters={masters} onOpenDetail={props.onOpenDetail} />}
        {tab === 'ranking' && <TournamentRanking snapshot={s} masters={masters} />}
        {tab === 'log' && <TournamentLog snapshot={s} />}
        {tab === 'rival' && <RivalBook snapshot={s} masters={masters} />}
        {tab === 'trainers' && (
          <div class="g-panel" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <CpuTrainerList snapshot={s} masters={masters} />
          </div>
        )}
        <div class="g-panel is-scroll" style={{ flex: 1, display: tab === 'dex' || tab === 'trainers' || tab === 'ranking' || tab === 'log' || tab === 'rival' ? 'none' : undefined }}>
          {tab === 'farm' && (
            <div class="g-card-grid">
              {farm.map((m) => {
                const c = s.progress.careers[m.monsterId];
                return (
                  <button key={m.monsterId} type="button" class="g-card" style={{ textAlign: 'left', color: '#fff' }} onClick={() => props.onOpenDetail(m.monsterId)}>
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <Portrait monster={m} masters={masters} size={70} />
                      <span>
                        <b>
                          {m.name} {sexMark(m.sex)}
                        </b>
                        <br />
                        {speciesName(masters, m.speciesId)}・{ageText(s.meta.currentDay, m.birthDay)}
                      </span>
                    </div>
                    <span class="g-muted">
                      {c ? `${c.matches}戦${c.wins}勝・${c.best ?? '大会実績なし'}` : '大会実績なし'}
                      {m.lastBredDay !== null ? `・最後の配合 ${dateText(m.lastBredDay)}` : ''}
                    </span>
                  </button>
                );
              })}
              {farm.length === 0 && <div class="g-muted">繁殖牧場にはまだ誰もいません。現役を引退させると入ります（交配に使えます）。</div>}
            </div>
          )}
          {tab === 'hall' && (
            <table class="g-table">
              <thead>
                <tr>
                  <th>日付</th>
                  <th>大会</th>
                  <th>名前</th>
                  <th>種族</th>
                </tr>
              </thead>
              <tbody>
                {[...s.progress.hall].reverse().map((h, i) => (
                  <tr key={i}>
                    <td>{dateText(h.day)}</td>
                    <td>{h.title} 優勝</td>
                    <td>{h.name}</td>
                    <td>{speciesName(masters, h.speciesId)}</td>
                  </tr>
                ))}
                {s.progress.hall.length === 0 && (
                  <tr>
                    <td colSpan={4} class="g-muted">
                      全国大会・世界大会で優勝すると殿堂入りします
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          {tab === 'archive' && (
            <table class="g-table">
              <thead>
                <tr>
                  <th>名前</th>
                  <th>種族</th>
                  <th>世代</th>
                  <th>成績</th>
                  <th>獲得賞金</th>
                  <th>記録</th>
                </tr>
              </thead>
              <tbody>
                {[...s.progress.archive].reverse().map((a, i) => (
                  <tr key={i}>
                    <td>
                      {a.name} {sexMark(a.sex)}
                    </td>
                    <td>{speciesName(masters, a.speciesId)}</td>
                    <td>第{a.generation}世代</td>
                    <td>
                      {a.career.matches}戦{a.career.wins}勝{a.career.best ? `・${a.career.best}` : ''}
                    </td>
                    <td>{fmtMil(a.prizeTotal)}</td>
                    <td>
                      {dateText(a.endDay)} {a.reason}
                    </td>
                  </tr>
                ))}
                {s.progress.archive.length === 0 && (
                  <tr>
                    <td colSpan={6} class="g-muted">
                      売却・死亡した個体の記録がここに残ります
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </GameFrame>
  );
}
