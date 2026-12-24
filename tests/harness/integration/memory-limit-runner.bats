#!/usr/bin/env bats
# scripts/memory-limit-runner.sh の結合テスト。上限の内ならコマンドをそのまま動かし、上限を超える割り当ては失敗させることを確かめる。

setup() {
  bats_require_minimum_version 1.5.0
  load ../helpers
  RUNNER="$REPO_ROOT/scripts/memory-limit-runner.sh"
}

@test "memory-limit-runner: 上限の内なら、コマンドの引数・出力・終了コードをそのまま返す（正常系）" {
  # Arrange
  export MEMORY_LIMIT_MIB=1024
  # Act
  run "$RUNNER" bash -c 'echo "$1 $2"; exit 3' _ a "b c"
  # Assert
  [ "$status" -eq 3 ]
  [ "$output" = "a b c" ]
}

@test "memory-limit-runner: 上限は MEMORY_LIMIT_MIB の MiB で、コマンドから見える（正常系）" {
  # Arrange
  export MEMORY_LIMIT_MIB=1024
  # Act
  run "$RUNNER" bash -c 'ulimit -v'
  # Assert
  [ "$status" -eq 0 ]
  [ "$output" = "$((1024 * 1024))" ]
}

@test "memory-limit-runner: MEMORY_LIMIT_MIB を省くと 4096 MiB にする（正常系）" {
  # Arrange
  unset MEMORY_LIMIT_MIB
  # Act
  run "$RUNNER" bash -c 'ulimit -v'
  # Assert
  [ "$status" -eq 0 ]
  [ "$output" = "$((4096 * 1024))" ]
}

@test "memory-limit-runner: 上限を超える割り当ては失敗する（異常系）" {
  # Arrange
  export MEMORY_LIMIT_MIB=256
  # Act
  run "$RUNNER" python3 -c 'b = bytearray(1024 * 1024 * 1024)'
  # Assert
  [ "$status" -ne 0 ]
  [[ $output == *MemoryError* ]]
}

@test "memory-limit-runner: MEMORY_LIMIT_MIB が 1 以上の整数でなければ、動かさずに 2 で終わる（異常系・境界値）" {
  for bad in 0 -1 1.5 abc 01; do
    # Arrange
    export MEMORY_LIMIT_MIB=$bad
    # Act
    run --separate-stderr "$RUNNER" echo ran
    # Assert
    [ "$status" -eq 2 ]
    [ "$output" = "" ]
    [[ $stderr == "ERROR: MEMORY_LIMIT_MIB は 1 以上の整数"* ]]
  done
}

@test "memory-limit-runner: コマンドが無ければ、使い方を出して 2 で終わる（異常系）" {
  # Act
  run --separate-stderr "$RUNNER"
  # Assert
  [ "$status" -eq 2 ]
  [[ $stderr == "使い方:"* ]]
}
