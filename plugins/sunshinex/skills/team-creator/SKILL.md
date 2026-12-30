---
name: team-creator
description: >-
  Guide the user through creating or updating an agent team with plain-language member and leader choices, validation, confirmation and verification.
version: 1.1.0
---

# Team Creator

Create or update a Sunshinex agent team: a named group of agents with a team leader and a charter (goals, workflow and handoff rules). Agents keep their own model and permissions, so a team has no model, reasoning-effort or permission settings of its own.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.teams,common.field.name,common.field.description,common.field.version,common.field.members,team.field.lead,team.field.charterLabel,common.action.enable,agent.scope.global,agent.scope.project,common.field.none,settings.nav.agents,agent.field.presetAgents` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for agents, teams, members and the leader. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Generate an id from the team name when the CLI needs one; show an id only when the user supplied it or explicitly asks for it.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- Call built-in roles by their names (Planner, Developer, Tester, Reviewer) and custom agents by their display names; never expose their internal ids.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex agents list --json` - available custom agents (show their display names). Built-in roles Planner, Developer, Tester and Reviewer are also valid members even though they are not listed. If the user refers to an agent that does not exist yet, say which name is missing and offer to create it with agent-creator.
  - `sunshinex teams list --json` - existing teams and name conflicts. Resolve existing members internally; the `missing` check in the CLI result is the authority for unresolved members, but never show its raw array.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described the team (purpose, members, leader, charter, enabled, where it applies), map it to the team's options and validate:
  - A team needs a display name (Name), at least two or more chosen Members (unique, existing agents or built-in roles), a Team leader chosen from those members, and optional Description and Charter. Every member must exist; offer agent-creator for a missing member instead of silently dropping it.
  - Team leader must be one of the Members.
  - Version is optional and stays at its default unless the user cares about it.
  - Enable and scope (Global for all projects, or Project) are simple choices.
  - A team has no Model, Reasoning effort or permission setting; if asked, say those belong to each member agent and to the conversation.
  - If an idea is invalid, explain the conflict and offer valid alternatives; never silently substitute a member, leader or name.
- If the user gave no idea, present the available agents by name with recommended defaults and let the user choose, adjust, or accept the recommendations: Global scope, enabled, version at default, the first chosen member as Team leader (or let the user pick), and a concise Charter that states the goal, workflow and handoff rules. Ask only for the missing essentials (team Name, Members, Charter text).
- Generate the internal team id from the display name in lowercase hyphen-separated words. If the name matches an existing team, ask whether to update it; keep a user-supplied id when the user gave one.

## Modifying an existing team

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the team by display name in `sunshinex teams list --json` and map it to its internal id yourself; show display names only.
- Editable: Name, Description, Version, Members, Team leader, Charter, Enable.
- Fixed: the internal id; scope (Global or Project) cannot be moved in place.
- Underlying support: `sunshinex teams add <id> --spec-file=<abs> --consume-spec --json` replaces the whole team definition; enable/disable/remove are also supported.
- Flow: show current members/leader and the current Charter text verbatim first; give the recommended change with a one-line reason; evaluate custom charter impact; confirm before/after; apply; verify; report the result.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: Name, Description, Members (display names), Team leader (display name), a brief summary of the Charter, Enable, and where it applies (Global or Project). Show Version only if the user specified or asked for it. Do not include ids, paths, source labels or raw output. Say that it appears immediately in Agent Teams settings and can be used right away in this conversation as well as in new ones (no restart or new session needed); member agents created in the same conversation are usable right away too. Ask the user to confirm or adjust, and wait for explicit confirmation before writing anything.

## 3. Create or update (internal)

- Default to global scope (`--scope=global`; the command defaults to global, but pass it explicitly). Project scope requires a local workspace project root (`--scope=project --root <local dir>`); remote `ssh://` roots are not supported, so use global scope in remote sessions.
- Simple form:
  `sunshinex teams add <id> --name=<n> --members=<id-a,id-b> [--lead=<member-id>] [--description=<d>] [--version=<v>] [--body-file=<path>] [--enabled] --scope=global --json`
- Preferred spec form: write `{id, name, description?, version?, members: ["<member-id>", "..."], lead?, body?, enabled?, scope?, root?}` to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) using `body` for the Charter text, then run:
  `sunshinex teams add <id> --scope=global --spec-file=<abs> --consume-spec --json`
  `--spec-file` cannot be combined with the resource flags. There is no `--disabled` flag: put `"enabled": false` in the spec, or disable the team after creation.
- Map chosen member display names and built-in role names to the ids the CLI expects internally; never ask the user for those ids.
- Adding replaces the whole team definition, so preserve existing members and charter when editing.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never edit team files by hand.

## 4. Verify and hand over

- Run `sunshinex teams list --scope=<scope> --json` (add `--root` for project scope) and check that the team is present and its `missing` check reports no unresolved members. If something is unresolved, fix it before telling the user it is ready.
- Tell the user in plain language: team name, purpose, members and team leader by display name, a short charter summary, where it applies, and that Agent Teams settings updates immediately and the team can be used in this conversation and in new ones (newly created member agents work right away too). If the user asked for the id, include it; otherwise keep it private. Do not report ids, paths, raw fields or command output.
- Explain how to change it later: ask in chat or use the localized Agent Teams settings page (to edit, pause, or remove it). Ask the user to accept the result or request changes.

## Related creator skills

- agent-creator - create or update the agents that join this team.
- external-agent-creator - configure an external agent that a member may route work to.
- provider-creator - add a model or provider needed by a member agent.
