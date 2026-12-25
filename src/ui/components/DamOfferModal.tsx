import { useMemo, useState } from 'preact/hooks';
import { buyOfferedDam, damOfferCandidates, damOfferSeller, declineDamOffer } from '../../app/damOffer.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { STAT_NAMES } from '../../core/game/rules.ts';
import type { AppMasters } from '../masterLoader.ts';
import { Bar, Modal, Portrait, ageText, attrName, fmtMil, speciesName } from './GameUi.tsx';

/**
 * 1年目4月のイベント（DEC-20261212-38）：繁殖用のメスを3体から選んで買う／断る。
 * ホームで「できごと」を閉じたあとに出る。
 */
export function DamOfferModal(props: { snapshot: Snap; masters: AppMasters; onDone: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const cands = useMemo(() => damOfferCandidates(s, masters), [s.meta.worldId, today]);
  const [pick, setPick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const c = cands[pick]!;
  const seller = damOfferSeller(s);

  const buy = async () => {
    if (busy) return;
    const r = buyOfferedDam(s, c);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setBusy(true);
    await props.onDone(r.snapshot, r.message);
  };
  const decline = async () => {
    if (busy) return;
    setBusy(true);
    await props.onDone(declineDamOffer(s), '繁殖メスの購入を見送りました');
  };

  return (
    <Modal
      title="種付けの季節がやってきました"
      wide
      actions={
        <>
          <button type="button" class="g-btn" disabled={busy} onClick={() => void decline()}>
            今回は見送る
          </button>
          <button type="button" class="g-btn is-primary" disabled={busy || s.meta.playerMil < c.price} onClick={() => void buy()}>
            {c.monster.name} を買う（{fmtMil(c.price)}）
          </button>
        </>
      }
    >
      <p style={{ lineHeight: 1.4, margin: 0, fontSize: '24px' }}>
        近所の牧場主の {seller} さんが訪ねてきました。「繁殖用のメスを譲ってもいいよ。4月第1週〜5月最終週が種付けの期間だ。
        種付けすれば、来年の3月最終週に子が生まれるよ」
        <br />
        所持金 {fmtMil(s.meta.playerMil)}
      </p>
      <div style={{ display: 'flex', gap: '10px' }}>
        {cands.map((x, i) => (
          <button
            key={x.monster.monsterId}
            type="button"
            class={`g-panel is-clickable ${i === pick ? 'is-active' : ''}`}
            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', outline: i === pick ? '3px solid #ffe066' : 'none', fontFamily: 'inherit' }}
            onClick={() => {
              setPick(i);
              setError(null);
            }}
          >
            <Portrait monster={x.monster} masters={masters} size={110} />
            <b style={{ fontSize: '24px' }}>{x.monster.name} ♀</b>
            <span class="g-muted">
              {speciesName(masters, x.monster.speciesId)}・{attrName(masters, x.monster.attrId)}属性・{ageText(today, x.monster.birthDay)}
            </span>
            <span class="g-muted">体質 {CONSTITUTION_LABEL[x.monster.constitution]}</span>
            <span style={{ fontSize: '24px' }}>{fmtMil(x.price)}</span>
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateRows: 'repeat(4, auto)', gridAutoFlow: 'column', gridAutoColumns: '1fr', columnGap: '28px' }}>
        {STAT_NAMES.map((n, k) => (
          <div key={k} class="g-stat-row">
            <span>{n}</span>
            <Bar value={c.monster.currentStats[k]!} max={999} />
            <span style={{ textAlign: 'right' }}>{Math.floor(c.monster.currentStats[k]!)}</span>
          </div>
        ))}
      </div>
      {error && <div class="g-warn">{error}</div>}
    </Modal>
  );
}
