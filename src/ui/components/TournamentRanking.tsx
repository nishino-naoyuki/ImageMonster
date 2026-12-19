import { RivalTag, currentRivalFace } from './RivalUi.tsx';
import { useMemo, useState } from 'preact/hooks';
import { competitionStartDay, isCompetitionAge, DAYS_PER_WEEK, DAYS_PER_YEAR } from '../../core/game/rules.ts';
import { RANK_LETTERS, weekInfo } from '../../core/game/tournament.ts';
import { districtName, districtRanking, nationalRanking } from '../../core/game/tournamentDay.ts';
import { playerCompetitors, type Snap } from '../../core/game/dayProcessor.ts';
import { emptyCareer } from '../../core/game/economy.ts';
import { cpuGoodsId } from '../../core/game/goods.ts';
import { GoodsTag, equippedGoodsId, Modal, Portrait, ageText, cpuAppearance, fmtMil, sexMark, speciesName } from './GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { StatsAndSkills } from './StatsAndSkills.tsx';

/**
 * ランキング（現役・幼年）と自牧場の大会成績。
 * 2026-12-14：大会画面のタブから記録室へ移し、スマホで読める大きさにした（g-table is-large）。
 */
export function TournamentRanking(props: { snapshot: Snap; masters: AppMasters }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const thisWeek = weekInfo(masters.calendar, today);
  /** 自牧場の現役（複数可、DEC-20261212-50） */
  const actives = s.monsters.filter((m) => m.lifeStage === 1);
  const activeKey = actives.map((m) => m.monsterId).join(',');
  const ctx = { cpu: s.progress.cpu, players: playerCompetitors(s, thisWeek.absWeek, false), playerDistrict: s.playerCenter.areaId, day: today };
  const ranking = useMemo(() => districtRanking(ctx, s.playerCenter.areaId, thisWeek.absWeek), [s.progress.cpu, activeKey, today]);
  const speciesOfPlayer = new Map(s.monsters.map((m) => [m.monsterId, m.speciesId]));
  const [scope, setScope] = useState<string>(s.playerCenter.areaId);
  const [viewId, setViewId] = useState<string | null>(null);
  const cpuById = useMemo(() => new Map(s.progress.cpu.map((c) => [c.id, c])), [s.progress.cpu]);
  const viewRows = useMemo(() => {
    const base = scope === 'national' ? nationalRanking(ctx, thisWeek.absWeek).map((r, i) => ({ ...r, position: i + 1, rankIndex: 0 })) : scope === s.playerCenter.areaId ? ranking : districtRanking(ctx, scope, thisWeek.absWeek);
    return base.map((r) => ({ ...r, speciesId: r.isPlayer ? (speciesOfPlayer.get(r.id) ?? '') : (cpuById.get(r.id)?.speciesId ?? '') }));
  }, [scope, ranking, cpuById]);
  const viewRow = viewRows.find((r) => r.id === viewId) ?? null;
  /** 装備中のグッズ（自牧場は所持品から、CPU は個体ごとに決まったもの、DEC-20261213-06） */
  const face = currentRivalFace(s, masters);
  const goodsIdOf = (id: string): string | null => {
    const c = cpuById.get(id);
    return c ? cpuGoodsId(c) : equippedGoodsId(s.progress.goods, id);
  };
  /** 幼年（0歳）の一覧：CPU も自牧場も、1歳になると現役になって大会に出られる（DEC-20261212-41） */
  const [listKind, setListKind] = useState<'active' | 'juvenile'>('active');
  const [juvId, setJuvId] = useState<string | null>(null);
  const juvRows = useMemo(() => {
    const inScope = (d: string) => scope === 'national' || d === scope;
    const rows = s.progress.cpu
      .filter((c) => !c.retired && !isCompetitionAge(today, c.birthDay) && inScope(c.district))
      .map((c) => ({ id: c.id, name: c.name, speciesId: c.speciesId, district: c.district, birthDay: c.birthDay, sex: c.sex, isPlayer: false }));
    if (inScope(s.playerCenter.areaId)) {
      for (const m of s.monsters) {
        if (m.lifeStage === 0) rows.push({ id: m.monsterId, name: m.name, speciesId: m.speciesId, district: s.playerCenter.areaId, birthDay: m.birthDay, sex: m.sex, isPlayer: true });
      }
    }
    return rows.sort((a, b) => a.birthDay - b.birthDay);
  }, [scope, s.progress.cpu, s.monsters, today]);
  return (
    <>
            <div class="g-panel is-scroll" style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                <select
                  value={listKind}
                  onChange={(e) => setListKind((e.target as HTMLSelectElement).value as 'active' | 'juvenile')}
                  class="g-select-big"
                >
                  <option value="active">現役ランキング（直近50週）</option>
                  <option value="juvenile">幼年（1歳になると大会へ）</option>
                </select>
                <select
                  value={scope}
                  onChange={(e) => setScope((e.target as HTMLSelectElement).value)}
                  class="g-select-big"
                >
                  <option value="national">全国</option>
                  {masters.regions.regions.map((r) => (
                    <optgroup key={r.id} label={r.name}>
                      {r.districts.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                          {d.id === s.playerCenter.areaId ? '（自地区）' : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <span class="g-muted" style={{ fontSize: '19px' }}>名前を押すと{listKind === 'juvenile' ? '能力' : '戦績と能力'}を見られます</span>
              </div>
              {listKind === 'juvenile' ? (
                <>
                  <table class="g-table is-large">
                    <thead>
                      <tr>
                        <th>名前</th>
                        <th>種族</th>
                        <th>地区</th>
                        <th>年齢</th>
                        <th>大会に出られるまで</th>
                      </tr>
                    </thead>
                    <tbody>
                      {juvRows.slice(0, 200).map((r) => (
                        <tr key={r.id} class={r.isPlayer ? 'is-me' : ''} style={{ cursor: 'pointer' }} onClick={() => setJuvId(r.id)}>
                          <td style={{ textDecoration: 'underline' }}>
                            {r.name} {sexMark(r.sex)}
                          </td>
                          <td>{speciesName(masters, r.speciesId)}</td>
                          <td>{districtName(masters.regions, r.district)}</td>
                          <td>{ageText(today, r.birthDay)}</td>
                          <td>あと{Math.max(1, Math.ceil((competitionStartDay(r.birthDay) - today) / DAYS_PER_WEEK))}週</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {juvRows.length === 0 && <div class="g-muted">この地区には幼年がいません（毎年3月最終週に生まれます）</div>}
                  {juvRows.length > 200 && <div class="g-muted">ほか {juvRows.length - 200}体（地区を選ぶと絞り込めます）</div>}
                </>
              ) : (
              <table class="g-table is-large">
                <thead>
                  <tr>
                    <th>順位</th>
                    {scope !== 'national' && <th>ランク</th>}
                    <th>名前</th>
                    <th>種族</th>
                    {scope === 'national' && <th>地区</th>}
                    <th>ポイント</th>
                    <th>賞金</th>
                  </tr>
                </thead>
                <tbody>
                  {viewRows
                    .filter((r, i) => i < 100 || r.isPlayer)
                    .map((r) => (
                      <tr key={r.id} class={r.isPlayer ? 'is-me' : ''} style={{ cursor: 'pointer' }} onClick={() => setViewId(r.id)}>
                        <td>{r.position}</td>
                        {scope !== 'national' && <td>{RANK_LETTERS[r.rankIndex]}</td>}
                        <td>
                          <span style={{ textDecoration: 'underline' }}>{r.name}</span>
                          <GoodsTag goodsId={goodsIdOf(r.id)} size={24} />
                          <RivalTag progress={s.progress} id={r.id} face={face} />
                        </td>
                        <td>{speciesName(masters, r.speciesId)}</td>
                        {scope === 'national' && <td>{districtName(masters.regions, r.district)}</td>}
                        <td>{(r.stats.total10 / 10).toFixed(1)}</td>
                        <td>{r.stats.prize.toLocaleString()}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              )}
            </div>
      {viewRow && (() => {
        const mine = viewRow.isPlayer ? s.monsters.find((x) => x.monsterId === viewRow.id) : undefined;
        const c = cpuById.get(viewRow.id);
        const career = mine ? (s.progress.careers[mine.monsterId] ?? emptyCareer()) : null;
        const birthDay = mine?.birthDay ?? c?.birthDay ?? today;
        const sex = (mine?.sex ?? c?.sex ?? 0) as 0 | 1;
        const matches = career?.matches ?? c?.matches ?? 0;
        const wins = career?.wins ?? c?.wins ?? 0;
        const titles = career?.titles ?? c?.titles ?? [];
        return (
          <Modal title={`${viewRow.name} ${sexMark(sex)}`} onClose={() => setViewId(null)} wide>
            <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
              {mine ? (
                <Portrait monster={mine} masters={masters} size={110} />
              ) : c ? (
                <Portrait monster={{ name: c.name, appearance: cpuAppearance(masters, c.speciesId, c.attrId) }} masters={masters} size={110} />
              ) : null}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '22px' }}>
                {goodsIdOf(viewRow.id) && (
                  <span>
                    装備中のグッズ：
                    <GoodsTag goodsId={goodsIdOf(viewRow.id)} size={26} withName />
                  </span>
                )}
                <span>
                  {speciesName(masters, viewRow.speciesId)}・{ageText(today, birthDay)}・{mine ? `自牧場（${s.playerCenter.name}）` : `${districtName(masters.regions, viewRow.district)}の牧場`}
                </span>
                <span>
                  通算 {matches}戦{wins}勝（勝率 {matches > 0 ? Math.round((wins / matches) * 100) : 0}%）
                </span>
                <span>
                  直近50週：{(viewRow.stats.total10 / 10).toFixed(1)}ポイント・賞金 {fmtMil(viewRow.stats.prize)}
                </span>
                {career?.best && <span>最高成績：{career.best}</span>}
                <span>タイトル：{titles.length > 0 ? titles.slice(-5).join('／') : 'なし'}</span>
              </div>
            </div>
            {(() => {
              // 2026-12-12 変更（DEC-20261212-35）：他牧場のモンスターも能力を見られる
              // 2026-12-13 変更（DEC-20261213-12）：能力はレーダーチャート、覚えている技も見せる
              const stats = mine ? mine.currentStats : c?.cur;
              if (!stats) return null;
              return <StatsAndSkills stats={stats} attrId={mine?.attrId ?? c?.attrId ?? 0} skillIds={mine?.skillIds ?? c?.skillIds ?? []} equipped={mine?.equippedSkillIds} />;
            })()}
          </Modal>
        );
      })()}
      {juvId && (() => {
        const mine = s.monsters.find((x) => x.monsterId === juvId);
        const c = cpuById.get(juvId);
        const name = mine?.name ?? c?.name ?? '';
        const stats = mine?.currentStats ?? c?.cur;
        const birthDay = mine?.birthDay ?? c?.birthDay ?? today;
        const district = c?.district ?? s.playerCenter.areaId;
        const speciesId = mine?.speciesId ?? c?.speciesId ?? '';
        return (
          <Modal title={`${name} ${sexMark((mine?.sex ?? c?.sex ?? 0) as 0 | 1)}`} onClose={() => setJuvId(null)} wide>
            <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
              {mine ? (
                <Portrait monster={mine} masters={masters} size={110} />
              ) : c ? (
                <Portrait monster={{ name: c.name, appearance: cpuAppearance(masters, c.speciesId, c.attrId) }} masters={masters} size={110} />
              ) : null}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '22px' }}>
                <span>
                  {speciesName(masters, speciesId)}・幼年 {ageText(today, birthDay)}・{mine ? `自牧場（${s.playerCenter.name}）` : `${districtName(masters.regions, district)}の牧場`}
                </span>
                <span>1歳になると現役になり、大会に出られます（あと{Math.max(1, Math.ceil((competitionStartDay(birthDay) - today) / DAYS_PER_WEEK))}週）</span>
              </div>
            </div>
            {stats && <StatsAndSkills stats={stats} attrId={mine?.attrId ?? c?.attrId ?? 0} skillIds={mine?.skillIds ?? c?.skillIds ?? []} equipped={mine?.equippedSkillIds} />}
          </Modal>
        );
      })()}
    </>
  );
}

export function TournamentLog(props: { snapshot: Snap }) {
  const s = props.snapshot;
  return (
            <div class="g-panel is-scroll" style={{ flex: 1 }}>
              <h3 class="g-big-h3">自牧場の大会成績</h3>
              <table class="g-table is-large">
                <thead>
                  <tr>
                    <th>日付</th>
                    <th>大会</th>
                    <th>名前</th>
                    <th>成績</th>
                    <th>賞金</th>
                  </tr>
                </thead>
                <tbody>
                  {[...s.progress.tournamentLog].reverse().map((r, i) => (
                    <tr key={i}>
                      <td>
                        {Math.floor(r.day / DAYS_PER_YEAR) + 1}年{Math.floor((r.day % DAYS_PER_YEAR) / DAYS_PER_WEEK) + 1}週
                      </td>
                      <td>{r.title}</td>
                      <td>{r.monsterName}</td>
                      <td>
                        {r.placeLabel}（{r.wins}勝{r.matches - r.wins}敗）
                      </td>
                      <td>{r.prize > 0 ? fmtMil(r.prize) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {s.progress.tournamentLog.length === 0 && <div class="g-muted">まだ大会に出ていません</div>}
            </div>
  );
}
