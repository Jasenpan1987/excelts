import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";
import { playwright } from "@vitest/browser-playwright";
import path from "path";

export default defineConfig({
  plugins: [tsconfigPaths()],
  resolve: {
    extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
    alias: {
      // Stream module - browser version uses Web Streams API
      // Use relative path matching for Vite
      "@modules/stream/streams": path.resolve("./src/modules/stream/streams.browser.ts"),
      "./streams": path.resolve("./src/modules/stream/streams.browser.ts")
    }
  },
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
