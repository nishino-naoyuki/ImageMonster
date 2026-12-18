import { useMemo, useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import {
  DEX_ATTR_IDS,
  DEX_MILESTONES,
  DEX_SPECIES_FACTOR_BONUS,
  dexCompletedSpecies,
  dexKey,
  dexOf,
  dexOwnedCount,
  dexPhotoRareRate,
  dexTitles,
  dexTotal,
  nextDexMilestone,
  type DexEntry
} from '../../core/game/dex.ts';
import { DAYS_PER_WEEK, DAYS_PER_YEAR } from '../../core/game/rules.ts';
import type { AppMasters } from '../masterLoader.ts';
import { attrName, cpuAppearance, speciesName } from './GameUi.tsx';
import { MonsterCanvas } from './MonsterCanvas.tsx';
import '../styles/dex.css';

/**
 * モンスター図鑑（記録室の最初のタブ、DEC-20261218-02）。
 * 縦に25種族・横に7属性。仲間にしたマスは初めての1体の姿、見ただけのマスは影、まだのマスは「？」。
 */

type Filter = 'all' | 'basic' | 'rare' | 'missing';

/** 写真の色と属性（photoAnalyzerCore の判定に合わせたヒント） */
const ATTR_PHOTO_HINT = ['赤やオレンジの', '青や水色の', '緑の', '明るい黄色の', '茶色や黄土色の', '白っぽく明るい', '黒っぽく暗い'];
const ATTR_CLASS = ['fire', 'water', 'grass', 'lightning', 'earth', 'light', 'dark'];
const PROTO_ID = '24';

function dateText(day: number): string {
  return `${Math.floor(day / DAYS_PER_YEAR) + 1}年目 第${Math.floor((day % DAYS_PER_YEAR) / DAYS_PER_WEEK) + 1}週`;
}

const VIA_LABEL: Record<DexEntry['via'], string> = { photo: '写真から誕生', breed: '交配で誕生', gift: '譲ってもらった・買った', unknown: '記録なし' };

/**
 * 希少種は、その種族を一度でも仲間にする（誕生・迎える）までは名前も姿も「？？？」にする（2026-12-18 ユーザー指示）。
 * 大会で見かけただけでは明かさない。
 */
export function isHiddenRare(masters: AppMasters, dex: { owned: Record<string, unknown> }, speciesId: string): boolean {
  const sp = masters.species.find((x) => x.id === speciesId);
  return !!sp?.isRare && !DEX_ATTR_IDS.some((a) => dex.owned[dexKey(speciesId, a)]);
}

function hintFor(masters: AppMasters, speciesId: string, attrId: number, hidden = false): string {
  const sp = masters.species.find((x) => x.id === speciesId);
  if (hidden) return speciesId === PROTO_ID ? '写真からごくまれにしか生まれない、なぞの種族です。生まれると名前と姿がわかります。' : '特殊配合でしか生まれない、なぞの希少種です。一度生まれると名前と姿がわかります。';
  if (speciesId === PROTO_ID) return `写真から 1/256 でしか生まれない幻の種族です。${ATTR_PHOTO_HINT[attrId]}写真で${attrName(masters, attrId)}属性になります。`;
  if (sp?.isRare) return `特殊配合でしか生まれません。${attrName(masters, attrId)}属性の子を血統に入れておくと、この属性で生まれやすくなります。`;
  return `${ATTR_PHOTO_HINT[attrId]}写真から${attrName(masters, attrId)}属性の子が生まれやすくなります。種族は写真ごとに決まります。`;
}

/** ホームで出す「図鑑に新しく登録！」と節目の報酬の知らせ */
export function DexNewsModal(props: { snapshot: Snap; masters: AppMasters; onDone: () => void; onOpenDex: () => void }) {
  const { snapshot: s, masters } = props;
  const dex = dexOf(s.progress);
  const total = dexTotal(masters.species.map((x) => x.id));
  const rewards = DEX_MILESTONES.filter((m) => dex.freshRewards.includes(m.count));
  return (
    <div class="s03-modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onDone()}>
      <div class="s03-modal" role="dialog" aria-modal="true" aria-labelledby="dex-news-title">
        <h2 id="dex-news-title" class="s03-modal-title">
          {dex.fresh.length > 0 ? '図鑑に新しく登録！' : '図鑑の報酬'}
        </h2>
        <div class="s03-modal-date">
          図鑑 {dexOwnedCount(dex)} / {total}
        </div>
        {dex.fresh.length > 0 && (
          <div class="dex-fresh-list">
            {dex.fresh.map((k) => {
              const [sp, a] = k.split('-');
              const attr = Number(a);
              const e = dex.owned[k];
              return (
                <div key={k} class="dex-fresh-item">
                  <MonsterCanvas
                    appearance={e?.ap ?? cpuAppearance(masters, sp!, attr)}
                    bodies={masters.bodies}
                    commonParts={masters.commonParts}
                    size={80}
                    label={speciesName(masters, sp!)}
                  />
                  <span>
                    {speciesName(masters, sp!)}（{attrName(masters, attr)}）
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {rewards.map((m) => (
          <div key={m.count} class="dex-fresh-reward">
            {m.count}種登録の報酬！
            <br />
            {m.mil > 0 && `${m.mil.toLocaleString()} MIL を受け取りました。`}
            写真から誕生する子の当たり（A水準）が {Math.round(m.rareRate * 100)}% になりました。
            {m.title && (
              <>
                <br />
                称号「{m.title}」を手に入れました。
              </>
            )}
          </div>
        ))}
        <div class="s03-birth-choices">
          <button type="button" class="s03-modal-btn is-primary" onClick={props.onDone}>
            OK
          </button>
          <button type="button" class="s03-modal-btn" onClick={props.onOpenDex}>
            図鑑を見る
          </button>
        </div>
      </div>
    </div>
  );
}

export function DexPanel(props: { snapshot: Snap; masters: AppMasters; onOpenDetail: (monsterId: string) => void }) {
  const { snapshot: s, masters } = props;
  const dex = dexOf(s.progress);
  const speciesIds = masters.species.map((x) => x.id);
  const total = dexTotal(speciesIds);
  const owned = dexOwnedCount(dex);
  const next = nextDexMilestone(dex);
  const completed = useMemo(() => new Set(dexCompletedSpecies(dex, speciesIds)), [dex, speciesIds.join(',')]);
  const titles = dexTitles(dex);
  const [filter, setFilter] = useState<Filter>('all');
  const [pick, setPick] = useState<{ sp: string; attr: number } | null>(null);
  const liveIds = new Set(s.monsters.map((m) => m.monsterId));

  const rows = masters.species.filter((sp) => {
    if (filter === 'basic') return !sp.isRare;
    if (filter === 'rare') return sp.isRare;
    if (filter === 'missing') return DEX_ATTR_IDS.some((a) => !dex.owned[dexKey(sp.id, a)]);
    return true;
  });

  const picked = pick ? { ...pick, key: dexKey(pick.sp, pick.attr) } : null;
  const pickedHidden = picked ? isHiddenRare(masters, dex, picked.sp) : false;
  const pickedEntry = picked ? dex.owned[picked.key] : undefined;
  const pickedSeen = picked && !pickedHidden ? dex.seen[picked.key] : undefined;

  return (
    <div class="dex-root">
      <div class="dex-head">
        <div class="dex-progress">
          <div class="dex-count">
            図鑑 <b>{owned}</b> / {total}
            <span class="dex-pct">{Math.floor((owned / total) * 100)}%</span>
          </div>
          <div class="dex-bar" aria-hidden="true">
            <div class="dex-bar-fill" style={{ width: `${(owned / total) * 100}%` }} />
            {DEX_MILESTONES.map((m) => (
              <span key={m.count} class={`dex-bar-mark ${dex.rewards.includes(m.count) ? 'is-got' : ''}`} style={{ left: `${(m.count / total) * 100}%` }} />
            ))}
          </div>
          <div class="g-muted">
            {next
              ? `あと ${next.count - owned} 種で報酬（${[
                  next.mil > 0 ? `${next.mil.toLocaleString()} MIL` : '',
                  next.rareRate > dexPhotoRareRate(dex) ? `写真の当たり ${Math.round(next.rareRate * 100)}%` : '',
                  next.title ? `称号「${next.title}」` : ''
                ]
                  .filter(Boolean)
                  .join('・')}）`
              : 'コンプリート！'}
            {'　'}いまの写真の当たり（A水準）{Math.round(dexPhotoRareRate(dex) * 100)}%
            {titles.length > 0 && `　称号「${titles[0]}」`}
          </div>
        </div>
        <div class="dex-filters">
          {(
            [
              ['all', 'すべて'],
              ['basic', '基本種'],
              ['rare', '希少種'],
              ['missing', '未登録あり']
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" class={`g-btn is-small ${filter === k ? 'is-on' : ''}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div class="dex-main">
        <div class="dex-grid-wrap g-panel is-scroll">
          <table class="dex-grid">
            <thead>
              <tr>
                <th />
                {DEX_ATTR_IDS.map((a) => (
                  <th key={a} class={`dex-attr is-${ATTR_CLASS[a]}`}>
                    {attrName(masters, a)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((sp) => {
                const hidden = isHiddenRare(masters, dex, sp.id);
                return (
                <tr key={sp.id} class={completed.has(sp.id) ? 'is-complete' : ''}>
                  <th class="dex-sp">
                    {completed.has(sp.id) && <span class="dex-crown" title={`7属性コンプ：写真誕生で因子 +${Math.round(DEX_SPECIES_FACTOR_BONUS * 100)}%`}>★</span>}
                    {hidden ? '？？？' : sp.name}
                    {sp.isRare && <span class="dex-rare">希少</span>}
                  </th>
                  {DEX_ATTR_IDS.map((a) => {
                    const k = dexKey(sp.id, a);
                    const e = dex.owned[k];
                    const seen = !hidden && dex.seen[k] !== undefined;
                    const state = e ? 'owned' : seen ? 'seen' : 'unknown';
                    const isPick = picked?.key === k;
                    return (
                      <td key={a}>
                        <button
                          type="button"
                          class={`dex-cell is-${state} is-${ATTR_CLASS[a]} ${isPick ? 'is-pick' : ''} ${dex.fresh.includes(k) ? 'is-fresh' : ''}`}
                          title={e || seen ? `${sp.name}（${attrName(masters, a)}）` : '？？？'}
                          aria-label={e || seen ? `${sp.name}（${attrName(masters, a)}）` : `？？？（${attrName(masters, a)}）`}
                          onClick={() => setPick({ sp: sp.id, attr: a })}
                        >
                          {state === 'unknown' ? (
                            <span class="dex-q">？</span>
                          ) : (
                            <MonsterCanvas
                              appearance={e?.ap ?? cpuAppearance(masters, sp.id, a)}
                              bodies={masters.bodies}
                              commonParts={masters.commonParts}
                              size={46}
                              label={sp.name}
                              class="dex-canvas"
                            />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div class="dex-detail g-panel">
          {!picked && <div class="g-muted">マスを選ぶと、くわしく見られます。写真の色で属性をねらって、全175マスのコンプリートを目指しましょう。</div>}
          {picked && (
            <>
              <h3>
                {pickedEntry || pickedSeen !== undefined ? `${speciesName(masters, picked.sp)}（${attrName(masters, picked.attr)}）` : '？？？'}
              </h3>
              <div class={`dex-detail-figure ${pickedEntry ? '' : pickedSeen !== undefined ? 'is-seen' : 'is-unknown'}`}>
                {pickedEntry || pickedSeen !== undefined ? (
                  <MonsterCanvas
                    appearance={pickedEntry?.ap ?? cpuAppearance(masters, picked.sp, picked.attr)}
                    bodies={masters.bodies}
                    commonParts={masters.commonParts}
                    size={150}
                    label={speciesName(masters, picked.sp)}
                  />
                ) : (
                  <span class="dex-q is-big">？</span>
                )}
              </div>
              {pickedEntry ? (
                <div class="dex-detail-body">
                  <div>
                    初めての1体：<b>{pickedEntry.name}</b>
                  </div>
                  <div class="g-muted">
                    {dateText(pickedEntry.d)} 登録・{VIA_LABEL[pickedEntry.via]}
                  </div>
                  {liveIds.has(pickedEntry.id) && (
                    <button type="button" class="g-btn is-small" onClick={() => props.onOpenDetail(pickedEntry.id)}>
                      詳細を見る
                    </button>
                  )}
                </div>
              ) : (
                <div class="dex-detail-body">
                  <div class="g-muted">{pickedSeen !== undefined ? `${dateText(pickedSeen)} に大会で見かけました。まだ仲間にしていません。` : 'まだ見たことがありません。'}</div>
                  <div class="dex-hint">ヒント：{hintFor(masters, picked.sp, picked.attr, pickedHidden)}</div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
