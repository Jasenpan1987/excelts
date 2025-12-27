/**
 * Test ACTUAL Excel streaming write behavior in browser
 * This tests the real WorkbookWriter, not just compression
 */

import { describe, it, expect } from "vitest";
import * as ExcelTS from "../../index.browser";

describe("Real Excel Streaming Write - Browser", () => {
  it("should test small Excel (100 rows) streaming behavior", async () => {
    const chunks: { time: number; size: number }[] = [];
    const startTime = performance.now();

    // Create a writable stream to capture chunks
    const outputChunks: Uint8Array[] = [];
    const writable = new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push({
          time: Math.round(performance.now() - startTime),
          size: chunk.length
        });
        outputChunks.push(chunk);
      }
    });

    const workbook = new ExcelTS.stream.xlsx.WorkbookWriter({
      stream: writable
    });

    const worksheet = workbook.addWorksheet("Sheet1");

    // Write 100 rows
    for (let i = 0; i < 100; i++) {
      worksheet.addRow([`Row ${i}`, i, `Data ${i}`]).commit();
    }

    const chunksBeforeCommit = chunks.length;
    console.log(`Chunks before worksheet.commit(): ${chunksBeforeCommit}`);

    await worksheet.commit();
    const chunksAfterWorksheetCommit = chunks.length;
    console.log(`Chunks after worksheet.commit(): ${chunksAfterWorksheetCommit}`);

    await workbook.commit();
    console.log(`Chunks after workbook.commit(): ${chunks.length}`);

    // Summary
    console.log("\n=== Small Excel (100 rows) Timeline ===");
    for (const c of chunks) {
      console.log(`[${c.time}ms] chunk: ${c.size} bytes`);
    }

    const totalSize = outputChunks.reduce((sum, c) => sum + c.length, 0);
    console.log(`\nTotal: ${chunks.length} chunks, ${totalSize} bytes`);
    console.log(`Chunks during row writes: ${chunksBeforeCommit}`);
    console.log(
      `Chunks during worksheet commit: ${chunksAfterWorksheetCommit - chunksBeforeCommit}`
    );
    console.log(`Chunks during workbook commit: ${chunks.length - chunksAfterWorksheetCommit}`);

    if (chunksBeforeCommit > 0) {
      console.log("✅ TRUE STREAMING: Data emitted during row writes");
    } else if (chunksAfterWorksheetCommit > chunksBeforeCommit) {
      console.log("⚠️ PARTIAL STREAMING: Data emitted at worksheet commit");
    } else {
      console.log("❌ NOT STREAMING: All data emitted at workbook commit");
    }

    expect(chunks.length).toBeGreaterThan(0);
  });

  it("should test large Excel (10000 rows) streaming behavior", async () => {
    const chunks: { time: number; size: number }[] = [];
    const startTime = performance.now();

    const outputChunks: Uint8Array[] = [];
    const writable = new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push({
          time: Math.round(performance.now() - startTime),
          size: chunk.length
        });
        outputChunks.push(chunk);
      }
    });

    const workbook = new ExcelTS.stream.xlsx.WorkbookWriter({
      stream: writable
    });

    const worksheet = workbook.addWorksheet("Sheet1");

    // Write 10000 rows
    for (let i = 0; i < 10000; i++) {
      worksheet.addRow([`Row ${i}`, i, `Data ${i}`, `More data ${i}`, `Even more ${i}`]).commit();

      // Check chunks at intervals
      if (i === 1000 || i === 5000 || i === 9000) {
        console.log(`At row ${i}: ${chunks.length} chunks emitted`);
      }
    }

    const chunksBeforeCommit = chunks.length;
    console.log(`\nChunks before worksheet.commit(): ${chunksBeforeCommit}`);

    await worksheet.commit();
    const chunksAfterWorksheetCommit = chunks.length;
    console.log(`Chunks after worksheet.commit(): ${chunksAfterWorksheetCommit}`);

    await workbook.commit();
    console.log(`Chunks after workbook.commit(): ${chunks.length}`);

    const totalSize = outputChunks.reduce((sum, c) => sum + c.length, 0);
    console.log(`\n=== Large Excel (10000 rows) Summary ===`);
    console.log(`Total: ${chunks.length} chunks, ${totalSize} bytes`);
    console.log(`Chunks during row writes: ${chunksBeforeCommit}`);
    console.log(
      `Chunks during worksheet commit: ${chunksAfterWorksheetCommit - chunksBeforeCommit}`
    );
    console.log(`Chunks during workbook commit: ${chunks.length - chunksAfterWorksheetCommit}`);

    if (chunksBeforeCommit > 0) {
      console.log("✅ TRUE STREAMING: Data emitted during row writes");
    } else if (chunksAfterWorksheetCommit > chunksBeforeCommit) {
      console.log("⚠️ PARTIAL STREAMING: Data emitted at worksheet commit");
    } else {
      console.log("❌ NOT STREAMING: All data emitted at workbook commit");
    }

    expect(chunks.length).toBeGreaterThan(0);
  });
});
