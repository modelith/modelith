#!/usr/bin/env bats
# scripts/pr-size-lib.sh の単体テスト。PR の大きさを数えるときの判断（I/O なし）。

GENERATED='(^|/)(package-lock\.json|Cargo\.lock)$|^reference/golden/[^/]+\.json$|-snapshots/|(^|/)generated/'

setup() {
  load ../helpers
  # shellcheck source=../../scripts/pr-size-lib.sh
  source "$REPO_ROOT/scripts/pr-size-lib.sh"
}

@test "pr_size_count: 足した行と消した行を合わせて数える（正常系）" {
  # Act
  run pr_size_count "$GENERATED" <<<$'10\t5\tweb/src/a.ts\n3\t0\tdocs/b.md'
  # Assert
  [ "$output" = 18 ]
}

@test "pr_size_count: 生成物とバイナリは数えない（同値分割）" {
  # Arrange
  local numstat
  numstat=$'1\t0\tsrc/a.rs\n500\t400\tweb/package-lock.json\n50\t0\tCargo.lock\n70\t0\treference/golden/model.json\n'
  numstat+=$'-\t-\tweb/e2e/visual.spec.ts-snapshots/a.png\n9\t9\tweb/src/plugins/generated/x.ts\n-\t-\tdocs/img.png\n'
  numstat+=$'2\t0\treference/golden/cases/a.json'
  # Act
  run pr_size_count "$GENERATED" <<<"$numstat"
  # Assert（数えるのは src/a.rs と、手で書くケースの reference/golden/cases/a.json だけ）
  [ "$output" = 3 ]
}

@test "pr_size_count: 名前の変更は変更後のパスで判断する" {
  # Arrange（生成物の場所へ移したものは数えず、生成物から外へ移したものは数える）
  local numstat=$'4\t0\tweb/src/{core => plugins/generated}/x.ts\n6\t0\tgenerated/a.ts => src/a.ts\n1\t1\tsrc/{old => }/b.ts'
  # Act
  run pr_size_count "$GENERATED" <<<"$numstat"
  # Assert
  [ "$output" = 8 ]
}

@test "pr_size_count: 変更が無ければ 0、除くものが無ければすべて数える（境界値）" {
  # Act
  local empty all
  empty=$(pr_size_count "$GENERATED" </dev/null)
  all=$(pr_size_count '' <<<$'5\t5\tweb/package-lock.json')
  # Assert
  [ "$empty" = 0 ]
  [ "$all" = 10 ]
}

@test "pr_size_notice: 上限を超えたときだけ注意を出す（境界値）" {
  # Act
  local results=()
  results+=("$(status_of pr_size_notice 999 1000)")
  results+=("$(status_of pr_size_notice 1000 1000)")
  results+=("$(status_of pr_size_notice 1001 1000)")
  run pr_size_notice 1200 1000
  # Assert
  [ "${results[*]}" = "1 1 0" ]
  [[ $output == *"1200 行"* ]]
  [[ $output == *"1000 行まで"* ]]
}
