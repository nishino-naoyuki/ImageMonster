import { useState } from 'preact/hooks';
import type { RegionsDistrictsMaster } from '../../core/types/master.ts';

export function NewGameScreen(props: {
  regionsMaster: RegionsDistrictsMaster;
  onCancel: () => void;
  onCreate: (params: {
    slotName: string;
    centerName: string;
    areaId: string;
    districtName: string;
  }) => void;
}) {
  const { regionsMaster, onCancel, onCreate } = props;
  const [regionId, setRegionId] = useState(
    regionsMaster.regions[1]?.id ?? regionsMaster.regions[0]!.id
  );
  const currentRegion =
    regionsMaster.regions.find((r) => r.id === regionId) ?? regionsMaster.regions[0]!;
  const [areaId, setAreaId] = useState(currentRegion.districts[0]!.id);
  const [centerName, setCenterName] = useState('イマモントレセン');
  const [slotName, setSlotName] = useState('マイ箱庭');

  const selectedDistrict =
    currentRegion.districts.find((d) => d.id === areaId) ?? currentRegion.districts[0]!;

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    onCreate({
      slotName: slotName.trim() || 'マイ箱庭',
      centerName: centerName.trim() || 'イマモントレセン',
      areaId: selectedDistrict.id,
      districtName: selectedDistrict.name
    });
  };

  return (
    <form class="landscape-grid is-equal" onSubmit={handleSubmit}>
      <section class="pop-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flex: 'none'
          }}
        >
          <h2 style={{ fontSize: '1.05rem', whiteSpace: 'nowrap' }}>新しい箱庭の拠点設定</h2>
          <button type="button" class="pop-btn is-sm" onClick={onCancel}>
            ← 戻る
          </button>
        </div>

        <div class="panel-scroll">
          <div class="pop-field">
            <label for="new-slot-name">セーブスロット名</label>
            <input
              id="new-slot-name"
              name="slot_name"
              type="text"
              class="pop-input"
              value={slotName}
              maxLength={32}
              required
              onInput={(e) => setSlotName((e.currentTarget as HTMLInputElement).value)}
            />
          </div>

          <div class="pop-field">
            <label for="new-center-name">トレーニングセンター名</label>
            <input
              id="new-center-name"
              name="center_name"
              type="text"
              class="pop-input"
              value={centerName}
              maxLength={32}
              required
              onInput={(e) => setCenterName((e.currentTarget as HTMLInputElement).value)}
            />
          </div>

          <div class="pop-field" style={{ marginBlockEnd: 0 }}>
            <label for="new-region-select">所属地域（国内7地域）</label>
            <select
              id="new-region-select"
              name="region_id"
              class="pop-input"
              value={currentRegion.id}
              onChange={(e) => {
                const nextR = (e.currentTarget as HTMLSelectElement).value;
                setRegionId(nextR);
                const regObj = regionsMaster.regions.find((r) => r.id === nextR);
                if (regObj?.districts[0]) {
                  setAreaId(regObj.districts[0].id);
                }
              }}
            >
              {regionsMaster.regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}（{r.districts.length}地区 ／ 所属 {r.baselineActivePop}体）
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          class="pop-subbox"
          style={{
            flex: 'none',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--ink-muted)' }}>
              選択中の所属地区
            </div>
            <div style={{ fontSize: '0.94rem', fontWeight: 900, whiteSpace: 'nowrap' }}>
              {currentRegion.name} ／ {selectedDistrict.name}
            </div>
            <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0e7490' }}>
              所属モンスター {selectedDistrict.baselineActivePop}体
            </div>
          </div>

          <button type="submit" class="pop-btn is-orange is-lg">
            🚀 この地区で始める
          </button>
        </div>
      </section>

      <section class="pop-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.4rem',
            flex: 'none'
          }}
        >
          <h3 style={{ fontSize: '1.02rem', whiteSpace: 'nowrap' }}>
            {currentRegion.name}の所属地区（{currentRegion.districts.length}地区）
          </h3>
          <span class="hud-pill is-sky">地域合計 {currentRegion.baselineActivePop}体</span>
        </div>

        <div class="panel-scroll">
          <div class="district-grid">
            {currentRegion.districts.map((d) => {
              const isSelected = d.id === selectedDistrict.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  class="district-btn"
                  aria-pressed={isSelected}
                  onClick={() => setAreaId(d.id)}
                >
                  <span class="district-btn-name">{d.name}</span>
                  <span class="district-btn-pop">所属モンスター {d.baselineActivePop}体</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </form>
  );
}
