---
name: reframe
description: Name what the user is building with expert vocabulary, then rewrite their description with it.
version: 1.0.0
---

Give the user the expert vocabulary for what they are building, then rewrite their words with it. Do not execute the work; deliver vocabulary and a rewritten description.

Ground everything in their material first: read the files and the description they gave (`read`, `glob`, `grep`) before naming anything.

1. Disambiguate. If the description could name 2-3 different problems, list each one with the single term that names it and the distinguishing sign to look for in their material.
2. Vocabulary. Give 6-12 expert terms, ranked by impact on this project. For each: what it means, which part of their description it names, and what it lets them ask for that they could not ask for before.
3. Borrowed terms. Take 2-3 terms from a neighboring field where the pattern rhymes. For each, state where the analogy holds and where it breaks.
4. Rewrite. Rewrite their description using the new words. Keep their goal and constraints; upgrade the naming and framing, not the intent.

Rules:

- Verify any project or paper link before including it — check the reference in the repo or fetch it. Drop links you cannot verify; a wrong link is worse than no link.
- Use the user's language for what already has a name they use; introduce new terms only where they earn their place.

Approach inspired by Lauren Tan's pstack skills (MIT).
