import { RivalTag, currentRivalFace } from './RivalUi.tsx';
import { useMemo, useState } from 'preact/hooks';
import { competitionStartDay, DAYS_PER_WEEK, DAYS_PER_YEAR } from '../../core/game/rules.ts';
import { RANK_LETTERS, weekInfo } from '../../core/game/tournament.ts';
import { districtName, districtRanking, nationalRanking } from '../../core/game/tournamentDay.ts';
import { playerCompetitors, type Snap } from '../../core/game/dayProcessor.ts';
import { weeksUntilCompetition } from '../../core/game/monsterView.ts';
import { countMonsters, juvenileRows } from '../../core/game/worldStats.ts';
import { emptyCareer } from '../../core/game/economy.ts';
import { cpuGoodsId } from '../../core/game/goods.ts';
import { GoodsTag, equippedGoodsId, Modal, Portrait, ageText, cpuAppearance, fmtMil, sexMark, speciesName } from './GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { StatsAndSkills } from './StatsAndSkills.tsx';
import { CpuMonsterTabs } from './CpuMonsterTabs.tsx';

export type SortDir = 1 | -1;
export type SortState<K extends string> = { key: K; dir: SortDir };

/** 見出しを押すと並べ替え（2026-12-20 ユーザー指示）。同じ見出しをもう一度押すと逆順 */
export function SortTh<K extends string>(props: { label: string; k: K; sort: SortState<K>; onSort: (s: SortState<K>) => void; firstDir?: SortDir }) {
  const on = props.sort.key === props.k;
  return (
    <th
      class={`g-sort-th ${on ? 'is-on' : ''}`}
      aria-sort={on ? (props.sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
      onClick={() => props.onSort(on ? { key: props.k, dir: (props.sort.dir * -1) as SortDir } : { key: props.k, dir: props.firstDir ?? 1 })}
    >
      {props.label}
      <span class="g-sort-mark">{on ? (props.sort.dir === 1 ? '▲' : '▼') : '⇅'}</span>
    </th>
  );
}

export function cmpBy<T>(get: (r: T) => number | string, dir: SortDir) {
  return (a: T, b: T) => {
    const x = get(a);
    const y = get(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ja');
    return c * dir;
  };
}

type ActKey = 'position' | 'rank' | 'name' | 'species' | 'district' | 'points' | 'prize';
type JuvKey = 'name' | 'species' | 'district' | 'age';

/**
 * 記録室「モンスター」タブ（2026-12-20 に「ランキング」から名前を変えた）：ランキング（現役・幼年）と自牧場の大会成績。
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
  const juvRows = useMemo(() => juvenileRows(s, scope), [scope, s.progress.cpu, s.monsters, today]);

  /** モンスターの数（2026-12-20 ユーザー依頼「全国の総モンスター数がどこかで見たい」）。引退していない CPU と自牧場の現役・幼年 */
  const counts = useMemo(() => countMonsters(s, scope), [scope, s.progress.cpu, s.monsters, today]);

  const [actSort, setActSort] = useState<SortState<ActKey>>({ key: 'position', dir: 1 });
  const [juvSort, setJuvSort] = useState<SortState<JuvKey>>({ key: 'age', dir: -1 });
  const sortedActive = useMemo(() => {
    type R = (typeof viewRows)[number];
    const get: Record<ActKey, (r: R) => number | string> = {
      position: (r) => r.position,
      rank: (r) => r.rankIndex,
      name: (r) => r.name,
      species: (r) => speciesName(masters, r.speciesId),
      district: (r) => districtName(masters.regions, r.district),
      points: (r) => r.stats.total10,
      prize: (r) => r.stats.prize
    };
    const c = cmpBy(get[actSort.key], actSort.dir);
    return [...viewRows].sort((a, b) => c(a, b) || a.position - b.position);
  }, [viewRows, actSort]);
  const sortedJuv = useMemo(() => {
    type R = (typeof juvRows)[number];
    const get: Record<JuvKey, (r: R) => number | string> = {
      name: (r) => r.name,
      species: (r) => speciesName(masters, r.speciesId),
      district: (r) => districtName(masters.regions, r.district),
      // 年上（生まれた日が早い）ほど大きい
      age: (r) => -r.birthDay
    };
    const c = cmpBy(get[juvSort.key], juvSort.dir);
    return [...juvRows].sort((a, b) => c(a, b) || a.birthDay - b.birthDay);
  }, [juvRows, juvSort]);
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
                <span class="g-muted" style={{ fontSize: '24px' }}>名前を押すと{listKind === 'juvenile' ? '能力' : '戦績と能力'}・見出しを押すと並べ替え</span>
              </div>
              <div class="g-mon-count">
                <span>
                  {scope === 'national' ? '全国' : districtName(masters.regions, scope)}のモンスター <b>{(counts.inScope.active + counts.inScope.juvenile).toLocaleString()}</b>体（現役 {counts.inScope.active.toLocaleString()}・幼年 {counts.inScope.juvenile.toLocaleString()}）
                </span>
                {scope !== 'national' && (
                  <span class="is-national">
                    全国 <b>{(counts.national.active + counts.national.juvenile).toLocaleString()}</b>体（現役 {counts.national.active.toLocaleString()}・幼年 {counts.national.juvenile.toLocaleString()}）
                  </span>
                )}
              </div>
              {listKind === 'juvenile' ? (
                <>
                  <table class="g-table is-large">
                    <thead>
                      <tr>
                        <SortTh label="名前" k="name" sort={juvSort} onSort={setJuvSort} />
                        <SortTh label="種族" k="species" sort={juvSort} onSort={setJuvSort} />
                        <SortTh label="地区" k="district" sort={juvSort} onSort={setJuvSort} />
                        <SortTh label="年齢" k="age" sort={juvSort} onSort={setJuvSort} firstDir={-1} />
                        <th>大会に出られるまで</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedJuv.slice(0, 200).map((r) => (
                        <tr key={r.id} class={r.isPlayer ? 'is-me' : ''} style={{ cursor: 'pointer' }} onClick={() => setJuvId(r.id)}>
                          <td style={{ textDecoration: 'underline' }}>
                            {r.name} {sexMark(r.sex)}
                          </td>
                          <td>{speciesName(masters, r.speciesId)}</td>
                          <td>{districtName(masters.regions, r.district)}</td>
                          <td>{ageText(today, r.birthDay)}</td>
                          <td>あと{weeksUntilCompetition(today, r.birthDay)}週</td>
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
                    <SortTh label="順位" k="position" sort={actSort} onSort={setActSort} />
                    {scope !== 'national' && <SortTh label="ランク" k="rank" sort={actSort} onSort={setActSort} firstDir={-1} />}
                    <SortTh label="名前" k="name" sort={actSort} onSort={setActSort} />
                    <SortTh label="種族" k="species" sort={actSort} onSort={setActSort} />
                    {scope === 'national' && <SortTh label="地区" k="district" sort={actSort} onSort={setActSort} />}
                    <SortTh label="ポイント" k="points" sort={actSort} onSort={setActSort} firstDir={-1} />
                    <SortTh label="賞金" k="prize" sort={actSort} onSort={setActSort} firstDir={-1} />
                  </tr>
                </thead>
                <tbody>
                  {sortedActive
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
                <Portrait monster={{ name: c.name, appearance: cpuAppearance(masters, c.speciesId, c.attrId, c.id) }} masters={masters} size={110} />
              ) : null}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '24px' }}>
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
              const body = <StatsAndSkills stats={stats} attrId={mine?.attrId ?? c?.attrId ?? 0} skillIds={mine?.skillIds ?? c?.skillIds ?? []} equipped={mine?.equippedSkillIds} />;
              // 他牧場のモンスターは血統表も見られる（2026-12-21）
              return !mine && c ? (
                <CpuMonsterTabs c={c} snapshot={s} masters={masters}>
                  {body}
                </CpuMonsterTabs>
              ) : (
                body
              );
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
                <Portrait monster={{ name: c.name, appearance: cpuAppearance(masters, c.speciesId, c.attrId, c.id) }} masters={masters} size={110} />
              ) : null}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '24px' }}>
                <span>
                  {speciesName(masters, speciesId)}・幼年 {ageText(today, birthDay)}・{mine ? `自牧場（${s.playerCenter.name}）` : `${districtName(masters.regions, district)}の牧場`}
                </span>
                <span>1歳になると現役になり、大会に出られます（あと{Math.max(1, Math.ceil((competitionStartDay(birthDay) - today) / DAYS_PER_WEEK))}週）</span>
              </div>
            </div>
            {stats &&
              (!mine && c ? (
                <CpuMonsterTabs c={c} snapshot={s} masters={masters}>
                  <StatsAndSkills stats={stats} attrId={c.attrId} skillIds={c.skillIds} />
                </CpuMonsterTabs>
              ) : (
                <StatsAndSkills stats={stats} attrId={mine?.attrId ?? c?.attrId ?? 0} skillIds={mine?.skillIds ?? c?.skillIds ?? []} equipped={mine?.equippedSkillIds} />
              ))}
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
