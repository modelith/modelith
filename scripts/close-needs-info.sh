#!/usr/bin/env bash
# 報告した人の返事を待っている Issue（needs-info のラベル）を見回る。毎日 CI が呼ぶ。
#   scripts/close-needs-info.sh
# ラベルを付けてから NEEDS_INFO_DAYS 日（既定 14）、Issue を出した人の返事が無ければ、決まった文を書いて閉じる（not planned）。
# ラベルを付けた後に返事があれば、ラベルを外す（メンテナが読んで、また尋ねるならラベルを付け直す）。
# GitHub の API は gh で呼ぶ（GITHUB_REPOSITORY と GH_TOKEN が要る）。テストでは CLOSE_NEEDS_INFO_GH で差し替え、CLOSE_NEEDS_INFO_NOW で今の時刻を決める。
# CLOSE_NEEDS_INFO_DRY_RUN=1 なら、変えずに、どうするかを出すだけにする。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# shellcheck source=needs-info-lib.sh
source scripts/needs-info-lib.sh

gh_cmd=${CLOSE_NEEDS_INFO_GH:-gh}
now=${CLOSE_NEEDS_INFO_NOW:-$(date +%s)}
days=${NEEDS_INFO_DAYS:-14}
dry_run=${CLOSE_NEEDS_INFO_DRY_RUN:-}
repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY が要ります（例: modelith/modelith）}
label=needs-info

# 変える操作。DRY_RUN なら出すだけ
change() {
  if [[ -n $dry_run ]]; then
    echo "  （試し）gh $*"
  else
    "$gh_cmd" "$@" >/dev/null
  fi
}

count=0
while read -r number author; do
  [[ -n $number ]] || continue
  count=$((count + 1))
  # 最後にラベルを付けた時刻と、それより後の、Issue を出した人の最後のコメントの時刻
  labeled=$("$gh_cmd" api "repos/$repo/issues/$number/events" --paginate \
    --jq ".[] | select(.event == \"labeled\" and .label.name == \"$label\") | .created_at | fromdateiso8601" | tail -n 1)
  if [[ -z $labeled ]]; then
    echo "#$number: $label を付けた時刻が分からないので飛ばします"
    continue
  fi
  replied=$("$gh_cmd" api "repos/$repo/issues/$number/comments" --paginate \
    --jq ".[] | select(.user.login == \"$author\") | .created_at | fromdateiso8601" | tail -n 1)
  action=$(needs_info_action "$labeled" "$replied" "$now" "$days")
  case $action in
    unlabel)
      echo "#$number: 返事があったので $label を外します"
      change api -X DELETE "repos/$repo/issues/$number/labels/$label"
      ;;
    close)
      echo "#$number: $days 日返事が無いので閉じます"
      change api -X POST "repos/$repo/issues/$number/comments" -f body="$(needs_info_close_comment "$days")"
      change api -X PATCH "repos/$repo/issues/$number" -f state=closed -f state_reason=not_planned
      ;;
    *)
      echo "#$number: まだ待ちます（あと ${action#wait } 日）"
      ;;
  esac
done < <("$gh_cmd" api "repos/$repo/issues?state=open&labels=$label&per_page=100" --paginate \
  --jq '.[] | select(.pull_request | not) | "\(.number) \(.user.login)"')
echo "$label の Issue を $count 件見ました"
