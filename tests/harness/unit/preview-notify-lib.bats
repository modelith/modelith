#!/usr/bin/env bats
# scripts/preview-notify-lib.sh の単体テスト。プレビュー版に入った修正を Issue に知らせるときの判断（I/O なし）。

setup() {
  load ../helpers
  # shellcheck source=../../scripts/preview-notify-lib.sh
  source "$REPO_ROOT/scripts/preview-notify-lib.sh"
}

@test "preview_is_preview_tag: alpha と beta だけがプレビュー版（同値分割）" {
  # Act
  local results=()
  for tag in v0.3.0-alpha.4 v1.0.0-beta.12 v0.3.0-rc.1 v0.2.1 0.3.0-alpha.4 v0.3.0-alpha; do
    results+=("$(status_of preview_is_preview_tag "$tag")")
  done
  # Assert
  [ "${results[*]}" = "0 0 1 1 1 1" ]
}

@test "preview_previous_tag: 版の順で直前のプレビュー版を選ぶ（10 は 9 の後、rc と正式版は飛ばす）" {
  # Arrange
  local tags=$'v0.3.0-alpha.2\nv0.3.0-alpha.10\nv0.3.0-alpha.9\nv0.2.0-beta.3\nv0.2.0\nv0.3.0-rc.1'
  # Act
  run preview_previous_tag v0.3.0-alpha.10 <<<"$tags"
  # Assert
  [ "$status" -eq 0 ]
  [ "$output" = v0.3.0-alpha.9 ]
}

@test "preview_previous_tag: 前の版の系列の beta もたどる" {
  # Act
  run preview_previous_tag v0.3.0-alpha.1 <<<$'v0.2.0-beta.3\nv0.2.0-alpha.1\nv0.3.0-alpha.1'
  # Assert
  [ "$output" = v0.2.0-beta.3 ]
}

@test "preview_previous_tag: 前が無ければ 1（境界値）" {
  # Act
  local first empty
  first=$(status_of_stdin $'v0.3.0-alpha.1\nv0.3.0-alpha.2' preview_previous_tag v0.3.0-alpha.1)
  empty=$(status_of_stdin '' preview_previous_tag v0.3.0-alpha.1)
  # Assert
  [ "$first" = 1 ]
  [ "$empty" = 1 ]
}

@test "preview_pr_number: Squash の件名の末尾の番号を取り出す" {
  # Act
  run preview_pr_number 'fix(web): keep labels apart (#405)'
  local merge
  merge=$(status_of preview_pr_number 'Merge pull request #12 from modelith/main')
  # Assert
  [ "$output" = 405 ]
  [ "$merge" = 1 ]
}

@test "preview_closing_issues: GitHub のキーワードで閉じる Issue を、重複なしで出た順に出す" {
  # Arrange
  local body=$'## 概要\n\nFixes #12\ncloses: #13, see #14, FIXED #12\nResolved #20'
  # Act
  run preview_closing_issues "$body"
  # Assert
  [ "$output" = $'12\n13\n20' ]
}

@test "preview_closing_issues: 別のリポジトリ・語の途中・キーワードの無い番号は拾わない（異常系）" {
  # Act
  run preview_closing_issues $'Fixes other/repo#5\nhotfix #7\nsee #8\nprefixes #9'
  # Assert
  [ "$output" = "" ]
}

@test "preview_should_notify: 閉じた Issue で、メンテナが出したものでないときだけ知らせる（同値分割）" {
  # Act
  local results=()
  results+=("$(status_of preview_should_notify closed someone 'engineer-fumi|other')")
  results+=("$(status_of preview_should_notify open someone 'engineer-fumi')")
  results+=("$(status_of preview_should_notify pr someone 'engineer-fumi')")
  results+=("$(status_of preview_should_notify closed engineer-fumi 'engineer-fumi|other')")
  results+=("$(status_of preview_should_notify closed engineer-fumi2 'engineer-fumi')")
  results+=("$(status_of preview_should_notify closed someone '')")
  # Assert
  [ "${results[*]}" = "0 1 1 1 0 0" ]
}

@test "preview_comment: 印・版・PR・場所を、日本語と英語で書く" {
  # Act
  run preview_comment v0.3.0-alpha.4 405 https://example.com/preview/
  # Assert
  [ "${lines[0]}" = "$PREVIEW_NOTIFY_MARKER" ]
  [[ $output == *"プレビュー版 **0.3.0-alpha.4** に入りました（#405）"* ]]
  [[ $output == *"preview version **0.3.0-alpha.4** (#405)"* ]]
  [[ $output == *"https://example.com/preview/"* ]]
}
