---
name: mcp-creator
description: >-
  Guide the user through adding or updating an MCP server with plain-language choices, trust confirmation, project approval and a connection probe.
version: 1.1.0
---

# MCP Creator

Add or update an MCP server (a local command or web service that gives Sunshinex extra tools). Work through the CLI silently; the user only sees plain-language choices, a trust explanation and the result.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=mcp.pane.title,mcp.modal.add,common.field.name,mcp.field.transport,common.field.command,agent.external.field.args,mcp.field.envKeyValue,mcp.field.headerKeys,plugin.aria.toolToggles,agent.external.field.approval,approval.action.approve,approval.action.deny,approval.status.pendingApproval,common.action.enable,common.status.disabled,agent.scope.global,agent.scope.project,common.action.test,mcp.probe.connected` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for servers, tools and settings. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Show a server's existing name when the user picks or edits one.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- Never echo secrets (API keys, tokens, header values, environment values). Show only that a credential is configured, or list environment/header names without values.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex mcp list --json --redact` - existing servers and approval state. Always pass `--redact`; never request or paste unredacted values. Present existing servers by name and connection status.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described the server (name, local command or web address, arguments, environment variables, headers, tools to switch off, enabled), map it to the server's options and validate:
  - A server needs a Name and either a local Command (with optional Args) or a URL (with optional request headers). Local command needs a non-empty command; web address needs a valid URL.
  - Environment variables and request headers are key/value lists; never show their secret values back to the user. Tools can be switched off individually by tool name.
  - Enable is on by default; a server has no model, reasoning-effort or permission setting of its own. Do not invent such fields.
  - If the user names an existing server, ask whether to replace it (adding replaces the whole server entry).
  - If an idea is invalid (for example only a URL with a local command mode, or only a command with a web address mode), explain the conflict plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the two ways to connect once with examples and let them choose, adjust, or accept recommendations: a local command (for example a package runner such as `npx -y <package>`) or a web address; enabled on; no environment variables, headers or disabled tools unless the user provides them. Ask only for the missing essentials (Name, and the command or URL).
- If the user did not give a Name, derive a short readable name from the package or service and show it in the confirmation.

## Modifying an existing MCP server

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the server by name in `sunshinex mcp list --json --redact`; names are display names, and no id is separate.
- Editable: how it connects (command/args or URL/headers), environment variables, disabled tools, Enable; Project approval state is handled separately with Approve or Deny.
- Fixed: the server name (rename by adding a new server and removing the old one); scope (Global or Project) cannot be moved in place; stored secret values are never readable again, so preserve unchanged credentials internally without echoing them.
- Underlying support: `sunshinex mcp add <name> --spec-file=<abs> --consume-spec --json` replaces the whole server entry; enable/disable/remove/test/approve/deny are supported.
- Flow: show current settings with secret values hidden; explain recommended change; confirm before/after; apply; re-test; report the result and approval state.

## 2. Confirm before creating

Show one short confirmation list using the localized labels:
- Name, where it applies (Global for all projects, or Project), how it connects (the local Command with its Args, or the web address), environment variable and request-header names (values hidden), switched-off tools, Enable, and Test readiness.
- For Project scope, say that the server must be approved before it can be used and ask about approval separately; never claim it is active before approval.
- Explain in plain words that a server runs a local command or contacts a web address and adds tools the assistant can call, so the user is trusting that server.
- Say that it appears immediately in MCP servers settings and takes effect from the next message in this conversation (the assistant's tool list refreshes and a short update notice appears when tools are added or removed) as well as in new conversations; no restart is needed. Do not show ids, paths, source labels, or raw command output. Wait for explicit confirmation before writing anything; for Project scope ask for a separate approval choice (Approve or Deny).

## 3. Create or update (internal)

- Default to global scope (`--scope=global`; `mcp add` defaults to project scope, so always pass it explicitly). Project scope requires a local workspace project root (`--scope=project --root <local dir>`); remote `ssh://` roots are not supported, so use global scope in remote sessions.
- Simple local-command form:
  `sunshinex mcp add <name> --command=<cmd> [--arg=<a>]... [--env=K=V]... [--disabled-tool=<tool>]... --scope=global --json`
- Simple web-address form:
  `sunshinex mcp add <name> --url=<url> [--transport=http|sse] [--header="K: value"]... [--disabled-tool=<tool>]... --scope=global --json`
  `--arg` and `--env` belong to the local-command form; `--transport` and `--header` belong to the web-address form; `--disabled-tool` works with either.
- Preferred spec form for complex or secret settings: write `{name, scope?, root?, server: {transport?, command?, args?, env?, url?, headers?, enabled?, disabledTools?}}` to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) and run:
  `sunshinex mcp add <name> --scope=global --spec-file=<abs> --consume-spec --json`
  Unknown fields are rejected; `--spec-file` cannot be combined with the resource flags. Prefer the spec file whenever secrets are involved.
- Project scope: after adding, and only after the user chose approval, run `sunshinex mcp approve <name> --scope=project --root <root> --json`. `approve` and `deny` are project-only operations; a denial keeps the server from loading. Global servers need no approval.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never edit `mcp.json` by hand.

## 4. Verify and hand over

- Run `sunshinex mcp test <name> --json` (add `--scope=project --root <root>` for a project server, or `--scope=global` for a global one). In JSON mode the probe result can be a diagnostic failure while the command exits 0, so check `ok` internally.
- If the server works, tell the user its name, how it connects in one line, the available tool names, and that MCP servers settings updates immediately and the tools are available from the next message in this conversation and in new conversations. If the probe fails, translate the failure into plain language and suggest concrete fixes; never claim success or paste the raw error.
- For Project scope, run `sunshinex mcp list --json --redact` and confirm the approval state; tell the user whether it is approved, waiting for approval, or denied. Do not report raw fields, paths, ids or command output.
- Explain how to change it later: ask in chat or use the localized MCP servers settings page (enable, disable, approve/deny, or remove). Ask the user to accept the result or request changes.

## Related creator skills

- plugin-creator - package an MCP server together with skills, tools and configuration as an installable plugin.
- agent-creator - define an agent role that will use the new tools in conversations.
