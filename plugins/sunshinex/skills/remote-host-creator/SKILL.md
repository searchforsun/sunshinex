---
name: remote-host-creator
description: >-
  Guide the user through adding an SSH remote host (remote device) with plain-language choices, safe credential handling, a connection test and verification.
version: 1.1.0
---

# Remote Host Creator

Add an SSH remote host: a saved remote device that remote workspace projects can use. Work through the CLI silently; the user only sees plain-language choices, a connection result and next steps.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.remote,remote.host.action.newHost,remote.host.title.add,common.field.device,remote.host.field.host,remote.host.placeholder.host,remote.host.field.port,remote.host.field.username,remote.host.field.auth,remote.host.auth.agent,remote.host.auth.keyFile,remote.host.auth.password,remote.host.field.keyPath,remote.host.field.keyPassphrase,remote.host.field.password,common.action.testConnection,remote.host.action.addAndTest,common.action.save,common.action.enable,common.status.disabled,common.action.retry` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for remote hosts and devices. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Show an id only when the user supplied it or explicitly asks for it.
- Never echo credentials (passwords, key passphrases, tokens) in the confirmation, report, quoted output or final reply. Say only that a credential is configured (hidden). Warn the user that secrets typed into the chat become part of the conversation transcript.
- Explain in plain language where credentials are kept: stored locally on this computer in the app's private configuration, so the user trusts this device. Do not print storage paths.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex remote-hosts list --json` - existing hosts. Present each by display name, address and connection state in plain language; use it to spot duplicate display names (names must be unique).
  - Remote workspace: run the command with `exec host:'local'`.
- If the user already described the device (address, user, name, port, authentication method, credentials), map it to those choices and validate:
  - Host address is required: a hostname, IP address, SSH config alias, or `user@host`. Username is optional and is only appended when the address has no `@`; if the user gives both `user@host` and a separate username, explain that the address already contains the user and ask them to confirm one.
  - Name is optional; by default it comes from the host part. It must be non-empty and unique; if it collides, ask for a different display name.
  - Port is optional (default 22) and must be a whole number from 1 to 65535.
  - Authentication is required and must be chosen by the user; never guess or pick silently:
    - Agent: use the system SSH agent; no secret is stored.
    - Key file: a private key file on this computer; provide the key file path and, only when the key is encrypted, its passphrase. A key file is required in practice for this choice.
    - Password: the SSH password is required on create; warn that servers with password login disabled will reject it.
  - A new host is enabled by default; there is no create-time option to start disabled. A host has no model or permission settings; do not invent any.
  - If an idea is invalid (empty address, bad port, missing password for password authentication, missing key file for key authentication, duplicate name), explain why and offer valid alternatives; never silently substitute.
- If the user gave no idea, ask for the host address and the authentication method, and whether the port or display name differs from defaults; recommend keeping port 22 and deriving the name from the host. Present the three authentication choices with what each needs and let the user choose.

## Modifying an existing remote host

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the host by display name in `sunshinex remote-hosts list --json` and map it to its internal id yourself.
- Editable: Host address, Username, Name, Port, Authentication method and credentials (empty values clear a credential).
- Fixed: the internal id; a host referenced by workspace projects cannot be removed until those projects switch or are removed; stored secrets are never shown.
- Underlying support: `sunshinex remote-hosts update <id>` applies a partial patch; `remote-hosts test <id>` retests; `remote-hosts remove <id>` removes it.
- Flow: show current settings with credential status hidden; explain recommended change; confirm before/after; apply; re-test; report the result and blockers.

## 2. Confirm before adding

Show one short confirmation list using the localized labels: Name, Host address (with user and port when given), Authentication (Agent, Key file, or Password), and credential status (configured and hidden, never the value or path). Mention plainly that credentials are stored locally on this computer, that secrets typed in chat enter the transcript, and that a connection test will run right after adding. Say that it appears immediately in Remote hosts settings and for workspace projects without a restart (the app refreshes automatically). Do not show ids, storage paths, source labels or raw output. Wait for explicit confirmation before writing anything.

## 3. Add the host (internal)

- Recommended command (adds the host and immediately tests the connection):
  `sunshinex remote-hosts add --host=<host> [--username=<user>] [--name=<n>] [--port=<n>] --auth=<agent|key|password> [--key-path=<p>] [--key-passphrase=<s>] [--password=<s>] --test --json`
- A remote workspace session runs the command with `exec host:'local'`; the key file path is also resolved on this computer.
- Read the result internally. A connection test can fail without removing the newly saved host: if that happens, tell the user the host was saved but the connection test failed, then share plain-language troubleshooting steps. Never paste raw errors or status codes.
- To change the host later, use `sunshinex remote-hosts update <id> [host flags] [--test] --json` internally as a partial update; an empty password, passphrase or key file path clears that credential. Remove with `sunshinex remote-hosts remove <id> --json`; removal is blocked while workspace projects still use the host, so explain that those projects must first switch or be removed.
- On failures, read `code`/`error` internally, correct the input, and retry. Never edit the host storage file directly.

## 4. Verify and hand over

- If the connection test was not run or the user wants to retry, run `sunshinex remote-hosts test <id> --json` internally. Report the result honestly in plain language.
- On failure, suggest concrete things to check: the address is reachable, username and port are right, the key file is readable and the passphrase correct, the SSH agent is running, or the server allows password login.
- Tell the user in plain language: the host's display name, address, authentication method, that a credential is configured (never the value), the connection test result, and that it is available immediately without a restart (Remote hosts settings refreshes automatically). Do not report ids, storage paths, raw fields or command output.
- Explain how to change or remove it later: ask in chat or use the localized Remote hosts settings page. Ask the user to accept the result or request changes.

## Related creator skills

- project-creator - create a remote workspace project on this host.
- sunx-creator - choose a remote workspace project for a Sunx session.
