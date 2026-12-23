---
name: interrogate
description: >-
  Adversarial review: try to break a change or design; only findings proven by a run survive.
version: 1.0.0
---

Attack a change or design like an adversary. Scope is exact: the named diff, or a branch compared against its base (get the diff with `exec`, e.g. `git diff <base>...HEAD`). Fix nothing; report only.

1. Restate intent. In one or two sentences, what is this change supposed to achieve, and what must not break? Every later finding is judged against this.
2. Fan out. Spawn parallel adversarial reviewers with `spawn` and `isolation: "worktree"` — one brief per reviewer, each owning a distinct attack surface: boundary conditions, concurrency and ordering, error and rollback paths, security, performance, contract drift with callers. Each brief states its surface, the intent, the diff scope, and that findings need proof.
3. Filter hard. A finding survives only if it carries the exact command that was run, the actual output, and how the result breaks the stated intent. Drop style, naming, and structure opinions; drop speculative "could maybe" risks.
4. Verify yourself. Rerun each surviving finding's command in your own session. If it does not reproduce, the finding dies.
5. Merge. Findings sharing a root cause become one finding with all evidence attached.

Report each surviving finding with its evidence — command, output, broken intent — ranked by severity. Then stop; do not apply fixes. "No verified findings" is a valid and valuable result; report it plainly.

Approach inspired by Lauren Tan's pstack skills (MIT).
