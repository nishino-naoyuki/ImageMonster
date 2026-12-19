/**
 * 全国の CPU トレーナー一人ずつの立ち絵（public/assets/trainers/{ID}.png、DEC-20261214-02）の検品。
 * - トレーナー ID（listCpuTrainers）ごとに絵があるか（作り直し待ちは PENDING_REDRAW に入れて、共通の立ち絵に戻す）
 * - PNG・384×512・RGBA（透過あり）か（ゲームでは traners/ にある 768×1024 の元画像を 384×512 に縮めて使う）
 * - ID に無い絵（名前の打ち間違いなど）が置かれていないか
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listCpuTrainers } from '../../src/core/game/cpuTrainers.ts';
import type { RegionsDistrictsMaster } from '../../src/core/types/master.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DIR = path.join(ROOT, 'public/assets/trainers');
const regions = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/master/regions_districts.json'), 'utf8')) as RegionsDistrictsMaster;

/** 作り直し待ちの ID。2026-12-17 に作り直し分の4枚を組み込み済みで、今は無し。作り直しを待つ絵があればここに ID を足す（置くまでは共通の立ち絵で出る） */
const PENDING_REDRAW = new Set<string>([]);

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngHeader(file: string): { width: number; height: number; colorType: number } | null {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(26);
    fs.readSync(fd, b, 0, 26, 0);
    if (!b.subarray(0, 8).equals(PNG_SIG) || b.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25]! };
  } finally {
    fs.closeSync(fd);
  }
}

describe('全国トレーナーの立ち絵', () => {
  const ids = listCpuTrainers(regions, 'portrait-check').map((t) => t.id);

  it('トレーナーは568人', () => {
    expect(ids.length).toBe(568);
    expect(new Set(ids).size).toBe(568);
  });

  it('作り直し待ちを除いて、全員の絵がある', () => {
    const missing = ids.filter((id) => !PENDING_REDRAW.has(id) && !fs.existsSync(path.join(DIR, `${id}.png`)));
    expect(missing).toEqual([]);
  });

  it('絵は PNG・384×512・RGBA（透過）', () => {
    const bad: string[] = [];
    for (const id of ids) {
      const file = path.join(DIR, `${id}.png`);
      if (!fs.existsSync(file)) continue;
      const h = pngHeader(file);
      if (!h || h.width !== 384 || h.height !== 512 || h.colorType !== 6) bad.push(`${id}: ${JSON.stringify(h)}`);
    }
    expect(bad).toEqual([]);
  });

  it('ID に無い絵は置かない', () => {
    // 海外のライバル3人の立ち絵（docs/design/27・29）も置いてよい
    const known = new Set([...ids.map((id) => `${id}.png`), 'rival_r08.png', 'rival_r09.png', 'rival_r10.png']);
    const extra = fs.readdirSync(DIR).filter((f) => f !== '.gitkeep' && !known.has(f));
    expect(extra).toEqual([]);
  });
});
