#!/usr/bin/env bats
# scripts/close-needs-info.sh の結合テスト。GitHub の API は差し替えた gh で答え、変える操作は記録して確かめる。

load ../helpers

DAY=86400
NOW=2000000000

setup() {
  REPO="$BATS_TEST_TMPDIR/repo"
  STUB="$BATS_TEST_TMPDIR/gh"
  CHANGED="$BATS_TEST_TMPDIR/changed"
  git init -q -b dev "$REPO"
  mkdir -p "$REPO/scripts"
  cp "$REPO_ROOT/scripts/close-needs-info.sh" "$REPO_ROOT/scripts/needs-info-lib.sh" "$REPO/scripts/"
  cd "$REPO"
  # 差し替えの gh：-X の付いた呼び出し（変える操作）は $CHANGED に「方法 パス」を書き足す。
  # それ以外は $STUB.d/ のファイルを jq の式に通して返す（無ければ空の配列として答える）
  mkdir -p "$STUB.d"
  cat >"$STUB" <<SH
#!/usr/bin/env bash
if [[ \$2 == -X ]]; then
  echo "\$3 \$4" >>"$CHANGED"
  exit 0
fi
path=\$2; jq_expr=\${*: -1}
file="\$0.d/\$(echo "\$path" | tr '/?&=' '____')"
[[ -f \$file ]] || file=/dev/null
if [[ \$file == /dev/null ]]; then echo '[]' | jq -r "\$jq_expr"; else jq -r "\$jq_expr" "\$file"; fi
SH
  chmod +x "$STUB"
  export CLOSE_NEEDS_INFO_GH="$STUB" CLOSE_NEEDS_INFO_NOW=$NOW GITHUB_REPOSITORY=o/r
  unset CLOSE_NEEDS_INFO_DRY_RUN NEEDS_INFO_DAYS
}

# 差し替えの gh に答えを置く: answer <API のパス> <JSON>
answer() { echo "$2" >"$STUB.d/$(echo "$1" | tr '/?&=' '____')"; }

# 今から何日前かの時刻（ISO 8601）: ago <日数>
ago() { jq -rn --argjson t "$((NOW - $1 * DAY))" '$t | todate'; }

# needs-info の Issue の一覧を置く: open_issues '<番号> <出した人>'…
open_issues() {
  local json="[" sep="" n a
  for pair in "$@"; do
    n=${pair% *} a=${pair#* }
    json+="$sep{\"number\": $n, \"user\": {\"login\": \"$a\"}}"
    sep=","
  done
  answer "repos/o/r/issues?state=open&labels=needs-info&per_page=100" "$json]"
}

# ラベルを付けた時刻を置く: labeled <番号> <何日前>
labeled() {
  answer "repos/o/r/issues/$1/events" "[{\"event\": \"labeled\", \"label\": {\"name\": \"needs-info\"}, \"created_at\": \"$(ago "$2")\"}]"
}

# コメントを置く: comments <番号> '<書いた人> <何日前>'…
comments() {
  local number=$1 json="[" sep="" who d
  shift
  for pair in "$@"; do
    who=${pair% *} d=${pair#* }
    json+="$sep{\"user\": {\"login\": \"$who\"}, \"created_at\": \"$(ago "$d")\"}"
    sep=","
  done
  answer "repos/o/r/issues/$number/comments" "$json]"
}

@test "14 日返事が無い Issue は、コメントを書いて not planned で閉じる" {
  # Arrange（メンテナのコメントは返事に数えない）
  open_issues "1 reporter"
  labeled 1 15
  comments 1 "maintainer 15"
  # Act
  run scripts/close-needs-info.sh
  # Assert
  [ "$status" -eq 0 ]
  [ "$(cat "$CHANGED")" = $'POST repos/o/r/issues/1/comments\nPATCH repos/o/r/issues/1' ]
}

@test "ラベルの後に、出した人が返事をしたらラベルを外す" {
  # Arrange
  open_issues "2 reporter"
  labeled 2 20
  comments 2 "reporter 25" "reporter 3"
  # Act
  run scripts/close-needs-info.sh
  # Assert
  [ "$(cat "$CHANGED")" = "DELETE repos/o/r/issues/2/labels/needs-info" ]
}

@test "まだ日数がたっていなければ何も変えない" {
  # Arrange
  open_issues "3 reporter"
  labeled 3 5
  # Act
  run scripts/close-needs-info.sh
  # Assert
  [ ! -e "$CHANGED" ]
  [[ $output == *"#3: まだ待ちます（あと 9 日）"* ]]
}

@test "日数は NEEDS_INFO_DAYS で変えられ、複数の Issue をそれぞれ判断する" {
  # Arrange
  open_issues "4 a" "5 b" "6 c"
  labeled 4 8
  labeled 5 6
  # 6 はラベルを付けた記録が無い
  # Act
  NEEDS_INFO_DAYS=7 run scripts/close-needs-info.sh
  # Assert
  [ "$(grep -c "issues/4" "$CHANGED")" = 2 ]
  ! grep -q "issues/5" "$CHANGED"
  [[ $output == *"#6: needs-info を付けた時刻が分からない"* ]]
  [[ $output == *"3 件見ました"* ]]
}

@test "CLOSE_NEEDS_INFO_DRY_RUN では変えずに、することを出す" {
  # Arrange
  open_issues "7 reporter"
  labeled 7 30
  # Act
  CLOSE_NEEDS_INFO_DRY_RUN=1 run scripts/close-needs-info.sh
  # Assert
  [ ! -e "$CHANGED" ]
  [[ $output == *"（試し）gh api -X PATCH repos/o/r/issues/7"* ]]
}
