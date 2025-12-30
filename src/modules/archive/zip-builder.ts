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
  buildZipTimestampExtraField,
  dateToZipDos,
  type ZipTimestampMode
} from "./utils/timestamps";
import { encodeUtf8 } from "./utils/text";
import {
  CENTRAL_DIR_HEADER_SIG,
  COMPRESSION_DEFLATE,
  COMPRESSION_STORE,
  END_OF_CENTRAL_DIR_SIG,
  FLAG_UTF8,
  LOCAL_FILE_HEADER_SIG,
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

/**
 * Build Local File Header (30 bytes + filename + extra)
 */
function buildLocalFileHeader(entry: ProcessedEntry): Uint8Array {
  const header = new Uint8Array(30 + entry.name.length + entry.extraField.length);
  const view = new DataView(header.buffer);

  view.setUint32(0, LOCAL_FILE_HEADER_SIG, true); // Signature
  view.setUint16(4, VERSION_NEEDED, true); // Version needed to extract
  view.setUint16(6, FLAG_UTF8, true); // General purpose bit flag (UTF-8 names)
  view.setUint16(8, entry.compressionMethod, true); // Compression method
  view.setUint16(10, entry.modTime, true); // Last mod time
  view.setUint16(12, entry.modDate, true); // Last mod date
  view.setUint32(14, entry.crc, true); // CRC-32
  view.setUint32(18, entry.compressedData.length, true); // Compressed size
  view.setUint32(22, entry.data.length, true); // Uncompressed size
  view.setUint16(26, entry.name.length, true); // Filename length
  view.setUint16(28, entry.extraField.length, true); // Extra field length

  header.set(entry.name, 30);
  if (entry.extraField.length > 0) {
    header.set(entry.extraField, 30 + entry.name.length);
  }

  return header;
}

/**
 * Build Central Directory Header (46 bytes + filename + extra + comment)
 */
function buildCentralDirHeader(entry: ProcessedEntry): Uint8Array {
  const header = new Uint8Array(
    46 + entry.name.length + entry.extraField.length + entry.comment.length
  );
  const view = new DataView(header.buffer);

  view.setUint32(0, CENTRAL_DIR_HEADER_SIG, true); // Signature
  view.setUint16(4, VERSION_MADE_BY, true); // Version made by
  view.setUint16(6, VERSION_NEEDED, true); // Version needed to extract
  view.setUint16(8, FLAG_UTF8, true); // General purpose bit flag (UTF-8 names)
  view.setUint16(10, entry.compressionMethod, true); // Compression method
  view.setUint16(12, entry.modTime, true); // Last mod time
  view.setUint16(14, entry.modDate, true); // Last mod date
  view.setUint32(16, entry.crc, true); // CRC-32
  view.setUint32(20, entry.compressedData.length, true); // Compressed size
  view.setUint32(24, entry.data.length, true); // Uncompressed size
  view.setUint16(28, entry.name.length, true); // Filename length
  view.setUint16(30, entry.extraField.length, true); // Extra field length
  view.setUint16(32, entry.comment.length, true); // Comment length
  view.setUint16(34, 0, true); // Disk number start
  view.setUint16(36, 0, true); // Internal file attributes
  view.setUint32(38, 0, true); // External file attributes
  view.setUint32(42, entry.offset, true); // Relative offset of local header

  header.set(entry.name, 46);
  if (entry.extraField.length > 0) {
    header.set(entry.extraField, 46 + entry.name.length);
  }
  if (entry.comment.length > 0) {
    header.set(entry.comment, 46 + entry.name.length + entry.extraField.length);
  }

  return header;
}

/**
 * Build End of Central Directory Record (22 bytes + comment)
 */
function buildEndOfCentralDir(
  entryCount: number,
  centralDirSize: number,
  centralDirOffset: number,
  comment: Uint8Array
): Uint8Array {
  const record = new Uint8Array(22 + comment.length);
  const view = new DataView(record.buffer);

  view.setUint32(0, END_OF_CENTRAL_DIR_SIG, true); // Signature
  view.setUint16(4, 0, true); // Number of this disk
  view.setUint16(6, 0, true); // Disk where central dir starts
  view.setUint16(8, entryCount, true); // Number of entries on this disk
  view.setUint16(10, entryCount, true); // Total number of entries
  view.setUint32(12, centralDirSize, true); // Size of central directory
  view.setUint32(16, centralDirOffset, true); // Offset of central directory
  view.setUint16(20, comment.length, true); // Comment length

  if (comment.length > 0) {
    record.set(comment, 22);
  }

  return record;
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
    chunks.push(buildLocalFileHeader(entry));
    chunks.push(entry.compressedData);
  }

  const centralDirOffset = currentOffset;

  // Central directory
  const centralDirChunks: Uint8Array[] = [];
  for (const entry of processedEntries) {
    centralDirChunks.push(buildCentralDirHeader(entry));
  }
  chunks.push(...centralDirChunks);

  const centralDirSize = sumUint8ArrayLengths(centralDirChunks);

  // End of central directory
  chunks.push(
    buildEndOfCentralDir(processedEntries.length, centralDirSize, centralDirOffset, zipComment)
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
    chunks.push(buildLocalFileHeader(entry));
    chunks.push(entry.compressedData);
  }

  const centralDirOffset = currentOffset;

  // Central directory
  const centralDirChunks: Uint8Array[] = [];
  for (const entry of processedEntries) {
    centralDirChunks.push(buildCentralDirHeader(entry));
  }
  chunks.push(...centralDirChunks);

  const centralDirSize = sumUint8ArrayLengths(centralDirChunks);

  // End of central directory
  chunks.push(
    buildEndOfCentralDir(processedEntries.length, centralDirSize, centralDirOffset, zipComment)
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

    return [buildLocalFileHeader(processedEntry), compressedData];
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

    return [buildLocalFileHeader(processedEntry), compressedData];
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
      chunks.push(buildCentralDirHeader(entry));
    }

    const centralDirSize = sumUint8ArrayLengths(chunks);

    // End of central directory
    chunks.push(
      buildEndOfCentralDir(this.entries.length, centralDirSize, this.currentOffset, this.zipComment)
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
