import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { staffPortraitPath } from '../../app/staffPortrait.ts';
import '../styles/staff-talk.css';

/**
 * 牧場長・トレーナーが話す帯（2026-12-18 ユーザー指示：交配画面の「牧場長のアドバイス」と育成画面の「トレーナーの一言」）。
 * 画面の下いっぱいに暗い半透明の帯を敷き、白い大きめの文字で数行話す。右側に上半身の立ち絵が帯に重なって立ち、
 * 緑の名前プレートと、右下に送り矢印（»）を出す。帯をタップすると閉じる。
 * - modal：周りを少し暗くし、帯の外をタップしても閉じる（トレーナーの一言のポップアップ）。
 *   付けないときは帯と立ち絵だけを重ね、ほかの場所は普段どおり操作できる（交配画面）。
 */
export function StaffTalk(props: {
  role: 1 | 2;
  /** 名前プレートに出す名前（いなければ役職名） */
  name: string | undefined;
  children: ComponentChildren;
  onClose: () => void;
  modal?: boolean;
}) {
  const roleLabel = props.role === 1 ? 'トレーナー' : '牧場長';
  const name = props.name ?? roleLabel;
  const src = staffPortraitPath({ role: props.role, name });
  const [broken, setBroken] = useState(false);
  return (
    <div
      class={`stalk ${props.modal ? 'is-modal' : ''}`}
      role={props.modal ? 'dialog' : 'region'}
      aria-modal={props.modal ? true : undefined}
      aria-label={`${roleLabel}の話`}
      onClick={(e) => props.modal && e.target === e.currentTarget && props.onClose()}
    >
      <div class="stalk-figure" aria-hidden="true">
        {!broken ? <img src={src} alt="" onError={() => setBroken(true)} /> : <span class="stalk-silhouette">👤</span>}
      </div>
      <button type="button" class="stalk-band" onClick={props.onClose} aria-label={`${roleLabel}の話を閉じる`}>
        <span class="stalk-text">{props.children}</span>
        <span class="stalk-next" aria-hidden="true">
          »
        </span>
      </button>
      <div class="stalk-plate">
        <small>{roleLabel}</small>
        {name}
      </div>
    </div>
  );
}
