#!/usr/bin/env bash
# ファジング（カバレッジを見ながら入力を変え、落ちる入力を探す。docs/development/testing.md の「テストの質と速さを測る」）。
#   scripts/fuzz.sh [<秒>] [<ターゲット>...]
#
# ターゲットは crates/modelith-core/fuzz/fuzz_targets/ にある（既定はすべて）。1 つあたり <秒>（既定 60）だけ動かす。
# cargo-fuzz と nightly のツールチェーンが要るので check.sh には入れず、手元と、週に 1 回の
# Quality ワークフロー（.github/workflows/quality.yml）で動かす。落ちる入力が見つかったら失敗にする。
#
# 種は crates/modelith-core/fuzz/corpus/<ターゲット>/seed-*（コミットする）と、parse には reference/golden/cases/ のテキスト。
# 見つかった入力は crates/modelith-core/fuzz/artifacts/<ターゲット>/ に残る（コミットしない。直したら、縮めたものを種か単体テストにする）。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)/crates/modelith-core"

seconds=${1:-60}
shift || true
if ! cargo +nightly fuzz --version >/dev/null 2>&1; then
  echo "ERROR: nightly と cargo-fuzz が必要です（rustup toolchain install nightly --profile minimal && cargo install --locked cargo-fuzz）" >&2
  exit 1
fi
targets=("$@")
if [[ ${#targets[@]} -eq 0 ]]; then
  mapfile -t targets < <(cargo +nightly fuzz list)
fi

for target in "${targets[@]}"; do
  echo "==> $target（${seconds} 秒）"
  corpus=(fuzz/corpus/"$target")
  if [[ $target == parse ]]; then
    corpus+=(../../reference/golden/cases)
  fi
  cargo +nightly fuzz run "$target" "${corpus[@]}" -- -max_total_time="$seconds"
done
