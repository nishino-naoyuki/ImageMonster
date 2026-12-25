import { useMemo, useState } from 'preact/hooks';
import { applyYearEnd, forecastYearEnd, postponeYearEnd, priceOf, yearEndActives, yearEndJuveniles, yearEndReviewYearOf, type YearEndChoices } from '../../app/yearEndReview.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { allDistrictIds } from '../../core/game/regions.ts';
import { DAYS_PER_YEAR } from '../../core/game/rules.ts';
import { dayToCalendarDate } from '../../core/types/world.ts';
import type { AppMasters } from '../masterLoader.ts';
import { Modal, Portrait, ageText, fmtMil, sexMark, speciesName } from './GameUi.tsx';

/**
 * 「年末の処遇」（DEC-20261212-51）。12月第5週が終わった後（1月第1週の朝）に出す（DEC-20261218-16）。
 * 現役ごとに 続ける／引退（繁殖牧場へ）／売却、幼年ごとに 育てる／売却 を選ぶ。
 * 右側に今年の現役の枠と、1歳になった幼年が現役になれるか（枠待ちか）を、選んだ内容でその場に出す。
 */
const ACTIVE_OPTS: [string, string][] = [
  ['keep', '続ける'],
  ['retire', '引退（繁殖へ）'],
  ['sell', '売却']
];
const JUV_OPTS: [string, string][] = [
  ['keep', '育てる'],
  ['sell', '売却']
];

function ChoiceButtons(props: { opts: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div style={{ display: 'flex', gap: '6px' }}>
      {props.opts.map(([v, label]) => (
        <button key={v} type="button" class={`g-btn is-small ${props.value === v ? 'is-on' : ''}`} onClick={() => props.onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function YearEndReviewModal(props: { snapshot: Snap; masters: AppMasters; onDone: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const today = s.meta.currentDay;
  const year = yearEndReviewYearOf(today);
  const actives = useMemo(() => yearEndActives(s), [s]);
  const juveniles = useMemo(() => yearEndJuveniles(s), [s]);
  const districtIds = useMemo(() => allDistrictIds(masters.regions), [masters.regions]);
  const [choices, setChoices] = useState<YearEndChoices>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const f = forecastYearEnd(s, choices, masters.species);
  const fitById = new Map(f.juveniles.map((j) => [j.monster.monsterId, j]));
  const set = (id: string, v: string) => {
    setError(null);
    setChoices({ ...choices, [id]: v as YearEndChoices[string] });
  };

  const decide = async () => {
    if (busy) return;
    const r = applyYearEnd(s, choices, masters.species, districtIds);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setBusy(true);
    await props.onDone(r.snapshot, r.message);
  };
  const later = async () => {
    if (busy) return;
    setBusy(true);
    await props.onDone(postponeYearEnd(s), '年末の処遇はあとで決めます（1月第1週のあいだは詳細画面から引退・売却できます）');
  };

  const lifeLeft = (m: (typeof actives)[number]) => Math.max(0, m.birthDay + m.lifespanDays - today);
  const juvStatus = (id: string) => {
    const j = fitById.get(id);
    if (!j) return { text: '売却します', cls: 'g-muted' };
    const now = j.adultDay <= today;
    if (j.fits) return { text: now ? 'すぐ現役になれます' : `来年${dayToCalendarDate(j.adultDay).month}月に1歳 → 現役になれます`, cls: 'g-good' };
    return { text: now ? '1歳・枠待ち（枠が空くと現役）' : `来年${dayToCalendarDate(j.adultDay).month}月に1歳 → 枠が足りず待機`, cls: 'g-warn' };
  };

  return (
    <Modal
      title={`${year}年目 年末の処遇`}
      wide
      actions={
        <>
          <button type="button" class="g-btn" disabled={busy} onClick={() => void later()}>
            あとで決める
          </button>
          <button type="button" class="g-btn is-primary" disabled={busy || f.error !== null} onClick={() => void decide()}>
            この内容で決める
          </button>
        </>
      }
    >
      <p style={{ lineHeight: 1.6, margin: 0 }}>
        12月が終わりました。現役を今年も続けるか、引退して繁殖牧場に入れるか、売却するかを決めてください。引退・売却で空いた枠には、1歳になった幼年がすぐ現役で入ります。売った子は移籍先の牧場で現役を続けます。
      </p>
      <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '440px', overflowY: 'auto' }}>
          <b>現役（{actives.length}体）</b>
          {actives.length === 0 && <div class="g-muted">現役はいません</div>}
          {actives.map((m) => (
            <div key={m.monsterId} class="g-panel" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px' }}>
              <Portrait monster={m} masters={masters} size={64} />
              <div style={{ flex: 1, lineHeight: 1.5 }}>
                <b>
                  {m.name} {sexMark(m.sex)}
                </b>
                <div class="g-muted" style={{ fontSize: '20px' }}>
                  {speciesName(masters, m.speciesId)}・{ageText(today, m.birthDay)}・寿命の残り 約{(lifeLeft(m) / DAYS_PER_YEAR).toFixed(1)}年
                </div>
                <div class="g-muted" style={{ fontSize: '20px' }}>
                  戦績 {s.progress.careers[m.monsterId]?.wins ?? 0}勝／{s.progress.careers[m.monsterId]?.matches ?? 0}戦・売却 {fmtMil(priceOf(s, m, masters.species))}
                </div>
              </div>
              <ChoiceButtons opts={ACTIVE_OPTS} value={choices[m.monsterId] ?? 'keep'} onChange={(v) => set(m.monsterId, v)} />
            </div>
          ))}
          <b style={{ marginTop: '4px' }}>幼年（{juveniles.length}体）</b>
          {juveniles.length === 0 && <div class="g-muted">幼年はいません</div>}
          {juveniles.map((m) => {
            const st = juvStatus(m.monsterId);
            return (
              <div key={m.monsterId} class="g-panel" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px' }}>
                <Portrait monster={m} masters={masters} size={64} />
                <div style={{ flex: 1, lineHeight: 1.5 }}>
                  <b>
                    {m.name} {sexMark(m.sex)}
                  </b>
                  <div class="g-muted" style={{ fontSize: '20px' }}>
                    {speciesName(masters, m.speciesId)}・{ageText(today, m.birthDay)}・売却 {fmtMil(priceOf(s, m, masters.species))}
                  </div>
                  <div class={st.cls} style={{ fontSize: '20px' }}>
                    {st.text}
                  </div>
                </div>
                <ChoiceButtons opts={JUV_OPTS} value={choices[m.monsterId] ?? 'keep'} onChange={(v) => set(m.monsterId, v)} />
              </div>
            );
          })}
        </div>
        <div class="g-panel" style={{ width: '250px', lineHeight: 1.7 }}>
          <b>今年の現役の枠</b>
          <div style={{ fontSize: '30px', color: '#ffe066' }}>
            {Math.min(f.capacity, f.keptActives + f.juveniles.filter((j) => j.fits).length)} / {f.capacity}体
          </div>
          <div class="g-muted" style={{ fontSize: '20px' }}>育成牧場 Lv{s.facilities.nurseryLv}（拡張すると最大4体）</div>
          <div>続ける現役：{f.keptActives}体</div>
          <div>幼年に回せる枠：{f.freeSlots}体</div>
          <div>
            1歳の幼年：{f.juveniles.length}体
            {f.juveniles.length > 0 && (
              <>
                <br />
                <span class="g-good">現役になれる {f.juveniles.filter((j) => j.fits).length}体</span>
                {f.juveniles.some((j) => !j.fits) && <span class="g-warn">　枠待ち {f.juveniles.filter((j) => !j.fits).length}体</span>}
              </>
            )}
          </div>
          <hr style={{ borderColor: '#263d6e' }} />
          <div>
            引退：{f.retiring}体（繁殖牧場の空き {f.breedingFree}体）
          </div>
          <div>
            売却：{f.sold}体{f.sold > 0 ? `（${fmtMil(f.saleTotal)}）` : ''}
          </div>
          {f.error && <div class="g-warn">{f.error}</div>}
          {error && <div class="g-warn">{error}</div>}
        </div>
      </div>
    </Modal>
  );
}
