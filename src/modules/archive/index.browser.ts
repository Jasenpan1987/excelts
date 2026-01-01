/**
 * Archive (ZIP) module - unified ZIP + Unzip implementation (browser type surface).
 *
 * This file mirrors [src/modules/archive/index.ts] but explicitly re-exports
 * browser-specific implementations so we can enforce export-surface parity.
 */

// CRC32
export { crc32, crc32Update, crc32Finalize } from "./crc32.browser";

// Compression
export {
  compress,
  compressSync,
  decompress,
  decompressSync,
  hasCompressionStream,
  type CompressOptions
} from "./compress.browser";

// Streaming compression
export {
  createDeflateStream,
  createInflateStream,
  hasDeflateRaw,
  type StreamCompressOptions
} from "./streaming-compress.browser";

// ZIP builders
export {
  createZip,
  createZipSync,
  ZipBuilder,
  type ZipEntry,
  type ZipOptions
} from "./zip-builder";

// Streaming ZIP (fflate-like API)
export { StreamingZip, ZipDeflateFile, Zip, ZipDeflate } from "./streaming-zip";

// Stream-based unzip API (browser implementation)
export {
  Parse,
  createParse,
  type ParseOptions,
  type ZipEntry as StreamZipEntry
} from "./parse.browser";

// Buffer-based unzip API (cross-platform)
export {
  extractAll,
  extractFile,
  listFiles,
  forEachEntry,
  ZipParser,
  type ExtractedFile,
  type ZipParseOptions
} from "./extract";

export type { ZipEntryInfo } from "./zip-entry-info";
