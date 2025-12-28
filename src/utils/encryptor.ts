/**
 * Cross-platform Encryptor
 * - Node.js: native crypto (C++ implementation, fastest)
 * - Browser: Web Crypto API (hardware accelerated)
 *
 * Compatibility: Chrome 89+, Edge 89+, Firefox 102+, Safari 14.1+, Opera 75+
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

// Node.js crypto detection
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

const Encryptor = {
  /**
   * Calculate hash asynchronously
   * Node.js: native crypto | Browser: Web Crypto API
   */
  async hash(algorithm: string, ...buffers: Uint8Array[]): Promise<Uint8Array> {
    const data = concatUint8Arrays(buffers);

    // Node.js: native crypto
    if (nodeCrypto) {
      const algo = algorithm.toLowerCase().replace("-", "");
      const hash = nodeCrypto.createHash(algo);
      hash.update(data);
      return new Uint8Array(hash.digest());
    }

    // Browser: Web Crypto API
    const hashBuffer = await crypto.subtle.digest(algorithm, new Uint8Array(data));
    return new Uint8Array(hashBuffer);
  },

  /**
   * Convert password to hash
   */
  async convertPasswordToHash(
    password: string,
    hashAlgorithm: string,
    saltValue: string,
    spinCount: number
  ): Promise<string> {
    const passwordBuffer = stringToUtf16Le(password);
    const saltBuffer = base64ToUint8Array(saltValue);

    let key = await this.hash(hashAlgorithm, saltBuffer, passwordBuffer);

    for (let i = 0; i < spinCount; i++) {
      key = await this.hash(hashAlgorithm, key, uint32ToLe(i));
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
