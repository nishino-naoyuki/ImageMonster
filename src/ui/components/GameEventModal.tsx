import { useEffect, useMemo, useState } from 'preact/hooks';
import { campCandidates, lectureCandidates, resolveGameEvent, strayMonster, CAMP_COST, type GameEvent, type GameEventChoice } from '../../app/gameEvents.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { STAT_NAMES } from '../../core/game/rules.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import type { AppMasters } from '../masterLoader.ts';
import { GoodsIcon, Portrait, fmtMil } from './GameUi.tsx';
import '../styles/game-event.css';
import { playSe } from '../sound.ts';

/** 挿絵の下中央にモンスターを重ねるイベント（docs/design/18 の★） */
const STAR_EVENTS = new Set(['G01', 'S01', 'S02', 'S04', 'S09', 'R01', 'M02', 'M08', 'T05']);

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
  T05: 'linear-gradient(160deg,#cfe8ff,#ffffff)'
};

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
  const shown =
    stray ??
    (ev.monsterId ? s.monsters.find((m) => m.monsterId === ev.monsterId) ?? null : null) ??
    (STAR_EVENTS.has(ev.id) ? s.monsters.find((m) => m.lifeStage === 1) ?? s.monsters.find((m) => m.lifeStage === 0) ?? null : null);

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

  const pool = picking?.pick === 'actives' ? campCandidates(s) : picking?.pick === 'monsterAndStat' ? lectureCandidates(s) : [];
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
                <div class="ge-pick-label">{multi ? '連れて行く子をタップ（何体でも）' : '講習を受ける子をタップ'}</div>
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
