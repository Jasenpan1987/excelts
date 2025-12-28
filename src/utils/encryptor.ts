/**
 * Cross-platform Encryptor with automatic native crypto detection
 * Priority: Node.js crypto > Web Crypto API > Pure JS fallback
 *
 * Browser compatibility: Chrome 89+, Edge 89+, Firefox 102+, Safari 14.1+, Opera 75+
 */

import { base64ToUint8Array, uint8ArrayToBase64, stringToUtf16Le } from "./utils.base";
import { concatUint8Arrays } from "../modules/stream";

// Helper to convert number to little-endian Uint8Array
function uint32ToLe(num: number): Uint8Array {
  const arr = new Uint8Array(4);
  arr[0] = num & 0xff;
  arr[1] = (num >> 8) & 0xff;
  arr[2] = (num >> 16) & 0xff;
  arr[3] = (num >> 24) & 0xff;
  return arr;
}

// ============================================================================
// Node.js crypto detection
// ============================================================================

type NodeCrypto = {
  createHash: (algorithm: string) => {
    update: (data: Uint8Array) => void;
    digest: () => Uint8Array;
  };
  randomBytes: (size: number) => Uint8Array;
};

let nodeCrypto: NodeCrypto | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const crypto = require("crypto") as NodeCrypto;
  if (typeof crypto.createHash === "function") {
    nodeCrypto = crypto;
  }
} catch {
  // Browser environment
}

// ============================================================================
// Pure JS SHA-512 fallback (uses Uint32Array for Safari 14.1 compatibility)
// ============================================================================

// SHA-512 constants as pairs of 32-bit integers [high, low]
const K_HI = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  0xca273ece, 0xd186b8c7, 0xeada7dd6, 0xf57d4f7f, 0x06f067aa, 0x0a637dc5, 0x113f9804, 0x1b710b35,
  0x28db77f5, 0x32caab7b, 0x3c9ebe0a, 0x431d67c4, 0x4cc5d4be, 0x597f299c, 0x5fcb6fab, 0x6c44198c
]);

const K_LO = new Uint32Array([
  0xd728ae22, 0x23ef65cd, 0xec4d3b2f, 0x8189dbbc, 0xf348b538, 0xb605d019, 0xaf194f9b, 0xda6d8118,
  0xa3030242, 0x45706fbe, 0x4ee4b28c, 0xd5ffb4e2, 0xf27b896f, 0x3b1696b1, 0x25c71235, 0xcf692694,
  0x9ef14ad2, 0x384f25e3, 0x8b8cd5b5, 0x77ac9c65, 0x592b0275, 0x6ea6e483, 0xbd41fbd4, 0x831153b5,
  0xee66dfab, 0x2db43210, 0x98fb213f, 0xbeef0ee4, 0x3da88fc2, 0x930aa725, 0xe003826f, 0x0a0e6e70,
  0x46d22ffc, 0x5c26c926, 0x5ac42aed, 0x9d95b3df, 0x8baf63de, 0x3c77b2a8, 0x47edaee6, 0x1482353b,
  0x4cf10364, 0xbc423001, 0xd0f89791, 0x0654be30, 0xd6ef5218, 0x5565a910, 0x5771202a, 0x32bbd1b8,
  0xb8d2d0c8, 0x5141ab53, 0xdf8eeb99, 0xe19b48a8, 0xc5c95a63, 0xe3418acb, 0x7763e373, 0xd6b2b8a3,
  0x5defb2fc, 0x43172f60, 0xa1f0ab72, 0x1a6439ec, 0x23631e28, 0xde82bde9, 0xb2c67915, 0xe372532b,
  0xea26619c, 0x21c0c207, 0xcde0eb1e, 0xee6ed178, 0x72176fba, 0xa2c898a6, 0xbef90dae, 0x131c471b,
  0x23047d84, 0x40c72493, 0x15c9bebc, 0x9c100d4c, 0xcb3e42b6, 0xfc657e2a, 0x3ad6faec, 0x4a475817
]);

// Initial hash values
const H0_HI = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);
const H0_LO = new Uint32Array([
  0xf3bcc908, 0x84caa73b, 0xfe94f82b, 0x5f1d36f1, 0xade682d1, 0x2b3e6c1f, 0xfb41bd6b, 0x137e2179
]);

// 64-bit operations using pairs of 32-bit integers
function add64(ah: number, al: number, bh: number, bl: number): [number, number] {
  const lo = (al + bl) >>> 0;
  const hi = (ah + bh + (lo < al ? 1 : 0)) >>> 0;
  return [hi, lo];
}

function rotr64(h: number, l: number, n: number): [number, number] {
  if (n < 32) {
    return [((h >>> n) | (l << (32 - n))) >>> 0, ((l >>> n) | (h << (32 - n))) >>> 0];
  }
  n -= 32;
  return [((l >>> n) | (h << (32 - n))) >>> 0, ((h >>> n) | (l << (32 - n))) >>> 0];
}

function shr64(h: number, l: number, n: number): [number, number] {
  if (n < 32) {
    return [(h >>> n) >>> 0, ((l >>> n) | (h << (32 - n))) >>> 0];
  }
  return [0, (h >>> (n - 32)) >>> 0];
}

function sha512Fallback(message: Uint8Array): Uint8Array {
  const msgLen = message.length;
  const padLen = (128 - ((msgLen + 17) % 128)) % 128;
  const paddedLen = msgLen + 1 + padLen + 16;

  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[msgLen] = 0x80;

  // Length in bits (only lower 64 bits, big-endian)
  const bitLen = msgLen * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  // Working variables
  const H_HI = new Uint32Array(H0_HI);
  const H_LO = new Uint32Array(H0_LO);
  const W_HI = new Uint32Array(80);
  const W_LO = new Uint32Array(80);

  for (let off = 0; off < paddedLen; off += 128) {
    const chunk = new DataView(padded.buffer, off, 128);

    // Load message into W[0..15]
    for (let i = 0; i < 16; i++) {
      W_HI[i] = chunk.getUint32(i * 8, false);
      W_LO[i] = chunk.getUint32(i * 8 + 4, false);
    }

    // Extend W[16..79]
    for (let i = 16; i < 80; i++) {
      // s0 = rotr(W[i-15], 1) ^ rotr(W[i-15], 8) ^ shr(W[i-15], 7)
      const [r1h, r1l] = rotr64(W_HI[i - 15], W_LO[i - 15], 1);
      const [r8h, r8l] = rotr64(W_HI[i - 15], W_LO[i - 15], 8);
      const [s7h, s7l] = shr64(W_HI[i - 15], W_LO[i - 15], 7);
      const s0h = (r1h ^ r8h ^ s7h) >>> 0;
      const s0l = (r1l ^ r8l ^ s7l) >>> 0;

      // s1 = rotr(W[i-2], 19) ^ rotr(W[i-2], 61) ^ shr(W[i-2], 6)
      const [r19h, r19l] = rotr64(W_HI[i - 2], W_LO[i - 2], 19);
      const [r61h, r61l] = rotr64(W_HI[i - 2], W_LO[i - 2], 61);
      const [s6h, s6l] = shr64(W_HI[i - 2], W_LO[i - 2], 6);
      const s1h = (r19h ^ r61h ^ s6h) >>> 0;
      const s1l = (r19l ^ r61l ^ s6l) >>> 0;

      // W[i] = W[i-16] + s0 + W[i-7] + s1
      let [th, tl] = add64(W_HI[i - 16], W_LO[i - 16], s0h, s0l);
      [th, tl] = add64(th, tl, W_HI[i - 7], W_LO[i - 7]);
      [W_HI[i], W_LO[i]] = add64(th, tl, s1h, s1l);
    }

    let ah = H_HI[0],
      al = H_LO[0];
    let bh = H_HI[1],
      bl = H_LO[1];
    let ch = H_HI[2],
      cl = H_LO[2];
    let dh = H_HI[3],
      dl = H_LO[3];
    let eh = H_HI[4],
      el = H_LO[4];
    let fh = H_HI[5],
      fl = H_LO[5];
    let gh = H_HI[6],
      gl = H_LO[6];
    let hh = H_HI[7],
      hl = H_LO[7];

    for (let i = 0; i < 80; i++) {
      // S1 = rotr(e, 14) ^ rotr(e, 18) ^ rotr(e, 41)
      const [e14h, e14l] = rotr64(eh, el, 14);
      const [e18h, e18l] = rotr64(eh, el, 18);
      const [e41h, e41l] = rotr64(eh, el, 41);
      const S1h = (e14h ^ e18h ^ e41h) >>> 0;
      const S1l = (e14l ^ e18l ^ e41l) >>> 0;

      // ch = (e & f) ^ (~e & g)
      const chh = ((eh & fh) ^ (~eh & gh)) >>> 0;
      const chl = ((el & fl) ^ (~el & gl)) >>> 0;

      // temp1 = h + S1 + ch + K[i] + W[i]
      let [t1h, t1l] = add64(hh, hl, S1h, S1l);
      [t1h, t1l] = add64(t1h, t1l, chh, chl);
      [t1h, t1l] = add64(t1h, t1l, K_HI[i], K_LO[i]);
      [t1h, t1l] = add64(t1h, t1l, W_HI[i], W_LO[i]);

      // S0 = rotr(a, 28) ^ rotr(a, 34) ^ rotr(a, 39)
      const [a28h, a28l] = rotr64(ah, al, 28);
      const [a34h, a34l] = rotr64(ah, al, 34);
      const [a39h, a39l] = rotr64(ah, al, 39);
      const S0h = (a28h ^ a34h ^ a39h) >>> 0;
      const S0l = (a28l ^ a34l ^ a39l) >>> 0;

      // maj = (a & b) ^ (a & c) ^ (b & c)
      const majh = ((ah & bh) ^ (ah & ch) ^ (bh & ch)) >>> 0;
      const majl = ((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0;

      // temp2 = S0 + maj
      const [t2h, t2l] = add64(S0h, S0l, majh, majl);

      hh = gh;
      hl = gl;
      gh = fh;
      gl = fl;
      fh = eh;
      fl = el;
      [eh, el] = add64(dh, dl, t1h, t1l);
      dh = ch;
      dl = cl;
      ch = bh;
      cl = bl;
      bh = ah;
      bl = al;
      [ah, al] = add64(t1h, t1l, t2h, t2l);
    }

    [H_HI[0], H_LO[0]] = add64(H_HI[0], H_LO[0], ah, al);
    [H_HI[1], H_LO[1]] = add64(H_HI[1], H_LO[1], bh, bl);
    [H_HI[2], H_LO[2]] = add64(H_HI[2], H_LO[2], ch, cl);
    [H_HI[3], H_LO[3]] = add64(H_HI[3], H_LO[3], dh, dl);
    [H_HI[4], H_LO[4]] = add64(H_HI[4], H_LO[4], eh, el);
    [H_HI[5], H_LO[5]] = add64(H_HI[5], H_LO[5], fh, fl);
    [H_HI[6], H_LO[6]] = add64(H_HI[6], H_LO[6], gh, gl);
    [H_HI[7], H_LO[7]] = add64(H_HI[7], H_LO[7], hh, hl);
  }

  // Output
  const result = new Uint8Array(64);
  const out = new DataView(result.buffer);
  for (let i = 0; i < 8; i++) {
    out.setUint32(i * 8, H_HI[i], false);
    out.setUint32(i * 8 + 4, H_LO[i], false);
  }
  return result;
}

// ============================================================================
// Encryptor implementation
// ============================================================================

const Encryptor = {
  /**
   * Calculate hash synchronously
   * Node.js: native crypto | Browser: pure JS fallback
   */
  hash(algorithm: string, ...buffers: Uint8Array[]): Uint8Array {
    const data = concatUint8Arrays(buffers);
    const algo = algorithm.toLowerCase().replace("-", "");

    // Node.js: native crypto (fastest)
    if (nodeCrypto) {
      const hash = nodeCrypto.createHash(algo);
      hash.update(data);
      return new Uint8Array(hash.digest());
    }

    // Browser fallback: pure JS
    if (algo === "sha512") {
      return sha512Fallback(data);
    }

    throw new Error(`Hash algorithm '${algorithm}' not supported!`);
  },

  /**
   * Calculate hash asynchronously
   * Node.js: native crypto | Browser: Web Crypto API (hardware accelerated)
   */
  async hashAsync(algorithm: string, ...buffers: Uint8Array[]): Promise<Uint8Array> {
    const data = concatUint8Arrays(buffers);

    // Node.js: use sync version (already fast)
    if (nodeCrypto) {
      return this.hash(algorithm, data);
    }

    // Browser: Web Crypto API (best performance)
    // new Uint8Array(data) ensures a clean ArrayBuffer (not SharedArrayBuffer)
    const hashBuffer = await crypto.subtle.digest(algorithm, new Uint8Array(data));
    return new Uint8Array(hashBuffer);
  },

  /**
   * Convert password to hash synchronously
   * Node.js: native crypto | Browser: pure JS fallback (slower)
   */
  convertPasswordToHash(
    password: string,
    hashAlgorithm: string,
    saltValue: string,
    spinCount: number
  ): string {
    const passwordBuffer = stringToUtf16Le(password);
    const saltBuffer = base64ToUint8Array(saltValue);

    let key = this.hash(hashAlgorithm, saltBuffer, passwordBuffer);

    for (let i = 0; i < spinCount; i++) {
      key = this.hash(hashAlgorithm, key, uint32ToLe(i));
    }

    return uint8ArrayToBase64(key);
  },

  /**
   * Convert password to hash asynchronously
   * Browser: Web Crypto API (hardware accelerated, ~100x faster than pure JS)
   */
  async convertPasswordToHashAsync(
    password: string,
    hashAlgorithm: string,
    saltValue: string,
    spinCount: number
  ): Promise<string> {
    const passwordBuffer = stringToUtf16Le(password);
    const saltBuffer = base64ToUint8Array(saltValue);

    let key = await this.hashAsync(hashAlgorithm, saltBuffer, passwordBuffer);

    for (let i = 0; i < spinCount; i++) {
      key = await this.hashAsync(hashAlgorithm, key, uint32ToLe(i));
    }

    return uint8ArrayToBase64(key);
  },

  /**
   * Generate cryptographically strong random bytes
   */
  randomBytes(size: number): Uint8Array {
    if (nodeCrypto) {
      return new Uint8Array(nodeCrypto.randomBytes(size));
    }
    const bytes = new Uint8Array(size);
    crypto.getRandomValues(bytes);
    return bytes;
  }
};

export { Encryptor };
