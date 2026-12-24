# shellcheck shell=bash
# プレビュー版に入った修正を、Issue を出した人に知らせるときの判断（純粋関数）。I/O を持たない。呼ぶのは scripts/notify-preview-fixes.sh。
# VS Code は、閉じた Issue の修正が Insiders に入ったら印を付け、報告した人に確かめてもらう（Automated Issue Triaging）。
# 安定版に写す前の「7 日、報告が無い」（ADR-0030）を、報告した人の目で確かめてもらうためでもある。
# scripts/lib/ は plugin-sdk と同じ内容を保つ場所なので、本体だけのこの判断は、そこには置かない。

# 知らせたことを示す印。同じ Issue に二度知らせないために、コメントの頭に入れる。
PREVIEW_NOTIFY_MARKER='<!-- modelith:preview-fix -->'

# プレビュー版（alpha・beta）のタグか。そうなら 0。rc と正式版は 1（知らせるのはプレビュー版に入ったときだけ）。
# 例: preview_is_preview_tag v0.3.0-alpha.4 → 0
#     preview_is_preview_tag v0.3.0-rc.1 → 1
#     preview_is_preview_tag v0.2.1 → 1
preview_is_preview_tag() {
  [[ $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+-(alpha|beta)\.[0-9]+$ ]]
}

# タグの一覧（標準入力、1 行に 1 つ）から、版の順で <タグ> の直前のプレビュー版（alpha・beta）を出す。無ければ 1。
# 例: printf 'v0.3.0-alpha.2\nv0.3.0-alpha.10\nv0.3.0-alpha.9\n' | preview_previous_tag v0.3.0-alpha.10 → v0.3.0-alpha.9
#     printf 'v0.3.0-alpha.1\n' | preview_previous_tag v0.3.0-alpha.1 → 1
preview_previous_tag() {
  local tag=$1 prev
  prev=$( (grep -E '^v[0-9]+\.[0-9]+\.[0-9]+-(alpha|beta)\.[0-9]+$' || true; echo "$tag") | sort -uV | grep -B1 -xF "$tag" | grep -vxF "$tag" || true)
  [[ -n $prev ]] || return 1
  echo "$prev"
}

# dev の Squash のコミットの件名から、PR の番号を取り出す（件名の末尾の「(#番号)」）。無ければ 1。
# 例: preview_pr_number 'fix(web): keep labels apart (#405)' → 405
#     preview_pr_number 'Merge pull request #12 from modelith/main' → 1
preview_pr_number() {
  [[ $1 =~ \(#([0-9]+)\)$ ]] || return 1
  echo "${BASH_REMATCH[1]}"
}

# PR の本文から、マージで閉じる Issue の番号を取り出す（GitHub のキーワード：close・fix・resolve とその活用、大文字小文字を問わない）。
# 同じリポジトリの「#番号」だけを見る。重複を除き、出てきた順に 1 行ずつ出す。
# 例: preview_closing_issues $'Fixes #12\nCloses #13, see #14' → 12 と 13
#     preview_closing_issues 'Fixes other/repo#5' → 何も出さない
preview_closing_issues() {
  local body=$1 rest number seen=" "
  rest=$body
  local re='(^|[^[:alnum:]_/])([Cc][Ll][Oo][Ss][Ee][Ss]?|[Cc][Ll][Oo][Ss][Ee][Dd]|[Ff][Ii][Xx]([Ee][Ss]|[Ee][Dd])?|[Rr][Ee][Ss][Oo][Ll][Vv][Ee][Ss]?|[Rr][Ee][Ss][Oo][Ll][Vv][Ee][Dd]):?[[:space:]]+#([0-9]+)(.*)$'
  while [[ $rest =~ $re ]]; do
    number=${BASH_REMATCH[4]}
    rest=${BASH_REMATCH[5]}
    if [[ $seen != *" $number "* ]]; then
      echo "$number"
      seen+="$number "
    fi
  done
}

# その Issue に知らせるか。閉じた Issue で、出したのがメンテナ（harness.conf の HARNESS_MAINTAINERS）でないときだけ 0。
# PR と、開いたままの Issue（まだ直っていないか、別の理由で開けてある）には知らせない。メンテナは自分で確かめる。
# 例: preview_should_notify closed someone 'engineer-fumi' → 0
#     preview_should_notify open someone 'engineer-fumi' → 1
#     preview_should_notify closed engineer-fumi 'engineer-fumi' → 1
#     preview_should_notify pr someone 'engineer-fumi' → 1
preview_should_notify() {
  local kind=$1 author=$2 maintainers=$3
  [[ $kind == closed ]] || return 1
  [[ -n $maintainers && $author =~ ^($maintainers)$ ]] && return 1
  return 0
}

# 知らせるコメントの本文を出す（日本語と英語。報告した人がどちらで書いたか分からないため）。
# 例: preview_comment v0.3.0-alpha.4 405 https://modelith.github.io/modelith/preview/
#     → 印の行と、「プレビュー版 v0.3.0-alpha.4 に入りました（#405）」で始まる本文
preview_comment() {
  local tag=$1 pr=$2 url=$3
  cat <<EOT
$PREVIEW_NOTIFY_MARKER
この修正は、プレビュー版 **${tag#v}** に入りました（#$pr）。
$url で、直ったかを確かめてもらえますか。版はメニューの「ヘルプ」に出ます。直っていなければ、ここに返事をください。開き直します。

This fix is now in the preview version **${tag#v}** (#$pr).
Could you check at $url that it is fixed? The version is shown in the Help menu. If it is not fixed, please reply here and we will reopen this issue.
EOT
}
