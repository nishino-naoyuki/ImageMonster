import { OTHER_GUIDE, SKILL_KIND_GUIDE, STAT_GUIDE, typeMultiplier } from '../../core/game/guides.ts';
import type { AppMasters } from '../masterLoader.ts';
import { Modal } from './GameUi.tsx';
import { SKILL_ATTR_COLOR } from './SkillListModal.tsx';

/**
 * ホームの「システム」から開く説明（2026-12-20）。
 * - パラメータの説明：8つの能力と、潜在・成長タイプ・疲労など
 * - タイプ相性表：攻める技の属性 × 守る子の属性
 */
export function StatGuideTable() {
  return (
    <table class="g-guide-table">
      <tbody>
        {STAT_GUIDE.map((r) => (
          <tr key={r.k}>
            <th>{r.name}</th>
            <td>
              <b>{r.short}</b>
              <span class="g-muted">　{r.detail}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StatGuideModal(props: { onClose: () => void }) {
  return (
    <Modal title="パラメータの説明" onClose={props.onClose} wide>
      <StatGuideTable />
      <h3 style={{ margin: '4px 0 0', color: '#ffe066' }}>技の種類（物理技と特殊技）</h3>
      <table class="g-guide-table">
        <tbody>
          {SKILL_KIND_GUIDE.map((r) => (
            <tr key={r.name}>
              <th>{r.name}</th>
              <td>
                <b>{r.short}</b>
                <span class="g-muted">　{r.detail}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 style={{ margin: '4px 0 0', color: '#ffe066' }}>そのほかの値</h3>
      <table class="g-guide-table">
        <tbody>
          {OTHER_GUIDE.map((r) => (
            <tr key={r.name}>
              <th>{r.name}</th>
              <td>{r.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

export function TypeChartModal(props: { masters: AppMasters; onClose: () => void }) {
  const attrs = props.masters.attributes.filter((a) => a.id !== 'neutral');
  return (
    <Modal title="タイプ相性表" onClose={props.onClose} wide>
      <p style={{ margin: 0, textAlign: 'center' }}>
        左が<b>技の属性</b>、上が<b>受ける子の属性</b>です。<span class="g-good">◎ 1.2倍</span>　<span class="g-bad">△ 0.8倍</span>　ー 1倍
        <br />
        <span class="g-muted">属性のない技（無）はいつも1倍です</span>
      </p>
      <table class="g-type-chart">
        <thead>
          <tr>
            <th class="is-corner">技＼受け</th>
            {attrs.map((d) => (
              <th key={d.id} style={{ color: SKILL_ATTR_COLOR[d.numId] }}>
                {d.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {attrs.map((a) => (
            <tr key={a.id}>
              <th style={{ color: SKILL_ATTR_COLOR[a.numId] }}>{a.name}</th>
              {attrs.map((d) => {
                const m = typeMultiplier(a, d);
                return (
                  <td key={d.id} class={m > 1 ? 'is-up' : m < 1 ? 'is-down' : ''} title={`${a.name}の技 → ${d.name}の子：${m}倍`}>
                    {m > 1 ? '◎' : m < 1 ? '△' : 'ー'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div class="g-muted" style={{ textAlign: 'center' }}>
        {attrs.map((a) => `${a.name}は${a.strongAgainst.map((id) => attrs.find((x) => x.id === id)?.name ?? id).join('・')}に強い`).join('／')}
      </div>
    </Modal>
  );
}
