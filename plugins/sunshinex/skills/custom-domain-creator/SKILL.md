---
name: custom-domain-creator
description: >-
  Configure and enable a Cloudflare custom-domain tunnel via CLI; use when exposing the app on a custom domain.
version: 1.0.0
---

# Custom Domain Creator

Configure a Cloudflare custom-domain tunnel through `sunshinex expose` and `sunshinex paths` (requires a running app daemon; if a command fails with `NO_DAEMON`, tell the user to open the desktop app or run `sunshinex serve`). The app only stores the custom host + tunnel token on this machine and runs the cloudflared tunnel; Cloudflare account, domain, nameserver, tunnel, and published-route setup is manual in the Cloudflare dashboard and is not performed by the app. Never echo the tunnel token: CLI output is sanitized (no `token` or `customToken` is printed). In a remote workspace session, run every `sunshinex` command with `exec host:'local'`.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex paths --json` -> `{ok, configDir, specDir, skillsDir, pluginsDir, daemon}`; `daemon` is `null` or `{port, pid, source, alive}`. Use `daemon.port` to derive the local service URL `http://localhost:<port>` (the daemon listens on loopback). If `daemon` is null or `alive` is false, tell the user to open the app or run `sunshinex serve` and stop.
  - `sunshinex expose status --json` -> `{ok, status, url?, error?, customHost?, customEnabled?, phoneConnected?}`; `status` is one of `off`, `starting`, `running`, `failed`. `customHost`/`customEnabled` show any saved custom-domain configuration and switch state; preserve existing configuration unless the user asks to replace it.
  - Remote workspace: run both commands with `exec host:'local'`.
- If the user already gave an idea (domain, token or install command, whether to enable), map it to fields and validate:
  - `host`: the custom domain hostname (for example `sunshinex.example.com`). The daemon normalizes it by stripping the scheme, path, and port and lowercasing; an invalid hostname is rejected with `invalid hostname`. It must be a host on the Cloudflare-managed domain.
  - `token`: the Cloudflare tunnel connector token, or the full `cloudflared ... service install ...` command copied from the Cloudflare dashboard. The CLI extracts the first `eyJ...` token (at least 20 characters after `eyJ`); if no match it uses the trimmed raw input. The token must be non-empty.
  - Enable choice: whether to turn on the custom-domain switch and start the tunnel now (recommended when the prerequisites are ready).
  - There are no model or permission fields; do not invent any. Preserve existing configuration unless the user asks to replace or clear it.
  - If the idea is invalid (empty token, obviously malformed hostname), explain why and ask for a corrected value; do not silently substitute a host or token.
- Prerequisite check with the user before any write (all manual on Cloudflare side):
  1. The user has a Cloudflare account.
  2. The domain is hosted on Cloudflare (its nameservers are delegated to Cloudflare).
  3. A Cloudflare Tunnel exists (Zero Trust dashboard > Networks > Tunnels) and the user has its connector token.
  4. A published application / public hostname route in that tunnel maps `<host>` to the local service URL `http://localhost:<port>` (port from `paths --json` `daemon.port`).
  If any prerequisite is missing, present concise step-by-step instructions for the missing items and pause; do not claim the tunnel works and do not write config until the user confirms the prerequisites are ready.
- If the user gave no idea, ask for the custom domain host and the Cloudflare tunnel token (or full install command), and whether to enable it; run the prerequisite check and show the local service URL derived from `paths --json`.

## 2. Confirm

Show a table with source labels (user-specified / validated idea / existing configuration): host, token status masked (for example `provided (hidden)`; never print any token characters), service URL `http://localhost:<port>`, current tunnel state (`status`, `customHost`, `customEnabled`, `url`), and whether enabling will run now. Include the public exposure risk: enabling makes the app reachable from the internet through Cloudflare (access is still guarded by the app's expose token/cookie, but treat it as public exposure and confirm the user accepts it), the tunnel restarts when the custom domain is switched on, and the configuration/token are stored on this machine only (`expose-state.json` on the daemon host) while the Cloudflare route setup stays in the Cloudflare dashboard. Wait for explicit confirmation before any write.

## 3. Execute

1. Save the custom-domain configuration:
   `sunshinex expose config --host=<domain> --token=<token-or-install-command> --json`
   - This normalizes and saves `customHost` and the extracted token, but does not enable the custom-domain switch by itself (the first save leaves `customEnabled` false; changing config does not flip it). Output is the sanitized summary `{ok, status, url?, error?, customHost?, customEnabled?, phoneConnected?}`.
2. Enable and start (only when the user confirmed enabling):
   `sunshinex expose enable --start --json`
   - This sets the custom-domain switch on and starts or restarts the tunnel because `--start` is passed; `expose enable` without `--start` does not start a stopped tunnel, so always pass `--start` here. The command waits for the tunnel to settle at `running` or `failed` and prints the status summary.
- Controls and rollback:
  - `sunshinex expose disable --json` switches the custom-domain mode off (`customEnabled=false`); if the tunnel is currently running, the command restarts it, so exposure falls back to the quick tunnel (random trycloudflare URL) instead of stopping. It requires a saved custom host and fails with `custom domain not configured` after `expose config --clear`.
  - `sunshinex expose stop --json` stops the tunnel completely (status `off`).
  - `sunshinex expose start --json` starts the tunnel again.
  - `sunshinex expose config --clear --json` clears the saved host/token and resets `customEnabled` to off; it does not stop a running tunnel, and `expose disable` will then fail `custom domain not configured`, so use `expose stop --json` to end exposure.
  - `sunshinex expose status --json` reports the current state.
- Errors: `INVALID_ARG` for missing host/token or an empty token; HTTP errors for `invalid hostname`, `tunnel token required`, or `custom domain not configured` (run `expose config` first; `expose disable` also requires a saved custom host, so it fails after `expose config --clear`); `NO_DAEMON` when the app is not running. Read `code`/`error` and correct without bypassing the CLI.
- Remote workspace session: run the commands with `exec host:'local'`.
- If the user only wants to save configuration for later, stop after step 1 and tell them configuration is saved but disabled.

## 4. Verify and hand over

Run `sunshinex expose status --json` and confirm the result: when enabled, `customHost` matches the configured host, `customEnabled` is `true`, and `status` is `running` with `url` equal to `https://<host>` (the named-tunnel URL appears once cloudflared registers a connection). If `status` is `failed`, report `error` and suggest checking the tunnel token, the Cloudflare tunnel status, and that the published route targets `http://localhost:<port>`. If the user skipped enabling, report that the configuration is saved and state whether `customEnabled` is on or off (a first save is off). Report the public URL, the service URL the Cloudflare route must target, that the config/token live on this machine only and the token was not echoed, and how to change or turn it off (`expose config` to update the host/token, `expose enable --start` to re-enable, `expose disable` to switch back to the quick tunnel, `expose stop` to stop exposure, `expose config --clear` to clear the saved host/token without stopping a running tunnel). Ask the user to accept or request changes.
