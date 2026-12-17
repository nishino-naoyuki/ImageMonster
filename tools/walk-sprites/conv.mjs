import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const [src, dst, cellS] = process.argv.slice(2);
const cell = Number(cellS);
let n = 0, inBytes = 0, outBytes = 0;
for (const sp of fs.readdirSync(src)) {
  const d = path.join(src, sp);
  if (!fs.statSync(d).isDirectory()) continue;
  for (const f of fs.readdirSync(d)) {
    if (!f.endsWith('_walk.png')) continue;
    const meta = await sharp(path.join(d, f)).metadata();
    const frames = Math.round(meta.width / meta.height);
    fs.mkdirSync(path.join(dst, sp), { recursive: true });
    const out = path.join(dst, sp, f.replace('.png', '.webp'));
    await sharp(path.join(d, f)).resize(frames * cell, cell, { kernel: 'lanczos3' }).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toFile(out);
    n++; inBytes += fs.statSync(path.join(d, f)).size; outBytes += fs.statSync(out).size;
  }
}
console.log({ n, inMB: (inBytes/1e6).toFixed(1), outKB: (outBytes/1e3).toFixed(0), avgKB: (outBytes/n/1e3).toFixed(1) });
