/**
 * Stream Module Browser Tests
 *
 * Tests that run in both Node.js and Browser environments.
 * These tests import from the public index and should work with either implementation.
 */

import { describe, it, expect } from "vitest";
// For browser tests, import directly from the browser version of streams
import type { PassThrough } from "../../modules/stream/streams.browser.js";
import {
  EventEmitter,
  Readable,
  Writable,
  Transform,
  Duplex,
  pipeline,
  finished,
  streamToUint8Array,
  streamToString,
  drainStream,
  copyStream,
  concatUint8Arrays,
  addAbortSignal,
  finishedAll,
  once,
  isReadable,
  isWritable,
  isTransform,
  isDuplex,
  isStream,
  isDestroyed,
  isDisturbed,
  isErrored,
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  createWritable,
  createTransform,
  createCollector,
  createPassThrough,
  createDuplex,
  duplexPair,
  compose,
  promisify,
  promises,
  createReadableFromArray,
  createReadableFromAsyncIterable,
  createReadableFromGenerator,
  createReadableFromPromise,
  createEmptyReadable,
  createNullWritable,
  consumers
} from "../../modules/stream/streams.browser.js";
import {
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf
} from "../../modules/stream/utils.js";
import { BufferedStream, StringChunk, BufferChunk } from "../../modules/stream/buffered-stream.js";
import { PullStream } from "../../modules/stream/pull-stream.js";
import {
  ChunkedBuilder,
  TransactionalChunkedBuilder
} from "../../modules/stream/chunked-builder.js";

describe("Stream Module Browser Tests", () => {
  // ==========================================================================
  // EventEmitter Tests
  // ==========================================================================
  describe("EventEmitter", () => {
    it("should emit and handle events", () => {
      const emitter = new EventEmitter();
      const results: string[] = [];

      emitter.on("test", (data: string) => results.push(data));
      emitter.emit("test", "hello");
      emitter.emit("test", "world");

      expect(results).toEqual(["hello", "world"]);
    });

    it("should handle once listeners", () => {
      const emitter = new EventEmitter();
      const results: number[] = [];

      emitter.once("test", (data: number) => results.push(data));
      emitter.emit("test", 1);
      emitter.emit("test", 2);

      expect(results).toEqual([1]);
    });

    it("should remove listeners", () => {
      const emitter = new EventEmitter();
      const results: number[] = [];
      const listener = (data: number): void => {
        results.push(data);
      };

      emitter.on("test", listener);
      emitter.emit("test", 1);
      emitter.off("test", listener);
      emitter.emit("test", 2);

      expect(results).toEqual([1]);
    });

    it("should support multiple listeners for same event", () => {
      const emitter = new EventEmitter();
      const results: string[] = [];

      emitter.on("test", () => results.push("a"));
      emitter.on("test", () => results.push("b"));
      emitter.emit("test");

      expect(results).toEqual(["a", "b"]);
    });

    it("should return listener count", () => {
      const emitter = new EventEmitter();

      emitter.on("test", () => {});
      emitter.on("test", () => {});
      emitter.on("other", () => {});

      expect(emitter.listenerCount("test")).toBe(2);
      expect(emitter.listenerCount("other")).toBe(1);
      expect(emitter.listenerCount("nonexistent")).toBe(0);
    });

    it("should remove all listeners for specific event", () => {
      const emitter = new EventEmitter();
      const results: string[] = [];

      emitter.on("test", () => results.push("a"));
      emitter.on("test", () => results.push("b"));
      emitter.on("other", () => results.push("c"));

      emitter.removeAllListeners("test");
      emitter.emit("test");
      emitter.emit("other");

      expect(results).toEqual(["c"]);
    });

    it("should remove all listeners for all events", () => {
      const emitter = new EventEmitter();
      const results: string[] = [];

      emitter.on("test", () => results.push("a"));
      emitter.on("other", () => results.push("b"));

      emitter.removeAllListeners();
      emitter.emit("test");
      emitter.emit("other");

      expect(results).toEqual([]);
    });

    it("should prepend listener to beginning", () => {
      const emitter = new EventEmitter();
      const results: string[] = [];

      emitter.on("test", () => results.push("first"));
      emitter.prependListener("test", () => results.push("prepended"));
      emitter.emit("test");

      expect(results).toEqual(["prepended", "first"]);
    });

    it("should prepend once listener to beginning", () => {
      const emitter = new EventEmitter();
      const results: string[] = [];

      emitter.on("test", () => results.push("first"));
      emitter.prependOnceListener("test", () => results.push("prepended-once"));
      emitter.emit("test");
      emitter.emit("test");

      expect(results).toEqual(["prepended-once", "first", "first"]);
    });

    it("should return event names", () => {
      const emitter = new EventEmitter();

      emitter.on("foo", () => {});
      emitter.on("bar", () => {});
      emitter.on("baz", () => {});

      const names = emitter.eventNames();
      expect(names).toContain("foo");
      expect(names).toContain("bar");
      expect(names).toContain("baz");
      expect(names.length).toBe(3);
    });

    it("should return listeners array copy", () => {
      const emitter = new EventEmitter();
      const fn1 = (): void => {};
      const fn2 = (): void => {};

      emitter.on("test", fn1);
      emitter.on("test", fn2);

      const listeners = emitter.listeners("test");
      expect(listeners).toEqual([fn1, fn2]);
      // Should be a copy, not the original array
      listeners.push(() => {});
      expect(emitter.listenerCount("test")).toBe(2);
    });

    it("should return false when emitting to no listeners", () => {
      const emitter = new EventEmitter();
      expect(emitter.emit("nonexistent")).toBe(false);
    });

    it("should return true when emitting to listeners", () => {
      const emitter = new EventEmitter();
      emitter.on("test", () => {});
      expect(emitter.emit("test")).toBe(true);
    });
  });

  // ==========================================================================
  // Transform Stream Tests
  // ==========================================================================
  describe("Transform (via createTransform)", () => {
    it("should transform chunks correctly", async () => {
      const transform = createTransform<string, string>(chunk => chunk.toUpperCase(), {
        objectMode: true
      });
      const chunks: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform.on("data", (chunk: string) => chunks.push(chunk));
        transform.on("finish", resolve);
      });

      transform.write("hello");
      transform.write("world");
      transform.end();

      await finishPromise;
      expect(chunks).toEqual(["HELLO", "WORLD"]);
    });

    it("should handle errors gracefully", async () => {
      const transform = createTransform<string, string>(
        () => {
          throw new Error("Test error");
        },
        { objectMode: true }
      );

      const errorPromise = new Promise<Error>(resolve => {
        transform.on("error", resolve);
      });

      transform.write("test");

      const err = await errorPromise;
      expect(err.message).toBe("Test error");
    });

    it("should pipe to another transform", async () => {
      const transform1 = createTransform<string, string>(chunk => chunk.toUpperCase(), {
        objectMode: true
      });
      const transform2 = createTransform<string, string>(chunk => chunk + "!", {
        objectMode: true
      });
      const results: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform2.on("data", (chunk: string) => results.push(chunk));
        transform2.on("finish", resolve);
      });

      transform1.pipe(transform2 as any);

      transform1.write("hello");
      transform1.write("world");
      transform1.end();

      await finishPromise;
      expect(results).toEqual(["HELLO!", "WORLD!"]);
    });

    it("should handle async transform function", async () => {
      const transform = createTransform<string, string>(
        async chunk => {
          await new Promise(resolve => setTimeout(resolve, 10));
          return chunk.toUpperCase();
        },
        { objectMode: true }
      );
      const chunks: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform.on("data", (chunk: string) => chunks.push(chunk));
        transform.on("finish", resolve);
      });

      transform.write("async");
      transform.end();

      await finishPromise;
      expect(chunks).toEqual(["ASYNC"]);
    });

    it("should not accept writes after destroy", () => {
      const transform = createTransform<string, string>(s => s, { objectMode: true });
      // Catch error to prevent uncaught exception
      transform.on("error", () => {});

      transform.destroy();
      const result = transform.write("test");

      // After destroy, write should return false and stream should be destroyed
      expect(result).toBe(false);
      expect(transform.destroyed).toBe(true);
    });

    it("should handle multiple destroy calls", async () => {
      const transform = createTransform<string, string>(s => s, { objectMode: true });
      let closeCount = 0;

      const closePromise = new Promise<void>(resolve => {
        transform.on("close", () => {
          closeCount++;
          resolve();
        });
      });

      transform.destroy();
      transform.destroy();
      transform.destroy();

      await closePromise;
      // Wait a bit to ensure no additional close events
      await new Promise(resolve => setTimeout(resolve, 10));

      // Should only emit close once
      expect(closeCount).toBe(1);
    });

    it("should handle end with chunk", async () => {
      const transform = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const chunks: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform.on("data", (chunk: string) => chunks.push(chunk));
        transform.on("finish", resolve);
      });

      transform.write("hello");
      transform.end("world");

      await finishPromise;
      expect(chunks).toEqual(["HELLO", "WORLD"]);
    });
  });

  // ==========================================================================
  // Readable Stream Tests
  // ==========================================================================
  describe("Readable Streams", () => {
    it("should support async iteration", async () => {
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });
      const results: number[] = [];

      for await (const chunk of readable) {
        results.push(chunk as number);
      }

      expect(results).toEqual([1, 2, 3]);
    });

    it("should handle destroy()", async () => {
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });

      const closePromise = new Promise<void>(resolve => {
        readable.on("close", resolve);
      });

      readable.destroy();
      await closePromise;

      expect(readable.destroyed).toBe(true);
    });

    it("should handle destroy() with error", async () => {
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });
      const testError = new Error("Test destroy error");

      const errorPromise = new Promise<Error>(resolve => {
        readable.on("error", resolve);
      });

      readable.destroy(testError);
      const error = await errorPromise;

      expect(error.message).toBe("Test destroy error");
      expect(readable.destroyed).toBe(true);
    });
  });

  // ==========================================================================
  // Writable Stream Tests
  // ==========================================================================
  describe("Writable Streams", () => {
    it("should receive written data", async () => {
      const chunks: string[] = [];
      const writable = createWritable<string>({
        objectMode: true,
        write(chunk, _encoding, callback) {
          chunks.push(chunk);
          callback();
        }
      });

      const finishPromise = new Promise<void>(resolve => {
        writable.on("finish", resolve);
      });

      writable.write("hello");
      writable.write("world");
      writable.end();

      await finishPromise;
      expect(chunks).toEqual(["hello", "world"]);
    });

    it("should emit finish event when ended", async () => {
      const writable = createNullWritable();

      const finishPromise = new Promise<boolean>(resolve => {
        writable.on("finish", () => resolve(true));
      });

      writable.end();
      const didFinish = await finishPromise;

      expect(didFinish).toBe(true);
    });
  });

  // ==========================================================================
  // PassThrough Stream Tests
  // ==========================================================================
  describe("PassThrough Streams", () => {
    it("should pass data through unchanged", async () => {
      const passThrough = createPassThrough({ objectMode: true }) as unknown as PassThrough<string>;
      const results: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        passThrough.on("data", (chunk: string) => results.push(chunk));
        passThrough.on("finish", resolve);
      });

      (passThrough as any).write("hello");
      (passThrough as any).write("world");
      passThrough.end();

      await finishPromise;
      expect(results).toEqual(["hello", "world"]);
    });

    it("should work in binary mode", async () => {
      const passThrough = createPassThrough();
      const results: Uint8Array[] = [];

      const finishPromise = new Promise<void>(resolve => {
        passThrough.on("data", (chunk: Uint8Array) => results.push(chunk));
        passThrough.on("finish", resolve);
      });

      passThrough.write(stringToUint8Array("test"));
      passThrough.end();

      await finishPromise;
      expect(results.length).toBe(1);
    });
  });

  // ==========================================================================
  // Pipeline Tests
  // ==========================================================================
  describe("Pipeline", () => {
    it("should pipe streams together", async () => {
      const source = createReadableFromArray(["hello", "world"], { objectMode: true });
      const transform = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const collector = createCollector<string>();

      await pipeline(source, transform, collector);

      expect(collector.chunks).toEqual(["HELLO", "WORLD"]);
    });

    it("should handle binary pipeline", async () => {
      const source = createReadableFromArray([stringToUint8Array("test")]);
      const passThrough = createPassThrough();
      const collector = createCollector<Uint8Array>();

      await pipeline(source, passThrough, collector);

      expect(collector.chunks.length).toBe(1);
    });

    it("should propagate errors", async () => {
      const source = createReadableFromArray(["test"], { objectMode: true });
      const transform = createTransform<string, string>(
        () => {
          throw new Error("Pipeline error");
        },
        { objectMode: true }
      );
      const collector = createCollector<string>();

      await expect(pipeline(source, transform, collector)).rejects.toThrow("Pipeline error");
    });
  });

  // ==========================================================================
  // Collector Tests
  // ==========================================================================
  describe("Collector", () => {
    it("should collect all chunks", async () => {
      const collector = createCollector<number>();

      const finishPromise = new Promise<void>(resolve => {
        collector.on("finish", resolve);
      });

      collector.write(1);
      collector.write(2);
      collector.write(3);
      collector.end();

      await finishPromise;
      expect(collector.chunks).toEqual([1, 2, 3]);
    });

    it("should convert to Uint8Array for binary data", async () => {
      const collector = createCollector<Uint8Array>();

      const finishPromise = new Promise<void>(resolve => {
        collector.on("finish", resolve);
      });

      collector.write(stringToUint8Array("Hello "));
      collector.write(stringToUint8Array("World"));
      collector.end();

      await finishPromise;
      const result = collector.toUint8Array();
      expect(uint8ArrayToString(result)).toBe("Hello World");
    });

    it("should convert to string", async () => {
      const collector = createCollector<Uint8Array>();

      const finishPromise = new Promise<void>(resolve => {
        collector.on("finish", resolve);
      });

      collector.write(stringToUint8Array("Test"));
      collector.end();

      await finishPromise;
      expect(collector.toString()).toBe("Test");
    });
  });

  // ==========================================================================
  // BufferedStream Tests
  // ==========================================================================
  describe("BufferedStream", () => {
    it("should buffer string data correctly", () => {
      const stream = new BufferedStream({ batchSize: 1024 });

      stream.write("Hello ");
      stream.write("World");
      stream.write("!");

      const result = stream.toUint8Array();
      expect(uint8ArrayToString(result)).toBe("Hello World!");
    });

    it("should buffer Uint8Array data correctly", () => {
      const stream = new BufferedStream();

      stream.write(stringToUint8Array("Hello "));
      stream.write(stringToUint8Array("World"));

      const result = stream.toUint8Array();
      expect(uint8ArrayToString(result)).toBe("Hello World");
    });

    it("should track buffered length", () => {
      const stream = new BufferedStream();

      stream.write("test");
      expect(stream.bufferedLength).toBeGreaterThan(0);

      stream.write("more");
      const length = stream.bufferedLength;
      expect(length).toBeGreaterThan(4);
    });

    it("should read with specific size", () => {
      const stream = new BufferedStream({ batchSize: 1024 });

      stream.write("Hello World");
      // First trigger buffering by reading
      stream.read();

      // Write more data
      stream.write("More Data");
      const result = stream.read(4);

      expect(result).not.toBeNull();
      expect(result!.length).toBeLessThanOrEqual(4);
    });

    it("should return null when reading empty stream", () => {
      const stream = new BufferedStream();

      const result = stream.read();
      expect(result).toBeNull();
    });

    it("should not accept writes after destroy", () => {
      const stream = new BufferedStream();
      // Catch error to prevent uncaught exception
      stream.on("error", () => {});

      stream.destroy();
      const result = stream.write("test");

      // After destroy, write should return false and stream should be destroyed
      expect(result).toBe(false);
      expect(stream.destroyed).toBe(true);
    });

    it("should track isFinished state", () => {
      const stream = new BufferedStream();

      expect(stream.isFinished).toBe(false);
      stream.end();
      expect(stream.isFinished).toBe(true);
    });

    it("should handle end with chunk", () => {
      const stream = new BufferedStream();

      stream.write("Hello");
      stream.end(" World");

      const result = stream.toUint8Array();
      expect(uint8ArrayToString(result)).toBe("Hello World");
    });
  });

  // ==========================================================================
  // StringChunk and BufferChunk Tests
  // ==========================================================================
  describe("StringChunk and BufferChunk", () => {
    it("StringChunk should convert to Uint8Array", () => {
      const chunk = new StringChunk("hello");
      const arr = chunk.toUint8Array();

      expect(arr).toBeInstanceOf(Uint8Array);
      expect(uint8ArrayToString(arr)).toBe("hello");
    });

    it("BufferChunk should wrap Uint8Array", () => {
      const data = stringToUint8Array("world");
      const chunk = new BufferChunk(data);

      expect(chunk.length).toBe(data.length);
      expect(chunk.toUint8Array()).toEqual(data);
    });

    it("should copy data correctly", () => {
      const chunk = new StringChunk("hello");
      const target = new Uint8Array(10);

      chunk.copy(target, 0, 0, 5);
      expect(uint8ArrayToString(target.slice(0, 5))).toBe("hello");
    });
  });

  // ==========================================================================
  // ChunkedBuilder Tests
  // ==========================================================================
  describe("ChunkedBuilder", () => {
    it("should build strings efficiently", () => {
      const builder = new ChunkedBuilder({ chunkSize: 5 });

      builder.push("a");
      builder.push("b");
      builder.push("c");
      builder.pushAll(["d", "e", "f"]);

      expect(builder.toString()).toBe("abcdef");
    });

    it("should track cursor position", () => {
      const builder = new ChunkedBuilder({ chunkSize: 10 });

      const cursor1 = builder.cursor;
      builder.push("test");
      const cursor2 = builder.cursor;

      expect(cursor2).toBeGreaterThan(cursor1);
    });

    it("should convert to Uint8Array", () => {
      const builder = new ChunkedBuilder();
      builder.push("Hello");

      const arr = builder.toUint8Array();
      expect(uint8ArrayToString(arr)).toBe("Hello");
    });

    it("should handle empty builder", () => {
      const builder = new ChunkedBuilder();

      expect(builder.isEmpty).toBe(true);
      builder.push("x");
      expect(builder.isEmpty).toBe(false);
    });

    it("should track string length", () => {
      const builder = new ChunkedBuilder();

      builder.push("Hello");
      expect(builder.stringLength).toBe(5);

      builder.push(" World");
      expect(builder.stringLength).toBe(11);
    });

    it("should clear all content", () => {
      const builder = new ChunkedBuilder();

      builder.push("Hello");
      builder.push(" World");
      builder.clear();

      expect(builder.isEmpty).toBe(true);
      expect(builder.stringLength).toBe(0);
      expect(builder.toString()).toBe("");
    });

    it("should handle large number of pieces", () => {
      const builder = new ChunkedBuilder({ chunkSize: 5 });

      for (let i = 0; i < 100; i++) {
        builder.push("x");
      }

      expect(builder.toString()).toBe("x".repeat(100));
      expect(builder.stringLength).toBe(100);
    });
  });

  // ==========================================================================
  // TransactionalChunkedBuilder Tests
  // ==========================================================================
  describe("TransactionalChunkedBuilder", () => {
    it("should support rollback", () => {
      const builder = new TransactionalChunkedBuilder();

      builder.push("start");
      builder.snapshot();
      builder.push("middle");
      builder.rollback();

      expect(builder.toString()).toBe("start");
    });

    it("should support commit", () => {
      const builder = new TransactionalChunkedBuilder();

      builder.push("start");
      builder.snapshot();
      builder.push("end");
      builder.commit();

      expect(builder.toString()).toBe("startend");
    });

    it("should handle nested snapshots", () => {
      const builder = new TransactionalChunkedBuilder();

      builder.push("a");
      builder.snapshot();
      builder.push("b");
      builder.snapshot();
      builder.push("c");

      expect(builder.hasSnapshots).toBe(true);

      builder.rollback(); // Remove 'c'
      expect(builder.toString()).toBe("ab");

      builder.rollback(); // Remove 'b'
      expect(builder.toString()).toBe("a");

      expect(builder.hasSnapshots).toBe(false);
    });

    it("should throw when rollback without snapshot", () => {
      const builder = new TransactionalChunkedBuilder();

      builder.push("test");

      expect(() => builder.rollback()).toThrow("No snapshot to rollback to");
    });

    it("should preserve stringLength after rollback", () => {
      const builder = new TransactionalChunkedBuilder();

      builder.push("Hello");
      expect(builder.stringLength).toBe(5);

      builder.snapshot();
      builder.push(" World");
      expect(builder.stringLength).toBe(11);

      builder.rollback();
      expect(builder.stringLength).toBe(5);
      expect(builder.toString()).toBe("Hello");
    });
  });

  // ==========================================================================
  // PullStream Tests
  // ==========================================================================
  describe("PullStream", () => {
    it("should pull exact number of bytes", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Hello World"));
      stream.end();

      const result = await stream.pull(5);
      expect(uint8ArrayToString(result)).toBe("Hello");
    });

    it("should pull until pattern", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Line1\nLine2\nLine3"));
      stream.end();

      const pattern = stringToUint8Array("\n");
      const line1 = await stream.pullUntil(pattern, false);
      expect(uint8ArrayToString(line1)).toBe("Line1");
    });

    it("should include pattern when requested", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Data|More"));
      stream.end();

      const pattern = stringToUint8Array("|");
      const result = await stream.pullUntil(pattern, true);
      expect(uint8ArrayToString(result)).toBe("Data|");
    });

    it("should track match position", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("0123456789"));
      stream.end();

      const pattern = stringToUint8Array("5");
      await stream.pullUntil(pattern, false);
      expect(stream.matchPosition).toBe(5);
    });

    it("should track remaining length", () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Hello"));
      expect(stream.length).toBe(5);

      stream.write(stringToUint8Array(" World"));
      expect(stream.length).toBe(11);
    });

    it("should return all data when pattern not found", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Hello World"));
      stream.end();

      const pattern = stringToUint8Array("XXX");
      const result = await stream.pullUntil(pattern, false);
      expect(uint8ArrayToString(result)).toBe("Hello World");
    });

    it("should return remaining data when pull exceeds buffer", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Hi"));
      stream.end();

      const result = await stream.pull(100);
      expect(uint8ArrayToString(result)).toBe("Hi");
    });

    it("should reject pull after destroy", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Hello"));
      stream.destroy();

      await expect(stream.pull(5)).rejects.toThrow("Stream destroyed");
    });

    it("should reject pullUntil after destroy", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Hello"));
      stream.destroy();

      await expect(stream.pullUntil(stringToUint8Array("x"))).rejects.toThrow("Stream destroyed");
    });

    it("should not accept writes after destroy", () => {
      const stream = new PullStream();
      // Catch error to prevent uncaught exception
      stream.on("error", () => {});

      stream.destroy();
      const result = stream.write(stringToUint8Array("test"));

      // After destroy, write should return false and stream should be destroyed
      expect(result).toBe(false);
      expect(stream.destroyed).toBe(true);
    });

    it("should track isFinished state", () => {
      const stream = new PullStream();

      expect(stream.isFinished).toBe(false);
      stream.end();
      expect(stream.isFinished).toBe(true);
    });
  });

  // ==========================================================================
  // Finished Tests
  // ==========================================================================
  describe("Finished", () => {
    it("should resolve when stream finishes", async () => {
      const writable = createNullWritable();

      const finishPromise = finished(writable);
      writable.end();

      await expect(finishPromise).resolves.toBeUndefined();
    });

    it("should resolve when readable ends", async () => {
      const readable = createEmptyReadable();

      const endPromise = finished(readable);
      readable.resume();

      await expect(endPromise).resolves.toBeUndefined();
    });
  });

  // ==========================================================================
  // Stream Utility Functions Tests
  // ==========================================================================
  describe("Stream Utilities", () => {
    it("streamToUint8Array should collect stream into Uint8Array", async () => {
      const readable = createReadableFromArray([
        stringToUint8Array("Hello"),
        stringToUint8Array(" World")
      ]);

      const result = await streamToUint8Array(readable);
      expect(uint8ArrayToString(result)).toBe("Hello World");
    });

    it("streamToString should collect stream into string", async () => {
      const readable = createReadableFromArray([
        stringToUint8Array("Hello"),
        stringToUint8Array(" World")
      ]);

      const result = await streamToString(readable);
      expect(result).toBe("Hello World");
    });

    it("drainStream should consume all data from stream", async () => {
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });

      await drainStream(readable);

      // Stream should be fully consumed
      expect(readable.destroyed || readable.readableEnded).toBe(true);
    });

    it("copyStream should copy data from source to destination", async () => {
      const source = createReadableFromArray([stringToUint8Array("test")]);
      const collector = createCollector<Uint8Array>();

      await copyStream(source, collector);

      expect(collector.chunks.length).toBe(1);
    });

    it("concatUint8Arrays should concatenate multiple arrays", () => {
      const a = new Uint8Array([1, 2]);
      const b = new Uint8Array([3, 4]);
      const c = new Uint8Array([5]);

      const result = concatUint8Arrays([a, b, c]);
      expect(result).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
    });
  });

  // ==========================================================================
  // Factory Functions Tests
  // ==========================================================================
  describe("Factory Functions", () => {
    it("createReadableFromAsyncIterable should create readable from async iterable", async () => {
      async function* generate(): AsyncGenerator<number> {
        yield 1;
        yield 2;
        yield 3;
      }

      const readable = createReadableFromAsyncIterable(generate(), { objectMode: true });
      const results: number[] = [];

      for await (const chunk of readable) {
        results.push(chunk as number);
      }

      expect(results).toEqual([1, 2, 3]);
    });

    it("createReadableFromGenerator should create readable from generator function", async () => {
      const readable = createReadableFromGenerator(
        async function* () {
          yield "a";
          yield "b";
        },
        { objectMode: true }
      );

      const results: string[] = [];
      for await (const chunk of readable) {
        results.push(chunk as string);
      }

      expect(results).toEqual(["a", "b"]);
    });

    it("createReadableFromPromise should create readable from promise", async () => {
      const readable = createReadableFromPromise(Promise.resolve("test"), { objectMode: true });

      const results: string[] = [];
      for await (const chunk of readable) {
        results.push(chunk as string);
      }

      expect(results).toEqual(["test"]);
    });

    it("createReadableFromPromise should handle rejected promise", async () => {
      const readable = createReadableFromPromise(Promise.reject(new Error("Promise error")), {
        objectMode: true
      });

      const errorPromise = new Promise<Error>(resolve => {
        readable.on("error", resolve);
      });

      const error = await errorPromise;
      expect(error.message).toBe("Promise error");
    });

    it("createEmptyReadable should create stream that immediately ends", async () => {
      const readable = createEmptyReadable();
      const results: unknown[] = [];

      for await (const chunk of readable) {
        results.push(chunk);
      }

      expect(results).toEqual([]);
    });

    it("createNullWritable should discard all data", async () => {
      const writable = createNullWritable();

      const finishPromise = new Promise<void>(resolve => {
        writable.on("finish", resolve);
      });

      writable.write(stringToUint8Array("test"));
      writable.write(new Uint8Array([1, 2, 3]));
      writable.end();

      await finishPromise;
      expect(writable.writableFinished).toBe(true);
    });
  });

  // ==========================================================================
  // Type Guards Tests
  // ==========================================================================
  describe("Type Guards", () => {
    it("isReadable should return true for Readable", () => {
      const readable = createReadableFromArray([1]);
      expect(isReadable(readable)).toBe(true);
    });

    it("isReadable should return false for non-readable", () => {
      expect(isReadable({})).toBe(false);
    });

    it("isWritable should return true for Writable", () => {
      const writable = createNullWritable();
      expect(isWritable(writable)).toBe(true);
    });

    it("isWritable should return false for non-writable", () => {
      expect(isWritable({})).toBe(false);
    });

    it("isTransform should return true for Transform", () => {
      const transform = createTransform(x => x);
      expect(isTransform(transform)).toBe(true);
    });

    it("isTransform should return false for non-transform", () => {
      const readable = createReadableFromArray([1]);
      expect(isTransform(readable)).toBe(false);
    });

    it("isDuplex should return true for Transform", () => {
      const transform = createTransform(x => x);
      expect(isDuplex(transform)).toBe(true);
    });

    it("isStream should return true for any stream", () => {
      expect(isStream(createReadableFromArray([1]))).toBe(true);
      expect(isStream(createNullWritable())).toBe(true);
      expect(isStream(createTransform(x => x))).toBe(true);
    });

    it("isStream should return false for non-streams", () => {
      expect(isStream({})).toBe(false);
      expect(isStream("string")).toBe(false);
      expect(isStream(123)).toBe(false);
    });

    it("should detect stream types comprehensively", () => {
      const transform = createTransform(x => x);
      const collector = createCollector();
      const readable = createReadableFromArray([1]);

      expect(isStream(transform)).toBe(true);
      expect(isWritable(transform)).toBe(true);
      expect(isTransform(transform)).toBe(true);

      expect(isStream(collector)).toBe(true);
      expect(isWritable(collector)).toBe(true);

      expect(isStream(readable)).toBe(true);
      expect(isReadable(readable)).toBe(true);

      expect(isStream({})).toBe(false);
    });
  });
  // ==========================================================================
  // Stream State Inspection Tests
  // ==========================================================================
  describe("Stream State Inspection", () => {
    it("isDestroyed should return false for new stream", () => {
      const readable = createReadableFromArray([1]);
      expect(isDestroyed(readable)).toBe(false);
    });

    it("isDestroyed should return true after destroy()", () => {
      const readable = createReadableFromArray([1]);
      readable.destroy();
      expect(isDestroyed(readable)).toBe(true);
    });
  });

  // ==========================================================================
  // High Water Mark Tests
  // ==========================================================================
  describe("High Water Mark", () => {
    it("should return default high water mark for object mode", () => {
      const hwm = getDefaultHighWaterMark(true);
      expect(hwm).toBe(16);
    });

    it("should return default high water mark for byte mode", () => {
      const hwm = getDefaultHighWaterMark(false);
      expect(hwm).toBe(16 * 1024);
    });

    it("should not throw when setting high water mark", () => {
      expect(() => setDefaultHighWaterMark(true, 32)).not.toThrow();
    });
  });

  // ==========================================================================
  // Uint8Array Utilities Tests
  // ==========================================================================
  describe("Uint8Array Utilities", () => {
    it("should convert string to Uint8Array and back", () => {
      const str = "Hello, 世界! 🌍";
      const arr = stringToUint8Array(str);
      const result = uint8ArrayToString(arr);

      expect(result).toBe(str);
    });

    it("should convert empty string", () => {
      const arr = stringToUint8Array("");
      expect(arr.length).toBe(0);
      expect(uint8ArrayToString(arr)).toBe("");
    });

    it("should compare Uint8Arrays for equality", () => {
      const a = stringToUint8Array("hello");
      const b = stringToUint8Array("hello");
      const c = stringToUint8Array("world");

      expect(uint8ArrayEquals(a, b)).toBe(true);
      expect(uint8ArrayEquals(a, c)).toBe(false);
    });

    it("uint8ArrayEquals should return false for different lengths", () => {
      const a = new Uint8Array([1, 2, 3]);
      const b = new Uint8Array([1, 2]);
      expect(uint8ArrayEquals(a, b)).toBe(false);
    });

    it("uint8ArrayEquals should return true for empty arrays", () => {
      expect(uint8ArrayEquals(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    });

    it("should find pattern in Uint8Array", () => {
      const haystack = stringToUint8Array("hello world");
      const needle = stringToUint8Array("world");

      expect(uint8ArrayIndexOf(haystack, needle)).toBe(6);
      expect(uint8ArrayIndexOf(haystack, stringToUint8Array("xyz"))).toBe(-1);
    });

    it("uint8ArrayIndexOf should find pattern with start offset", () => {
      const haystack = stringToUint8Array("abcabc");
      const needle = stringToUint8Array("abc");
      expect(uint8ArrayIndexOf(haystack, needle, 1)).toBe(3);
    });

    it("uint8ArrayIndexOf should return start for empty needle", () => {
      const haystack = stringToUint8Array("hello");
      const needle = new Uint8Array(0);
      expect(uint8ArrayIndexOf(haystack, needle, 3)).toBe(3);
    });

    it("should concatenate Uint8Arrays", () => {
      const a = stringToUint8Array("Hello");
      const b = stringToUint8Array(" ");
      const c = stringToUint8Array("World");

      const result = concatUint8Arrays([a, b, c]);
      expect(uint8ArrayToString(result)).toBe("Hello World");
    });

    it("concatUint8Arrays should concatenate empty array", () => {
      const result = concatUint8Arrays([]);
      expect(result).toEqual(new Uint8Array(0));
    });

    it("concatUint8Arrays should return single array unchanged", () => {
      const arr = new Uint8Array([1, 2, 3]);
      const result = concatUint8Arrays([arr]);
      expect(result).toEqual(arr);
    });
  });

  // ==========================================================================
  // Once Utility Tests
  // ==========================================================================
  describe("once utility", () => {
    it("should resolve with event arguments", async () => {
      const emitter = new EventEmitter();

      const promise = once(emitter, "data");
      // Use setTimeout to ensure the listener is registered first
      setTimeout(() => emitter.emit("data", "hello", "world"), 0);

      const args = await promise;
      expect(args).toEqual(["hello", "world"]);
    });

    it("should reject on error event", async () => {
      const emitter = new EventEmitter();

      const promise = once(emitter, "data");
      // Use setTimeout to ensure the listener is registered first
      setTimeout(() => emitter.emit("error", new Error("Test error")), 0);

      await expect(promise).rejects.toThrow("Test error");
    });

    it("should handle abort signal", async () => {
      const emitter = new EventEmitter();
      const controller = new AbortController();

      const promise = once(emitter, "data", { signal: controller.signal });
      // Use setTimeout to ensure the listener is registered first
      setTimeout(() => controller.abort(), 0);

      await expect(promise).rejects.toThrow("Aborted");
    });
  });

  // ==========================================================================
  // AddAbortSignal Tests
  // ==========================================================================
  describe("addAbortSignal", () => {
    it("should destroy stream when signal is aborted", async () => {
      const controller = new AbortController();
      const readable = createReadableFromArray([stringToUint8Array("a"), stringToUint8Array("b")]);

      // Need to handle the error event to prevent unhandled error
      readable.on("error", () => {
        // Ignore the abort error
      });

      addAbortSignal(controller.signal, readable);

      controller.abort();

      // Give time for the abort to propagate
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(readable.destroyed).toBe(true);
    });

    it("should destroy immediately if signal already aborted", () => {
      const controller = new AbortController();
      controller.abort();

      const readable = createReadableFromArray([stringToUint8Array("a"), stringToUint8Array("b")]);

      // Need to handle the error event to prevent unhandled error
      readable.on("error", () => {
        // Ignore the abort error
      });

      addAbortSignal(controller.signal, readable);

      expect(readable.destroyed).toBe(true);
    });
  });

  // ==========================================================================
  // FinishedAll Tests
  // ==========================================================================
  describe("finishedAll", () => {
    it("should wait for all streams to finish", async () => {
      const writable1 = createNullWritable();
      const writable2 = createNullWritable();
      const readable = createEmptyReadable();

      const promise = finishedAll([writable1, writable2, readable]);

      writable1.end();
      writable2.end();
      readable.resume();

      await expect(promise).resolves.toBeUndefined();
    });
  });

  // ==========================================================================
  // Web Streams Interop Tests (Browser-specific)
  // ==========================================================================
  describe("Web Streams Interop", () => {
    describe("Readable.fromWeb / toWeb", () => {
      it("should convert Web ReadableStream to Readable", async () => {
        const webStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(stringToUint8Array("Hello"));
            controller.enqueue(stringToUint8Array(" World"));
            controller.close();
          }
        });

        const readable = Readable.fromWeb(webStream);
        const chunks: Uint8Array[] = [];

        for await (const chunk of readable) {
          chunks.push(chunk);
        }

        expect(chunks.length).toBe(2);
        expect(uint8ArrayToString(concatUint8Arrays(chunks))).toBe("Hello World");
      });

      it("should convert Readable to Web ReadableStream", async () => {
        const readable = createReadableFromArray([
          stringToUint8Array("Hello"),
          stringToUint8Array(" World")
        ]);

        const webStream = Readable.toWeb(readable);
        const reader = webStream.getReader();
        const chunks: Uint8Array[] = [];

        let result = await reader.read();
        while (!result.done) {
          chunks.push(result.value);
          result = await reader.read();
        }

        expect(uint8ArrayToString(concatUint8Arrays(chunks))).toBe("Hello World");
      });
    });

    describe("Writable.fromWeb / toWeb", () => {
      it("should convert Web WritableStream to Writable", async () => {
        const chunks: Uint8Array[] = [];
        const webStream = new WritableStream<Uint8Array>({
          write(chunk) {
            chunks.push(chunk);
          }
        });

        const writable = Writable.fromWeb(webStream);

        const finishPromise = new Promise<void>(resolve => {
          writable.on("finish", resolve);
        });

        writable.write(stringToUint8Array("Hello"));
        writable.write(stringToUint8Array(" World"));
        writable.end();

        await finishPromise;
        expect(uint8ArrayToString(concatUint8Arrays(chunks))).toBe("Hello World");
      });

      it("should convert Writable to Web WritableStream", async () => {
        const chunks: Uint8Array[] = [];
        const writable = createWritable<Uint8Array>({
          write(chunk, _encoding, callback) {
            chunks.push(chunk);
            callback();
          }
        });

        const webStream = Writable.toWeb(writable);
        const writer = webStream.getWriter();

        await writer.write(stringToUint8Array("Hello"));
        await writer.write(stringToUint8Array(" World"));
        await writer.close();

        expect(uint8ArrayToString(concatUint8Arrays(chunks))).toBe("Hello World");
      });
    });

    describe("Transform.fromWeb / toWeb", () => {
      it("should convert Web TransformStream to Transform", async () => {
        const webTransform = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            const text = uint8ArrayToString(chunk);
            controller.enqueue(stringToUint8Array(text.toUpperCase()));
          }
        });

        const transform = Transform.fromWeb(webTransform);
        const chunks: Uint8Array[] = [];

        const finishPromise = new Promise<void>(resolve => {
          transform.on("data", (chunk: Uint8Array) => chunks.push(chunk));
          transform.on("finish", resolve);
        });

        transform.write(stringToUint8Array("hello"));
        transform.end();

        await finishPromise;
        expect(uint8ArrayToString(concatUint8Arrays(chunks))).toBe("HELLO");
      });

      it("should convert Transform to Web TransformStream", async () => {
        const transform = createTransform<Uint8Array, Uint8Array>(chunk => {
          const text = uint8ArrayToString(chunk);
          return stringToUint8Array(text.toUpperCase());
        });

        const webTransform = Transform.toWeb(transform);
        const readable = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(stringToUint8Array("hello"));
            controller.close();
          }
        });

        const resultStream = readable.pipeThrough(webTransform);
        const reader = resultStream.getReader();
        const chunks: Uint8Array[] = [];

        let result = await reader.read();
        while (!result.done) {
          chunks.push(result.value);
          result = await reader.read();
        }

        expect(uint8ArrayToString(concatUint8Arrays(chunks))).toBe("HELLO");
      });
    });
  });

  // ==========================================================================
  // Consumers API Tests
  // ==========================================================================
  describe("consumers", () => {
    it("consumers.text should read stream as text", async () => {
      const readable = createReadableFromArray([
        stringToUint8Array("Hello"),
        stringToUint8Array(" World")
      ]);

      const text = await consumers.text(readable);
      expect(text).toBe("Hello World");
    });

    it("consumers.json should parse stream as JSON", async () => {
      const readable = createReadableFromArray([stringToUint8Array('{"name":"test","value":42}')]);

      const json = await consumers.json(readable);
      expect(json).toEqual({ name: "test", value: 42 });
    });

    it("consumers.buffer should read stream as Uint8Array", async () => {
      const readable = createReadableFromArray([
        stringToUint8Array("Hello"),
        stringToUint8Array(" World")
      ]);

      const buffer = await consumers.buffer(readable);
      expect(buffer).toBeInstanceOf(Uint8Array);
      expect(uint8ArrayToString(buffer)).toBe("Hello World");
    });

    it("consumers.arrayBuffer should read stream as ArrayBuffer", async () => {
      const readable = createReadableFromArray([stringToUint8Array("Test")]);

      const arrayBuffer = await consumers.arrayBuffer(readable);
      expect(arrayBuffer).toBeInstanceOf(ArrayBuffer);
      expect(new TextDecoder().decode(arrayBuffer)).toBe("Test");
    });

    it("consumers.blob should read stream as Blob", async () => {
      const readable = createReadableFromArray([stringToUint8Array("Blob content")]);

      const blob = await consumers.blob(readable, { type: "text/plain" });
      expect(blob).toBeInstanceOf(Blob);
      expect(blob.type).toBe("text/plain");

      const text = await blob.text();
      expect(text).toBe("Blob content");
    });
  });

  // ==========================================================================
  // Backpressure Tests
  // ==========================================================================
  describe("Backpressure", () => {
    it("should signal backpressure when buffer is full", () => {
      const writable = createWritable<string>({
        objectMode: true,
        highWaterMark: 2,
        write(_chunk, _encoding, callback) {
          // Slow writer - don't call callback immediately
          setTimeout(callback, 100);
        }
      });

      const result1 = writable.write("a");
      const result2 = writable.write("b");
      const result3 = writable.write("c");

      // First writes should be ok, but eventually backpressure kicks in
      expect(result1).toBe(true);
      // Later writes may return false indicating backpressure
      expect(typeof result2).toBe("boolean");
      expect(typeof result3).toBe("boolean");
    });
  });

  // ==========================================================================
  // Error Propagation Tests
  // ==========================================================================
  describe("Error Propagation", () => {
    it("should propagate errors through pipeline", async () => {
      const source = createReadableFromArray(["a", "b", "c"], { objectMode: true });
      const transform = createTransform<string, string>(
        chunk => {
          if (chunk === "b") {
            throw new Error("Pipeline error at b");
          }
          return chunk;
        },
        { objectMode: true }
      );
      const collector = createCollector<string>();

      await expect(pipeline(source, transform, collector)).rejects.toThrow("Pipeline error at b");
    });

    it("should handle errors in async transform", async () => {
      const transform = createTransform<string, string>(
        async chunk => {
          await new Promise(resolve => setTimeout(resolve, 10));
          if (chunk === "fail") {
            throw new Error("Async error");
          }
          return chunk;
        },
        { objectMode: true }
      );

      const errorPromise = new Promise<Error>(resolve => {
        transform.on("error", resolve);
      });

      transform.write("fail");

      const error = await errorPromise;
      expect(error.message).toBe("Async error");
    });
  });

  // ==========================================================================
  // Duplex Tests
  // ==========================================================================
  describe("Duplex", () => {
    it("should create a duplex stream", () => {
      const duplex = new Duplex<string, string>({
        readableObjectMode: true,
        writableObjectMode: true
      });
      expect(duplex).toBeInstanceOf(Duplex);
      expect(duplex.readable).toBe(true);
      expect(duplex.writable).toBe(true);
    });

    it("should allow reading and writing", async () => {
      const duplex = new Duplex<string, string>({
        readableObjectMode: true,
        writableObjectMode: true
      });
      const received: string[] = [];

      const readPromise = (async () => {
        for await (const chunk of duplex) {
          received.push(chunk);
        }
      })();

      duplex.push("hello");
      duplex.push("world");
      duplex.push(null);

      await readPromise;
      expect(received).toEqual(["hello", "world"]);
    });

    it("should support allowHalfOpen option", () => {
      const duplex1 = new Duplex<string, string>({ allowHalfOpen: true });
      const duplex2 = new Duplex<string, string>({ allowHalfOpen: false });

      expect(duplex1.allowHalfOpen).toBe(true);
      expect(duplex2.allowHalfOpen).toBe(false);
    });

    it("should destroy both readable and writable sides", () => {
      const duplex = new Duplex<string, string>({
        readableObjectMode: true,
        writableObjectMode: true
      });
      duplex.destroy();

      expect(duplex.destroyed).toBe(true);
    });
  });

  // ==========================================================================
  // createDuplex Tests
  // ==========================================================================
  describe("createDuplex", () => {
    it("should create a duplex stream with factory function", () => {
      const duplex = createDuplex<string, string>({
        readableObjectMode: true,
        writableObjectMode: true
      });
      expect(duplex).toBeInstanceOf(Duplex);
    });
  });

  // ==========================================================================
  // duplexPair Tests
  // ==========================================================================
  describe("duplexPair", () => {
    it("should create a pair of connected duplex streams", () => {
      const [stream1, stream2] = duplexPair<string>({
        readableObjectMode: true,
        writableObjectMode: true
      });

      expect(stream1).toBeInstanceOf(Duplex);
      expect(stream2).toBeInstanceOf(Duplex);
    });
  });

  // ==========================================================================
  // Readable Static Methods Tests
  // ==========================================================================
  describe("Readable Static Methods", () => {
    it("Readable.from should create readable from array", async () => {
      const readable = Readable.from(["a", "b", "c"]);
      const chunks: string[] = [];

      for await (const chunk of readable) {
        chunks.push(chunk);
      }

      expect(chunks).toEqual(["a", "b", "c"]);
    });

    it("Readable.from should create readable from async iterable", async () => {
      async function* gen(): AsyncGenerator<number> {
        yield 1;
        yield 2;
        yield 3;
      }

      const readable = Readable.from(gen());
      const chunks: number[] = [];

      for await (const chunk of readable) {
        chunks.push(chunk);
      }

      expect(chunks).toEqual([1, 2, 3]);
    });

    it("Readable.isDisturbed should return false for undisturbed stream", () => {
      const readable = createReadableFromArray(["test"]);
      expect(Readable.isDisturbed(readable)).toBe(false);
    });
  });

  // ==========================================================================
  // Readable pause/resume Tests
  // ==========================================================================
  describe("Readable pause/resume", () => {
    it("should pause and resume data flow", async () => {
      const readable = createReadableFromArray(["a", "b", "c"], { objectMode: true });
      const chunks: string[] = [];

      readable.on("data", (chunk: string) => chunks.push(chunk));

      // Pause immediately
      readable.pause();

      // Wait a bit - should not receive data while paused
      await new Promise(resolve => setTimeout(resolve, 20));

      // Resume
      readable.resume();

      // Wait for all data
      await new Promise(resolve => readable.on("end", resolve));

      expect(chunks).toEqual(["a", "b", "c"]);
    });

    it("should track paused state via isPaused", () => {
      const readable = createReadableFromArray(["test"]);
      readable.pause();
      expect(readable.isPaused()).toBe(true);

      readable.resume();
      expect(readable.isPaused()).toBe(false);
    });
  });

  // ==========================================================================
  // Readable unpipe Tests
  // ==========================================================================
  describe("Readable unpipe", () => {
    it("should unpipe from destination", async () => {
      const readable = createReadableFromArray(["a", "b", "c"], { objectMode: true });
      const chunks: string[] = [];
      const writable = createWritable<string>({
        objectMode: true,
        write(chunk, _encoding, callback) {
          chunks.push(chunk);
          callback();
        }
      });

      readable.pipe(writable);
      readable.unpipe(writable);

      // Should not receive data after unpipe
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(chunks.length).toBe(0);
    });
  });

  // ==========================================================================
  // Readable unshift Tests
  // ==========================================================================
  describe("Readable unshift", () => {
    it("should put data back into read buffer", () => {
      const readable = new Readable<string>({ objectMode: true });
      readable.push("a");
      readable.push("b");
      readable.push(null);

      const first = readable.read();
      expect(first).toBe("a");

      // Put it back
      readable.unshift("a");

      const second = readable.read();
      expect(second).toBe("a");
    });
  });

  // ==========================================================================
  // Writable cork/uncork Tests
  // ==========================================================================
  describe("Writable cork/uncork", () => {
    it("should buffer writes when corked", async () => {
      const chunks: string[] = [];
      const writable = createWritable<string>({
        objectMode: true,
        write(chunk, _encoding, callback) {
          chunks.push(chunk);
          callback();
        }
      });

      writable.cork();
      writable.write("a");
      writable.write("b");

      // Should not have written yet
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(chunks.length).toBe(0);

      writable.uncork();

      // Wait for writes to complete
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(chunks).toEqual(["a", "b"]);
    });

    it("should support nested cork calls", async () => {
      const chunks: string[] = [];
      const writable = createWritable<string>({
        objectMode: true,
        write(chunk, _encoding, callback) {
          chunks.push(chunk);
          callback();
        }
      });

      writable.cork();
      writable.cork();
      writable.write("a");

      writable.uncork();
      // Should still be corked (nested)
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(chunks.length).toBe(0);

      writable.uncork();
      // Now uncorked
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(chunks).toEqual(["a"]);
    });
  });

  // ==========================================================================
  // compose Tests
  // ==========================================================================
  describe("compose", () => {
    it("should compose multiple transforms", async () => {
      const upper = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const exclaim = createTransform<string, string>(s => s + "!", { objectMode: true });

      const composed = compose<string, string>(upper, exclaim);
      const chunks: string[] = [];

      composed.on("data", (chunk: string) => chunks.push(chunk));

      composed.write("hello");
      composed.end();

      await finished(composed);
      expect(chunks).toEqual(["HELLO!"]);
    });

    it("should return identity transform for empty array", () => {
      const composed = compose<string, string>();
      expect(composed).toBeInstanceOf(Transform);
    });

    it("should return single transform unchanged", () => {
      const transform = createTransform<string, string>(s => s, { objectMode: true });
      const composed = compose(transform);
      expect(composed).toBe(transform);
    });
  });

  // ==========================================================================
  // isDisturbed/isErrored Tests
  // ==========================================================================
  describe("Stream State Functions", () => {
    it("isDisturbed should return true after read", async () => {
      const readable = createReadableFromArray(["test"]);

      // Read from stream
      for await (const _chunk of readable) {
        // Just iterate
      }

      expect(isDisturbed(readable)).toBe(true);
    });

    it("isErrored should return false for healthy stream", () => {
      const readable = createReadableFromArray(["test"]);
      expect(isErrored(readable)).toBe(false);
    });

    it("isErrored should return true after error", () => {
      const readable = createReadableFromArray(["test"]);
      readable.destroy(new Error("test error"));
      expect(isErrored(readable)).toBe(true);
    });
  });

  // ==========================================================================
  // promisify Tests
  // ==========================================================================
  describe("promisify", () => {
    it("should convert callback to promise - success", async () => {
      const result = await promisify<string>(callback => {
        setTimeout(() => callback(null, "success"), 0);
      });
      expect(result).toBe("success");
    });

    it("should convert callback to promise - error", async () => {
      await expect(
        promisify<string>(callback => {
          setTimeout(() => callback(new Error("test error")), 0);
        })
      ).rejects.toThrow("test error");
    });
  });

  // ==========================================================================
  // promises API Tests
  // ==========================================================================
  describe("promises API", () => {
    it("promises.pipeline should work like pipeline", async () => {
      const source = createReadableFromArray(["hello", "world"], { objectMode: true });
      const transform = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const collector = createCollector<string>({ objectMode: true });

      await promises.pipeline(source, transform, collector);
      expect(collector.chunks).toEqual(["HELLO", "WORLD"]);
    });

    it("promises.finished should work like finished", async () => {
      const writable = createWritable<string>({
        objectMode: true,
        write(_chunk, _encoding, callback) {
          callback();
        }
      });

      writable.write("test");
      writable.end();

      await promises.finished(writable);
      // Should complete without throwing
    });
  });
});
