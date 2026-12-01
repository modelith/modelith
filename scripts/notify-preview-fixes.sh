#!/usr/bin/env bash
# プレビュー版（alpha・beta）に入った修正を、閉じた Issue に知らせる。公開のワークフロー（Pages）が済んだ後に CI が呼ぶ。
#   scripts/notify-preview-fixes.sh <プレビュー版のタグ>
#   例: scripts/notify-preview-fixes.sh v0.3.0-alpha.4
# 1 つ前のプレビュー版のタグ（版の順）から、このタグまでの dev の Squash のコミット（件名の「(#番号)」）を PR とみなし、
# PR の本文の「Fixes #番号」などで閉じた Issue に、プレビュー版で確かめてほしいとコメントする。
# 知らせ済みの Issue（印のコメントがある）・まだ開いている Issue・PR・メンテナが出した Issue には書かない。1 つ前のプレビュー版が無ければ何もしない。
# GitHub の API は gh で呼ぶ（GITHUB_REPOSITORY と GH_TOKEN が要る）。テストでは NOTIFY_PREVIEW_GH で差し替える。
# NOTIFY_PREVIEW_DRY_RUN=1 なら、書かずに、書く先と本文を出すだけにする。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# shellcheck source=preview-notify-lib.sh
source scripts/preview-notify-lib.sh
# shellcheck source=harness.conf
source scripts/harness.conf

tag=${1:?使い方: scripts/notify-preview-fixes.sh <プレビュー版のタグ>}
gh_cmd=${NOTIFY_PREVIEW_GH:-gh}
dry_run=${NOTIFY_PREVIEW_DRY_RUN:-}
repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY が要ります（例: modelith/modelith）}
url=${HARNESS_PREVIEW_URL:?harness.conf に HARNESS_PREVIEW_URL が要ります}

if ! preview_is_preview_tag "$tag"; then
  echo "$tag はプレビュー版（alpha・beta）ではないので、知らせません"
  exit 0
fi
# 1 つ前のプレビュー版は、版の順で直前のもの（版のタグは、版を書き換える PR のブランチの上にあり、dev の祖先とは限らない）
prev=$(git tag -l 'v*-alpha.*' 'v*-beta.*' | preview_previous_tag "$tag") || true
if [[ -z $prev ]]; then
  echo "$tag より前のプレビュー版が無いので、知らせません（それより前の修正まで知らせないため）"
  exit 0
fi

echo "$prev..$tag の修正を知らせます"
notified=0
seen=" "  # この実行で見た Issue（同じ Issue を閉じる PR が 2 つあっても、1 回だけ書く）
while IFS= read -r subject; do
  pr=$(preview_pr_number "$subject") || continue
  body=$("$gh_cmd" api "repos/$repo/pulls/$pr" --jq '.body // ""') || continue
  while IFS= read -r issue; do
    [[ -n $issue && $seen != *" $issue "* ]] || continue
    seen+="$issue "
    info=$("$gh_cmd" api "repos/$repo/issues/$issue" --jq '"\(if .pull_request then "pr" else .state end) \(.user.login)"') || continue
    preview_should_notify "${info%% *}" "${info#* }" "${HARNESS_MAINTAINERS:-}" || continue
    if "$gh_cmd" api "repos/$repo/issues/$issue/comments" --paginate --jq '.[].body' | grep -qF "$PREVIEW_NOTIFY_MARKER"; then
      continue
    fi
    comment=$(preview_comment "$tag" "$pr" "$url")
    if [[ -n $dry_run ]]; then
      printf '#%s に書きます:\n%s\n\n' "$issue" "$comment"
    else
      "$gh_cmd" api -X POST "repos/$repo/issues/$issue/comments" -f body="$comment" --jq '.html_url'
    fi
    notified=$((notified + 1))
  done < <(preview_closing_issues "$body")
done < <(git log --first-parent --format=%s "$prev..$tag")
echo "$notified 件の Issue に知らせました"
