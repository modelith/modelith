# shellcheck shell=bash
# 安定版に写す PR（main 向けの fix/*）を確かめるときの判断（純粋関数）。I/O を持たない。呼ぶのは scripts/check-backport.sh。
# 決まりは ADR-0030：修正はまず dev に入れてプレビュー版で出し、7 日たってから main に cherry-pick -x で写す。例外はメンテナが開ける。
# scripts/lib/ は plugin-sdk と同じ内容を保つ場所なので、本体だけのこの判断は、そこには置かない。

# 写しの検査が要る PR か。main に向けた fix/* だけが対象（版の書き換えの chore/release-v* や、docs/*・ci/* などは対象外）。
# 例: backport_applies main fix/patch-0.2.2 → 0
#     backport_applies main chore/release-v0.2.2 → 1
#     backport_applies dev fix/label-overlap → 1
backport_applies() {
  local base=$1 head=$2
  [[ $base == main && $head == fix/* ]]
}

# コミットの本文から、写す元のコミット（git cherry-pick -x が足す行）を取り出す。複数あれば最後のもの。
# 見つかれば sha を標準出力に出して 0、無ければ 1。
# 例: backport_source_sha $'fix: a\n\n(cherry picked from commit 91f73493ba477859fc1e7b06c2c0c942f9300da0)' → 91f73493ba477859fc1e7b06c2c0c942f9300da0
#     backport_source_sha 'fix: a' → 1
backport_source_sha() {
  local message=$1 line sha=""
  while IFS= read -r line; do
    if [[ $line =~ ^\(cherry\ picked\ from\ commit\ ([0-9a-f]{40})\)$ ]]; then
      sha=${BASH_REMATCH[1]}
    fi
  done <<<"$message"
  [[ -n $sha ]] || return 1
  echo "$sha"
}

# プレビュー版として公開してから、写してよいだけの日数がたったか。たっていれば 0、まだなら残りの日数を 1 行で出して 1。
# 例: backport_age_ok 1000000 $((1000000 + 7 * 86400)) 7 → 0（ちょうど 7 日）
#     backport_age_ok 1000000 $((1000000 + 6 * 86400)) 7 → 1（「あと 1 日」）
backport_age_ok() {
  local published=$1 now=$2 days=$3
  local need=$((days * 86400)) elapsed=$((now - published))
  ((elapsed >= need)) && return 0
  echo "あと $(((need - elapsed + 86399) / 86400)) 日"
  return 1
}

# 例外のラベルを付けた人が、メンテナか。メンテナなら 0、そうでなければ 1。
# 例: backport_is_maintainer engineer-fumi 'engineer-fumi' → 0
#     backport_is_maintainer some-bot 'engineer-fumi|other' → 1
#     backport_is_maintainer '' 'engineer-fumi' → 1
backport_is_maintainer() {
  local actor=$1 maintainers=$2
  [[ -n $actor && $actor =~ ^($maintainers)$ ]]
}
