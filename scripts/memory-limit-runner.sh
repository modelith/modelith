#!/usr/bin/env bash
# 渡されたコマンドを、使えるメモリ（仮想メモリ）に上限をかけて動かす。
# ミューテーションテスト（scripts/mutation.sh rust）で、cargo のテストの実行役（target.<host>.runner）として使う。
# 変異によっては、テストが終わらずにメモリを取り続ける（例: 構文解析の繰り返しの条件が逆になり、誤りを無限に足す）。
# 上限が無いと数秒でマシンのメモリを使い切り、CI では実行役ごと落ちる。上限があれば、そのテストだけが割り当てに失敗して止まる
# （cargo-mutants はテストの失敗として数える。変異に気づけたことになる）。
#   MEMORY_LIMIT_MIB=<MiB> scripts/memory-limit-runner.sh <コマンド> [<引数>...]
#   MEMORY_LIMIT_MIB を省いたときは 4096（4 GiB）。ふつうのテストは 1 GiB も使わない
#
# 終了コード: コマンドの終了コード。使い方の誤りと、上限をかけられないとき（macOS など）は 2
set -euo pipefail

limit=${MEMORY_LIMIT_MIB:-4096}
[[ $limit =~ ^[1-9][0-9]*$ ]] || { echo "ERROR: MEMORY_LIMIT_MIB は 1 以上の整数（MiB）にしてください: $limit" >&2; exit 2; }
(($# > 0)) || { echo "使い方: MEMORY_LIMIT_MIB=<MiB> scripts/memory-limit-runner.sh <コマンド> [<引数>...]" >&2; exit 2; }
ulimit -v $((limit * 1024)) 2>/dev/null || { echo "ERROR: この環境ではメモリの上限をかけられません（ulimit -v）" >&2; exit 2; }
exec "$@"
