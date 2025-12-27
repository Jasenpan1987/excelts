/**
 * Unzipper pull-stream module
 * Original source: https://github.com/ZJONSSON/node-unzipper
 * License: MIT
 * Copyright (c) 2012 - 2013 Near Infinity Corporation
 * Commits in this fork are (c) Ziggy Jonsson (ziggy.jonsson.nyc@gmail.com)
 */

import { Duplex, PassThrough, Transform, concatUint8Arrays } from "../stream/streams";

const STR_FUNCTION = "function";

/**
 * Find index of pattern in Uint8Array
 */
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

export class PullStream extends Duplex {
  buffer: Uint8Array;
  cb?: () => void;
  finished: boolean;
  match?: number;
  __emittedError?: Error;

  constructor() {
    super({ decodeStrings: false, objectMode: true });
    this.buffer = new Uint8Array(0);
    this.finished = false;

    this.on("finish", () => {
      this.finished = true;
      this.emit("chunk", false);
    });
  }

  _write(chunk: Uint8Array | string, _encoding: string, callback: () => void): void {
    const data = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    this.buffer = concatUint8Arrays([this.buffer, data]);
    this.cb = callback;
    this.emit("chunk");
  }

  _read(): void {}

  /**
   * The `eof` parameter is interpreted as `file_length` if the type is number
   * otherwise (i.e. Uint8Array) it is interpreted as a pattern signaling end of stream
   */
  stream(eof: number | Uint8Array, includeEof?: boolean): PassThrough {
    const p = new PassThrough();
    let done = false;

    const cb = (): void => {
      if (typeof this.cb === STR_FUNCTION) {
        const callback = this.cb;
        this.cb = undefined;
        callback();
      }
    };

    const pull = (): void => {
      let packet: Uint8Array | undefined;
      if (this.buffer && this.buffer.length) {
        if (typeof eof === "number") {
          packet = this.buffer.subarray(0, eof);
          this.buffer = this.buffer.subarray(eof);
          eof -= packet.length;
          done = done || !eof;
        } else {
          let match = indexOf(this.buffer, eof);
          if (match !== -1) {
            // store signature match byte offset to allow us to reference
            // this for zip64 offset
            this.match = match;
            if (includeEof) {
              match = match + eof.length;
            }
            packet = this.buffer.subarray(0, match);
            this.buffer = this.buffer.subarray(match);
            done = true;
          } else {
            const len = this.buffer.length - eof.length;
            if (len <= 0) {
              cb();
            } else {
              packet = this.buffer.subarray(0, len);
              this.buffer = this.buffer.subarray(len);
            }
          }
        }
        if (packet) {
          p.write(packet, () => {
            if (
              this.buffer.length === 0 ||
              (typeof eof !== "number" && eof.length && this.buffer.length <= eof.length)
            ) {
              cb();
            }
          });
        }
      }

      if (!done) {
        if (this.finished) {
          this.removeListener("chunk", pull);
          this.emit("error", new Error("FILE_ENDED"));
          return;
        }
      } else {
        this.removeListener("chunk", pull);
        p.end();
      }
    };

    this.on("chunk", pull);
    pull();
    return p;
  }

  pull(eof: number | Uint8Array, includeEof?: boolean): Promise<Uint8Array> {
    if (eof === 0) {
      return Promise.resolve(new Uint8Array(0));
    }

    // If we already have the required data in buffer
    // we can resolve the request immediately
    if (typeof eof === "number" && this.buffer.length > eof) {
      const data = this.buffer.subarray(0, eof);
      this.buffer = this.buffer.subarray(eof);
      return Promise.resolve(data);
    }

    // Otherwise we stream until we have it
    const chunks: Uint8Array[] = [];
    const concatStream = new Transform({
      transform(d: Uint8Array, _encoding: string, cb: () => void) {
        chunks.push(d);
        cb();
      }
    });

    let rejectHandler: (reason?: any) => void;
    let pullStreamRejectHandler: (e: Error) => void;

    return new Promise<Uint8Array>((resolve, reject) => {
      rejectHandler = reject;
      pullStreamRejectHandler = (e: Error) => {
        this.__emittedError = e;
        reject(e);
      };
      if (this.finished) {
        return reject(new Error("FILE_ENDED"));
      }
      this.once("error", pullStreamRejectHandler); // reject any errors from pullstream itself
      this.stream(eof, includeEof)
        .on("error", reject)
        .pipe(concatStream)
        .on("finish", () => {
          resolve(concatUint8Arrays(chunks));
        })
        .on("error", reject);
    }).finally(() => {
      this.removeListener("error", rejectHandler);
      this.removeListener("error", pullStreamRejectHandler);
    });
  }
}
