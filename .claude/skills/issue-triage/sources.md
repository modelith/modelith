# issue-triage の根拠

SKILL.md の〔 〕の記号が指す原文。引用は 2026-11-29 に読んだもの。

## Rust

- **〔RUST-IT〕** [Issue triaging](https://forge.rust-lang.org/release/issue-triaging.html)
  > Improve **discoverability** … First-pass **coarse classification** of the issue nature … Identify if the issue is **sufficiently actionable**
  >
  > The issue should make sense, that is, it should present a problem. For example, if an issue is a question about Rust in general, the issue should be closed and the user redirected to URLO.
  >
  > If you are certain this is a duplicate, close this issue as a duplicate of the earlier issue. … If you are not sure, you can still leave a comment to indicate the other issue is possibly a duplicate, similar, or related.
  >
  > If the issue contains no reproduction but needs one (when in doubt, it needs one), ask for one and add the `S-needs-repro` label.
  >
  > If the issue lacks information (e.g. system information, the exact invocation used), then request that the reporter provide the information that is important to reproduce the problem. Add the `S-needs-info` label.
  >
  > If the reported example is large and/or complex … add `E-needs-mcve` to indicate the need to minimize the example.
  >
  > Is the issue a regression? If so, apply the `regression-untriaged` label … an issue is considered a regression if something used to work, but no longer does.
  >
  > `regression-from-stable-to-stable` … `regression-from-stable-to-{beta,nightly}`
- **〔RUST-PRIO〕** [Prioritization](https://forge.rust-lang.org/compiler/prioritization.html)
  > replace the `I-prioritize` label with one of `P-critical`, `P-high`, `P-medium` or `P-low` and add a succinct comment about the reasoning

## Kubernetes

- **〔K8S-IT〕** [Issue Triage Guidelines](https://github.com/kubernetes/community/blob/main/contributors/guide/issue-triage.md)
  > First, validate if the problem is a bug by trying to reproduce it.
  >
  > Search for duplicates … If a duplicate is found, let the issue reporter know, reference the original issue, and close the duplicate.
  >
  > If you can't reproduce it: Contact the issue reporter with your findings. Close the issue if both the parties agree that it could not be reproduced.
  >
  > In all cases, if you do not get a response within 20 days, close the issue with an appropriate comment.
  >
  > If an issue lacks a `priority` label, this means it has not been reviewed and prioritized yet.
  >
  > `priority/critical-urgent` … drop what you're doing. Stuff is burning. These should be fixed before the next release.
  > `priority/important-soon` Must be staffed and worked on either currently or very soon—ideally in time for the next release.
  > `priority/backlog` General agreement that this is a nice-to-have, but no one's available to work on it anytime soon.
  > `priority/awaiting-more-evidence` Possibly useful, but not yet enough support to actually get it done.

## VS Code

- **〔VSC-IT〕** [Issues Triaging](https://github.com/microsoft/vscode/wiki/Issues-Triaging)
  > We didn't get the information we need within 7 days. | `needs more info`
  >
  > （閉じる理由）obsolete or already fixed / duplicate / as-designed / user question / not-reproducible / out-of-scope / upstream
  >
  > We assign the `important` label to issues that result in data loss, a breakage of extension, critical security, performance issues, UI issue that makes a feature unusable
  >
  > Each issue must have a **type** label.
- **〔VSC-AT〕** [Automated Issue Triaging](https://github.com/microsoft/vscode/wiki/Automated-Issue-Triaging)
  > All issues which have the `needs more info` label, haven't been interacted with for 7 days, and were last interacted with by a team member are closed.
  >
  > Mark all issues newly closed with a commit as `unreleased`. Periodically (~daily) scan through all `unreleased` issues and promote them to `insiders-released` if their closing patch is present in the latest insiders.
  >
  > the bot is able to help out by asking the original issue author to verify and automatically marking the issue as `verified` once they respond.
- **〔VSC-TR〕** [Issue Tracking — Verification](https://github.com/microsoft/vscode/wiki/Issue-Tracking#verification)
  > Issues need to be verified. … If the issue still shows, add the `verification-found`-label

## Grafana

- **〔GRAF-IT〕** [Triage issues](https://github.com/grafana/grafana/blob/main/contribute/ISSUE_TRIAGE.md)
  > Bug reports should explain what happened, what was expected, and how to reproduce it.
  >
  > If it's not perfectly clear that it's an actual bug, quickly try to reproduce it.
  >
  > （It works as intended）Kindly and politely add a comment explaining briefly why we think it works as intended and close the issue.
  >
  > （Critical bugs）Results in any data loss / Critical security or performance issues / Problem that makes a feature unusable / Multiple users experience a severe problem … Add the issue to the next upcoming patch release milestone.
  >
  > （Important short-term）Add the issue to the next upcoming patch or major/minor stable release milestone. Ask maintainers for help if unsure if it's a patch or not.
  >
  > the issue is labeled `triage/needs-confirmation`（基本の情報はあるが、すぐには再現できないとき）
