/**
 * ZIP file format builder
 *
 * Implements ZIP file structure according to PKWARE's APPNOTE.TXT specification
 * https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
 *
 * ZIP file structure:
 * ┌──────────────────────────┐
 * │   Local File Header 1    │
 * │   File Data 1            │
 * ├──────────────────────────┤
 * │   Local File Header 2    │
 * │   File Data 2            │
 * ├──────────────────────────┤
 * │         ...              │
 * ├──────────────────────────┤
 * │  Central Directory 1     │
 * │  Central Directory 2     │
 * │         ...              │
 * ├──────────────────────────┤
 * │ End of Central Directory │
 * └──────────────────────────┘
 */

import { crc32 } from "./crc32";
import { compress, compressSync, type CompressOptions } from "./compress";
import { concatUint8Arrays, sumUint8ArrayLengths } from "./utils/bytes";
import {
  buildCentralDirectoryHeader,
  buildEndOfCentralDirectory,
  buildLocalFileHeader
} from "./zip-records";
import {
  buildZipTimestampExtraField,
  dateToZipDos,
  type ZipTimestampMode
} from "./utils/timestamps";
import { encodeUtf8 } from "./utils/text";
import {
  COMPRESSION_DEFLATE,
  COMPRESSION_STORE,
  FLAG_UTF8,
  VERSION_MADE_BY,
  VERSION_NEEDED
} from "./zip-constants";

/**
 * ZIP file entry
 */
export interface ZipEntry {
  /** File name (can include directory path, use forward slashes) */
  name: string;
  /** File data (will be compressed unless level=0) */
  data: Uint8Array;
  /** File modification time (optional, defaults to current time) */
  modTime?: Date;
  /** File comment (optional) */
  comment?: string;
}

/**
 * ZIP builder options
 */
export interface ZipOptions extends CompressOptions {
  /** ZIP file comment (optional) */
  comment?: string;

  /**
   * Timestamp writing strategy.
   * - "dos": only write DOS date/time fields (smallest output)
   * - "dos+utc": also write UTC mtime in 0x5455 extra field (default, best practice)
   */
  timestamps?: ZipTimestampMode;
}

/**
 * Internal file entry with compression info
 */
interface ProcessedEntry {
  name: Uint8Array;
  data: Uint8Array;
  compressedData: Uint8Array;
  crc: number;
  compressionMethod: number;
  modTime: number;
  modDate: number;
  extraField: Uint8Array;
  comment: Uint8Array;
  offset: number;
}

function encodeString(value: string): Uint8Array {
  return encodeUtf8(value);
}

function buildLocalFileHeaderChunk(entry: ProcessedEntry): Uint8Array {
  return buildLocalFileHeader({
    fileName: entry.name,
    extraField: entry.extraField,
    flags: FLAG_UTF8,
    compressionMethod: entry.compressionMethod,
    dosTime: entry.modTime,
    dosDate: entry.modDate,
    crc32: entry.crc,
    compressedSize: entry.compressedData.length,
    uncompressedSize: entry.data.length,
    versionNeeded: VERSION_NEEDED
  });
}

function buildCentralDirHeaderChunk(entry: ProcessedEntry): Uint8Array {
  return buildCentralDirectoryHeader({
    fileName: entry.name,
    extraField: entry.extraField,
    comment: entry.comment,
    flags: FLAG_UTF8,
    compressionMethod: entry.compressionMethod,
    dosTime: entry.modTime,
    dosDate: entry.modDate,
    crc32: entry.crc,
    compressedSize: entry.compressedData.length,
    uncompressedSize: entry.data.length,
    localHeaderOffset: entry.offset,
    versionMadeBy: VERSION_MADE_BY,
    versionNeeded: VERSION_NEEDED
  });
}

/**
 * Create a ZIP file from entries (async)
 *
 * @param entries - Files to include in ZIP
 * @param options - ZIP options
 * @returns ZIP file as Uint8Array
 *
 * @example
 * ```ts
 * const zip = await createZip([
 *   { name: "hello.txt", data: new TextEncoder().encode("Hello!") },
 *   { name: "folder/file.txt", data: new TextEncoder().encode("Nested!") }
 * ], { level: 6 });
 * ```
 */
export async function createZip(
  entries: ZipEntry[],
  options: ZipOptions = {}
): Promise<Uint8Array> {
  const level = options.level ?? 6;
  const timestamps: ZipTimestampMode = options.timestamps ?? "dos+utc";
  const zipComment = encodeUtf8(options.comment ?? "");
  const now = new Date();

  // Process entries
  const processedEntries: ProcessedEntry[] = [];
  let currentOffset = 0;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const commentBytes = encodeUtf8(entry.comment ?? "");
    const modDate = entry.modTime ?? now;
    const { dosTime, dosDate } = dateToZipDos(modDate);
    const extraField = buildZipTimestampExtraField(modDate, timestamps);

    // Compress data
    const isCompressed = level > 0 && entry.data.length > 0;
    const compressedData = isCompressed ? await compress(entry.data, { level }) : entry.data;

    const processedEntry: ProcessedEntry = {
      name: nameBytes,
      data: entry.data,
      compressedData,
      crc: crc32(entry.data),
      compressionMethod: isCompressed ? COMPRESSION_DEFLATE : COMPRESSION_STORE,
      modTime: dosTime,
      modDate: dosDate,
      extraField,
      comment: commentBytes,
      offset: currentOffset
    };

    // Calculate offset for next entry
    currentOffset += 30 + nameBytes.length + extraField.length + compressedData.length;

    processedEntries.push(processedEntry);
  }

  // Build ZIP structure
  const chunks: Uint8Array[] = [];

  // Local file headers and data
  for (const entry of processedEntries) {
    chunks.push(buildLocalFileHeaderChunk(entry));
    chunks.push(entry.compressedData);
  }

  const centralDirOffset = currentOffset;

  // Central directory
  const centralDirChunks: Uint8Array[] = [];
  for (const entry of processedEntries) {
    centralDirChunks.push(buildCentralDirHeaderChunk(entry));
  }
  chunks.push(...centralDirChunks);

  const centralDirSize = sumUint8ArrayLengths(centralDirChunks);

  // End of central directory
  chunks.push(
    buildEndOfCentralDirectory({
      entryCount: processedEntries.length,
      centralDirSize,
      centralDirOffset,
      comment: zipComment
    })
  );

  // Combine all chunks
  return concatUint8Arrays(chunks);
}

/**
 * Create a ZIP file from entries (sync, Node.js only)
 *
 * @param entries - Files to include in ZIP
 * @param options - ZIP options
 * @returns ZIP file as Uint8Array
 * @throws Error if not in Node.js environment
 */
export function createZipSync(entries: ZipEntry[], options: ZipOptions = {}): Uint8Array {
  const level = options.level ?? 6;
  const timestamps: ZipTimestampMode = options.timestamps ?? "dos+utc";
  const zipComment = encodeString(options.comment ?? "");
  const now = new Date();

  // Process entries
  const processedEntries: ProcessedEntry[] = [];
  let currentOffset = 0;

  for (const entry of entries) {
    const nameBytes = encodeString(entry.name);
    const commentBytes = encodeString(entry.comment ?? "");
    const modDate = entry.modTime ?? now;
    const { dosTime, dosDate } = dateToZipDos(modDate);
    const extraField = buildZipTimestampExtraField(modDate, timestamps);

    // Compress data
    const isCompressed = level > 0 && entry.data.length > 0;
    const compressedData = isCompressed ? compressSync(entry.data, { level }) : entry.data;

    const processedEntry: ProcessedEntry = {
      name: nameBytes,
      data: entry.data,
      compressedData,
      crc: crc32(entry.data),
      compressionMethod: isCompressed ? COMPRESSION_DEFLATE : COMPRESSION_STORE,
      modTime: dosTime,
      modDate: dosDate,
      extraField,
      comment: commentBytes,
      offset: currentOffset
    };

    currentOffset += 30 + nameBytes.length + extraField.length + compressedData.length;

    processedEntries.push(processedEntry);
  }

  // Build ZIP structure
  const chunks: Uint8Array[] = [];

  // Local file headers and data
  for (const entry of processedEntries) {
    chunks.push(buildLocalFileHeaderChunk(entry));
    chunks.push(entry.compressedData);
  }

  const centralDirOffset = currentOffset;

  // Central directory
  const centralDirChunks: Uint8Array[] = [];
  for (const entry of processedEntries) {
    centralDirChunks.push(buildCentralDirHeaderChunk(entry));
  }
  chunks.push(...centralDirChunks);

  const centralDirSize = sumUint8ArrayLengths(centralDirChunks);

  // End of central directory
  chunks.push(
    buildEndOfCentralDirectory({
      entryCount: processedEntries.length,
      centralDirSize,
      centralDirOffset,
      comment: zipComment
    })
  );

  // Combine all chunks
  return concatUint8Arrays(chunks);
}

/**
 * Streaming ZIP builder for large files
 * Writes chunks to a callback as they are generated
 */
export class ZipBuilder {
  private entries: ProcessedEntry[] = [];
  private currentOffset = 0;
  private level: number;
  private zipComment: Uint8Array;
  private timestamps: ZipTimestampMode;
  private finalized = false;

  /**
   * Create a new ZIP builder
   * @param options - ZIP options
   */
  constructor(options: ZipOptions = {}) {
    this.level = options.level ?? 6;
    this.zipComment = encodeString(options.comment ?? "");
    this.timestamps = options.timestamps ?? "dos+utc";
  }

  /**
   * Add a file to the ZIP (async)
   * @param entry - File entry
   * @returns Local file header and compressed data chunks
   */
  async addFile(entry: ZipEntry): Promise<Uint8Array[]> {
    if (this.finalized) {
      throw new Error("Cannot add files after finalizing");
    }

    const nameBytes = encodeString(entry.name);
    const commentBytes = encodeString(entry.comment ?? "");
    const modDate = entry.modTime ?? new Date();
    const { dosTime, dosDate } = dateToZipDos(modDate);
    const extraField = buildZipTimestampExtraField(modDate, this.timestamps);

    // Compress data
    const isCompressed = this.level > 0 && entry.data.length > 0;
    const compressedData = isCompressed
      ? await compress(entry.data, { level: this.level })
      : entry.data;

    const processedEntry: ProcessedEntry = {
      name: nameBytes,
      data: entry.data,
      compressedData,
      crc: crc32(entry.data),
      compressionMethod: isCompressed ? COMPRESSION_DEFLATE : COMPRESSION_STORE,
      modTime: dosTime,
      modDate: dosDate,
      extraField,
      comment: commentBytes,
      offset: this.currentOffset
    };

    this.entries.push(processedEntry);
    this.currentOffset += 30 + nameBytes.length + extraField.length + compressedData.length;

    return [buildLocalFileHeaderChunk(processedEntry), compressedData];
  }

  /**
   * Add a file to the ZIP (sync, Node.js only)
   * @param entry - File entry
   * @returns Local file header and compressed data chunks
   */
  addFileSync(entry: ZipEntry): Uint8Array[] {
    if (this.finalized) {
      throw new Error("Cannot add files after finalizing");
    }

    const nameBytes = encodeString(entry.name);
    const commentBytes = encodeString(entry.comment ?? "");
    const modDate = entry.modTime ?? new Date();
    const { dosTime, dosDate } = dateToZipDos(modDate);
    const extraField = buildZipTimestampExtraField(modDate, this.timestamps);

    // Compress data
    const isCompressed = this.level > 0 && entry.data.length > 0;
    const compressedData = isCompressed
      ? compressSync(entry.data, { level: this.level })
      : entry.data;

    const processedEntry: ProcessedEntry = {
      name: nameBytes,
      data: entry.data,
      compressedData,
      crc: crc32(entry.data),
      compressionMethod: isCompressed ? COMPRESSION_DEFLATE : COMPRESSION_STORE,
      modTime: dosTime,
      modDate: dosDate,
      extraField,
      comment: commentBytes,
      offset: this.currentOffset
    };

    this.entries.push(processedEntry);
    this.currentOffset += 30 + nameBytes.length + extraField.length + compressedData.length;

    return [buildLocalFileHeaderChunk(processedEntry), compressedData];
  }

  /**
   * Finalize the ZIP and return central directory + end record
   * @returns Central directory and end of central directory chunks
   */
  finalize(): Uint8Array[] {
    if (this.finalized) {
      throw new Error("ZIP already finalized");
    }
    this.finalized = true;

    const chunks: Uint8Array[] = [];

    // Central directory
    for (const entry of this.entries) {
      chunks.push(buildCentralDirHeaderChunk(entry));
    }

    const centralDirSize = sumUint8ArrayLengths(chunks);

    // End of central directory
    chunks.push(
      buildEndOfCentralDirectory({
        entryCount: this.entries.length,
        centralDirSize,
        centralDirOffset: this.currentOffset,
        comment: this.zipComment
      })
    );

    return chunks;
  }

  /**
   * Get current number of entries
   */
  get entryCount(): number {
    return this.entries.length;
  }

  /**
   * Get current ZIP data size (without central directory)
   */
  get dataSize(): number {
    return this.currentOffset;
  }
}
