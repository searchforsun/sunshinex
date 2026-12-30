---
name: plugin-creator
description: >-
  Guide the user through building, validating, installing and enabling a Sunshinex plugin (MCP tools plus optional skills) with plain-language choices, risk explanation and verification.
version: 1.1.0
---

# Plugin Creator

Create or update a Sunshinex plugin: an installable package with a manifest, an MCP server that adds tools, optional bundled skills, and optional settings. Work through the CLI silently; the user only sees plain-language choices, a risk explanation and the result.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.plugins,common.field.name,common.field.version,common.field.description,mcp.tab.config,plugin.tab.tools,plugin.aria.toolToggles,common.action.enable,common.status.disabled,common.action.configure,common.action.test` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for the plugin, its tools, bundled skills and settings. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, manifest field names and error codes stay private. Generate the internal plugin id from the display name when the CLI needs one; show an id only when the user supplied it or explicitly asks for it. Never show internal tool ids; call tools by their readable names.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- Explain safety in plain language instead of internal class names:
  - Tools that change things ask for confirmation in Accept edits, are blocked in Read-only, and run without prompting in Full access.
  - Tools that read sensitive data follow the normal approval flow: ask in Accept edits (with an always-allow choice), blocked in Read-only, auto-approved in Full access.
  - Read-only observation tools are allowed in every permission mode.
  - Undeclared tools fall back to the normal MCP approval flow.
  Plugins run arbitrary code: explain what the plugin does, which tools it adds, and that enabling it trusts its code.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex plugins list --json` - existing plugins, display names and name conflicts. Present existing plugins by display name.
  - `sunshinex skills list --json` - existing skill names for context or reuse.
  - `sunshinex paths --json` - locate where drafts are staged and where installed plugins live.
  - `sunshinex teams list --json` or `sunshinex mcp list --json` only if the user asks to reuse existing teams or MCP server settings; show them by name.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described the plugin (what it should do, tools, bundled skills, settings, enabled state), map it to those options and validate:
  - A plugin needs a display Name, a Version (recommend 0.1.0), a one-line Description, and at least one tool-producing MCP server with a command. The internal id is derived from the Name; avoid reserved built-in ids and existing plugin ids unless the user confirms replacing. The id is asked for only when the user brought it up.
  - Each server has a readable server name and a command; in this version it runs as a local stdio process (working directory defaults to the plugin's own folder). Tools are declared in the server and referenced by their short names for safety rules and toggles.
  - Safety expectations: put side-effecting tools in the "asks for confirmation" group, sensitive reads in the normal-approval group, and pure reads in the always-allowed group. Explain the effect in plain language and never silently classify a side-effecting tool as read-only.
  - Settings fields (optional): each has a key, a label/description, type, optional choices, and whether multiple values are allowed.
  - Bundled skills (optional): skill folders inside the plugin, each shown by its skill name and description. Enable state defaults to off; enabling still needs the user's confirmation.
  - A plugin has no model, reasoning-effort or conversation-permission settings; do not invent any.
  - If an idea is invalid (missing name, reserved/duplicate id, missing server command, malformed safety rules, bad settings shape), explain the problem plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the recommended defaults and let them choose, adjust, or accept the recommendations: Version 0.1.0, one local MCP server, conservative safety (side-effecting tools ask first), enabled off until the user confirms, optional settings and bundled skills. Ask only for the missing essentials: what the plugin should do, the server command, and the tool names.
- If the workspace is remote, confirm with the user that the plugin is created and installed on the computer running the app; write drafts with `write host:'local'` to the staging area on that computer and run every `sunshinex` command with `exec host:'local'`.

## Modifying an existing plugin

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the plugin by display name in `sunshinex plugins list --json` and map it to its internal id yourself; reserved built-in ids cannot be used.
- Editable: plugin name, version, description, MCP server command/args/env, tools and safety classes, config schema, bundled skills, default enabled state; configuration values are changed in Plugins settings.
- Fixed: the internal plugin id and its installed directory name; the packaged tool ids keep the server names unless you rebuild and reinstall.
- Underlying support: rebuild the draft and run `sunshinex plugins validate` then `sunshinex plugins install <dir> --as <id> --force`; `plugins enable|disable` toggle it; config values are edited in Plugins settings.
- Flow: show current manifest summary, tools, skills and enabled state first; explain recommended change and code-execution risk; confirm before/after; rebuild, validate and install; verify; report the result.

## 2. Confirm before writing

Show one short confirmation list using the localized labels: plugin Name, Version, Description, what Tools it adds and how each behaves (asks first, reads with approval, or read-only), Config fields, bundled skills by name, Enable state, and any existing plugin it would replace. Mark nothing as user-specified/validated/recommended; just present the concrete values in plain language. Explain the code-execution risk and how the tools are gated by the current permission mode. Say that Plugins settings updates immediately and that the new tools and skills take effect from the next message in this conversation as well as in new conversations, with no restart needed. Wait for explicit user confirmation before creating the draft or running any install/enable command.

## 3. Build and install (internal)

1. Create the draft folder under `specDir` from `sunshinex paths --json` (name it `plugin-draft-<id>`) using `write` (remote session: `write host:'local'` with the daemon-host path): `plugin.json`, the standalone MCP server file, optional `skills/<skill-id>/SKILL.md` (declare `"skills": ["skills"]` in the manifest when bundling skills), and optional `README.md` with usage and safety rationale. The draft folder is only a staging area; the loader ignores it until install.
   - Manifest rules: strict JSON (no comments or trailing commas) with `manifestVersion: 1`, `id`, `name`, `version`, `description`; `mcpServers` keys are server names and each requires `command` (transport is stdio in manifest v1; `cwd: "."` is the plugin root); `safety` declares short tool names in `act` (side-effecting), `confirm` (sensitive reads) and `observe` (read-only); `skills` lists skill folders relative to the plugin root; `configSchema` maps keys to `{type, description?, options?, multi?}`; `defaultEnabled` sets the initial state when no user override exists. Undeclared tools fall back to normal MCP approval; a malformed safety shape skips that server's contribution.
   - The internal id must match `^[a-z0-9]+(-[a-z0-9]+)*$`, must not be a reserved built-in id, and becomes the installed folder name. `--as <id>` must match the manifest id.
2. Run `sunshinex plugins validate <draft-dir> --json` and check that it reports success with no errors; fix all errors before continuing. (A temporary directory-name mismatch warning for the draft folder disappears once installed.)
3. Run `sunshinex plugins install <draft-dir> --as <id> --json` to validate and copy the package into the app's plugin folder. Use `--force` only after the user explicitly confirmed replacing an existing plugin.
4. Run `sunshinex plugins enable <id> --scope=global --json` to enable it. Use project scope only when the user explicitly asked for project scope in a local project session.
5. Remote session: prefix every `sunshinex` command with `exec host:'local'`. On failures, read the cause internally, fix it, and retry; never paste raw errors or bypass the CLI by editing settings or plugin folders by hand.

## 4. Verify and hand over

- Run `sunshinex plugins list --json` internally and confirm the plugin appears with the expected Version and Enable state. If it bundles skills, run `sunshinex skills list --json` and confirm the skill names are present.
- Tell the user in plain language: plugin display name, Version, what it does, Tools by readable name with their permission behavior, bundled skill names, Config fields, and that it is enabled. Say that Plugins settings refreshes automatically and that the new tools and skills take effect from the next message in this conversation as well as in new conversations, with no restart needed. If the user asked for the id, include it; otherwise do not show ids, install paths or internal tool ids.
- Explain how to change it later: ask in chat or use the localized Plugins settings page (Configure, enable/disable, or remove/uninstall). Ask the user to accept the result or request changes.

## Related creator skills

- mcp-creator - configure a standalone MCP server without packaging a plugin.
- skill-creator - author a skill you want to bundle inside the plugin's skills folder.
