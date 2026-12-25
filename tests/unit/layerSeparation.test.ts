import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** 計算（core・app）が画面・保存先に依存しないことを守るテスト（DEC-20261224-01）。Steam／Switch 版やサーバーでの検証に、計算をそのまま使うため */
const SRC = path.resolve('src');
const filesIn = (dir: string): string[] =>
  fs.readdirSync(path.join(SRC, dir), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f.replaceAll('\\', '/')}`);
/** import・export from・import() の読み込み先。相対パスは src からの位置に直す */
function importsOf(file: string): string[] {
  const text = fs.readFileSync(path.join(SRC, file), 'utf8');
  return [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map(([, to]) => (to!.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), to!)) : to!));
}
const violations = (files: string[], bad: RegExp) => files.flatMap((f) => importsOf(f).filter((to) => bad.test(to)).map((to) => `${f} → ${to}`));

describe('層の分離', () => {
  it('core は画面・進行・保存先・画面ライブラリを読み込まない', () => {
    const files = filesIn('core');
    expect(files.length).toBeGreaterThan(30);
    expect(files.filter((f) => f.endsWith('.tsx'))).toEqual([]);
    expect(violations(files, /^(ui|app|infra|proto2d|graphics)\/|^(preact|react|three|dexie)(\/|$)/)).toEqual([]);
  });

  it('app は画面を読み込まず、保存先を読み込むのは gameSession.ts と photoBirth.ts だけ', () => {
    const files = filesIn('app');
    expect(violations(files, /^(ui|proto2d|graphics)\/|^(preact|react|three)(\/|$)/)).toEqual([]);
    const usesInfra = files.filter((f) => importsOf(f).some((to) => /^infra\/|^dexie/.test(to)));
    expect(usesInfra.sort()).toEqual(['app/gameSession.ts', 'app/photoBirth.ts']);
  });
});
