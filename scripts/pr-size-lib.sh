# shellcheck shell=bash
# PR の大きさを数えるときの判断（純粋関数）。I/O を持たない。呼ぶのは scripts/check-pr-size.sh。
# 目安は Google の small CLs（100 行前後が目安、1000 行は大きすぎる）と、Kubernetes の AI Guidance（大きな AI 生成の PR は受けない）。
# scripts/lib/ は plugin-sdk と同じ内容を保つ場所なので、本体だけのこの判断は、そこには置かない。

# git diff --numstat の行（標準入力）から、生成物を除いた変更の行数（足した行と消した行の和）を数えて出す。
# バイナリ（行数が「-」）と、生成物の正規表現に合うパスは数えない。名前の変更（a => b）は変更後のパスで判断する。
# 例: printf '10\t5\tsrc/a.ts\n300\t0\tpackage-lock.json\n-\t-\timg.png\n' | pr_size_count '(^|/)package-lock\.json$' → 15
#     printf '' | pr_size_count 'x' → 0
pr_size_count() {
  local generated=$1 added deleted path total=0
  while IFS=$'\t' read -r added deleted path; do
    [[ -n $path ]] || continue
    [[ $added == - || $deleted == - ]] && continue
    # 名前の変更は「dir/{a => b}/f」か「a => b」と書かれる。変更後のパスにして判断する
    if [[ $path == *' => '* ]]; then
      if [[ $path =~ ^(.*)\{(.*)\ =\>\ (.*)\}(.*)$ ]]; then
        path="${BASH_REMATCH[1]}${BASH_REMATCH[3]}${BASH_REMATCH[4]}"
        path=${path//\/\//\/}
      else
        path=${path##* => }
      fi
    fi
    [[ -n $generated && $path =~ $generated ]] && continue
    total=$((total + added + deleted))
  done
  echo "$total"
}

# 行数が上限を超えたときの注意の文を出す。超えていなければ何も出さずに 1。
# 例: pr_size_notice 1200 1000 → 「この PR は生成物を除いて 1200 行変えています。…」を出して 0
#     pr_size_notice 1000 1000 → 1（ちょうど上限は注意しない）
pr_size_notice() {
  local total=$1 limit=$2
  ((total > limit)) || return 1
  echo "この PR は生成物を除いて $total 行変えています（目安は $limit 行まで）。分けられないか見直してください。リファクタは別の PR に、層をまたぐ変更は下の層から順に出します（pr-review スキル）。"
}
