/**
 * Unzipper noop-stream module - Browser Version
 * Original source: https://github.com/ZJONSSON/node-unzipper
 * License: MIT
 * Copyright (c) 2012 - 2013 Near Infinity Corporation
 * Commits in this fork are (c) Ziggy Jonsson (ziggy.jonsson.nyc@gmail.com)
 */

import { Transform } from "../stream/streams";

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
