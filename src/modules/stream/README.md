# Stream Module

Universal stream utilities that work **identically** in both Browser and Node.js environments.

## Features

- ✅ **100% cross-platform**: Same API, same types, same behavior everywhere
- ✅ **Single entry point**: Just `import from './modules/stream'`
- ✅ **No environment detection needed**: Works automatically in any runtime
- ✅ **Type-safe**: Full TypeScript support with consistent types

## Usage

```typescript
import {
  // Core classes
  BaseTransform,
  BufferedStream,
  PullStream,
  ChunkedBuilder,
  TransactionalChunkedBuilder,
  EventEmitter,

  // Utilities
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf,
  concatUint8Arrays,
  createTransform,
  createCollector,
  createReadableFromArray,

  // Type guards
  isStream,
  isReadable,
  isWritable,
  isTransform,

  // Types
  type TransformCallback,
  type BaseTransformOptions,
  type BufferedStreamOptions,
  type ChunkedBuilderOptions,
  type PullStreamOptions
} from "./modules/stream";
```

## Components

### BaseTransform

Abstract base class for creating custom transform streams.

```typescript
import { BaseTransform, type TransformCallback } from "./modules/stream";

class UpperCaseTransform extends BaseTransform<string, string> {
  processChunk(chunk: string, callback: TransformCallback<string>): void {
    callback(null, chunk.toUpperCase());
  }
}

const transform = new UpperCaseTransform({ objectMode: true });
transform.on("data", chunk => console.log(chunk));
transform.write("hello"); // Output: HELLO
transform.end();
```

### BufferedStream

Stream with efficient internal buffering.

```typescript
import { BufferedStream, stringToUint8Array, uint8ArrayToString } from "./modules/stream";

const stream = new BufferedStream({ batchSize: 1024 });

stream.write("Hello ");
stream.write("World");
stream.write(stringToUint8Array("!"));

const data = stream.toUint8Array();
console.log(uint8ArrayToString(data)); // "Hello World!"
```

### ChunkedBuilder

Efficient string builder with optional transaction support.

```typescript
import { ChunkedBuilder, TransactionalChunkedBuilder } from "./modules/stream";

// Basic usage
const builder = new ChunkedBuilder();
builder.push("<xml>");
builder.pushAll(["<item>1</item>", "<item>2</item>"]);
builder.push("</xml>");
console.log(builder.toString());

// With rollback support
const txBuilder = new TransactionalChunkedBuilder();
txBuilder.push("start");
txBuilder.snapshot();
txBuilder.push("temp");
txBuilder.rollback(); // Removes 'temp'
console.log(txBuilder.toString()); // "start"
```

### PullStream

Stream that supports pulling data by count or pattern.

```typescript
import { PullStream, stringToUint8Array, uint8ArrayToString } from "./modules/stream";

const stream = new PullStream();
stream.write(stringToUint8Array("Line1\nLine2\n"));
stream.end();

// Pull until newline
const line1 = await stream.pullUntil(stringToUint8Array("\n"), false);
console.log(uint8ArrayToString(line1)); // "Line1"

// Pull exact bytes
const bytes = await stream.pull(5);
```

### Utility Functions

```typescript
import {
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf,
  concatUint8Arrays,
  createTransform,
  createCollector,
  createReadableFromArray
} from "./modules/stream";

// String/Binary conversion
const binary = stringToUint8Array("Hello, 世界!");
const str = uint8ArrayToString(binary);

// Binary operations
const isEqual = uint8ArrayEquals(arr1, arr2);
const index = uint8ArrayIndexOf(haystack, needle);
const combined = concatUint8Arrays([arr1, arr2, arr3]);

// Factory functions
const transform = createTransform<number, number>(n => n * 2, { objectMode: true });
const collector = createCollector<string>();
const readable = createReadableFromArray(["a", "b", "c"]);
```

## Binary Data

All binary operations use `Uint8Array`, which works natively in both environments:

```typescript
// Works in Browser and Node.js
const data = stringToUint8Array("Hello");
console.log(data instanceof Uint8Array); // true

// In Node.js, you can also pass Buffer (which extends Uint8Array)
const buffer = Buffer.from("Hello");
stream.write(buffer); // Works fine
```

## Piping Streams

```typescript
const upper = new UpperCaseTransform({ objectMode: true });
const collector = createCollector<string>();

upper.pipe(collector);
upper.write("hello");
upper.end();

// collector.chunks contains ['HELLO']
```
