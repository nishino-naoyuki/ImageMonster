import { useState } from 'preact/hooks';
import { activeDirector, type Snap } from '../../core/game/dayProcessor.ts';
import { OPENING_SECTIONS, openingPages } from '../../core/game/tutorial.ts';
import { StaffTalk } from './StaffTalk.tsx';
import '../styles/opening.css';

/**
 * ゲーム開始時のオープニング（2026-12-19 ユーザー指示）。
 * 牧場長が「ようこそ！イマモンの世界へ」と話しかけ、世界観・ゲームの流れ・ゲームの目的・年間行事を説明する。
 * 見終える（またはスキップする）と onDone で、ベテランからの贈りもの（EV-G01）とチュートリアルへ進む。
 * - 話すのは StaffTalk の帯（帯か周りをタップで次へ）。上に進み具合・もどる・スキップ、流れや行事の説明の板を重ねる。
 * - 何ページ目かは保存しない（開き直したら最初から）。
 */
export function OpeningTalk(props: { snapshot: Snap; onDone: () => void }) {
  const pages = openingPages(props.snapshot);
  const [index, setIndex] = useState(0);
  const page = pages[Math.min(index, pages.length - 1)]!;
  const last = index >= pages.length - 1;
  const next = () => (last ? props.onDone() : setIndex(index + 1));
  const sectionIndex = OPENING_SECTIONS.findIndex((x) => x.id === page.section);
  return (
    <>
      <StaffTalk role={2} staff={activeDirector(props.snapshot.staff)} modal onClose={next}>
        {page.text.split('\n').map((line, i) => (
          <span key={`${index}-${i}`} class={`stalk-line ${i === 0 && page.section === 'welcome' ? 'opening-hello' : ''}`}>
            {line}
          </span>
        ))}
      </StaffTalk>
      <div class="opening" aria-label="イマモンの説明">
        <div class="opening-top">
          <ol class="opening-sections" aria-label="説明の進み具合">
            {OPENING_SECTIONS.map((sec, i) => (
              <li key={sec.id} class={i === sectionIndex ? 'is-now' : i < sectionIndex ? 'is-done' : ''}>
                {sec.label}
              </li>
            ))}
          </ol>
          <span class="opening-count" aria-label={`全${pages.length}ページ中${index + 1}ページ目`}>
            {index + 1} / {pages.length}
          </span>
          <button type="button" class="opening-btn" disabled={index === 0} onClick={() => setIndex(Math.max(0, index - 1))}>
            もどる
          </button>
          <button type="button" class="opening-btn" onClick={props.onDone}>
            スキップ
          </button>
        </div>
        {page.section === 'welcome' && (
          <div class="opening-title" aria-hidden="true">
            <small>WELCOME TO</small>
            イマモンの世界へ
          </div>
        )}
        {page.board && (
          <section key={index} class="opening-board">
            <h2>{page.board.title}</h2>
            <dl>
              {page.board.rows.map(([label, text]) => (
                <div key={label} class="opening-row">
                  <dt>{label}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>
    </>
  );
}
