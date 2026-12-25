import { RANK_LABEL, STAT_NAMES, statRank } from '../../core/game/rules.ts';

/**
 * 能力8項目のレーダーチャート（2026-12-13 DEC-20261213-12）。
 * 詳細（S06）・所持モンスター一覧・対戦前（S08 の VS 画面）・大会のランキング（S07）で使う。
 * 横幅 size、高さ size×460/600。スマホ前提（画面全体が約0.6倍に縮む）：ラベルを1280×720上で20px以上にするには size 380 以上で使う。
 * compact は小さいカード用（ラベルなし、形だけ）。
 */
/** 図の座標（横長：左右にラベルを置く場所をとる） */
const VW = 600;
const VH = 460;
const CX = VW / 2;
const CY = VH / 2;
const R = 140;
/** 目盛り：ランク D（300）・B（600）・S（900） */
const RINGS = [300, 600, 900];
const RANK_COLOR = ['#9aa8c4', '#9aa8c4', '#7fd1ff', '#7ed957', '#ffb020', '#ff5a8a'];

function pt(i: number, n: number, r: number): [number, number] {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  return [CX + Math.cos(a) * r, CY + Math.sin(a) * r];
}

function poly(values: readonly number[], max: number): string {
  return values.map((v, i) => pt(i, values.length, (Math.max(0, Math.min(max, v)) / max) * R).join(',')).join(' ');
}

export function RadarChart(props: {
  values: readonly number[];
  /** 比べる値（年初の能力など）。点線で重ねる */
  compare?: readonly number[] | null;
  size: number;
  max?: number;
  /** 塗りの色（属性色など） */
  color?: string;
  compact?: boolean;
  /** ラベルに数値とランクを出す（既定：出す） */
  showValues?: boolean;
}) {
  const max = props.max ?? 999;
  const n = props.values.length;
  const color = props.color ?? '#ffd426';
  const showValues = props.showValues ?? true;
  // compact はラベルを描かないので、図形を大きく見せる
  const vb = props.compact ? `${CX - R - 8} ${CY - R - 8} ${2 * R + 16} ${2 * R + 16}` : `0 0 ${VW} ${VH}`;
  // 小さく出すときも、画面上の文字が20px（補足の下限、DEC-20261225-01）を割らないようにする
  const fs = Math.max(32, Math.ceil((20 * VW) / props.size));
  const h = props.compact ? props.size : Math.round((props.size * VH) / VW);
  return (
    <svg class="g-radar" viewBox={vb} width={props.size} height={h} role="img" aria-label={STAT_NAMES.map((s, i) => `${s}${Math.floor(props.values[i] ?? 0)}`).join('、')}>
      <polygon points={poly(Array(n).fill(max), max)} fill="rgba(15,27,51,0.75)" stroke="#5b6f99" stroke-width="2" />
      {RINGS.map((v) => (
        <polygon key={v} points={poly(Array(n).fill(v), max)} fill="none" stroke="#3d5077" stroke-width={v === 900 ? 2.5 : 1.5} stroke-dasharray={v === 900 ? '' : '6 5'} />
      ))}
      {Array.from({ length: n }, (_, i) => {
        const [x, y] = pt(i, n, R);
        return <line key={i} x1={CX} y1={CY} x2={x} y2={y} stroke="#3d5077" stroke-width="1.5" />;
      })}
      {props.compare && <polygon points={poly(props.compare, max)} fill="none" stroke="#ffffff" stroke-width="3" stroke-dasharray="7 6" opacity="0.7" />}
      <polygon points={poly(props.values, max)} fill={color} fill-opacity="0.55" stroke={color} stroke-width="4" stroke-linejoin="round" />
      {props.values.map((v, i) => {
        const [x, y] = pt(i, n, (Math.max(0, Math.min(max, v)) / max) * R);
        return <circle key={i} cx={x} cy={y} r="5" fill="#ffffff" stroke="#0f1b33" stroke-width="2" />;
      })}
      {!props.compact &&
        STAT_NAMES.map((name, i) => {
          const [x, y] = pt(i, n, R + 40);
          const v = props.values[i] ?? 0;
          const rank = statRank(v);
          const anchor = Math.abs(x - CX) < 8 ? 'middle' : x > CX ? 'start' : 'end';
          const dx = anchor === 'start' ? -10 : anchor === 'end' ? 10 : 0;
          // 上下の軸はラベル2行ぶんずらす
          const dy = Math.abs(x - CX) < 8 ? (y < CY ? -16 : 12) : 0;
          return (
            <text key={i} x={x + dx} y={y + dy + (showValues ? -4 : 10)} text-anchor={anchor} font-size={fs} font-weight="900" fill="#ffffff" stroke="#0f1b33" stroke-width="5" paint-order="stroke">
              {name}
              {showValues && (
                <tspan x={x + dx} dy={fs} font-size={fs}>
                  <tspan fill={RANK_COLOR[rank]}>{RANK_LABEL[rank]}</tspan> {Math.floor(v)}
                </tspan>
              )}
            </text>
          );
        })}
    </svg>
  );
}

/** 属性色（属性 numId 順：炎・水・草・雷・地・光・闇） */
export const ATTR_COLOR = ['#ff6a3c', '#3fa9ff', '#4cc35a', '#ffc81f', '#c99a5b', '#fff0a0', '#a57bff'];
