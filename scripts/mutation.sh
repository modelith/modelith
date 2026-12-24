#!/usr/bin/env bash
# ミューテーションテストを動かす（docs/development/testing.md の「テストの質と速さを測る」）。
# コードを少しずつ壊し（比較の向きを変える・値を変える・関数を空にするなど）、テストがそれに気づくか（壊れたものを「殺せる」か）を数える。
#   scripts/mutation.sh rust [<shard>/<shards>]   Rust（cargo-mutants。例: scripts/mutation.sh rust 0/8 で 8 分けのうち最初の 1 つ）
#   scripts/mutation.sh web                       web の TypeScript（Stryker。テストは Vitest だけで、e2e は動かさない）
#   scripts/mutation.sh cli                       cli の TypeScript（Stryker）
#
# Rust のテストは、メモリの上限をかけて動かす（scripts/memory-limit-runner.sh。終わらない変異でマシンごと落ちないように）。
#
# とても時間がかかる（Rust の全体で 6 時間ほど）ので check.sh には入れず、手元と、
# 定期的に動く Mutation ワークフロー（.github/workflows/mutation.yml）で動かす。
# テストが気づかなかった変更（生き残り）があっても失敗にしない（割合の基準はまだ決めていない）。動かせなかったときだけ失敗にする。
#
# 注意: web と cli は、ファイルをその場で書き換えて試し、終わったら元に戻す（Stryker の inPlace。
# web と cli は互いのフォルダのファイルを読むので、別の場所に写して試せない）。途中で止めたら git の差分を確かめる。
#
# 結果（どれもコミットしない）:
#   mutants.out/（shard を指定したときは mutants.out-<shard>/mutants.out/）  Rust。生き残りは missed.txt
#   web/reports/mutation/index.html・cli/reports/mutation/index.html  TypeScript
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

target=${1:-}
case $target in
  rust)
    shard=${2:-}
    command -v cargo-mutants >/dev/null || { echo "ERROR: cargo-mutants が必要です（cargo install --locked cargo-mutants）" >&2; exit 1; }
    args=(--workspace)
    out=mutants.out
    if [[ -n $shard ]]; then
      [[ $shard =~ ^[0-9]+/[0-9]+$ ]] || { echo "ERROR: shard は <番号>/<数> の形にしてください（例: 0/8）" >&2; exit 1; }
      args+=(--shard "$shard")
      out="mutants.out-${shard%/*}"
    fi
    # 終わらずにメモリを取り続ける変異で、マシンごと落ちないよう、テストの実行に上限をかける（scripts/memory-limit-runner.sh）。
    # 上限をかけられない環境（macOS など）では、注意だけ出して上限なしで動かす
    host=$(rustc -vV | sed -n 's/^host: //p')
    runner_var="CARGO_TARGET_$(tr 'a-z-' 'A-Z_' <<<"$host")_RUNNER"
    if (ulimit -v 4194304) 2>/dev/null; then
      export "$runner_var=$PWD/scripts/memory-limit-runner.sh"
    else
      echo "注意: この環境ではテストのメモリに上限をかけられません。終わらない変異でメモリを使い切ることがあります" >&2
    fi
    status=0
    cargo mutants "${args[@]}" --output "$out" || status=$?
    # cargo-mutants の終了コード: 0 すべて殺せた、2 生き残りがある、3 時間切れがある。それ以外は動かせなかった
    case $status in
      0 | 2 | 3) ;;
      *) exit "$status" ;;
    esac
    ;;
  web | cli)
    # テストは Rust のコアの wasm を使う。cli のテストは、PNG のフォントも使う
    scripts/build-wasm.sh
    [[ $target == cli ]] && scripts/fetch-fonts.sh
    npm run --prefix "$target" -s mutation
    ;;
  *)
    echo "使い方: scripts/mutation.sh rust [<shard>/<shards>] | web | cli" >&2
    exit 1
    ;;
esac
