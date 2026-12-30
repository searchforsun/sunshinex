---
name: channel-creator
description: >-
  Guide the user through adding or checking an IM chat channel (Feishu quick-create, manual Feishu, or Telegram) with plain-language choices, authorization links, test and permissions check.
version: 1.1.0
---

# Channel Creator

Connect a chat app (Feishu or Telegram) as a channel so conversations with the bot can drive Sunshinex. Work through the CLI silently; the user only sees plain-language choices, a clickable Feishu authorization link when quick-creating, and the result.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=channel.pane.title,expose.title.chatChannels,channel.modal.add,channel.field.platform,channel.platform.feishu,channel.field.appName,channel.field.appId,channel.field.appSecret,channel.field.botToken,common.field.defaultWorkspace,channel.field.workspaceProject,channel.field.sessionMode,channel.sessionKind.standard,channel.sessionKind.sunx,sunx.field.charter,channel.action.insertCharter,channel.field.accessMode,settings.permission.readOnly,settings.permission.acceptEdits,settings.permission.fullAccess,settings.key.model,channel.field.followGlobal,settings.key.reasoningEffort,channel.field.admission,channel.allow.firstUser,channel.allow.customList,channel.allow.all,channel.field.allowedUserIds,channel.field.chatCommands,channel.label.createMethod,channel.action.quickCreate,channel.action.manualSetup,common.action.testConnection,settings.nav.permissions,channel.perms.granted,channel.perms.missing,channel.perms.unverified,channel.perms.required,common.status.optional,common.action.enable,common.status.disabled,channel.modal.delete` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself. Brand names such as Telegram stay as they are.
- Use display names for channels, workspace projects, devices, models and providers. Internal ids, slugs, root paths, `ssh://` addresses, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Generate internal ids yourself; show an id only when the user supplied it or explicitly asks for it.
- Never echo secrets (channel secret, bot token, Feishu app secret) in the confirmation, command summary, quoted output or report. Show only that a credential is configured.
- Never fabricate a Feishu authorization URL: always use the `verifyUrl` returned by the service verbatim.
- Explain concepts plainly: a Workspace project is a saved project entry with a display name, a device (this PC or a remote host) and a source folder; users pick it by name. Default workspace is the built-in workspace choice. A channel takes effect immediately after it is added without restarting.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex channels list --json` - existing channels. Present them by display name and platform; use it to detect an existing channel for the same Feishu app or duplicate name, and offer to update that channel instead of creating a duplicate. Never show ids, stored credentials or internal identity fields.
  - `sunshinex projects list --json` - registered workspace projects. Present each by display name, device and source folder; map the chosen display name to its internal workspace value yourself. The default choice is the localized Default workspace.
  - `sunshinex providers list --scope=global --json --redact` - available models for an optional Model choice. Show each model by display name together with its provider name; keep bare model keys and composite choice ids internal. Always pass `--redact` and never paste raw output.
  - `sunshinex paths --json` - locate where temporary spec files are staged and check that the app is running.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want, map it to those choices and validate:
  - Platform is Feishu or Telegram. Recommend Feishu with Quick create because no manual credentials are needed; the user approves through an authorization link. Manual setup needs the Feishu App ID and App secret; Telegram needs the Bot Token. Never show these values back.
  - Name is optional (short readable label); if omitted, the platform name is used. A duplicate Feishu app identity means the channel already exists; offer to update it.
  - Workspace project is Default workspace or an existing workspace project chosen by display name. The CLI does not verify registration, so choose from the discovered list; if the user names a folder that is not a project, suggest project-creator first.
  - Access mode is Read-only (default), Accept edits, or Full access. Full access needs a strong warning and a second explicit risk confirmation: chats can run commands and modify files without asking.
  - Model: leave blank for Follow global default, or choose from the provider choices. Reasoning effort: leave blank for the default, or choose one of None, Minimal, Low, Medium, High, XHigh, Max shown with localized labels.
  - Admission is First respondent only (default), Custom allow-list (needs at least one user ID or chat ID from the user; an empty list admits nobody), or Open to everyone (warn that anyone who finds the bot can start sessions).
  - Session mode is Standard chat (default) or Sunx orchestration (each chat runs a Sunx session). Charter applies only with Sunx orchestration; it is optional text, and the user may insert the default charter or write their own. Chat commands default to all built-in commands open; the user may limit them to a subset or allow free chat with none. Built-in chat commands include /help, /stop, /new, /status, /workspace, /model, /effort, /compact, /context, /memory, /memory-rm, /memory-gc, /memory-on, /memory-off, /skills-list, /agents-list, /teams-list.
  - If an idea is invalid (unsupported platform, invalid access mode, invalid effort or session mode, unknown chat command, over-long name, model not available, existing identity conflict), explain the conflict plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the options once with recommended defaults and let the user choose, adjust, or accept the recommendations: Feishu with Quick create, Name left blank, Default workspace, Access mode Read-only, Model and Reasoning effort following global defaults, Admission First respondent only, Session mode Standard chat, all Chat commands open. Ask only for the missing essentials (platform, and credentials when not using Feishu Quick create).

## Modifying an existing channel

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the channel by display name and platform in `sunshinex channels list --json`; map it to its internal id yourself.
- Editable: Name, credentials (Feishu App Secret / App ID, Telegram Bot Token), Workspace project, Access mode, Default model, Reasoning effort, Admission and allow-lists, Session mode, Charter, Chat commands.
- Fixed: the channel id; Platform (create a new channel for a different platform); Enable state cannot be toggled from the CLI (only Channels settings can pause it); stored secrets are never shown.
- Underlying support: `sunshinex channels update <id>` patches fields or accepts a spec file; remove/test/permissions are supported.
- Flow: show current settings with secrets hidden; give recommended change; evaluate custom access/command impact; confirm before/after; apply; re-test and re-check permissions; report the result.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: Platform, Name (or note that it stays blank), Create method (Quick create or Manual setup), Workspace project (display name with device and source folder, or Default workspace), Access mode (with a strong warning and a separate second risk confirmation for Full access), Model and Reasoning effort (global default or a chosen model display name and level), Admission (including allowed user IDs when the user supplied them; warn for Open to everyone and for an empty allow-list), Session mode (Standard chat or Sunx orchestration), Charter summary when applicable, and Chat commands (all open or the chosen subset). Say that the channel is enabled immediately when added, takes effect without a restart, and the Channels settings page refreshes automatically. For Feishu Quick create, explain that the next step shows a clickable authorization link to open and approve in Feishu. Do not show secrets, channel ids, storage paths, source labels or raw output. Wait for explicit confirmation before writing anything.

## 3. Create the channel (internal)

### Feishu Quick create (preferred)

1. Build a spec without credentials and write it to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`). Allowed keys are `id, name, secret, appId, root, mode, model, effort, allow, sessionKind, charter, commands, platform`; for Quick create omit `secret` and `appId`, and omit `platform` or set it to `"feishu"`. There is no `enabled` key. `id` is optional and generated when omitted. A single-entry wrapper `{channels: [{...}]}` is also accepted. A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
2. Run `sunshinex channels quick-create begin --spec-file=<abs> --json`. It accepts only `--spec-file`, `--json`, and `--consume-spec`, and it never consumes the spec (leave `--consume-spec` for finish). The result contains `deviceCode`, `userCode`, `verifyUrl`, `expiresInSeconds` and `intervalSeconds`; keep `deviceCode` internal.
3. Immediately send the user a message with a clickable Markdown link to the returned `verifyUrl` (use the URL verbatim; never invent or edit it; write the link text in the user's language and include the localized Feishu name), the `userCode`, and that the link expires after the stated time. Ask the user to open the link and approve the app in Feishu.
4. Run `sunshinex channels quick-create finish <deviceCode> --spec-file=<abs> --consume-spec --json`. It accepts `--spec-file` alongside only `--json`, `--consume-spec`, `--timeout=<sec>` and `--interval=<sec>`; it polls until done and creates the channel automatically. The daemon runs a best-effort connection test; a failed test does not remove the created channel. With `--consume-spec`, the spec is deleted when finish reads it, so rewrite the spec file if a retry is needed.
5. If the flow is denied, expired, timed out, fails, or reports a duplicate identity, explain the cause in plain language and offer a retry with a fresh `quick-create begin` and a new authorization link. Expired or denied links cannot be reused. Never show raw codes.

### Telegram or manual Feishu setup

Use this when the platform is Telegram, the user declines Quick create, or Quick create is unavailable.

- Simple form:
  `sunshinex channels add --platform=<feishu|telegram> [--name=<n>] --secret=<s> [--app-id=<id>] [--root=auto|<workspace-root>] [--mode=<read-only|acceptEdits|full-access>] [--model=<m>] [--effort=<e>] [--allow=first-user|list|all] [--allow-user-id=<u>]... [--allow-chat-id=<c>]... [--session-kind=sunx] [--charter-file=<path>] [--commands=<csv>] --json`
- Preferred spec form: write `{platform, name?, secret?, appId?, root?, mode?, model?, effort?, allow?, sessionKind?, charter?, commands?, id?}` to a direct `.json` file under `specDir` and run:
  `sunshinex channels add --spec-file=<abs> --consume-spec --json`
  `--spec-file` cannot be combined with channel flags. `allow` may be a kind or `{kind, userIds, chatIds}`; `commands` may be a comma list or an array of strings (prefer the array form to avoid shell path rewriting of leading `/`); `charter` applies only with Sunx orchestration.
- On validation or conflict failures, read the cause internally and tell the user which field needs changing in plain language; never paste codes or raw output. Never edit `settings.json` by hand.

## 4. Verify and hand over

- Run `sunshinex channels test <id> --json` internally (a dry-run connection test that does not disturb the live channel). Report in plain language whether the connection works; if it failed, explain what to check and do not claim success.
- Run `sunshinex channels permissions <id> --json` internally and summarize the permission check. Report each required permission that is not granted together with the suggested fallback, using plain language; platforms without a permission check simply need no action.
- Tell the user in plain language: the channel's display name, Platform, Workspace project (by display name/device or Default workspace), Access mode, Model and Reasoning effort (chosen model display name or global default), Admission, Session mode, Charter summary when applicable, and Chat commands summary. Also report the connection test and permissions results. Never show secrets or the app secret. Mention that the channel takes effect immediately without restarting and that the Channels settings page refreshes automatically.
- Explain how to change it later: ask in chat or use the localized Channels settings page. I can update or remove a channel; pausing or disabling it is done with the switch in Channels settings. Do not show ids, paths, raw fields or command output unless the user explicitly asks for an id. Ask the user to accept the result or request changes.

## Related creator skills

- project-creator - register a workspace project to use as the channel workspace.
- remote-host-creator - add a remote device for a remote workspace project used by a channel.
- provider-creator - add the provider or model used for a channel's Model choice.
- sunx-creator - create and understand Sunx sessions used by Sunx orchestration channels.
