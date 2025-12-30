/**
 * Browser compression utilities
 *
 * Primary: CompressionStream API (Chrome 103+, Firefox 113+, Safari 16.4+)
 * Fallback: Pure JS DEFLATE implementation for older browsers
 *
 * Supported browsers with fallback:
 * - Chrome >= 89
 * - Firefox >= 102
 * - Safari >= 14.1
 * - Edge >= 89
 */

import {
  type CompressOptions,
  compressWithStream,
  decompressWithStream,
  hasDeflateRawCompressionStream
} from "./compress.base";
import { inflateRaw, deflateRawCompressed } from "./deflate-fallback";

const DEFAULT_THRESHOLD_BYTES = 8 * 1024 * 1024;

function resolveThresholdBytes(options: CompressOptions): number {
  const value = options.thresholdBytes ?? options.asyncThresholdBytes;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return DEFAULT_THRESHOLD_BYTES;
  }
  return value;
}

// Re-export shared types
export { type CompressOptions };

/**
 * Check if CompressionStream with "deflate-raw" is available
 * Note: Chrome 80-102 has CompressionStream but not deflate-raw support
 */
export function hasCompressionStream(): boolean {
  return hasDeflateRawCompressionStream();
}

/**
 * Compress data using browser's native CompressionStream or JS fallback
 *
 * @param data - Data to compress
 * @param options - Compression options
 * @returns Compressed data
 *
 * @example
 * ```ts
 * const data = new TextEncoder().encode("Hello, World!");
 * const compressed = await compress(data, { level: 6 });
 * ```
 */
export async function compress(
  data: Uint8Array,
  options: CompressOptions = {}
): Promise<Uint8Array> {
  const level = options.level ?? 6;
  const thresholdBytes = resolveThresholdBytes(options);

  // Level 0 means no compression
  if (level === 0) {
    return data;
  }

  // Use native CompressionStream only for larger inputs.
  if (hasDeflateRawCompressionStream() && data.byteLength > thresholdBytes) {
    return compressWithStream(data);
  }

  // Fallback to pure JS implementation
  return deflateRawCompressed(data);
}

/**
 * Compress data synchronously using pure JS implementation
 *
 * @param data - Data to compress
 * @param options - Compression options
 * @returns Compressed data
 */
export function compressSync(data: Uint8Array, options: CompressOptions = {}): Uint8Array {
  const level = options.level ?? 6;

  // Level 0 means no compression
  if (level === 0) {
    return data;
  }

  // Pure JS implementation
  return deflateRawCompressed(data);
}

/**
 * Decompress data using browser's native DecompressionStream or JS fallback
 *
 * @param data - Compressed data (deflate-raw format)
 * @returns Decompressed data
 */
export async function decompress(
  data: Uint8Array,
  options: CompressOptions = {}
): Promise<Uint8Array> {
  const thresholdBytes = resolveThresholdBytes(options);

  // Use native DecompressionStream only for larger inputs.
  if (hasDeflateRawCompressionStream() && data.byteLength > thresholdBytes) {
    return decompressWithStream(data);
  }

  // Fallback to pure JS implementation
  return inflateRaw(data);
}

/**
 * Decompress data synchronously using pure JS implementation
 *
 * @param data - Compressed data (deflate-raw format)
 * @returns Decompressed data
 */
export function decompressSync(data: Uint8Array): Uint8Array {
  return inflateRaw(data);
}
