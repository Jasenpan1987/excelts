export class ByteQueue {
  private _buf: Uint8Array;
  private _start = 0;
  private _end = 0;

  constructor(initial?: Uint8Array) {
    this._buf = new Uint8Array(0);
    if (initial && initial.length > 0) {
      this.reset(initial);
    }
  }

  get length(): number {
    return this._end - this._start;
  }

  isEmpty(): boolean {
    return this.length === 0;
  }

  view(): Uint8Array {
    if (this._start === this._end) {
      return new Uint8Array(0);
    }
    return this._buf.subarray(this._start, this._end);
  }

  reset(data?: Uint8Array): void {
    if (!data || data.length === 0) {
      this._buf = new Uint8Array(0);
      this._start = 0;
      this._end = 0;
      return;
    }

    // Keep a private copy to ensure future writes cannot mutate the source.
    const copy = new Uint8Array(data.length);
    copy.set(data);
    this._buf = copy;
    this._start = 0;
    this._end = copy.length;
  }

  append(chunk: Uint8Array): void {
    if (chunk.length === 0) {
      return;
    }

    const unread = this.length;

    // Fast path: enough tail room.
    if (this._end + chunk.length <= this._buf.length) {
      this._buf.set(chunk, this._end);
      this._end += chunk.length;
      return;
    }

    // Allocate a new buffer and copy unread bytes (never compacts in-place).
    const required = unread + chunk.length;
    const nextSize = this._buf.length === 0 ? required : Math.max(this._buf.length * 2, required);
    const next = new Uint8Array(nextSize);

    if (unread > 0) {
      next.set(this._buf.subarray(this._start, this._end), 0);
    }
    next.set(chunk, unread);

    this._buf = next;
    this._start = 0;
    this._end = required;
  }

  read(length: number): Uint8Array {
    if (length <= 0) {
      return new Uint8Array(0);
    }
    if (length > this.length) {
      throw new RangeError("ByteQueue: read beyond available data");
    }

    // IMPORTANT: return a copy.
    // Consumers may use chunks asynchronously (e.g. streams), so we must not
    // allow later appends/resets to overwrite bytes that were already read.
    const out = this._buf.slice(this._start, this._start + length);
    this._start += length;

    if (this._start === this._end) {
      this._start = 0;
      this._end = 0;
    }

    return out;
  }

  discard(length: number): void {
    if (length <= 0) {
      return;
    }
    if (length >= this.length) {
      this._start = 0;
      this._end = 0;
      return;
    }
    this._start += length;
  }
}
