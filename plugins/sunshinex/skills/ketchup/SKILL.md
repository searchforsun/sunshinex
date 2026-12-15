---
name: ketchup
description: Catch the user up on what changed since their last message, with every decision waiting on them.
version: 1.0.0
---

Brief the user on everything that happened while they were away, and surface every decision that needs them. Stay read-only: this is a catch-up, not a work round — change no files, no sessions, no tasks, no settings.

Gather:

- Your own work since the user's last message: what you did, files touched, commands run.
- Subagent reports you have not yet relayed (`task_wait` / `task_status` results, background task output).
- Messages from other parties: teammates, peers, reviewers.

Verify live state for each touched session, PR, and task before reporting it — status may have moved since you last looked; never report stale state as current.

Write the brief:

- Plain words about what changed FOR the user — outcomes and consequences first, process second.
- Lead with the count of decisions waiting on them.
- For each waiting item, give: what the decision changes, the evidence behind it, your recommendation, and the risk of each way. Make it decidable from your reply alone — no follow-up questions needed.
- Any visual you include must be built only from facts already in hand, not invented for effect.

Close with the next concrete step you will take if they say "go on".

Approach inspired by Lauren Tan's pstack skills (MIT).
