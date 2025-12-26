/**
 * Chunked Builder (Browser Compatible)
 *
 * Browser-compatible version that uses Uint8Array instead of Buffer.
 * This file provides the same API but works in browser environments.
 */

/**
 * Options for ChunkedBuilder
 */
export interface ChunkedBuilderOptions {
  /** Number of pieces to accumulate before consolidation */
  chunkSize?: number;
  /** Initial capacity hint */
  initialCapacity?: number;
}

/**
 * Efficient builder for accumulating and consolidating string chunks
 * Browser-compatible version
 */
export class ChunkedBuilder {
  private _pieces: string[] = [];
  private _chunks: string[] = [];
  private readonly _chunkSize: number;

  constructor(options: ChunkedBuilderOptions = {}) {
    this._chunkSize = options.chunkSize ?? 10000;
  }

  /**
   * Add a piece to the builder
   */
  push(piece: string): void {
    this._pieces.push(piece);
    this._consolidate();
  }

  /**
   * Add multiple pieces
   */
  pushAll(pieces: string[]): void {
    this._pieces.push(...pieces);
    this._consolidate();
  }

  /**
   * Periodically consolidate pieces into chunks
   */
  private _consolidate(): void {
    if (this._pieces.length >= this._chunkSize) {
      this._chunks.push(this._pieces.join(""));
      this._pieces = [];
    }
  }

  /**
   * Get current cursor position (useful for tracking changes)
   */
  get cursor(): number {
    return this._chunks.length * this._chunkSize + this._pieces.length;
  }

  /**
   * Get total length
   */
  get length(): number {
    return this._pieces.length + this._chunks.length;
  }

  /**
   * Check if empty
   */
  get isEmpty(): boolean {
    return this._pieces.length === 0 && this._chunks.length === 0;
  }

  /**
   * Clear all content
   */
  clear(): void {
    this._pieces = [];
    this._chunks = [];
  }

  /**
   * Build final string
   */
  toString(): string {
    if (this._chunks.length === 0) {
      return this._pieces.join("");
    }

    if (this._pieces.length > 0) {
      this._chunks.push(this._pieces.join(""));
      this._pieces = [];
    }

    return this._chunks.join("");
  }

  /**
   * Convert to Uint8Array (browser-compatible)
   */
  toUint8Array(): Uint8Array {
    const encoder = new TextEncoder();
    return encoder.encode(this.toString());
  }
}

/**
 * Snapshot for rollback support
 */
export interface BuilderSnapshot {
  piecesLength: number;
  chunksLength: number;
}

/**
 * Chunked builder with rollback/commit support
 * Browser-compatible version
 */
export class TransactionalChunkedBuilder extends ChunkedBuilder {
  private _snapshots: BuilderSnapshot[] = [];

  /**
   * Create a rollback point
   */
  snapshot(): BuilderSnapshot {
    const snap: BuilderSnapshot = {
      piecesLength: (this as any)._pieces.length,
      chunksLength: (this as any)._chunks.length
    };
    this._snapshots.push(snap);
    return snap;
  }

  /**
   * Commit the current snapshot (remove rollback point)
   */
  commit(): void {
    this._snapshots.pop();
  }

  /**
   * Rollback to the last snapshot
   */
  rollback(): void {
    const snap = this._snapshots.pop();
    if (!snap) {
      throw new Error("No snapshot to rollback to");
    }

    const pieces = (this as any)._pieces;
    const chunks = (this as any)._chunks;

    if (pieces.length > snap.piecesLength) {
      pieces.splice(snap.piecesLength, pieces.length - snap.piecesLength);
    }

    if (chunks.length > snap.chunksLength) {
      chunks.splice(snap.chunksLength, chunks.length - snap.chunksLength);
    }
  }

  /**
   * Check if there are active snapshots
   */
  get hasSnapshots(): boolean {
    return this._snapshots.length > 0;
  }
}
