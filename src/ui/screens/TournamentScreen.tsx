import { useMemo, useState } from 'preact/hooks';
import { DAYS_PER_WEEK } from '../../core/game/rules.ts';
import { RANK_LETTERS, weekInfo, type WeekInfo } from '../../core/game/tournament.ts';
import { districtRanking } from '../../core/game/tournamentDay.ts';
import { enteredIds, playerCompetitors, type Snap } from '../../core/game/dayProcessor.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import { entryStateOf, monthOfWeek, needsEntry, quarterCalendar, quarterOfDay, tournamentDayOf, weekInMonthOf, weekRuleText, type EntryState } from '../../app/tournamentEntry.ts';
import { GameFrame, Modal, Portrait, ageText, sexMark, speciesName } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';

/**
 * S07 大会（2026-12-14 作り直し：スマホ前提）。
 * - 左：3か月ぶんのカレンダーを大きく出す。◀▶で3か月ずつ切り替え（今年と来年）。
 * - 右：カレンダーで押した週の大会と、自牧場の現役。出す子を選んで「バトルに登録」→確認で登録。
 *   来週以降の通常・月例にも先に登録できる。予選を勝ち抜かないと出られない大会は登録できない。
 * - ランキング・大会成績は記録室へ移した。
 * 大会は週の最終日（7日目）。「次の週へ」で大会の日になると、バトル（S08）が始まる。
 */

/** マスに大きく出す大会の種類 */
function kindLabel(w: WeekInfo): { season: string; kind: string } {
  const season = w.season ? w.title.slice(0, 1) : '';
  if (w.worldCup) return { season: '', kind: '世界大会' };
  switch (w.kind) {
    case 'normal':
      return { season: '', kind: '通常' };
    case 'monthly':
      return { season: '', kind: '月例' };
    case 'qualifier':
      return { season, kind: '地区予選' };
    case 'regional':
      return { season, kind: '地域大会' };
    case 'winterRegionalQ':
      return { season: '冬', kind: '地域予選' };
    case 'national':
      return { season, kind: '全国大会' };
    case 'world':
      return { season: '', kind: '世界大会' };
  }
}

function stateBadge(st: EntryState): { text: string; cls: string } {
  switch (st.kind) {
    case 'entered':
      return { text: st.warn ? '登録済み（出られない）' : '登録済み', cls: st.warn ? 'is-warn' : 'is-entered' };
    case 'auto':
      return { text: '自動で出場', cls: 'is-auto' };
    case 'open':
      return { text: '未登録', cls: 'is-open' };
    case 'blocked':
      return { text: '出場できない', cls: 'is-blocked' };
  }
}

export function TournamentScreen(props: {
  snapshot: Snap;
  masters: AppMasters;
  onBack: () => void;
  backLabel?: string;
  /** ほかの画面（詳細・育成）から来たとき、最初に選んでおく個体 */
  initialMonsterId?: string | null;
  onSetEntry: (absWeek: number, monsterId: string, on: boolean) => Promise<void>;
  onOpenRecords: () => void;
}) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const thisWeek = weekInfo(masters.calendar, today);
  const nowQuarter = quarterOfDay(today);
  const minQuarter = Math.floor(nowQuarter / 4) * 4;
  const maxQuarter = minQuarter + 7;
  const [quarter, setQuarter] = useState(nowQuarter);
  const [selAbsWeek, setSelAbsWeek] = useState(thisWeek.absWeek);
  const actives = s.monsters.filter((m) => m.lifeStage === 1);
  const [pickId, setPickId] = useState<string | null>(props.initialMonsterId ?? null);
  const [confirm, setConfirm] = useState<{ m: MonsterEntity; on: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const cal = useMemo(() => quarterCalendar(masters.calendar, quarter), [quarter, masters.calendar]);
  const selWeek = weekInfo(masters.calendar, selAbsWeek * DAYS_PER_WEEK + DAYS_PER_WEEK - 1);
  const ranking = useMemo(
    () => districtRanking({ cpu: s.progress.cpu, players: playerCompetitors(s, thisWeek.absWeek, false), playerDistrict: s.playerCenter.areaId, day: today }, s.playerCenter.areaId, thisWeek.absWeek),
    [s.progress.cpu, s.monsters, today]
  );
  const rows = actives.map((m) => ({ m, st: entryStateOf(s, selWeek, m), me: ranking.find((r) => r.id === m.monsterId) ?? null }));
  const canPick = (st: EntryState) => st.kind === 'open' || st.kind === 'entered';
  // 選んでいる個体：選んだ子がこの週に登録できないときは、登録できる最初の子（1体だけならその子）
  const picked = rows.find((r) => r.m.monsterId === pickId && canPick(r.st)) ?? (rows.filter((r) => canPick(r.st)).length === 1 ? rows.find((r) => canPick(r.st)) : undefined) ?? null;
  const daysLeft = tournamentDayOf(selWeek) - today;

  const doEntry = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    try {
      await props.onSetEntry(selWeek.absWeek, confirm.m.monsterId, confirm.on);
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  /** マスに出す自牧場の個体（登録済み・自動出場） */
  const marksOf = (w: WeekInfo) => {
    if (tournamentDayOf(w) < today) return [];
    const ids = new Set(enteredIds(s.progress, w.absWeek));
    return actives.filter((m) => {
      if (ids.has(m.monsterId)) return true;
      if (needsEntry(w)) return false;
      return entryStateOf(s, w, m).kind === 'auto' && w.kind !== 'world';
    });
  };

  return (
    <GameFrame title="大会" subtitle="週を押して、右で登録" snapshot={s} onBack={props.onBack} backLabel={props.backLabel}
      headRight={
        <button type="button" class="g-btn" onClick={props.onOpenRecords}>
          ランキング・成績
        </button>
      }
    >
      <div class="g-body t-body">
        <div class="g-panel t-cal">
          <div class="t-cal-head">
            <button type="button" class="g-btn t-nav" disabled={quarter <= minQuarter} onClick={() => setQuarter(quarter - 1)} aria-label="前の3か月">
              ◀
            </button>
            <div class="t-cal-title">
              {cal.year}年目　{cal.months[0]!.month}〜{cal.months[2]!.month}月
            </div>
            <button type="button" class="g-btn t-nav" disabled={quarter >= maxQuarter} onClick={() => setQuarter(quarter + 1)} aria-label="次の3か月">
              ▶
            </button>
            <button
              type="button"
              class="g-btn t-today"
              onClick={() => {
                setQuarter(nowQuarter);
                setSelAbsWeek(thisWeek.absWeek);
              }}
            >
              今週
            </button>
          </div>
          {cal.months.map((row) => (
            <div key={row.month} class="t-month">
              <div class="t-month-label">{row.month}月</div>
              <div class="t-weeks">
                {row.weeks.map((w) => {
                  const { season, kind } = kindLabel(w);
                  const past = tournamentDayOf(w) < today;
                  const marks = marksOf(w);
                  return (
                    <button
                      type="button"
                      key={w.absWeek}
                      class={`t-week ${w.absWeek === thisWeek.absWeek ? 'is-now' : ''} ${past ? 'is-past' : ''} ${w.kind === 'monthly' ? 'is-monthly' : ''} ${!needsEntry(w) || w.worldCup ? 'is-big' : ''} ${w.absWeek === selAbsWeek ? 'is-sel' : ''}`}
                      onClick={() => setSelAbsWeek(w.absWeek)}
                    >
                      <span class="t-week-no">
                        第{weekInMonthOf(w)}週{w.absWeek === thisWeek.absWeek ? '・今週' : ''}
                      </span>
                      <span class={`t-week-kind ${season ? 'has-season' : ''}`}>
                        {season && <small>{season}</small>}
                        {kind}
                      </span>
                      <span class="t-week-marks">
                        {marks.length <= 2 ? (
                          marks.map((m) => (
                            <span key={m.monsterId} class="t-mark">
                              {m.name.slice(0, 4)}
                            </span>
                          ))
                        ) : (
                          <span class="t-mark">{marks.length}体 出場</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div class="g-panel t-side">
          <div class="t-side-title">{selWeek.worldCup ? `世界大会＋${selWeek.title}` : selWeek.title}</div>
          <div class="t-side-date">
            {selWeek.year}年目 {cal.months.find((r) => r.weeks.some((w) => w.absWeek === selWeek.absWeek))?.month ?? ''}
            {cal.months.some((r) => r.weeks.some((w) => w.absWeek === selWeek.absWeek)) ? '月' : ''} 第{weekInMonthOf(selWeek)}週の7日目
            {daysLeft < 0 ? '（終了）' : daysLeft === 0 ? '（今日）' : `（あと${daysLeft}日）`}
          </div>
          <div class="t-side-rule">{weekRuleText(selWeek)}</div>
          <div class="t-pick-list">
            {actives.length === 0 && <div class="t-empty">現役のモンスターがいません。1歳になった幼年は、現役の枠が空いていれば自動で現役になります。</div>}
            {rows.map(({ m, st, me }) => {
              const badge = stateBadge(st);
              const selectable = canPick(st) && daysLeft >= 0;
              const isPicked = picked?.m.monsterId === m.monsterId;
              return (
                <button
                  type="button"
                  key={m.monsterId}
                  class={`t-pick ${isPicked ? 'is-picked' : ''} ${selectable ? '' : 'is-disabled'}`}
                  onClick={() => selectable && setPickId(m.monsterId)}
                  aria-pressed={isPicked}
                >
                  <span class="t-pick-check">{isPicked ? '✔' : ''}</span>
                  <Portrait monster={m} masters={masters} size={72} />
                  <span class="t-pick-body">
                    <span class="t-pick-name">
                      {m.name} {sexMark(m.sex)}
                    </span>
                    <span class="t-pick-sub">
                      {speciesName(masters, m.speciesId)}・{ageText(today, m.birthDay)}
                      {me ? `・${RANK_LETTERS[me.rankIndex]}ランク` : ''}・疲労{m.fatigue}
                    </span>
                    <span class="t-pick-state">
                      <span class={`t-badge ${badge.cls}`}>{badge.text}</span>
                      {st.kind === 'auto' && <span>{st.text}</span>}
                      {st.kind === 'blocked' && <span>{st.text}</span>}
                      {st.kind === 'entered' && st.warn && <span>{st.warn}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {needsEntry(selWeek) && daysLeft >= 0 && actives.length > 0 && (
            <div class="t-actions">
              {picked?.st.kind === 'entered' ? (
                <button type="button" class="g-btn is-big t-entry-btn is-cancel" onClick={() => setConfirm({ m: picked.m, on: false })}>
                  「{picked.m.name}」の登録を取り消す
                </button>
              ) : (
                <button type="button" class="g-btn is-primary is-big t-entry-btn" disabled={!picked} onClick={() => picked && setConfirm({ m: picked.m, on: true })}>
                  {picked ? `「${picked.m.name}」をバトルに登録` : '出す子を選んでください'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {confirm && (
        <Modal
          title={confirm.on ? 'この子をバトルに登録しますか？' : '登録を取り消しますか？'}
          onClose={() => !busy && setConfirm(null)}
          actions={
            <>
              <button type="button" class="g-btn is-big" disabled={busy} onClick={() => setConfirm(null)}>
                やめる
              </button>
              <button type="button" class={`g-btn is-big ${confirm.on ? 'is-primary' : 'is-danger'}`} disabled={busy} onClick={() => void doEntry()}>
                {confirm.on ? '登録する' : '取り消す'}
              </button>
            </>
          }
        >
          <div class="t-confirm">
            <Portrait monster={confirm.m} masters={masters} size={150} />
            <div class="t-confirm-body">
              <div class="t-confirm-name">
                {confirm.m.name} {sexMark(confirm.m.sex)}
              </div>
              <div class="t-confirm-sub">
                {speciesName(masters, confirm.m.speciesId)}・{ageText(today, confirm.m.birthDay)}・疲労{confirm.m.fatigue}
              </div>
              <div class="t-confirm-week">
                {selWeek.year}年目 {monthOfWeek(selWeek)}月 第{weekInMonthOf(selWeek)}週（あと{daysLeft}日）の{selWeek.title}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </GameFrame>
  );
}
