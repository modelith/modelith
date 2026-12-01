#!/usr/bin/env bats
# scripts/check-pr-size.sh の結合テスト。一時の Git リポジトリで向け先と PR のブランチを作り、差分の大きさを数える。

load ../helpers

setup() {
  bats_require_minimum_version 1.5.0
  REPO="$BATS_TEST_TMPDIR/repo"
  git init -q -b dev "$REPO"
  mkdir -p "$REPO/scripts"
  cp "$REPO_ROOT/scripts/check-pr-size.sh" "$REPO_ROOT/scripts/pr-size-lib.sh" "$REPO/scripts/"
  echo "HARNESS_GENERATED_PATHS='(^|/)package-lock\.json\$'" >"$REPO/scripts/harness.conf"
  cd "$REPO"
  git add scripts
  git_c commit -q -m base
  git switch -q -c feat/x
  unset GITHUB_ACTIONS
}

git_c() { git -c user.email=t@example.com -c user.name=t "$@"; }

# 行数 n のファイルを足してコミットする: add_lines <パス> <行数>
add_lines() {
  mkdir -p "$(dirname "$1")"
  seq "$2" >"$1"
  git add "$1"
  git_c commit -q -m "add $1"
}

@test "上限までなら OK を出して 0" {
  # Arrange
  add_lines src/a.txt 10
  # Act
  run scripts/check-pr-size.sh dev 10
  # Assert
  [ "$status" -eq 0 ]
  [[ $output == *"OK"*"10 行"* ]]
}

@test "上限を超えても止めず、注意を出す（0 で終わる）" {
  # Arrange
  add_lines src/a.txt 11
  # Act
  run --separate-stderr scripts/check-pr-size.sh dev 10
  # Assert
  [ "$status" -eq 0 ]
  [[ $stderr == *"注意"*"11 行"* ]]
}

@test "GitHub Actions の中では ::warning:: として出す" {
  # Arrange
  add_lines src/a.txt 11
  # Act
  GITHUB_ACTIONS=true run scripts/check-pr-size.sh dev 10
  # Assert
  [ "$status" -eq 0 ]
  [[ $output == "::warning title="*"11 行"* ]]
}

@test "生成物は数えない" {
  # Arrange
  add_lines src/a.txt 5
  add_lines web/package-lock.json 5000
  # Act
  run scripts/check-pr-size.sh dev 10
  # Assert
  [[ $output == *"OK"*"5 行"* ]]
}

@test "向け先に入った後の変更は数えない（向け先との分かれ目から数える）" {
  # Arrange（PR を作った後に、向け先にだけ大きな変更が入った）
  add_lines src/a.txt 3
  git switch -q dev
  add_lines src/big.txt 5000
  git switch -q feat/x
  # Act
  run scripts/check-pr-size.sh dev 10
  # Assert
  [[ $output == *"OK"*"3 行"* ]]
}
