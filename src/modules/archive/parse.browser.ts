/**
 * ZIP Stream Parser - Browser Version
 *
 * A streaming ZIP parser for browsers using native DecompressionStream.
 * Falls back to pure JavaScript implementation for older browsers.
 * Uses the browser Duplex stream implementation for compatibility.
 */

import { Duplex, PassThrough, pipeline, concatUint8Arrays } from "../stream";
import { readUint32LE, writeUint32LE } from "./utils/binary";
import { indexOfUint8ArrayPattern } from "./utils/bytes";
import {
  scanValidatedDataDescriptor,
  type ValidatedDataDescriptorScanResult,
  autodrain,
  bufferStream,
  buildZipEntryProps,
  consumeCentralDirectoryFileHeader,
  consumeEndOfCentralDirectoryRecord,
  decodeZipEntryPath,
  type DrainStream,
  getZipEntryType,
  isFileSizeKnown,
  parseExtraField,
  type ZipExtraFields,
  readCrxHeader,
  readDataDescriptor,
  readLocalFileHeader,
  resolveZipEntryLastModifiedDateTime
} from "./parse.base";
import { inflateRaw as fallbackInflateRaw } from "./deflate-fallback";
import { ByteQueue } from "./byte-queue";
import {
  CENTRAL_DIR_HEADER_SIG,
  DATA_DESCRIPTOR_SIG,
  END_OF_CENTRAL_DIR_SIG,
  LOCAL_FILE_HEADER_SIG
} from "./zip-constants";

// =============================================================================
// Browser Support Detection
// =============================================================================

/**
 * Check if browser supports deflate-raw DecompressionStream
 */
function hasDeflateRaw(): boolean {
  try {
    // Check both typeof and globalThis to handle runtime disabling for tests
    if (typeof DecompressionStream === "undefined" || !(globalThis as any).DecompressionStream) {
      return false;
    }
    new DecompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

// =============================================================================
// Browser InflateRaw using DecompressionStream
// =============================================================================

/**
 * Duplex stream that wraps browser's native DecompressionStream.
 * Handles the "Junk found after end of compressed data" error gracefully
 * by treating it as end of stream when using data descriptors.
 *
 * Uses Duplex instead of Transform because DecompressionStream's output
 * is inherently async and doesn't fit the Transform's sync callback model.
 */
class BrowserInflateRaw extends Duplex {
  private decompressionStream: DecompressionStream;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private reading = false;
  private writeClosed = false;
  private _junkError = false;
  private _bytesIn = 0;
  private _bytesOut = 0;
  private _readingDone = false;
  private _readingDonePromise: Promise<void>;
  private _resolveReadingDone!: () => void;
  // Track pending write count for proper ordering
  private _pendingWrites = 0;
  private _writeFinishedPromise: Promise<void> | null = null;
  private _resolveWriteFinished: (() => void) | null = null;

  constructor() {
    // Pass write handler to Duplex so pipe() calls our write method
    // Also pass final handler to close the DecompressionStream when _writable ends
    super({
      write: (chunk: Uint8Array, _encoding: string, callback: (error?: Error | null) => void) => {
        this._doWrite(chunk, callback);
      },
      final: (callback: (error?: Error | null) => void) => {
        this._closeWriter(() => {
          callback();
        });
      }
    });
    this.decompressionStream = new DecompressionStream("deflate-raw");
    this.writer =
      this.decompressionStream.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    this.reader = this.decompressionStream.readable.getReader();
    this._readingDonePromise = new Promise(resolve => {
      this._resolveReadingDone = resolve;
    });
    this._startReading();
  }

  // Internal write implementation
  private _doWrite(chunk: Uint8Array, callback?: (error?: Error | null) => void): void {
    if (this._junkError) {
      // Already got junk error, don't write more
      if (callback) {
        callback();
      }
      return;
    }

    this._bytesIn += chunk.length;
    this._pendingWrites++;

    this.writer
      .write(chunk)
      .then(() => {
        this._pendingWrites--;
        if (this._pendingWrites === 0 && this._resolveWriteFinished) {
          this._resolveWriteFinished();
        }
        if (callback) {
          callback();
        }
      })
      .catch(e => {
        this._pendingWrites--;
        if (this._pendingWrites === 0 && this._resolveWriteFinished) {
          this._resolveWriteFinished();
        }
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("Junk") || msg.includes("junk")) {
          this._junkError = true;
          if (callback) {
            callback();
          }
        } else {
          if (callback) {
            callback(e);
          } else {
            this.emit("error", e);
          }
        }
      });
  }

  private async _startReading(): Promise<void> {
    if (this.reading) {
      return;
    }
    this.reading = true;

    try {
      while (true) {
        const { done, value } = await this.reader.read();
        if (done) {
          break;
        }
        this._bytesOut += value.length;
        // Directly push to the readable side of Duplex
        this.push(value);
      }
    } catch (e) {
      // "Junk found after end of compressed data" is expected when using data descriptors
      // because we can't know the exact compressed size upfront
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("Junk") || msg.includes("junk")) {
        this._junkError = true;
        // This is OK - we've read all decompressed data
      } else {
        // Re-throw other errors
        this.emit("error", e);
      }
    } finally {
      this._readingDone = true;
      this._resolveReadingDone();
      // Signal end of readable side
      this.push(null);
    }
  }

  // Override write to feed data into DecompressionStream
  override write(
    chunk: Uint8Array,
    encodingOrCallback?: string | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void
  ): boolean {
    // Handle overload
    let cb: ((error?: Error | null) => void) | undefined;
    if (typeof encodingOrCallback === "function") {
      cb = encodingOrCallback;
    } else {
      cb = callback;
    }

    this._doWrite(chunk, cb);
    return true;
  }

  // Override end to close the DecompressionStream writer
  override end(
    chunkOrCallback?: Uint8Array | (() => void),
    encodingOrCallback?: string | (() => void),
    callback?: () => void
  ): this {
    // Handle overloads
    let chunk: Uint8Array | undefined;
    let cb: (() => void) | undefined;

    if (typeof chunkOrCallback === "function") {
      cb = chunkOrCallback;
    } else if (chunkOrCallback !== undefined) {
      chunk = chunkOrCallback;
      if (typeof encodingOrCallback === "function") {
        cb = encodingOrCallback;
      } else {
        cb = callback;
      }
    }

    // Write final chunk if provided
    if (chunk) {
      this.write(chunk, () => {
        this._closeWriter(cb);
      });
    } else {
      this._closeWriter(cb);
    }

    return this;
  }

  private _closeWriter(callback?: () => void): void {
    if (this.writeClosed) {
      this._readingDonePromise.then(() => {
        if (callback) {
          callback();
        }
      });
      return;
    }
    this.writeClosed = true;

    // Wait for pending writes to complete before closing
    const waitForWrites =
      this._pendingWrites > 0
        ? new Promise<void>(resolve => {
            this._writeFinishedPromise = new Promise(r => {
              this._resolveWriteFinished = r;
            });
            this._writeFinishedPromise.then(resolve);
          })
        : Promise.resolve();

    waitForWrites
      .then(() => this.writer.close())
      .catch(() => {})
      .finally(() => {
        this._readingDonePromise.then(() => {
          if (callback) {
            callback();
          }
          this.emit("finish");
        });
      });
  }

  override destroy(error?: Error | null): this {
    if (!this.writeClosed) {
      this.writer.abort(error || undefined).catch(() => {});
    }
    this.reader.cancel(error || undefined).catch(() => {});
    return super.destroy(error);
  }
}

// =============================================================================
// Fallback InflateRaw for browsers without DecompressionStream
// =============================================================================

/**
 * Fallback Inflate that buffers all data, then decompresses at end.
 * Used for older browsers without native DecompressionStream support.
 */
class FallbackInflateRaw extends Duplex {
  private chunks: Uint8Array[] = [];
  private _finished = false;

  constructor() {
    super({
      write: (chunk: Uint8Array, _encoding: string, callback: (error?: Error | null) => void) => {
        if (this._finished) {
          callback(new Error("write after end"));
          return;
        }
        this.chunks.push(chunk);
        callback();
      },
      final: (callback: (error?: Error | null) => void) => {
        this._decompress(callback);
      }
    });
  }

  private _decompress(callback: (error?: Error | null) => void): void {
    try {
      // Combine all chunks
      const data = concatUint8Arrays(this.chunks);

      // Decompress using fallback
      const decompressed = fallbackInflateRaw(data);
      this.push(decompressed);
      this.push(null);
      this._finished = true;
      callback();
    } catch (err) {
      callback(err instanceof Error ? err : new Error(String(err)));
    }
  }

  override destroy(error?: Error | null): this {
    this._finished = true;
    this.chunks = [];
    return super.destroy(error);
  }
}

// =============================================================================
// Factory function with fallback
// =============================================================================

function createInflateRaw(): Duplex {
  if (hasDeflateRaw()) {
    return new BrowserInflateRaw();
  } else {
    return new FallbackInflateRaw();
  }
}

// =============================================================================
// Utilities
// =============================================================================

const endDirectorySignature = writeUint32LE(END_OF_CENTRAL_DIR_SIG);
const dataDescriptorSignature = writeUint32LE(DATA_DESCRIPTOR_SIG);

// =============================================================================
// Types
// =============================================================================

export interface ParseOptions {
  verbose?: boolean;
  forceStream?: boolean;
}

export interface CrxHeader {
  version: number | null;
  pubKeyLength: number | null;
  signatureLength: number | null;
  publicKey?: Uint8Array;
  signature?: Uint8Array;
}

export interface EntryVars {
  versionsNeededToExtract: number | null;
  flags: number | null;
  compressionMethod: number | null;
  lastModifiedTime: number | null;
  lastModifiedDate: number | null;
  crc32: number | null;
  compressedSize: number;
  uncompressedSize: number;
  fileNameLength: number | null;
  extraFieldLength: number | null;
  lastModifiedDateTime?: Date;
  crxHeader?: CrxHeader;
}

export interface EntryProps {
  path: string;
  pathBuffer: Uint8Array;
  flags: { isUnicode: boolean };
}

export interface ZipEntry extends PassThrough {
  path: string;
  props: EntryProps;
  type: "Directory" | "File";
  vars: EntryVars;
  extraFields: ZipExtraFields;
  size?: number;
  __autodraining?: boolean;
  autodrain: () => DrainStream;
  buffer: () => Promise<Uint8Array>;
}

// =============================================================================
// Parse Class - Browser Version (extends Duplex)
// =============================================================================

/**
 * ZIP Stream Parser for browsers.
 *
 * Extends Duplex to be compatible with stream.pipe(zip) pattern.
 * - Writable side: accepts ZIP data
 * - Readable side: emits ZipEntry objects
 */
export class Parse extends Duplex {
  private _opts: ParseOptions;
  private readonly _buffer = new ByteQueue();
  private _finished = false;
  private _pendingResolve?: () => void;
  private _reachedCD = false;
  private _parsingDone: Promise<void>;
  private _resolveParsingDone!: () => void;
  private _rejectParsingDone!: (err: Error) => void;

  crxHeader?: CrxHeader;
  __emittedError?: Error;

  constructor(opts: ParseOptions = {}) {
    super({
      objectMode: true,
      write: (chunk: Uint8Array, _encoding: string, callback: (err?: Error | null) => void) => {
        this._handleWrite(chunk);
        callback();
      },
      final: (callback: (err?: Error | null) => void) => {
        this._finished = true;
        this._wakeUp();
        this.emit("data-available");
        this._parsingDone.then(() => callback()).catch(callback);
      }
    });

    this._opts = opts;

    this._parsingDone = new Promise((resolve, reject) => {
      this._resolveParsingDone = resolve;
      this._rejectParsingDone = reject;
    });

    this.on("finish", () => {
      this.emit("close");
    });

    queueMicrotask(() => {
      this._readRecord()
        .then(() => {
          this._resolveParsingDone();
        })
        .catch((e: Error) => {
          if (!this.__emittedError || this.__emittedError !== e) {
            this.__emittedError = e;
            this.emit("error", e);
          }
          this._rejectParsingDone(e);
        });
    });
  }

  private _handleWrite(chunk: Uint8Array): void {
    this._buffer.append(chunk);
    this._wakeUp();
    this.emit("data-available");
  }

  private _wakeUp(): void {
    if (this._pendingResolve) {
      const resolve = this._pendingResolve;
      this._pendingResolve = undefined;
      resolve();
    }
  }

  private _waitForData(): Promise<void> {
    return new Promise(resolve => {
      this._pendingResolve = resolve;
    });
  }

  private async _pull(length: number): Promise<Uint8Array> {
    if (length === 0) {
      return new Uint8Array(0);
    }

    while (this._buffer.length < length) {
      if (this._finished) {
        if (this._buffer.length > 0) {
          const data = this._buffer.read(this._buffer.length);
          return data;
        }
        throw new Error("FILE_ENDED");
      }
      await this._waitForData();
    }

    return this._buffer.read(length);
  }

  private async _pullUntil(pattern: Uint8Array, includeEof = false): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let searchFrom = 0;
    const overlap = Math.max(0, pattern.length - 1);

    while (true) {
      const view = this._buffer.view();
      const match = indexOfUint8ArrayPattern(view, pattern, searchFrom);

      if (match !== -1) {
        const toRead = match + (includeEof ? pattern.length : 0);
        if (toRead > 0) {
          chunks.push(this._buffer.read(toRead));
        }
        return concatUint8Arrays(chunks);
      }

      // No match yet. Avoid rescanning bytes that can't start a match.
      searchFrom = Math.max(searchFrom, Math.max(0, view.length - overlap));

      if (this._finished) {
        throw new Error("FILE_ENDED");
      }

      const safeLen = Math.max(0, this._buffer.length - pattern.length);
      if (safeLen > 0) {
        chunks.push(this._buffer.read(safeLen));
        searchFrom = Math.max(0, searchFrom - safeLen);
      }

      await this._waitForData();
    }
  }

  private _stream(length: number): PassThrough {
    const output = new PassThrough();
    let remaining = length;
    let done = false;

    const pull = (): void => {
      if (done) {
        return;
      }

      while (remaining > 0 && this._buffer.length > 0) {
        const toRead = Math.min(remaining, this._buffer.length);
        const chunk = this._buffer.read(toRead);
        remaining -= toRead;
        output.write(chunk);
      }

      if (remaining === 0) {
        done = true;
        this.removeListener("data-available", pull);
        output.end();
      } else if (this._finished) {
        done = true;
        this.removeListener("data-available", pull);
        output.destroy(new Error("FILE_ENDED"));
      }
    };

    this.on("data-available", pull);
    queueMicrotask(() => pull());
    return output;
  }

  private _streamUntilDataDescriptor(): {
    output: PassThrough;
    compressedSizePromise: Promise<number>;
  } {
    const output = new PassThrough();
    const dataDescSig = dataDescriptorSignature;
    let done = false;
    let bytesEmitted = 0;
    let searchFrom = 0;
    const scanResult: ValidatedDataDescriptorScanResult = { foundIndex: -1, nextSearchFrom: 0 };
    // Keep enough bytes to validate: descriptor(16) + next record sig(4) = 20.
    // Signature split across chunks is handled by the scan cursor overlap.
    const keepTailBytes = 20;
    let resolveSize: (size: number) => void;
    const compressedSizePromise = new Promise<number>(resolve => {
      resolveSize = resolve;
    });

    const pull = (): void => {
      if (done) {
        return;
      }

      while (this._buffer.length > 0) {
        const view = this._buffer.view();
        scanValidatedDataDescriptor(view, dataDescSig, bytesEmitted, searchFrom, scanResult);
        const foundIndex = scanResult.foundIndex;
        searchFrom = scanResult.nextSearchFrom;

        if (foundIndex !== -1) {
          if (foundIndex > 0) {
            output.write(this._buffer.read(foundIndex));
            bytesEmitted += foundIndex;
            searchFrom = Math.max(0, searchFrom - foundIndex);
          }
          done = true;
          this.removeListener("data-available", pull);
          output.end();
          resolveSize(bytesEmitted);
          return;
        }

        const flushLen = Math.max(0, view.length - keepTailBytes);
        if (flushLen > 0) {
          output.write(this._buffer.read(flushLen));
          bytesEmitted += flushLen;
          searchFrom = Math.max(0, searchFrom - flushLen);
          return;
        }

        break;
      }

      if (this._finished) {
        done = true;
        this.removeListener("data-available", pull);
        output.destroy(new Error("FILE_ENDED: Data descriptor not found"));
        return;
      }

      // Need more data.
    };

    this.on("data-available", pull);
    queueMicrotask(() => pull());
    return { output, compressedSizePromise };
  }

  private async _readRecord(): Promise<void> {
    const data = await this._pull(4);
    if (data.length === 0) {
      return;
    }

    const signature = readUint32LE(data, 0);

    switch (signature) {
      case 0x34327243:
        await this._readCrxHeader();
        return this._readRecord();

      case LOCAL_FILE_HEADER_SIG:
        await this._readFile();
        return this._readRecord();

      case CENTRAL_DIR_HEADER_SIG:
        this._reachedCD = true;
        await this._readCentralDirectoryFileHeader();
        return this._readRecord();

      case END_OF_CENTRAL_DIR_SIG:
        await this._readEndOfCentralDirectoryRecord();
        return;

      default:
        if (this._reachedCD) {
          await this._pullUntil(endDirectorySignature, true);
          await this._readEndOfCentralDirectoryRecord();
          return;
        }
        throw new Error("invalid signature: 0x" + signature.toString(16));
    }
  }

  private async _readCrxHeader(): Promise<void> {
    this.crxHeader = await readCrxHeader(async length => this._pull(length));
    this.emit("crx-header", this.crxHeader);
  }

  private async _readFile(): Promise<void> {
    const {
      vars: headerVars,
      fileNameBuffer,
      extraFieldData
    } = await readLocalFileHeader(async length => this._pull(length));
    const vars = headerVars as unknown as EntryVars;

    if (this.crxHeader) {
      vars.crxHeader = this.crxHeader;
    }

    const fileName = decodeZipEntryPath(fileNameBuffer);
    const extra = parseExtraField(extraFieldData, vars);
    vars.lastModifiedDateTime = resolveZipEntryLastModifiedDateTime(vars, extra);

    const entry = new PassThrough() as ZipEntry;
    let autodraining = false;

    entry.path = fileName;
    entry.props = buildZipEntryProps(fileName, fileNameBuffer, vars.flags) as EntryProps;
    entry.type = getZipEntryType(fileName, vars.uncompressedSize);
    entry.vars = vars;
    entry.extraFields = extra;

    entry.autodrain = function () {
      autodraining = true;
      return autodrain(entry as any);
    };

    entry.buffer = () => bufferStream(entry as any);

    if (this._opts.verbose) {
      if (entry.type === "Directory") {
        console.log("   creating:", fileName);
      } else if (vars.compressionMethod === 0) {
        console.log(" extracting:", fileName);
      } else {
        console.log("  inflating:", fileName);
      }
    }

    const fileSizeKnown = isFileSizeKnown(vars.flags, vars.compressedSize);

    entry.__autodraining = autodraining;
    const inflater =
      vars.compressionMethod && !autodraining ? createInflateRaw() : new PassThrough();

    let pipelinePromise: Promise<void>;

    if (fileSizeKnown) {
      entry.size = vars.uncompressedSize;
      pipelinePromise = pipeline(
        this._stream(vars.compressedSize) as any,
        inflater as any,
        entry as any
      ) as Promise<void>;
    } else {
      const { output, compressedSizePromise } = this._streamUntilDataDescriptor();
      pipelinePromise = (
        pipeline(output as any, inflater as any, entry as any) as Promise<void>
      ).then(async () => {
        await compressedSizePromise;
        await this._processDataDescriptor(entry);
      });
    }

    if (this._opts.forceStream) {
      this.push(entry);
    } else {
      this.emit("entry", entry);
    }

    await pipelinePromise;
  }

  private async _processDataDescriptor(entry: ZipEntry): Promise<void> {
    const vars = await readDataDescriptor(async length => this._pull(length));
    entry.size = vars.uncompressedSize || 0;
  }

  private async _readCentralDirectoryFileHeader(): Promise<void> {
    await consumeCentralDirectoryFileHeader(async length => this._pull(length));
  }

  private async _readEndOfCentralDirectoryRecord(): Promise<void> {
    await consumeEndOfCentralDirectoryRecord(async length => this._pull(length));
    this.push(null);
  }

  promise(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.on("finish", resolve);
      this.on("end", resolve);
      this.on("error", reject);
    });
  }
}

export function createParse(opts?: ParseOptions): Parse {
  return new Parse(opts);
}

// Export hasDeflateRaw for testing
export { hasDeflateRaw };
