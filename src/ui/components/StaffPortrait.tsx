import { useState } from 'preact/hooks';
import { staffPortraitPath } from '../../app/staffPortrait.ts';
import { RANK_LABEL } from '../../core/game/rules.ts';

/** ランク（0:E〜5:S）ごとの枠の色 */
const RANK_COLOR = ['#8a94a6', '#4caf6a', '#3d8bfd', '#9b5de5', '#ef476f', '#ffc21a'] as const;

/**
 * トレーナー・牧場長の立ち絵（docs/design/20 §6）。
 * 元の絵は牧場長が左右20%で、トレーナーが下の方で切れているので、全員同じ範囲（横20〜80%・縦3〜58%、胸から上）を
 * 切り抜いて、ランクの色の枠に入れて出す。画像が無いときは人のシルエット。
 */
export function StaffPortrait(props: {
  role: 1 | 2;
  name: string;
  rank: number;
  width?: number;
  /** 先に試す絵（全国のトレーナーの一人ずつの立ち絵など、DEC-20261214-02）。読めなければ共通の立ち絵 → シルエットの順に戻す */
  src?: string;
  sex?: 'm' | 'f';
  /** ランクの丸を出さない（ライバルの予告のシルエットなど） */
  hideRank?: boolean;
}) {
  const w = props.width ?? 96;
  const imgW = w / 0.6;
  const imgH = (imgW * 1024) / 768;
  const h = Math.round(imgH * 0.55);
  const color = RANK_COLOR[Math.max(0, Math.min(5, props.rank))]!;
  const candidates = [...(props.src ? [props.src] : []), staffPortraitPath({ role: props.role, name: props.name, sex: props.sex })];
  const [failed, setFailed] = useState<readonly string[]>([]);
  const current = candidates.find((c) => !failed.includes(c));
  const broken = current === undefined;
  return (
    <div
      class="staff-portrait"
      style={{
        position: 'relative',
        flex: 'none',
        width: `${w}px`,
        height: `${h}px`,
        overflow: 'hidden',
        borderRadius: '14px',
        border: `4px solid ${color}`,
        background: `radial-gradient(circle at 50% 35%, #ffffff 0%, ${color}55 55%, ${color}aa 100%)`,
        boxShadow: '0 3px 0 #0f1b33'
      }}
    >
      {!broken ? (
        <img
          key={current}
          src={current}
          alt={props.name}
          onError={() => setFailed((f) => (current && !f.includes(current) ? [...f, current] : f))}
          style={{ position: 'absolute', width: `${imgW}px`, height: `${imgH}px`, left: `${-imgW * 0.2}px`, top: `${-imgH * 0.03}px`, maxWidth: 'none' }}
        />
      ) : (
        <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: `${w * 0.5}px`, opacity: 0.6 }}>👤</span>
      )}
      {!props.hideRank && <span
        style={{
          position: 'absolute',
          right: '3px',
          bottom: '3px',
          minWidth: '26px',
          height: '26px',
          borderRadius: '999px',
          background: color,
          color: '#0f1b33',
          border: '2px solid #0f1b33',
          fontWeight: 900,
          fontSize: '18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        {RANK_LABEL[Math.max(0, Math.min(5, props.rank))]}
      </span>}
    </div>
  );
}
