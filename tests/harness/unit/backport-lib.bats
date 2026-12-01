#!/usr/bin/env bats
# scripts/backport-lib.sh の単体テスト。安定版に写す PR を確かめるときの判断（I/O なし。ADR-0030）。

setup() {
  load ../helpers
  # shellcheck source=../../scripts/backport-lib.sh
  source "$REPO_ROOT/scripts/backport-lib.sh"
}

@test "backport_applies: main に向けた fix/* だけが対象（同値分割）" {
  # Act
  local results=()
  results+=("$(status_of backport_applies main fix/patch-0.2.2)")
  results+=("$(status_of backport_applies main chore/release-v0.2.2)")
  results+=("$(status_of backport_applies main docs/typo)")
  results+=("$(status_of backport_applies dev fix/label-overlap)")
  results+=("$(status_of backport_applies main dev)")
  # Assert
  [ "${results[*]}" = "0 1 1 1 1" ]
}

@test "backport_source_sha: cherry-pick -x の行から元のコミットを取り出す（正常系）" {
  # Arrange
  local message=$'fix(web): a\n\nFixes #1\n(cherry picked from commit 91f73493ba477859fc1e7b06c2c0c942f9300da0)\n\nCo-Authored-By: x'
  # Act
  run backport_source_sha "$message"
  # Assert
  [ "$status" -eq 0 ]
  [ "$output" = 91f73493ba477859fc1e7b06c2c0c942f9300da0 ]
}

@test "backport_source_sha: 行が複数あれば最後のものを使う（写しをさらに写したとき）" {
  # Arrange
  local a b
  a=$(printf 'a%.0s' {1..40})
  b=$(printf 'b%.0s' {1..40})
  # Act
  run backport_source_sha $'fix: a\n\n'"(cherry picked from commit $a)"$'\n'"(cherry picked from commit $b)"
  # Assert
  [ "$output" = "$b" ]
}

@test "backport_source_sha: 行が無い・sha が短い・行の途中にあるときは 1（異常系）" {
  # Arrange
  local sha=91f73493ba477859fc1e7b06c2c0c942f9300da0
  # Act
  local results=()
  results+=("$(status_of backport_source_sha 'fix: a')")
  results+=("$(status_of backport_source_sha $'fix: a\n\n(cherry picked from commit 91f7349)')")
  results+=("$(status_of backport_source_sha "fix: see (cherry picked from commit $sha)")")
  # Assert
  [ "${results[*]}" = "1 1 1" ]
}

@test "backport_age_ok: ちょうど 7 日なら通し、1 秒でも足りなければ残りの日数を出す（境界値）" {
  # Arrange
  local p=1000000 day=86400
  # Act
  local exact short
  exact=$(status_of backport_age_ok $p $((p + 7 * day)) 7)
  run backport_age_ok $p $((p + 7 * day - 1)) 7
  short=$output
  # Assert
  [ "$exact" = 0 ]
  [ "$short" = "あと 1 日" ]
}

@test "backport_age_ok: 公開した直後は、あと 7 日（境界値）" {
  # Act
  run backport_age_ok 1000000 1000000 7
  # Assert
  [ "$status" -eq 1 ]
  [ "$output" = "あと 7 日" ]
}

@test "backport_is_maintainer: メンテナの一覧にある人だけを認める（正常系・異常系）" {
  # Act
  local results=()
  results+=("$(status_of backport_is_maintainer engineer-fumi 'engineer-fumi')")
  results+=("$(status_of backport_is_maintainer other 'engineer-fumi|other')")
  results+=("$(status_of backport_is_maintainer engineer-fumi-bot 'engineer-fumi')")
  results+=("$(status_of backport_is_maintainer '' 'engineer-fumi')")
  results+=("$(status_of backport_is_maintainer engineer-fumi '')")
  # Assert
  [ "${results[*]}" = "0 0 1 1 1" ]
}
