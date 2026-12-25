---
name: channel-creator
description: >-
  Add an IM channel (Feishu quick-create or Telegram) via CLI; use when adding, testing, or checking a channel.
version: 1.0.0
---

# Channel Creator

Manage IM channels through `sunshinex channels` (requires a running app daemon; if a command fails with `NO_DAEMON`, tell the user to open the desktop app or run `sunshinex serve`). Channels are global settings: write them only through the CLI/daemon, never edit `settings.json` by hand; a successful write applies immediately (hot reload) and takes effect without a restart. There is no `enabled` flag or spec key: a channel added through the CLI is enabled immediately, and `channels update` preserves the existing `enabled` state. Only the app's Channels settings can disable a channel; `channels remove <id>` removes it.

Never fabricate a Feishu authorization URL: always use the `verifyUrl` returned by the daemon. Never echo secrets (channel secret / bot token, Feishu app secret) in confirmation tables, command summaries, quoted output, or reports; `channels list --json` omits stored secrets (it reports only a `hasSecret` boolean) and identity conflicts are enforced by the CLI (`CONFLICT`), so use it to inspect existing channels instead of asking for or quoting credentials.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex channels list --json` -> `{ok, entries}`; each channel has `id`, `platform`, `enabled`, `name?`, `hasSecret`, `root`, `mode`, `model?`, `effort?`, `ident?`, `sessionKind?`, `charter?`, `commands?`, `allow: {kind, userIds?, chatIds?}`. Stored secrets are never returned; `hasSecret` only reports whether a credential is present. Use it to spot existing channel ids and Feishu identity conflicts (`ident.appId`); duplicate id or duplicate identity is rejected by the CLI with `CONFLICT` (Telegram identity is the secret, which is never echoed, so rely on the CLI check rather than listing).
  - `sunshinex projects list --json` -> `{ok, entries}` registered project roots (`entries[].root`, local absolute paths or `ssh://...` remote roots) for the `root` choice; `auto` remains the default.
  - `sunshinex providers list --json` -> `{providers, choices}`; a channel model override must be in `choices[].id` (qualified `<provider>/<model>`). `providers list` defaults to project scope; pass `--scope=global` for the global list when not validating against a project root. Treat raw output as secret (choices/providers may echo API keys) and never paste it.
  - `sunshinex paths --json` -> `specDir` for spec staging and daemon info.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (platform, name, credentials, workspace, runtime controls, admission, session kind, commands), map it to fields and validate:
  - `platform`: ask `feishu` or `telegram`; the CLI usage documents only these two. Recommend Feishu quick-create (no manual credentials; the user authorizes through a link).
  - `name` (optional): trimmed, at most 80 characters (longer names are rejected by validation); omitted/empty means unnamed and the UI falls back to the platform name. Feishu quick-create may backfill the name from the bot ID after a successful connection test.
  - Credentials:
    - Feishu quick-create: none typed; obtained automatically by the Device Flow authorization. The quick-create spec must NOT contain `secret` or `appId` (`SPEC_INVALID`), its `platform` must be omitted or `"feishu"`, and quick-create commands reject `--platform`, `--secret`, and `--app-id`.
    - Feishu manual: `--app-id=<id>` plus `--secret=<app secret>` (both are needed for a working channel; a missing secret fails connection test/launch with a not-configured error). `appId` is stored only for Feishu under `ident.appId`.
    - Telegram: `--secret=<bot token>`.
  - `root`: `auto` (default; chat-dedicated workspace) or a registered project root from `projects list --json` (`entries[].root`). Choose from the discovered list; the CLI does not verify registration.
  - Runtime controls:
    - `mode`: `read-only` (default), `acceptEdits`, or `full-access`. Choosing `full-access` requires a strong warning and an explicit second risk confirmation from the user in addition to the create confirmation: explain that chats can execute commands and modify files without approval prompts.
    - `model`: leave blank to follow the global default; when set, it must be `choices[].id` from `providers list`. If the user names a model that is not in choices, explain and list the available models or suggest `provider-creator`; do not silently substitute.
    - `effort`: leave blank to follow the global default; when set, it must be one of the seven levels `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` (an invalid value is rejected).
  - `allow`: `first-user` (default; the first sender binds as the owner), `list` (custom allow-list), or `all` (anyone; warn about open access). With `list`, gather at least one user ID (or chat ID) from the user before creating, because an empty list admits nobody. CLI flags: `--allow=<kind>`, repeatable `--allow-user-id=<u>`, repeatable `--allow-chat-id=<c>`. In a spec, `allow` may be a kind string or an object `{kind, userIds?, chatIds?}`; spec values take precedence over flags.
  - `sessionKind`: `standard` (default, omit it) or `sunx` (each chat runs a Sunx orchestration session). Use `--session-kind=sunx` or spec `sessionKind: "sunx"`; any other value is rejected. `charter` applies only when `sessionKind` is `sunx`.
  - `charter`: optional Sunx charter text; stored verbatim and not trimmed, at most 20000 characters. Provide it as spec `charter` or via `--charter-file=<path>` (path on the CLI host; in a remote session put the text in the spec instead). Without `sessionKind: "sunx"` it has no effect, so only offer it for Sunx channels.
  - `commands`: open chat command subset. Omitted means all built-in chat commands open; an explicitly empty list means none (free chat only). Provide a CSV via `--commands` or a string array in the spec (`commands` is validated as a comma-separated string or an array of strings). Entries must come from the built-in catalog: `/help`, `/stop`, `/new`, `/status`, `/workspace`, `/model`, `/effort`, `/compact`, `/context`, `/memory`, `/memory-rm`, `/memory-gc`, `/memory-on`, `/memory-off`, `/skills-list`, `/agents-list`, `/teams-list`; unknown entries are rejected. On Windows Git Bash, leading `/` values passed as flags such as `--commands=/help,/stop` can be rewritten by MSYS path conversion into Windows paths; prefer the spec `commands` array (for example `"commands": ["/help", "/stop"]`) in Windows sessions.
  - If an idea is invalid (unsupported platform, invalid mode/effort/sessionKind/command, over-long name, model not in choices, existing identity conflict), explain why and offer valid alternatives; for an identity conflict offer `channels update <id>` instead of adding a duplicate.
- If the user gave no idea, present the options once with recommended defaults and let the user choose, adjust, or say "use defaults": platform Feishu with quick-create, name blank, root `auto`, mode `read-only`, model/effort blank (follow global), allow `first-user`, sessionKind standard, commands all open. Ask only for missing required values (platform and credentials when not using Feishu quick-create).

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended / inherited): platform, name, credential source (Feishu quick-create authorization / Feishu manual appId + secret masked / Telegram bot token masked), root, mode (with a strong warning and second explicit risk confirmation for `full-access`), model/effort (inherited vs specified), allow (including user/chat IDs; warnings for `all` and for empty `list`), sessionKind (standard or sunx) and charter summary, commands (all vs subset), and the fact that the channel is enabled immediately and takes effect on add. For Feishu quick-create, explain that the next step is opening an authorization link and approving the app in Feishu. Wait for explicit confirmation before any write.

## 3. Execute

### Feishu quick-create (preferred)

1. Build the channel config without credentials and write it to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`, regular file, filename `^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$`, max 1 MB). Allowed spec keys are `id, name, secret, appId, root, mode, model, effort, allow, sessionKind, charter, commands, platform`, but for quick-create `secret` and `appId` are forbidden and `platform` must be omitted or `"feishu"`; there is no `enabled` key. `id` is optional (pins the channel id; otherwise generated). A single-entry wrapper `{channels: [{...}]}` is also accepted. In a remote workspace session, write the spec with `write host:'local'` to an absolute daemon-host path under `specDir` and run commands with `exec host:'local'`.
2. `sunshinex channels quick-create begin --spec-file=<abs> --json`
   - `begin` accepts only `--spec-file`, `--json`, and `--consume-spec`; it does not accept channel flags (`--name`, `--platform`, etc. are rejected), and `--spec-file` may only accompany `--json` and `--consume-spec`. It validates the spec and never consumes the spec file (leave `--consume-spec` for `finish`).
   - Output: `{ok: true, deviceCode, userCode, verifyUrl, expiresInSeconds, intervalSeconds}`. An upstream Feishu failure returns an error with exit code 1.
3. Immediately send the user a message with the clickable Markdown link `[Authorize Feishu app](<verifyUrl>)` using the returned `verifyUrl` verbatim (never invent or edit the URL), plus the `userCode` and expiry in `expiresInSeconds`. Ask the user to open the link and approve in Feishu.
4. `sunshinex channels quick-create finish <deviceCode> --spec-file=<abs> --consume-spec --json`
   - `finish` accepts `--spec-file` alongside only `--json`, `--consume-spec`, `--timeout=<sec>` (default 300, clamped 30..600), and `--interval=<sec>` (default 2); it cannot be combined with channel resource flags, and `--platform`/`--secret`/`--app-id` are rejected for quick-create. Pass `--consume-spec` so the spec is deleted after reading.
   - `finish` pre-validates the spec with placeholder credentials, checks id conflicts, then polls until the terminal state and creates the channel automatically. Success output: `{ok: true, id, name, platform: "feishu", appId, test}`; neither the output nor any text includes the appSecret, so never print or store it. The daemon runs a best-effort connection test; a failed test does not roll back the created channel. With `--consume-spec`, the spec is deleted when `finish` reads it (before polling), so rewrite the spec file if a retry is needed.
   - On `QUICK_CREATE_DENIED`, `QUICK_CREATE_EXPIRED`, `QUICK_CREATE_TIMEOUT`, `QUICK_CREATE_ERROR`, or `CONFLICT`, explain the cause and offer a retry with a fresh `begin` (a new authorization link); expired or denied links cannot be reused.

### Telegram or manual Feishu fallback

Use this when the platform is Telegram, the user declines quick-create, or quick-create is unavailable.

- Simple form:
  `sunshinex channels add --platform=<feishu|telegram> [--name=<n>] --secret=<s> [--app-id=<id>] [--root=auto|<root>] [--mode=<read-only|acceptEdits|full-access>] [--model=<m>] [--effort=<e>] [--allow=first-user|list|all] [--allow-user-id=<u>]... [--allow-chat-id=<c>]... [--session-kind=sunx] [--charter-file=<path>] [--commands=<csv>] --json`
- Spec form: write `{platform, name?, secret?, appId?, root?, mode?, model?, effort?, allow?, sessionKind?, charter?, commands?, id?}` to `<specDir>/<file>.json` and run:
  `sunshinex channels add --spec-file=<abs> --consume-spec --json`
  Allowed spec keys are `id, name, secret, appId, root, mode, model, effort, allow, sessionKind, charter, commands, platform`. `--spec-file` is mutually exclusive with channel flags (only `--json` and `--consume-spec` may accompany it); unknown keys are rejected with `SPEC_INVALID`. `allow` may be a kind string or `{kind, userIds, chatIds}`; `commands` may be a CSV string or an array of strings (prefer the array on Windows Git Bash, e.g. `["/help", "/stop"]`, to avoid MSYS rewriting leading-`/` flag values); `charter` takes effect only with `sessionKind: "sunx"`.
- A successful add returns `{ok: true, id, platform, name?}`. Validation failures return `{ok: false, code: "INVALID", error: "channel validation failed", warnings: [...]}` with exit code 1 (for example bad platform/mode/allow/effort/sessionKind, over-long name, unknown commands); `CONFLICT` means a duplicate channel id or identity; `INVALID_ARG` means a missing `--platform` or `--spec-file` combined with flags; `SPEC_INVALID` means a bad spec. Read `code`/`error` and fix the arguments; never bypass the CLI.

## 4. Verify and hand over

- Run `sunshinex channels test <id> --json`: a dry-run connection test that does not disturb the live channel. Result is `{ok: true, botId?}` or `{ok: false, error, code?}` (`code: "not-found"` for an unknown channel id). In `--json` mode a failed test is a diagnostic result and still exits 0; only argument or daemon failures return an error with exit 1.
- Run `sunshinex channels permissions <id> --json`: permission self-check result `{ok: true, rows: [{scope, label, required, granted, fallback}]}` (platforms without a permission probe, such as Telegram, return `rows: []`) or `{ok: false, rows: [], error}` when the channel is unknown, the secret is missing, or the probe fails; diagnostic exit 0. Report each required-but-not-granted row and its fallback so the user can grant missing Feishu permissions.
- Report id, platform, name, mode, model/effort (specified or inherited), allow, sessionKind, commands summary, the connection test result, and the permissions summary; never report secrets or the appSecret. Mention that the channel takes effect immediately, how to change it (`channels update <id> ... --json` with the same channel flags or `update <id> --spec-file=<abs>`, `channels remove <id> --json`, or the app's Channels settings; disabling a channel is only available in the app because this CLI has no enable/disable flag and `update` preserves `enabled`). `channels list --json` redacts stored secrets (reports only `hasSecret`), so it is safe to summarize without echoing credentials. Ask the user to accept or request changes.
