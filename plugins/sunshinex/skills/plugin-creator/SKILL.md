---
name: plugin-creator
description: >-
  Create, validate, install, and enable a Sunshinex plugin via CLI; use when building or fixing a plugin.
version: 1.0.0
---

# Plugin Creator

Build a Sunshinex plugin as a directory package (a `plugin.json` manifest, a stdio MCP server, optional skills), validate it, install it into `~/.sunshinex/plugins/<id>/`, and enable it for new sessions. Do not edit `settings.json` by hand or write into `~/.sunshinex/plugins/**` with `write` or `edit`; the install and enable CLI commands own that state.

Plugins run arbitrary code: explain the manifest, tools, safety classes (`act` / `confirm` / `observe`), and risks during confirmation.

## 1. Collect requirements (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex plugins list --json` — existing plugins and id conflicts.
  - `sunshinex skills list --json` — existing skills.
  - `sunshinex paths --json` — get `specDir` (where plugin drafts are staged) and `pluginsDir` (`~/.sunshinex/plugins`).
  - `sunshinex teams list --json` / `sunshinex mcp list --json` — only if the user asks to reuse or mirror existing teams or MCP servers.
- If the user already gave an idea (plugin id, tools, bundled skills, config fields, safety expectations), map it to manifest fields and validate it against the real options and rules:
  - `id` must match `^[a-z0-9]+(-[a-z0-9]+)*$`, must not be a reserved built-in id (`sunshinex`, `browser-use`, `computer-use`), and becomes the installed directory name (`~/.sunshinex/plugins/<id>/`).
  - Required manifest fields: `manifestVersion: 1`, `id`, `name`, `version`, `description`; `plugin.json` is strict JSON (no comments or trailing commas).
  - `mcpServers` keys are server names and prefix tool ids (`mcp__<server>__<tool>`). Each server requires `command`; `transport` supports only `stdio` in manifest v1; `cwd: "."` resolves to the plugin root.
  - `safety` declares tool short names in three classes; deny rules still apply first:
    - `act` (side-effecting actions): asks for confirmation in acceptEdits, is rejected in read-only, and is auto-authorized without prompting in full-access.
    - `confirm` (sensitive reads): follows generic MCP approval — asks in acceptEdits (with session "always allow"), is rejected in read-only, and is auto-approved in full-access.
    - `observe` (pure read-only observations): allowed in every permission mode.
  - Undeclared tools fall back to generic MCP approval, and a malformed `safety` shape skips the whole server contribution.
  - `skills` is an array of skill directories relative to the plugin root; `configSchema` maps config keys to `{type, description?, options?, multi?}`; `defaultEnabled` is the initial enabled state when settings has no override.
  - `--as <id>` on `plugins install`, when given, must equal the manifest `id`.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present recommended defaults and let the user choose, adjust, or say "use recommendations": a unique kebab-case id, `version: 0.1.0`, `manifestVersion: 1`, `defaultEnabled: false` (enabling still needs confirmation), one stdio server with `cwd: "."`, conservative safety declarations (put side-effecting tools in `act`), optional `configSchema`, and an optional `skills/` directory. Ask only for missing required values (id, name, version, description, server command and tool names). Plugins have no model, effort, or permission parameters; do not invent such fields.
- If the session workspace root is `ssh://`, confirm the target machine with the user. In a remote session, drafts and plugin state live on the daemon host: write drafts with `write host:'local'` to absolute daemon-host paths (under `specDir`), and run every `sunshinex` command with `exec host:'local'`.

## 2. Confirm before writing

Show a summary table: id, name, version, server command/args/env, tools, safety classes, config schema, skills, existing conflicts, and the risk that an enabled plugin executes code (`act` tools ask for confirmation in acceptEdits, are rejected in read-only, and run without prompting in full-access). Mark each value as user-specified, validated idea, or recommended. Wait for explicit user confirmation before any write; do not create the draft or run install/enable commands before that confirmation.

## 3. Execute

1. Create the draft at `<specDir>/plugin-draft-<id>/` using `write` (local session: absolute path from `sunshinex paths --json`; remote session: `write host:'local'` with an absolute daemon-host path): `plugin.json`, the stdio MCP server file (runnable standalone with Node's standard library or dependencies bundled into the plugin), optional `skills/<sid>/SKILL.md` (declare `"skills": ["skills"]` in `plugin.json` when bundling skills), optional `README.md` with usage and safety rationale. The draft directory is only a staging area: the plugin loader ignores it, and only `plugins validate` and `plugins install` read it explicitly. `plugins validate` reports an expected directory-name mismatch warning for `plugin-draft-<id>`; that warning disappears after install under `<id>`.
2. `sunshinex plugins validate <specDir>/plugin-draft-<id> --json` — check `ok: true` and empty `errors`; fix all errors before continuing. (Remote session: prefix with `exec host:'local'`.)
3. `sunshinex plugins install <specDir>/plugin-draft-<id> --as <id> --json` — validates the manifest and copies the package to `~/.sunshinex/plugins/<id>/`. Use `--force` only after explicit user confirmation when replacing an existing plugin. (Remote session: `exec host:'local'`.)
4. `sunshinex plugins enable <id> --scope=global --json` — enables the plugin by writing the settings record. (Remote session: `exec host:'local'`.)

Use `--scope=project --root <session root>` only when the user explicitly asks for project scope in a local project session.

## 4. Verify and hand over

Run `sunshinex plugins list --json` and confirm the plugin appears with the expected version and `enabled: true`, and that `warnings` is empty. If the plugin bundles skills, run `sunshinex skills list --json` and confirm the `<id>:<skill-id>` entries. Report the installed path (`targetDir` from `plugins install --json`; `plugins list --json` entries carry it as `dir`), tool ids (`mcp__<server>__<tool>`), skill ids, and that a NEW session is required before the tools and skills load. Tell the user how to disable or uninstall (`sunshinex plugins disable <id> --scope=global --json`, or `sunshinex skills remove <id>` to delete the installed plugin directory), and ask the user to accept or request changes.
