/**
 * Node.js True Streaming Compression
 *
 * Uses zlib.createDeflateRaw() for real chunk-by-chunk streaming.
 */

import { createDeflateRaw, createInflateRaw, type ZlibOptions } from "zlib";

export interface StreamCompressOptions {
  level?: number;
}

/**
 * Create a true streaming DEFLATE compressor
 * Returns native zlib DeflateRaw stream
 */
export function createDeflateStream(options: StreamCompressOptions = {}) {
  const zlibOptions: ZlibOptions = {
    level: options.level ?? 6,
    flush: 0 // Z_NO_FLUSH - buffer until end
  };
  return createDeflateRaw(zlibOptions);
}

/**
 * Create a true streaming INFLATE decompressor
 */
export function createInflateStream() {
  return createInflateRaw();
}
