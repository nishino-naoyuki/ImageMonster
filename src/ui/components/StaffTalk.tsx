import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { staffPortraitPath } from '../../app/staffPortrait.ts';
import { RANK_LABEL } from '../../core/game/rules.ts';
import type { StaffOverallRank } from '../../core/types/world.ts';
import '../styles/staff-talk.css';

/** 名前プレートの文字：「名前（ランク）」（2026-12-18 ユーザー指示、DEC-20261218-15）。いなければ役職名だけ */
export function staffPlateName(role: 1 | 2, staff: { name: string; overallRank: StaffOverallRank } | undefined): string {
  if (!staff) return role === 1 ? 'トレーナー' : '牧場長';
  // 最初からいるスタッフの名前の「（初期E）」は外す（ランクを二重に出さない）
  const name = staff.name.replace(/[（(]初期[^）)]*[）)]\s*$/, '').trim();
  return `${name}（${RANK_LABEL[staff.overallRank]}）`;
}

/**
 * 牧場長・トレーナーが話す帯（2026-12-18 ユーザー指示：交配画面の「牧場長のアドバイス」と育成画面の「トレーナーの一言」）。
 * 画面の下いっぱいに暗い半透明の帯を敷き、白い大きめの文字で数行話す。右側に上半身の立ち絵が帯に重なって立ち、
 * 絵の下の方（画面の下の端）に緑の名前プレート「名前（ランク）」を出す。文字の列の右下に送り矢印（»）。
 * - actions を渡さないとき：帯をタップすると閉じる。
 * - actions を渡すとき（種付けの確認など）：帯の中にボタンを並べ、帯のタップでは閉じない。
 * - modal：周りを少し暗くし、ほかの場所を押せなくする（actions が無ければ帯の外のタップでも閉じる）。
 *   付けないときは帯と立ち絵だけを重ね、ほかの場所は普段どおり操作できる（交配画面のアドバイス）。
 */
export function StaffTalk(props: {
  role: 1 | 2;
  /** 話す人（いなければ役職名と決まった絵） */
  staff: { name: string; overallRank: StaffOverallRank } | undefined;
  children: ComponentChildren;
  onClose: () => void;
  modal?: boolean;
  actions?: ComponentChildren;
}) {
  const roleLabel = props.role === 1 ? 'トレーナー' : '牧場長';
  const src = staffPortraitPath({ role: props.role, name: props.staff?.name ?? roleLabel });
  const [broken, setBroken] = useState(false);
  const plate = staffPlateName(props.role, props.staff);
  const hasActions = props.actions != null && props.actions !== false;
  const body = (
    <>
      <span class="stalk-text">{props.children}</span>
      {hasActions ? (
        <span class="stalk-actions">{props.actions}</span>
      ) : (
        <span class="stalk-next" aria-hidden="true">
          »
        </span>
      )}
    </>
  );
  return (
    <div
      class={`stalk ${props.modal ? 'is-modal' : ''}`}
      role={props.modal ? 'dialog' : 'region'}
      aria-modal={props.modal ? true : undefined}
      aria-label={`${roleLabel}の話`}
      onClick={(e) => props.modal && !hasActions && e.target === e.currentTarget && props.onClose()}
    >
      <div class="stalk-figure" aria-hidden="true">
        {!broken ? <img src={src} alt="" onError={() => setBroken(true)} /> : <span class="stalk-silhouette">👤</span>}
      </div>
      {hasActions ? (
        <div class="stalk-band is-actions">{body}</div>
      ) : (
        <button type="button" class="stalk-band" onClick={props.onClose} aria-label={`${roleLabel}の話を閉じる`}>
          {body}
        </button>
      )}
      <div class="stalk-plate">
        {!plate.includes(roleLabel) && <small>{roleLabel}</small>}
        {plate}
      </div>
    </div>
  );
}
