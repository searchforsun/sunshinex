---
name: sunx-creator
description: >-
  Guide the user through creating a Sunx session or group chat with plain-language workspace, group, charter and runtime choices, validation, confirmation and verification.
version: 1.1.0
---

# Sunx Creator

Create a Sunx session (a named assistant with a charter, optionally working in a workspace project) and optionally place it in a group chat. Work through the CLI silently; the user only sees plain-language choices and results.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=welcome.newSunx.title.new,welcome.newSunx.field.name,common.field.group,schedule.field.defaultGroup,welcome.newSunx.action.chooseGroup,welcome.newSunx.action.newGroup,group.new.nameLabel,group.menu.settings,channel.field.workspaceProject,welcome.action.chooseWorkspaceProject,common.field.defaultWorkspace,welcome.newSunx.field.charter,channel.action.insertCharter,welcome.newSunx.placeholder.charter,common.field.model,settings.key.model,settings.key.reasoningEffort,provider.field.defaultEffort,channel.field.accessMode,chat.mode.label.readOnly,settings.permission.acceptEdits,settings.permission.fullAccess,settings.effort.none,settings.effort.minimal,settings.effort.low,settings.effort.medium,settings.effort.high,settings.effort.xhigh,settings.effort.max,common.action.create` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for Sunx sessions, groups, workspace projects, devices, providers and models. Internal ids, slugs, root paths, `ssh://` addresses, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Generate ids and intermediate values yourself; show an id only when the user supplied it or explicitly asks for it.
- Explain concepts plainly when they come up:
  - A Workspace project is a saved project entry with a display name, a device (this PC or a remote host) and a source folder; users choose it by name in project pickers and the sidebar. It is more than a folder path. Default workspace is the built-in choice when the user does not pick a project.
  - A Sunx group is a chat room. Adding a Sunx session to a group creates or extends that group chat; a group can hold several Sunx sessions, and the Default group always exists.
  - Charter is the Sunx's personality and rules; an empty charter means Sunshinex's standard behavior.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex sunx groups list --json` - existing groups and the Default group (flagged internally). Present groups by their Group name, and always translate the default group as the localized Default group; never show group ids or files.
  - `sunshinex projects list --json` - registered workspace projects. Present each by its display name together with its device and source folder when clarifying; map the chosen display name back to the internal workspace value yourself. Never show root paths, `ssh://` addresses or slugs.
  - `sunshinex sunx templates list --json` - available charter templates. Show unshadowed templates by their display name and description; never show template ids, source or shadowed markers. Templates listed here are global and built-in ones; ignore shadowed entries.
  - `sunshinex providers list --scope=global --json --redact` - available models for an optional Model override. Show each model by display name together with its provider name; keep bare model keys and composite choice ids internal. Always use `--redact` and never paste raw output.
  - `sunshinex paths --json` - locate where temporary spec files are staged and check that the app is running.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want (name, group, workspace, charter, model, reasoning effort, access mode), map it to those choices and validate:
  - Name is required (shown in the sidebar); keep it within a short readable length.
  - Group: the Default group, an existing group chosen by name, or a new group name to create. A new group name must be unique; confirm it before creating.
  - Workspace: the Default workspace or an existing workspace project chosen by display name. If the user names a folder that is not registered as a workspace project, explain and offer project-creator to register it first (or use the Default workspace).
  - Charter: optional text; the user may start from a template's charter (show the template by name) and edit it before confirming. The user's text always wins.
  - Model: Default model (follow the normal default) or a model from the provider choices. Reasoning effort: Default reasoning effort or one of None, Minimal, Low, Medium, High, XHigh, Max, shown with the localized labels. Access mode: Read-only, Accept edits, or Full access. These runtime choices are applied right after the session is created.
  - Choosing Full access needs a second explicit risk confirmation: explain plainly that the Sunx can run commands and change files without asking each time. Plan mode is not supported for Sunx.
  - If an idea is invalid (empty name, unknown group, missing workspace project, model not available, invalid level), explain the conflict plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the options once with recommended defaults and let them choose, adjust, or accept the recommendations: Default group, Default workspace, no custom charter (or a template the user likes), Default model and Default reasoning effort, and Access mode Accept edits as the safe explicit choice if the user wants one stated; only recommend Full access when requested and after the second confirmation. Ask only for the missing essential (Name). For a group chat request, ask which group (existing or new) and what to name the Sunx.

## Modifying an existing Sunx

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the Sunx by display name in `sunshinex sunx list --json`; resolve duplicates by group or ask the user, and map the chosen entry to its internal id yourself.
- Editable: Name, Group (changing group does not move chat history), Charter, Model, Reasoning effort, Access mode.
- Fixed: the Workspace project/root chosen at creation (create a new Sunx to use a different workspace); internal id; charter edits append a new authoritative version while old history stays.
- Underlying support: `sunshinex sunx show <id|title> --json` reads current values and the current Charter text; `sunshinex sunx update <id|title> [--name=...] [--group=...] [--charter-file=...] [--model=...] [--effort=...] [--mode=...] --json` updates them; `sunx groups rename <id> <name>` renames a group.
- Flow: show current values and the current Charter text verbatim first; give recommended change with a one-line reason; evaluate custom charter/setting impact; confirm before/after; apply (Full access needs the second explicit risk confirmation); verify; report the result. A partial failure reports which steps already applied; do not blindly rerun.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: Name, Group (Default group, an existing group name, or a new group name to create), Workspace project (display name with device and source folder, or Default workspace), Charter summary (say when it starts from a named template; empty means standard behavior), Model, Reasoning effort, and Access mode. Do not show ids, root paths, `ssh://` addresses, storage paths, source labels or raw output. Explain that after creation the left sidebar refreshes automatically: the new Sunx and any new or updated group chat appear right away without restarting or switching pages, and placing it in a group creates or extends that group chat. It does not open automatically. For Full access, ask a second explicit risk confirmation. Wait for explicit confirmation before writing anything.

## 3. Create (internal)

- If a new group is needed, create it first:
  `sunshinex sunx groups create "<name>" --json`
  (use the returned group internally for the next command; rename later with `sunshinex sunx groups rename <id> <name> --json`).
- Simple form:
  `sunshinex sunx create --name="<name>" [--root=<default|workspace-root>] [--group=<default|group-id-or-name>] [--charter-file=<path>] [--model=<choice-id>] [--effort=<level>] [--mode=<read-only|acceptEdits|full-access>] --json`
- Preferred spec form: write `{name, root?, group?, charter?, model?, effort?, mode?}` to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) and run:
  `sunshinex sunx create --spec-file=<abs> [--consume-spec] --json`
  Every present value must be a string; unknown keys are rejected; `--spec-file` cannot be combined with the resource flags. The create call resolves the group first, creates the session, then applies model -> effort -> mode in order. `--consume-spec` deletes the spec after it is read.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- If creation succeeds but a runtime setting fails afterward (the command reports the session was created but a step failed), do not create another Sunx. Explain that the Sunx exists, which localized setting (Model, Reasoning effort or Access mode) could not be applied, and that the user can set it in the session controls or ask you to adjust it.
- On any other `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never write Sunx or group files by hand.

## 4. Verify and hand over

- Run `sunshinex sunx list --json` and confirm the new session appears by its Name; if a group was created, run `sunshinex sunx groups list --json` and confirm the group and that the Sunx is a member.
- Tell the user in plain language: the Sunx name, its Group (Default group, existing, or newly created name), its Workspace project (by display name and device, or Default workspace), the charter summary, and the applied model/reasoning effort/access mode. Mention that the group chat is ready and that the left sidebar refreshes automatically, so the new Sunx and group chat appear right away without restarting or switching pages; it does not open automatically. Do not show session ids, group ids, paths or raw fields unless the user explicitly asks for an id.
- Explain how to change it later: open the Sunx from the sidebar, use its session controls for model/effort/access mode, use the localized Group settings for group details, or ask you to adjust it. Ask the user to accept the result or request changes.

## Related creator skills

- project-creator - register a local or remote folder as a workspace project before choosing it for a Sunx.
- remote-host-creator - add a remote device used by a workspace project.
- provider-creator - add the provider or model used for a Sunx Model choice.
- prompt-strategy-creator - customize the Sunx orchestration strategy.
- channel-creator - connect a chat app channel whose chats run Sunx orchestration sessions.
