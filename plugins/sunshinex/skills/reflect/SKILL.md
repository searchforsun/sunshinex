---
name: reflect
description: >-
  Ledger audit on demand: mine the run ledger, tool-usage buckets and transcript for slot rewrite suggestions, skill-distillation candidates and tool-description fixes; write overrides only after user confirmation.
version: 1.0.0
---

Audit this project's agent evidence and turn it into concrete maintenance proposals. You are auditing, not coding: change nothing until the user confirms each write.

1. Gather evidence. Read the project data dir paths from the entity data containers line in your context (the `projects` root): the `runs/` ledger (`<data>/runs/*.jsonl`), the tool usage stats file, and the current session transcript if useful. Skim for: repeated near-identical commands, task-override patterns, rules the user restated more than once, and tool calls that errored on the same parameter twice.
2. Mine three buckets.
   - Slot rewrites: if `compaction.md` / `memory-extraction.md` or other prompt-slot overrides (or their absence) keep producing output the user corrects, draft a concrete `mode: append` addition that would have prevented the correction.
   - Skill candidates: a repeated multi-step procedure (≥3 occurrences with the same shape) is a learned-skill candidate — draft its SKILL.md skeleton (frontmatter name/description/version + steps).
   - Tool-description fixes: a tool whose description repeatedly misleads the model goes on a report list (tool descriptions live in product code — propose the one-line change, do not edit code).
3. Propose, ranked by impact, one item per line: what to write, where it lands (`~/.sunshinex/prompts/<slot>.md`, `<project>/.sunshinex/prompts/<slot>.md`, or the skills dir), and the evidence that motivated it.
4. Write only after explicit user confirmation, one confirmed item at a time: prompt overrides via the prompt-slot override files (whitelisted), skill candidates via the skills dir. Keep every addition an append (or a new file) — never rewrite an existing override wholesale.

Close with the items you wrote (path per item) and the ones still awaiting confirmation. "No proposals worth making" is a valid result; report it plainly.

Approach inspired by Lauren Tan's pstack skills (MIT).
