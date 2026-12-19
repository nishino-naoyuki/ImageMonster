import { useMemo, useState } from 'preact/hooks';
import { cpuTrainerPortraitPath, summarizeCpuTrainers, type CpuTrainerSummary } from '../../core/game/cpuTrainers.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { cpuGoodsId } from '../../core/game/goods.ts';
import { competitionStartDay, DAYS_PER_WEEK, RANK_LABEL } from '../../core/game/rules.ts';
import { rollingStats, weekInfo } from '../../core/game/tournament.ts';
import { districtName } from '../../core/game/tournamentDay.ts';
import type { CpuMonster } from '../../core/game/state.ts';
import type { AppMasters } from '../masterLoader.ts';
import { GoodsTag, Modal, Portrait, ageText, cpuAppearance, fmtMil, sexMark, speciesName } from './GameUi.tsx';
import { ATTR_COLOR, RadarChart } from './RadarChart.tsx';
import { StaffPortrait } from './StaffPortrait.tsx';
import { StatsAndSkills } from './StatsAndSkills.tsx';
import { RIVALS, rivalById, rivalState, rivalTrainer, rivalTrainerKey } from '../../core/game/rival.ts';

/**
 * 記録室「トレーナー」タブ（DEC-20261213-17）：全国の CPU トレーナーの一覧。
 * スマホ前提：ドロップダウンを使わず、地方→地区を大きなボタン（チップ）で選ぶ。並べ替えもチップ。
 * トレーナーを押すと担当の現役・幼年、モンスターを押すとレーダーチャートと技。
 */
type Scope = { kind: 'national' } | { kind: 'region'; id: string } | { kind: 'district'; id: string };
type SortKey = 'rank' | 'points' | 'wins' | 'actives';
const SORTS: [SortKey, string][] = [
  ['rank', 'ランク順'],
  ['points', 'ポイント順'],
  ['wins', '勝ち数'],
  ['actives', '現役の数']
];
const PAGE = 40;

function total(c: CpuMonster): number {
  return Math.floor(c.cur.reduce((a, b) => a + b, 0));
}

export function CpuTrainerList(props: { snapshot: Snap; masters: AppMasters }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const absWeek = weekInfo(masters.calendar, today).absWeek;
  const myDistrict = s.playerCenter.areaId;
  const myRegion = masters.regions.regions.find((r) => r.districts.some((d) => d.id === myDistrict))?.id ?? masters.regions.regions[0]!.id;
  const [scope, setScope] = useState<Scope>({ kind: 'district', id: myDistrict });
  const [openRegion, setOpenRegion] = useState<string>(myRegion);
  const [sort, setSort] = useState<SortKey>('rank');
  const [limit, setLimit] = useState(PAGE);
  const [trainerId, setTrainerId] = useState<string | null>(null);
  const [monsterId, setMonsterId] = useState<string | null>(null);

  // ライバル（docs/design/27）：登場したライバルは、選ばれた全国のトレーナーの名前・牧場名をライバルの名前に置きかえ、エースをその人の担当にする
  const rivalNames = useMemo(() => {
    const st = rivalState(s.progress);
    const m = new Map<string, { name: string; ranchName: string }>();
    for (const d of RIVALS) {
      if (st.appeared[d.id] === undefined || d.trainerTier === null) continue;
      const tr = rivalTrainer(d, s, masters.regions);
      if (tr.trainerId) m.set(tr.trainerId, { name: d.name, ranchName: d.ranchName });
    }
    return m;
  }, [s.progress.rival, s.playerCenter.areaId, s.meta.worldId, masters.regions]);
  const all = useMemo(() => {
    const cpu = s.progress.cpu.map((c) => {
      const d = c.rivalId && !c.trainerId ? rivalById(c.rivalId) : undefined;
      return d ? { ...c, trainerId: rivalTrainerKey(rivalTrainer(d, s, masters.regions), d) } : c;
    });
    return summarizeCpuTrainers({ cpu, regions: masters.regions, worldSeed: s.meta.worldId, today, absWeek }).map((t) => {
      const r = rivalNames.get(t.id);
      return r ? { ...t, ...r } : t;
    });
  }, [s.progress.cpu, masters.regions, s.meta.worldId, today, absWeek, rivalNames]);
  const regionOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of masters.regions.regions) for (const d of r.districts) m.set(d.id, r.id);
    return m;
  }, [masters.regions]);

  const list = useMemo(() => {
    const l = all.filter((t) => (scope.kind === 'national' ? true : scope.kind === 'region' ? regionOf.get(t.district) === scope.id : t.district === scope.id));
    const cmp: Record<SortKey, (a: CpuTrainerSummary, b: CpuTrainerSummary) => number> = {
      rank: (a, b) => b.rank - a.rank || b.points10 - a.points10,
      points: (a, b) => b.points10 - a.points10 || b.rank - a.rank,
      wins: (a, b) => b.wins - a.wins || b.rank - a.rank,
      actives: (a, b) => b.actives.length - a.actives.length || b.juveniles.length - a.juveniles.length
    };
    return [...l].sort((a, b) => cmp[sort](a, b) || (a.id < b.id ? -1 : 1));
  }, [all, scope, sort, regionOf]);

  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button type="button" class={`g-btn sk-chip ${on ? 'is-on' : ''}`} onClick={onClick}>
      {label}
    </button>
  );
  const pickScope = (sc: Scope) => {
    setScope(sc);
    setLimit(PAGE);
  };
  const region = masters.regions.regions.find((r) => r.id === openRegion);
  const trainer = trainerId ? all.find((t) => t.id === trainerId) : undefined;
  const monster = monsterId ? s.progress.cpu.find((c) => c.id === monsterId) : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minHeight: 0 }}>
      <div class="ml-toolbar tr-row">
        {chip(scope.kind === 'national', '全国', () => pickScope({ kind: 'national' }))}
        {chip(scope.kind === 'district' && scope.id === myDistrict, '自地区', () => {
          setOpenRegion(myRegion);
          pickScope({ kind: 'district', id: myDistrict });
        })}
        <span class="sk-sep" />
        {masters.regions.regions.map((r) => (
          <span key={r.id}>
            {chip(openRegion === r.id && scope.kind !== 'national', r.name, () => {
              setOpenRegion(r.id);
              pickScope({ kind: 'region', id: r.id });
            })}
          </span>
        ))}
      </div>
      {scope.kind !== 'national' && region && (
        <div class="ml-toolbar tr-row">
          {chip(scope.kind === 'region', `${region.name}のすべて`, () => pickScope({ kind: 'region', id: region.id }))}
          {region.districts.map((d) => (
            <span key={d.id}>{chip(scope.kind === 'district' && scope.id === d.id, d.name, () => pickScope({ kind: 'district', id: d.id }))}</span>
          ))}
        </div>
      )}
      <div class="ml-toolbar tr-row">
        {SORTS.map(([k, label]) => (
          <span key={k}>{chip(sort === k, label, () => setSort(k))}</span>
        ))}
        <span class="sk-count">{list.length}人</span>
      </div>
      <div class="tr-grid">
        {list.slice(0, limit).map((t) => (
          <button key={t.id} type="button" class="tr-card" onClick={() => setTrainerId(t.id)}>
            <StaffPortrait role={1} name={t.name} rank={t.rank} width={84} src={cpuTrainerPortraitPath(t.id)} sex={t.sex} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
              <div class="ml-name">
                <span class={`tr-rank is-${t.rank}`}>{RANK_LABEL[t.rank]}</span>
                {t.name}
                {rivalNames.has(t.id) && <span class="g-rival-tag is-rival" style={{ marginLeft: '6px' }}>ライバル</span>}
              </div>
              <div class="ml-line">
                {t.ranchName}・{districtName(masters.regions, t.district)}
              </div>
              <div class="ml-line">
                現役 <b>{t.actives.length}</b>体・幼年 <b>{t.juveniles.length}</b>体
              </div>
              <div class="ml-line is-muted">
                直近50週 {(t.points10 / 10).toFixed(1)}pt・{t.matches}戦{t.wins}勝{t.titles > 0 ? `・タイトル${t.titles}` : ''}
              </div>
            </div>
          </button>
        ))}
        {list.length === 0 && <div class="g-muted">この地区にはトレーナーがいません</div>}
        {list.length > limit && (
          <button type="button" class="g-btn sk-chip tr-more" onClick={() => setLimit(limit + PAGE)}>
            もっと見る（あと{list.length - limit}人）
          </button>
        )}
      </div>

      {trainer && !monster && (
        <Modal title={`${trainer.name}（トレーナー ${RANK_LABEL[trainer.rank]}）`} onClose={() => setTrainerId(null)} wide>
          <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
            <StaffPortrait role={1} name={trainer.name} rank={trainer.rank} width={120} src={cpuTrainerPortraitPath(trainer.id)} sex={trainer.sex} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '22px' }}>
              <span>
                {trainer.ranchName}（{districtName(masters.regions, trainer.district)}）
              </span>
              <span>
                トレーナーランク <b style={{ color: '#ffe066' }}>{RANK_LABEL[trainer.rank]}</b>・現役 {trainer.actives.length}体・幼年 {trainer.juveniles.length}体
              </span>
              <span>
                現役の直近50週 {(trainer.points10 / 10).toFixed(1)}ポイント・通算 {trainer.matches}戦{trainer.wins}勝
              </span>
            </div>
          </div>
          <TrainerMonsters title="現役" list={[...trainer.actives].sort((a, b) => rollingStats(b.hist, absWeek).total10 - rollingStats(a.hist, absWeek).total10 || total(b) - total(a))} masters={masters} today={today} absWeek={absWeek} onOpen={setMonsterId} />
          <TrainerMonsters title="幼年" list={[...trainer.juveniles].sort((a, b) => a.birthDay - b.birthDay)} masters={masters} today={today} absWeek={absWeek} onOpen={setMonsterId} />
        </Modal>
      )}

      {monster && (
        <Modal
          title={`${monster.name} ${sexMark(monster.sex)}`}
          onClose={() => setMonsterId(null)}
          wide
          actions={
            <button type="button" class="g-btn is-primary" onClick={() => setMonsterId(null)}>
              {trainer ? 'トレーナーに戻る' : '閉じる'}
            </button>
          }
        >
          <CpuMonsterInfo c={monster} masters={masters} today={today} absWeek={absWeek} trainerName={trainer?.name} />
        </Modal>
      )}
    </div>
  );
}

function TrainerMonsters(props: { title: string; list: CpuMonster[]; masters: AppMasters; today: number; absWeek: number; onOpen: (id: string) => void }) {
  const { masters, today } = props;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <div style={{ fontSize: '24px', fontWeight: 900, color: '#ffe066' }}>
        {props.title}（{props.list.length}体）
      </div>
      {props.list.length === 0 && <div class="ml-line is-muted">いません</div>}
      <div class="tr-mon-grid">
        {props.list.map((c) => (
          <button key={c.id} type="button" class="tr-mon" onClick={() => props.onOpen(c.id)}>
            <Portrait monster={{ name: c.name, appearance: cpuAppearance(masters, c.speciesId, c.attrId) }} masters={masters} size={84} />
            <RadarChart values={c.cur} size={96} compact color={ATTR_COLOR[c.attrId]} />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span class="ml-name" style={{ fontSize: '22px' }}>
                {c.name} {sexMark(c.sex)}
                <GoodsTag goodsId={cpuGoodsId(c)} size={24} />
              </span>
              <span class="ml-line">
                {speciesName(masters, c.speciesId)}・{ageText(today, c.birthDay)}
              </span>
              <span class="ml-line is-muted">
                合計 {total(c)}
                {props.title === '現役' ? `・${c.matches}戦${c.wins}勝` : `・あと${Math.max(1, Math.ceil((competitionStartDay(c.birthDay) - today) / DAYS_PER_WEEK))}週で現役`}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function CpuMonsterInfo(props: { c: CpuMonster; masters: AppMasters; today: number; absWeek: number; trainerName?: string }) {
  const { c, masters, today } = props;
  const st = rollingStats(c.hist, props.absWeek);
  const juvenile = competitionStartDay(c.birthDay) > today;
  return (
    <>
      <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
        <Portrait monster={{ name: c.name, appearance: cpuAppearance(masters, c.speciesId, c.attrId) }} masters={masters} size={110} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '22px' }}>
          {cpuGoodsId(c) && (
            <span>
              装備中のグッズ：
              <GoodsTag goodsId={cpuGoodsId(c)} size={26} withName />
            </span>
          )}
          <span>
            {speciesName(masters, c.speciesId)}・{juvenile ? '幼年 ' : ''}
            {ageText(today, c.birthDay)}・{districtName(masters.regions, c.district)}
            {props.trainerName ? `・トレーナー ${props.trainerName}` : ''}
          </span>
          {juvenile ? (
            <span>1歳になると現役になり、大会に出られます（あと{Math.max(1, Math.ceil((competitionStartDay(c.birthDay) - today) / DAYS_PER_WEEK))}週）</span>
          ) : (
            <>
              <span>
                通算 {c.matches}戦{c.wins}勝（勝率 {c.matches > 0 ? Math.round((c.wins / c.matches) * 100) : 0}%）
              </span>
              <span>
                直近50週：{(st.total10 / 10).toFixed(1)}ポイント・賞金 {fmtMil(st.prize)}
              </span>
              <span>タイトル：{c.titles.length > 0 ? c.titles.slice(-5).join('／') : 'なし'}</span>
            </>
          )}
        </div>
      </div>
      <StatsAndSkills stats={c.cur} attrId={c.attrId} skillIds={c.skillIds} />
    </>
  );
}
