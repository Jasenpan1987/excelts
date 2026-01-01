/**
 * Shared types for true streaming compression.
 *
 * Kept in a dedicated base module so Node.js and browser implementations
 * don't depend on each other.
 */

export interface StreamCompressOptions {
  level?: number;
}

export type StreamCallback = (err?: Error | null) => void;

export function asError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}
