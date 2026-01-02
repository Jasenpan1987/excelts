import { defineConfig, type Plugin } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import tsconfigPaths from "vite-tsconfig-paths";
import fs from "node:fs";
import path from "node:path";

function preferBrowserFiles(): Plugin {
  return {
    name: "excelts-prefer-browser-files",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (source.startsWith("\0") || source.startsWith("virtual:") || source.startsWith("node:")) {
        return null;
      }

      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true
      });

      if (!resolved || resolved.external) return resolved;

      const resolvedId = resolved.id;
      if (!path.isAbsolute(resolvedId)) return resolved;

      const cleanId = resolvedId.split("?")[0].split("#")[0];
      if (cleanId.includes(".browser.")) return resolved;

      const ext = path.extname(cleanId);
      if (!ext || cleanId.endsWith(".d.ts")) return resolved;

      const candidate = cleanId.slice(0, -ext.length) + ".browser" + ext;
      if (fs.existsSync(candidate)) return candidate;

      return resolved;
    }
  };
}

export default defineConfig({
  plugins: [preferBrowserFiles(), tsconfigPaths()],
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
