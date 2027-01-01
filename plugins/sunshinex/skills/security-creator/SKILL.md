---
name: security-creator
description: >-
  Guide the user through customizing permission rules and safety fences in plain language, explaining permission modes, confirming changes and verifying the result.
version: 1.0.0
---

# Security Creator

Help the user adjust Sunshinex's security settings: permission rules (Deny, Allow, Trusted directories, Allowed hosts) and safety fences (Read approval, Command sandbox, Isolation mode, Network policy). Also explain how the permission modes picked in chat interact with those settings. Work through the CLI silently; the user only sees plain-language choices, confirmation and results.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.permissions,settings.group.safetyFences,settings.key.readFence,settings.key.sandbox,settings.key.isolation,settings.key.networkPolicy,chat.mode.label.plan,chat.mode.label.readOnly,dir.picker.field.workspaceEdits,settings.permission.fullAccess,settings.permissions.rules.title,settings.permissions.list.deny,settings.permissions.list.allow,settings.permissions.list.additionalDirs,settings.permissions.list.additionalHosts,agent.scope.global,agent.scope.project,prompt.action.customizeInChat,settings.securityFences.isolation.auto,settings.securityFences.isolation.host,settings.securityFences.isolation.landlock,settings.securityFences.isolation.seatbelt` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example rules or fence fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex settings get readFence` / `sandbox` / `isolation` / `networkPolicy` - current effective value and source for the four safety fences.
  - `sunshinex permissions list --scope=global --json` - global rules. For a project target also run `sunshinex permissions list --scope=project --root <project dir> --json` (or without `--root` in the project directory).
  - `sunshinex projects list --json` - registered workspace projects when the user wants project scope; resolve display names to the project root internally and never show root paths.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- Explain the two layers plainly when the user asks how they relate:
  - Permission modes are chosen per conversation in the chat composer, not on this settings page: Plan mode plans read-only first and runs under Workspace edits or Full access after approval; Read-only only reads and searches; Workspace edits edits the workspace directly and asks outside; Full access auto-approves non-denied actions.
  - Deny rules always block. Allow rules skip approval in Workspace edits. Other actions ask in Workspace edits. Read-only blocks all changes and command execution.
  - Read approval, Command sandbox and Isolation mode apply in every mode. Network policy does not apply in Full access.
- Safety fence values:
  - Read approval: on or off. When on, reading files outside the workspace asks, or is blocked when approval is unavailable.
  - Command sandbox: on or off. When on, commands may only change files in the workspace and allowed folders. Offer it only on Linux and macOS; Windows has no OS-level command sandbox.
  - Isolation mode: Auto (recommended) uses what the system supports; No isolation disables the write limit; Landlock is Linux only; Seatbelt is macOS only. Keep isolation on Auto unless the user asks for a specific backend, and never offer a backend the current system does not support.
  - Network policy: on or off. When on, only local and approved hosts are reachable; Allowed hosts in the permission rules extend the list. Explain that it does not apply in Full access.
- Permission rule lists:
  - Deny: actions that are rejected outright, e.g. `Bash(rm -rf *)`.
  - Allow: actions that run without approval, e.g. `Bash(pnpm test*)`.
  - Trusted directories: extra absolute folders whose files may be read and edited per the current mode.
  - Allowed hosts: extra hostnames reachable when Network policy is on, e.g. `example.com` or `*.example.com`.
- If the user's idea conflicts or is invalid, explain plainly and offer alternatives; never silently substitute.

## Modifying existing settings

- There is no new-item creation for this resource; edit the existing safety fences and permission rule lists only when the user asks, after showing the current values and getting explicit confirmation.

- Show the current values and rules first, then the recommended change and its impact. Preserve unrelated settings and rules.
- Editable: the four safety fences; the four permission rule lists for Global or Project scope.
- Fixed: the permission mode itself is chosen in the chat composer and is not a saved setting; project and global rule lists combine and project rules cannot remove a global deny rule.
- Underlying support: `sunshinex settings set <key> <value>` writes a fence; `sunshinex permissions add|remove <list> <value>` edits one rule.
- Flow: discover current state; explain impact; confirm the exact before/after list; apply; verify; report the result.

## 2. Confirm before saving

Show a short confirmation using the localized labels: the scope (Global or Project), each safety fence being changed with its new value, and each rule being added or removed under its list name. Explain what each changed fence or rule does in one plain sentence, and that changes apply to new sessions while the settings page refreshes automatically. For Windows, do not offer Command sandbox or Isolation mode. Wait for explicit confirmation before writing anything.

## 3. Save (internal)

- Safety fences (global default; pass `--scope=project --root <dir>` for a project):
  - `sunshinex settings set readFence on|off --scope=global`
  - `sunshinex settings set sandbox on|off --scope=global`
  - `sunshinex settings set isolation auto|host|landlock|seatbelt --scope=global`
  - `sunshinex settings set networkPolicy on|off --scope=global`
- Permission rules:
  - `sunshinex permissions add <deny|allow|additionalDirs|additionalHosts> <value> --scope=global --json`
  - `sunshinex permissions remove <deny|allow|additionalDirs|additionalHosts> <value> --scope=global --json`
  - Project scope: add `--scope=project --root <dir>`.
- If a rule value contains spaces, quote it for the shell; never combine multiple commands with shell operators.
- A remote workspace session runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never edit settings files by hand.

## 4. Verify and hand over

- Re-read the changed fences with `sunshinex settings get <key>` and confirm the value matches what the user approved.
- Run `sunshinex permissions list --scope=<scope> --root <dir> --json` (omit `--root` for global) and confirm the added or removed rules match.
- Tell the user in plain language: what changed, which mode it applies in, when it takes effect (new sessions), and that the Security & permissions page updates automatically. Explain how to change it later: ask in chat or use the localized Security & permissions settings page. Ask the user to accept the result or request changes.

## Related creator skills

- prompt-strategy-creator - tune Sunshinex's internal prompt policies instead of security settings.
- global-rules-creator - add user-wide conventions that guide behavior without changing permissions.
