import { parseNicksCsv, type NicksMatrix } from '../core/master/masterValidator.ts';
import type { SpeciesPartCompatibilityMap } from '../core/photo/photoMonsterGenerator.ts';
import type {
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

export interface AppMasters {
  species: SpeciesDef[];
  attributes: AttributeDef[];
  regions: RegionsDistrictsMaster;
  calendar: CalendarMaster;
  nicksMatrix: NicksMatrix;
  speciesDefaults: Record<string, SpeciesFaceProfile>;
  speciesLayouts: Record<string, SpeciesFaceLayout>;
  commonParts: Record<string, CommonPartDef>;
  partCompatibility: SpeciesPartCompatibilityMap;
  bodies: BodyAssetDef[];
}

let cachedPromise: Promise<AppMasters> | null = null;

export function loadAppMasters(): Promise<AppMasters> {
  if (cachedPromise) return cachedPromise;
  cachedPromise = (async () => {
    const [spJson, attrJson, regJson, calJson, nicksCsv, defJson, layJson, cpJson, compatJson, astJson] =
      await Promise.all([
        fetch('/master/species.json').then((r) => r.json()),
        fetch('/master/attributes.json').then((r) => r.json()),
        fetch('/master/regions_districts.json').then((r) => r.json()),
        fetch('/master/calendar.json').then((r) => r.json()),
        fetch('/master/imamon_nicks_balanced.csv').then((r) => r.text()),
        fetch('/master/appearance/species_defaults.json').then((r) => r.json()),
        fetch('/master/appearance/face_layouts.json').then((r) => r.json()),
        fetch('/master/appearance/common_parts.json').then((r) => r.json()),
        fetch('/master/appearance/part_compatibility.json').then((r) => r.json()),
        fetch('/master/appearance/assets.json').then((r) => r.json())
      ]);

    return {
      species: spJson.species as SpeciesDef[],
      attributes: attrJson.attributes as AttributeDef[],
      regions: regJson as RegionsDistrictsMaster,
      calendar: calJson as CalendarMaster,
      nicksMatrix: parseNicksCsv(nicksCsv),
      speciesDefaults: defJson.speciesDefaults as Record<string, SpeciesFaceProfile>,
      speciesLayouts: layJson.speciesLayouts as Record<string, SpeciesFaceLayout>,
      commonParts: cpJson.parts as Record<string, CommonPartDef>,
      partCompatibility: compatJson as SpeciesPartCompatibilityMap,
      bodies: astJson.bodies as BodyAssetDef[]
    };
  })();
  return cachedPromise;
}
