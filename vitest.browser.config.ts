import path from "path";
import { defineConfig, type Plugin } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";

const archiveDir = path.resolve("./src/modules/archive");
const streamDir = path.resolve("./src/modules/stream");
const csvDir = path.resolve("./src/modules/csv");
const sharedUtilsDir = path.resolve("./src/utils");
const xlsxDir = path.resolve("./src/modules/excel/xlsx");
const streamWriterDir = path.resolve("./src/modules/excel/stream");

/**
 * Vite plugin to redirect module imports to browser-specific versions.
 */
function browserRedirect(): Plugin {
  const sharedUtilsNodeEntry = path.join(sharedUtilsDir, "utils");
  const sharedUtilsNodeEntryTs = path.join(sharedUtilsDir, "utils.ts");
  const sharedUtilsBrowserEntryTs = path.join(sharedUtilsDir, "utils.browser.ts");

  const redirects: Record<string, Record<string, string>> = {
    // excel entrypoints (Workbook module)
    "/modules/excel/": {
      "./xlsx/xlsx": `${xlsxDir}/xlsx.browser.ts`,
      "../csv/csv": `${csvDir}/csv.browser.ts`,
      "./stream/workbook-writer": `${streamWriterDir}/workbook-writer.browser.ts`,
      "./stream/workbook-reader": `${streamWriterDir}/workbook-reader.browser.ts`,

      // excel internals that still import shared modules relatively
      "../../archive/parse": `${archiveDir}/parse.browser.ts`
    },

    "/modules/archive/": {
      "./compress": `${archiveDir}/compress.browser.ts`,
      "./crc32": `${archiveDir}/crc32.browser.ts`,
      "./streaming-compress": `${archiveDir}/streaming-compress.browser.ts`,
      "./parse": `${archiveDir}/parse.browser.ts`
    },
    "/modules/stream/": {
      "./streams": `${streamDir}/streams.browser.ts`
    }
  };

  return {
    name: "browser-redirect",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer) return null;

      // Avoid hardcoding ../../.. depth for shared utils. Instead, resolve the
      // import and redirect only when it would load the Node-only entry.
      if (source.startsWith(".") || source.startsWith("/")) {
        const resolved = path.normalize(path.resolve(path.dirname(importer), source));
        if (resolved === sharedUtilsNodeEntry || resolved === sharedUtilsNodeEntryTs) {
          return sharedUtilsBrowserEntryTs;
        }
      }

      for (const [pattern, map] of Object.entries(redirects)) {
        if (importer.includes(pattern) && map[source]) {
          return map[source];
        }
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
    setupFiles: ["./src/test/browser/setup.ts"],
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
    include: [
      "src/modules/**/__tests__/browser/**/*.test.ts",
      "src/utils/__tests__/browser/**/*.test.ts"
    ]
  }
});
