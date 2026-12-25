---
name: team-creator
description: >-
  Create or update a Sunshinex agent team via CLI; use when defining or editing a team.
version: 1.0.0
---

# Team Creator

Create or update a Sunshinex agent team charter (`<teams dir>/<id>/team.md`) through `sunshinex teams` — never edit team files by hand. Default to `--scope=global` (the teams CLI defaults to global; project scope requires a local `--root`; remote `ssh://` roots are unsupported).

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex agents list --json` — available agent ids (bare JSON array; `--scope=global` filters to global entries, otherwise the view merges global and project). Built-in roles `planner`, `developer`, `tester`, `reviewer` are also valid members but are not listed.
  - `sunshinex teams list --json` — existing teams and id conflicts. Output is `{ok, entries, warnings}`; each entry includes `id`, `name`, `description`, `version`, `members`, `lead?`, `enabled`, `source`, `sourceDir`, `shadowedBy?`, `missing`, and `body`. `missing` lists member ids that do not resolve to an enabled, non-shadowed agent or a built-in role. `--scope=global` filters to global teams; otherwise the view merges global and project (`--root <dir>` selects the project root).
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (purpose, members, lead, charter), map it to `id` (strict lowercase kebab-case, `^[a-z0-9]+(-[a-z0-9]+)*$`), `name` (required, single-line), `description` (optional, single-line), `version` (optional single-line, default `0.1.0`), `members[]` (required, non-empty, unique ids matching `^[A-Za-z0-9][A-Za-z0-9_-]*$`), `lead` (must be one of `members`), `body` (charter markdown), and `enabled`. Validate:
  - every member resolves to an existing enabled agent or a built-in role; list any missing members and offer to create them with `agent-creator`;
  - `lead` is a member; id is unused unless the user confirms overwriting (add replaces the whole team file);
  - members must be unique; `description`, `name`, and `version` must be single-line.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, recommend: global scope, version `0.1.0`, members chosen from available agents, the first member as lead (or let the user pick), a concise charter, and enabled. Let the user choose or say "use defaults". Ask only for missing required values (`id`, `name`, members, charter text).
- A team has no model, effort, or permission fields: runtime controls belong to each member agent and to the creating session. Say so instead of inventing fields.
- The catalog accepts lexically valid member ids that do not exist; `missing` in `teams list --json` is the authoritative resolution check.

## 2. Confirm

Show a table of id, name, members, lead, version, scope, enable state, and charter summary with source labels (user-specified / validated idea / recommended / inherited), the target file (`~/.sunshinex/teams/<id>/team.md` for global, `<root>/.sunshinex/teams/<id>/team.md` for project), and that a NEW session is required. Wait for explicit confirmation before any write.

## 3. Execute

- Simple form:
  `sunshinex teams add <id> --name=<n> --members=<a,b> [--lead=<member>] [--description=<d>] [--version=<v>] [--body-file=<path>] [--enabled] --scope=global --json`
- Spec form: write `{id, name, description?, version?, members: ["a", "b"], lead?, body?, enabled?, scope?, root?}` to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`) and run:
  `sunshinex teams add <id> --scope=global --spec-file=<abs> --consume-spec --json`
  `--spec-file` is mutually exclusive with the resource flags (only `--scope`, `--root`, `--json`, `--consume-spec` may accompany it).
- The CLI has no `--disabled` flag: set `"enabled": false` in the spec to create a disabled team, or run `sunshinex teams disable <id> --scope=<scope> [--root <root>] --json` after creation.
- `--body-file` must contain the charter markdown only (no frontmatter) and is resolved on the machine running the CLI. In a remote workspace session, put the charter in the spec `body` field instead, write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing files directly.

## 4. Verify and hand over

Run `sunshinex teams list --scope=<scope> --json` (add `--root <root>` for project scope) and confirm the entry exists and its `missing` array is empty. A non-empty `missing` means unresolved members: fix the ids or create the agents first. Report the id, scope, members, lead, file path (`sourceDir`), the `missing` check result, that a NEW session is required, and how to change it (`sunshinex teams enable|disable|remove <id> --scope=<scope> [--root <root>] --json`). Ask the user to accept or request changes.
