---
name: global-rules-creator
description: >-
  Edit global AGENTS.md rules via CLI with a reviewed merge; use when adding or refining user-wide conventions.
version: 1.0.0
---

# Global Rules Creator

Add or refine the user's global `AGENTS.md` through `sunshinex rules` — never write the file by hand from this workflow. The file is `<globalAgents dir>/AGENTS.md`: the `globalAgents` semantic key (`SUNSHINEX_GLOBAL_AGENTS`) overrides the directory and defaults to the Sunshinex user config directory, so the default file is `~/.sunshinex/AGENTS.md`. `rules get --json` is the authoritative source for the actual path. The global file is user-level state outside the project workspace and applies to every project; keep rules concise and durable.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex rules get --json` — output is `{ok, path, exists, content}`. When the file is missing, `exists` is false and `content` is `""`. Read the full current content; never overwrite without reading it first.
  - `sunshinex settings get globalAgents` — shows the effective directory and its source (default / env / project / global) when the user asks where rules live.
  - `sunshinex paths --json` — get `specDir` (where spec files are staged).
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (rules to add, remove, or reword), draft the exact new or changed lines, preserve all unrelated content, and validate:
  - the result is a merge, not a blind overwrite: keep existing sections intact unless the user explicitly asks to remove or reword them;
  - surface existing rules that conflict with or are superseded by the new idea instead of silently deleting them;
  - `content` is a plain string and should be valid Markdown. There are no model, permission, or scope fields; this file is global only.
  If an idea is invalid or conflicts, explain why and offer alternatives; do not silently substitute.
- If the user gave no idea, suggest a short section (for example `## Preferences`, `## Coding conventions`, or `## Review expectations`) and ask what conventions to codify; recommend short, testable rules over long essays. When the user wants project-only conventions, point out that the project `AGENTS.md` belongs to the project workspace and not to this global-rules workflow.

## 2. Confirm

Show the target path from `rules get --json`, a diff or before/after summary of the exact addition or edit (do not dump unrelated content or secrets), and source labels (user-specified / validated idea / recommended). Explain effect timing: changes apply at the next context snapshot or new session; a running session detects the change at its next task/instruction line and appends a drift notice at the chain tail (the frozen prefix is not rewritten). Mention the custom path when `globalAgents` overrides the directory. Wait for explicit confirmation before any write.

## 3. Execute

- Write the full resulting text (existing content plus changes) to `<specDir>/<file>.json` as `{"content": "..."}` (get `specDir` from `sunshinex paths --json`; the spec file must be a direct `.json` child of `specDir`) and run:
  `sunshinex rules set --spec-file=<abs> --consume-spec --json`
- Alternative plain-file form (a file path on the CLI host): `sunshinex rules set --file=<path> --json`. Exactly one of `--file` or `--spec-file` is required; combining them returns `INVALID_ARG`. `--consume-spec` deletes the spec after reading.
- Use the CLI rather than file tools: it resolves the `globalAgents` path and writes the file atomically; with a custom `globalAgents` directory the target can lie outside the default `~/.sunshinex` tree.
- Remote workspace: write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'` (the global file lives on the daemon host, outside the remote workspace).
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing the global `AGENTS.md` directly.

## 4. Verify and hand over

Run `sunshinex rules get --json` and confirm `content` matches the intended result and `path` is the expected file. Report the path, what changed, the effect timing (next context snapshot or new session; a running session gets a tail drift notice at the next task line), and how to revise it (run this workflow again). Ask the user to accept or request changes.
