/**
 * ZIP Module - Browser Entry Point
 *
 * This module re-exports all ZIP utilities with browser-specific implementations.
 * Uses CompressionStream API for compression (Chrome 80+, Firefox 113+, Safari 16.4+)
 */

// CRC32 utilities - browser version
export { crc32, crc32Update, crc32Finalize } from "./crc32.browser";

// Compression utilities - browser version
export {
  compress,
  compressSync,
  decompress,
  decompressSync,
  hasCompressionStream,
  type CompressOptions
} from "./compress.browser";

// Streaming compression - browser version
export {
  createDeflateStream,
  createInflateStream,
  hasDeflateRaw,
  type StreamCompressOptions
} from "./stream-compress.browser";

// ZIP builder - uses browser compression internally
export {
  createZip,
  createZipSync,
  ZipBuilder,
  type ZipEntry,
  type ZipOptions
} from "./zip-builder";

// Streaming ZIP - uses browser streaming internally
export { StreamingZip, ZipDeflateFile, Zip, ZipDeflate } from "./streaming-zip.browser";
