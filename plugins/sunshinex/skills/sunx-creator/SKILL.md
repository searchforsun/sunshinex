---
name: sunx-creator
description: >-
  Create a Sunx session or group chat via CLI; use when starting Sunx sessions, groups, or charter templates.
version: 1.0.0
---

# Sunx Creator

Create Sunx orchestration sessions and group chats through `sunshinex sunx` (requires a running app daemon; if the command fails with `NO_DAEMON`, tell the user to open the desktop app or run `sunshinex serve`). Never write Sunx files or group files by hand. In a remote workspace session, stage specs with `write host:'local'` and run every `sunshinex` command with `exec host:'local'`.

A Sunx group is a chat room; assigning Sunx sessions to a group is what populates the group chat. `sunx groups create` alone creates an empty group, and an existing group can host multiple Sunx sessions. Creating a group and then creating a Sunx session with `--group=<that group>` produces the group chat with that session as a member.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex sunx groups list --json` -> `{ok, groups}`; each group has `id`, `name`, `file`, `isDefault`, `memberCount`, `lastMessageAt?`, `createdAt`, `updatedAt?`. The default group is flagged `isDefault: true` and can be addressed as `--group=default` (its id is `grp_default`).
  - `sunshinex projects list --json` -> `{ok, entries}` workspace rows (`root` local absolute path or `ssh://<hostId>/<path>` remote root, `kind`, `hostName?`, `name?`, `slug`). Use these roots for `--root`; `default` is the built-in default workspace.
  - `sunshinex sunx templates list --json` -> `{ok, entries, warnings?}`; each entry is `{id, name, description?, charter, source, shadowed}` where `charter` is the full template text. Use only unshadowed entries; the CLI lists global and built-in templates (project templates are not scanned by this command).
  - `sunshinex providers list --json` -> `{providers, choices}`; a model override must be one of `choices[].id` (qualified `<provider>/<model>`). `providers list` defaults to project scope; pass `--scope=global` for the global list when not validating against a project root. Treat raw output as secret (choices/providers may echo API keys) and never paste it into the conversation.
  - `sunshinex paths --json` -> `specDir` for spec staging and daemon info.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (name, group, workspace, charter, runtime settings), map it to fields and validate:
  - `name` (required): trimmed, 1..80 characters (the server trims and caps at 80); ask for it when missing.
  - `group`: `default` (default group), an existing group id or case-insensitive name, or a new group to create. The CLI resolves `default` directly, then exact id, then case-insensitive name; an unknown group returns `NOT_FOUND` with a hint to create it or list groups. A new group needs confirmation first; its name is trimmed, 1..60 characters, and unique case-insensitively (duplicate returns an error). Create it with `sunshinex sunx groups create "<name>" --json` -> `{ok, group}`.
  - `root`: `default` (built-in default workspace), a local project root from `projects list --json` (must exist as a directory; the server validates and rejects missing/non-directory roots), or a registered remote project root (`ssh://...` from `projects list --json`).
  - `charter` (optional): empty means the system charter only. You may seed it from an unshadowed template's `charter`; the user's edits win. Pass it as spec `charter` or via `--charter-file=<path>` (path on the CLI host; in a remote session put the text in the spec instead).
  - Optional runtime overrides (applied after the session is created through the session model/effort/mode endpoints; they are not create-body fields):
    - `model`: must be in `providers list` `choices[].id`; otherwise list the available choices or suggest `provider-creator`.
    - `effort`: one of the seven levels `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; the CLI validates it before creating anything.
    - `mode`: `read-only`, `acceptEdits`, or `full-access`; `plan` is not supported for Sunx and is rejected by the CLI. Choosing `full-access` requires an explicit second risk confirmation from the user in addition to the normal create confirmation: explain that the session can execute commands and modify files without approval prompts.
  - If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present the options once with recommended defaults and let the user choose, adjust, or say "use defaults": `group=default`, `root=default` (or a user-selected registered project), empty `charter` (system charter only), `model`/`effort` unset (inherit), and `mode` unset (inherit the session default); recommend `acceptEdits` as the explicit safe choice if the user wants the mode stated, and only recommend `full-access` when requested after the second confirmation. Ask for the missing required `name`.

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended / inherited): name, group (default / existing group id+name / new group name to create), workspace root (default / local root / remote `ssh://` root), charter summary (empty = system charter only; note the template id if seeded), and each runtime override (`model`, `effort`, `mode`). Explain that a new Sunx session will be created, that assigning it to the group creates/extends that group chat, and that the CLI does not open the session automatically. For `full-access`, ask for a second explicit risk confirmation. Wait for explicit confirmation before any write.

## 3. Execute

- Create a new group first when requested:
  `sunshinex sunx groups create "<name>" --json` -> `{ok, group}` (use `group.id` or the name for `--group`). Rename later with `sunshinex sunx groups rename <id> <name> --json`.
- Simple form:
  `sunshinex sunx create --name="<name>" [--root=<default|abs|ssh://...>] [--group=<id|name|default>] [--charter-file=<path>] [--model=<choices-id>] [--effort=<level>] [--mode=<read-only|acceptEdits|full-access>] --json`
- Spec form: get `specDir` from `sunshinex paths --json`, then write a JSON object with keys `{name, root?, group?, charter?, model?, effort?, mode?}` (every present value must be a string; unknown keys are rejected with `SPEC_INVALID`) to `<specDir>/<file>.json` (must be a direct `.json` child of `specDir`, regular file, filename `^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$`, max 1 MB) and run:
  `sunshinex sunx create --spec-file=<abs> [--consume-spec] --json`
  `--spec-file` cannot be combined with `--name`, `--root`, `--group`, `--charter-file`, `--model`, `--effort`, or `--mode`; `--consume-spec` deletes the spec after reading. In a remote workspace session, write the spec with `write host:'local'` to an absolute daemon-host path under `specDir` and run both commands with `exec host:'local'`.
- The create call resolves the group before creating the session (unknown group -> `NOT_FOUND`), creates the session, then applies the requested overrides in order model -> effort -> mode.
- Success output: `{ok, sessionId, model?, effort?, mode?}` (requested overrides are echoed). On `RUNTIME_OVERRIDE_FAILED`, the output is `{ok: false, code: "RUNTIME_OVERRIDE_FAILED", sessionId, step, error}` with exit code 1: the session was already created, and because overrides are applied sequentially in the order model -> effort -> mode and stop at the first failure, the failing `step` (`model`, `effort`, or `mode`) and all later steps did not apply. Report the created `sessionId`, the failing `step`, and `error` so the user can adjust the setting in the app's session controls or recreate; do not silently rerun `sunx create`, because it would create a second session.
- On `{ok: false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing files directly.

## 4. Verify and hand over

Run `sunshinex sunx list --json` -> `{ok, entries}` and confirm the new session exists. Rows carry `id` (the journal id), `title`, `groupId`, `updatedAt`, optional `root`, `archived`, and live-session markers (`status` while the session is in the daemon registry, `liveSessionId` while running, `awaiting` while a confirmation is pending). Match the new entry by `title` (the name) and `groupId`; `id` is the journal id and is not the `sessionId` returned by create. If a group was created, also run `sunshinex sunx groups list --json` and confirm the group and its member count. Report `sessionId`, name, group (new or existing, id and name), workspace root, applied runtime overrides, and the verification result; note that the sidebar refreshes through config-changed frames (`sessions` for the new session and `sunx-groups` for groups) so new sessions/groups are visible without restart, and that the CLI does not auto-open the session. Ask the user to accept or request changes.
