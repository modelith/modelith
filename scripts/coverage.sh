#!/usr/bin/env bash
# テストのカバレッジ（テストが通ったコードの割合）を測る（docs/development/testing.md の「テストの質と速さを測る」）。
#   scripts/coverage.sh
#
# 単体・結合テストを、計測付きでもう一度動かす。時間がかかるので check.sh には入れず、手元と、週に 1 回の
# Quality ワークフロー（.github/workflows/quality.yml）で動かす。割合で失敗にはしない（基準はまだ決めていない）。
#
# 結果（どれもコミットしない）:
#   target/llvm-cov/html/index.html   Rust（crates/*。#[test] と crates/*/tests）
#   web/reports/coverage/index.html    web（Vitest）
#   cli/reports/coverage/index.html    cli（Vitest）
# web と cli のテストから呼んだ Rust のコア（wasm）の中は、Rust の側の数に入らない。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

if ! command -v cargo-llvm-cov >/dev/null; then
  echo "ERROR: cargo-llvm-cov が必要です（rustup component add llvm-tools-preview && cargo install --locked cargo-llvm-cov）" >&2
  exit 1
fi

echo "==> Rust"
cargo llvm-cov clean --workspace
cargo llvm-cov --workspace --no-report --quiet
cargo llvm-cov report --html
cargo llvm-cov report --summary-only

# web と cli のテストは、Rust のコアの wasm を使う。cli のテストは、PNG のフォントも使う
scripts/build-wasm.sh
scripts/fetch-fonts.sh
echo "==> web"
npm run --prefix web -s coverage
echo "==> cli"
npm run --prefix cli -s coverage
