# shellcheck shell=bash
# 報告した人の返事を待っている Issue（needs-info のラベル）をどうするかの判断（純粋関数）。I/O を持たない。呼ぶのは scripts/close-needs-info.sh。
# issue-triage スキル：情報を尋ねて 14 日返事が無ければ、「情報がそろったら開き直します」と書いて閉じる。
# VS Code はボットが 7 日で閉じ、Kubernetes は 20 日で閉じる。14 日は Modelith で決めた日数。
# scripts/lib/ は plugin-sdk と同じ内容を保つ場所なので、本体だけのこの判断は、そこには置かない。

# needs-info の Issue をどうするかを 1 語で出す。
#   unlabel … ラベルを付けた後に、報告した人が返事をした（ラベルを外し、メンテナが読む）
#   close   … ラベルを付けてから <日数> 日たっても返事が無い
#   wait    … まだ待つ（あと何日かを続けて出す）
# 時刻はどれも Unix 時間（秒）。返事が無ければ <返事の時刻> は空にする。
# 例: needs_info_action 1000000 '' $((1000000 + 14 * 86400)) 14 → close（ちょうど 14 日）
#     needs_info_action 1000000 '' $((1000000 + 13 * 86400)) 14 → wait 1
#     needs_info_action 1000000 1000500 $((1000000 + 30 * 86400)) 14 → unlabel
#     needs_info_action 1000000 999000 $((1000000 + 30 * 86400)) 14 → close（ラベルより前の返事は数えない）
needs_info_action() {
  local labeled=$1 replied=$2 now=$3 days=$4
  if [[ -n $replied ]] && ((replied > labeled)); then
    echo unlabel
    return
  fi
  local need=$((days * 86400)) elapsed=$((now - labeled))
  if ((elapsed >= need)); then
    echo close
  else
    echo "wait $(((need - elapsed + 86399) / 86400))"
  fi
}

# 閉じるときのコメントの本文を出す（日本語と英語。報告した人がどちらで書いたか分からないため）。
# 例: needs_info_close_comment 14 → 「14 日のあいだ返事が無かったので…」で始まる本文
needs_info_close_comment() {
  local days=$1
  cat <<EOT
$days 日のあいだ返事が無かったので、いったん閉じます。情報がそろったら、ここに書いてください。開き直します。

Closing this issue because there has been no reply for $days days. When you have the information, please comment here and we will reopen it.
EOT
}
