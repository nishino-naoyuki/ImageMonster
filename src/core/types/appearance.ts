export type AppearancePartCategory =
  | 'eyes'
  | 'noses'
  | 'mouths'
  | 'ears'
  | 'horns'
  | 'crests';

export type AppearanceElementId =
  | 'fire'
  | 'water'
  | 'grass'
  | 'lightning'
  | 'earth'
  | 'light'
  | 'dark';

export type PartLayoutMode = 'auto' | 'single' | 'pair';

export interface PartPlacement {
  id: string;
  x: number;
  y: number;
  w: number;
  a: number;
  gap: number;
  layout: PartLayoutMode;
}

export type SpeciesFaceProfile = Record<AppearancePartCategory, PartPlacement>;

export interface PartRangeSpec {
  w: [number, number];
  a: [number, number];
  gap: [number, number];
  x: [number, number];
  y: [number, number];
}

export interface SpeciesFaceLayout {
  faceWidth: number;
  anchors: Record<AppearancePartCategory, [number, number]>;
  ranges: Record<AppearancePartCategory, PartRangeSpec>;
  status?: string;
}

export interface CommonPartDef {
  id: string;
  name: string;
  category: AppearancePartCategory;
  file: string;
  layout: 'pair' | 'single';
  bounds: [number, number, number, number];
  halves: [number, number, number, number][];
}

export interface BodyAssetDef {
  speciesId: string;
  element: AppearanceElementId;
  elementName: string;
  file: string;
  canvas: [number, number];
  sourceCrop: [number, number, number, number];
  destinationRect: [number, number, number, number];
}

/** 個体の相対遺伝情報（種族標準からの相対値） */
export interface PartRelativeGene {
  id: string;
  layout: PartLayoutMode;
  wRatio: number;
  xDelta: number;
  yDelta: number;
  aDelta: number;
  gapRatio: number | null;
  gapDelta: number;
  present: boolean;
}

export type AppearanceGeneticData = Record<AppearancePartCategory, PartRelativeGene>;

/** 個体の確定描画情報（標準改訂で既存個体が変化しないよう独立保持） */
export interface MonsterAppearanceSnapshot {
  appearanceVersion: number;
  speciesId: string;
  element: AppearanceElementId;
  profile: SpeciesFaceProfile;
  baseline: SpeciesFaceProfile;
  layout: SpeciesFaceLayout;
  genes: AppearanceGeneticData;
}
