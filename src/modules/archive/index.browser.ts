/**
 * Archive (ZIP) module - browser entry point.
 *
 * Re-exports browser-specific implementations where applicable.
 */

// CRC32 (browser)
export { crc32, crc32Update, crc32Finalize } from "./crc32.browser";

// Compression (browser)
export {
  compress,
  compressSync,
  decompress,
  decompressSync,
  hasCompressionStream,
  type CompressOptions
} from "./compress.browser";

// Streaming compression (browser)
export {
  createDeflateStream,
  createInflateStream,
  hasDeflateRaw,
  type StreamCompressOptions
} from "./streaming-compress.browser";

// ZIP builders (cross-platform)
export {
  createZip,
  createZipSync,
  ZipBuilder,
  type ZipEntry,
  type ZipOptions
} from "./zip-builder";

// Streaming ZIP (shared)
export { StreamingZip, ZipDeflateFile, Zip, ZipDeflate } from "./streaming-zip";

// Stream unzip API (browser)
export {
  Parse,
  createParse,
  type ParseOptions,
  type ZipEntry as StreamZipEntry
} from "./parse.browser";

// Buffer-based unzip API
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

// Lower-level helpers
export { parseZipEntries, extractEntryData, extractEntryDataSync } from "./zip-parser";
