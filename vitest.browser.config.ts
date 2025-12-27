import path from "path";
import { defineConfig, type Plugin } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";

const zipDir = path.resolve("./src/modules/zip");
const streamDir = path.resolve("./src/modules/stream");
const csvDir = path.resolve("./src/modules/csv");
const utilsDir = path.resolve("./src/utils");
const xlsxDir = path.resolve("./src/xlsx");
const docDir = path.resolve("./src/doc");
const streamWriterDir = path.resolve("./src/stream");

/**
 * Vite plugin to redirect module imports to browser-specific versions.
 */
function browserRedirect(): Plugin {
  const redirects: Record<string, Record<string, string>> = {
    "/modules/zip/": {
      "./compress": `${zipDir}/compress.browser.ts`,
      "./crc32": `${zipDir}/crc32.browser.ts`,
      "./stream-compress": `${zipDir}/stream-compress.browser.ts`
    },
    "/modules/unzip/": {
      "../zip/compress": `${zipDir}/compress.browser.ts`
    },
    "/modules/stream/": {
      "./streams": `${streamDir}/streams.browser.ts`
    },
    "/modules/csv/": {
      "../stream/streams": `${streamDir}/streams.browser.ts`,
      "./streams": `${streamDir}/streams.browser.ts`
    },
    // stream-buf.ts imports from ../modules/stream/streams.js
    "/utils/": {
      "../modules/stream/streams.js": `${streamDir}/streams.browser.ts`,
      "./zip-stream": `${utilsDir}/zip-stream.browser.ts`,
      "./encryptor": `${utilsDir}/encryptor.browser.ts`,
      "./utils": `${utilsDir}/utils.browser.ts`
    },
    // xlsx imports
    "/xlsx/": {
      "../utils/zip-stream": `${utilsDir}/zip-stream.browser.ts`,
      "../utils/encryptor": `${utilsDir}/encryptor.browser.ts`,
      "../utils/utils": `${utilsDir}/utils.browser.ts`
    },
    // doc imports
    "/doc/": {
      "../xlsx/xlsx": `${xlsxDir}/xlsx.browser.ts`,
      "../utils/utils": `${utilsDir}/utils.browser.ts`
    },
    // stream writer/reader imports (src/stream/)
    "/stream/": {
      "../modules/stream/streams": `${streamDir}/streams.browser.ts`,
      "./workbook-writer": `${streamWriterDir}/workbook-writer.base.ts`,
      "./workbook-reader": `${streamWriterDir}/workbook-reader.base.ts`,
      "./worksheet-reader": `${streamWriterDir}/worksheet-reader.base.ts`,
      "./hyperlink-reader": `${streamWriterDir}/hyperlink-reader.base.ts`,
      "./worksheet-reader.base": `${streamWriterDir}/worksheet-reader.base.ts`,
      "./workbook-reader.base": `${streamWriterDir}/workbook-reader.base.ts`,
      "./hyperlink-reader.base": `${streamWriterDir}/hyperlink-reader.base.ts`,
      "../utils/encryptor": `${utilsDir}/encryptor.browser.ts`,
      "../utils/utils": `${utilsDir}/utils.browser.ts`
    },
    // browser test imports (from src/__test__/browser/)
    "/__test__/browser/": {
      "../../doc/workbook": `${docDir}/workbook.browser.ts`,
      "../../stream/workbook-writer": `${streamWriterDir}/workbook-writer.base.ts`,
      "../../stream/workbook-reader": `${streamWriterDir}/workbook-reader.base.ts`
    }
  };

  const aliases: Record<string, string> = {
    // No aliases - using relative paths
  };

  return {
    name: "browser-redirect",
    enforce: "pre",
    resolveId(source, importer) {
      if (aliases[source]) return aliases[source];
      if (!importer) return null;
      for (const [pattern, map] of Object.entries(redirects)) {
        if (importer.includes(pattern) && map[source]) return map[source];
      }
      return null;
    }
  };
}

export default defineConfig({
  plugins: [browserRedirect()],
  define: {
    global: "globalThis"
  },
  test: {
    globals: true,
    testTimeout: 30000,
    setupFiles: ["./src/__test__/browser/setup.ts"],
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      instances: [
        {
          browser: "chromium"
        }
      ]
    },
    include: ["src/__test__/browser/**/*.test.ts"]
  }
});
