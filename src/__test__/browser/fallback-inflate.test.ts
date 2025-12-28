/**
 * Test that Parse.browser.ts (with FallbackInflateRaw) can parse
 * ZIP files created by StreamingZip/ZipWriter
 */
import { describe, it, expect } from "vitest";
import { ZipWriter } from "../../modules/zip/streaming-zip.browser";
import { Parse } from "../../modules/unzip/parse.browser";

// Type helper for browser Parse which has different methods than Node version
type BrowserParse = Parse & {
  on(event: string, listener: (...args: any[]) => void): void;
  write(chunk: Uint8Array): void;
  end(): void;
};

describe("FallbackInflateRaw", () => {
  it("should parse ZIP created by ZipWriter", async () => {
    // Create a ZIP file with ZipWriter
    const chunks: Uint8Array[] = [];
    const zip = new ZipWriter({ level: 6 } as any);

    zip.on("data", (chunk: Uint8Array) => {
      chunks.push(chunk);
    });

    await zip.append("Hello, World!", { name: "test.txt" });
    await zip.finalize();

    // Concatenate all chunks
    const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
    const fullZip = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      fullZip.set(chunk, offset);
      offset += chunk.length;
    }

    console.log("ZIP size:", fullZip.length);

    // Parse the ZIP using Parse.browser.ts
    const parser = new Parse() as BrowserParse;
    const entries: Array<{ name: string; content: string }> = [];

    // Set up entry promise - wait for entry to be fully processed
    const entryPromise = new Promise<void>((resolve, reject) => {
      parser.on("entry", async (entry: any) => {
        console.log("Got entry:", entry.path, "type:", entry.type);

        if (entry.type === "File") {
          // Read manually from the entry stream
          const readChunks: Uint8Array[] = [];

          entry.on("data", (chunk: Uint8Array) => {
            console.log("Got chunk:", chunk.length, "bytes");
            readChunks.push(chunk);
          });

          entry.on("end", () => {
            console.log("Entry stream ended, total chunks:", readChunks.length);
            const totalLen = readChunks.reduce((acc, c) => acc + c.length, 0);
            const combined = new Uint8Array(totalLen);
            let pos = 0;
            for (const c of readChunks) {
              combined.set(c, pos);
              pos += c.length;
            }
            const content = new TextDecoder().decode(combined);
            entries.push({
              name: entry.path,
              content: content
            });
            resolve();
          });

          entry.on("error", (err: Error) => {
            console.error("Entry stream error:", err);
            reject(err);
          });
        } else {
          entry.autodrain();
        }
      });

      parser.on("error", (err: Error) => {
        console.error("Parser error:", err);
        reject(err);
      });
    });

    // Feed the data to the parser
    parser.write(fullZip);
    parser.end();

    // Wait for entry to be fully processed
    await entryPromise;

    console.log("Entry processed, entries:", entries.length);

    // Verify results
    expect(entries.length).toBe(1);
    expect(entries[0].name).toBe("test.txt");
    expect(entries[0].content).toBe("Hello, World!");
  }, 30000);

  it("should parse ZIP with multiple files", async () => {
    // Create a ZIP file with multiple files
    const chunks: Uint8Array[] = [];
    const zip = new ZipWriter({ level: 6 } as any);

    zip.on("data", (chunk: Uint8Array) => {
      chunks.push(chunk);
    });

    await zip.append("File 1 content", { name: "file1.txt" });
    await zip.append("File 2 content", { name: "file2.txt" });
    await zip.append("File 3 content", { name: "dir/file3.txt" });
    await zip.finalize();

    // Concatenate all chunks
    const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
    const fullZip = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      fullZip.set(chunk, offset);
      offset += chunk.length;
    }

    console.log("Multi-file ZIP size:", fullZip.length);

    // Parse the ZIP
    const parser = new Parse() as BrowserParse;
    const entries: Array<{ name: string; content: string }> = [];

    // Wait for all 3 entries
    const allEntriesPromise = new Promise<void>((resolve, reject) => {
      parser.on("entry", async (entry: any) => {
        console.log("Got entry:", entry.path);

        if (entry.type === "File") {
          const readChunks: Uint8Array[] = [];

          entry.on("data", (chunk: Uint8Array) => {
            readChunks.push(chunk);
          });

          entry.on("end", () => {
            const totalLen = readChunks.reduce((acc, c) => acc + c.length, 0);
            const combined = new Uint8Array(totalLen);
            let pos = 0;
            for (const c of readChunks) {
              combined.set(c, pos);
              pos += c.length;
            }
            entries.push({
              name: entry.path,
              content: new TextDecoder().decode(combined)
            });
            if (entries.length === 3) {
              resolve();
            }
          });

          entry.on("error", reject);
        } else {
          entry.autodrain();
        }
      });

      parser.on("error", reject);
    });

    // Feed the data to the parser
    parser.write(fullZip);
    parser.end();

    await allEntriesPromise;

    // Verify results
    expect(entries.length).toBe(3);
    expect(entries.find(e => e.name === "file1.txt")?.content).toBe("File 1 content");
    expect(entries.find(e => e.name === "file2.txt")?.content).toBe("File 2 content");
    expect(entries.find(e => e.name === "dir/file3.txt")?.content).toBe("File 3 content");
  }, 30000);
});
