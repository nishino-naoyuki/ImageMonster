/**
 * ライバル牧場のデバッグ操作（?debug=1 のデバッグパネルから使う、docs/design/27）。
 * - 段を選んで、今の年にすぐ対決を始める（宣言イベントを飛ばす）
 * - 今年の勝率を「勝ち・負け・同率」に切りかえる、数を直接書きかえる
 * - 決着戦を始める、お守りを足す、ライバルの記録を消す
 * イベントそのもの（予告〜結果発表）は「イベントを今すぐ出す」のボタンで出す。
 */
import type { Snap } from '../core/game/dayProcessor.ts';
import {
  AMULET_GRADES,
  RIVALS,
  addAmulets,
  emptyRivalState,
  rivalState,
  startDecider,
  startRivalYear,
  type RivalTally
} from '../core/game/rival.ts';
import type { RegionsDistrictsMaster, SpeciesDef } from '../core/types/master.ts';
import { dayToCalendarDate } from '../core/types/world.ts';

export type RivalDebugPreset = 'win' | 'lose' | 'even';

/** 勝ち・負け・同率の見本の成績（代表／エース） */
export const RIVAL_DEBUG_PRESETS: Record<RivalDebugPreset, { label: string; player: RivalTally; rival: RivalTally }> = {
  win: { label: '代表が勝ち越し（6勝2敗 対 4勝4敗）', player: { n: 8, v: 6 }, rival: { n: 8, v: 4 } },
  lose: { label: 'ライバルが勝ち越し（3勝5敗 対 6勝2敗）', player: { n: 8, v: 3 }, rival: { n: 8, v: 6 } },
  even: { label: '同率（5勝3敗 対 5勝3敗 → 決着戦）', player: { n: 8, v: 5 }, rival: { n: 8, v: 5 } }
};

/** 段の選択肢（0〜9 が10人、10 以上はリベンジ） */
export const RIVAL_DEBUG_STEPS = [...RIVALS.map((d, i) => ({ step: i, label: `${i + 1}人目 ${d.name}` })), { step: 10, label: 'リベンジ（10人打倒のあと）' }];

/** 今の対決を取りやめ（エースの印を外す）、段を設定する */
function dropCurrent(s: Snap, step: number): Snap {
  const st = rivalState(s.progress);
  const c = st.current;
  const history = c?.outcome ? [...st.history, c] : st.history;
  const aceId = c && !c.outcome ? c.aceId : null;
  const cpu = aceId ? s.progress.cpu.map((x) => (x.id === aceId ? (({ rivalId: _r, tactics: _t, ...rest }) => rest)(x) : x)) : s.progress.cpu;
  const defeated = { ...st.defeated };
  for (const d of RIVALS) if (d.index < step && defeated[d.id] === undefined) defeated[d.id] = dayToCalendarDate(s.meta.currentDay).year;
  return { ...s, progress: { ...s.progress, cpu, rival: { ...st, step, aceId: null, aceGen: 1, current: null, history, defeated } } };
}

/** 段を選んで、今の年にすぐ対決を始める（予告・宣言は済んだことにする） */
export function debugStartRival(s: Snap, params: { step: number; delegateId: string; regions: RegionsDistrictsMaster; species: SpeciesDef[] }): Snap {
  const y = dayToCalendarDate(s.meta.currentDay).year;
  const base = dropCurrent(s, params.step);
  const progress = startRivalYear({ s: base, year: y, delegateId: params.delegateId, regions: params.regions, species: params.species });
  const log = base.progress.eventLog ?? [];
  const add = ['T12', `T01:${y}`].filter((k) => !log.some((e) => e.k === k)).map((k) => ({ k, w: 0 }));
  return { ...base, progress: { ...progress, eventLog: [...log, ...add] } };
}

/** 今年の成績を書きかえる（季節ごとの記録はそのまま） */
export function debugSetRivalTally(s: Snap, player: RivalTally, rival: RivalTally): Snap {
  const st = rivalState(s.progress);
  if (!st.current || st.current.outcome) return s;
  const { decider: _d, ...cur } = st.current;
  return { ...s, progress: { ...s.progress, rival: { ...st, current: { ...cur, player, rival } } } };
}

/** 決着戦をすぐ始める（同率にしてから。ホームに戻ると決着戦の画面が出る） */
export function debugStartDecider(s: Snap): Snap {
  const p = RIVAL_DEBUG_PRESETS.even;
  const even = debugSetRivalTally(s, p.player, p.rival);
  return { ...even, progress: startDecider(even.progress) };
}

/** お守りを等級ごとに1個ずつ足す */
export function debugAddAmulets(s: Snap): Snap {
  let p = s.progress;
  for (const g of AMULET_GRADES) p = addAmulets(p, g, 1);
  return { ...s, progress: p };
}

/** ライバルの記録をすべて消す（予告・宣言の記録も消すので、また予告から始まる） */
export function debugResetRival(s: Snap): Snap {
  const base = dropCurrent(s, 0);
  const cpu = base.progress.cpu.map((x) => (x.rivalId ? (({ rivalId: _r, tactics: _t, ...rest }) => rest)(x) : x));
  const eventLog = (base.progress.eventLog ?? []).filter((e) => !/^T(01|09|12|13|14|15)(:|$)/.test(e.k));
  return { ...base, progress: { ...base.progress, cpu, rival: emptyRivalState(), eventLog } };
}
