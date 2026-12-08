import type {
  AttributeDef,
  CalendarMaster,
  NicksRelation,
  RegionsDistrictsMaster,
  SpeciesDef
} from '../types/master.ts';
import type {
  AppearancePartCategory,
  BodyAssetDef,
  CommonPartDef,
  SpeciesFaceLayout,
  SpeciesFaceProfile
} from '../types/appearance.ts';

export interface NicksMatrix {
  lineages: string[];
  relations: Record<string, Record<string, NicksRelation>>;
}

export function parseNicksCsv(csvText: string): NicksMatrix {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) throw new Error('Nicks CSV is empty');
  const header = lines[0]!.split(',');
  const lineages = header.slice(1);
  const mapCell = (v: string): NicksRelation => {
    if (v === '同系統') return 'same';
    if (v === '正') return 'positive';
    if (v === '逆') return 'negative';
    if (v === 'なし') return 'none';
    throw new Error(`Unknown nicks cell value: ${v}`);
  };
  const relations: Record<string, Record<string, NicksRelation>> = {};
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]!.split(',');
    const rowName = cols[0]!;
    const rowMap: Record<string, NicksRelation> = {};
    for (let j = 0; j < lineages.length; j++) {
      rowMap[lineages[j]!] = mapCell(cols[j + 1]!);
    }
    relations[rowName] = rowMap;
  }
  return { lineages, relations };
}

export function validateNicksMatrix(matrix: NicksMatrix): string[] {
  const errors: string[] = [];
  if (matrix.lineages.length !== 25) {
    errors.push(`Expected 25 lineages, got ${matrix.lineages.length}`);
  }
  for (const a of matrix.lineages) {
    const row = matrix.relations[a];
    if (!row) {
      errors.push(`Missing row: ${a}`);
      continue;
    }
    let pos = 0;
    let neg = 0;
    let none = 0;
    let same = 0;
    for (const b of matrix.lineages) {
      const ab = row[b];
      const ba = matrix.relations[b]?.[a];
      if (ab !== ba) errors.push(`Asymmetry between ${a} and ${b}: ${ab} vs ${ba}`);
      if (a === b && ab !== 'same') errors.push(`Diagonal ${a} is not same`);
      if (ab === 'positive') pos++;
      else if (ab === 'negative') neg++;
      else if (ab === 'none') none++;
      else if (ab === 'same') same++;
    }
    if (pos !== 6 || neg !== 10 || none !== 8 || same !== 1) {
      errors.push(`${a}: expected 6/10/8/1, got ${pos}/${neg}/${none}/${same}`);
    }
  }
  return errors;
}

export function validateCoreMasters(params: {
  species: SpeciesDef[];
  attributes: AttributeDef[];
  regions: RegionsDistrictsMaster;
  calendar: CalendarMaster;
}): string[] {
  const errors: string[] = [];
  if (params.species.length !== 25) errors.push(`Expected 25 species, got ${params.species.length}`);
  for (const s of params.species) {
    const sum = s.tendency.reduce((a, b) => a + b, 0);
    if (sum !== 24) errors.push(`Species ${s.id} tendency sum=${sum} (expected 24)`);
  }
  if (params.attributes.length !== 8) errors.push(`Expected 8 attributes, got ${params.attributes.length}`);
  const totalDistricts = params.regions.regions.reduce((s, r) => s + r.districts.length, 0);
  const totalPop = params.regions.regions.reduce((s, r) => s + r.baselineActivePop, 0);
  if (params.regions.regions.length !== 7) errors.push(`Expected 7 regions, got ${params.regions.regions.length}`);
  if (totalDistricts !== 47) errors.push(`Expected 47 districts, got ${totalDistricts}`);
  if (totalPop !== params.regions.domesticBaselineActivePopulation) {
    errors.push(`Region pop sum=${totalPop} != baseline=${params.regions.domesticBaselineActivePopulation}`);
  }
  for (const r of params.regions.regions) {
    const distPopSum = r.districts.reduce((s, d) => s + d.baselineActivePop, 0);
    if (distPopSum !== r.baselineActivePop) {
      errors.push(`Region ${r.id} districts pop sum=${distPopSum} != region=${r.baselineActivePop}`);
    }
  }
  const weekSum = params.calendar.monthWeeks.reduce((a, b) => a + b, 0);
  if (weekSum !== 50 || params.calendar.daysPerYear !== 350) {
    errors.push(`Invalid calendar: weeks=${weekSum}, days=${params.calendar.daysPerYear}`);
  }
  return errors;
}

export function validateAppearanceMasters(params: {
  speciesDefaults: Record<string, SpeciesFaceProfile>;
  speciesLayouts: Record<string, SpeciesFaceLayout>;
  commonParts: Record<string, CommonPartDef>;
  bodies: BodyAssetDef[];
  hasAttributeOverrides?: boolean;
}): string[] {
  const errors: string[] = [];
  if (params.hasAttributeOverrides) errors.push('attributeOverrides is forbidden');
  const cats: AppearancePartCategory[] = ['eyes', 'noses', 'mouths', 'ears', 'horns', 'crests'];
  const fields: ('w' | 'x' | 'y' | 'a' | 'gap')[] = ['w', 'x', 'y', 'a', 'gap'];
  for (let i = 0; i < 25; i++) {
    const id = String(i).padStart(2, '0');
    const d = params.speciesDefaults[id];
    const l = params.speciesLayouts[id];
    if (!d || !l) {
      errors.push(`Missing appearance species ${id}`);
      continue;
    }
    for (const k of cats) {
      const p = d[k];
      const r = l.ranges[k];
      if (p.id !== 'none' && !params.commonParts[p.id]) {
        errors.push(`Unknown part ${p.id} in ${id}.${k}`);
      }
      for (const f of fields) {
        if (p[f] < r[f][0] || p[f] > r[f][1]) {
          errors.push(`Out of range ${id}.${k}.${f}=${p[f]}`);
        }
      }
    }
    const bodyCount = params.bodies.filter((b) => b.speciesId === id).length;
    if (bodyCount !== 7) errors.push(`Species ${id} bodyCount=${bodyCount} (expected 7)`);
  }
  return errors;
}
