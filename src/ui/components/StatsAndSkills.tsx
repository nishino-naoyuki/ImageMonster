import { MonsterSkills } from './MonsterSkills.tsx';
import { ATTR_COLOR, RadarChart } from './RadarChart.tsx';

/**
 * 能力のレーダーチャートと覚えている技（ランキング・幼年一覧・トレーナー一覧から開く個体の情報、DEC-20261213-12・17）。
 * もとは TournamentScreen の中にあったものを、記録室のトレーナー一覧でも使うため切り出した。
 */
export function StatsAndSkills(props: { stats: readonly number[]; attrId: number; skillIds: readonly number[]; equipped?: readonly number[] }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
      <RadarChart values={props.stats} size={460} color={ATTR_COLOR[props.attrId]} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ fontSize: '22px', fontWeight: 900, color: '#ffe066' }}>
          技{props.equipped ? '（濃い札が装備中）' : '（覚えている技）'}
        </div>
        <MonsterSkills skillIds={props.skillIds} equipped={props.equipped} />
        <div style={{ fontSize: '22px' }}>能力の合計 {Math.floor(props.stats.reduce((a, b) => a + b, 0))}</div>
      </div>
    </div>
  );
}
