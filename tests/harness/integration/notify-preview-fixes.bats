#!/usr/bin/env bats
# scripts/notify-preview-fixes.sh の結合テスト。一時の Git リポジトリで dev の Squash のコミットと版のタグを作り、
# GitHub の API は差し替えた gh で答える。コメントは書かずに、差し替えの gh が受け取ったものを確かめる。

load ../helpers

setup() {
  bats_require_minimum_version 1.5.0
  REPO="$BATS_TEST_TMPDIR/repo"
  STUB="$BATS_TEST_TMPDIR/gh"
  POSTED="$BATS_TEST_TMPDIR/posted"
  git init -q -b dev "$REPO"
  mkdir -p "$REPO/scripts"
  cp "$REPO_ROOT/scripts/notify-preview-fixes.sh" "$REPO_ROOT/scripts/preview-notify-lib.sh" "$REPO/scripts/"
  printf '%s\n' "HARNESS_MAINTAINERS='maintainer'" "HARNESS_PREVIEW_URL='https://example.com/preview/'" >"$REPO/scripts/harness.conf"
  cd "$REPO"
  git add scripts
  git_c commit -q -m base
  # 差し替えの gh：GET は $STUB.d/ のファイルを jq の式に通して返す（無ければ 404 と同じく失敗する）。
  # POST（-X POST <path> -f body=…）は、$POSTED に「path」と本文を書き足す
  mkdir -p "$STUB.d"
  cat >"$STUB" <<SH
#!/usr/bin/env bash
if [[ \$2 == -X ]]; then
  path=\$4; body=\${6#body=}
  printf '%s\n%s\n---\n' "\$path" "\$body" >>"$POSTED"
  echo "https://example.com/\$path"
  exit 0
fi
path=\$2; jq_expr=\${*: -1}
file="\$0.d/\$(echo "\$path" | tr '/' '_')"
[[ -f \$file ]] || exit 1
jq -r "\$jq_expr" "\$file"
SH
  chmod +x "$STUB"
  export NOTIFY_PREVIEW_GH="$STUB" GITHUB_REPOSITORY=o/r
  unset NOTIFY_PREVIEW_DRY_RUN
}

git_c() { git -c user.email=t@example.com -c user.name=t "$@"; }

# 差し替えの gh に答えを置く: answer <API のパス> <JSON>
answer() { echo "$2" >"$STUB.d/$(echo "$1" | tr '/' '_')"; }

# dev に Squash のコミットを足す: squash <件名>
squash() { git_c commit -q --allow-empty -m "$1"; }

# PR の本文と、Issue の状態・出した人・コメントを置く: issue <番号> <状態> <出した人> [<コメントの本文>]
issue() {
  answer "repos/o/r/issues/$1" "{\"state\": \"$2\", \"user\": {\"login\": \"$3\"}}"
  answer "repos/o/r/issues/$1/comments" "$(jq -n --arg b "${4:-}" 'if $b == "" then [] else [{body: $b}] end')"
}

@test "前のプレビュー版からこの版までの PR が閉じた Issue に、1 回ずつ知らせる" {
  # Arrange
  squash "fix(web): old (#1)"
  git tag v0.3.0-alpha.1
  squash "fix(web): a (#10)"
  squash "fix(core): b (#11)"
  git tag v0.3.0-alpha.2
  answer repos/o/r/pulls/1 '{"body": "Fixes #100"}'
  answer repos/o/r/pulls/10 '{"body": "Fixes #20\nCloses #21"}'
  answer repos/o/r/pulls/11 '{"body": "Fixes #20"}'
  issue 100 closed reporter
  issue 20 closed reporter
  issue 21 closed reporter
  # Act
  run scripts/notify-preview-fixes.sh v0.3.0-alpha.2
  # Assert（#100 は前の版の修正なので書かない。#20 は 2 つの PR が閉じるが 1 回だけ書く）
  [ "$status" -eq 0 ]
  [ "$(grep -cx "repos/o/r/issues/20/comments" "$POSTED")" = 1 ]
  grep -qx "repos/o/r/issues/21/comments" "$POSTED"
  ! grep -q "issues/100/" "$POSTED"
  grep -q "0.3.0-alpha.2" "$POSTED"
  [[ $output == *"2 件"* ]]
}

@test "知らせ済み・開いたまま・メンテナが出した Issue・PR には書かない" {
  # Arrange
  git tag v0.3.0-alpha.1
  squash "fix(web): a (#10)"
  git tag v0.3.0-alpha.2
  answer repos/o/r/pulls/10 '{"body": "Fixes #30, fixes #31, fixes #32, fixes #33"}'
  issue 30 closed reporter '<!-- modelith:preview-fix -->
done'
  issue 31 open reporter
  issue 32 closed maintainer
  answer repos/o/r/issues/33 '{"state": "closed", "user": {"login": "reporter"}, "pull_request": {}}'
  # Act
  run scripts/notify-preview-fixes.sh v0.3.0-alpha.2
  # Assert
  [ "$status" -eq 0 ]
  [ ! -e "$POSTED" ]
  [[ $output == *"0 件"* ]]
}

@test "マージコミットと、本文の取れない PR は飛ばして続ける" {
  # Arrange
  git tag v0.3.0-alpha.1
  squash "Merge pull request #5 from o/main"
  squash "fix(web): gone (#11)"
  squash "fix(web): a (#12)"
  git tag v0.3.0-beta.1
  answer repos/o/r/pulls/12 '{"body": "Fixes #40"}'
  issue 40 closed reporter
  # Act
  run scripts/notify-preview-fixes.sh v0.3.0-beta.1
  # Assert
  [ "$status" -eq 0 ]
  grep -qx "repos/o/r/issues/40/comments" "$POSTED"
}

@test "rc・正式版・最初のプレビュー版では何もしない（境界値）" {
  # Arrange
  squash "fix(web): a (#10)"
  git tag v0.3.0-alpha.1
  git tag v0.3.0-rc.1
  answer repos/o/r/pulls/10 '{"body": "Fixes #50"}'
  issue 50 closed reporter
  # Act
  run scripts/notify-preview-fixes.sh v0.3.0-rc.1
  local rc_output=$output
  run scripts/notify-preview-fixes.sh v0.3.0-alpha.1
  # Assert
  [ "$status" -eq 0 ]
  [[ $rc_output == *"プレビュー版（alpha・beta）ではない"* ]]
  [[ $output == *"前のプレビュー版が無い"* ]]
  [ ! -e "$POSTED" ]
}

@test "NOTIFY_PREVIEW_DRY_RUN では書かずに、書く先と本文を出す" {
  # Arrange
  git tag v0.3.0-alpha.1
  squash "fix(web): a (#10)"
  git tag v0.3.0-alpha.2
  answer repos/o/r/pulls/10 '{"body": "Fixes #60"}'
  issue 60 closed reporter
  # Act
  NOTIFY_PREVIEW_DRY_RUN=1 run scripts/notify-preview-fixes.sh v0.3.0-alpha.2
  # Assert
  [ "$status" -eq 0 ]
  [ ! -e "$POSTED" ]
  [[ $output == *"#60 に書きます"*"0.3.0-alpha.2"* ]]
}
