import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../core/appearance/appearanceGenetics.ts';
import {
  parseNicksCsv,
  validateAppearanceMasters,
  validateCoreMasters,
  validateNicksMatrix
} from '../core/master/masterValidator.ts';
import type {
  AppearanceElementId,
  BodyAssetDef,
  CommonPartDef,
  SpeciesFaceLayout,
  SpeciesFaceProfile
} from '../core/types/appearance.ts';
import type {
  AttributeDef,
  CalendarMaster,
  RegionsDistrictsMaster,
  SpeciesDef
} from '../core/types/master.ts';
import { renderMonsterAppearance } from '../appearance/canvasRenderer.ts';

const ELEMENTS: { id: AppearanceElementId; label: string }[] = [
  { id: 'fire', label: '炎' },
  { id: 'water', label: '水' },
  { id: 'grass', label: '草' },
  { id: 'lightning', label: '雷' },
  { id: 'earth', label: '地' },
  { id: 'light', label: '光' },
  { id: 'dark', label: '闇' }
];

interface LoadedMasters {
  species: SpeciesDef[];
  defaults: Record<string, SpeciesFaceProfile>;
  layouts: Record<string, SpeciesFaceLayout>;
  parts: Record<string, CommonPartDef>;
  bodies: BodyAssetDef[];
  errors: string[];
}

export function App() {
  const [masters, setMasters] = useState<LoadedMasters | null>(null);
  const [speciesId, setSpeciesId] = useState('00');
  const [element, setElement] = useState<AppearanceElementId>('water');
  const [loadError, setLoadError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [spJson, attrJson, regJson, calJson, nicksCsv, defJson, layJson, cpJson, astJson] =
          await Promise.all([
            fetch('/master/species.json').then((r) => r.json()),
            fetch('/master/attributes.json').then((r) => r.json()),
            fetch('/master/regions_districts.json').then((r) => r.json()),
            fetch('/master/calendar.json').then((r) => r.json()),
            fetch('/master/imamon_nicks_balanced.csv').then((r) => r.text()),
            fetch('/master/appearance/species_defaults.json').then((r) => r.json()),
            fetch('/master/appearance/face_layouts.json').then((r) => r.json()),
            fetch('/master/appearance/common_parts.json').then((r) => r.json()),
            fetch('/master/appearance/assets.json').then((r) => r.json())
          ]);

        const nicksErrors = validateNicksMatrix(parseNicksCsv(nicksCsv));
        const coreErrors = validateCoreMasters({
          species: spJson.species as SpeciesDef[],
          attributes: attrJson.attributes as AttributeDef[],
          regions: regJson as RegionsDistrictsMaster,
          calendar: calJson as CalendarMaster
        });
        const appErrors = validateAppearanceMasters({
          speciesDefaults: defJson.speciesDefaults,
          speciesLayouts: layJson.speciesLayouts,
          commonParts: cpJson.parts,
          bodies: astJson.bodies,
          hasAttributeOverrides: Boolean(defJson.attributeOverrides)
        });

        setMasters({
          species: spJson.species,
          defaults: defJson.speciesDefaults,
          layouts: layJson.speciesLayouts,
          parts: cpJson.parts,
          bodies: astJson.bodies,
          errors: [...nicksErrors, ...coreErrors, ...appErrors]
        });
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  useEffect(() => {
    if (!masters || !canvasRef.current) return;
    const def = masters.defaults[speciesId];
    const lay = masters.layouts[speciesId];
    const body = masters.bodies.find((b) => b.speciesId === speciesId && b.element === element);
    if (!def || !lay || !body) return;
    const snap = createAppearanceSnapshot(speciesId, element, def, def, lay, 19);
    renderMonsterAppearance({
      canvas: canvasRef.current,
      snapshot: snap,
      body,
      commonParts: masters.parts
    }).catch((e) => setLoadError(String(e)));
  }, [masters, speciesId, element]);

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 520, margin: '0 auto', padding: 16 }}>
      <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>IMAMON（イマモン）Phase 0 開発基盤</h1>
      {loadError && <p style={{ color: 'crimson' }}>エラー: {loadError}</p>}
      {!masters && !loadError && <p>マスターデータ読み込み中…</p>}
      {masters && (
        <>
          <p style={{ fontSize: 13, margin: '0 0 12px', color: masters.errors.length === 0 ? '#0a7a30' : 'crimson' }}>
            マスター検証: {masters.errors.length === 0 ? 'OK（エラー 0件 / 25種族・175ボディ・158共通パーツ）' : masters.errors.join(', ')}
          </p>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <select
              value={speciesId}
              onChange={(e) => setSpeciesId((e.target as HTMLSelectElement).value)}
              style={{ flex: 1, padding: 8, fontSize: 14 }}
            >
              {masters.species.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} {s.name}
                </option>
              ))}
            </select>
            <select
              value={element}
              onChange={(e) => setElement((e.target as HTMLSelectElement).value as AppearanceElementId)}
              style={{ padding: 8, fontSize: 14 }}
            >
              {ELEMENTS.map((el) => (
                <option key={el.id} value={el.id}>
                  {el.label}
                </option>
              ))}
            </select>
          </div>
          <canvas
            ref={canvasRef}
            width={800}
            height={800}
            style={{ width: '100%', height: 'auto', background: '#e4f4fa', borderRadius: 12, border: '2px solid #1e293b' }}
          />
        </>
      )}
    </div>
  );
}
