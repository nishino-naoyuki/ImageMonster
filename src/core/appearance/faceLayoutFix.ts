import type { AppearancePartCategory, MonsterAppearanceSnapshot } from '../types/appearance.ts';

/**
 * 種族の顔の置き場所（face_layouts.json の anchors）の直し（2026-12-17、オーナー指摘「サルは顔がずれている」）。
 *
 * 外見スナップショットは生まれたときの layout を持っているので、マスターを直しただけでは、すでにいるモンスター
 * （セーブデータ）の顔は動かない。描く直前にここで古い値を新しい値へ置きかえる。
 * 古い値と一致するときだけ置きかえるので、遺伝などで値がちがうものや、直したあとに生まれたものはそのまま。
 */
interface AnchorFix {
  /** 直すパーツ */
  categories: readonly AppearancePartCategory[];
  /** 古い x（この値のときだけ直す） */
  fromX: number;
  /** 新しい x */
  toX: number;
}

const ANCHOR_FIXES: Record<string, AnchorFix> = {
  // サル：目・鼻・口・耳が、ボディの顔の板（肌色）の中心より 22px 左にあった（板は x 322〜555、中心 438）。
  // 頭の上の毛（crests）と角（horns）は頭の形に合わせてあるので動かさない
  '03': { categories: ['eyes', 'noses', 'mouths', 'ears'], fromX: 416, toX: 438 }
};

/** 顔の置き場所を直したスナップショット（直すものが無ければ同じものを返す） */
export function withFaceLayoutFix(snapshot: MonsterAppearanceSnapshot): MonsterAppearanceSnapshot {
  const fix = ANCHOR_FIXES[snapshot.speciesId];
  if (!fix) return snapshot;
  const anchors = snapshot.layout.anchors;
  if (!fix.categories.some((c) => anchors[c]?.[0] === fix.fromX)) return snapshot;
  const next = { ...anchors };
  for (const c of fix.categories) {
    const a = anchors[c];
    if (a && a[0] === fix.fromX) next[c] = [fix.toX, a[1]];
  }
  return { ...snapshot, layout: { ...snapshot.layout, anchors: next } };
}
