# patch-and-backport の根拠

SKILL.md の〔 〕の記号が指す原文。引用は 2026-11-29 に読んだもの。

## VS Code

- **〔VSC-REC〕** [Running the Endgame — Recovery Release](https://github.com/microsoft/vscode/wiki/Running-the-Endgame#recovery-release)
  > We want to be restrictive about the included candidates. The mindset is "we will lose users if we do not include the fix". Here are some examples:
  > - data loss
  > - a regression that users complain loudly about in issues or Twitter
  > - a significant performance regression
  > - an issue that impacts many users as indicated by telemetry data
  > - an embarrassing UI glitch
  > - critical security fixes
  > - an issue that impacts extensions or is an API regression
- **〔VSC-REL〕** [Release Process](https://github.com/microsoft/vscode/wiki/Release-Process)
  > Any critical issues should have fixes delivered to both `main` and `release/1.10` and properly verified with step 2.
  >
  > Any further recovery builds should be from commits on the `release/1.10` branch and patch versions should be used: `1.10.1`, `1.10.2`, etc.
- **〔VSC-SAN〕** [Sanity Checking VS Code](https://github.com/microsoft/vscode/wiki/Sanity-Check)
  > Sanity testing is the final verification process a build must pass before being released.
  >
  > This testing ensures that the VS Code stable release candidate (Stable RC) installs and runs as expected.
  >
  > On the most basic level: install, launch, then open a file or the about dialog

## Kubernetes

- **〔K8S-CP〕** [Cherry Picks](https://github.com/kubernetes/community/blob/main/contributors/devel/sig-release/cherry-picks.md)
  > Patch releases must be easy and safe to consume, so security fixes and critical bugfixes can be delivered with minimal risk of regression.
  >
  > Only the following types of changes are expected to be backported:
  > - Security fixes — Dependency updates that just aim to silence some scanners and do not fix any vulnerable code are **not** eligible for cherry-picks.
  > - Regression fixes — A fix for a regression that only occurs when an off-by-default alpha feature is enabled is **not** eligible for backport.
  > - Critical bug fixes (loss of data, memory corruption, panic, crash, hang)
  > - Prerequisite changes for critical dependency updates
  > - Test-only changes to stabilize failing / flaky tests on release branches
  >
  > If you are proposing a cherry pick outside these categories, please reconsider. If upon reflection you wish to continue, bolster your case by supplementing your PR with e.g., A GitHub issue detailing the problem, Scope of the change, Risks of adding a change, Risks of associated regression, Testing performed, test cases added
- **〔K8S-CPR〕** 同じページの「Cherry Pick Review」
  > The original change to the `master` branch is expected to be merged for some time and no related CI failures or test flakiness must be discovered.
  >
  > The easy way to compare changes from the original change and cherry-pick is to compare PRs `.patch` files.
  >
  > Have one additional level of review in that they must be approved specifically for cherry pick by branch approvers.
- **〔K8S-PR〕** [Patch Releases](https://github.com/kubernetes/website/blob/main/content/en/releases/patch-releases.md)
  > Cherry picks must be merge-ready in GitHub with proper labels … and passing CI tests ahead of the cherry pick deadline. This is typically two days before the target release, but may be more. Earlier PR readiness is better, as we need time to get CI signal after merging your cherry picks ahead of the actual release.
  >
  > Critical bug fixes may cause a more immediate release outside of the normal cadence.

## Node.js

- **〔NODE-BP〕** [How to backport a pull request to a release line](https://github.com/nodejs/node/blob/main/doc/contributing/backporting-to-release-lines.md)
  > LTS branches … require commits to mature in the Current release for at least two weeks before backporting.
  >
  > | baking-for-lts | PRs awaiting LTS release after maturation in Current. |
- **〔NODE-RP〕** [Release Plan（nodejs/Release）](https://github.com/nodejs/Release#readme)
  > Generally, changes are expected to live in an *Alpha* or *Current* release for at least 2 weeks before being backported. It is possible for a commit to land earlier at the discretion of the Release working group.
- **〔NODE-REL〕** [releases.md](https://github.com/nodejs/node/blob/main/doc/contributing/releases.md)
  > If the target branch is an LTS line, you should also exclude the `baking-for-lts` and use a Current version released at least two weeks before the expected release date.
  >
  > Commits labeled as `semver-minor` or `semver-major` should only be cherry-picked when appropriate for the type of release being made.
  >
  > If you think it's risky and the change should wait for a while, add the `baking-for-lts` tag.
  >
  > The Jenkins release build workers upload their artifacts to the web server as the _staging_ user. The _dist_ user has access to move these assets to public access while, for security, the _staging_ user does not.
  >
  > （RC について）the release candidate (RC) phase, which begins approximately two weeks prior to the official release.（新しい major の版のときだけの段階）
  >
  > （セキュリティのリリースについて）Do not produce a release candidate build.

## Rust

- **〔RUST-BP〕** [Backporting](https://forge.rust-lang.org/release/backporting.html)
  > Backports of PRs to the beta branch are usually only done to fix regressions.
  >
  > Add the label `beta-nominated` … Anybody with triage access is free to add this label. If the team thinks it should be backported, then they should add the `beta-accepted` label. Otherwise they should remove the nominated label.
  >
  > It is usually preferred to not include PRs that have not been merged in case there are any last minute changes, or it fails when running the full CI tests.
  >
  > `mergepick = "!f() { git log --oneline --reverse $1^..$1^2 && git cherry-pick -x $1^..$1^2 ; }; f"`
  >
  > List all of the PRs being backported in the PR description.
  >
  > If the author of the PR has r+ rights, and has not made significant changes while backporting, they can also self-approve the PR.
  >
  > The `T-release` will decide on a case by case basis if a stable backport will warrant a point (.patch) release
- **〔RUST-PROC〕** [Release process](https://forge.rust-lang.org/release/process.html)
  > prioritize landing the stable promotion first (to maximize the pre-release testing period).
  >
  > Publish the pre-release on the `dev-static` environment

## Grafana

- **〔GRAF-BP〕** [Merge a pull request — Backporting](https://github.com/grafana/grafana/blob/main/contribute/merge-pull-request.md#backporting)
  > Backporting should be a rare exception, reserved only for critical bug fixes, and must be initiated by a Grafana Labs employee. We generally avoid automatic backports, as these changes carry some risk: they typically receive less manual testing than changes included in regular point releases.
  >
  > Backport labels need to be followed by either: `type/bug` … `product-approved` … `type/docs` … `type/ci`

## n8n

- **〔N8N〕** [npm の dist-tags](https://registry.npmjs.org/-/package/n8n/dist-tags)（2026-11-29：`latest`・`stable` = 2.49.8、`beta`・`next`・`rc` = 2.50.3）と、マニュアルの注記
  > n8n releases a new minor version most weeks. The `stable` version is for production use. `beta` is the most recent release.

  バックポートの基準・パッチの確かめ方は、公開の文書に見当たらなかった。

## Google

- **〔GOOG-EM〕** [Emergencies](https://google.github.io/eng-practices/review/emergencies.html)
  > An emergency CL would be a **small** change that: allows a major launch to continue instead of rolling back, fixes a bug significantly affecting users in production, handles a pressing legal issue, closes a major security hole, etc.
  >
  > after the emergency is resolved you should look over the emergency CLs again and give them a more thorough review.
