---
name: remote-host-creator
description: >-
  Add an SSH remote host via CLI; use when registering a remote device, credentials, and a connection test.
version: 1.0.0
---

# Remote Host Creator

Manage SSH remote host profiles through `sunshinex remote-hosts` (requires a running app daemon; if a command fails with `NO_DAEMON`, tell the user to open the desktop app or run `sunshinex serve`). Never edit `~/.sunshinex/remote-hosts.json` by hand.

Security boundary: credentials are stored in plaintext on the daemon host at `~/.sunshinex/remote-hosts.json` (file mode 0600). Warn the user that secrets typed into the chat (passwords, key passphrases, tokens) enter the session transcript, and never echo secrets in confirmation tables, command summaries, quoted output, or reports. CLI outputs are sanitized: `password` and `keyPassphrase` are stripped from JSON/table/text output, and only the booleans `hasPassword` / `hasPassphrase` remain. A remote host has no model or permission fields; do not invent any. In a remote workspace session, run every `sunshinex` command with `exec host:'local'`.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex remote-hosts list --json` -> `{ok, entries}`; each host view has `id`, `name`, `host`, `port?`, `auth`, `keyPath?`, `enabled`, `hasPassword`, `hasPassphrase`, `state`, `lastError?`, `stages?`, `os?`. Use it to inspect existing hosts, name conflicts (host names must be unique; a duplicate name is rejected), and connection state.
  - Remote workspace: run the command with `exec host:'local'`.
- If the user already gave an idea (host, user, name, port, auth, credentials), map it to fields and validate:
  - `--host=<host>` (required): hostname, IP address, SSH config alias, or `user@host`. Must be non-empty.
  - `--username=<user>` (optional): combined as `user@host` only when `--host` does not already contain `@`. If `--host` contains `@`, `--username` has no effect, so put the user in `--host` instead and say so rather than silently ignoring it.
  - `--name=<name>` (optional): defaults to the host part after `@` (or the whole host when there is no `@`); must be non-empty and not collide with an existing host name.
  - `--port=<n>` (optional): integer in 1..65535; when omitted the SSH default port 22 is used.
  - `--auth=agent|key|password` (required): always ask the user which authentication to use; never guess or pick one silently. Explain what each needs:
    - `agent`: SSH agent authentication; no secret is stored.
    - `key`: private key on the daemon host. `--key-path=<path>` is resolved on the daemon host and is required in practice (a connection with `auth=key` and no keyPath fails with a clear "keyPath missing" error); `--key-passphrase=<s>` only when the key is encrypted.
    - `password`: `--password=<s>` is required on create (the CLI rejects a missing/empty password for `auth=password`); warn that servers with password authentication disabled will reject it.
  - An added host is enabled; this CLI has no `--enabled` or `--disabled` flag.
  - If the idea is invalid (empty host, bad port, missing password for password auth, missing key path for key auth, duplicate name), explain why and offer valid alternatives; do not silently substitute.
- If the user gave no idea, ask for the host, the authentication method, and whether the port/name differ from defaults; recommend leaving port at the default 22 and the name derived from the host. Present the auth choices with their required credentials and let the user choose. Never guess the auth method.

## 2. Confirm

Show a table with source labels (user-specified / validated idea / recommended default): name, host (with `user@` if combined), port (or `22 (default)`), auth type, and credential status masked (for example `keyPath: /path/on/daemon/host`, `keyPassphrase: provided (hidden)`, `password: provided (hidden)`). Include the plaintext storage note (`~/.sunshinex/remote-hosts.json` on the daemon host, mode 0600), the chat-transcript caveat, and that a connection test will run. Wait for explicit confirmation before any write.

## 3. Execute

- Recommended (creates the host and immediately tests the connection):
  `sunshinex remote-hosts add --host=<host> [--username=<user>] [--name=<n>] [--port=<n>] --auth=<agent|key|password> [--key-path=<p>] [--key-passphrase=<s>] [--password=<s>] --test --json`
- Remote workspace session: run the command with `exec host:'local'` (the `keyPath` is also resolved on the daemon host).
- Result with `--test`: `{ok, host, test}`. `host` is the sanitized view (includes `hasPassword`/`hasPassphrase`, never the secret values). `test` is the connection probe result: `{ok: true, state: "ready"}` or `{ok: false, error}`; a failed probe does not roll back the created host. Without `--test`, the result is `{ok, host}`.
- Errors: `INVALID_ARG` for a missing `--host` or `--auth`, an invalid auth value, a non-integer/out-of-range port, or a missing password for `auth=password`; an HTTP error when the daemon rejects the create (for example a duplicate host name, 409). Read `code`/`error` and correct the arguments; never bypass the CLI by editing the host file.
- If the user later asks to change the profile: `sunshinex remote-hosts update <id> [host flags] [--test] [--json]` is a partial patch (only provided fields change; `--username` requires `--host`; an empty `--password=""`, `--key-passphrase=""`, or `--key-path=""` clears that credential). Remove with `sunshinex remote-hosts remove <id> --json` (blocked with an error while workspaces still reference the host).

## 4. Verify and hand over

`--test` already ran the connection test; if it was not run, or it failed and the user wants to retry, run `sunshinex remote-hosts test <id> --json`. The test rebuilds the connection (full SSH handshake, host-key TOFU, environment probe, server deployment): success returns `{ok: true, state: "ready"}`; failure returns an error envelope with exit code 1. Report the id, name, host, port, auth type, `hasPassword`/`hasPassphrase` (never secret values), and the test result honestly. On failure, show the error and suggest concrete fixes (SSH reachability, username/port, key path readable and passphrase correct, SSH agent running, or password auth allowed by the server). Mention the change/removal routes (`remote-hosts update <id>`, `remote-hosts remove <id> --json`, or Settings > Remote hosts). Ask the user to accept or request changes.
