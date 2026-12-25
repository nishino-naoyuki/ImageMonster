import { useEffect, useState } from 'preact/hooks';
import { activeDirector, activeTrainer, type Snap } from '../../core/game/dayProcessor.ts';
import {
  EVENT_TUTORIALS,
  TUTORIAL_STEPS,
  currentEventTutorial,
  currentTutorialStep,
  eventTutorialText,
  tutorialBoard,
  tutorialText,
  type TutorialScreen
} from '../../core/game/tutorial.ts';
import { StaffPortrait } from './StaffPortrait.tsx';
import '../styles/tutorial.css';

const CHAPTERS = ['育成', '大会', 'グッズ', '1週進める', '種付け', '写真誕生'] as const;

/** 画面に出す案内（基本のチュートリアル・大会の初回案内の共通の形） */
interface GuideView {
  /** 光らせるボタン・置き場所のクラス（tut-at-○○） */
  at: string;
  title: string;
  text: string;
  speaker: 1 | 2;
  screens: readonly TutorialScreen[];
  goTo: string;
  /** 操作を待つステップ（パネル）か、説明だけのステップ（大きな窓）か */
  waits: boolean;
  last: boolean;
  no: number;
  total: number;
  /** 基本のチュートリアルの章（大会の初回案内には無い） */
  chapter: number | null;
  badge: string;
  /** せりふの下に出す説明の板（能力の見かたなど） */
  board: ReturnType<typeof tutorialBoard>;
}

function guideOf(s: Snap): GuideView | null {
  const step = currentTutorialStep(s.progress.tutorial);
  if (step) {
    const no = TUTORIAL_STEPS.findIndex((x) => x.id === step.id) + 1;
    return {
      at: step.id,
      title: step.title,
      text: tutorialText(s, step.id),
      speaker: step.speaker,
      screens: step.screens,
      goTo: step.goTo,
      waits: !!step.waitFor,
      last: step.id === 'finish',
      no,
      total: TUTORIAL_STEPS.length,
      chapter: step.chapter,
      badge: 'チュートリアル',
      board: tutorialBoard(step.id)
    };
  }
  const ev = currentEventTutorial(s.progress.tutorial);
  if (!ev) return null;
  const total = EVENT_TUTORIALS[ev.id].length;
  return {
    at: ev.step.highlight ?? `event-${ev.step.key}`,
    title: ev.step.title,
    text: eventTutorialText(s, ev.id, ev.step.key),
    // 大会の初回案内は牧場長が話す
    speaker: 2,
    screens: ev.step.screens,
    goTo: ev.step.goTo,
    waits: !!ev.step.waitFor,
    last: ev.index === total - 1,
    no: ev.index + 1,
    total,
    chapter: null,
    badge: '大会の案内',
    board: null
  };
}

/**
 * チュートリアルの案内（進行は core/game/tutorial.ts）。各画面の上に重ねて出す。
 * - 操作を待たない説明のステップ（あいさつ・出産の時期・写真から誕生・おわり）は、画面中央の大きな窓にして周りを暗くする。
 *   ホームでは下のボタン列は暗くしない（説明に出てくるボタンを光らせて見せるため）。
 * - 操作を待つステップは大きめのパネルにし、光らせるボタン（tutorial.css）と重ならない場所に置く。パネルの外は普段どおり操作できる。
 * - ほかの画面にいるときと「たたむ」を押したときは、行き先だけの小さな札にする。
 * - イベントや確認のモーダルより下に出す（z-index）。
 * - 大会の初回案内（月例・夏・秋・冬・春、2026-12-18）も同じ見た目で、牧場長が話す。
 */
export function TutorialGuide(props: { snapshot: Snap; screen: string; onNext: () => void; onSkip: () => void }) {
  const s = props.snapshot;
  const g = guideOf(s);
  const [folded, setFolded] = useState(false);
  const here = !!g && g.screens.includes(props.screen as TutorialScreen);
  // ステップや画面が変わったら、たたんでいても開いて見せる
  useEffect(() => setFolded(false), [g?.at, g?.title, here]);
  if (!g) return null;

  if (!here || folded) {
    return (
      <button type="button" class={`tut-pill is-${props.screen}`} onClick={() => here && setFolded(false)}>
        <b>案内</b>
        {here ? g.title : g.goTo}
      </button>
    );
  }

  const staff = g.speaker === 1 ? activeTrainer(s.staff) : activeDirector(s.staff);
  const big = !g.waits;
  const panel = (
    <section
      class={`tut-panel is-${props.screen} tut-at-${g.at} ${big ? 'is-window' : 'is-guide'}`}
      role={big ? 'dialog' : undefined}
      aria-label={g.badge}
      aria-live="polite"
    >
      <div class="tut-face">
        <StaffPortrait role={g.speaker} name={staff?.name ?? (g.speaker === 1 ? 'トレーナー' : '牧場長')} rank={staff?.overallRank ?? 0} width={big ? 150 : props.screen === 'training' ? 96 : 120} />
        <span>{g.speaker === 1 ? 'トレーナー' : '牧場長'}</span>
      </div>
      <div class="tut-body">
        <div class="tut-head">
          <span class="tut-badge">{g.badge}</span>
          {g.chapter !== null && (
            <ol class="tut-chapters" aria-label="案内の進み具合">
              {CHAPTERS.map((label, i) => (
                <li key={label} class={g.chapter === i + 1 ? 'is-now' : g.last || (g.chapter !== 0 && g.chapter! > i + 1) ? 'is-done' : ''}>
                  {label}
                </li>
              ))}
            </ol>
          )}
          <span class="tut-count" aria-label={`全${g.total}ステップ中${g.no}ステップ目`}>
            {g.no} / {g.total}
          </span>
        </div>
        <h2 class="tut-title">{g.title}</h2>
        <p class="tut-text">
          {g.text.split('\n').map((para, i) => (
            <span key={i} class="tut-para">
              {para}
            </span>
          ))}
        </p>
        {g.board && (
          <table class="tut-board" aria-label={g.board.title}>
            <caption>{g.board.title}</caption>
            <tbody>
              {/* 2列に並べる（窓の高さに収める） */}
              {Array.from({ length: Math.ceil(g.board.rows.length / 2) }, (_, i) => g.board!.rows.slice(i * 2, i * 2 + 2)).map((pair) => (
                <tr key={pair[0]![0]}>
                  {pair.map(([k, v]) => [<th key={`${k}-h`}>{k}</th>, <td key={`${k}-d`}>{v}</td>])}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div class="tut-actions">
          {!g.last && (
            <button type="button" class="tut-btn is-quiet" onClick={props.onSkip}>
              スキップ
            </button>
          )}
          {!big && (
            <button type="button" class="tut-btn is-quiet" onClick={() => setFolded(true)}>
              たたむ
            </button>
          )}
          <button type="button" class={`tut-btn ${g.waits ? '' : 'is-primary'}`} onClick={props.onNext}>
            {g.last ? (g.badge === 'チュートリアル' ? '終わる' : 'わかった') : '次へ'}
          </button>
        </div>
      </div>
    </section>
  );
  return big ? (
    <>
      <div class={`tut-backdrop is-${props.screen}`} aria-hidden="true" />
      {panel}
    </>
  ) : (
    panel
  );
}
