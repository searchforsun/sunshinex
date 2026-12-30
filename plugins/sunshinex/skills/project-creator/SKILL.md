---
name: project-creator
description: >-
  Guide the user through adding a workspace project on this PC or a remote host with plain-language name, device and source-folder choices, confirmation and verification.
version: 1.1.0
---

# Project Creator

Register a workspace project: a saved project entry with a display name, a device (this PC or a remote host) and a source folder. Work through the CLI silently; the user only sees plain-language choices and results.

A workspace project is more than a folder path: it is what users pick by display name in project pickers and in the sidebar project list. Users choose it when starting conversations, Sunx sessions and channel workspaces.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=channel.field.workspaceProject,project.create.title,common.field.projectName,common.field.device,common.field.thisPc,project.ops.rename.sourceFolder,settings.action.chooseFolder,project.create.action.addRemoteDevice,settings.nav.remote,project.select.action.remoteHostSettings,project.select.action.addProject,project.select.action.editProject,project.ops.delete.title` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for workspace projects, devices and remote hosts. Internal ids, slugs, root paths, `ssh://` addresses, file paths, CLI commands/flags, raw JSON, field names and error codes stay private. Show a folder path only as the user-facing Source folder. Show an id only when the user supplied it or explicitly asks for it.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex projects list --json` - existing workspace projects. Present each by display name, device and source folder; never show slugs, registration internals or visibility flags. Re-adding an existing source folder simply makes it available again; mention that if the user picks one that already exists.
  - `sunshinex remote-hosts list --json` - available remote hosts. Show them by display name and address. A remote workspace project can only use an existing enabled remote host; if the user names a host that does not exist or is disabled, explain it and offer to add it first with remote-host-creator (never silently switch to a different host).
  - `sunshinex paths --json` - check that the app is running and locate any temporary files.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want (device, folder, name), map it to those choices and validate:
  - Device is either This PC (local) or an existing remote host chosen by display name.
  - Source folder is required. Local: the folder must exist and be a directory; ask for the full path rather than silently changing a relative one. Remote: the folder must be an absolute path on the remote host (no `~` shorthand) and must exist as a directory there. If the folder is missing or wrong, explain plainly and ask for a corrected Source folder.
  - Project name is optional; when omitted, the default is the folder's own name. If provided, it must be short (at most 60 characters) with no control characters; explain a rejected name and ask for a shorter/cleaner one. Validate it before registering.
  - A project has no model, reasoning-effort or permission settings; do not invent any.
  - If an idea is invalid (missing or disabled remote host, missing folder, relative remote path, empty/odd name), explain the conflict plainly and offer valid alternatives; never silently substitute the host, folder or name.
- If the user gave no idea, present the choices once with recommended defaults and let the user choose, adjust, or accept the recommendations: Device This PC, Source folder unknown so ask for the folder, and Project name left blank to use the folder name. For a remote project, ask which remote host as well. Ask only for the missing essentials.

## Modifying an existing workspace project

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the workspace project by display name in `sunshinex projects list --json` and map it to its internal slug yourself; show display names only.
- Editable: Project name (display name) only.
- Fixed: Device and Source folder (the folder path cannot be changed in place; remove the project and create a new one for another folder/device; the source folder itself is never deleted); the internal slug.
- Underlying support: `sunshinex projects rename <slug> --name=<display>` changes the display name; `sunshinex projects refs <slug>` lists blocking sessions and channels; `sunshinex projects delete <slug>` removes the project's app data when no sessions or channels reference it (destructive, irreversible; blocked otherwise).
- Flow: show the current Project name, Device and Source folder first; recommend the change; confirm before/after; for delete, show blocking references and require explicit confirmation; apply; verify; report the result.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: Project name (or note that it defaults to the folder name), Device (This PC or the remote host's display name), and Source folder (the chosen folder path). Explain that the workspace project becomes available in project pickers right away and joins the sidebar project list once it has its first conversation; the app refreshes project pickers and the sidebar automatically, with no restart needed. Do not show slugs, root URIs, internal ids, source labels or raw output. Wait for explicit confirmation before writing anything.

## 3. Create (internal)

- Local workspace project:
  `sunshinex projects add --path=<abs> [--name=<display>] --json`
- Remote workspace project:
  `sunshinex projects add --remote-host=<host-id> --path=<abs> [--name=<display>] --json`
  (map the chosen remote host display name to its internal value yourself; never ask the user for a host id).
- A remote workspace session runs the command with `exec host:'local'`; no spec file is needed.
- If the project is registered but the display name fails afterward, explain that the workspace project was created under its default folder name and that the name can be changed in the project menu or by asking you; never paste codes, slugs or raw errors. On other failures, read `code`/`error` internally, fix the input, and retry; never bypass the CLI.

## 4. Verify and hand over

- Run `sunshinex projects list --json` and find the entry matching the created workspace project; confirm its Project name, Device and Source folder.
- Tell the user in plain language: the Project name, Device, and Source folder, that it is available immediately in project pickers (the app refreshes automatically) and joins the sidebar project list after its first conversation, and how to change or remove it later (localized Edit workspace project or Delete workspace project in the project menu, or ask you). Do not report slugs, root addresses, internal flags or command output.
- Ask the user to accept the result or request changes.

## Related creator skills

- remote-host-creator - add the remote device used by a remote workspace project.
- sunx-creator - choose this workspace project for a Sunx session.
- channel-creator - choose this workspace project as the default workspace for an IM channel.
