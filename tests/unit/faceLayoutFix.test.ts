/**
 * 顔の置き場所の直し（2026-12-17、サルの顔のずれ）のテスト。
 * マスター（face_layouts.json）を直したうえで、古い値を持つセーブのモンスターも描く直前に直すこと。
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { withFaceLayoutFix } from '../../src/core/appearance/faceLayoutFix.ts';
import type { MonsterAppearanceSnapshot, SpeciesFaceLayout } from '../../src/core/types/appearance.ts';

const layouts = JSON.parse(
  fs.readFileSync(fileURLToPath(new URL('../../public/master/appearance/face_layouts.json', import.meta.url)), 'utf8').replace(/^﻿/, '')
).speciesLayouts as Record<string, SpeciesFaceLayout>;

function snap(speciesId: string, layout: SpeciesFaceLayout): MonsterAppearanceSnapshot {
  return { speciesId, layout } as unknown as MonsterAppearanceSnapshot;
}

describe('顔の置き場所の直し', () => {
  it('マスターのサルは、目・鼻・口・耳を顔の板の中心（x=438）に置く。頭の上の毛・角は動かさない', () => {
    const a = layouts['03']!.anchors;
    for (const c of ['eyes', 'noses', 'mouths', 'ears'] as const) expect(a[c][0], c).toBe(438);
    expect(a.crests[0]).toBe(416);
    expect(a.horns[0]).toBe(416);
  });

  it('古い値（x=416）を持つサルは描く直前に直し、元のスナップショットは変えない', () => {
    const old = structuredClone(layouts['03']!);
    for (const c of ['eyes', 'noses', 'mouths', 'ears'] as const) old.anchors[c] = [416, old.anchors[c][1]];
    const s = snap('03', old);
    const fixed = withFaceLayoutFix(s);
    expect(fixed.layout.anchors.eyes).toEqual([438, old.anchors.eyes[1]]);
    expect(fixed.layout.anchors.ears).toEqual([438, old.anchors.ears[1]]);
    expect(fixed.layout.anchors.crests).toEqual(old.anchors.crests);
    expect(s.layout.anchors.eyes[0]).toBe(416);
  });

  it('直したあとの値や、ほかの種族はそのまま', () => {
    const s = snap('03', layouts['03']!);
    expect(withFaceLayoutFix(s)).toBe(s);
    const other = snap('00', layouts['00']!);
    expect(withFaceLayoutFix(other)).toBe(other);
  });
});
