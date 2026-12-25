import { useEffect, useRef } from 'preact/hooks';
import type { Bracket, MatchRec } from '../../core/game/tournament.ts';

/**
 * トーナメント表（2026-12-12 追加）。左右の山から中央の優勝トロフィーへ向かう形。
 * 勝ち上がった線を赤で強調し、各試合のスコア（試合終了時の残りHP％）を線の上に出す。
 * 赤い線（2026-12-12 改訂）：試合に勝つと「自分の枠 → 合流点 → 次の試合の列まで」赤くつながる。
 * 次の試合が終わるまでは次の列の手前で止まり、勝てばさらに先へ伸びる。優勝者の線はトロフィーまで届く。
 * 空き枠（不戦勝）の行は詰めて表示する。プレイヤーの行が見えるように自動でスクロールする。
 */
const ROW_H = 34;
const NAME_W = 200;
const COL_W = 38;
const CENTER_W = 100;
/** グッズの種類の色（名前の横の印、DEC-20261213-06） */
const GOODS_DOT: Record<string, string> = { 基本能力: '#e0553a', 状態異常: '#3fa35a', 戦術: '#3f7fd6', '防御・持久': '#b07a2a' };
const TOP = 70;
const RED = '#e8262d';
const LINE = '#0f1b33';

interface Node {
  /** 0 = 名前の枠、1以上 = 試合のラウンド */
  r: number;
  y: number;
  entrant: number | null;
  match: MatchRec | null;
  kids: Node[];
}

function matchAt(b: Bracket, round: number, index: number): MatchRec | undefined {
  return b.matches.find((m) => m.round === round && m.index === index);
}

/** 山の木を作る。名前の行は空きを詰めて上から順に y を振る */
function buildSide(b: Bracket, rootRound: number, rootIndex: number, counter: { n: number }): Node | null {
  const m = matchAt(b, rootRound, rootIndex);
  if (!m) return null;
  const kids: Node[] = [];
  if (rootRound === 1) {
    for (const e of [m.a, m.b]) {
      if (e === null) continue;
      kids.push({ r: 0, y: TOP + counter.n++ * ROW_H + ROW_H / 2, entrant: e, match: null, kids: [] });
    }
  } else {
    for (const ci of [rootIndex * 2, rootIndex * 2 + 1]) {
      const c = buildSide(b, rootRound - 1, ci, counter);
      if (c) kids.push(c);
    }
  }
  if (kids.length === 0) return null;
  const y = kids.reduce((a, k) => a + k.y, 0) / kids.length;
  return { r: rootRound, y, entrant: m.winner, match: m, kids };
}

/** 子ノードが、その試合の a 側か b 側か（スコアの取り出しに使う） */
function childEntrant(n: Node): number | null {
  return n.r === 0 ? n.entrant : (n.match?.winner ?? null);
}

function scoreOf(m: MatchRec, entrant: number | null): string | null {
  if (!m.resolved || !m.result || m.bye || entrant === null) return null;
  if (entrant !== m.a && entrant !== m.b) return null;
  const side = entrant === m.a ? 0 : 1;
  return String(Math.round(m.result.hpRatio[side] * 100));
}

/** marks：ライバル対決の札（ID → 代表・ライバル、docs/design/27 §6）。名前の枠の頭に「代」「ラ」の印を付ける */
export function TournamentBracket(props: { bracket: Bracket; current: MatchRec | null; marks?: Record<string, 'delegate' | 'rival'> }) {
  const b = props.bracket;
  const wrapRef = useRef<HTMLDivElement>(null);
  const R = b.rounds;
  const leftCount = { n: 0 };
  const rightCount = { n: 0 };
  // 決勝が1回戦（2体）のときは片側ずつ
  const left = R >= 2 ? buildSide(b, R - 1, 0, leftCount) : buildSide(b, 1, 0, leftCount);
  const right = R >= 2 ? buildSide(b, R - 1, 1, rightCount) : null;
  const sideCols = Math.max(1, R - 1);
  const sideW = NAME_W + sideCols * COL_W;
  const W = sideW * 2 + CENTER_W;
  const H = TOP + Math.max(leftCount.n, rightCount.n, 2) * ROW_H + 30;
  const cx = W / 2;
  const finalMatch = R >= 2 ? matchAt(b, R, 0) : matchAt(b, 1, 0);
  const champion = finalMatch?.resolved ? finalMatch.winner : null;
  const isMe = (e: number | null) => e !== null && !!b.entrants[e]?.isPlayer;

  const meRowY = (() => {
    const find = (n: Node | null): number | null => {
      if (!n) return null;
      if (n.r === 0) return isMe(n.entrant) ? n.y : null;
      for (const k of n.kids) {
        const v = find(k);
        if (v !== null) return v;
      }
      return null;
    };
    return find(left) ?? find(right);
  })();

  useEffect(() => {
    const el = wrapRef.current;
    if (el && meRowY !== null) el.scrollTop = Math.max(0, (meRowY + shift) * zoom - el.clientHeight / 2);
  }, []);

  /** 小さい大会は大きく表示する（最大1.5倍）。大きい大会も文字が潰れないよう0.95倍までにして、はみ出す分はスクロール */
  const zoom = Math.max(0.95, Math.min(1.5, 840 / W));
  const els: preact.JSX.Element[] = [];
  /** 赤い線は黒い線の上に描く */
  const reds: preact.JSX.Element[] = [];
  let key = 0;
  /** 左の山なら x そのまま、右の山なら左右反転 */
  const X = (x: number, mirror: boolean) => (mirror ? W - x : x);

  const drawSide = (n: Node | null, mirror: boolean) => {
    if (!n) return;
    const colX = (r: number) => NAME_W + r * COL_W;
    const walk = (node: Node) => {
      if (node.r === 0) {
        const e = node.entrant!;
        const ent = b.entrants[e]!;
        const me = ent.isPlayer;
        const gd = ent.fighter.goods ?? null;
        const x0 = mirror ? W - NAME_W + 4 : 2;
        const mark = props.marks?.[ent.id];
        els.push(
          <g key={key++}>
            <rect x={x0} y={node.y - ROW_H / 2 + 2} width={NAME_W - 8} height={ROW_H - 4} rx={4} fill={me ? '#ffe066' : mark === 'rival' ? '#ffd0da' : champion === e ? '#ffd6d6' : '#ffffff'} stroke={champion === e || mark === 'rival' ? RED : me ? '#e8a400' : '#9fb0d0'} stroke-width={champion === e || mark ? 2.5 : 1} />
            {mark && (
              <g>
                <title>{mark === 'delegate' ? 'ライバル対決の代表' : 'ライバルのエース'}</title>
                <rect x={x0 + NAME_W - 8 - (gd ? 58 : 28)} y={node.y - 13} width={26} height={26} rx={4} fill={mark === 'delegate' ? '#3d8bfd' : '#e23c5a'} stroke={LINE} stroke-width={1.5} />
                <text x={x0 + NAME_W - 8 - (gd ? 45 : 15)} y={node.y + 7} font-size="20" font-weight={900} fill="#fff" text-anchor="middle">
                  {mark === 'delegate' ? '代' : 'ラ'}
                </text>
              </g>
            )}
            <text x={mirror ? W - NAME_W + 12 : 10} y={node.y + 7} font-size="20" font-weight={me ? 900 : 600} fill={LINE}>
              {(() => {
                const max = (gd ? 7 : 9) - (mark ? 1 : 0);
                return ent.name.length > max ? `${ent.name.slice(0, max)}…` : ent.name;
              })()}
            </text>
            {gd && (
              <g>
                <title>{`装備中：${gd.name}（${gd.description}）`}</title>
                <circle cx={x0 + NAME_W - 20} cy={node.y} r={ROW_H / 2 - 4} fill={GOODS_DOT[gd.category] ?? '#556'} stroke="#0f1b33" stroke-width={1.5} />
                <text x={x0 + NAME_W - 20} y={node.y + 7} font-size="20" font-weight={900} fill="#fff" text-anchor="middle">
                  {gd.name.slice(0, 1)}
                </text>
                <image href={`/assets/goods/${gd.id}.png`} x={x0 + NAME_W - 20 - (ROW_H / 2 - 2)} y={node.y - (ROW_H / 2 - 2)} width={ROW_H - 4} height={ROW_H - 4} />
              </g>
            )}
          </g>
        );
        return;
      }
      const m = node.match!;
      const x = colX(node.r);
      for (const k of node.kids) {
        walk(k);
        const kx = k.r === 0 ? NAME_W - 6 : colX(k.r);
        const ke = childEntrant(k);
        const won = m.resolved && m.winner !== null && ke === m.winner;
        // 横線：名前の枠からなら「この試合に勝った」、前の試合からなら「前の試合の勝者が決まった」で赤
        const hRed = k.r === 0 ? won : !!k.match?.resolved && k.match.winner !== null;
        // 縦線（合流点まで）：この試合に勝った側だけ赤
        els.push(<line key={key++} x1={X(kx, mirror)} y1={k.y} x2={X(x, mirror)} y2={k.y} stroke={hRed ? RED : LINE} stroke-width={hRed ? 4 : 1.5} stroke-linecap="round" />);
        if (Math.abs(k.y - node.y) > 0.5) els.push(<line key={key++} x1={X(x, mirror)} y1={k.y} x2={X(x, mirror)} y2={node.y} stroke={won ? RED : LINE} stroke-width={won ? 4 : 1.5} stroke-linecap="round" />);
        const sc = scoreOf(m, ke);
        if (sc !== null) {
          els.push(
            <text key={key++} x={X(x - 4, mirror)} y={k.y - 4} font-size="20" font-weight="800" text-anchor={mirror ? 'start' : 'end'} fill={won ? RED : '#55607a'}>
              {sc}
            </text>
          );
        }
      }
      if (props.current === m) {
        els.push(<circle key={key++} cx={X(x, mirror)} cy={node.y} r={8} fill="none" stroke="#ffb400" stroke-width={3} />);
      }
    };
    walk(n);
  };

  drawSide(left, false);
  drawSide(right, true);

  // 中央：決勝
  // 決勝の線はまっすぐ中央へ（左右の山の高さの平均）
  const centerY = ((left?.y ?? 0) + (right?.y ?? left?.y ?? 0)) / 2;
  // トロフィーが上にはみ出さないように全体を下げる
  const shift = R >= 2 ? Math.max(0, 110 - centerY) : 0;
  if (R >= 2 && finalMatch) {
    for (const [root, mirror] of [
      [left, false],
      [right, true]
    ] as const) {
      if (!root) continue;
      const ke = childEntrant(root);
      const won = finalMatch.resolved && finalMatch.winner !== null && ke === finalMatch.winner;
      const hRed = !!root.match?.resolved && root.match.winner !== null;
      const x1 = X(sideW, mirror);
      const x2 = X(cx - 14, mirror);
      els.push(<line key={key++} x1={x1} y1={root.y} x2={x2} y2={root.y} stroke={hRed ? RED : LINE} stroke-width={hRed ? 4 : 1.5} stroke-linecap="round" />);
      els.push(<line key={key++} x1={x2} y1={root.y} x2={x2} y2={centerY} stroke={won ? RED : LINE} stroke-width={won ? 4.5 : 1.5} stroke-linecap="round" />);
      els.push(<line key={key++} x1={x2} y1={centerY} x2={cx} y2={centerY} stroke={won ? RED : LINE} stroke-width={won ? 4.5 : 1.5} stroke-linecap="round" />);
      const sc = scoreOf(finalMatch, ke);
      if (sc !== null) {
        els.push(
          <text key={key++} x={X(cx - 18, mirror)} y={centerY - 6} font-size="22" font-weight="900" text-anchor={mirror ? 'start' : 'end'} fill={won ? RED : '#55607a'}>
            {sc}
          </text>
        );
      }
    }
    if (won(finalMatch) && finalMatch.winner !== null) {
      els.push(<line key={key++} x1={cx} y1={centerY} x2={cx} y2={centerY - 46} stroke={RED} stroke-width={4.5} stroke-linecap="round" />);
    }
    if (props.current === finalMatch) els.push(<circle key={key++} cx={cx} cy={centerY} r={9} fill="none" stroke="#ffb400" stroke-width={3} />);
  }

  return (
    <div ref={wrapRef} class="g-tbracket">
      <svg width={W * zoom} height={(H + shift) * zoom} viewBox={`0 ${-shift} ${W} ${H + shift}`}>
        {els.filter((e) => (e.props as { stroke?: string }).stroke !== RED)}
        {els.filter((e) => (e.props as { stroke?: string }).stroke === RED)}
        {reds}
        {/* 優勝トロフィー */}
        <g transform={`translate(${cx}, ${R >= 2 ? centerY - 70 : TOP / 2})`}>
          <ellipse cx="0" cy="-22" rx="22" ry="22" fill="#ffd426" stroke="#b07a00" stroke-width="2" />
          <path d="M-22,-30 q-14,2 -10,16 q4,8 12,6" fill="none" stroke="#b07a00" stroke-width="3" />
          <path d="M22,-30 q14,2 10,16 q-4,8 -12,6" fill="none" stroke="#b07a00" stroke-width="3" />
          <rect x="-5" y="-2" width="10" height="12" fill="#e0a800" />
          <rect x="-18" y="10" width="36" height="12" rx="2" fill="#8a5a1f" />
          <rect x="-12" y="13" width="24" height="5" fill="#ffd426" />
        </g>
        {champion !== null && (
          <text x={cx} y={(R >= 2 ? centerY : TOP) + 34} font-size="24" font-weight="900" text-anchor="middle" fill={RED} stroke="#f7f9fd" stroke-width="8" stroke-linejoin="round" paint-order="stroke">
            優勝 {b.entrants[champion]!.name}
          </text>
        )}
      </svg>
    </div>
  );
}

function won(m: MatchRec): boolean {
  return m.resolved && m.winner !== null;
}
