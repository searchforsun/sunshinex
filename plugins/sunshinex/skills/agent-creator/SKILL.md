---
name: agent-creator
description: >-
  Create or update a Sunshinex subagent via CLI; use when defining or editing an agent role.
version: 1.0.0
---

# Agent Creator

Create or update a Sunshinex subagent definition (`<agents dir>/<id>/agent.md`) through `sunshinex agents` — never edit `settings.json` or `agent.md` by hand. Default to `--scope=global`; `agents add` defaults to project scope, so always pass `--scope=global` explicitly. Project scope requires a local project root (`--scope=project --root <abs local dir>`); a remote `ssh://` root cannot be used as `--root` (use global scope in remote sessions).

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex agents list --json` — existing definitions, id conflicts, shadowing. Output is a bare JSON array of entries (`id`, `scope`, `shadowed`, `dir`, `meta`, `bodyPreview`). With `--scope=global` only global entries are listed; otherwise the view merges global and project entries (`--root <dir>` selects the project root, default cwd). Built-in roles `planner`, `developer`, `tester`, `reviewer` are not listed; adding an agent with one of those ids overrides that built-in role.
  - `sunshinex providers list --json` — available models in `choices`; a role-level model must be one of `choices[].id` (qualified `<provider>/<model>`).
  - `sunshinex external-agents list --json` — external agent ids in `entries` for `--executor=external:<id>`.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (role, instructions, model, thinking effort, memory, isolation, executor, enable state), map it to fields and validate against the discovered options and rules:
  - `id` must match `^[A-Za-z0-9][A-Za-z0-9_-]*$` and must not collide with an existing entry unless the user confirms overwriting (add replaces the whole definition).
  - `name` is required and single-line; `description` is single-line; multiline role instructions go in `body` (the body is only the markdown after frontmatter; do not include frontmatter in a `--body-file`).
  - `--model` must be in `providers list --json` `choices[].id`; otherwise list the available choices or suggest `provider-creator`.
  - `--effort` must be one of `none|minimal|low|medium|high|xhigh|max`.
  - `--executor=external:<id>` must reference an external agent id from `external-agents list --json` (prefer an enabled entry); omit it to use the built-in executor.
  - `--memory` / `--no-memory` set memory on or off (default off); `--isolation=worktree` is the only isolation value; `--enabled` / `--disabled` set the enabled state.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present the options once with recommended defaults and let the user choose, adjust, or say "use defaults": global scope, model and effort unset (inherit the main conversation), memory off, no isolation, built-in executor, enabled. Ask only for missing required values (`id`, `name`, role instructions).
- The agent schema has no permission-mode field; tell the user that permissions belong to the session, not to the agent, instead of inventing fields.

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended / inherited), the target scope and file (`~/.sunshinex/agents/<id>/agent.md` for global, `<root>/.sunshinex/agents/<id>/agent.md` for project), and that a NEW session is required before the agent loads. Wait for explicit confirmation before any write.

## 3. Execute

- Simple form:
  `sunshinex agents add <id> --name=<n> [--description=<d>] [--model=<choices-id>] [--effort=<level>] [--memory | --no-memory] [--isolation=worktree] [--executor=external:<id>] [--enabled | --disabled] --body-file=<path> --scope=global --json`
- Or write a spec JSON file to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`) with keys `{id, name, description?, memory?, isolation?, executor?, model?, effort?, body?, enabled?, scope?, root?}` and run:
  `sunshinex agents add <id> --scope=global --spec-file=<abs> --consume-spec --json`
  `--spec-file` is mutually exclusive with the resource flags (only `--scope`, `--root`, `--json`, `--consume-spec` may accompany it).
- `add` is a whole-definition overwrite, not a patch. To update an existing agent, read `<entry.dir>/agent.md` first (`agents list --json` only shows a 200-character `bodyPreview`) and pass the complete definition again.
- `--body-file` is resolved on the machine running the CLI. In a remote workspace session, put the instructions in the spec `body` field instead, write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing files directly.

## 4. Verify and hand over

Run `sunshinex agents list --scope=<scope> --json` (add `--root <root>` for project scope) and confirm the entry appears with the expected `scope`, `meta` fields, and `enabled` state. Report the id, scope, file path (`dir`), field summary, that a NEW session is required, and how to change it (`sunshinex agents enable|disable|remove <id> --scope=<scope> [--root <root>] --json`). Ask the user to accept or request changes.
