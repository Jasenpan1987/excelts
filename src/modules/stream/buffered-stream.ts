/**
 * Buffered Stream
 *
 * A Duplex-like stream that manages internal buffering with chunk-based read/write operations.
 * Works identically in both browser and Node.js environments.
 */

import { EventEmitter } from "./base-transform.js";

// Cached TextEncoder instance
const textEncoder = new TextEncoder();

/**
 * Represents a chunk of data with copy capabilities
 */
export interface DataChunk {
  readonly length: number;
  copy(target: Uint8Array, targetOffset: number, offset: number, length: number): number;
  toUint8Array(): Uint8Array;
}

/**
 * String chunk implementation
 */
export class StringChunk implements DataChunk {
  private readonly _data: string;
  private _buffer?: Uint8Array;

  constructor(data: string) {
    this._data = data;
  }

  get length(): number {
    // Cache the buffer on first access
    return this.toUint8Array().length;
  }

  copy(target: Uint8Array, targetOffset: number, offset: number, length: number): number {
    const source = this.toUint8Array();
    const copyLength = Math.min(length, source.length - offset);
    target.set(source.subarray(offset, offset + copyLength), targetOffset);
    return copyLength;
  }

  toUint8Array(): Uint8Array {
    if (!this._buffer) {
      this._buffer = textEncoder.encode(this._data);
    }
    return this._buffer;
  }
}

/**
 * Uint8Array chunk implementation
 */
export class BufferChunk implements DataChunk {
  private readonly _data: Uint8Array;

  constructor(data: Uint8Array) {
    this._data = data;
  }

  get length(): number {
    return this._data.length;
  }

  copy(target: Uint8Array, targetOffset: number, offset: number, length: number): number {
    const copyLength = Math.min(length, this._data.length - offset);
    target.set(this._data.subarray(offset, offset + copyLength), targetOffset);
    return copyLength;
  }

  toUint8Array(): Uint8Array {
    return this._data;
  }
}

/**
 * Read-Write buffer for efficient chunk management
 */
class ReadWriteBuffer {
  private buffer: Uint8Array;
  private iRead: number = 0;
  private iWrite: number = 0;
  readonly size: number;

  constructor(size: number) {
    this.size = size;
    this.buffer = new Uint8Array(size);
  }

  get length(): number {
    return this.iWrite - this.iRead;
  }

  get isEOD(): boolean {
    return this.iRead === this.iWrite;
  }

  get isFull(): boolean {
    return this.iWrite === this.size;
  }

  read(size?: number): Uint8Array | null {
    if (size === 0) {
      return null;
    }

    if (size === undefined || size >= this.length) {
      const buf = this.toUint8Array();
      this.iRead = this.iWrite;
      return buf;
    }

    const buf = new Uint8Array(size);
    buf.set(this.buffer.subarray(this.iRead, this.iRead + size));
    this.iRead += size;
    return buf;
  }

  write(chunk: DataChunk, offset: number, length: number): number {
    const size = Math.min(length, this.size - this.iWrite);
    chunk.copy(this.buffer, this.iWrite, offset, size);
    this.iWrite += size;
    return size;
  }

  toUint8Array(): Uint8Array {
    if (this.iRead === 0 && this.iWrite === this.size) {
      return this.buffer;
    }
    // Use subarray for zero-copy view when returning whole remaining buffer
    return this.buffer.subarray(this.iRead, this.iWrite);
  }
}

export interface BufferedStreamOptions {
  /** Batch size for internal read-write buffers */
  batchSize?: number;
}

/**
 * Browser-compatible Buffered Stream with efficient chunk management
 */
export class BufferedStream extends EventEmitter {
  private _chunks: DataChunk[] = [];
  private _buffers: ReadWriteBuffer[] = [];
  private readonly _batchSize: number;
  private _finished: boolean = false;
  private _destroyed: boolean = false;
  private _totalLength: number = 0;

  constructor(options: BufferedStreamOptions = {}) {
    super();
    this._batchSize = options.batchSize ?? 16384; // 16KB default
  }

  /**
   * Write data to the stream
   */
  write(chunk: Uint8Array | string): boolean {
    if (this._destroyed) {
      this.emit("error", new Error("Cannot write to destroyed stream"));
      return false;
    }

    const dataChunk = typeof chunk === "string" ? new StringChunk(chunk) : new BufferChunk(chunk);
    this._chunks.push(dataChunk);
    this._totalLength += dataChunk.length;
    return true;
  }

  /**
   * Read data from the stream
   */
  read(size?: number): Uint8Array | null {
    // Try to satisfy the read from existing buffers
    let buffer = this._getBuffer(size);

    if (!buffer) {
      // Create new buffers from pending chunks
      while (this._chunks.length > 0) {
        const chunk = this._chunks.shift()!;
        this._addChunkToBuffers(chunk);
      }
      buffer = this._getBuffer(size);
    }

    return buffer;
  }

  /**
   * Signal end of writes
   */
  end(chunk?: Uint8Array | string): void {
    if (chunk !== undefined) {
      this.write(chunk);
    }
    this._finished = true;
    this.emit("finish");
    this.emit("end");
  }

  /**
   * Destroy the stream
   */
  destroy(error?: Error): void {
    if (this._destroyed) {
      return;
    }

    this._destroyed = true;
    this._chunks = [];
    this._buffers = [];
    this._totalLength = 0;

    if (error) {
      this.emit("error", error);
    }

    this.emit("close");
  }

  /**
   * Get total buffered length
   */
  get bufferedLength(): number {
    let total = 0;
    const chunks = this._chunks;
    const buffers = this._buffers;
    for (let i = 0, len = chunks.length; i < len; i++) {
      total += chunks[i].length;
    }
    for (let i = 0, len = buffers.length; i < len; i++) {
      total += buffers[i].length;
    }
    return total;
  }

  /**
   * Get buffer of specified size from internal buffers
   */
  private _getBuffer(size?: number): Uint8Array | null {
    if (this._buffers.length === 0) {
      return null;
    }

    const buf = this._buffers[0];
    if (buf.isEOD) {
      this._buffers.shift();
      return this._getBuffer(size);
    }

    const data = buf.read(size);
    if (buf.isEOD) {
      this._buffers.shift();
    }
    return data;
  }

  /**
   * Add chunk to internal buffers
   */
  private _addChunkToBuffers(chunk: DataChunk): void {
    let chunkOffset = 0;
    let chunkLength = chunk.length;

    while (chunkLength > 0) {
      if (this._buffers.length === 0 || this._buffers[this._buffers.length - 1].isFull) {
        this._buffers.push(new ReadWriteBuffer(this._batchSize));
      }

      const buffer = this._buffers[this._buffers.length - 1];
      const written = buffer.write(chunk, chunkOffset, chunkLength);

      chunkOffset += written;
      chunkLength -= written;
    }
  }

  /**
   * Get all buffered data as a single Uint8Array
   */
  toUint8Array(): Uint8Array {
    // Fast path: no data
    const chunkLen = this._chunks.length;
    const bufLen = this._buffers.length;
    if (chunkLen === 0 && bufLen === 0) {
      return new Uint8Array(0);
    }

    const arrays: Uint8Array[] = [];

    for (let i = 0; i < chunkLen; i++) {
      arrays.push(this._chunks[i].toUint8Array());
    }

    for (let i = 0; i < bufLen; i++) {
      const buf = this._buffers[i];
      if (!buf.isEOD) {
        arrays.push(buf.toUint8Array());
      }
    }

    return concatUint8Arrays(arrays);
  }

  /**
   * Check if stream is finished
   */
  get isFinished(): boolean {
    return this._finished;
  }
}

/**
 * Concatenate multiple Uint8Arrays
 */
export function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  const len = arrays.length;
  if (len === 0) {
    return new Uint8Array(0);
  }
  if (len === 1) {
    return arrays[0];
  }

  // Use for loop instead of reduce for better performance
  let totalLength = 0;
  for (let i = 0; i < len; i++) {
    totalLength += arrays[i].length;
  }

  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < len; i++) {
    const arr = arrays[i];
    result.set(arr, offset);
    offset += arr.length;
  }

  return result;
}
