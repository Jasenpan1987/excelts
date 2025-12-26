/**
 * Pull Stream
 *
 * A stream that allows pulling data from internal buffer with pattern matching.
 * Works identically in both browser and Node.js environments.
 */

import { EventEmitter } from "./base-transform.js";
import { concatUint8Arrays } from "./buffered-stream.js";

export interface PullStreamOptions {
  /** Enable object mode */
  objectMode?: boolean;
}

/**
 * Browser-compatible Pull Stream - Read data from buffer on demand with pattern matching
 */
export class PullStream extends EventEmitter {
  protected buffer: Uint8Array;
  protected finished: boolean = false;
  protected _match?: number;
  private _destroyed: boolean = false;

  constructor(_options: PullStreamOptions = {}) {
    super();
    this.buffer = new Uint8Array(0);
  }

  /**
   * Write data to the stream
   */
  write(chunk: Uint8Array): boolean {
    if (this._destroyed) {
      this.emit("error", new Error("Cannot write to destroyed stream"));
      return false;
    }

    this.buffer = concatUint8Arrays([this.buffer, chunk]);
    this.emit("chunk");
    return true;
  }

  /**
   * Signal end of input
   */
  end(chunk?: Uint8Array): void {
    if (chunk !== undefined) {
      this.write(chunk);
    }
    this.finished = true;
    this.emit("chunk", false);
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
    this.buffer = new Uint8Array(0);

    if (error) {
      this.emit("error", error);
    }

    this.emit("close");
  }

  /**
   * Pull exactly N bytes from buffer
   */
  pull(size: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const tryPull = (): void => {
        if (this._destroyed) {
          reject(new Error("Stream destroyed"));
          return;
        }

        if (this.buffer.length >= size) {
          const result = this.buffer.slice(0, size);
          this.buffer = this.buffer.slice(size);
          resolve(result);
          return;
        }

        if (this.finished) {
          // Return whatever we have
          const result = this.buffer.slice();
          this.buffer = new Uint8Array(0);
          resolve(result);
          return;
        }

        // Wait for more data
        this.once("chunk", tryPull);
      };

      tryPull();
    });
  }

  /**
   * Pull until pattern is found
   */
  pullUntil(pattern: Uint8Array, includePattern: boolean = false): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const tryPull = (): void => {
        if (this._destroyed) {
          reject(new Error("Stream destroyed"));
          return;
        }

        const matchIndex = this._indexOf(this.buffer, pattern);

        if (matchIndex !== -1) {
          this._match = matchIndex;

          let endIndex = matchIndex;
          if (includePattern) {
            endIndex += pattern.length;
          }

          const result = this.buffer.slice(0, endIndex);
          this.buffer = this.buffer.slice(includePattern ? endIndex : matchIndex + pattern.length);
          resolve(result);
          return;
        }

        if (this.finished) {
          // Pattern not found, return everything
          const result = this.buffer.slice();
          this.buffer = new Uint8Array(0);
          resolve(result);
          return;
        }

        // Wait for more data
        this.once("chunk", tryPull);
      };

      tryPull();
    });
  }

  /**
   * Get the match position from last pattern match
   */
  get matchPosition(): number | undefined {
    return this._match;
  }

  /**
   * Get remaining buffer length
   */
  get length(): number {
    return this.buffer.length;
  }

  /**
   * Check if stream is finished
   */
  get isFinished(): boolean {
    return this.finished;
  }

  /**
   * Find pattern in Uint8Array (like Buffer.indexOf)
   */
  private _indexOf(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
    if (needle.length === 0) {
      return start;
    }
    if (needle.length > haystack.length) {
      return -1;
    }

    outer: for (let i = start; i <= haystack.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) {
          continue outer;
        }
      }
      return i;
    }

    return -1;
  }
}
