import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const [repo] = process.argv.slice(2);
const V19 = path.join(repo, 'IMAMON_Antigravity_V19');
const OUT = path.join(repo, 'public/sprites/walk_s');
const S = 0.25;
// 1) 共通顔パーツを 1/4 に縮めた WebP
const cp = JSON.parse(fs.readFileSync(path.join(repo, 'public/master/appearance/common_parts.json'), 'utf8')).parts;
let pin = 0, pout = 0, n = 0;
const partFiles = {};
for (const [id, def] of Object.entries(cp)) {
  const src = path.join(V19, def.file);
  if (!fs.existsSync(src)) continue;
  const m = await sharp(src).metadata();
  const out = path.join(OUT, 'parts', `${id}.webp`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await sharp(src).resize(Math.round(m.width * S), Math.round(m.height * S), { kernel: 'lanczos3' }).webp({ quality: 85, alphaQuality: 95 }).toFile(out);
  pin += fs.statSync(src).size; pout += fs.statSync(out).size; n++;
  partFiles[id] = `parts/${id}.webp`;
}
console.log('parts', n, (pin/1e6).toFixed(1)+'MB ->', (pout/1e3).toFixed(0)+'KB');
// 2) ボディの不透明部分の外接矩形（MonsterSprite.measureBody と同じ 1/4 縮尺で測る）
const bodies = JSON.parse(fs.readFileSync(path.join(repo, 'public/master/appearance/assets.json'), 'utf8')).bodies;
const bbox = {};
for (const b of bodies) {
  const src = path.join(V19, b.file);
  if (!fs.existsSync(src)) continue;
  const [sx, sy, sw, sh] = b.sourceCrop, [dx, dy, dw, dh] = b.destinationRect;
  const w = Math.max(1, Math.round(dw * 0.25)), h = Math.max(1, Math.round(dh * 0.25));
  const piece = await sharp(src).extract({ left: sx, top: sy, width: sw, height: sh }).resize(w, h).png().toBuffer();
  const { data } = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: piece, left: Math.round(dx * 0.25), top: Math.round(dy * 0.25) }]).raw().toBuffer({ resolveWithObject: true });
  let x0 = 200, y0 = 200, x1 = 0, y1 = 0;
  for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if (data[(y * 200 + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  bbox[`${b.speciesId}_${b.element}`] = [x0 * 4, y0 * 4, (x1 + 1) * 4, (y1 + 1) * 4];
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
  note: 'ホーム画面の散歩用の軽量素材（2026-12-13 生成）。walk: frames_gpt の歩きシートを 1コマ128px の WebP に縮小。parts: 共通顔パーツを 1/4 に縮小（bounds/halves は ×partScale して使う）。bodyBBox: ボディの不透明部分の外接矩形（800座標）',
  cell: 128, srcCell: 512, partScale: S, parts: partFiles, bodyBBox: bbox
}, null, 1));
console.log('bodies', Object.keys(bbox).length);
