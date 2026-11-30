// cli のテスト（単体・結合）。コアは Rust の wasm を使うので、先に scripts/build-wasm.sh が要る（scripts/check.sh が実行する）。
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // カバレッジ（npm run coverage。scripts/coverage.sh が使う）。コアの wasm の中は Rust の側で測る
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/*.d.ts"],
      reporter: ["text-summary", "html", "json-summary"],
      reportsDirectory: "reports/coverage",
    },
  },
});
