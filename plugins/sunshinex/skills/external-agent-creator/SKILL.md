---
name: external-agent-creator
description: >-
  Guide the user through configuring and probing an external coding agent (a preset or a custom command) with plain-language choices and verification.
version: 1.3.0
---

# External Agent Creator

Configure an external coding agent that is already available as a command-line tool on this computer, so Sunshinex can hand tasks to it. Entries are global; never edit `settings.json` by hand.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.external-agents,agent.field.presetAgents,common.field.name,common.field.description,common.field.command,agent.external.field.args,agent.external.field.env,agent.external.field.envKey,agent.external.field.envValue,agent.external.field.approval,approval.action.ask,approval.action.deny,approval.action.allow,common.action.enable,common.status.disabled,common.action.testConnection,agent.external.status.notProbed,common.field.model,common.field.mode,mcp.tab.config` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for external agents and presets. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Generate an id from the display name when the CLI needs one; show an id only when the user supplied it or explicitly asks for it.
- Never echo environment values or secrets. List only variable names and show that a value is set (hidden).
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- Present the preset list by preset names (for example Codex, Claude Code, OpenCode and the other available presets) plus a Custom option; keep preset keys, dialects and transport names internal unless the user explicitly asks for them.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex external-agents list --json` - existing entries (`entries`) and available presets (`presets` with display names and commands). Show existing entries by their display name when the user picks one to edit, and show presets by their names.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want (preset or custom command, name, description, arguments, environment variables, sign-in hint, permission handling, enabled), map it to the entry and validate:
  - Pick either an available preset or a Custom entry. A custom entry needs a non-empty Command. Do not invent command names, flags or model options.
  - Session defaults (ACP transport only): an entry can carry a default Model and Mode plus Config key/value pairs for the session's advertised config options. Use the dedicated Model and Mode fields for those; reasoning effort and other tool-specific settings belong to the external tool itself — pass flags or environment variables the tool documents as args/env (verify with its own help output or ask the user). Never invent flags. CLI flags exist for Model and Mode; Config key/value pairs are only editable through the spec file's `config` object.
  - Approval controls how permission requests from the external tool are handled: Ask (show the request to the user), Deny (always refuse), or Allow (approve automatically). It is not the Sunshinex conversation permission mode and does nothing for tools that do not ask for permissions.
  - Environment values may reference an existing environment variable; prefer that for secrets. If the variable is not defined, tell the user which variable to define and retry. Never echo secret values.
  - Arguments are passed to the command; a custom command needs no placeholders unless the user wants them. Probe arguments default to asking the tool for its version.
  - If an idea is invalid (unknown preset, empty custom command, unknown setting value), explain the conflict plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the available presets and a Custom option with recommended defaults: the preset matching the user's tool (or Custom when none fits), permission handling Ask, enabled, no environment variables unless provided. Ask only for the missing essentials (which tool or command, and a display name if they want a custom label).
- Generate the internal id from the preset or display name in lowercase words separated by hyphens. If an existing entry has the same name, ask whether to update that entry; keep a user-supplied id when the user gave one.

## Modifying an existing external agent

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the entry by display name in `sunshinex external-agents list --json` and map it to its internal id yourself.
- Editable: Name, Description, Preset or custom Command, Args, Env, Dialect, Approval, Login hint, Probe args, Session default Model and Mode, Config (ACP only), Enable.
- Fixed: the internal id; entries are global only (no project scope).
- Underlying support: `sunshinex external-agents update <id>` patches only the provided fields; enable/disable/remove/test are supported.
- Flow: show current configuration with env values hidden; give recommended change; evaluate custom command/flags impact; confirm before/after; apply; re-test; report the result.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: Name, Description, how it is configured (the preset name or a Custom command with its arguments), environment variable names (values hidden), how permission requests are handled (Ask, Deny, or Allow), any sign-in hint provided, and Enable. Do not show ids, dialects, transport names, paths, source labels or raw output. Mention in plain language that dispatching this entry launches a local program, so the user is trusting that program. Say that it appears immediately in External agents settings and can be dispatched from the next message in this conversation as well as in new conversations; no restart is needed. Wait for explicit confirmation before writing anything.

## 3. Create or update (internal)

- Preset form:
  `sunshinex external-agents add <id> --preset=<preset-key> --json`
- Custom form:
  `sunshinex external-agents add <id> --command=<cmd> [--name=<n>] [--description=<d>] [--arg=<a>]... [--env=K=V]... [--dialect=text|claude-stream-json|codex-jsonl|acp] [--approval=ask|deny|allow] [--model=<m>] [--mode=<mode>] [--login-hint=<h>] [--probe-arg=<a>]... --json`
  (`--arg` supplies args values; `--env` supplies environment variables.)
- Preferred spec form for structured args/env/config: write `{id, preset?, name?, description?, command?, args?, env?, dialect?, approval?, loginHint?, probeArgs?, model?, mode?, config?}` (Model/Mode/Config apply to ACP entries) to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) and run:
  `sunshinex external-agents add <id> --spec-file=<abs> --consume-spec --json`
  Unknown fields are rejected; `--spec-file` cannot be combined with the resource flags.
- Adding or updating an existing entry patches only the fields you provide; switching presets without an explicit dialect uses the new preset's dialect.
- New entries are enabled by default. To turn one off, use `sunshinex external-agents disable <id> --json`.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Write-time validation covers the whole list, so an unrelated entry with an undefined environment variable reference may need that variable defined first; explain this in plain language if it blocks the save.

### Initialization and probe timeouts

- Entries carrying a `registry` field (installed from the ACP Registry) initialize on their first test: initialization means downloading/warming the package plus the first handshake, and the test command in the next step IS the initializer - always run it after applying, nothing extra is needed. Binary-form registry entries were installed with the executable already extracted to an absolute command path; the test still verifies that it starts.
- npx-form registry entries download their package on the first test, so the first run may take a while; later runs reuse the cache.
- Probe timeout defaults to 15 seconds (override the default with the `SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS` environment variable). If a first test times out while the external tool is downloading or cold-starting, rerun the test with `--timeout-ms=<ms>` (for example `--timeout-ms=120000`) before treating it as a failure; later runs are warm.
- If the test fails, report the result together with the entry's login hint: a missing login is the most common first-run state, not an installation error.

## 4. Verify and hand over

- Run `sunshinex external-agents test <id> --json` and `sunshinex external-agents list --json` internally. If a first run times out while downloading or cold-starting, retry once with `--timeout-ms=<ms>` (see above) before reporting failure.
- Translate the probe result into plain language: ready with its version when it can start; not installed when the command is missing (share the sign-in/installation hint if the entry provides one); could not start or respond when installed but failing; or failed for another reason. Never paste raw status values, error codes or technical details; describe what to check next instead.
- Confirm the entry appears in the list with Enabled on. Tell the user its display name, configuration summary, test result, that External agents settings updates immediately, and that it can be dispatched from the next message in this conversation and in new conversations.
- Explain how to change it later: ask in chat or use the localized External agents settings page (edit, enable/disable, or remove). Ask the user to accept the result or request changes.

## Related creator skills

- agent-creator - choose this external agent as an Executor for a subagent role.
- team-creator - include a role that routes work to this external agent in a team.
