# ADR-0030: 安定版のパッチは、プレビュー版で先に出した修正だけを写し、rc を使わない

- 状態: 採用（2026-11-29）
- 日付: 2026-11-29
- 改訂する ADR: ADR-0022（2 の「修正を出すのは最新の系列だけ」のうち、候補が進んでいないときの安定版の修正）

## 背景

ADR-0022 は、候補（rc）が進んでいないときの安定版の修正を「`main` で直して `X.Y.(Z+1)` を出す。rc を経るかはメンテナが決める」とした。バージョン規則も「小さな PATCH リリースは rc を経ずに正式版にしてよい」としている。どちらも、rc を挟むかどうかを毎回の判断に任せている。

0.2.1 を出すときに、この判断が成り立たないことが分かった。

- プレビュー版は、段階によらず最も新しい版を指す（ADR-0022 の 1）。0.2.1 のときは 0.3.0-alpha が出ていた。
- `0.2.1-rc.1` を出すと、リリース候補版（`/modelith/rc/`）が 0.2.1-rc.1 を指す。0.2 系の rc を 0.3.0-alpha と並べると、候補の意味が分かりにくい。安定版の URL に rc を置くこともできない。
- 実際の 0.2.1 は、`dev` で直してプレビュー版（0.3.0-alpha）で出した修正 4 つを、`main` に写して出した（#392）。プレビュー版が rc の役を果たしていた。

ほかのプロジェクトのやり方を、原文で確かめた。

- **パッチに公開の rc を出すプロジェクトは無かった。** Node.js の rc は新しい major の前だけで、セキュリティのリリースでは「Do not produce a release candidate build」とする（[releases.md](https://github.com/nodejs/node/blob/main/doc/contributing/releases.md)）。VS Code は公開前の組み立て（Stable RC）を中で確かめてから出す（[Sanity Check](https://github.com/microsoft/vscode/wiki/Sanity-Check)）。
- **写せるのは本線に入った修正だけ。** Kubernetes は「A pull request merged against the `master` branch」を前提とし、元の変更が「merged for some time and no related CI failures」であることを求める（[cherry-picks.md](https://github.com/kubernetes/community/blob/main/contributors/devel/sig-release/cherry-picks.md)）。Rust も main に入った PR を `cherry-pick -x` で写す（[Backporting](https://forge.rust-lang.org/release/backporting.html)）。
- **プレビューで寝かせてから写す。** Node.js は LTS に写す変更に「mature in the Current release for at least two weeks」を求め、早めるのは Release WG の判断とする（[backporting-to-release-lines.md](https://github.com/nodejs/node/blob/main/doc/contributing/backporting-to-release-lines.md)、[nodejs/Release](https://github.com/nodejs/Release#readme)）。
- **写すものは少なくする。** Kubernetes は安全・退行・データの喪失やクラッシュ・テストの安定化に限る。Grafana は「a rare exception, reserved only for critical bug fixes」とする（[merge-pull-request.md](https://github.com/grafana/grafana/blob/main/contribute/merge-pull-request.md#backporting)）。

## 決定

### 1. パッチに rc を使わない

- `X.Y.Z`（Z ≥ 1）の版には、rc・alpha・beta の段階を付けない。
- rc を使うのは、新しい MINOR（1.0.0 以降は MAJOR も）を、プレビュー版から安定版に上げる直前だけにする（ADR-0022 の rc.1 の流れ）。

### 2. 修正は `dev` で先に出してから、安定版に写す

候補が進んでいないときの安定版の修正は、次の順に行う。

1. `fix/*` を `dev` に入れ（Squash）、その修正を含むプレビュー版（alpha・beta）を公開する。
2. 公開から 7 日たち、その修正に関わる報告が無いことを確かめる。
3. メンテナが写すと決めたものを、`main` から作った `fix/patch-X.Y.Z` に `git cherry-pick -x` で写し、`main` に向けて PR を出す（マージコミット、メンテナの許可）。
4. 版を書き換えて `X.Y.Z` を出し、`main` を `dev` に戻す（ADR-0022 の 2 のまま）。

- 7 日は、Node.js の 2 週間より短い。Modelith は正式版をおよそ 1 週間ごとに出していて（0.1.0 は 2026-11-19、0.2.0 は 2026-11-26）、利用者も少ないため。報告が増えたら見直す。
- 写してよい修正は、データを失う不具合・安全の問題・前の正式版からの退行・落ちる／固まる不具合・安定版で落ちるテストの安定化に限る。機能の追加と振る舞いの変更は写さない。判断の細かな基準は `patch-and-backport` スキルに置く。

### 3. 例外

次のどちらかで、メンテナが決めたときだけ、2 の 1・2 を飛ばしてよい。

- データを失う不具合・安全の問題で、7 日待つと利用者が困る。
- 不具合が安定版にしかなく、`dev` の修正がそのまま当たらない。

例外でも rc は出さない。`main` から作った `fix/*` で直し、CI をグリーンにしたうえで、公開しない確認用の組み立てをメンテナが手元で確かめてから出す。出した後、同じ修正が `dev` に入ったことを確かめる。

### 4. 変えないこと

- 候補（rc）が進んでいる間は、安定版にパッチを出さず、その候補に入れて次の正式版で届ける（ADR-0022 の 2）。
- 古い正式版の系列にはパッチを出さない（ADR-0022 の 2）。
- データを失う不具合や安全の問題で、候補が進んでいる間に待てないときの、安定版のタグからの一時的なブランチ（ADR-0022 の 2）。

## 検討した案

| 案 | 内容 | 採らなかった理由 |
| --- | --- | --- |
| パッチにも rc を出す | `X.Y.Z-rc.N` をリリース候補版に置く | プレビュー版が次の版の alpha を指している間は、0.2 系の rc を置く場所として分かりにくい。調べたプロジェクトにも例が無い |
| 今のまま、毎回メンテナが決める | ADR-0022 のまま | 毎回の判断になり、エージェントが手順を決められない。今回のように置き場所の問題に後から気づく |
| `main` で直してから `dev` に戻す | ADR-0022 の書き方どおり | 安定版の利用者が、誰も試していない修正を最初に受け取る。プレビュー版で先に出すほうが、Kubernetes・Rust・Node.js の形と合う |
| 写す日数を Node.js と同じ 2 週間にする | — | 正式版をおよそ 1 週間ごとに出しているので、2 週間待つとパッチが次の正式版より遅くなる |

## 結果

- パッチの版の形が 1 つに決まる（`X.Y.Z` だけ）。リリース候補版の URL は、新しい版の候補だけを指す。
- 安定版に入る修正は、すべてプレビュー版で先に誰かが使ったものになる（例外を除く）。
- 修正が安定版に届くまでに、少なくとも 7 日かかる。待てないものは 3 の例外で出す。
- バージョン規則・リリース手順・release スキルを合わせて直す。決まりを機械で確かめる仕組み（パッチ版に rc を付けさせない、写したコミットが `dev` に入っているかを CI で確かめる、など）は、この ADR の後に別の PR で足す。公開しない確認用の組み立ての仕組みは、まだ無い。
