#!/usr/bin/env bats
# scripts/check-backport.sh の結合テスト。一時の Git リポジトリで main・dev・タグを作り、GitHub の API は差し替えた gh で答える（ADR-0030）。

load ../helpers

DAY=86400
NOW=2000000000

setup() {
  bats_require_minimum_version 1.5.0
  REPO="$BATS_TEST_TMPDIR/repo"
  STUB="$BATS_TEST_TMPDIR/gh"
  git init -q -b main "$REPO"
  mkdir -p "$REPO/scripts"
  cp "$REPO_ROOT/scripts/check-backport.sh" "$REPO_ROOT/scripts/backport-lib.sh" "$REPO/scripts/"
  echo "HARNESS_MAINTAINERS='maintainer'" >"$REPO/scripts/harness.conf"
  cd "$REPO"
  git add scripts
  git_c commit -q -m base
  git branch dev
  # 差し替えの gh：答えは $STUB.d/ のファイルから返す（無ければ 404 と同じく失敗する）
  mkdir -p "$STUB.d"
  cat >"$STUB" <<'SH'
#!/usr/bin/env bash
# 引数: api <path> [--paginate] --jq <式>。path に合うファイルの中身を jq の式に通して返す
path=$2; jq_expr=${*: -1}
file="$0.d/$(echo "$path" | tr '/' '_')"
[[ -f $file ]] || exit 1
jq -r "$jq_expr" "$file"
SH
  chmod +x "$STUB"
  answer "repos/o/r/issues/1" '{"labels": []}'
  export CHECK_BACKPORT_GH="$STUB" CHECK_BACKPORT_NOW=$NOW GITHUB_REPOSITORY=o/r
}

git_c() { git -c user.email=t@example.com -c user.name=t "$@"; }

# 差し替えの gh に答えを置く: answer <API のパス> <JSON>
answer() { echo "$2" >"$STUB.d/$(echo "$1" | tr '/' '_')"; }

# 公開日（今から何日前か）を持つリリースの答えを置く: released <タグ> <日数>
released() {
  local iso
  iso=$(jq -rn --argjson t "$((NOW - $2 * DAY))" '$t | todate')
  answer "repos/o/r/releases/tags/$1" "{\"published_at\": \"$iso\"}"
}

# dev で直して alpha のタグを打ち、main から作った fix/* に cherry-pick -x で写す。元のコミットの sha を出す
fix_on_dev_and_pick() {
  git switch -q dev
  echo fix >fix.txt
  git add fix.txt
  git_c commit -q -m "fix: a (#10)"
  local sha
  sha=$(git rev-parse HEAD)
  git_c tag v0.3.0-alpha.1
  git switch -q -c fix/patch-0.2.1 main
  git_c cherry-pick -x "$sha" >/dev/null
  echo "$sha"
}

run_check() { run "$REPO/scripts/check-backport.sh" "$@" main dev; }

@test "check-backport: dev の修正を写し、プレビュー版で 7 日たっていれば通す（正常系）" {
  # Arrange
  fix_on_dev_and_pick >/dev/null
  released v0.3.0-alpha.1 7
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 0 ]
  [ "$output" = "写しの検査: ok" ]
}

@test "check-backport: 公開から 7 日たっていなければ、残りの日数を出して落とす（境界値）" {
  # Arrange
  fix_on_dev_and_pick >/dev/null
  released v0.3.0-alpha.1 6
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 1 ]
  [[ $output == *"fix: a (#10): v0.3.0-alpha.1 の公開から 7 日たっていません（あと 1 日）"* ]]
}

@test "check-backport: 含むプレビュー版のうち、いちばん早く公開されたもので数える" {
  # Arrange（alpha.2 は新しいが、alpha.1 が 8 日前に出ている）
  fix_on_dev_and_pick >/dev/null
  git_c tag v0.3.0-alpha.2 dev
  released v0.3.0-alpha.1 8
  released v0.3.0-alpha.2 1
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 0 ]
}

@test "check-backport: プレビュー版がまだ公開されていなければ落とす（下書きは API で引けない）（異常系）" {
  # Arrange（タグはあるが、リリースの答えが無い）
  fix_on_dev_and_pick >/dev/null
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 1 ]
  [[ $output == *"を含むプレビュー版が、まだ公開されていません"* ]]
}

@test "check-backport: cherry-pick -x で写していないコミットは落とす（異常系）" {
  # Arrange
  git switch -q -c fix/patch-0.2.1 main
  git_c commit -q --allow-empty -m "fix: direct"
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 1 ]
  [[ $output == *"fix: direct: dev のコミットを git cherry-pick -x で写したものではありません"* ]]
}

@test "check-backport: 写す元が dev に入っていなければ落とす（異常系）" {
  # Arrange（別のブランチのコミットを写す）
  git switch -q -c other main
  git_c commit -q --allow-empty -m "fix: elsewhere"
  local sha
  sha=$(git rev-parse HEAD)
  git switch -q -c fix/patch-0.2.1 main
  git_c cherry-pick -x --allow-empty "$sha" >/dev/null
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 1 ]
  [[ $output == *"が dev に入っていません"* ]]
}

@test "check-backport: メンテナが付けた patch-exception があれば、確かめずに通す（例外）" {
  # Arrange
  git switch -q -c fix/patch-0.2.1 main
  git_c commit -q --allow-empty -m "fix: urgent"
  answer "repos/o/r/issues/1" '{"labels": [{"name": "patch-exception"}]}'
  answer "repos/o/r/issues/1/events" '[{"event": "labeled", "label": {"name": "patch-exception"}, "actor": {"login": "maintainer"}}]'
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 0 ]
  [[ $output == *"例外（patch-exception を maintainer が付けた）"* ]]
}

@test "check-backport: patch-exception を最後に付けたのがメンテナでなければ落とす（異常系）" {
  # Arrange（メンテナが付けた後、外して、別の人が付け直した）
  git switch -q -c fix/patch-0.2.1 main
  answer "repos/o/r/issues/1" '{"labels": [{"name": "patch-exception"}]}'
  answer "repos/o/r/issues/1/events" '[{"event": "labeled", "label": {"name": "patch-exception"}, "actor": {"login": "maintainer"}}, {"event": "labeled", "label": {"name": "patch-exception"}, "actor": {"login": "agent-bot"}}]'
  # Act
  run_check main fix/patch-0.2.1 1
  # Assert
  [ "$status" -eq 1 ]
  [[ $output == *"patch-exception はメンテナ（maintainer）だけが付けられます（付けた人: agent-bot）"* ]]
}

@test "check-backport: main に向けた fix/* 以外は確かめない（対象外）" {
  # Act
  run_check main chore/release-v0.2.1 1
  # Assert
  [ "$status" -eq 0 ]
  [[ $output == "写しの検査は要りません"* ]]
}
