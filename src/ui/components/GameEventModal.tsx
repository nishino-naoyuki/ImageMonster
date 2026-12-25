import { useEffect, useMemo, useState } from 'preact/hooks';
import { campCandidates, lectureCandidates, resolveGameEvent, strayMonster, CAMP_COST, type GameEvent, type GameEventChoice } from '../../app/gameEvents.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { STAT_NAMES } from '../../core/game/rules.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import type { AppMasters } from '../masterLoader.ts';
import { GoodsIcon, Portrait, cpuAppearance, fmtMil } from './GameUi.tsx';
import { StaffPortrait } from './StaffPortrait.tsx';
import { delegateCandidates, winRatePct } from '../../core/game/rival.ts';
import { wl } from '../../app/rivalEvents.ts';
import '../styles/game-event.css';
import { playSe } from '../sound.ts';

/** 挿絵の下中央にモンスターを重ねるイベント（docs/design/18 の★） */
const STAR_EVENTS = new Set(['G01', 'S01', 'S02', 'S04', 'S05', 'S07', 'S08', 'S09', 'R01', 'R02', 'R07', 'M02', 'M05', 'M06', 'M08', 'T05']);

/** 季節ごとの代わりの背景（挿絵が無いとき） */
const FALLBACK_BG: Record<string, string> = {
  G01: 'linear-gradient(160deg,#ffe3a8,#bfe8ff)',
  S01: 'linear-gradient(160deg,#b8d8ff,#fff4e0)',
  S02: 'linear-gradient(160deg,#ffd6e8,#e8ffe0)',
  S04: 'linear-gradient(160deg,#7fd0ff,#c8f5a0)',
  S06: 'linear-gradient(160deg,#55617a,#9aa8c0)',
  S09: 'linear-gradient(160deg,#1b2350,#6b4fb0)',
  R01: 'linear-gradient(160deg,#ffb36b,#ffe3a8)',
  R03: 'linear-gradient(160deg,#ffcf7a,#d8f0b0)',
  M02: 'linear-gradient(160deg,#ffcf8a,#fff7c0)',
  M08: 'linear-gradient(160deg,#9fe0ff,#fff2a8)',
  T05: 'linear-gradient(160deg,#cfe8ff,#ffffff)',
  T12: 'linear-gradient(160deg,#1a1030,#5a2a4a)',
  T01: 'linear-gradient(160deg,#7a1020,#1b2350)',
  T13: 'linear-gradient(160deg,#ff9a3c,#2a3a66)',
  T14: 'linear-gradient(160deg,#ffd27a,#5a6a9a)',
  T15: 'linear-gradient(160deg,#3a0a10,#c0392b)',
  T09: 'linear-gradient(160deg,#0f1b33,#6b4fb0)',
  // 2026-12-20 追加
  K01: 'linear-gradient(160deg,#e8d5a8,#a07a48)',
  S03: 'linear-gradient(160deg,#6f8fb0,#b8d8e8)',
  S05: 'linear-gradient(160deg,#2a1a50,#ff8a3c)',
  S07: 'linear-gradient(160deg,#ffb347,#d84a2a)',
  S08: 'linear-gradient(160deg,#e8f4ff,#9ab8e0)',
  R02: 'linear-gradient(160deg,#ffe066,#9fe0ff)',
  R04: 'linear-gradient(160deg,#8a7a6a,#c8b8a0)',
  R07: 'linear-gradient(160deg,#ffd6a8,#c8f5a0)',
  M05: 'linear-gradient(160deg,#4c8a4a,#c8f5a0)',
  M06: 'linear-gradient(160deg,#ffc2d4,#fff2a8)'
};

/** ライバル対決の今の成績：代表とエースを並べ、勝率の棒と決着戦の星取り（docs/design/27 §6） */
function RivalPanel(props: { view: NonNullable<GameEvent['rivalView']>; snapshot: Snap; masters: AppMasters }) {
  const { view: v, snapshot: s, masters } = props;
  const del = v.delegateId ? s.monsters.find((m) => m.monsterId === v.delegateId) ?? null : null;
  const pp = winRatePct(v.player);
  const rp = winRatePct(v.rival);
  return (
    <div class="ge-rival">
      <div class="ge-rival-side is-me">
        <span class="g-rival-tag is-delegate">代表</span>
        {del && <Portrait monster={del} masters={masters} size={110} />}
        <b>{del?.name ?? '—'}</b>
      </div>
      <div class="ge-rival-mid">
        {v.bars && (
          <>
            <div class="ge-rival-bar is-me"><i style={{ width: `${pp}%` }} /><span>{pp}%（{wl(v.player)}）</span></div>
            <div class="ge-rival-bar is-rival"><i style={{ width: `${rp}%` }} /><span>{rp}%（{wl(v.rival)}）</span></div>
          </>
        )}
        {v.bouts && v.bouts.length > 0 && <div class="ge-rival-bouts">{v.bouts.map((b, i) => <span key={i}>{b === 'p' ? '●' : '○'}</span>)}</div>}
      </div>
      <div class="ge-rival-side is-rival">
        <span class="g-rival-tag is-rival">ライバル</span>
        {v.aceSpeciesId && <Portrait monster={{ name: v.aceName, appearance: cpuAppearance(masters, v.aceSpeciesId, v.aceAttrId, v.aceId) }} masters={masters} size={110} />}
        <b>{v.aceName}</b>
      </div>
    </div>
  );
}

function EventPicture(props: { ev: GameEvent; monster: MonsterEntity | null; masters: AppMasters }) {
  const { ev } = props;
  const [broken, setBroken] = useState(false);
  return (
    <div class="ge-pic" style={{ background: FALLBACK_BG[ev.id] ?? '#2a3a66' }}>
      {!broken ? <img src={`/assets/events/${ev.image}`} alt="" onError={() => setBroken(true)} /> : <span class="ge-emoji">{ev.emoji}</span>}
      {props.monster && (
        <div class="ge-monster">
          <Portrait monster={props.monster} masters={props.masters} size={150} />
        </div>
      )}
      {ev.trainer && (
        <div class={`ge-trainer ${ev.trainer.silhouette ? 'is-silhouette' : ''}`}>
          <div class="ge-trainer-name">{ev.trainer.name}</div>
          <StaffPortrait role={1} name={ev.trainer.name} rank={ev.trainer.rank} width={240} {...(ev.trainer.src ? { src: ev.trainer.src } : {})} sex={ev.trainer.sex} hideRank={!!ev.trainer.silhouette} />
        </div>
      )}
      {ev.goodsId && (
        <div class="ge-goods">
          <GoodsIcon goodsId={ev.goodsId} size={96} />
        </div>
      )}
    </div>
  );
}

/**
 * ホームのイベント画面（DEC-20261213-07）。挿絵 → 文 → 大きな選択肢ボタン → 結果。
 * 全画面で出す（2026-12-18 ユーザー指示、DEC-20261218-15）：挿絵を画面いっぱいに広げ、題名は左上、
 * 文は画面の下の暗い帯に白い大きな文字で、選択肢は帯の右に縦に並べる。個体や能力はタップで選ぶチップにする。
 */
export function GameEventModal(props: { snapshot: Snap; masters: AppMasters; event: GameEvent; onDone: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters, event: ev } = props;
  const [picking, setPicking] = useState<GameEventChoice | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [stat, setStat] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ snapshot: Snap; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // イベントが始まったら通知のチャイム（2026-12-18「イベント開始」）
  useEffect(() => playSe('event'), [ev.key]);

  const stray = useMemo(() => (ev.id === 'R01' ? strayMonster(s, masters).monster : null), [ev.key]);
  // ★のイベント（挿絵の下中央を空けてある）は、決まった子がいなければ現役の先頭の子を重ねる
  const shown = ev.trainer ? null : (
    stray ??
    (ev.monsterId ? s.monsters.find((m) => m.monsterId === ev.monsterId) ?? null : null) ??
    (STAR_EVENTS.has(ev.id) ? s.monsters.find((m) => m.lifeStage === 1) ?? s.monsters.find((m) => m.lifeStage === 0) ?? null : null));

  const run = (choice: GameEventChoice) => {
    if (choice.pick && picking?.id !== choice.id) {
      setPicking(choice);
      setSelected([]);
      setStat(null);
      setError(null);
      return;
    }
    const r = resolveGameEvent(s, masters, ev, choice.id, { monsterIds: selected, stat: stat ?? undefined });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setResult({ snapshot: r.snapshot, message: r.message });
  };

  const finish = async () => {
    if (!result || busy) return;
    setBusy(true);
    await props.onDone(result.snapshot, '');
  };

  const pool = picking?.pick === 'actives' ? campCandidates(s) : picking?.pick === 'monsterAndStat' ? lectureCandidates(s) : picking?.pick === 'delegate' ? delegateCandidates(s) : [];
  const multi = picking?.pick === 'actives';
  const toggle = (id: string) => {
    setError(null);
    if (multi) setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    else setSelected([id]);
  };
  const pickedMonster = picking?.pick === 'monsterAndStat' ? s.monsters.find((m) => m.monsterId === selected[0]) ?? null : null;

  return (
    <div class="ge-full" role="dialog" aria-modal="true" aria-label={ev.title}>
      <EventPicture ev={ev} monster={shown} masters={masters} />
      {ev.rivalView && !result && <RivalPanel view={ev.rivalView} snapshot={s} masters={masters} />}
      <div class="ge-head">
        <h2 class="ge-title">{ev.title}</h2>
        <span class="ge-mil">所持金 {fmtMil(s.meta.playerMil)}</span>
      </div>

      {result ? (
        <div class="ge-band">
          <div class="ge-band-main">
            <p class="ge-text">{result.message}</p>
          </div>
          <div class="ge-choices">
            <button type="button" class="ge-choice is-primary" disabled={busy} onClick={() => void finish()}>
              OK
            </button>
          </div>
        </div>
      ) : (
        <div class="ge-band">
          <div class="ge-band-main">
            <p class="ge-text">{ev.text}</p>

            {picking && (
              <div class="ge-pick">
                <div class="ge-pick-label">{multi ? '連れて行く子をタップ（何体でも）' : picking.pick === 'delegate' ? '代表にする現役をタップ（1年間、この子の勝率で勝負します）' : '講習を受ける子をタップ'}</div>
                <div class="ge-chips">
                  {pool.map((m) => (
                    <button key={m.monsterId} type="button" class={`ge-chip ${selected.includes(m.monsterId) ? 'is-on' : ''}`} onClick={() => toggle(m.monsterId)}>
                      {m.name}
                      <small>{m.lifeStage === 0 ? '幼年' : '現役'}・疲労{Math.round(m.fatigue)}</small>
                    </button>
                  ))}
                  {pool.length === 0 && <span class="ge-note">選べる子がいません</span>}
                </div>
                {picking.pick === 'monsterAndStat' && pickedMonster && (
                  <>
                    <div class="ge-pick-label">伸ばす能力をタップ</div>
                    <div class="ge-chips is-grid">
                      {STAT_NAMES.map((name, k) => {
                        const room = Math.max(0, pickedMonster.potentialStats[k]! - pickedMonster.currentStats[k]!);
                        return (
                          <button key={name} type="button" class={`ge-chip ${stat === k ? 'is-on' : ''}`} disabled={room <= 0} onClick={() => { setStat(k); setError(null); }}>
                            {name}
                            <small>{room > 0 ? `あと${Math.round(room)}` : '上限'}</small>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
                {multi && selected.length > 0 && <div class="ge-note">費用 {fmtMil(CAMP_COST * selected.length)}</div>}
              </div>
            )}

            {error && <p class="ge-error">{error}</p>}
          </div>

          <div class="ge-choices">
              {ev.choices.map((c) => {
                const confirming = picking?.id === c.id;
                const label = confirming ? (multi ? `この${selected.length}体で決定` : '決定') : c.label;
                const needPick = confirming && (selected.length === 0 || (c.pick === 'monsterAndStat' && stat === null));
                return (
                  <button
                    key={c.id}
                    type="button"
                    class={`ge-choice ${c.primary ? 'is-primary' : ''}`}
                    disabled={!!c.disabled || needPick}
                    onClick={() => run(c)}
                  >
                    {label}
                    {c.disabled && <small>{c.disabled}</small>}
                  </button>
                );
              })}
              {picking && (
                <button type="button" class="ge-choice" onClick={() => { setPicking(null); setSelected([]); setStat(null); setError(null); }}>
                  もどる
                </button>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
