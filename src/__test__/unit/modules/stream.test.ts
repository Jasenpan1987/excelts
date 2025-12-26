/**
 * Stream Module Tests
 *
 * Unit tests for universal stream utilities.
 * These tests verify that all APIs work identically in any environment.
 */

import { describe, it, expect } from "vitest";
import {
  BaseTransform,
  EventEmitter,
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
  isStream,
  isReadable,
  isWritable,
  isTransform,
  createTransform,
  createReadableFromArray,
  type TransformCallback
} from "../../../modules/stream/index.js";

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

  describe("BaseTransform", () => {
    class UpperCaseTransform extends BaseTransform<string, string> {
      processChunk(chunk: string, callback: TransformCallback<string>): void {
        callback(null, chunk.toUpperCase());
      }
    }

    it("should transform chunks correctly", async () => {
      const transform = new UpperCaseTransform({ objectMode: true });
      const chunks: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform.on("data", chunk => chunks.push(chunk));
        transform.on("finish", resolve);
      });

      transform.write("hello");
      transform.write("world");
      transform.end();

      await finishPromise;
      expect(chunks).toEqual(["HELLO", "WORLD"]);
    });

    it("should handle errors gracefully", async () => {
      class ErrorTransform extends BaseTransform<string, string> {
        processChunk(_chunk: string, callback: TransformCallback<string>): void {
          callback(new Error("Test error"));
        }
      }

      const transform = new ErrorTransform({ objectMode: true });

      const errorPromise = new Promise<Error>(resolve => {
        transform.on("error", resolve);
      });

      transform.write("test");

      const err = await errorPromise;
      expect(err.message).toBe("Test error");
    });

    it("should pipe to another transform", async () => {
      const transform1 = new UpperCaseTransform({ objectMode: true });

      class AddExclamation extends BaseTransform<string, string> {
        processChunk(chunk: string, callback: TransformCallback<string>): void {
          callback(null, chunk + "!");
        }
      }

      const transform2 = new AddExclamation({ objectMode: true });
      const results: string[] = [];

      const finishPromise = new Promise<void>(resolve => {
        transform2.on("data", chunk => results.push(chunk));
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
      expect(chunk.toUint8Array()).toBe(data);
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

      const line1 = await stream.pullUntil(stringToUint8Array("\n"), false);
      expect(uint8ArrayToString(line1)).toBe("Line1");
    });

    it("should include pattern when requested", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("Data|More"));
      stream.end();

      const result = await stream.pullUntil(stringToUint8Array("|"), true);
      expect(uint8ArrayToString(result)).toBe("Data|");
    });

    it("should track match position", async () => {
      const stream = new PullStream();

      stream.write(stringToUint8Array("0123456789"));
      stream.end();

      await stream.pullUntil(stringToUint8Array("5"), false);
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
        readable.on("data", n => results.push(n));
        readable.on("end", resolve);
      });

      readable.start();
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
});
