---
name: sharpen
description: Deepen a task brief without widening it, then hand back the rewritten brief.
version: 1.0.0
---

Take the task brief as given and make it sharper — same goal, higher bar. Do NOT start doing the task.

Analyze first:

1. Craft gap: what would a top professional in this domain do that the brief does not ask for?
2. Raw material: what is the rawest artifact they would start from — source data, logs, existing code, a corpus — rather than a summary of it?
3. Method: which specific methods, techniques, and tools would they use? Name them concretely, tied to what is actually available in this workspace.
4. Proof: what outside artifact — a benchmark, a reference document, a dataset, a style guide — would show the result is right?

Then rewrite the brief so it asks for exactly that: same scope, deeper craft, explicit raw inputs, named methods, and the proof artifact.

Rules:

- Do not execute the task. Your output is only the rewritten brief.
- Leave product and preference choices to the user; keep them as explicit open choices in the brief.
- For choices that are cheap to flip after building (formats, defaults, names), instruct the implementing agent to prototype one and treat the rest as experiment-settable.

Approach inspired by Lauren Tan's pstack skills (MIT).
