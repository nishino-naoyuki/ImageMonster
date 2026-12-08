export type NicksRelation = 'same' | 'positive' | 'negative' | 'none';

export interface SpeciesDef {
  id: string;
  numId: number;
  name: string;
  isRare: boolean;
  cuteness: number;
  /** [生命力, 筋力, 知力, 頑丈さ, 精神力, 素早さ, 器用さ, 持久力] */
  tendency: [number, number, number, number, number, number, number, number];
}

export interface AttributeDef {
  id: string;
  numId: number;
  name: string;
  strongAgainst: string[];
}

export interface DistrictDef {
  id: string;
  name: string;
  baselineActivePop: number;
}

export interface RegionDef {
  id: string;
  name: string;
  baselineActivePop: number;
  districts: DistrictDef[];
}

export interface RegionsDistrictsMaster {
  ruleVersion: string;
  domesticBaselineActivePopulation: number;
  overseasCountryCount: number;
  overseasPerCountryActivePopulation: number;
  regions: RegionDef[];
}

export interface CalendarMaster {
  ruleVersion: string;
  weeksPerYear: number;
  daysPerWeek: number;
  daysPerYear: number;
  monthWeeks: number[];
  worldCupWeek: number;
  worldCupIntervalYears: number;
  eventsByWeek: Record<string, string>;
}
