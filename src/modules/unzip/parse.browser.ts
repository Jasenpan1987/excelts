/**
 * ZIP Stream Parser - Browser Version
 *
 * A streaming ZIP parser for browsers using native DecompressionStream.
 * Falls back to pure JavaScript implementation for older browsers.
 * Uses the browser Duplex stream implementation for compatibility.
 *
 * Original source: https://github.com/ZJONSSON/node-unzipper
 * License: MIT
 */

import { Duplex, PassThrough, pipeline, concatUint8Arrays } from "../stream/streams";
import { NoopStream } from "./noop-stream";
import { bufferStream } from "./buffer-stream";
import { parseExtraField, type ExtraField } from "./parse-extra-field";
import { parseDateTime } from "./parse-datetime";
import { parse as parseBuffer } from "./parse-buffer";
import { inflateRaw as fallbackInflateRaw } from "../zip/deflate-fallback";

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
      const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
      const data = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of this.chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }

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

function writeUInt32LE(value: number): Uint8Array {
  const arr = new Uint8Array(4);
  const view = new DataView(arr.buffer);
  view.setUint32(0, value, true);
  return arr;
}

function readUInt32LE(arr: Uint8Array, offset: number): number {
  const view = new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  return view.getUint32(offset, true);
}

function indexOf(buffer: Uint8Array, pattern: Uint8Array): number {
  const bufLen = buffer.length;
  const patLen = pattern.length;
  if (patLen === 0) {
    return 0;
  }
  if (patLen > bufLen) {
    return -1;
  }

  outer: for (let i = 0; i <= bufLen - patLen; i++) {
    for (let j = 0; j < patLen; j++) {
      if (buffer[i + j] !== pattern[j]) {
        continue outer;
      }
    }
    return i;
  }
  return -1;
}

const endDirectorySignature = writeUInt32LE(0x06054b50);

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
  extra: ExtraField;
  size?: number;
  __autodraining?: boolean;
  autodrain: () => NoopStream & { promise: () => Promise<void> };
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
  private _buffer: Uint8Array = new Uint8Array(0);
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
        this.emit("data-available"); // Signal stream/streamUntil that we're done
        // Don't call callback immediately - wait for parsing to complete
        this._parsingDone.then(() => callback()).catch(callback);
      }
    });

    this._opts = opts;

    // Create promise to track parsing completion
    this._parsingDone = new Promise((resolve, reject) => {
      this._resolveParsingDone = resolve;
      this._rejectParsingDone = reject;
    });

    // Forward finish event
    this.on("finish", () => {
      this.emit("close");
    });

    // Start parsing loop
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

  // ---------------------------------------------------------------------------
  // Write handling
  // ---------------------------------------------------------------------------

  private _handleWrite(chunk: Uint8Array): void {
    this._buffer = concatUint8Arrays([this._buffer, chunk]);
    this._wakeUp();
    // Emit event for stream() and streamUntil() listeners
    this.emit("data-available");
  }

  private _wakeUp(): void {
    if (this._pendingResolve) {
      const resolve = this._pendingResolve;
      this._pendingResolve = undefined;
      resolve();
    }
  }

  // ---------------------------------------------------------------------------
  // Buffer Management
  // ---------------------------------------------------------------------------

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
          const data = this._buffer;
          this._buffer = new Uint8Array(0);
          return data;
        }
        throw new Error("FILE_ENDED");
      }
      await this._waitForData();
    }

    const data = this._buffer.subarray(0, length);
    this._buffer = this._buffer.subarray(length);
    return data;
  }

  private async _pullUntil(pattern: Uint8Array, includeEof = false): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];

    while (true) {
      const match = indexOf(this._buffer, pattern);

      if (match !== -1) {
        const endPos = includeEof ? match + pattern.length : match;
        if (endPos > 0) {
          chunks.push(this._buffer.subarray(0, endPos));
        }
        this._buffer = this._buffer.subarray(includeEof ? match + pattern.length : match);
        return concatUint8Arrays(chunks);
      }

      if (this._finished) {
        throw new Error("FILE_ENDED");
      }

      const safeLen = Math.max(0, this._buffer.length - pattern.length);
      if (safeLen > 0) {
        chunks.push(this._buffer.subarray(0, safeLen));
        this._buffer = this._buffer.subarray(safeLen);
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
        const chunk = this._buffer.subarray(0, toRead);
        this._buffer = this._buffer.subarray(toRead);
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
    // Delay first pull to allow pipeline to set up
    queueMicrotask(() => pull());
    return output;
  }

  /**
   * Stream data until the next ZIP entry or central directory is found.
   * This is more reliable than searching for data descriptor signature,
   * because the data descriptor signature might appear in compressed data.
   *
   * The inflater will handle the extra data (data descriptor + padding) gracefully
   * by detecting the deflate stream end and ignoring junk.
   */
  private _streamUntilNextEntry(): PassThrough {
    const output = new PassThrough();
    // Search for next local file header (PK\x03\x04) or central directory (PK\x01\x02)
    let done = false;

    const pull = (): void => {
      if (done) {
        return;
      }

      // Look for next ZIP signature (local file or central directory)
      let matchPos = -1;
      let _matchType = "";

      for (let i = 0; i <= this._buffer.length - 4; i++) {
        if (this._buffer[i] === 0x50 && this._buffer[i + 1] === 0x4b) {
          if (this._buffer[i + 2] === 0x03 && this._buffer[i + 3] === 0x04) {
            // Local file header - but skip if it's at position 0 (current entry)
            // We need to find it after the data descriptor (16 bytes minimum)
            if (i >= 16) {
              matchPos = i;
              _matchType = "local";
              break;
            }
          } else if (this._buffer[i + 2] === 0x01 && this._buffer[i + 3] === 0x02) {
            // Central directory
            if (i >= 16) {
              matchPos = i;
              _matchType = "central";
              break;
            }
          }
        }
      }

      if (matchPos !== -1) {
        // Found next entry, output everything before data descriptor
        // Data descriptor is 16 bytes before the next signature
        const dataDescStart = matchPos - 16;

        if (dataDescStart > 0) {
          output.write(this._buffer.subarray(0, dataDescStart));
        }
        this._buffer = this._buffer.subarray(dataDescStart);
        done = true;
        this.removeListener("data-available", pull);
        output.end();
        return;
      }

      if (this._finished) {
        // At end of file, look for data descriptor signature
        const dataDescSig = new Uint8Array([0x50, 0x4b, 0x07, 0x08]);
        for (let i = 0; i <= this._buffer.length - 4; i++) {
          if (
            this._buffer[i] === dataDescSig[0] &&
            this._buffer[i + 1] === dataDescSig[1] &&
            this._buffer[i + 2] === dataDescSig[2] &&
            this._buffer[i + 3] === dataDescSig[3]
          ) {
            if (i > 0) {
              output.write(this._buffer.subarray(0, i));
            }
            this._buffer = this._buffer.subarray(i);
            done = true;
            this.removeListener("data-available", pull);
            output.end();
            return;
          }
        }
        // No data descriptor found, output everything
        done = true;
        this.removeListener("data-available", pull);
        output.destroy(new Error("FILE_ENDED"));
        return;
      }

      // Output safe data (keep enough for potential signature)
      const safeLen = Math.max(0, this._buffer.length - 20);
      if (safeLen > 0) {
        output.write(this._buffer.subarray(0, safeLen));
        this._buffer = this._buffer.subarray(safeLen);
      }
    };

    this.on("data-available", pull);
    queueMicrotask(() => pull());
    return output;
  }

  /**
   * Stream data until the data descriptor signature (0x08074b50) is found.
   * This is a simplified version that matches Node.js behavior.
   * The data descriptor signature might appear in compressed data, but
   * the probability is low and we handle it the same way as Node.js does.
   */
  private _streamUntilDataDescriptor(): {
    output: PassThrough;
    compressedSizePromise: Promise<number>;
  } {
    const output = new PassThrough();
    const dataDescSig = writeUInt32LE(0x08074b50);
    let done = false;
    let resolveSize: (size: number) => void;
    const compressedSizePromise = new Promise<number>(resolve => {
      resolveSize = resolve;
    });

    const pull = (): void => {
      if (done) {
        return;
      }

      // Look for data descriptor signature
      const match = indexOf(this._buffer, dataDescSig);

      if (match !== -1) {
        // Found data descriptor signature
        if (match > 0) {
          output.write(this._buffer.subarray(0, match));
        }
        this._buffer = this._buffer.subarray(match);
        done = true;
        this.removeListener("data-available", pull);
        output.end();
        // Resolve with the match position as compressed size
        resolveSize(match);
        return;
      }

      if (this._finished) {
        // File ended without finding data descriptor
        done = true;
        this.removeListener("data-available", pull);
        output.destroy(new Error("FILE_ENDED: Data descriptor not found"));
        return;
      }

      // No match found yet, output safe data (keep potential signature bytes)
      const safeLen = Math.max(0, this._buffer.length - dataDescSig.length);
      if (safeLen > 0) {
        output.write(this._buffer.subarray(0, safeLen));
        this._buffer = this._buffer.subarray(safeLen);
      }
    };

    this.on("data-available", pull);
    queueMicrotask(() => pull());
    return { output, compressedSizePromise };
  }

  private _streamUntil(pattern: Uint8Array): PassThrough {
    const output = new PassThrough();
    let done = false;

    const pull = (): void => {
      if (done) {
        return;
      }

      const match = indexOf(this._buffer, pattern);

      if (match !== -1) {
        if (match > 0) {
          output.write(this._buffer.subarray(0, match));
        }
        this._buffer = this._buffer.subarray(match);
        done = true;
        this.removeListener("data-available", pull);
        output.end();
        return;
      }

      if (this._finished) {
        done = true;
        this.removeListener("data-available", pull);
        output.destroy(new Error("FILE_ENDED"));
        return;
      }

      // Output all data except pattern length to avoid splitting pattern
      const safeLen = Math.max(0, this._buffer.length - pattern.length);
      if (safeLen > 0) {
        output.write(this._buffer.subarray(0, safeLen));
        this._buffer = this._buffer.subarray(safeLen);
      }
    };

    this.on("data-available", pull);
    // Delay first pull to allow pipeline to set up
    queueMicrotask(() => pull());
    return output;
  }

  // ---------------------------------------------------------------------------
  // ZIP Parsing
  // ---------------------------------------------------------------------------

  private async _readRecord(): Promise<void> {
    const data = await this._pull(4);
    if (data.length === 0) {
      return;
    }

    const signature = readUInt32LE(data, 0);

    switch (signature) {
      case 0x34327243: // CRX
        await this._readCrxHeader();
        return this._readRecord();

      case 0x04034b50: // Local file header
        await this._readFile();
        return this._readRecord();

      case 0x02014b50: // Central directory
        this._reachedCD = true;
        await this._readCentralDirectoryFileHeader();
        return this._readRecord();

      case 0x06054b50: // End of central directory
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
    const data = await this._pull(12);
    this.crxHeader = parseBuffer(data, [
      ["version", 4],
      ["pubKeyLength", 4],
      ["signatureLength", 4]
    ]) as unknown as CrxHeader;

    const keyAndSig = await this._pull(
      (this.crxHeader.pubKeyLength || 0) + (this.crxHeader.signatureLength || 0)
    );
    this.crxHeader.publicKey = keyAndSig.subarray(0, this.crxHeader.pubKeyLength || 0);
    this.crxHeader.signature = keyAndSig.subarray(this.crxHeader.pubKeyLength || 0);
    this.emit("crx-header", this.crxHeader);
  }

  private async _readFile(): Promise<void> {
    const headerData = await this._pull(26);
    const vars = parseBuffer(headerData, [
      ["versionsNeededToExtract", 2],
      ["flags", 2],
      ["compressionMethod", 2],
      ["lastModifiedTime", 2],
      ["lastModifiedDate", 2],
      ["crc32", 4],
      ["compressedSize", 4],
      ["uncompressedSize", 4],
      ["fileNameLength", 2],
      ["extraFieldLength", 2]
    ]) as unknown as EntryVars;

    vars.lastModifiedDateTime = parseDateTime(
      vars.lastModifiedDate || 0,
      vars.lastModifiedTime || 0
    );

    if (this.crxHeader) {
      vars.crxHeader = this.crxHeader;
    }

    const fileNameBuffer = await this._pull(vars.fileNameLength || 0);
    const fileName = new TextDecoder().decode(fileNameBuffer);

    const extraFieldData = await this._pull(vars.extraFieldLength || 0);
    const extra = parseExtraField(extraFieldData, vars);

    // Create entry
    const entry = new PassThrough() as ZipEntry;
    let autodraining = false;

    entry.path = fileName;
    entry.props = {
      path: fileName,
      pathBuffer: fileNameBuffer,
      flags: { isUnicode: ((vars.flags || 0) & 0x800) !== 0 }
    };
    entry.type = vars.uncompressedSize === 0 && /[/\\]$/.test(fileName) ? "Directory" : "File";
    entry.vars = vars;
    entry.extra = extra;

    entry.autodrain = function () {
      autodraining = true;
      // Use type assertion for cross-platform compatibility
      const draining = (entry as any).pipe(new NoopStream()) as NoopStream & {
        promise: () => Promise<void>;
      };
      draining.promise = () =>
        new Promise<void>((resolve, reject) => {
          draining.on("finish", resolve);
          draining.on("error", reject);
        });
      return draining;
    };

    // Use type assertion for cross-platform compatibility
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

    // Read file content setup
    const hasDataDescriptor = ((vars.flags || 0) & 0x08) !== 0;
    const fileSizeKnown = !hasDataDescriptor || vars.compressedSize > 0;

    entry.__autodraining = autodraining;
    const inflater =
      vars.compressionMethod && !autodraining ? createInflateRaw() : new PassThrough();

    // Start pipeline BEFORE emitting entry, so data flows when user consumes entry
    // But don't await yet - we need to emit entry first so user can start listening
    let pipelinePromise: Promise<void>;

    if (fileSizeKnown) {
      entry.size = vars.uncompressedSize;
      // Use type assertion for cross-platform compatibility
      pipelinePromise = pipeline(
        this._stream(vars.compressedSize) as any,
        inflater as any,
        entry as any
      ) as Promise<void>;
    } else {
      // Use the smart data descriptor finder that validates the compressed size
      const { output, compressedSizePromise } = this._streamUntilDataDescriptor();
      // Use type assertion for cross-platform compatibility
      pipelinePromise = (
        pipeline(output as any, inflater as any, entry as any) as Promise<void>
      ).then(async () => {
        await compressedSizePromise; // Wait for data descriptor to be found
        await this._processDataDescriptor(entry);
      });
    }

    // Push entry to readable side - data is already flowing through pipeline
    if (this._opts.forceStream) {
      this.push(entry);
    } else {
      this.emit("entry", entry);
    }

    // Now wait for pipeline to complete before processing next entry
    await pipelinePromise;
  }

  private async _processDataDescriptor(entry: ZipEntry): Promise<void> {
    const data = await this._pull(16);
    const vars = parseBuffer(data, [
      ["dataDescriptorSignature", 4],
      ["crc32", 4],
      ["compressedSize", 4],
      ["uncompressedSize", 4]
    ]);
    entry.size = vars.uncompressedSize || 0;
  }

  private async _readCentralDirectoryFileHeader(): Promise<void> {
    const data = await this._pull(42);
    const vars = parseBuffer(data, [
      ["versionMadeBy", 2],
      ["versionsNeededToExtract", 2],
      ["flags", 2],
      ["compressionMethod", 2],
      ["lastModifiedTime", 2],
      ["lastModifiedDate", 2],
      ["crc32", 4],
      ["compressedSize", 4],
      ["uncompressedSize", 4],
      ["fileNameLength", 2],
      ["extraFieldLength", 2],
      ["fileCommentLength", 2],
      ["diskNumber", 2],
      ["internalFileAttributes", 2],
      ["externalFileAttributes", 4],
      ["offsetToLocalFileHeader", 4]
    ]);

    await this._pull(vars.fileNameLength || 0);
    await this._pull(vars.extraFieldLength || 0);
    await this._pull(vars.fileCommentLength || 0);
  }

  private async _readEndOfCentralDirectoryRecord(): Promise<void> {
    const data = await this._pull(18);
    const vars = parseBuffer(data, [
      ["diskNumber", 2],
      ["diskStart", 2],
      ["numberOfRecordsOnDisk", 2],
      ["numberOfRecords", 2],
      ["sizeOfCentralDirectory", 4],
      ["offsetToStartOfCentralDirectory", 4],
      ["commentLength", 2]
    ]);

    await this._pull(vars.commentLength || 0);

    // Signal end
    this.push(null);
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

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
