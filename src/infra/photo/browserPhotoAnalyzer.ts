import { bytesToHex, sha256Bytes } from '../../core/photo/hashUtils.ts';
import {
  analyzeRgbaPixels,
  type PhotoAnalysisResult
} from '../../core/photo/photoAnalyzerCore.ts';

const SAMPLE_MAX_DIM = 64;

async function computeSha256HexInBrowser(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const buf = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return bytesToHex(new Uint8Array(buf));
  }
  return bytesToHex(sha256Bytes(bytes));
}

async function extractDownscaledRgba(blob: Blob): Promise<{
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, SAMPLE_MAX_DIM / Math.max(1, bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('2D Canvas context unavailable for photo analysis');
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    // 元画像ピクセルを保持し続けないようCanvasを即クリア・縮小解放
    ctx.clearRect(0, 0, width, height);
    canvas.width = 0;
    canvas.height = 0;
    return { rgba: imgData.data, width, height };
  } finally {
    bitmap.close();
  }
}

/**
 * ブラウザ上で写真ファイルを解析し、SHA-256・色特徴・印象スコアのみを返して元画像バイナリを即時破棄する（正本 v0.172 §3 / ARC-007-01）。
 */
export async function analyzePhotoBlobAndDiscard(fileOrBlob: Blob): Promise<PhotoAnalysisResult> {
  const arrayBuf = await fileOrBlob.arrayBuffer();
  const rawBytes = new Uint8Array(arrayBuf);
  const byteLength = rawBytes.byteLength;
  const photoHashHex = await computeSha256HexInBrowser(rawBytes);
  // 元バイナリバッファをゼロクリアして破棄
  rawBytes.fill(0);

  const { rgba, width, height } = await extractDownscaledRgba(fileOrBlob);
  const { color, impression } = analyzeRgbaPixels(rgba, width, height);
  rgba.fill(0);

  return {
    photoHashHex,
    byteLength,
    color,
    impression
  };
}
