/**
 * Stream Module Tests
 *
 * Unit tests for universal stream utilities.
 * These tests verify that all APIs work identically in any environment.
 */

import { describe, it, expect } from "vitest";
import {
  EventEmitter,
  Readable,
  BufferedStream,
  StringChunk,
  BufferChunk,
  ChunkedBuilder,
  TransactionalChunkedBuilder,
  PullStream,
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf,
  concatUint8Arrays,
  createCollector,
  createDuplex,
  createEmptyReadable,
  createNullWritable,
  createReadableFromAsyncIterable,
  createReadableFromGenerator,
  createReadableFromPromise,
  isStream,
  isReadable,
  isWritable,
  isTransform,
  isDuplex,
  isDestroyed,
  isDisturbed,
  isErrored,
  createTransform,
  createReadableFromArray,
  pipeline,
  finished,
  streamToUint8Array,
  streamToString,
  drainStream,
  copyStream,
  addAbortSignal,
  compose,
  finishedAll,
  once,
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  duplexPair,
  consumers,
  promises
} from "../index.js";

describe("Stream Module", () => {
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
  });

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

      transform1.pipe(transform2);

      transform1.write("hello");
      transform1.write("world");
      transform1.end();

      await finishPromise;
      expect(results).toEqual(["HELLO!", "WORLD!"]);
    });
  });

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

      // Use pull() with Buffer pattern (Node.js) - the pull method accepts pattern
      const pattern = Buffer.from("\n");
      const line1 = await stream.pull(pattern, false);
      expect(line1.toString()).toBe("Line1");
    });

    it("should include pattern when requested", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Data|More"));
      stream.end();

      const pattern = Buffer.from("|");
      const result = await stream.pull(pattern, true);
      expect(result.toString()).toBe("Data|");
    });

    it("should track match position", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("0123456789"));
      stream.end();

      const pattern = Buffer.from("5");
      await stream.pull(pattern, false);
      expect(stream.matchPosition).toBe(5);
    });
  });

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

  describe("Stream Utilities", () => {
    it("should create transform from function", async () => {
      const transform = createTransform<number, number>(n => n * 2, { objectMode: true });
      const results: number[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform.on("data", n => results.push(n));
        transform.on("finish", resolve);
      });

      transform.write(1);
      transform.write(2);
      transform.write(3);
      transform.end();

      await finishPromise;
      expect(results).toEqual([2, 4, 6]);
    });

    it("should create readable from array", async () => {
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });
      const results: number[] = [];

      const endPromise = new Promise<void>(resolve => {
        readable.on("data", (n: number) => results.push(n));
        readable.on("end", resolve);
      });

      // Node.js Readable streams auto-start when data listener is added
      await endPromise;

      expect(results).toEqual([1, 2, 3]);
    });

    it("should collect stream data with collector", async () => {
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

    it("should detect stream types", () => {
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

    it("isDisturbed should return true after read", async () => {
      const readable = createReadableFromArray([1, 2], { objectMode: true });
      readable.read();
      expect(isDisturbed(readable)).toBe(true);
    });

    it("isErrored should return false for healthy stream", () => {
      const readable = createReadableFromArray([1]);
      expect(isErrored(readable)).toBe(false);
    });

    it("isErrored should return true after error", async () => {
      const readable = createReadableFromArray([1]);
      // Catch error to prevent uncaught exception
      readable.on("error", () => {});
      readable.destroy(new Error("test"));
      // Wait a tick for error to propagate
      await new Promise(resolve => setImmediate(resolve));
      expect(isErrored(readable)).toBe(true);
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
  // Duplex Tests
  // ==========================================================================
  describe("Duplex", () => {
    it("should create a duplex stream", async () => {
      const chunks: number[] = [];
      const duplex = createDuplex<number, number>({
        readableObjectMode: true,
        writableObjectMode: true,
        read() {},
        write(chunk, _encoding, callback) {
          chunks.push(chunk);
          this.push(chunk * 2);
          callback();
        },
        final(callback) {
          this.push(null);
          callback();
        }
      });

      duplex.write(1);
      duplex.write(2);
      duplex.end();

      const results: number[] = [];
      for await (const chunk of duplex) {
        results.push(chunk as number);
      }

      expect(chunks).toEqual([1, 2]);
      expect(results).toEqual([2, 4]);
    });

    it("should create a pair of connected duplex streams", async () => {
      const [client, server] = duplexPair({ objectMode: true });

      const clientReceived: unknown[] = [];
      const serverReceived: unknown[] = [];

      client.on("data", (chunk: unknown) => clientReceived.push(chunk));
      server.on("data", (chunk: unknown) => serverReceived.push(chunk));

      client.write("hello");
      server.write("world");

      // Allow data to flow
      await new Promise(resolve => setImmediate(resolve));

      expect(serverReceived).toContain("hello");
      expect(clientReceived).toContain("world");
    });
  });

  // ==========================================================================
  // Pipeline & Utilities Tests
  // ==========================================================================
  describe("Pipeline & Utilities", () => {
    it("should pipe streams together", async () => {
      const readable = createReadableFromArray(["hello", "world"], { objectMode: true });
      const transform = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const collector = createCollector<string>();

      await pipeline(readable, transform, collector);
      expect(collector.chunks).toEqual(["HELLO", "WORLD"]);
    });

    it("should wait for stream to finish", async () => {
      const readable = createReadableFromArray([1, 2], { objectMode: true });
      const results: number[] = [];
      readable.on("data", (n: number) => results.push(n));

      await finished(readable);
      expect(results).toEqual([1, 2]);
    });

    it("should collect stream into string", async () => {
      const readable = createReadableFromArray([
        stringToUint8Array("Hello "),
        stringToUint8Array("World")
      ]);
      const result = await streamToString(readable);
      expect(result).toBe("Hello World");
    });

    it("should collect stream into Uint8Array", async () => {
      const readable = createReadableFromArray([
        stringToUint8Array("Test"),
        stringToUint8Array("Data")
      ]);
      const result = await streamToUint8Array(readable);
      expect(uint8ArrayToString(result)).toBe("TestData");
    });

    it("should drain stream", async () => {
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });
      await drainStream(readable);
      expect(readable.readableEnded).toBe(true);
    });

    it("should copy stream to destination", async () => {
      const readable = createReadableFromArray([1, 2], { objectMode: true });
      const collector = createCollector<number>();
      await copyStream(readable, collector);
      expect(collector.chunks).toEqual([1, 2]);
    });
  });

  // ==========================================================================
  // Abort Signal Tests
  // ==========================================================================
  describe("Abort Signal", () => {
    it("should destroy stream when signal is aborted", async () => {
      const controller = new AbortController();
      const readable = createReadableFromArray([1, 2, 3], { objectMode: true });
      // Catch error to prevent uncaught exception
      readable.on("error", () => {});

      addAbortSignal(controller.signal, readable);

      controller.abort();

      expect(readable.destroyed).toBe(true);
    });

    it("should destroy immediately if signal already aborted", () => {
      const controller = new AbortController();
      controller.abort();

      const readable = createReadableFromArray([1], { objectMode: true });
      // Catch error to prevent uncaught exception
      readable.on("error", () => {});
      addAbortSignal(controller.signal, readable);

      expect(readable.destroyed).toBe(true);
    });
  });

  // ==========================================================================
  // Compose Tests
  // ==========================================================================
  describe("Compose", () => {
    it("should compose multiple transforms", async () => {
      const upper = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const exclaim = createTransform<string, string>(s => s + "!", { objectMode: true });

      const composed = compose(upper, exclaim);
      const collector = createCollector<string>();

      composed.pipe(collector);
      composed.write("hello");
      composed.end();

      await new Promise<void>(resolve => collector.on("finish", resolve));
      expect(collector.chunks).toEqual(["HELLO!"]);
    });

    it("should return identity transform for empty array", () => {
      const passthrough = compose();
      expect(isTransform(passthrough)).toBe(true);
    });

    it("should return single transform unchanged", () => {
      const transform = createTransform<string, string>(s => s, { objectMode: true });
      const result = compose(transform);
      expect(result).toBe(transform);
    });
  });

  // ==========================================================================
  // FinishedAll Tests
  // ==========================================================================
  describe("FinishedAll", () => {
    it("should wait for all streams to finish", async () => {
      const readable1 = createReadableFromArray([1], { objectMode: true });
      const readable2 = createReadableFromArray([2], { objectMode: true });

      // Consume streams
      readable1.on("data", () => {});
      readable2.on("data", () => {});

      await finishedAll([readable1, readable2]);

      expect(readable1.readableEnded).toBe(true);
      expect(readable2.readableEnded).toBe(true);
    });
  });

  // ==========================================================================
  // Once Tests
  // ==========================================================================
  describe("Once", () => {
    it("should resolve with event arguments", async () => {
      const emitter = new EventEmitter();

      const promise = once(emitter, "test");
      emitter.emit("test", "arg1", "arg2");

      const args = await promise;
      expect(args).toEqual(["arg1", "arg2"]);
    });

    it("should reject on error event", async () => {
      const emitter = new EventEmitter();

      const promise = once(emitter, "data");
      emitter.emit("error", new Error("test error"));

      await expect(promise).rejects.toThrow("test error");
    });

    it("should handle abort signal", async () => {
      const emitter = new EventEmitter();
      const controller = new AbortController();

      const promise = once(emitter, "test", { signal: controller.signal });
      controller.abort();

      await expect(promise).rejects.toThrow("Aborted");
    });
  });

  // ==========================================================================
  // Consumers Tests
  // ==========================================================================
  describe("Consumers", () => {
    it("consumers.text should read stream as text", async () => {
      const readable = Readable.from([stringToUint8Array("Hello World")]);
      const text = await consumers.text(readable);
      expect(text).toBe("Hello World");
    });

    it("consumers.json should parse stream as JSON", async () => {
      const readable = Readable.from([stringToUint8Array('{"key":"value"}')]);
      const json = await consumers.json(readable);
      expect(json).toEqual({ key: "value" });
    });

    it("consumers.buffer should read stream as Buffer", async () => {
      const readable = Readable.from([stringToUint8Array("Test")]);
      const buffer = await consumers.buffer(readable);
      expect(buffer.toString()).toBe("Test");
    });

    it("consumers.arrayBuffer should read stream as ArrayBuffer", async () => {
      const readable = Readable.from([stringToUint8Array("Test")]);
      const arrayBuffer = await consumers.arrayBuffer(readable);
      const text = new TextDecoder().decode(arrayBuffer);
      expect(text).toBe("Test");
    });
  });

  // ==========================================================================
  // Promises API Tests
  // ==========================================================================
  describe("Promises API", () => {
    it("promises.pipeline should work like pipeline", async () => {
      const readable = createReadableFromArray(["a", "b"], { objectMode: true });
      const transform = createTransform<string, string>(s => s.toUpperCase(), { objectMode: true });
      const collector = createCollector<string>();

      await promises.pipeline(readable, transform, collector);
      expect(collector.chunks).toEqual(["A", "B"]);
    });

    it("promises.finished should work like finished", async () => {
      const readable = createReadableFromArray([1], { objectMode: true });
      readable.on("data", () => {});

      await promises.finished(readable);
      expect(readable.readableEnded).toBe(true);
    });
  });

  // ==========================================================================
  // EventEmitter Extended Tests
  // ==========================================================================
  describe("EventEmitter Extended", () => {
    it("should support multiple listeners for same event", () => {
      const emitter = new EventEmitter();
      const results: number[] = [];

      emitter.on("test", () => results.push(1));
      emitter.on("test", () => results.push(2));
      emitter.emit("test");

      expect(results).toEqual([1, 2]);
    });

    it("should return listener count", () => {
      const emitter = new EventEmitter();
      emitter.on("test", () => {});
      emitter.on("test", () => {});
      emitter.on("other", () => {});

      expect(emitter.listenerCount("test")).toBe(2);
      expect(emitter.listenerCount("other")).toBe(1);
    });

    it("should return event names", () => {
      const emitter = new EventEmitter();
      emitter.on("a", () => {});
      emitter.on("b", () => {});

      const names = emitter.eventNames();
      expect(names).toContain("a");
      expect(names).toContain("b");
    });

    it("should return listeners array copy", () => {
      const emitter = new EventEmitter();
      const listener = (): void => {};
      emitter.on("test", listener);

      const listeners = emitter.listeners("test");
      expect(listeners).toContain(listener);
    });

    it("should prepend listener to beginning", () => {
      const emitter = new EventEmitter();
      const results: number[] = [];

      emitter.on("test", () => results.push(1));
      emitter.prependListener("test", () => results.push(2));
      emitter.emit("test");

      expect(results).toEqual([2, 1]);
    });

    it("should remove all listeners for specific event", () => {
      const emitter = new EventEmitter();
      emitter.on("a", () => {});
      emitter.on("a", () => {});
      emitter.on("b", () => {});

      emitter.removeAllListeners("a");

      expect(emitter.listenerCount("a")).toBe(0);
      expect(emitter.listenerCount("b")).toBe(1);
    });
  });

  // ==========================================================================
  // Uint8Array Utilities Extended Tests
  // ==========================================================================
  describe("Uint8Array Utilities Extended", () => {
    it("uint8ArrayEquals should return true for empty arrays", () => {
      expect(uint8ArrayEquals(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    });

    it("uint8ArrayEquals should return false for different lengths", () => {
      const a = new Uint8Array([1, 2]);
      const b = new Uint8Array([1, 2, 3]);
      expect(uint8ArrayEquals(a, b)).toBe(false);
    });

    it("uint8ArrayIndexOf should find pattern with start offset", () => {
      const haystack = stringToUint8Array("hello hello");
      const needle = stringToUint8Array("hello");
      expect(uint8ArrayIndexOf(haystack, needle, 1)).toBe(6);
    });

    it("uint8ArrayIndexOf should return start for empty needle", () => {
      const haystack = stringToUint8Array("test");
      expect(uint8ArrayIndexOf(haystack, new Uint8Array(0))).toBe(0);
    });

    it("concatUint8Arrays should concatenate empty array", () => {
      const result = concatUint8Arrays([]);
      expect(result.length).toBe(0);
    });

    it("concatUint8Arrays should return single array unchanged", () => {
      const input = new Uint8Array([1, 2, 3]);
      const result = concatUint8Arrays([input]);
      expect(result).toBe(input);
    });
  });

  // ==========================================================================
  // Transform Extended Tests
  // ==========================================================================
  describe("Transform Extended", () => {
    it("should handle async transform function", async () => {
      const transform = createTransform<number, number>(
        async n => {
          await new Promise(resolve => setTimeout(resolve, 1));
          return n * 2;
        },
        { objectMode: true }
      );

      const results: number[] = [];
      transform.on("data", (n: number) => results.push(n));

      transform.write(1);
      transform.write(2);
      transform.end();

      await new Promise<void>(resolve => transform.on("finish", resolve));
      expect(results).toEqual([2, 4]);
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

    it("should handle multiple destroy calls", () => {
      const transform = createTransform<string, string>(s => s, { objectMode: true });
      transform.destroy();
      expect(() => transform.destroy()).not.toThrow();
    });
  });
});
