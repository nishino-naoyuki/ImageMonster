import { useMemo, useState } from 'preact/hooks';
import { juvenileSaleOffers, sellJuveniles } from '../../app/juvenileSale.ts';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { allDistrictIds } from '../../core/game/regions.ts';
import type { AppMasters } from '../masterLoader.ts';
import { Modal, Portrait, ageText, fmtMil, sexMark, speciesName } from './GameUi.tsx';

/**
 * 12月の幼年売却イベント（DEC-20261212-42）。幼年が2体以上いるときにホームで出る。
 * 売る子を選んで売却する（売らなくてもよい）。売った子は CPU の牧場で1歳から現役を続ける。
 */
export function JuvenileSaleModal(props: { snapshot: Snap; masters: AppMasters; onDone: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const offers = useMemo(() => juvenileSaleOffers(s, masters.species), [s]);
  const districtIds = useMemo(() => allDistrictIds(masters.regions), [masters.regions]);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = offers.filter((o) => picked.includes(o.monster.monsterId)).reduce((a, o) => a + o.price, 0);

  const finish = async (ids: string[]) => {
    if (busy) return;
    const r = sellJuveniles(s, ids, masters.species, districtIds);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setBusy(true);
    await props.onDone(r.snapshot, r.message);
  };

  return (
    <Modal
      title="幼年の売却の相談"
      wide
      actions={
        <>
          <button type="button" class="g-btn" disabled={busy} onClick={() => void finish([])}>
            今年は売らない
          </button>
          <button type="button" class="g-btn is-primary" disabled={busy || picked.length === 0} onClick={() => void finish(picked)}>
            選んだ{picked.length}体を売る（{fmtMil(total)}）
          </button>
        </>
      }
    >
      <p style={{ lineHeight: 1.6, margin: 0 }}>
        年の瀬になり、全国のトレセンから「幼年を譲ってほしい」と声がかかっています。売った子は移籍先の牧場で育ち、1歳から現役として大会に出ます（大会画面のランキングで見られます）。
      </p>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        {offers.map((o) => {
          const on = picked.includes(o.monster.monsterId);
          return (
            <button
              key={o.monster.monsterId}
              type="button"
              class="g-panel is-clickable"
              style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', outline: on ? '3px solid #ffe066' : 'none', fontFamily: 'inherit' }}
              onClick={() => {
                setError(null);
                setPicked(on ? picked.filter((x) => x !== o.monster.monsterId) : [...picked, o.monster.monsterId]);
              }}
            >
              <Portrait monster={o.monster} masters={masters} size={100} />
              <b style={{ fontSize: '24px' }}>
                {on ? '✔ ' : ''}
                {o.monster.name} {sexMark(o.monster.sex)}
              </b>
              <span class="g-muted">
                {speciesName(masters, o.monster.speciesId)}・{ageText(today, o.monster.birthDay)}・体質 {CONSTITUTION_LABEL[o.monster.constitution]}
              </span>
              <span style={{ fontSize: '24px' }}>{fmtMil(o.price)}</span>
            </button>
          );
        })}
      </div>
      {error && <div class="g-warn">{error}</div>}
    </Modal>
  );
}
