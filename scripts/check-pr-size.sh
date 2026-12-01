#!/usr/bin/env bash
# PR の大きさを数え、大きすぎれば注意を出す。止めはしない（いつも 0 で終わる）。CI の conventions が呼ぶ。
#   scripts/check-pr-size.sh <向け先の参照> [<上限の行数>]
#   例: scripts/check-pr-size.sh origin/dev
# 数えるのは <向け先の参照>...HEAD の差分のうち、生成物（harness.conf の HARNESS_GENERATED_PATHS）とバイナリを除いた行。
# 上限の既定は 1000 行（Google の small CLs）。GitHub Actions の中では注意（::warning::）として PR に出す。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# shellcheck source=pr-size-lib.sh
source scripts/pr-size-lib.sh
# shellcheck source=harness.conf
source scripts/harness.conf

base=${1:?使い方: scripts/check-pr-size.sh <向け先の参照> [<上限の行数>]}
limit=${2:-1000}

total=$(git diff --numstat "$base...HEAD" | pr_size_count "${HARNESS_GENERATED_PATHS:-}")
if notice=$(pr_size_notice "$total" "$limit"); then
  if [[ -n ${GITHUB_ACTIONS:-} ]]; then
    echo "::warning title=PR が大きすぎます::$notice"
  else
    echo "注意: $notice" >&2
  fi
else
  echo "PR の大きさ OK: 生成物を除いて $total 行（目安は $limit 行まで）"
fi
