const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** 純粋TypeScriptによる決定論的 SHA-256（ブラウザ・Node.js・Worker共通） */
export function sha256Bytes(data: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error(`Invalid hex digest: ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function sha256Hex(data: Uint8Array): string {
  return bytesToHex(sha256Bytes(data));
}

const encoder = new TextEncoder();

/** 外見用派生ハッシュ: SHA256(A || UTF8(salt) || ":" || UTF8("v" + version)) */
export function deriveAppearanceDigest(
  masterDigestBytes: Uint8Array,
  salt: string,
  appearanceVersion = 19
): Uint8Array {
  const suffix = encoder.encode(`${salt}:v${appearanceVersion}`);
  const buf = new Uint8Array(masterDigestBytes.length + suffix.length);
  buf.set(masterDigestBytes, 0);
  buf.set(suffix, masterDigestBytes.length);
  return sha256Bytes(buf);
}

/** 非外見個体特性用派生ハッシュ: SHA256(A || UTF8(salt) || 0x00 || UTF8(utcMs) || 0x00 || UTF8(monsterId)) */
export function deriveInstanceDigest(
  masterDigestBytes: Uint8Array,
  salt: string,
  birthUtcMs: number,
  monsterId: string
): Uint8Array {
  const s1 = encoder.encode(salt);
  const s2 = encoder.encode(String(Math.trunc(birthUtcMs)));
  const s3 = encoder.encode(monsterId);
  const buf = new Uint8Array(masterDigestBytes.length + s1.length + 1 + s2.length + 1 + s3.length);
  let p = 0;
  buf.set(masterDigestBytes, p);
  p += masterDigestBytes.length;
  buf.set(s1, p);
  p += s1.length;
  buf[p++] = 0x00;
  buf.set(s2, p);
  p += s2.length;
  buf[p++] = 0x00;
  buf.set(s3, p);
  return sha256Bytes(buf);
}

/** MSB-first（0始まり、両端含む）でダイジェストからビット整数を読み取る（PHOTO_GENOME §2準拠） */
export function readBitsMsbFirst(digest: Uint8Array, startBit: number, endBitInclusive: number): number {
  let value = 0;
  for (let b = startBit; b <= endBitInclusive; b++) {
    const byteIdx = b >>> 3;
    const bitInByte = 7 - (b & 7);
    const bit = ((digest[byteIdx] ?? 0) >>> bitInByte) & 1;
    value = (value * 2) + bit;
  }
  return value;
}

export function digestToSeed32(digest: Uint8Array, byteOffset = 0): number {
  const b0 = digest[byteOffset] ?? 0;
  const b1 = digest[byteOffset + 1] ?? 0;
  const b2 = digest[byteOffset + 2] ?? 0;
  const b3 = digest[byteOffset + 3] ?? 0;
  return (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0) || 0x9e3779b9;
}
