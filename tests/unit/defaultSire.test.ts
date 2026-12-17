import { describe, expect, it } from 'vitest';
import { defaultSireKey, type SireOption } from '../../src/app/breeding.ts';

const sire = (key: string, fee: number, over: Partial<SireOption> = {}) => ({ key, fee, external: true, note: null, ...over }) as SireOption;
// 一覧は配合料の高い順（sireOptions と同じ）
const list = [sire('S', 100000), sire('A', 57000), sire('B', 30000), sire('E', 800)];

describe('交配画面で最初に選ぶ父', () => {
  it('所持金の半分以内で一番高い父を選び、所持金を使い切らせない', () => {
    expect(defaultSireKey(list, 115000)).toBe('A');
    expect(defaultSireKey(list, 60000)).toBe('B');
    expect(defaultSireKey(list, 200000)).toBe('S');
  });
  it('半分以内がいなければ払える中で一番安い父、払えなければ先頭', () => {
    expect(defaultSireKey(list, 1000)).toBe('E');
    expect(defaultSireKey(list, 100)).toBe('S');
    expect(defaultSireKey([], 1000)).toBeNull();
  });
  it('配合できる自牧場の父がいれば優先し、配合できない父は選ばない', () => {
    expect(defaultSireKey([sire('own', 0, { external: false }), ...list], 115000)).toBe('own');
    expect(defaultSireKey([sire('own', 0, { external: false, note: '次の配合まであと10日' }), ...list], 115000)).toBe('A');
  });
});
