import { useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { equipGoods } from '../../core/game/economy.ts';
import { GOODS, goodsById, goodsImplemented, type GoodsDef } from '../../core/game/goods.ts';
import { PHOTO_COIN_COST, PHOTO_COIN_DAILY, PHOTO_COIN_MAX, photoCoinsOf } from '../../core/game/photoCoins.ts';
import { AMULET_GRADES, AMULET_NAME, AMULET_POT_RATE, amuletStock, amuletsKnown } from '../../core/game/rival.ts';
import { WEEK_TICKET_COST, WEEK_TICKET_DAILY, WEEK_TICKET_MAX, weekTicketsOf } from '../../core/game/weekTickets.ts';
import { GameFrame, GoodsIcon } from '../components/GameUi.tsx';
import { PhotoCoinIcon, TicketIcon } from '../components/ItemIcons.tsx';
import { AmuletIcon } from '../components/RivalUi.tsx';
import type { AppMasters } from '../masterLoader.ts';

/**
 * 持ち物（所持している道具の一覧、2026-12-20 ユーザーの依頼）。ホームの上の「持ち物」から開く。
 * - 時間進行チケット・写真コイン・能力アップお守り・戦闘グッズを1か所で見られる
 * - 戦闘グッズは種類ごとにまとめ、耐久と「だれが装備しているか」を出す。ここからも装備・外すができる
 */
const CATEGORIES: GoodsDef['category'][] = ['基本能力', '戦術', '防御・持久', '状態異常'];

export function ItemsScreen(props: { snapshot: Snap; masters: AppMasters; onBack: () => void; onUpdate: (next: Snap, message: string) => Promise<void> }) {
  const s = props.snapshot;
  const actives = s.monsters.filter((m) => m.lifeStage === 1);
  const [targetId, setTargetId] = useState<string | null>(actives[0]?.monsterId ?? null);
  const active = actives.find((m) => m.monsterId === targetId) ?? actives[0] ?? null;
  const nameOf = (id: string) => s.monsters.find((m) => m.monsterId === id)?.name ?? '（いない子）';
  const stock = amuletStock(s.progress);
  const owned = s.progress.goods;
  const kinds = GOODS.filter((g) => owned.some((o) => o.goodsId === g.id));

  return (
    <GameFrame title="持ち物" subtitle="所持している道具" snapshot={s} onBack={props.onBack}>
      <div class="g-body">
        <div class="g-col" style={{ width: '380px' }}>
          <div class="g-panel">
            <h3>チケット・コイン</h3>
            <div class="g-item-row">
              <TicketIcon kind="week" size={52} />
              <div>
                <b>時間進行チケット</b>　×{weekTicketsOf(s.progress)}
                <div class="g-muted">「次の週へ」1回に{WEEK_TICKET_COST}枚。毎日{WEEK_TICKET_DAILY}枚もらえて、{WEEK_TICKET_MAX}枚まで持てます</div>
              </div>
            </div>
            <div class="g-item-row">
              <PhotoCoinIcon size={52} />
              <div>
                <b>写真コイン</b>　×{photoCoinsOf(s.progress)}
                <div class="g-muted">写真から誕生1回に{PHOTO_COIN_COST}枚。毎日{PHOTO_COIN_DAILY}枚もらえて、{PHOTO_COIN_MAX}枚まで持てます</div>
              </div>
            </div>
          </div>
          {amuletsKnown(s.progress) && (
          <div class="g-panel" style={{ flex: 1 }}>
            <h3>能力アップお守り</h3>
            {AMULET_GRADES.map((g) => (
              <div key={g} class="g-item-row" style={{ opacity: stock[g] > 0 ? 1 : 0.5 }}>
                <AmuletIcon grade={g} size={44} />
                <div>
                  <b>{AMULET_NAME[g]}</b>　×{stock[g]}
                  <div class="g-muted">生まれる子の潜在能力 +{Math.round(AMULET_POT_RATE[g] * 100)}%（交配・写真誕生で使う）</div>
                </div>
              </div>
            ))}
            <div class="g-muted">ライバル牧場を倒したときにもらえます</div>
          </div>
          )}
        </div>
        <div class="g-col" style={{ flex: 1 }}>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
              <h3 style={{ margin: 0 }}>戦闘グッズ（{owned.length}個）</h3>
              <span class="g-head-spacer" style={{ flex: 1 }} />
              {actives.length > 1 && (
                <>
                  <span class="g-muted">装備する個体</span>
                  <select value={active?.monsterId ?? ''} onChange={(e) => setTargetId((e.target as HTMLSelectElement).value)} style={{ height: '34px', fontFamily: 'inherit', borderRadius: '8px', fontSize: '20px' }}>
                    {actives.map((m) => (
                      <option key={m.monsterId} value={m.monsterId}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            {owned.length === 0 && <div class="g-muted">まだ持っていません。SHOP で買えます</div>}
            {CATEGORIES.map((cat) => {
              const list = kinds.filter((g) => g.category === cat);
              if (list.length === 0) return null;
              return (
                <div key={cat} style={{ marginBottom: '8px' }}>
                  <div class="g-item-cat">{cat}</div>
                  {list.map((def) =>
                    owned
                      .filter((o) => o.goodsId === def.id)
                      .map((o) => {
                        const on = !!active && o.equippedTo === active.monsterId;
                        return (
                          <div key={o.uid} class="g-item-row">
                            <GoodsIcon goodsId={o.goodsId} size={44} />
                            <div style={{ flex: 1 }}>
                              <b>{goodsById(o.goodsId)?.name}</b> <span class="g-muted">耐久 {o.durability}</span>
                              {o.equippedTo && <span class="g-good">　{nameOf(o.equippedTo)}が装備中</span>}
                              <div class="g-muted">
                                {def.description}
                                {!goodsImplemented(def) && '（効果は準備中）'}
                              </div>
                            </div>
                            {active && (
                              <button
                                type="button"
                                class={`g-btn is-small ${on ? 'is-on' : ''}`}
                                onClick={() => void props.onUpdate({ ...s, progress: equipGoods(s.progress, o.uid, on ? null : active.monsterId) }, on ? '装備を外しました' : `${active.name} に装備しました`)}
                              >
                                {on ? '外す' : `${active.name}に装備`}
                              </button>
                            )}
                          </div>
                        );
                      })
                  )}
                </div>
              );
            })}
            {!active && owned.length > 0 && <div class="g-muted">装備できるのは現役のモンスターだけです</div>}
          </div>
        </div>
      </div>
    </GameFrame>
  );
}
