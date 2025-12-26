/**
 * Stream Module Examples
 *
 * Demonstrates usage of universal stream utilities.
 * All examples work identically in browser and Node.js.
 */

import {
  BaseTransform,
  BufferedStream,
  ChunkedBuilder,
  TransactionalChunkedBuilder,
  PullStream,
  createTransform,
  stringToUint8Array,
  uint8ArrayToString,
  type TransformCallback
} from "./index.js";

/**
 * Example 1: Using BaseTransform for custom transformation
 */
class UpperCaseTransform extends BaseTransform<string, string> {
  processChunk(chunk: string, callback: TransformCallback<string>): void {
    try {
      const result = chunk.toUpperCase();
      callback(null, result);
    } catch (err) {
      callback(err as Error);
    }
  }
}

export async function exampleBaseTransform(): Promise<void> {
  console.log("\n=== BaseTransform Example ===");

  const transform = new UpperCaseTransform({ objectMode: true });

  transform.on("data", (chunk: string) => {
    console.log("Transformed:", chunk);
  });

  transform.write("hello world");
  transform.write("this is a test");
  transform.end();

  await new Promise<void>(resolve => transform.on("finish", resolve));
}

/**
 * Example 2: Using BufferedStream for accumulation
 */
export function exampleBufferedStream(): void {
  console.log("\n=== BufferedStream Example ===");

  const buffered = new BufferedStream({ batchSize: 1024 });

  // Write some data
  buffered.write("Hello ");
  buffered.write("World!");
  buffered.write(stringToUint8Array(" This is a test."));

  console.log("Buffered length:", buffered.bufferedLength);

  // Get all data as Uint8Array
  const allData = buffered.toUint8Array();
  console.log("All data:", uint8ArrayToString(allData));
}

/**
 * Example 3: Using ChunkedBuilder for efficient string building
 */
export function exampleChunkedBuilder(): void {
  console.log("\n=== ChunkedBuilder Example ===");

  const builder = new ChunkedBuilder({ chunkSize: 10 });

  // Simulate building an XML document
  builder.push('<?xml version="1.0"?>');
  builder.push("<root>");
  builder.pushAll(["<item>1</item>", "<item>2</item>", "<item>3</item>"]);
  builder.push("</root>");

  console.log("Built string:", builder.toString());
  console.log("Cursor position:", builder.cursor);
}

/**
 * Example 4: Using TransactionalChunkedBuilder for rollback support
 */
export function exampleTransactionalBuilder(): void {
  console.log("\n=== TransactionalChunkedBuilder Example ===");

  const builder = new TransactionalChunkedBuilder();

  builder.push("<record>");

  // Take a snapshot before making potentially invalid changes
  builder.snapshot();

  builder.push("<field>");
  builder.push("invalid data that might fail validation");

  // Simulate validation failure - rollback
  console.log("Before rollback:", builder.toString());
  builder.rollback();
  console.log("After rollback:", builder.toString());

  // Now add valid data
  builder.snapshot();
  builder.push("<name>Valid Name</name>");
  builder.commit();

  builder.push("</record>");

  console.log("Final result:", builder.toString());
}

/**
 * Example 5: Using PullStream for pattern-based reading
 */
export async function examplePullStream(): Promise<void> {
  console.log("\n=== PullStream Example ===");

  const stream = new PullStream();

  // Write some data
  stream.write(stringToUint8Array("Line1\nLine2\nLine3\n"));
  stream.end();

  // Pull data until newline
  const line1 = await stream.pullUntil(stringToUint8Array("\n"), false);
  console.log("Line 1:", uint8ArrayToString(line1));

  const line2 = await stream.pullUntil(stringToUint8Array("\n"), false);
  console.log("Line 2:", uint8ArrayToString(line2));

  // Pull remaining bytes
  const remaining = await stream.pull(6);
  console.log("Remaining:", uint8ArrayToString(remaining));
}

/**
 * Example 6: Using createTransform factory
 */
export async function exampleCreateTransform(): Promise<void> {
  console.log("\n=== createTransform Example ===");

  // Create a transform that doubles numbers
  const doubler = createTransform<number, number>(n => n * 2, { objectMode: true });

  const results: number[] = [];
  doubler.on("data", n => results.push(n));

  doubler.write(1);
  doubler.write(2);
  doubler.write(3);
  doubler.end();

  await new Promise<void>(resolve => doubler.on("finish", resolve));

  console.log("Doubled values:", results);
}

/**
 * Example 7: Piping transforms together
 */
export async function examplePipeTransforms(): Promise<void> {
  console.log("\n=== Pipe Transforms Example ===");

  const upper = new UpperCaseTransform({ objectMode: true });

  class AddPrefix extends BaseTransform<string, string> {
    processChunk(chunk: string, callback: TransformCallback<string>): void {
      callback(null, `[PREFIX] ${chunk}`);
    }
  }

  const prefixer = new AddPrefix({ objectMode: true });

  // Pipe: input -> uppercase -> add prefix -> output
  upper.pipe(prefixer);

  const results: string[] = [];
  prefixer.on("data", chunk => results.push(chunk));

  upper.write("hello");
  upper.write("world");
  upper.end();

  await new Promise<void>(resolve => prefixer.on("finish", resolve));

  console.log("Piped results:", results);
}

/**
 * Run all examples
 */
export async function runAllExamples(): Promise<void> {
  await exampleBaseTransform();
  exampleBufferedStream();
  exampleChunkedBuilder();
  exampleTransactionalBuilder();
  await examplePullStream();
  await exampleCreateTransform();
  await examplePipeTransforms();

  console.log("\n=== All examples completed ===");
}
