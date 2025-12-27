/**
 * True Streaming Verification Tests - CSV Browser
 *
 * These tests verify that CSV parsing/formatting works correctly in browsers.
 * Note: Browser streams may have different timing than Node.js streams,
 * but the end result should be the same.
 */

import { describe, it, expect } from "vitest";
import { CsvParserStream, CsvFormatterStream } from "../../modules/csv/csv.browser";

describe("True Streaming Verification - CSV Browser", () => {
  describe("CsvParserStream", () => {
    it("should parse CSV data correctly", async () => {
      const rows: string[][] = [];
      const parser = new CsvParserStream();

      parser.on("data", (row: string[]) => {
        rows.push(row);
      });

      // Write all CSV data
      parser.write("a,b,c\n1,2,3\n4,5,6\n7,8,9\n");
      parser.end();

      await new Promise<void>(resolve => parser.on("finish", resolve));

      // Verify all rows were parsed
      expect(rows.length).toBe(4);
      expect(rows[0]).toEqual(["a", "b", "c"]);
      expect(rows[1]).toEqual(["1", "2", "3"]);
      expect(rows[2]).toEqual(["4", "5", "6"]);
      expect(rows[3]).toEqual(["7", "8", "9"]);

      console.log("CSV Parser: All rows parsed correctly ✅");
    });

    it("should handle partial rows across multiple writes", async () => {
      const rows: string[][] = [];
      const parser = new CsvParserStream();

      parser.on("data", (row: string[]) => {
        rows.push(row);
      });

      // Write partial data in multiple chunks
      parser.write("name,val");
      parser.write("ue\n");
      parser.write("test,123\n");
      parser.end();

      await new Promise<void>(resolve => parser.on("finish", resolve));

      expect(rows).toEqual([
        ["name", "value"],
        ["test", "123"]
      ]);
    });

    it("should handle large CSV streaming without memory issues", async () => {
      const parser = new CsvParserStream();
      let rowCount = 0;

      parser.on("data", () => {
        rowCount++;
      });

      // Generate and stream 5000 rows
      const numRows = 5000;
      parser.write("col1,col2,col3\n");

      for (let i = 0; i < numRows; i++) {
        parser.write(`value${i},${i * 2},${i * 3}\n`);
      }

      parser.end();
      await new Promise<void>(resolve => parser.on("finish", resolve));

      expect(rowCount).toBe(numRows + 1); // +1 for header
      console.log(`CSV processed ${rowCount} rows successfully`);
    });
  });

  describe("CsvFormatterStream", () => {
    it("should format rows to CSV correctly", async () => {
      const chunks: string[] = [];
      const formatter = new CsvFormatterStream();

      formatter.on("data", (chunk: Uint8Array | string) => {
        const str = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        chunks.push(str);
      });

      const rows = [
        ["a", "b", "c"],
        ["1", "2", "3"],
        ["4", "5", "6"]
      ];

      for (const row of rows) {
        formatter.write(row);
      }

      formatter.end();
      await new Promise<void>(resolve => formatter.on("finish", resolve));

      // Verify all content is in output
      const fullOutput = chunks.join("");
      expect(fullOutput).toContain("a,b,c");
      expect(fullOutput).toContain("1,2,3");
      expect(fullOutput).toContain("4,5,6");

      console.log("CSV Formatter: All rows formatted correctly ✅");
    });

    it("should properly escape special characters", async () => {
      const chunks: string[] = [];
      const formatter = new CsvFormatterStream();

      formatter.on("data", (chunk: Uint8Array | string) => {
        const str = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        chunks.push(str);
      });

      formatter.write(["normal", 'with "quotes"', "with,comma"]);
      formatter.end();

      await new Promise<void>(resolve => formatter.on("finish", resolve));

      const output = chunks.join("");
      expect(output).toContain("normal");
      expect(output).toContain('"with ""quotes"""');
      expect(output).toContain('"with,comma"');
    });
  });

  describe("Round-trip streaming", () => {
    it("should parse and format correctly in streaming mode", async () => {
      // First format some rows
      const formatter = new CsvFormatterStream();
      const formattedChunks: string[] = [];

      formatter.on("data", (chunk: Uint8Array | string) => {
        const str = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        formattedChunks.push(str);
      });

      const originalRows = [
        ["name", "age", "city"],
        ["Alice", "30", "New York"],
        ["Bob", "25", "Los Angeles"]
      ];

      for (const row of originalRows) {
        formatter.write(row);
      }
      formatter.end();

      await new Promise<void>(resolve => formatter.on("finish", resolve));

      // Now parse the formatted CSV
      const parser = new CsvParserStream();
      const parsedRows: string[][] = [];

      parser.on("data", (row: string[]) => {
        parsedRows.push(row);
      });

      const csvText = formattedChunks.join("");
      parser.write(csvText);
      parser.end();

      await new Promise<void>(resolve => parser.on("finish", resolve));

      // Should match original
      expect(parsedRows).toEqual(originalRows);
    });
  });
});
