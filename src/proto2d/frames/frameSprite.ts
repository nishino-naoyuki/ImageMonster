/**
 * コマ割りアニメの素材（横一列のスプライトシート、1コマ 512×512）を読む部品。
 * 形式は docs/design/16_コマ割りアニメ素材仕様（Gemini）.md の 3 章。顔を重ねて描くのは frameAnim.ts。
 */

/**
 * 動きの名前。dodge（回避）・guard（ガード）・hurt（のけぞり）・idle（待機）は 2026-12-17 追加
 * （docs/design/25_回避・ガード・のけぞり・待機のコマ割りアニメプロンプト（コピペ用）.md）。
 * down（負けて倒れる）は 2026-12-18 追加（docs/design/27_ダウンアニメ検品報告.md）
 */
export type FrameAction = 'walk' | 'punch' | 'shoot' | 'special' | 'dodge' | 'guard' | 'hurt' | 'idle' | 'down';

export interface FrameActionDef {
  frames: number;
  durations: number[];
  loop?: boolean;
  hitFrame?: number;
  fireFrame?: number;
  /** 回避：一番よけたコマ（相手の技が通り過ぎる） */
  evadeFrame?: number;
  /** ガード：相手の攻撃が来るまで止めて待つ構えのコマ */
  holdFrame?: number;
  /** のけぞり：一番のけぞるコマ（強い攻撃ではここを長く見せる） */
  peakFrame?: number;
  /** ダウン：倒れきったコマ（結果が出るまでここで止める。2026-12-18 追加） */
  restFrame?: number;
  /**
   * 絵の大きさ・高さの合わせ [倍率, 縦ずれ px]（2026-12-17 追加）。この動きの絵が walk と大きさ・足元がずれている素材を、
   * 読み込み側で walk にそろえる：x' = centerX + (x − centerX)·倍率、y' = footY + (y + 縦ずれ − footY)·倍率。
   * face の値はそろえたあとの（walk の）座標で書く
   */
  fit?: [number, number];
  /**
   * コマごとに fit の縦ずれへ足す px（2026-12-18 追加）。浮いている種族のダウンは、はじめのコマが地面から浮いて
   * 描かれているので、のけぞりと同じ高さから地面へなめらかに下りるようにする。face の値はこれも足したあとの座標で書く
   */
  frameDy?: number[];
  /**
   * 顔パーツを描かないコマの番号（2026-12-17 追加）。ガードで腕・花びら・殻などが顔を覆うコマのように、
   * 絵の上に顔を重ねると不自然になるコマに使う
   */
  noFace?: number[];
  hand?: [number, number][];
}

export interface FrameSheetDef {
  speciesId: string;
  cell: number;
  footY: number;
  centerX: number;
  actions: Partial<Record<FrameAction, FrameActionDef>>;
  face: Partial<Record<FrameAction, [number, number, number][]>>;
}

/**
 * 属性ごとの上書き（/sprites/{dir}/{ID}/{ID}_{属性}.json、2026-12-19 追加）。
 * 2026-12-19 の描き直し素材は、炎以外の6属性がそれぞれの属性の元絵（ボディ画像）どおりに描かれ、動きも炎とちがう。
 * なので顔の位置（face）と、動きごとの fit・frameDy・noFace を属性ごとに持つ。値が null のキーは種族の JSON の値を消す。
 * このファイルが無い組（炎）は、これまでどおり種族の JSON と face_fix.json を使う
 */
export interface FrameElementDef {
  speciesId: string;
  element: string;
  actions?: Partial<Record<FrameAction, Record<string, unknown>>>;
  face: Partial<Record<FrameAction, [number, number, number][]>>;
}

export interface FrameSet {
  def: FrameSheetDef;
  sheets: Partial<Record<FrameAction, HTMLImageElement>>;
  /**
   * 属性ごとの上書きを使ったか（2026-12-19 追加）。true のときコマの絵はその属性のボディ画像が基準
   * （顔の基準点を炎のボディ画像で求めない。frameAnim.ts の loadFrameAnim）
   */
  ownArt?: boolean;
}

/** 種族の JSON に属性ごとの上書きを重ねる（def を書きかえる） */
export function applyElementDef(def: FrameSheetDef, el: FrameElementDef): void {
  for (const [action, over] of Object.entries(el.actions ?? {}) as [FrameAction, Record<string, unknown>][]) {
    const base = def.actions[action];
    if (!base || !over) continue;
    const rec = base as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(over)) {
      if (v === null) delete rec[k];
      else rec[k] = v;
    }
  }
  def.face = { ...def.face, ...el.face };
}

/** JSON を読む（無い・HTML が返ったときは null） */
async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    const text = (await res.text()).replace(/^\uFEFF/, '');
    if (!res.ok || text.trimStart().startsWith('<')) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** 属性ごとの上書き（無ければ null） */
export function loadElementDef(dir: string, speciesId: string, element: string): Promise<FrameElementDef | null> {
  return fetchJson<FrameElementDef>(`/sprites/${dir}/${speciesId}/${speciesId}_${element}.json`);
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src);
  if (cached) return cached;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`画像を読み込めません: ${src}`));
    img.src = src;
  });
  imageCache.set(src, p);
  return p;
}

/** /sprites/{dir}/{sp}/ の JSON とシートを読む。無い動きは飛ばす */
export async function loadFrameSet(dir: string, speciesId: string, element: string): Promise<FrameSet> {
  const base = `/sprites/${dir}/${speciesId}/`;
  const url = `${base}${speciesId}.json`;
  const res = await fetch(url);
  // PowerShell で書いた JSON は先頭に BOM が付くので外す
  const text = (await res.text()).replace(/^\uFEFF/, '');
  // 無いファイルを開くと Vite は index.html を返す。vite.config.ts で public を監視から外しているので、
  // 開発サーバーを起動したあとに public へ足したファイルは、起動し直すまで見えない
  if (!res.ok || text.trimStart().startsWith('<')) {
    throw new Error(
      `${url} が読めません。開発サーバーを起動したあとに素材を置いた場合は、start-dev.bat を閉じて起動し直してください。`
    );
  }
  const def = JSON.parse(text) as FrameSheetDef;
  // 属性ごとの上書き（2026-12-19 の描き直し素材）
  const elDef = await loadElementDef(dir, speciesId, element);
  if (elDef) applyElementDef(def, elDef);
  const sheets: FrameSet['sheets'] = {};
  // 動きが増えて1体7枚になったので、まとめて読む（2026-12-17）
  await Promise.all(
    (Object.keys(def.actions) as FrameAction[]).map(async (action) => {
      try {
        sheets[action] = await loadImage(`${base}${speciesId}_${element}_${action}.png`);
      } catch {
        // シートが無い動きは表示しない（呼ぶ側は従来の表示にもどす）
      }
    })
  );
  return { def, sheets, ownArt: !!elDef };
}

/** 再生時刻 t（秒）でのコマ番号。ループしない動きは最後のコマのあと hold 秒止めてから頭に戻す */
export function frameAt(def: FrameActionDef, t: number, hold = 0.5): number {
  const total = def.durations.reduce((a, b) => a + b, 0) + (def.loop ? 0 : hold);
  let v = ((t % total) + total) % total;
  let i = 0;
  while (i < def.durations.length - 1 && v >= (def.durations[i] ?? 0)) {
    v -= def.durations[i] ?? 0;
    i++;
  }
  return i;
}
