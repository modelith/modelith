---
name: patch-and-backport
description: 直した不具合を安定版に写すか、パッチをいつ・どう確かめて出すかを決めるときの基準。「パッチを出したい」「この修正を安定版にも入れて」「0.x.y を出すべきか」と頼まれたとき、fix/* を main に向けるとき、安定版の不具合の Issue を仕分けるときに必ず従う。出す手順そのものは release スキル。
---

# パッチとバックポートの判断

**何をどの版に出すか**を決めるための基準。決めた後の手順は [release スキル](../release/SKILL.md) と [リリース手順](../../../docs/development/releasing.md)。
決まりの正本は [ADR-0030](../../../docs/adr/0030-patch-releases-without-rc.md)（パッチの出し方）と [ADR-0022](../../../docs/adr/0022-three-release-channels.md)（ブランチと系列）。ここは、それを動かすときの判断を書く。

機械が止めるもの（止められたら、メッセージに従って直す）：

- パッチの版に rc などの段階を付ける、パッチのノートに「新しい機能」「改善」を書く → `release-notes-cli.ts check`・`release-prepare.sh`
- main に向けた `fix/*` のコミットが、`dev` のコミットを `-x` で写したものでない、プレビュー版で 7 日たっていない → CI の「Backport check」（`scripts/check-backport.sh`）。例外のラベル `patch-exception` は、メンテナが付けたときだけ効く

〔 〕は根拠の原文を指す（引用は [sources.md](sources.md)）。〔独自〕は Modelith で決めたことで、ほかのプロジェクトに同じ決まりは無い。

## 1. 原則

1. **安定版のパッチは、安全に入れられるものだけにする。** 入れる側の気持ちは「入れないと利用者を失う」〔VSC-REC〕。パッチは「easy and safe to consume」でなければならない〔K8S-CP〕。写すのは「rare exception」〔GRAF-BP〕。
2. **修正はまず `dev` に入れ、プレビュー版で出してから写す。** 本線に入ったものだけを写す〔K8S-CP〕〔RUST-BP〕〔VSC-REL〕。プレビュー版で寝かせてから写す〔NODE-BP〕〔NODE-RP〕。
3. **パッチに公開の rc は出さない。** 調べたプロジェクトは、どれもパッチに公開の rc を出していない。Node.js の rc は新しい major の前だけで、セキュリティのリリースでは「Do not produce a release candidate build」〔NODE-REL〕。確かめは、公開しない組み立て〔VSC-SAN〕〔NODE-REL〕と CI〔K8S-PR〕で行う。
4. **rc は、新しい版をプレビュー版から安定版に上げる直前だけに使う**〔NODE-REL〕（ADR-0022 の rc.1 の流れ）。

## 2. 安定版に写してよいもの

次のどれかに当たるものだけ。表は〔K8S-CP〕の分類を土台に、〔VSC-REC〕の例を足した。

| 種類 | Modelith での例 | 写さないもの | 根拠 |
| --- | --- | --- | --- |
| データを失う・壊す | 保存すると書式やコメントが消える、配置ファイルが読めなくなる | — | 〔K8S-CP〕「loss of data」〔VSC-REC〕「data loss」 |
| 安全の問題 | 外から渡したモデルやファイルで意図しない処理が動く | スキャナを黙らせるだけの依存の更新 | 〔K8S-CP〕〔VSC-REC〕 |
| 退行（前の正式版でできたことができない） | 0.2.0 で開けたモデルが 0.2.1 で開けない | プレビュー版にしかない機能の退行 | 〔K8S-CP〕（off-by-default の機能は除く）〔RUST-BP〕「usually only done to fix regressions」 |
| 落ちる・固まる | 図を開くと固まる、テキストを直すと落ちる | — | 〔K8S-CP〕「panic, crash, hang」 |
| 大きく遅くなった | 前の版より目に見えて重い | — | 〔VSC-REC〕「a significant performance regression」 |
| 多くの人が出会う | 利用状況の送信（ADR-0026）で多くの人に起きていると分かるもの | 回避でき、めったに出ないもの | 〔VSC-REC〕「impacts many users as indicated by telemetry data」 |
| 恥ずかしい表示の崩れ | 画面の文言の誤り、明らかなレイアウトの崩れ | 見た目の好み | 〔VSC-REC〕「an embarrassing UI glitch」 |
| プラグイン API の退行 | 前の版で動いたプラグインが動かない | — | 〔VSC-REC〕「impacts extensions or is an API regression」 |
| 安定版で落ちるテストを安定させるだけ | — | — | 〔K8S-CP〕「Test-only changes」 |

- 機能の追加・振る舞いの変更・リファクタは写さない〔NODE-REL〕（semver-minor・major はその種類の版でだけ）。次の版で届ける。
- 表に当てはまらないのに写したいときは、Issue に「問題・範囲・入れる危険・退行の危険・確かめたこと」を書き、メンテナに判断してもらう〔K8S-CP〕。

## 3. 写すための条件

1. **`dev` に Squash で入っている**〔K8S-CP〕「A pull request merged against the `master` branch」〔RUST-BP〕。
2. **その修正を含むプレビュー版が公開から 7 日たっていて、関わる報告が無い。** 7 日は〔独自〕。Node.js は 2 週間〔NODE-BP〕、Kubernetes は「merged for some time and no related CI failures」〔K8S-CPR〕。Modelith は版の間が短く、利用者も少ないので短くした。
3. **退行を防ぐテストがある**（testing-principles の 4）。
4. **写した差分が元と同じ。** `git cherry-pick -x` で写す〔RUST-BP〕。元と写しを比べ、衝突を手で解いたものは PR にそう書き、新しい変更としてレビューする〔K8S-CPR〕。
5. **候補に入れる → 認めるの 2 段にする。** エージェントは Issue や PR に「安定版に写す候補」と書くところまで。写すかはメンテナが決める〔RUST-BP〕（nominated → accepted）〔K8S-CPR〕（写すことの承認を別に取る）。
6. 危ないと思うものは、7 日を過ぎても寝かせてよい〔NODE-REL〕「If you think it's risky and the change should wait for a while」。

## 4. 例外（プレビュー版を待てないとき）

例外にしてよいのは、次の 2 つだけ。判断はメンテナが行う〔NODE-RP〕「at the discretion of the Release working group」〔RUST-BP〕「case by case」。

- データを失う不具合・安全の問題で、待つと利用者が困る〔GOOG-EM〕（緊急の変更の例）。
- 不具合が安定版にしかなく、`dev` の修正がそのまま当たらない。

この場合も公開の rc は出さない。代わりに、

1. `main` から `fix/*` を作り、変更は小さくする〔GOOG-EM〕「a **small** change」。CI（`scripts/check.sh`）をグリーンにする。
2. **公開しない確認用の組み立て**を、メンテナに手元で確かめてもらう〔VSC-SAN〕〔NODE-REL〕。最低限、開く・例のモデルを読み込む・図を開く・保存する、を試す〔VSC-SAN〕「install, launch, then open a file」。組み立ては、main に向けた PR で CI の「Check build」が作り、成果物 `modelith-web-check-pr<番号>` に置く（公開はしない。開き方は中の `HOW-TO-CHECK.txt`）。PR には、メンテナに `patch-exception` のラベルを付けてもらう（エージェントが付けても Backport check は通らない）。
3. 出した後、同じ修正が `dev` に入ったことを確かめ（ADR-0022 の `main` → `dev` の戻し）、例外の変更をもう一度ふつうの基準でレビューする〔GOOG-EM〕。

## 5. 流れ（候補が進んでいないとき）

```
fix/* → dev（Squash）→ プレビュー版で公開 → 7 日、報告なし → メンテナが写すと決める
  → main から fix/patch-X.Y.Z を作り、cherry-pick -x で写す → main（マージコミット、メンテナの許可）
  → chore/release-vX.Y.Z → main → 正式版を公開 → main を dev に戻す（sync/*）
```

- 複数の修正を 1 つのパッチにまとめてよい。写す PR の本文に、元の PR と、2 の表のどれに当たるかを並べる〔RUST-BP〕「List all of the PRs being backported」。
- 写す PR をマージしてから版を書き換える PR を出すまでに、`main` の CI を 1 回通す〔K8S-PR〕（CI の結果を見てから出す）。
- 候補（rc）が進んでいる間は、安定版にパッチを出さない（ADR-0022 の 2）。

## 6. 判断の前のチェックリスト

- [ ] 2 の表のどれに当たるか言える（当たらないなら、メンテナに判断材料を渡した）
- [ ] `dev` に入っていて、その修正を含むプレビュー版が公開から 7 日たった
- [ ] プレビュー版で、その修正に関わる報告が無い（Issue を見た）
- [ ] 退行を防ぐテストがある
- [ ] 写す差分が元と同じ（違うなら、理由を PR に書いた）
- [ ] メンテナが写すと決めたことが Issue か PR に残っている
- [ ] リリースノートは「不具合の修正」だけ。前の版を使っていた人にとっての変化を書いた（release スキル）
