/**
 * Node.js True Streaming Compression
 *
 * Uses zlib.createDeflateRaw() with Z_SYNC_FLUSH for real chunk-by-chunk streaming.
 * Each write() immediately produces compressed output.
 */

import { createDeflateRaw, createInflateRaw, constants, type ZlibOptions } from "zlib";

export interface StreamCompressOptions {
  level?: number;
}

/**
 * Create a true streaming DEFLATE compressor
 * Returns native zlib DeflateRaw stream with Z_SYNC_FLUSH for immediate output
 */
export function createDeflateStream(options: StreamCompressOptions = {}) {
  const zlibOptions: ZlibOptions = {
    level: options.level ?? 6,
    flush: constants.Z_SYNC_FLUSH // TRUE STREAMING: flush after each write
  };
  return createDeflateRaw(zlibOptions);
}

/**
 * Create a true streaming INFLATE decompressor
 */
export function createInflateStream() {
  return createInflateRaw();
}
