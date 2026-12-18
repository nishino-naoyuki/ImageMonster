import { useEffect, useState } from 'preact/hooks';
import { activeDirector, activeTrainer, type Snap } from '../../core/game/dayProcessor.ts';
import { TUTORIAL_STEPS, currentTutorialStep, tutorialText, type TutorialScreen } from '../../core/game/tutorial.ts';
import { StaffPortrait } from './StaffPortrait.tsx';
import '../styles/tutorial.css';

const CHAPTERS = ['育成', '大会', '1週進める', '種付け', '写真誕生'] as const;

/**
 * チュートリアルの案内（進行は core/game/tutorial.ts）。各画面の上に重ねて出す。
 * - 操作を待たない説明のステップ（あいさつ・出産の時期・写真から誕生・おわり）は、画面中央の大きな窓にして周りを暗くする。
 *   ホームでは下のボタン列は暗くしない（説明に出てくるボタンを光らせて見せるため）。
 * - 操作を待つステップは大きめのパネルにし、光らせるボタン（tutorial.css）と重ならない場所に置く。パネルの外は普段どおり操作できる。
 * - ほかの画面にいるときと「たたむ」を押したときは、行き先だけの小さな札にする。
 * - イベントや確認のモーダルより下に出す（z-index）。
 */
export function TutorialGuide(props: { snapshot: Snap; screen: string; onNext: () => void; onSkip: () => void }) {
  const s = props.snapshot;
  const step = currentTutorialStep(s.progress.tutorial);
  const [folded, setFolded] = useState(false);
  const here = !!step && step.screens.includes(props.screen as TutorialScreen);
  // ステップや画面が変わったら、たたんでいても開いて見せる
  useEffect(() => setFolded(false), [step?.id, here]);
  if (!step) return null;

  if (!here || folded) {
    return (
      <button type="button" class={`tut-pill is-${props.screen}`} onClick={() => here && setFolded(false)}>
        <b>案内</b>
        {here ? step.title : step.goTo}
      </button>
    );
  }

  const staff = step.speaker === 1 ? activeTrainer(s.staff) : activeDirector(s.staff);
  const last = step.id === 'finish';
  const big = !step.waitFor;
  const no = TUTORIAL_STEPS.findIndex((x) => x.id === step.id) + 1;
  const panel = (
    <section
      class={`tut-panel is-${props.screen} tut-at-${step.id} ${big ? 'is-window' : 'is-guide'}`}
      role={big ? 'dialog' : undefined}
      aria-label="チュートリアル"
      aria-live="polite"
    >
      <div class="tut-face">
        <StaffPortrait role={step.speaker} name={staff?.name ?? (step.speaker === 1 ? 'トレーナー' : '牧場長')} rank={staff?.overallRank ?? 0} width={big ? 150 : props.screen === 'training' ? 84 : 104} />
        <span>{step.speaker === 1 ? 'トレーナー' : '牧場長'}</span>
      </div>
      <div class="tut-body">
        <div class="tut-head">
          <span class="tut-badge">チュートリアル</span>
          <ol class="tut-chapters" aria-label="案内の進み具合">
            {CHAPTERS.map((label, i) => (
              <li key={label} class={step.chapter === i + 1 ? 'is-now' : last || (step.chapter !== 0 && step.chapter > i + 1) ? 'is-done' : ''}>
                {label}
              </li>
            ))}
          </ol>
          <span class="tut-count" aria-label={`全${TUTORIAL_STEPS.length}ステップ中${no}ステップ目`}>
            {no} / {TUTORIAL_STEPS.length}
          </span>
        </div>
        <h2 class="tut-title">{step.title}</h2>
        <p class="tut-text">
          {tutorialText(s, step.id)
            .split('\n')
            .map((para, i) => (
              <span key={i} class="tut-para">
                {para}
              </span>
            ))}
        </p>
        <div class="tut-actions">
          {!last && (
            <button type="button" class="tut-btn is-quiet" onClick={props.onSkip}>
              スキップ
            </button>
          )}
          {!big && (
            <button type="button" class="tut-btn is-quiet" onClick={() => setFolded(true)}>
              たたむ
            </button>
          )}
          <button type="button" class={`tut-btn ${step.waitFor ? '' : 'is-primary'}`} onClick={props.onNext}>
            {last ? '終わる' : '次へ'}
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
