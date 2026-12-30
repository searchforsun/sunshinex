---
name: custom-domain-creator
description: >-
  Guide the user through configuring and enabling a Cloudflare custom-domain tunnel for remote access in plain language, with setup prerequisites, safe token handling and verification.
version: 1.1.0
---

# Custom Domain Creator

Set up a fixed public HTTPS address (custom domain) for remote access through a Cloudflare Tunnel. Work through the CLI silently; the user only sees plain-language choices, prerequisite steps and results.

The app stores only the custom domain and tunnel token on this computer and runs the Cloudflare tunnel connector. Creating the Cloudflare account, domain, tunnel and published route stays in the Cloudflare dashboard and is not performed by the app.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=expose.title.remoteAccess,expose.label.customDomain,expose.title.customDomainTunnel,expose.action.configureCustomDomain,expose.label.cloudflareToken,expose.label.localServiceUrl,expose.aria.customDomainSwitch,expose.title.disableCustomDomain,expose.action.refreshLink,expose.aria.stopRemote,expose.action.enableRemote,expose.title.phoneScan,expose.label.openOnPhone,expose.status.phoneConnected,expose.aria.setupGuide,common.action.save,common.action.retry` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself. Brand names such as Cloudflare stay as they are.
- Never echo the tunnel token (not even part of it) in the confirmation, report, quoted output or final reply. Say only that a token is configured (hidden). Show CLI output only through sanitized results; tokens are never printed by the CLI.
- Internal ids, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- If the app is not running, tell the user to open the Sunshinex desktop app and try again; never show an internal daemon error.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and check prerequisites

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex paths --json` - check that the app is running and read the local service address. Translate it as the Local service URL (for example `http://localhost:<port>`); this is what the Cloudflare route must point to. If the app is not running, stop and ask the user to open it.
  - `sunshinex expose status --json` - current remote access state: off, starting, running, or failed; whether a custom domain is saved and enabled; the current link; whether a phone is connected. Present this in plain language and preserve an existing configuration unless the user asks to replace or clear it.
  - Remote workspace: run both commands with `exec host:'local'`.
- If the user already described what they want (domain, token or install command, whether to turn it on), map it to those choices and validate:
  - Custom domain is the hostname (for example `sunshinex.example.com`). The app removes any scheme, path or port and lowercases it; an invalid hostname is rejected, so explain and ask for a corrected domain without silently substituting one.
  - Token is the Cloudflare tunnel connector token, or the full Cloudflare install command copied from the dashboard (the token is extracted from it). It must not be empty. Never show it back.
  - Enable now: whether to turn on the custom-domain switch and start the tunnel right away (recommended once prerequisites are ready).
  - There are no model or permission fields; do not invent any. Preserve existing configuration unless the user asks to replace or clear it.
- Check the manual prerequisites with the user before writing anything:
  1. The user has a Cloudflare account.
  2. The domain is managed by Cloudflare (its nameservers point to Cloudflare).
  3. A Cloudflare Tunnel exists and the user has its connector token.
  4. A published application / public hostname route in that tunnel maps the chosen custom domain to the Local service URL shown from discovery.
  If anything is missing, give concise step-by-step instructions for the missing items and pause; do not claim the tunnel works and do not write configuration until the user confirms everything is ready.
- If the user gave no idea, ask for the Custom domain, the Cloudflare tunnel token or full install command, and whether to enable it now; then run the prerequisite check and show the Local service URL.

## Modifying existing remote access settings

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- Read current state with `sunshinex expose status --json` and the Local service URL with `sunshinex paths --json`.
- Editable: Custom domain host, Cloudflare tunnel token (replace), Enable/Disable custom domain, Start/Stop remote access, Refresh link, clear saved configuration.
- Fixed: the saved token is never readable back; the Cloudflare account, tunnel and published route are changed in the Cloudflare dashboard, not by this CLI.
- Underlying support: `sunshinex expose config` updates host/token (or clears); `expose enable --start|disable|start|stop|refresh` controls state.
- Flow: show current domain (token hidden), Remote access state and Local service URL first; explain recommended change and public exposure impact; confirm before/after; apply; verify status; report the result.

## 2. Confirm before saving

Show one short confirmation list using the localized labels: Custom domain, token status (configured and hidden; never print token characters), Local service URL, the current Remote access state in plain language, and whether enabling will run now. Include:
- the public exposure warning: enabling makes the app reachable from the internet through Cloudflare; access is still guarded by the app's remote-access credential, but treat it as public exposure and confirm the user accepts it;
- that the tunnel restarts when the custom domain is switched on;
- that the configuration and token are stored on this computer only, while the Cloudflare route setup stays in the Cloudflare dashboard.
Say that the change takes effect immediately without a restart and that the Remote access status refreshes automatically in the app. Do not show paths, source labels, raw fields or command output. Wait for explicit confirmation before writing anything.

## 3. Save and enable (internal)

1. Save the custom-domain configuration:
   `sunshinex expose config --host=<domain> --token=<token-or-install-command> --json`
   This normalizes and saves the domain and token but does not enable the custom-domain switch by itself (a first save leaves it off; changing the configuration does not flip it). Read the sanitized result internally.
2. Enable and start only when the user confirmed enabling:
   `sunshinex expose enable --start --json`
   Always pass `--start` here so a stopped tunnel starts (without it, enabling does not start a stopped tunnel). The command waits for the tunnel to settle at running or failed and returns the status summary.
- If the user only wants to save the configuration for later, stop after step 1 and say it is saved but disabled.
- Controls and recovery (use internally or explain to the user in plain language):
  - Disabling the custom domain switches the custom-domain mode off; if the tunnel is running, it restarts and falls back to a temporary link. It requires a saved custom domain.
  - Stopping remote access turns the tunnel off completely; starting turns it back on; refreshing the link invalidates the current link and QR code immediately.
  - Clearing the saved domain and token does not stop a running tunnel; stop remote access as well if the goal is to end exposure.
  - Run remote-workspace commands with `exec host:'local'`.
- On failures, read the cause internally and explain it plainly: missing domain or token, malformed hostname, no saved custom domain yet, or the app not running. Never show codes, raw errors or storage paths.

## 4. Verify and hand over

- Run `sunshinex expose status --json` internally and confirm the outcome:
  - When enabled, the saved custom domain matches the configured domain, custom-domain mode is on, remote access is running, and the public link is `https://<the custom domain>` once the tunnel connects.
  - If remote access failed, explain in plain language and suggest checking the tunnel token, the Cloudflare tunnel status, and that the published route targets the Local service URL. Do not claim success.
  - If the user skipped enabling, say the configuration is saved and currently disabled.
- Tell the user: the public address (or that it is saved and off), the Local service URL that the Cloudflare route must target, that configuration and token stay on this computer only and the token was not shown, that the change takes effect immediately and Remote access refreshes automatically in the app, and how to change or turn it off later (ask in chat or use the localized Remote access settings: update the domain/token, enable or disable the custom domain, refresh the link, or stop remote access). Do not show tokens, paths, raw fields or command output. Ask the user to accept the result or request changes.

## Related creator skills

- channel-creator - connect a chat app so the workspace can also be used from outside without exposing the app directly.
- sunx-creator - create Sunx sessions that can be driven remotely once remote access is on.
