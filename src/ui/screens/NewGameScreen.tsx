import { useState } from 'preact/hooks';
import { canDecideNewGame, findDistrict, type NewGameInput } from '../../app/gameSession.ts';
import type { RegionDef, RegionsDistrictsMaster } from '../../core/types/master.ts';
import { S02B_REGION_SPOTS, S02C_REGION_MAPS } from '../layout/s02MapLayout.ts';
import '../styles/s02.css';

/**
 * S02 新規箱庭作成（2026-12-11 作り直し）。
 * - S02-A プレイヤー情報（プレイヤー名・施設名のみ）。2026-12-09 承認デザイン。
 * - S02-B 全国マップで地域を選ぶ → S02-C 地域マップで地区を選ぶ（DEC-20261211-07。プルダウンは不採用 DEC-09）。
 * - 「これで決定！」は名前・施設名・地区がそろったときだけ有効。タブ・地図を行き来しても入力は保持する。
 *
 * 【暫定】背景は画面イメージ（S02-A・S02-B・S02-C）をそのまま使い、ロゴ・タブ・パネル・入力欄・ボタンは
 * 実際に操作できる UI を同じ位置に重ねて表示している。文字の入っていない地図・背景の素材ができたら差し替える。
 */

const LOGO_URL = '/assets/logo_hud.png';
/** 【暫定】入力文字数の上限。仕様は未決のため、HUD に収まる長さで仮に設定（確認事項） */
export const NAME_MAX_LENGTH = 20;

type Tab = 'player' | 'base';
type BaseStep = 'nation' | 'region';

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function px(r: Rect) {
  return { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` };
}

/*
 * 画面イメージごとに、焼き込まれた部品を覆う位置（目視計測）。
 * decide は「これで決定！」の台座（ヒント文＋ボタン）の範囲。画像に焼き込まれたボタン・集中線・影まで
 * まとめて隠すため、ボタン本体より一回り大きく取っている（2026-12-12）。
 */
const LAYOUT = {
  player: {
    image: '/assets/s02/s02a_base.jpg',
    logo: { left: 8, top: 2, width: 232, height: 86 },
    tabs: { left: 220, top: 6, width: 1050, height: 74 },
    back: { left: 16, top: 612, width: 302, height: 84 },
    decide: { left: 768, top: 546, width: 504, height: 166 }
  },
  nation: {
    image: '/assets/s02/s02b_base.jpg',
    logo: { left: 6, top: 2, width: 212, height: 82 },
    tabs: { left: 210, top: 2, width: 842, height: 76 },
    back: { left: 14, top: 634, width: 198, height: 76 },
    decide: { left: 808, top: 560, width: 464, height: 152 }
  },
  region: {
    image: '',
    logo: { left: 50, top: 4, width: 250, height: 70 },
    tabs: { left: 370, top: 4, width: 706, height: 68 },
    back: { left: 8, top: 618, width: 396, height: 94 },
    decide: { left: 836, top: 560, width: 436, height: 152 }
  }
} as const;

function Logo(props: { rect: Rect }) {
  return (
    <div class="s02-logo-plate" style={px(props.rect)}>
      <img src={LOGO_URL} alt="IMAMON" />
    </div>
  );
}

function Tabs(props: { rect: Rect; tab: Tab; onTab: (t: Tab) => void }) {
  const { rect, tab, onTab } = props;
  return (
    <div class="s02-tabs" style={px(rect)} role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'player'}
        class={`s02-tab ${tab === 'player' ? 'is-active' : ''}`}
        onClick={() => onTab('player')}
      >
        <span class="s02-tab-num">01</span>プレイヤー情報
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'base'}
        class={`s02-tab ${tab === 'base' ? 'is-active' : ''}`}
        onClick={() => onTab('base')}
      >
        <span class="s02-tab-num">02</span>活動拠点選択
      </button>
    </div>
  );
}

function BackButton(props: { rect: Rect; label: string; onClick: () => void }) {
  return (
    <button type="button" class="s02-btn-back" style={px(props.rect)} onClick={props.onClick}>
      <span aria-hidden="true">◀</span> {props.label}
    </button>
  );
}

function DecideButton(props: { rect: Rect; enabled: boolean; busy: boolean; onClick: () => void; hint: string }) {
  const { rect, enabled, busy, onClick, hint } = props;
  return (
    <div class={`s02-decide-dock ${enabled ? 'is-ready' : ''}`} style={px(rect)}>
      <div class="s02-decide-status" aria-live="polite">
        {enabled ? '準備OK！ 箱庭をつくれます' : hint}
      </div>
      <button
        type="button"
        class="s02-btn-decide"
        disabled={!enabled || busy}
        title={enabled ? '' : hint}
        onClick={onClick}
      >
        {busy ? 'つくっています…' : 'これで決定！'}
        <span class="s02-btn-decide-arrow" aria-hidden="true">
          ▶
        </span>
      </button>
    </div>
  );
}

export function NewGameScreen(props: {
  regions: RegionsDistrictsMaster;
  onBackToTitle: () => void;
  onDecide: (input: NewGameInput) => Promise<void>;
}) {
  const { regions, onBackToTitle, onDecide } = props;
  const [tab, setTab] = useState<Tab>('player');
  const [step, setStep] = useState<BaseStep>('nation');
  const [playerName, setPlayerName] = useState('');
  const [centerName, setCenterName] = useState('');
  const [regionId, setRegionId] = useState<string | null>(null);
  const [districtId, setDistrictId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const input = { playerName, centerName, districtId: districtId ?? '' };
  const canDecide = canDecideNewGame(regions, input);
  const chosen = districtId ? findDistrict(regions, districtId) : null;
  const missing = [
    !playerName.trim() && 'プレイヤー名',
    !centerName.trim() && '施設名',
    !chosen && '活動拠点（地区）'
  ].filter(Boolean);
  const decideHint = missing.length ? `${missing.join('・')}を決めてください` : '';

  const decide = async () => {
    if (!canDecide || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDecide({ playerName: playerName.trim(), centerName: centerName.trim(), districtId: districtId! });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const openRegion = (id: string) => {
    setRegionId(id);
    setStep('region');
  };

  const view: 'player' | 'nation' | 'region' = tab === 'player' ? 'player' : step;
  const L = LAYOUT[view];
  const region: RegionDef | undefined =
    view === 'region' ? regions.regions.find((r) => r.id === regionId) : undefined;
  const bgImage = view === 'region' && region ? S02C_REGION_MAPS[region.id]?.image ?? '' : L.image;

  return (
    <div class="s02-root">
      <img class="s02-bg" src={bgImage} alt="" aria-hidden="true" />

      {view === 'player' && (
        <div class="s02a-fields">
          <label class="s02a-field" style={px({ left: 110, top: 318, width: 472, height: 64 })}>
            <span class="sr-only">プレイヤー名</span>
            <input
              type="text"
              value={playerName}
              maxLength={NAME_MAX_LENGTH}
              placeholder="プレイヤー名を入力してください"
              onInput={(e) => setPlayerName((e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label class="s02a-field" style={px({ left: 110, top: 436, width: 472, height: 64 })}>
            <span class="sr-only">施設名</span>
            <input
              type="text"
              value={centerName}
              maxLength={NAME_MAX_LENGTH}
              placeholder="育成施設の名前を入力してください"
              onInput={(e) => setCenterName((e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          {chosen && (
            <div class="s02a-chosen">
              活動拠点：{chosen.region.name}／<strong>{chosen.district.name}</strong>
            </div>
          )}
        </div>
      )}

      {view === 'nation' && (
        <>
          {regions.regions.map((r) => {
            const spot = S02B_REGION_SPOTS[r.id];
            if (!spot) return null;
            const isChosen = chosen?.region.id === r.id;
            return (
              <button
                key={r.id}
                type="button"
                class={`s02b-island ${isChosen ? 'is-chosen' : ''}`}
                style={{
                  left: `${spot.hit.cx - spot.hit.rx}px`,
                  top: `${spot.hit.cy - spot.hit.ry}px`,
                  width: `${spot.hit.rx * 2}px`,
                  height: `${spot.hit.ry * 2}px`
                }}
                aria-label={`${r.name}の地区を選ぶ`}
                onClick={() => openRegion(r.id)}
              />
            );
          })}
          <aside class="s02b-panel">
            <div class="s02-ribbon">活動拠点の地域を<br />選んでください</div>
            <p class="s02b-lead">モンスターの育成拠点となる地域を選択します。</p>
            <ul class="s02b-region-list">
              {regions.regions.map((r) => {
                const spot = S02B_REGION_SPOTS[r.id];
                const isChosen = chosen?.region.id === r.id;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      class={`s02b-region-btn ${isChosen ? 'is-chosen' : ''}`}
                      onClick={() => openRegion(r.id)}
                    >
                      <span class="s02b-region-icon" style={{ background: spot?.color ?? '#2f6fd6' }}>
                        {spot?.icon ?? '●'}
                      </span>
                      {r.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
          <div class="s02b-info">
            {chosen ? (
              <>
                <div class="s02b-info-title">選択中の活動拠点</div>
                <div class="s02b-info-main">
                  {chosen.region.name}
                  <span class="s02b-info-sep">／</span>
                  <strong>{chosen.district.name}</strong>
                </div>
                <div class="s02b-info-sub">所属モンスター {chosen.district.baselineActivePop.toLocaleString()} 体</div>
              </>
            ) : (
              <>
                <div class="s02b-info-title">活動拠点はまだ決まっていません</div>
                <div class="s02b-info-sub">地図の島か、左の一覧から地域を選ぶと、その地域の地区を選べます。</div>
              </>
            )}
          </div>
        </>
      )}

      {view === 'region' && region && (
        <>
          {region.districts.map((d) => {
            const spot = S02C_REGION_MAPS[region.id]?.districts[d.id];
            if (!spot) return null;
            const selected = districtId === d.id;
            return (
              <button
                key={d.id}
                type="button"
                class={`s02c-spot ${selected ? 'is-selected' : ''}`}
                style={{ left: `${spot.x}px`, top: `${spot.y}px` }}
                aria-pressed={selected}
                onClick={() => setDistrictId(d.id)}
              >
                {selected && <span class="s02c-flag" aria-hidden="true">🚩</span>}
                <span class="s02c-spot-label">{d.name}</span>
              </button>
            );
          })}
          <aside class="s02c-panel">
            <h2 class="s02c-title">
              <span class="s02c-pin" aria-hidden="true">📍</span>
              {region.name}
            </h2>
            <ul class={`s02c-list ${region.districts.length > 7 ? 'is-dense' : ''}`}>
              {region.districts.map((d) => {
                const selected = districtId === d.id;
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      class={`s02c-row ${selected ? 'is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setDistrictId(d.id)}
                    >
                      <span class="s02c-row-name">{d.name}</span>
                      <span class="s02c-row-pop">{d.baselineActivePop.toLocaleString()}体</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        </>
      )}

      <Logo rect={L.logo} />
      <Tabs rect={L.tabs} tab={tab} onTab={setTab} />

      {view === 'player' && <BackButton rect={L.back} label="タイトルへ戻る" onClick={onBackToTitle} />}
      {view === 'nation' && <BackButton rect={L.back} label="もどる" onClick={() => setTab('player')} />}
      {view === 'region' && (
        <BackButton rect={L.back} label="全国マップへ戻る" onClick={() => setStep('nation')} />
      )}
      <DecideButton rect={L.decide} enabled={canDecide} busy={busy} onClick={() => void decide()} hint={decideHint} />

      {error && <div class="s02-error" role="alert">{error}</div>}
    </div>
  );
}
