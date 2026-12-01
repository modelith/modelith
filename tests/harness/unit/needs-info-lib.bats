#!/usr/bin/env bats
# scripts/needs-info-lib.sh の単体テスト。返事を待っている Issue をどうするかの判断（I/O なし）。

DAY=86400
T=1000000

setup() {
  load ../helpers
  # shellcheck source=../../scripts/needs-info-lib.sh
  source "$REPO_ROOT/scripts/needs-info-lib.sh"
}

@test "needs_info_action: 返事が無ければ、14 日ちょうどで閉じ、その前は待つ（境界値）" {
  # Act
  local before at after
  before=$(needs_info_action $T '' $((T + 14 * DAY - 1)) 14)
  at=$(needs_info_action $T '' $((T + 14 * DAY)) 14)
  after=$(needs_info_action $T '' $((T + 100 * DAY)) 14)
  # Assert
  [ "$before" = "wait 1" ]
  [ "$at" = close ]
  [ "$after" = close ]
}

@test "needs_info_action: 残りの日数は切り上げる" {
  # Act
  run needs_info_action $T '' $((T + 3 * DAY + 1)) 14
  # Assert
  [ "$output" = "wait 11" ]
}

@test "needs_info_action: ラベルの後に返事があれば、日数によらずラベルを外す" {
  # Act
  local soon late
  soon=$(needs_info_action $T $((T + 1)) $((T + 2)) 14)
  late=$(needs_info_action $T $((T + DAY)) $((T + 30 * DAY)) 14)
  # Assert
  [ "$soon" = unlabel ]
  [ "$late" = unlabel ]
}

@test "needs_info_action: ラベルより前（と同じ時刻）の返事は数えない（境界値）" {
  # Act
  local earlier same
  earlier=$(needs_info_action $T $((T - DAY)) $((T + 30 * DAY)) 14)
  same=$(needs_info_action $T $T $((T + 30 * DAY)) 14)
  # Assert
  [ "$earlier" = close ]
  [ "$same" = close ]
}

@test "needs_info_close_comment: 日数と、開き直せることを日本語と英語で書く" {
  # Act
  run needs_info_close_comment 14
  # Assert
  [[ $output == *"14 日のあいだ返事が無かった"*"開き直します"* ]]
  [[ $output == *"no reply for 14 days"*"reopen"* ]]
}
