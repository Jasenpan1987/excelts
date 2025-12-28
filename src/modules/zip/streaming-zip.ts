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
import { createDeflateStream } from "./stream-compress";

// ZIP signature constants
const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const DATA_DESCRIPTOR_SIG = 0x08074b50;

// ZIP version constants
const VERSION_NEEDED = 20; // 2.0 - supports DEFLATE
const VERSION_MADE_BY = 20; // 2.0

// Compression methods
const COMPRESSION_STORE = 0;
const COMPRESSION_DEFLATE = 8;

// General purpose bit flags
const FLAG_UTF8 = 0x0800;
const FLAG_DATA_DESCRIPTOR = 0x0008;

const encoder = new TextEncoder();

/**
 * Convert Date to DOS time format
 */
function dateToDos(date: Date): [number, number] {
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);

  const dosDate =
    (((date.getFullYear() - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);

  return [dosTime, dosDate];
}

/**
 * Internal entry info for central directory
 */
interface ZipEntryInfo {
  name: Uint8Array;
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

  // Queue for incoming data before ondata is set
  private _dataQueue: Uint8Array[] = [];
  private _finalQueued = false;

  readonly name: string;
  readonly level: number;
  readonly nameBytes: Uint8Array;
  readonly dosTime: number;
  readonly dosDate: number;

  constructor(name: string, options?: { level?: number }) {
    this.name = name;
    this.level = options?.level ?? 6;
    this.nameBytes = encoder.encode(name);

    const [dosTime, dosDate] = dateToDos(new Date());
    this.dosTime = dosTime;
    this.dosDate = dosDate;

    // Create deflate stream for compression
    if (this.level > 0) {
      this._deflate = createDeflateStream({ level: this.level });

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

    for (let i = 0; i < this._dataQueue.length; i++) {
      const isFinal = this._finalQueued && i === this._dataQueue.length - 1;
      this._ondata(this._dataQueue[i], isFinal);
    }
    this._dataQueue = [];
  }

  get ondata(): ((data: Uint8Array, final: boolean) => void) | undefined {
    return this._ondata;
  }

  set ondata(cb: (data: Uint8Array, final: boolean) => void) {
    this._ondata = cb;
    // Flush any queued data
    this._flushQueue();
  }

  /**
   * Push data - immediately compresses and outputs
   * Returns a Promise that resolves when the write is complete (for async streaming)
   */
  push(data: Uint8Array, final = false): Promise<void> {
    if (this._finalized) {
      return Promise.reject(new Error("Cannot push to finalized ZipDeflateFile"));
    }

    // Emit header before first data
    if (!this._headerEmitted) {
      this._emitHeader();
      this._headerEmitted = true;
    }

    let writePromise: Promise<void> = Promise.resolve();

    if (data.length > 0) {
      // Update CRC32 on uncompressed data
      this._crc = crc32Update(this._crc, data);
      this._uncompressedSize += data.length;

      if (this._deflate) {
        // Write to deflate stream - returns Promise for async streaming
        writePromise = new Promise<void>((resolve, reject) => {
          this._deflate!.write(data, (err?: Error | null) => {
            if (err) {
              reject(err);
            } else {
              resolve();
            }
          });
        });
      } else {
        // STORE mode - pass through
        this._compressedSize += data.length;
        this._enqueueData(data, false);
      }
    }

    if (final) {
      this._finalized = true;
      this._pendingEnd = true;
      if (this._deflate) {
        // End deflate - wait for 'end' event
        return writePromise.then(
          () =>
            new Promise<void>(resolve => {
              this._deflate!.end(() => resolve());
            })
        );
      } else {
        // STORE mode - emit data descriptor directly
        this._emittedDataDescriptor = true;
        this._emitDataDescriptor();
      }
    }

    return writePromise;
  }

  /**
   * Emit local file header with Data Descriptor flag
   */
  private _emitHeader(): void {
    const header = new Uint8Array(30 + this.nameBytes.length);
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
    view.setUint16(28, 0, true);

    header.set(this.nameBytes, 30);
    this._enqueueData(header, false);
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
      crc: crcValue,
      compressedSize: this._compressedSize,
      uncompressedSize: this._uncompressedSize,
      compressionMethod: this.level > 0 ? COMPRESSION_DEFLATE : COMPRESSION_STORE,
      dosTime: this.dosTime,
      dosDate: this.dosDate,
      offset: -1
    };

    this._enqueueData(descriptor, true);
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
    if (this.fileQueue.length === 0) {
      this.activeFile = null;

      // Check if we can finalize
      if (this.endPending) {
        this._finalize();
      }
      return;
    }

    const file = this.fileQueue.shift()!;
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
    const centralDirChunks: Uint8Array[] = [];

    for (const entry of this.entries) {
      const header = new Uint8Array(46 + entry.name.length);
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
      view.setUint16(30, 0, true);
      view.setUint16(32, 0, true);
      view.setUint16(34, 0, true);
      view.setUint16(36, 0, true);
      view.setUint32(38, 0, true);
      view.setUint32(42, entry.offset, true);

      header.set(entry.name, 46);
      centralDirChunks.push(header);
    }

    for (const chunk of centralDirChunks) {
      this.callback(null, chunk, false);
    }

    const centralDirSize = centralDirChunks.reduce((sum, c) => sum + c.length, 0);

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
// ZipWriter - Simple wrapper for Excel file generation
// =============================================================================

const textEncoder = new TextEncoder();

/**
 * Convert base64 string to Uint8Array
 */
function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(base64, "base64");
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

type EventCallback = (...args: any[]) => void;

/**
 * Simple ZipWriter for Excel file generation
 * Wraps StreamingZip with a minimal API
 */
export class ZipWriter {
  private zip: StreamingZip;
  private events: Map<string, EventCallback[]> = new Map();
  private pipedStream: any = null;
  private level: number;
  private finalized = false;

  constructor(options?: { level?: number }) {
    this.level = options?.level ?? 6;
    this.zip = new StreamingZip((err, data, final) => {
      if (err) {
        this._emit("error", err);
      } else {
        this._emit("data", data);
        if (this.pipedStream) {
          this.pipedStream.write(data);
        }
        if (final) {
          if (this.pipedStream) {
            this.pipedStream.end();
          }
          this._emit("finish");
        }
      }
    });
  }

  private _emit(event: string, ...args: any[]): void {
    const callbacks = this.events.get(event);
    if (callbacks) {
      for (const cb of callbacks) {
        cb(...args);
      }
    }
  }

  on(event: string, callback: EventCallback): this {
    const callbacks = this.events.get(event) || [];
    callbacks.push(callback);
    this.events.set(event, callbacks);
    return this;
  }

  pipe(stream: any): any {
    this.pipedStream = stream;
    return stream;
  }

  append(data: any, options: { name: string; base64?: boolean }): void {
    if (this.finalized) {
      throw new Error("Cannot append after finalize");
    }

    let buffer: Uint8Array;
    if (options.base64) {
      buffer = base64ToUint8Array(typeof data === "string" ? data : String(data));
    } else if (typeof data === "string") {
      buffer = textEncoder.encode(data);
    } else if (data instanceof Uint8Array) {
      buffer = data;
    } else if (ArrayBuffer.isView(data)) {
      buffer = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else if (data instanceof ArrayBuffer) {
      buffer = new Uint8Array(data);
    } else {
      buffer = data;
    }

    const file = new ZipDeflateFile(options.name, { level: this.level });
    this.zip.add(file);
    file.push(buffer, true);
  }

  finalize(): void {
    if (this.finalized) {
      return;
    }
    this.finalized = true;
    this.zip.end();
  }
}

// Export aliases for fflate compatibility
export { StreamingZip as Zip, ZipDeflateFile as ZipDeflate };
