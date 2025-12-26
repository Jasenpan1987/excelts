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
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  createWritable,
  createTransform,
  createCollector,
  createPassThrough,
  createReadableFromArray,
  createReadableFromAsyncIterable,
  createReadableFromGenerator,
  createReadableFromPromise,
  createEmptyReadable,
  createNullWritable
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

    it("should compare Uint8Arrays for equality", () => {
      const a = stringToUint8Array("hello");
      const b = stringToUint8Array("hello");
      const c = stringToUint8Array("world");

      expect(uint8ArrayEquals(a, b)).toBe(true);
      expect(uint8ArrayEquals(a, c)).toBe(false);
    });

    it("should find pattern in Uint8Array", () => {
      const haystack = stringToUint8Array("hello world");
      const needle = stringToUint8Array("world");

      expect(uint8ArrayIndexOf(haystack, needle)).toBe(6);
      expect(uint8ArrayIndexOf(haystack, stringToUint8Array("xyz"))).toBe(-1);
    });

    it("should concatenate Uint8Arrays", () => {
      const a = stringToUint8Array("Hello");
      const b = stringToUint8Array(" ");
      const c = stringToUint8Array("World");

      const result = concatUint8Arrays([a, b, c]);
      expect(uint8ArrayToString(result)).toBe("Hello World");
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
});
