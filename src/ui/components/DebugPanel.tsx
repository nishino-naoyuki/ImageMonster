import { useRef, useState } from 'preact/hooks';
import { WORLD_ADVANCE_MAX_YEARS, advanceWorldYears, type WorldAdvanceProgress } from '../../app/worldAdvance.ts';
import { applyDebugEdit, debugEditOf, type DebugEdit } from '../../app/debugEdit.ts';
import { GAME_EVENT_LIST, debugEventBlocker, requestDebugEvent } from '../../app/gameEvents.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { STAT_NAMES } from '../../core/game/rules.ts';
import type { LifeStage, StatTuple8 } from '../../core/types/monster.ts';
import { dayToCalendarDate } from '../../core/types/world.ts';
import { Modal, STAGE_LABEL } from './GameUi.tsx';
import { SPECIAL_VIDEO_LIST, debugCaption, type SpecialVideoKey } from '../specialVideo.ts';
import { SpecialVideo } from './SpecialVideo.tsx';
import { CounterFxPreview } from './CounterFxPreview.tsx';
import { RivalDebugSection } from './RivalDebugSection.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { GOODS } from '../../core/game/goods.ts';
import { AMULET_GRADES, AMULET_NAME } from '../../core/game/rival.ts';
import { RARE_RECIPE_ORDER } from '../../core/game/rareRecipes.ts';
import { WEEK_TICKET_MAX } from '../../core/game/weekTickets.ts';
import { speciesName } from './GameUi.tsx';

/**
 * デバッグモードのパネル（DEC-20261212-43、?debug=1 のときだけ）。
 * 所持金・日付（先へ進めるだけ）・自牧場の各モンスターの能力・潜在・疲労・年齢・段階・治療日数・寿命を書きかえる。
 * 特殊演出動画（docs/design/24）を1本ずつ再生して確かめられる（2026-12-14）。
 * バトルのカウンター演出（スロー・アップ）を試合をせずに確かめられる（2026-12-15）。
 * ライバル牧場の段・成績・決着戦を切りかえて、ライバルのイベントを確かめられる（2026-12-19、docs/design/27）。
 * 2026-12-20：項目が増えたのでタブに分けた（基本・道具・モンスター・イベント・演出・ライバル）。道具（グッズ・お守り・チケット）の数と、
 * 分かっている希少種の配合方法を書きかえられる。
 */
const TABS = ['基本', '道具', 'モンスター', 'イベント', '演出', 'ライバル'] as const;
type Tab = (typeof TABS)[number];
const numStyle = { width: '78px', height: '28px', fontFamily: 'inherit', fontSize: '17px', borderRadius: '6px', padding: '0 4px' };

function Num(props: { value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <input
      type="number"
      step={props.step ?? 1}
      value={Math.round(props.value * 100) / 100}
      onInput={(e) => props.onChange(Number((e.target as HTMLInputElement).value))}
      style={numStyle}
    />
  );
}

export function DebugPanel(props: {
  snapshot: Snap;
  masters: AppMasters | null;
  onApply: (next: Snap, message: string) => Promise<void>;
  /** 世界を進める前のバックアップ（セーブのバックアップを作り、バックアップのファイルをダウンロードする） */
  onBackup?: () => Promise<void>;
  onClose: () => void;
}) {
  const s = props.snapshot;
  const [edit, setEdit] = useState<DebugEdit>(() => debugEditOf(s));
  const [sel, setSel] = useState(0);
  const [tab, setTab] = useState<Tab>('基本');
  /** 世界だけ進める（2026-12-20）：年数・進み具合・止める合図 */
  const [simYears, setSimYears] = useState(10);
  const [sim, setSim] = useState<WorldAdvanceProgress | 'backup' | null>(null);
  const [simErr, setSimErr] = useState<string | null>(null);
  const stopSim = useRef(false);
  const runSim = async () => {
    const m = props.masters;
    if (!m || sim) return;
    stopSim.current = false;
    setSimErr(null);
    try {
      setSim('backup');
      await props.onBackup?.();
      const out = await advanceWorldYears({
        snapshot: s,
        masters: { calendar: m.calendar, regions: m.regions, species: m.species, attributes: m.attributes, breeding: m },
        years: simYears,
        onProgress: (p) => setSim(p),
        shouldStop: () => stopSim.current
      });
      const years = Math.floor(out.days / 350);
      const weeks = Math.round((out.days % 350) / 7);
      const span = `${years > 0 ? `${years}年` : ''}${weeks > 0 ? `${weeks}週` : ''}` || '0週';
      await props.onApply(out.snapshot, `デバッグ：世界を${span}進めました${out.stopped ? '（途中で止めました）' : ''}。自牧場はそのままです`);
      props.onClose();
    } catch (e) {
      setSimErr(e instanceof Error ? e.message : String(e));
      setSim(null);
    }
  };
  /** 再生中の特殊演出動画（見終える・飛ばすと null に戻り、パネルが出る） */
  const [video, setVideo] = useState<SpecialVideoKey | null>(null);
  /** カウンター演出の確認画面を出しているか */
  const [fxPreview, setFxPreview] = useState(false);
  const d = dayToCalendarDate(edit.currentDay);
  const m = edit.monsters[sel];
  const setMon = (patch: Partial<DebugEdit['monsters'][number]>) =>
    setEdit({ ...edit, monsters: edit.monsters.map((x, i) => (i === sel ? { ...x, ...patch } : x)) });
  const setStat = (key: 'currentStats' | 'potentialStats', k: number, v: number) => {
    if (!m) return;
    const arr = [...m[key]] as StatTuple8;
    arr[k] = v;
    setMon({ [key]: arr });
  };
  const setDate = (year: number, week: number) => setEdit({ ...edit, currentDay: Math.max(s.meta.currentDay, (Math.max(1, year) - 1) * 350 + (Math.min(50, Math.max(1, week)) - 1) * 7) });

  if (fxPreview && props.masters) return <CounterFxPreview snapshot={s} masters={props.masters} onClose={() => setFxPreview(false)} />;
  if (video) return <SpecialVideo key={video} videoKey={video} caption={debugCaption(video)} onDone={() => setVideo(null)} />;

  return (
    <Modal
      title="デバッグ：パラメータの書きかえ"
      wide
      onClose={sim ? () => undefined : props.onClose}
      actions={
        <>
          <button type="button" class="g-btn" disabled={!!sim} onClick={props.onClose}>
            閉じる
          </button>
          <button type="button" class="g-btn" disabled={!!sim} onClick={() => setEdit(debugEditOf(s))}>
            元に戻す
          </button>
          <button
            type="button"
            class="g-btn is-primary"
            disabled={!!sim}
            onClick={async () => {
              await props.onApply(applyDebugEdit(s, edit), 'デバッグ：書きかえを保存しました');
              props.onClose();
            }}
          >
            反映して保存
          </button>
        </>
      }
    >
      <div class="g-tabs">
        {TABS.map((x) => (
          <button key={x} type="button" class={`g-tab ${tab === x ? 'is-active' : ''}`} onClick={() => setTab(x)}>
            {x}
          </button>
        ))}
      </div>
      {tab === '基本' && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
            <b style={{ color: '#ffe066' }}>世界だけ進める（全国の CPU・大会・世代交代・ライバルのエースを進める。自牧場のモンスター・お金・施設はそのまま）</b>
            {sim === null ? (
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <label>
                  <Num value={simYears} onChange={(v) => setSimYears(Math.max(1, Math.min(WORLD_ADVANCE_MAX_YEARS, Math.floor(v) || 1)))} /> 年
                </label>
                <button type="button" class="g-btn is-small" style={{ minHeight: '40px', color: '#0f1b33' }} disabled={!props.masters} onClick={() => void runSim()}>
                  世界を進める
                </button>
                <span class="g-muted">進める前に、セーブのバックアップを作り、バックアップのファイルをダウンロードします（タイトル画面の読み込みで戻せます）。途中のイベントは出ません</span>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                {sim === 'backup' ? (
                  <span>バックアップを作っています…</span>
                ) : (
                  <>
                    <span>
                      {sim.year}年目まで進行中…（{Math.floor(sim.doneDays / 350)} / {Math.round(sim.totalDays / 350)}年）
                    </span>
                    <progress max={sim.totalDays} value={sim.doneDays} style={{ width: '260px', height: '18px' }} />
                  </>
                )}
                <button type="button" class="g-btn is-small is-danger" style={{ minHeight: '40px' }} onClick={() => (stopSim.current = true)}>
                  止める（そこまでで反映）
                </button>
              </div>
            )}
            {simErr && <div class="g-warn">{simErr}</div>}
          </div>
      <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap', fontSize: '17px' }}>
        <label>
          所持金 <Num value={edit.playerMil} step={1000} onChange={(v) => setEdit({ ...edit, playerMil: v })} /> MIL
        </label>
        <label>
          写真コイン <Num value={edit.photoCoins} onChange={(v) => setEdit({ ...edit, photoCoins: v })} /> 枚（30枚まで）
        </label>
        <label>
          時間進行チケット <Num value={edit.weekTickets} onChange={(v) => setEdit({ ...edit, weekTickets: v })} /> 枚（ふだんは{WEEK_TICKET_MAX}枚まで・ここでは999枚まで）
        </label>
        <label>
          日付 <Num value={d.year} onChange={(v) => setDate(v, d.weekOfYear)} />年目 第<Num value={d.weekOfYear} onChange={(v) => setDate(d.year, v)} />週
          <span class="g-muted">（{d.month}月・先へ進めるだけ。飛ばした間の処理はしない）</span>
        </label>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
        <b style={{ color: '#ffe066' }}>分かっている希少種の配合方法（交配の画面の「希少種の配合メモ」に出ます）</b>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
          {RARE_RECIPE_ORDER.map((id) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={edit.rareRecipes.includes(id)}
                onChange={(e) => {
                  const on = (e.target as HTMLInputElement).checked;
                  setEdit({ ...edit, rareRecipes: on ? RARE_RECIPE_ORDER.filter((x) => x === id || edit.rareRecipes.includes(x)) : edit.rareRecipes.filter((x) => x !== id) });
                }}
              />{' '}
              {props.masters ? speciesName(props.masters, id) : id}
            </label>
          ))}
        </div>
      </div>
        </>
      )}
      {tab === '道具' && (
        <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
        <b style={{ color: '#ffe066' }}>能力アップお守り（交配のとき母に持たせる）</b>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
          {AMULET_GRADES.map((g) => (
            <label key={g}>
              {AMULET_NAME[g]} <Num value={edit.amulets[g]} onChange={(v) => setEdit({ ...edit, amulets: { ...edit.amulets, [g]: v } })} /> 個
            </label>
          ))}
        </div>
        <b style={{ color: '#ffe066' }}>戦闘グッズ（増やした分は使用回数が満タンで入る。減らすときは、装備していないもの・使用回数の少ないものから消える）</b>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px 16px', maxHeight: '440px', overflowY: 'auto' }}>
          {GOODS.map((g) => (
            <label key={g.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <span>
                {g.name}
                <span class="g-muted">（{g.category}）</span>
              </span>
              <span>
                <Num value={edit.goods[g.id] ?? 0} onChange={(v) => setEdit({ ...edit, goods: { ...edit.goods, [g.id]: v } })} /> 個
              </span>
            </label>
          ))}
        </div>
      </div>
        </>
      )}
      {tab === 'モンスター' && (
        <>
      {edit.monsters.length === 0 ? (
        <div class="g-muted">自牧場にモンスターがいません</div>
      ) : (
        <div style={{ display: 'flex', gap: '12px', fontSize: '17px', maxHeight: '420px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '180px', overflowY: 'auto' }}>
            {edit.monsters.map((x, i) => (
              <button key={x.monsterId} type="button" class={`g-monster-item ${i === sel ? 'is-active' : ''}`} onClick={() => setSel(i)}>
                {x.name}（{STAGE_LABEL[x.lifeStage]}）
              </button>
            ))}
          </div>
          {m && (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', overflowY: 'auto' }}>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                <label>
                  名前 <input type="text" value={m.name} maxLength={10} onInput={(e) => setMon({ name: (e.target as HTMLInputElement).value })} style={{ ...numStyle, width: '130px' }} />
                </label>
                <label>
                  段階{' '}
                  <select value={m.lifeStage} onChange={(e) => setMon({ lifeStage: Number((e.target as HTMLSelectElement).value) as LifeStage })} style={numStyle}>
                    {STAGE_LABEL.map((l, i) => (
                      <option key={i} value={i}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  年齢（日） <Num value={m.ageDays} onChange={(v) => setMon({ ageDays: v })} />
                  <span class="g-muted">（{(m.ageDays / 350).toFixed(1)}歳）</span>
                </label>
                <label>
                  寿命（日） <Num value={m.lifespanDays} onChange={(v) => setMon({ lifespanDays: v })} />
                </label>
                <label>
                  疲労 <Num value={m.fatigue} onChange={(v) => setMon({ fatigue: v })} />
                </label>
                <label>
                  治療あと <Num value={m.injuryDaysLeft} onChange={(v) => setMon({ injuryDaysLeft: v })} />日
                </label>
              </div>
              <table class="g-table">
                <thead>
                  <tr>
                    <th>能力</th>
                    <th>現在値</th>
                    <th>潜在（上限）</th>
                  </tr>
                </thead>
                <tbody>
                  {STAT_NAMES.map((n, k) => (
                    <tr key={k}>
                      <td>{n}</td>
                      <td>
                        <Num value={m.currentStats[k]!} onChange={(v) => setStat('currentStats', k, v)} />
                      </td>
                      <td>
                        <Num value={m.potentialStats[k]!} onChange={(v) => setStat('potentialStats', k, v)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
        </>
      )}
      {tab === 'イベント' && (
        <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
        <b style={{ color: '#ffe066' }}>イベントを今すぐ出す（ホーム画面で出ます。時期・条件は無視。ほかのタブの書きかえは保存されません）</b>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          {GAME_EVENT_LIST.map((e) => {
            const blocked = debugEventBlocker(s, e.id);
            return (
              <button
                key={e.id}
                type="button"
                class="g-btn is-small"
                style={{ minHeight: '40px', color: '#0f1b33' }}
                disabled={!!blocked}
                title={blocked ?? undefined}
                onClick={async () => {
                  await props.onApply(requestDebugEvent(s, e.id), '');
                  props.onClose();
                }}
              >
                {e.name}
              </button>
            );
          })}
        </div>
      </div>
        </>
      )}
      {tab === '演出' && (
        <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
        <b style={{ color: '#ffe066' }}>特殊演出動画を見る（タップでスキップ・終わるとこの画面に戻ります。セーブは変わりません）</b>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          {SPECIAL_VIDEO_LIST.map((v) => (
            <button key={v.key} type="button" class="g-btn is-small" style={{ minHeight: '44px', color: '#0f1b33' }} onClick={() => setVideo(v.key)}>
              ▶ {v.label}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '17px' }}>
        <b style={{ color: '#ffe066' }}>バトル演出を見る（試合はしません。セーブは変わりません）</b>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          <button type="button" class="g-btn is-small" style={{ minHeight: '44px', color: '#0f1b33' }} disabled={!props.masters} onClick={() => setFxPreview(true)}>
            ▶ カウンター（スロー・アップ）
          </button>
        </div>
      </div>
        </>
      )}
      {tab === 'ライバル' && (
        <>
      <RivalDebugSection snapshot={s} masters={props.masters} onApply={props.onApply} onClose={props.onClose} />
        </>
      )}
    </Modal>
  );
}
