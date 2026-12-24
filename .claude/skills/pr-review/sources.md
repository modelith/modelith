# pr-review の根拠

SKILL.md の〔 〕の記号が指す原文。引用は 2026-11-29 に読んだもの。

## Google Engineering Practices

- **〔G-STD〕** [The Standard of Code Review](https://google.github.io/eng-practices/review/reviewer/standard.html)
  > **In general, reviewers should favor approving a CL once it is in a state where it definitely improves the overall code health of the system being worked on, even if the CL isn't perfect.**
  >
  > there is no such thing as "perfect" code—there is only _better_ code.
  >
  > Technical facts and data overrule opinions and personal preferences.
  >
  > On matters of style, the style guide is the absolute authority. Any purely style point … that is not in the style guide is a matter of personal preference.
  >
  > **Aspects of software design are almost never a pure style issue or just a personal preference.**
  >
  > **Don't let a CL sit around because the author and the reviewer can't come to an agreement.**
  >
  > Nothing in this document justifies checking in CLs that definitely _worsen_ the overall code health of the system. The only time you would do that would be in an emergency.
- **〔G-LOOK〕** [What to look for in a code review](https://google.github.io/eng-practices/review/reviewer/looking-for.html)
  > 見出し：Design / Functionality / Complexity / Tests / Naming / Comments / Style / Consistency / Documentation / Every Line / Context / Good Things
  >
  > "Too complex" usually means **"can't be understood quickly by code readers."**
  >
  > Encourage developers to solve the problem they know needs to be solved _now_, not the problem that the developer speculates _might_ need to be solved in the future.
  >
  > Will the tests actually fail when the code is broken?
  >
  > Make sure to review **every line** of code you've been asked to review, look at the **context**, make sure you're **improving code health**, and compliment developers on **good things** that they do.
- **〔G-CMT〕** [How to write code review comments](https://google.github.io/eng-practices/review/reviewer/comments.html)
  > Consider labeling the severity of your comments, differentiating required changes from guidelines or suggestions.
  >
  > Nit: This is a minor thing. Technically you should do it, but it won't hugely impact things.
  > Optional (or Consider): I think this may be a good idea, but it's not strictly required.
  > FYI: I don't expect you to do this in this CL, but you may find this interesting to think about for the future.
  >
  > always making comments about the *code* and never making comments about the *developer*.
- **〔G-SPD〕** [Speed of Code Reviews](https://google.github.io/eng-practices/review/reviewer/speed.html)
  > reviewer should give LGTM/Approval even though they are also leaving unresolved comments on the CL. This should be done when at least one of the following applies: The reviewer is confident that the developer will appropriately address all the reviewer's remaining comments. / The comments don't *have* to be addressed by the developer. / The suggestions are minor
  >
  > If a CL *can't* be broken up into smaller CLs … at least write some comments on the overall design of the CL and send it back to the developer for improvement.
- **〔G-PUSH〕** [Handling pushback in code reviews](https://google.github.io/eng-practices/review/reviewer/pushback.html)
  > it is usually best to insist that the developer clean up their CL *now* … Letting people "clean things up later" is a common way for codebases to degenerate.
  >
  > If a CL introduces new complexity, it must be cleaned up before submission unless it is an emergency. If the CL exposes surrounding problems and they can't be addressed right now, the developer should file a bug for the cleanup
- **〔G-SMALL〕** [Small CLs](https://google.github.io/eng-practices/review/developer/small-cls.html)
  > 100 lines is usually a reasonable size for a CL, and 1000 lines is usually too large
  >
  > It's usually best to do refactorings in a separate CL from feature changes or bug fixes.

## Kubernetes

- **〔K8S-RG〕** [Pull Request Review Guidelines](https://github.com/kubernetes/community/blob/main/contributors/guide/review-guidelines.md)
  > If you are unsure or uncomfortable reviewing a portion of a PR, it is better to decline a review and reassign to an owner or contributor with more expertise in that area.
  >
  > you should be clear on what is a 'nit' or small thing to be improved and a **required** change needed to accept the PR.
  >
  > Be clear and state upfront architectural or larger changes. These should be resolved first before addressing any further nits.
  >
  > Don't push a PR through out of guilt or deadlines. Remember, you are a steward of the codebase.
- **〔K8S-PRG〕** [Pull Request Process](https://github.com/kubernetes/community/blob/main/contributors/guide/pull-requests.md)
  > Small commits and small pull requests get reviewed faster and are more likely to be correct than big ones.
  >
  > **Put changes that are unrelated to your feature into a different pull request.**
  >
  > Very few pull requests can touch the code and NOT touch tests.
  >
  > （AI Guidance）as the author, you are responsible for understanding every change. … Do not leave the first review of AI generated changes to the reviewers. Verify the changes (code review, testing, etc.) before submitting your PR. … Large AI generated PRs and AI generated commit messages are not allowed.

## Rust（compiler team）

- **〔RUST-RV〕** [Review Policy](https://forge.rust-lang.org/compiler/reviews.html)
  > Pull request authors must provide: A concise high-level **description of the change** and (2) the **rationale** behind it
  >
  > Does the PR message have.. ..a concise **high-level description** … ..a clear **rationale** … ..**how** the bug is fixed … ..a list of potential **points of contention**? alternatives? trade-offs? risks? **..links to relevant issues**
  >
  > Does the PR need a **regression test**? Does the PR have **sufficient test coverage**?
  >
  > Would someone trying to understand the PR in a year's time be able to quickly **reconstruct what's going on**?
  >
  > Am I the **right person to review** this PR … Do I feel pressure to quickly approve the PR for some reason? Am I impartial enough?
  >
  > Before merging: Is the **PR title and description still accurate**? Is the **commit history clean** enough? Does the PR correctly/incorrectly close relevant issues?
  >
  > Reviewers are **not** expected to stomach PRs that are very large and complicated.
  >
  > If a merged PR is found to have caused a meaningful unanticipated regression, the best policy is to revert it quickly and re-land it later once a fix and regression test are added.
  >
  > Before being reverted, a PR should be shown to cause a regression with a fairly high degree of certainty

## Node.js

- **〔NODE-PR〕** [Pull requests — Reviewing pull requests](https://github.com/nodejs/node/blob/main/doc/contributing/pull-requests.md#reviewing-pull-requests)
  > Do not expect to be able to block a pull request from advancing simply because you say "No" without giving an explanation.
  >
  > Focus first on the most significant aspects of the change: 1. Does this change make sense for Node.js? 2. Does this change make Node.js better, even if only incrementally? 3. Are there clear bugs or larger scale issues that need attending to? 4. Is the commit message readable and correct? If it contains a breaking change is it clear enough?
  >
  > Nits (requests for small changes that are not essential) are fine, but try to avoid stalling the pull request.
  >
  > Use `Changes requested` to block a pull request from landing. When doing so, explain why you believe the pull request should not land along with an explanation of what may be an acceptable alternative course, if any.
  >
  > Collaborators are not permitted to approve their own pull requests.
- **〔NODE-CG〕** [Collaborator guide](https://github.com/nodejs/node/blob/main/doc/contributing/collaborator-guide.md)
  > Approving a pull request indicates that the collaborator accepts responsibility for the change.
  >
  > （Unintended breaking changes）If such a change lands on the `main` branch, a collaborator can revert it. … consider if additional tests can be added to avoid a similar breaking change being missed in the future.

## Grafana

- **〔GRAF-MG〕** [Merge a pull request](https://github.com/grafana/grafana/blob/main/contribute/merge-pull-request.md)
  > Before you can merge a pull request, it must have a review approval, and all the required status checks must pass.
  >
  > All commits in a pull request are squashed when merged and the pull request title will be the default subject line of the squashed commit message.
