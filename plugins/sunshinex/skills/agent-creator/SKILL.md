---
name: agent-creator
description: >-
  Guide the user through creating or updating a subagent (role) in Sunshinex with plain-language choices, validation, confirmation and verification.
version: 1.1.0
---

# Agent Creator

Create or update a Sunshinex subagent (a reusable role with its own instructions, optional model, memory and executor). Work through the CLI silently; the user only sees plain-language choices and results.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.agents,common.field.name,common.field.description,agent.field.instructions,common.field.model,settings.key.reasoningEffort,settings.agent.crossSessionMemory,settings.agent.isolatedWorkspace,agent.field.executor,common.action.enable,agent.scope.global,agent.scope.project,common.status.default,agent.field.executorDefault,agent.executor.followMain,agent.field.presetAgents` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for everything the user sees or picks. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Generate an id from the display name when the CLI needs one; show an id only when the user supplied it or explicitly asks for it.
- Describe the result in user terms: what the agent will do and which choices can be changed. Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- Call a custom agent by its display name and the built-in roles by their names (Planner, Developer, Tester, Reviewer). An agent has no permission mode of its own; if asked, say permissions are chosen for each conversation.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex agents list --json` - existing custom agents and whether one hides another. Built-in roles Planner, Developer, Tester and Reviewer are not listed. When editing, find the existing agent by display name and read its saved definition internally so the complete role is preserved (adding replaces the whole definition).
  - `providers list` via `sunshinex providers list --scope=global --json --redact` - available models in `choices`; show each model by its display name (`displayName || model`) together with its provider name. Keep bare model keys and composite choice ids internal.
  - `sunshinex external-agents list --json` - external agents that can receive this role's work.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want (name, purpose, instructions, model, reasoning effort, memory, isolation, executor, enabled), map it to those choices and validate against the discovered options:
  - A role needs a display name (Name) and instructions (Instructions). Description is optional and one line.
  - Model: either follow the main conversation (Default) or pick a discovered model by display name and provider. A named model that is not available cannot be used; show the available model names or suggest provider-creator.
  - Reasoning effort: one of the available levels (None, Minimal, Low, Medium, High, XHigh, Max), shown with their localized labels; omit it to follow the default.
  - Executor: default built-in execution, or an existing external agent shown by display name.
  - Cross-session memory, Isolated workspace, and Enable are simple on/off choices. Cross-session memory keeps this role's own notes across conversations, separate from the main conversation. Isolated workspace runs the role in a separate Git worktree so its changes stay out of the current workspace.
  - If the user's idea conflicts with these rules, explain the conflict and offer valid alternatives; never silently substitute a value.
- If the user gave no idea, present the choices once with recommended defaults and let them choose, adjust, or accept the recommendations: applies to Global (all projects), follows the main conversation for Model and Reasoning effort, Cross-session memory off, Isolated workspace off, default built-in Executor, enabled. Ask only for the missing essentials (Name and Instructions).
- Generate the internal id from the user's display name in lowercase words separated by hyphens. If an existing agent has the same name, ask whether to update it; if the user supplied an id themselves, keep it and validate it.

## Modifying an existing agent

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the agent by display name in `sunshinex agents list --json` and map it to its internal id yourself; show display names only.
- Editable: Name, Description, Instructions, Model, Reasoning effort, Cross-session memory, Isolated workspace, Executor, Enable.
- Fixed: the internal id; scope (Global or Project) cannot be moved in place (create in the target scope and remove the old entry to move).
- Underlying support: `sunshinex agents add <id> --spec-file=<abs> --consume-spec --json` replaces the whole definition; enable/disable/remove are also supported.
- Flow: show current settings and the current Instructions text verbatim first; give the recommended change with a one-line reason; evaluate custom instructions impact; confirm before/after; apply; verify; report the result.

## 2. Confirm before creating

Show one short confirmation list (not a technical dump) using the localized labels: Name, Description, a brief summary of Instructions, Model, Reasoning effort, Cross-session memory, Isolated workspace, Executor, Enable, and where it applies (Global or Project). Do not include ids, file paths, source labels or raw values unless the user gave/asked for an id. Say that it appears immediately in Agents settings and is usable right away in this conversation as well as in new ones (no restart or new session needed). Ask the user to confirm or adjust, and wait for explicit confirmation before writing anything.

## 3. Create or update (internal)

- Default to global scope (`--scope=global`; the command defaults to project scope, so always pass it). Project scope requires a local workspace project root (`--scope=project --root <local dir>`); a remote workspace session uses global scope.
- Simple form:
  `sunshinex agents add <id> --name=<n> [--description=<d>] [--model=<choice>] [--effort=<level>] [--memory | --no-memory] [--isolation=worktree] [--executor=external:<external-id>] [--enabled | --disabled] --body-file=<path> --scope=global --json`
- Preferred spec form: write `{id, name, description?, memory?, isolation?, executor?, model?, effort?, body?, enabled?, scope?, root?}` to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) using `body` for the instructions, then run:
  `sunshinex agents add <id> --scope=global --spec-file=<abs> --consume-spec --json`
  `--spec-file` cannot be combined with the resource flags.
- Adding replaces the whole definition, so include all desired instructions and settings, not only the changed parts.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never edit `settings.json` or agent files by hand.

## 4. Verify and hand over

- Run `sunshinex agents list --scope=<scope> --json` (add `--root` for project scope) and confirm the entry is present with the intended settings and Enabled state.
- Tell the user in plain language: the agent's display name, what it is for, its main settings, where it applies, and that it appears immediately in Agents settings and can be used right away in this conversation and in new ones. If the user asked for the id, include it; otherwise keep it private. Do not report file paths, raw fields or command output.
- Explain how to change it later: ask in chat or use the localized Agents settings page (to edit, pause, or remove it). Ask the user to accept the result or request changes.

## Related creator skills

- team-creator - combine this agent with others as a team member or team leader.
- external-agent-creator - add the external coding agent used by an Executor.
- provider-creator - add the provider or model needed for a role-level Model.
