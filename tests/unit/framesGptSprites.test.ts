/**
 * コマ割りアニメ素材（public/sprites/frames_gpt/）の網羅テスト（2026-12-17 追加）。
 * - 25種族×7属性×7つの動き（歩き・パンチ・必殺技に、回避・ガード・のけぞり・待機を足したもの）の PNG がそろっているか
 * - PNG が RGBA で、1コマの大きさが歩きと同じ（512×512）で、コマ数が JSON どおりか
 * - {ID}.json が読めて、新しい4つの動きの定義（コマ数・時間・顔の位置）がそろっているか
 * - 仕様に無いファイル（名前の打ち間違いなど）が置かれていないか
 * - コマの選び方（pickFrame）：待機・回避・ガード・のけぞりを選び、素材が無ければ歩きの1コマ目にもどすか
 * - 顔を描かないコマ（noFace）と、顔の傾き・位置の直し（2026-12-17 オーナー指摘の修正。検品報告 26 の 8 章）
 * - ダウン（down、2026-12-18 追加）：175本そろっているか、JSON の定義、負けたときのコマの選び方（検品報告 27）
 *
 * 素材は git に入っていない（OneDrive で管理、約480MB＋新しい700本）ので、フォルダが無い環境では素材の検査を飛ばす。
 * 仕様：docs/design/25_回避・ガード・のけぞり・待機のコマ割りアニメプロンプト（コピペ用）.md、検品の結果：docs/design/26_回避ガードのけぞり待機アニメ検品報告.md
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DOWN_SKIP, dodgeLead, NEW_ACTION_SKIP, pickFrame, showsFace, type FrameAnim } from '../../src/proto2d/frames/frameAnim.ts';
import type { FrameAction, FrameElementDef, FrameSheetDef } from '../../src/proto2d/frames/frameSprite.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DIR = path.join(ROOT, 'public/sprites/frames_gpt');
const HAS_SPRITES = fs.existsSync(DIR);

const SPECIES = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
const ELEMENTS = ['fire', 'water', 'grass', 'lightning', 'earth', 'light', 'dark'] as const;
const OLD_ACTIONS = ['walk', 'punch', 'special'] as const;
const NEW_ACTIONS = ['dodge', 'guard', 'hurt', 'idle'] as const;
const ALL_ACTIONS = [...OLD_ACTIONS, ...NEW_ACTIONS, 'down' as const];

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function pngHeader(file: string): { width: number; height: number; bitDepth: number; colorType: number } | null {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(26);
    fs.readSync(fd, b, 0, 26, 0);
    if (!b.subarray(0, 8).equals(PNG_SIG) || b.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bitDepth: b[24]!, colorType: b[25]! };
  } finally {
    fs.closeSync(fd);
  }
}
/** RGBA 8bit・インターレース無しの PNG を読む（テスト用の最小限） */
function decodeRgba(file: string): { width: number; height: number; data: Uint8Array } {
  const b = fs.readFileSync(file);
  const h = pngHeader(file)!;
  if (h.bitDepth !== 8 || h.colorType !== 6) throw new Error(`RGBA 8bit ではない: ${file}`);
  const idat: Buffer[] = [];
  for (let p = 8; p < b.length; ) {
    const len = b.readUInt32BE(p);
    const type = b.toString('ascii', p + 4, p + 8);
    if (type === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const { width: w, height: hh } = h;
  const stride = w * 4;
  const data = new Uint8Array(stride * hh);
  for (let y = 0; y < hh; y++) {
    const ft = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? data[o + x - 4]! : 0;
      const up = y > 0 ? data[o - stride + x]! : 0;
      const c = y > 0 && x >= 4 ? data[o - stride + x - 4]! : 0;
      const v = raw[src + x]!;
      let r = v;
      if (ft === 1) r = v + a;
      else if (ft === 2) r = v + up;
      else if (ft === 3) r = v + ((a + up) >> 1);
      else if (ft === 4) {
        const pp = a + up - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c);
        r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c);
      }
      data[o + x] = r & 255;
    }
  }
  return { width: w, height: hh, data };
}
const readDef = (sp: string): FrameSheetDef => JSON.parse(fs.readFileSync(path.join(DIR, sp, `${sp}.json`), 'utf8').replace(/^﻿/, '')) as FrameSheetDef;

// 素材が増えて（1,400本）全部のテストを並べて動かすと 5 秒をこえることがあるので、待ち時間を長くする
describe.skipIf(!HAS_SPRITES)('コマ割り素材（frames_gpt）がそろっている', { timeout: 60_000 }, () => {
  it('25種族×7属性×8つの動き（ダウンを含む）の PNG があり、RGBA・1コマ 512×512・コマ数が JSON どおり', () => {
    const problems: string[] = [];
    for (const sp of SPECIES) {
      const def = readDef(sp);
      for (const el of ELEMENTS) {
        const walk = pngHeader(path.join(DIR, sp, `${sp}_${el}_walk.png`));
        for (const a of ALL_ACTIONS) {
          const f = `${sp}/${sp}_${el}_${a}.png`;
          const p = path.join(DIR, f);
          if (!fs.existsSync(p)) {
            problems.push(`${f}: 無い`);
            continue;
          }
          const h = pngHeader(p);
          if (!h) {
            problems.push(`${f}: PNG ではない`);
            continue;
          }
          const frames = def.actions[a]?.frames ?? 0;
          if (h.colorType !== 6 || h.bitDepth !== 8) problems.push(`${f}: RGBA 8bit でない（color type ${h.colorType}）`);
          if (h.height !== def.cell || h.height !== walk?.height) problems.push(`${f}: 高さ ${h.height}（歩きは ${walk?.height}）`);
          if (h.width !== frames * def.cell) problems.push(`${f}: 幅 ${h.width}（${frames}コマ×${def.cell} のはず）`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('{ID}.json に新しい4つの動き（6コマ）と、そのコマごとの顔の位置がある', () => {
    const problems: string[] = [];
    for (const sp of SPECIES) {
      const def = readDef(sp);
      if (def.speciesId !== sp) problems.push(`${sp}.json: speciesId が ${def.speciesId}`);
      for (const a of NEW_ACTIONS) {
        const d = def.actions[a];
        if (!d) {
          problems.push(`${sp}.json: actions.${a} が無い`);
          continue;
        }
        if (d.frames !== 6 || d.durations.length !== 6 || d.durations.some((x) => !(x > 0))) problems.push(`${sp}.json: actions.${a} のコマ数・時間がおかしい`);
        const face = def.face[a];
        if (!face || face.length !== d.frames || face.some((o) => o.length !== 3 || o.some((v) => !Number.isFinite(v)))) problems.push(`${sp}.json: face.${a} がコマ数とそろっていない`);
        if (d.fit && !(d.fit[0] > 0.3 && d.fit[0] <= 1.5 && Math.abs(d.fit[1]) <= 100)) problems.push(`${sp}.json: actions.${a}.fit が範囲外 ${JSON.stringify(d.fit)}`);
      }
      if (def.actions.dodge?.evadeFrame !== 2) problems.push(`${sp}.json: dodge.evadeFrame`);
      if (def.actions.guard?.holdFrame !== 1 || def.actions.guard?.hitFrame !== 2) problems.push(`${sp}.json: guard.holdFrame/hitFrame`);
      if (def.actions.hurt?.hitFrame !== 0 || def.actions.hurt?.peakFrame !== 1) problems.push(`${sp}.json: hurt.hitFrame/peakFrame`);
      if (def.actions.idle?.loop !== true) problems.push(`${sp}.json: idle.loop`);
      for (const [a, d] of Object.entries(def.actions)) {
        if (d?.noFace && d.noFace.some((i) => !Number.isInteger(i) || i < 0 || i >= d.frames)) problems.push(`${sp}.json: actions.${a}.noFace のコマ番号が範囲外`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('{ID}.json にダウン（6コマ、最後のコマで止める）と、コマごとの顔の位置がある', () => {
    const problems: string[] = [];
    for (const sp of SPECIES) {
      const def = readDef(sp);
      const d = def.actions.down;
      if (!d) {
        problems.push(`${sp}.json: actions.down が無い`);
        continue;
      }
      if (d.frames !== 6 || d.durations.length !== 6 || d.durations.some((x) => !(x > 0))) problems.push(`${sp}.json: down のコマ数・時間`);
      if (d.loop) problems.push(`${sp}.json: down はくり返さない`);
      if (d.restFrame !== 5) problems.push(`${sp}.json: down.restFrame`);
      const face = def.face.down;
      if (!face || face.length !== 6 || face.some((o) => o.length !== 3 || o.some((v) => !Number.isFinite(v)))) problems.push(`${sp}.json: face.down`);
      if (d.fit && !(d.fit[0] > 0.3 && d.fit[0] <= 1.5)) problems.push(`${sp}.json: down.fit ${JSON.stringify(d.fit)}`);
      // 大きさ合わせは、のけぞり（hurt）と同じ倍率（ダウンの絵はのけぞりと同じ大きさで描かれている）
      if ((d.fit?.[0] ?? 1) !== (def.actions.hurt?.fit?.[0] ?? 1)) problems.push(`${sp}.json: down.fit の倍率が hurt とちがう`);
      if (d.frameDy && (d.frameDy.length !== 6 || d.frameDy.some((v) => !(v >= 0 && v <= 100)) || d.frameDy[5] !== 0)) problems.push(`${sp}.json: down.frameDy`);
    }
    // 浮いている種族（フェアリー・魚類・フェニックス）は、のけぞりの高さから地面へ下りる（ゴーストは描き直した絵そのものが地面へ下りる）
    for (const sp of ['02', '10', '20']) if (!readDef(sp).actions.down?.frameDy?.[0]) problems.push(`${sp}.json: down.frameDy が無い`);
    // ゴーレム・昆虫も、倒れたコマで頭が見えているので顔を描く（2026-12-20 オーナー指摘「顔がないのもあります」で、描かない決まりをやめた）
    for (const sp of ['06', '07']) if (readDef(sp).actions.down?.noFace) problems.push(`${sp}.json: down.noFace`);
    expect(problems).toEqual([]);
  });

  it('ダウンの最後のコマは倒れきっていて、足元が地面（y=490）にある', () => {
    for (const sp of SPECIES) {
      const img = decodeRgba(path.join(DIR, sp, `${sp}_fire_down.png`));
      let top = 512;
      let bottom = -1;
      for (let y = 0; y < 512; y++) for (let x = 5 * 512; x < 6 * 512; x++) {
        if (img.data[(y * img.width + x) * 4 + 3]! <= 16) continue;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      expect(bottom, sp).toBe(490);
      // 立っているときより低い（倒れている）
      // 植物（11）は、倒れても大きな花びらの分だけ高いので、決まりを 170 にする（上端は y=176。2026-12-20 オーナー決定）
      expect(top, sp).toBeGreaterThan(sp === '11' ? 170 : 180);
    }
  });

  it('オーナー指摘の修正：ガードで顔が隠れる種族は顔を描かず、待機の顔は傾けない', () => {
    // ゴーレム・植物・機械・ゴースト・機獣のガードは、腕・花びら・殻などが顔を覆う 1〜3 コマ目で顔を描かない
    for (const sp of ['06', '11', '12', '13', '21']) expect(readDef(sp).actions.guard?.noFace, sp).toEqual([1, 2, 3]);
    // 軟体・蛇・機械・機獣の待機は、顔を回さない（傾いて見えるため）
    for (const sp of ['08', '09', '12', '21']) expect(readDef(sp).face.idle?.map((o) => o[2]), sp).toEqual([0, 0, 0, 0, 0, 0]);
    // サルは新しい動きの絵が walk より 1〜2 割小さいので、大きさを合わせる（植物・機械・ゴーストは 2026-12-19 の描き直しで walk と同じ大きさになったので、合わせない）
    for (const a of NEW_ACTIONS) expect(readDef('03').actions[a]?.fit?.[0], `03 ${a}`).toBeGreaterThan(1.05);
    for (const sp of ['11', '12', '13']) for (const a of [...NEW_ACTIONS, 'down' as const]) expect(readDef(sp).actions[a]?.fit, `${sp} ${a}`).toBeUndefined();
  });

  it('ゴースト（13）の回避に白いふちが無い', () => {
    // 輪郭（不透明で 2px 先が透明）の画素のうち白っぽいものの割合。元の絵は 9 割をこえていた（ほかの絵は 1 割未満）
    for (const el of ELEMENTS) {
      const img = decodeRgba(path.join(DIR, '13', `13_${el}_dodge.png`));
      const W = img.width;
      const A = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= 512 ? 0 : img.data[(y * W + x) * 4 + 3]!);
      for (let k = 0; k < 6; k++) {
        let edge = 0;
        let white = 0;
        for (let y = 0; y < 512; y++) for (let x = k * 512; x < (k + 1) * 512; x++) {
          if (A(x, y) < 200 || (A(x - 2, y) > 20 && A(x + 2, y) > 20 && A(x, y - 2) > 20 && A(x, y + 2) > 20)) continue;
          edge++;
          const q = (y * W + x) * 4;
          if (img.data[q]! > 225 && img.data[q + 1]! > 225 && img.data[q + 2]! > 225) white++;
        }
        expect(white / edge, `${el} ${k}`).toBeLessThan(0.1);
      }
    }
  });

  it('昆虫（07）のガードの 0・5 コマ目は、左の殻の中が抜けていない', () => {
    // 左の殻のまん中（コマ px で x 100〜170、y 240〜330）の不透明な画素を数える。
    // 抜けていた元の絵では 0・5 コマ目が 4 コマ目（殻がそろっている）の 1 割ほどしかなかった
    for (const el of ELEMENTS) {
      const img = decodeRgba(path.join(DIR, '07', `07_${el}_guard.png`));
      const shellOpaque = (frame: number) => {
        let n = 0;
        for (let y = 240; y < 330; y++) for (let x = 100; x < 170; x++) if (img.data[(y * img.width + frame * 512 + x) * 4 + 3]! > 128) n++;
        return n;
      };
      const ref = shellOpaque(4);
      for (const f of [0, 5]) expect(shellOpaque(f) / ref, `${el} ${f}`).toBeGreaterThan(0.5);
    }
  });

  it('属性ごとの上書き（{ID}_{属性}.json）は、全部の動きの顔の位置がコマ数ぶんあり、消す項目が種族の JSON にある', () => {
    const problems: string[] = [];
    let n = 0;
    for (const sp of SPECIES) {
      const def = readDef(sp);
      for (const el of ELEMENTS) {
        const file = path.join(DIR, sp, `${sp}_${el}.json`);
        if (!fs.existsSync(file)) continue;
        n++;
        const o = JSON.parse(fs.readFileSync(file, 'utf8')) as FrameElementDef;
        if (o.speciesId !== sp || o.element !== el) problems.push(`${sp}_${el}: speciesId/element`);
        for (const a of ALL_ACTIONS) {
          const face = o.face[a];
          if (!face || face.length !== def.actions[a]?.frames || face.some((r) => r.length !== 3 || r.some((v) => !Number.isFinite(v)))) problems.push(`${sp}_${el}: face.${a}`);
        }
        for (const [a, over] of Object.entries(o.actions ?? {})) {
          const base = def.actions[a as FrameAction] as unknown as Record<string, unknown> | undefined;
          for (const [k, v] of Object.entries(over)) if (v === null && !(base && k in base)) problems.push(`${sp}_${el}: actions.${a}.${k}`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(n).toBeGreaterThan(0);
  });

  it('仕様に無いファイルが置かれていない（名前の打ち間違い・重複など）', () => {
    const extra: string[] = [];
    for (const sp of fs.readdirSync(DIR)) {
      const d = path.join(DIR, sp);
      if (!fs.statSync(d).isDirectory()) continue;
      if (!SPECIES.includes(sp)) {
        extra.push(`${sp}/`);
        continue;
      }
      const ok = new Set([`${sp}.json`, ...ELEMENTS.filter((el) => el !== 'fire').map((el) => `${sp}_${el}.json`), ...ELEMENTS.flatMap((el) => ALL_ACTIONS.map((a) => `${sp}_${el}_${a}.png`))]);
      for (const f of fs.readdirSync(d)) if (!ok.has(f)) extra.push(`${sp}/${f}`);
    }
    expect(extra).toEqual([]);
  });
});

describe('色ずれで使わない組の一覧', () => {
  it('どれも「種族ID_属性」の正しい組', () => {
    for (const k of [...NEW_ACTION_SKIP, ...DOWN_SKIP]) {
      const [sp, el] = k.split('_');
      expect(SPECIES).toContain(sp);
      expect(ELEMENTS as readonly string[]).toContain(el);
    }
  });
});

/** テスト用のコマ割りアニメ（絵は使わないので、シートは「ある」印だけ） */
function fakeAnim(actions: FrameAction[]): FrameAnim {
  const defs: FrameSheetDef['actions'] = {
    walk: { frames: 8, durations: Array(8).fill(0.09), loop: true },
    punch: { frames: 6, durations: [0.14, 0.16, 0.09, 0.12, 0.14, 0.15], hitFrame: 2 },
    special: { frames: 8, durations: [0.2, 0.2, 0.2, 0.25, 0.25, 0.3, 0.25, 0.25], fireFrame: 4 },
    dodge: { frames: 6, durations: [0.06, 0.08, 0.16, 0.1, 0.1, 0.1], evadeFrame: 2 },
    guard: { frames: 6, durations: [0.08, 0.1, 0.12, 0.12, 0.1, 0.1], holdFrame: 1, hitFrame: 2 },
    hurt: { frames: 6, durations: [0.06, 0.12, 0.1, 0.1, 0.09, 0.08], hitFrame: 0, peakFrame: 1 },
    idle: { frames: 6, durations: Array(6).fill(0.2), loop: true },
    down: { frames: 6, durations: [0.1, 0.12, 0.12, 0.14, 0.16, 0.2], hitFrame: 0, restFrame: 5 }
  };
  const sheets = Object.fromEntries(actions.map((a) => [a, {} as HTMLImageElement]));
  return {
    set: { def: { speciesId: '00', cell: 512, footY: 490, centerX: 256, actions: defs, face: {} }, sheets },
    k: 0.64,
    sx: 1,
    sy: 1,
    tx: 0,
    ty: 0,
    anchor512: { x: 256, y: 200 }
  };
}
const NONE = { dodgeLt: null, guardHold: false, guarded: false };

describe('顔を描かないコマ（noFace）', () => {
  it('noFace に入っているコマだけ顔を描かない', () => {
    const anim = fakeAnim(['walk', 'guard']);
    anim.set.def.actions.guard!.noFace = [1, 2, 3];
    expect(showsFace(anim, { action: 'guard', frame: 0 })).toBe(true);
    expect(showsFace(anim, { action: 'guard', frame: 2 })).toBe(false);
    expect(showsFace(anim, { action: 'guard', frame: 4 })).toBe(true);
    expect(showsFace(anim, { action: 'walk', frame: 2 })).toBe(true);
  });
});

describe('コマの選び方（回避・ガード・のけぞり・待機）', () => {
  const full = fakeAnim(['walk', 'punch', 'special', 'dodge', 'guard', 'hurt', 'idle']);
  const old = fakeAnim(['walk', 'punch', 'special']);

  it('立ち止まっているときは待機をくり返し、歩いているときは歩き', () => {
    expect(pickFrame(full, 'idle', 0, false, 0.5, 3, NONE)).toEqual({ action: 'idle', frame: 2 });
    expect(pickFrame(full, 'idle', 0, false, 1.3, 3, NONE)).toEqual({ action: 'idle', frame: 0 });
    expect(pickFrame(full, 'idle', 0, true, 0.5, 3, NONE).action).toBe('walk');
  });

  it('回避：一番よけたコマ（evadeFrame）が、よけ始めから dodgeLead 秒後にくる', () => {
    const lead = dodgeLead(full)!;
    expect(lead).toBeCloseTo(0.14);
    expect(pickFrame(full, 'idle', 0, false, 0, 3, { ...NONE, dodgeLt: lead + 0.01 })).toEqual({ action: 'dodge', frame: 2 });
    // 回避が終わったら待機にもどる
    expect(pickFrame(full, 'idle', 0, false, 0, 3, { ...NONE, dodgeLt: 0.61 }).action).toBe('idle');
  });

  it('ガード：構えのコマで止めて待ち、受けたら受け止めのコマから', () => {
    expect(pickFrame(full, 'idle', 0.05, false, 0, 3, { ...NONE, guardHold: true })).toEqual({ action: 'guard', frame: 0 });
    expect(pickFrame(full, 'idle', 5, false, 0, 3, { ...NONE, guardHold: true })).toEqual({ action: 'guard', frame: 1 });
    expect(pickFrame(full, 'hit', 0, false, 0, 3, { ...NONE, guarded: true })).toEqual({ action: 'guard', frame: 2 });
    expect(pickFrame(full, 'hit', 5, false, 0, 3, { ...NONE, guarded: true })).toEqual({ action: 'guard', frame: 5 });
  });

  it('のけぞり：被弾でのけぞり、強い攻撃では一番のけぞるコマを長く見せる', () => {
    expect(pickFrame(full, 'hit', 0, false, 0, 3, NONE)).toEqual({ action: 'hurt', frame: 0 });
    expect(pickFrame(full, 'hit', 0.1, false, 0, 3, NONE)).toEqual({ action: 'hurt', frame: 1 });
    expect(pickFrame(full, 'hit', 0.3, false, 0, 3, NONE)).toEqual({ action: 'hurt', frame: 3 });
    expect(pickFrame(full, 'bigHit', 0.3, false, 0, 3, NONE)).toEqual({ action: 'hurt', frame: 1 });
  });

  it('素材が無い種族・属性は、従来どおり歩きの1コマ目', () => {
    expect(pickFrame(old, 'idle', 0, false, 0.5, 3, NONE)).toEqual({ action: 'walk', frame: 0 });
    expect(pickFrame(old, 'idle', 0, false, 0, 3, { dodgeLt: 0.15, guardHold: true, guarded: false })).toEqual({ action: 'walk', frame: 0 });
    expect(pickFrame(old, 'hit', 0.1, false, 0, 3, { ...NONE, guarded: true })).toEqual({ action: 'walk', frame: 0 });
    expect(dodgeLead(old)).toBeNull();
    // 攻撃・必殺技は今までどおり
    expect(pickFrame(full, 'attack', 0.31, false, 0, 3, NONE)).toEqual({ action: 'punch', frame: 2 });
  });
});

describe('コマの選び方（ダウン）', () => {
  it('負けたら倒れて、最後のコマ（倒れきった姿）のまま止まる', () => {
    const anim = fakeAnim(['walk', 'punch', 'special', 'down']);
    expect(pickFrame(anim, 'defeat', 0, false, 0, 3, NONE)).toEqual({ action: 'down', frame: 0 });
    expect(pickFrame(anim, 'defeat', 0.25, false, 0, 3, NONE)).toEqual({ action: 'down', frame: 2 });
    expect(pickFrame(anim, 'defeat', 0.9, false, 0, 3, NONE)).toEqual({ action: 'down', frame: 5 });
    expect(pickFrame(anim, 'defeat', 30, false, 0, 3, NONE)).toEqual({ action: 'down', frame: 5 });
  });

  it('ダウンの素材が無い（色ずれで使わない）組は、従来どおり歩きの1コマ目', () => {
    const anim = fakeAnim(['walk', 'punch', 'special']);
    expect(pickFrame(anim, 'defeat', 1, false, 0, 3, NONE)).toEqual({ action: 'walk', frame: 0 });
  });
});
