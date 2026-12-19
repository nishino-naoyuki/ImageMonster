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

export interface FrameSet {
  def: FrameSheetDef;
  sheets: Partial<Record<FrameAction, HTMLImageElement>>;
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
  return { def, sheets };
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
