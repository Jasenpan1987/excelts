/**
 * True Streaming ZIP creator - fflate-compatible API
 *
 * Uses real streaming compression with Data Descriptor format.
 * Data is compressed and emitted chunk by chunk, not buffered.
 *
 * Usage:
 * ```ts
 * const zip = new StreamingZip((err, data, final) => {
 *   if (err) handleError(err);
 *   else {
 *     stream.write(data);
 *     if (final) stream.end();
 *   }
 * });
 *
 * const file = new ZipDeflateFile("path/file.txt", { level: 6 });
 * zip.add(file);
 * file.push(data1);
 * file.push(data2, true); // true = final chunk
 *
 * zip.end();
 * ```
 */

import { crc32Update, crc32Finalize } from "./crc32";
import { createDeflateStream } from "./streaming-compress";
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
  DATA_DESCRIPTOR_SIG,
  END_OF_CENTRAL_DIR_SIG,
  FLAG_DATA_DESCRIPTOR,
  FLAG_UTF8,
  LOCAL_FILE_HEADER_SIG,
  VERSION_MADE_BY,
  VERSION_NEEDED
} from "./zip-constants";

/**
 * Internal entry info for central directory
 */
interface ZipEntryInfo {
  name: Uint8Array;
  extraField: Uint8Array;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number;
  dosTime: number;
  dosDate: number;
  offset: number;
}

/**
 * True Streaming ZIP File - compresses chunk by chunk
 */
export class ZipDeflateFile {
  private _deflate: ReturnType<typeof createDeflateStream> | null = null;
  private _crc: number = 0xffffffff;
  private _uncompressedSize: number = 0;
  private _compressedSize: number = 0;
  private _finalized = false;
  private _headerEmitted = false;
  private _ondata: ((data: Uint8Array, final: boolean) => void) | null = null;
  private _entryInfo: ZipEntryInfo | null = null;
  private _pendingEnd = false;
  private _emittedDataDescriptor = false;
  private _localHeader: Uint8Array;

  // Promise resolution for completion (including data descriptor)
  private _completeResolve: (() => void) | null = null;
  private _completeReject: ((err: Error) => void) | null = null;
  private _completePromise: Promise<void> | null = null;
  private _completeError: Error | null = null;

  // Queue for incoming data before ondata is set
  private _dataQueue: Uint8Array[] = [];
  private _finalQueued = false;

  readonly name: string;
  readonly level: number;
  readonly nameBytes: Uint8Array;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly extraField: Uint8Array;

  constructor(
    name: string,
    options?: { level?: number; modTime?: Date; timestamps?: ZipTimestampMode }
  ) {
    this.name = name;
    this.level = options?.level ?? 6;
    this.nameBytes = encodeUtf8(name);

    const timestamps: ZipTimestampMode = options?.timestamps ?? "dos+utc";
    const modTime = options?.modTime ?? new Date();
    const { dosTime, dosDate } = dateToZipDos(modTime);
    this.dosTime = dosTime;
    this.dosDate = dosDate;
    this.extraField = buildZipTimestampExtraField(modTime, timestamps);

    // Create deflate stream for compression
    if (this.level > 0) {
      this._deflate = createDeflateStream({ level: this.level });

      this._deflate.on("error", (err: Error) => {
        this._rejectComplete(err);
      });

      // Handle compressed output - this is true streaming!
      this._deflate.on("data", (chunk: Uint8Array) => {
        this._compressedSize += chunk.length;
        this._enqueueData(chunk, false);
      });

      // Handle end - emit data descriptor
      // IMPORTANT: Only use 'end' event, NOT 'finish'!
      // Node.js zlib emits events in order: finish -> data -> end
      this._deflate.on("end", () => {
        if (this._pendingEnd && !this._emittedDataDescriptor) {
          this._emittedDataDescriptor = true;
          this._emitDataDescriptor();
        }
      });
    }

    this._localHeader = this._buildLocalHeader();
  }

  private _buildLocalHeader(): Uint8Array {
    const header = new Uint8Array(30 + this.nameBytes.length + this.extraField.length);
    const view = new DataView(header.buffer);

    const compressionMethod = this.level > 0 ? COMPRESSION_DEFLATE : COMPRESSION_STORE;
    const flags = FLAG_UTF8 | FLAG_DATA_DESCRIPTOR;

    view.setUint32(0, LOCAL_FILE_HEADER_SIG, true);
    view.setUint16(4, VERSION_NEEDED, true);
    view.setUint16(6, flags, true);
    view.setUint16(8, compressionMethod, true);
    view.setUint16(10, this.dosTime, true);
    view.setUint16(12, this.dosDate, true);
    // CRC, compressed size, uncompressed size = 0 (in data descriptor)
    view.setUint32(14, 0, true);
    view.setUint32(18, 0, true);
    view.setUint32(22, 0, true);
    view.setUint16(26, this.nameBytes.length, true);
    view.setUint16(28, this.extraField.length, true);

    header.set(this.nameBytes, 30);
    if (this.extraField.length > 0) {
      header.set(this.extraField, 30 + this.nameBytes.length);
    }
    return header;
  }

  private _enqueueData(data: Uint8Array, final: boolean): void {
    if (this._ondata) {
      this._ondata(data, final);
    } else {
      this._dataQueue.push(data);
      if (final) {
        this._finalQueued = true;
      }
    }
  }

  private _flushQueue(): void {
    if (!this._ondata) {
      return;
    }

    const len = this._dataQueue.length;
    const finalIndex = this._finalQueued ? len - 1 : -1;
    for (let i = 0; i < len; i++) {
      this._ondata(this._dataQueue[i], i === finalIndex);
    }
    this._dataQueue = [];
    this._finalQueued = false;
  }

  get ondata(): ((data: Uint8Array, final: boolean) => void) | undefined {
    return this._ondata;
  }

  set ondata(cb: (data: Uint8Array, final: boolean) => void) {
    this._ondata = cb;
    // Flush any queued data
    this._flushQueue();
  }

  private _resolveComplete(): void {
    if (this._completeResolve) {
      this._completeResolve();
    }
  }

  private _rejectComplete(err: Error): void {
    this._completeError = err;
    if (this._completeReject) {
      this._completeReject(err);
    }
  }

  private _ensureCompletePromise(): Promise<void> {
    if (this._completeError) {
      return Promise.reject(this._completeError);
    }
    if (this._emittedDataDescriptor) {
      return Promise.resolve();
    }
    if (!this._completePromise) {
      this._completePromise = new Promise<void>((resolve, reject) => {
        this._completeResolve = resolve;
        this._completeReject = reject;
      });
    }
    return this._completePromise;
  }

  private _tapCallback(promise: Promise<void>, callback?: (err?: Error | null) => void): void {
    if (!callback) {
      return;
    }
    promise.then(() => callback()).catch(err => callback(err));
  }

  private _emitHeaderIfNeeded(): void {
    if (this._headerEmitted) {
      return;
    }
    this._emitHeader();
    this._headerEmitted = true;
  }

  private _writeData(data: Uint8Array): Promise<void> {
    if (data.length === 0) {
      return Promise.resolve();
    }

    // Update CRC32 on uncompressed data
    this._crc = crc32Update(this._crc, data);
    this._uncompressedSize += data.length;

    if (this._deflate) {
      // Write to deflate stream - returns Promise for async streaming
      return new Promise<void>((resolve, reject) => {
        this._deflate!.write(data, (err?: Error | null) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    }

    // STORE mode - pass through
    this._compressedSize += data.length;
    this._enqueueData(data, false);
    return Promise.resolve();
  }

  private _endDeflateAndWait(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const deflate = this._deflate!;
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onEnd = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        deflate.off("error", onError);
        deflate.off("end", onEnd);
      };

      deflate.once("error", onError);
      deflate.once("end", onEnd);
      deflate.end();
    });
  }

  private _finalizeAfterWrite(writePromise: Promise<void>): Promise<void> {
    this._finalized = true;
    this._pendingEnd = true;

    const completePromise = this._ensureCompletePromise();
    if (this._deflate) {
      return writePromise.then(() => this._endDeflateAndWait()).then(() => completePromise);
    }

    // STORE mode - emit data descriptor directly
    this._emittedDataDescriptor = true;
    this._emitDataDescriptor();
    return completePromise;
  }

  /**
   * Push data - immediately compresses and outputs
   * Returns a Promise that resolves when the write is complete.
   * If final=true, it resolves after the data descriptor is emitted.
   */
  push(data: Uint8Array, final = false, callback?: (err?: Error | null) => void): Promise<void> {
    if (this._finalized) {
      const promise = Promise.reject(new Error("Cannot push to finalized ZipDeflateFile"));
      this._tapCallback(promise, callback);
      return promise;
    }

    this._emitHeaderIfNeeded();

    const writePromise = this._writeData(data);
    const promise = final ? this._finalizeAfterWrite(writePromise) : writePromise;
    this._tapCallback(promise, callback);
    return promise;
  }

  /**
   * Emit local file header with Data Descriptor flag
   */
  private _emitHeader(): void {
    this._enqueueData(this._localHeader, false);
  }

  /**
   * Emit Data Descriptor with CRC and sizes
   */
  private _emitDataDescriptor(): void {
    const crcValue = crc32Finalize(this._crc);

    // Data Descriptor: 16 bytes
    const descriptor = new Uint8Array(16);
    const view = new DataView(descriptor.buffer);

    view.setUint32(0, DATA_DESCRIPTOR_SIG, true);
    view.setUint32(4, crcValue, true);
    view.setUint32(8, this._compressedSize, true);
    view.setUint32(12, this._uncompressedSize, true);

    // Store entry info for central directory
    this._entryInfo = {
      name: this.nameBytes,
      extraField: this.extraField,
      crc: crcValue,
      compressedSize: this._compressedSize,
      uncompressedSize: this._uncompressedSize,
      compressionMethod: this.level > 0 ? COMPRESSION_DEFLATE : COMPRESSION_STORE,
      dosTime: this.dosTime,
      dosDate: this.dosDate,
      offset: -1
    };

    this._enqueueData(descriptor, true);

    this._resolveComplete();
  }

  /**
   * Returns a promise that resolves when the file is completely written
   * (including data descriptor)
   */
  complete(): Promise<void> {
    return this._ensureCompletePromise();
  }

  getEntryInfo(): ZipEntryInfo | null {
    return this._entryInfo;
  }

  isComplete(): boolean {
    return this._emittedDataDescriptor && this._entryInfo !== null;
  }
}

/**
 * Streaming ZIP Creator - processes files sequentially
 */
export class StreamingZip {
  private callback: (err: Error | null, data: Uint8Array, final: boolean) => void;
  private entries: ZipEntryInfo[] = [];
  private currentOffset = 0;
  private ended = false;
  private endPending = false;

  // Queue for sequential file processing
  private fileQueue: ZipDeflateFile[] = [];
  private fileQueueIndex = 0;
  private activeFile: ZipDeflateFile | null = null;

  constructor(callback: (err: Error | null, data: Uint8Array, final: boolean) => void) {
    this.callback = callback;
  }

  add(file: ZipDeflateFile): void {
    if (this.ended) {
      throw new Error("Cannot add files after calling end()");
    }

    this.fileQueue.push(file);

    // If no active file, process this one
    if (!this.activeFile) {
      this._processNextFile();
    }
  }

  private _processNextFile(): void {
    if (this.fileQueueIndex >= this.fileQueue.length) {
      this.activeFile = null;

      // Reset queue storage
      this.fileQueue = [];
      this.fileQueueIndex = 0;

      // Check if we can finalize
      if (this.endPending) {
        this._finalize();
      }
      return;
    }

    const file = this.fileQueue[this.fileQueueIndex++]!;
    this.activeFile = file;
    const startOffset = this.currentOffset;

    file.ondata = (data: Uint8Array, final: boolean) => {
      this.currentOffset += data.length;
      this.callback(null, data, false);

      if (final) {
        const entryInfo = file.getEntryInfo();
        if (entryInfo) {
          entryInfo.offset = startOffset;
          this.entries.push(entryInfo);
        }

        // Process next file
        this._processNextFile();
      }
    };
  }

  private _finalize(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;

    const centralDirOffset = this.currentOffset;
    let centralDirSize = 0;

    for (const entry of this.entries) {
      const header = new Uint8Array(46 + entry.name.length + entry.extraField.length);
      const view = new DataView(header.buffer);

      const flags = FLAG_UTF8 | FLAG_DATA_DESCRIPTOR;

      view.setUint32(0, CENTRAL_DIR_HEADER_SIG, true);
      view.setUint16(4, VERSION_MADE_BY, true);
      view.setUint16(6, VERSION_NEEDED, true);
      view.setUint16(8, flags, true);
      view.setUint16(10, entry.compressionMethod, true);
      view.setUint16(12, entry.dosTime, true);
      view.setUint16(14, entry.dosDate, true);
      view.setUint32(16, entry.crc, true);
      view.setUint32(20, entry.compressedSize, true);
      view.setUint32(24, entry.uncompressedSize, true);
      view.setUint16(28, entry.name.length, true);
      view.setUint16(30, entry.extraField.length, true);
      view.setUint16(32, 0, true);
      view.setUint16(34, 0, true);
      view.setUint16(36, 0, true);
      view.setUint32(38, 0, true);
      view.setUint32(42, entry.offset, true);

      header.set(entry.name, 46);
      if (entry.extraField.length > 0) {
        header.set(entry.extraField, 46 + entry.name.length);
      }

      centralDirSize += header.length;
      this.callback(null, header, false);
    }

    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);

    eocdView.setUint32(0, END_OF_CENTRAL_DIR_SIG, true);
    eocdView.setUint16(4, 0, true);
    eocdView.setUint16(6, 0, true);
    eocdView.setUint16(8, this.entries.length, true);
    eocdView.setUint16(10, this.entries.length, true);
    eocdView.setUint32(12, centralDirSize, true);
    eocdView.setUint32(16, centralDirOffset, true);
    eocdView.setUint16(20, 0, true);

    this.callback(null, eocd, true);
  }

  end(): void {
    if (this.endPending || this.ended) {
      return;
    }
    this.endPending = true;

    // If no active file (all complete), finalize now
    if (!this.activeFile) {
      this._finalize();
    }
    // Otherwise, _processNextFile will call _finalize when done
  }
}

// =============================================================================
// Export aliases for fflate compatibility
export { StreamingZip as Zip, ZipDeflateFile as ZipDeflate };
