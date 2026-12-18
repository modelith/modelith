#!/usr/bin/env bash
# 安定版に写す PR（main 向けの fix/*）が ADR-0030 に従っているかを確かめる。CI の conventions が呼ぶ。
#   scripts/check-backport.sh <向け先> <元のブランチ> <PR の番号> [<main の参照> <dev の参照>]
#   参照の既定は origin/main と origin/dev。PR のコミットは <main の参照>..HEAD。
# 確かめること（各コミットについて）:
#   1. git cherry-pick -x で写したもので、元のコミットが dev に入っている
#   2. 元のコミットを含むプレビュー版（alpha・beta）が公開されてから BACKPORT_MIN_DAYS 日（既定 7）たっている
# PR に例外のラベル（patch-exception）があり、最後に付けたのがメンテナ（harness.conf の HARNESS_MAINTAINERS）なら、確かめずに通す。
# GitHub の API は gh で呼ぶ（GITHUB_REPOSITORY と GH_TOKEN が要る）。テストでは CHECK_BACKPORT_GH で差し替え、CHECK_BACKPORT_NOW で今の時刻を決める。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# shellcheck source=backport-lib.sh
source scripts/backport-lib.sh
# shellcheck source=harness.conf
source scripts/harness.conf

base=${1:?使い方: scripts/check-backport.sh <向け先> <元のブランチ> <PR の番号> [<main の参照> <dev の参照>]}
head=${2:?}
pr=${3:?}
main=${4:-origin/main}
dev=${5:-origin/dev}
gh_cmd=${CHECK_BACKPORT_GH:-gh}
now=${CHECK_BACKPORT_NOW:-$(date +%s)}
days=${BACKPORT_MIN_DAYS:-7}
repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY が要ります（例: modelith/modelith）}
label=patch-exception

if ! backport_applies "$base" "$head"; then
  echo "写しの検査は要りません（$head → $base）"
  exit 0
fi

# 例外：ラベルが今も付いていて、最後に付けたのがメンテナなら通す
labels=$("$gh_cmd" api "repos/$repo/issues/$pr" --jq '.labels[].name')
if grep -qx "$label" <<<"$labels"; then
  actor=$("$gh_cmd" api "repos/$repo/issues/$pr/events" --paginate \
    --jq ".[] | select(.event == \"labeled\" and .label.name == \"$label\") | .actor.login" | tail -n 1)
  if backport_is_maintainer "$actor" "${HARNESS_MAINTAINERS:-}"; then
    echo "例外（$label を $actor が付けた）なので、写しの検査を飛ばします（ADR-0030 の 3）"
    exit 0
  fi
  echo "ERROR: $label はメンテナ（${HARNESS_MAINTAINERS:-未設定}）だけが付けられます（付けた人: ${actor:-不明}）" >&2
  exit 1
fi

problems=()
while IFS= read -r commit; do
  [[ -n $commit ]] || continue
  subject=$(git log -1 --format=%s "$commit")
  if ! source_sha=$(backport_source_sha "$(git log -1 --format=%B "$commit")"); then
    problems+=("$subject: dev のコミットを git cherry-pick -x で写したものではありません")
    continue
  fi
  if ! git merge-base --is-ancestor "$source_sha" "$dev" 2>/dev/null; then
    problems+=("$subject: 写す元 ${source_sha:0:7} が dev に入っていません")
    continue
  fi
  # 元のコミットを含むプレビュー版のうち、いちばん早く公開されたもの
  first=""
  while IFS= read -r tag; do
    [[ -n $tag ]] || continue
    published=$("$gh_cmd" api "repos/$repo/releases/tags/$tag" --jq '.published_at // empty | fromdateiso8601' 2>/dev/null || true)
    [[ -n $published ]] || continue
    if [[ -z $first || $published -lt ${first%% *} ]]; then first="$published $tag"; fi
  done < <(git tag --contains "$source_sha" --list 'v*-alpha.*' 'v*-beta.*')
  if [[ -z $first ]]; then
    problems+=("$subject: 写す元 ${source_sha:0:7} を含むプレビュー版が、まだ公開されていません")
    continue
  fi
  if ! wait=$(backport_age_ok "${first%% *}" "$now" "$days"); then
    problems+=("$subject: ${first#* } の公開から $days 日たっていません（$wait）")
  fi
done < <(git rev-list --no-merges --reverse "$main..HEAD")

if ((${#problems[@]})); then
  echo "ERROR: 安定版に写す PR が ADR-0030 に合っていません" >&2
  printf '  - %s\n' "${problems[@]}" >&2
  echo "待てない修正は、メンテナが $label のラベルを付けると通ります（ADR-0030 の 3）" >&2
  exit 1
fi
echo "写しの検査: ok"
