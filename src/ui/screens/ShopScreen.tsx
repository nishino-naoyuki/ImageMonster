import { AMULET_GRADES, AMULET_NAME, AMULET_POT_RATE, amuletStock } from '../../core/game/rival.ts';
import { AmuletIcon } from '../components/RivalUi.tsx';
import { useState } from 'preact/hooks';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { buyGoods, equipGoods } from '../../core/game/economy.ts';
import { GOODS, GOODS_DURABILITY, goodsById, goodsImplemented, type GoodsDef } from '../../core/game/goods.ts';
import { GameFrame, GoodsIcon, Modal, fmtMil } from '../components/GameUi.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { playSe } from '../sound.ts';
import { TUTORIAL_GOODS_ID, currentTutorialStep } from '../../core/game/tutorial.ts';

/** SHOP：戦闘グッズ26種を買う・現役に装備する（1体1個、大会1回で耐久1減る） */
const CATEGORIES: GoodsDef['category'][] = ['基本能力', '戦術', '防御・持久', '状態異常'];

export function ShopScreen(props: { snapshot: Snap; masters: AppMasters; onBack: () => void; onUpdate: (next: Snap, message: string) => Promise<void> }) {
  const { snapshot: s } = props;
  // チュートリアルで試しに買うグッズ（クリティカルリング）のタブを最初に開く（2026-12-20）
  const tutStep = currentTutorialStep(s.progress.tutorial)?.id;
  const tutGoods = tutStep === 'openShop' || tutStep === 'buyGoods' ? goodsById(TUTORIAL_GOODS_ID) : undefined;
  const [cat, setCat] = useState<GoodsDef['category']>(tutGoods?.category ?? '基本能力');
  const [msg, setMsg] = useState<string | null>(null);
  /** 現役が複数いるときは、装備する個体を選ぶ（DEC-20261212-50） */
  const actives = s.monsters.filter((m) => m.lifeStage === 1);
  const [targetId, setTargetId] = useState<string | null>(actives[0]?.monsterId ?? null);
  const active = actives.find((m) => m.monsterId === targetId) ?? actives[0] ?? null;
  const nameOf = (id: string) => s.monsters.find((m) => m.monsterId === id)?.name ?? '';

  const buy = async (id: string) => {
    const r = buyGoods(s, s.progress, id);
    if (!r.ok) {
      playSe('cancel');
      setMsg(r.error);
      return;
    }
    // 買えたらレジの音（2026-12-18）
    playSe('register');
    await props.onUpdate({ ...r.value.snapshot, progress: r.value.progress }, `${goodsById(id)?.name} を買いました`);
  };

  return (
    <GameFrame title="SHOP" subtitle="戦闘グッズ" snapshot={s} onBack={props.onBack}>
      <div class="g-body">
        <div class="g-col" style={{ flex: 1 }}>
          <div class="g-tabs">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" class={`g-tab ${cat === c ? 'is-active' : ''} ${tutGoods?.category === c && cat !== c ? 'is-tutorial-goods' : ''}`} onClick={() => setCat(c)}>
                {c}
              </button>
            ))}
          </div>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <div class="g-card-grid">
              {GOODS.filter((g) => g.category === cat).map((g) => (
                <div key={g.id} class={`g-card ${g.id === TUTORIAL_GOODS_ID ? 'is-tutorial-goods' : ''}`}>
                  <div class="g-goods-head">
                    <GoodsIcon goodsId={g.id} size={64} />
                    <b>{g.name}</b>
                  </div>
                  <span>{g.description}</span>
                  {!goodsImplemented(g) && <span class="g-muted">※効果はまだ準備中です</span>}
                  <span class="g-muted">耐久 {GOODS_DURABILITY} 回</span>
                  <button type="button" class="g-btn is-primary" data-se="none" disabled={s.meta.playerMil < g.price} onClick={() => void buy(g.id)}>
                    {fmtMil(g.price)} で買う
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div class="g-col" style={{ width: '340px' }}>
          <div class="g-panel is-scroll" style={{ flex: 1 }}>
            <h3>持っているグッズ</h3>
            {actives.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <span class="g-muted">装備する個体</span>
                <select value={active?.monsterId ?? ''} onChange={(e) => setTargetId((e.target as HTMLSelectElement).value)} style={{ height: '30px', fontFamily: 'inherit', borderRadius: '8px', fontSize: '20px' }}>
                  {actives.map((m) => (
                    <option key={m.monsterId} value={m.monsterId}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {/* 能力アップお守り（ライバルを倒したときだけもらえる。SHOP では売らない、docs/design/27 §5） */}
            {AMULET_GRADES.filter((g) => amuletStock(s.progress)[g] > 0).map((g) => (
              <div key={g} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 0', borderBottom: '1px solid #263d6e' }} title={`生まれる子の潜在能力 +${Math.round(AMULET_POT_RATE[g] * 100)}%（交配・写真誕生で使う）`}>
                <AmuletIcon grade={g} size={30} />
                {AMULET_NAME[g]} ×{amuletStock(s.progress)[g]} <span class="g-muted">お守り（装備しない）</span>
              </div>
            ))}
            {s.progress.goods.length === 0 && AMULET_GRADES.every((g) => amuletStock(s.progress)[g] === 0) && <div class="g-muted">まだありません</div>}
            {s.progress.goods.map((g) => {
              const def = goodsById(g.goodsId);
              const on = active && g.equippedTo === active.monsterId;
              return (
                <div key={g.uid} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', padding: '4px 0', borderBottom: '1px solid #263d6e' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <GoodsIcon goodsId={g.goodsId} size={30} />
                    {def?.name} <span class="g-muted">耐久{g.durability}</span>
                    {g.equippedTo && <span class="g-good">　{actives.length > 1 ? `${nameOf(g.equippedTo)}が装備中` : '装備中'}</span>}
                  </span>
                  {active && (
                    <button
                      type="button"
                      class={`g-btn is-small g-equip-btn ${on ? 'is-on' : ''}`}
                      onClick={() => void props.onUpdate({ ...s, progress: equipGoods(s.progress, g.uid, on ? null : active.monsterId) }, on ? '装備を外しました' : `${active.name} に装備しました`)}
                    >
                      {on ? '外す' : `${active.name}に装備`}
                    </button>
                  )}
                </div>
              );
            })}
            {!active && <div class="g-muted" style={{ marginTop: '8px' }}>装備できるのは現役のモンスターだけです</div>}
          </div>
        </div>
      </div>
      {msg && (
        <Modal title="お知らせ" onClose={() => setMsg(null)}>
          <p style={{ textAlign: 'center' }}>{msg}</p>
        </Modal>
      )}
    </GameFrame>
  );
}
