import { Transform } from "../stream";

/**
 * A no-op transform stream that discards all data.
 * Used for draining entries that we don't want to process.
 */
export class NoopStream extends Transform {
  constructor() {
    super();
  }

  _transform(_chunk: Uint8Array, _encoding: string, callback: () => void): void {
    callback();
  }
}
