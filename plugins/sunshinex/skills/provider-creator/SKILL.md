---
name: provider-creator
description: >-
  Add or update a model provider and its models via CLI; use when configuring providers, keys, or limits.
version: 1.0.0
---

# Provider Creator

Create or update a model provider entry (`settings.json` `providers` array) through `sunshinex providers` — never edit `settings.json` by hand. Default to `--scope=global`; `providers add`, `set`, and `model` subcommands default to project scope, so always pass `--scope=global` explicitly. A project-level `providers` key shadows the global list entirely (even an empty array); warn the user before choosing project scope. Project scope targets a local project root (`--scope=project --root <abs local dir>`, default cwd) and writes `<root>/.sunshinex/settings.json`; global writes the user config `settings.json` (default `~/.sunshinex/settings.json`).

Never echo the API key: do not print it in the confirmation, report, final reply, or quoted command output. Always pass `--redact` with `providers list --json` (`sunshinex providers list --scope=global --json --redact`): it omits inline `apiKey` values from both `providers` and `choices` and keeps `apiKeyPresent`; plain `--json` without `--redact` preserves the legacy key echo and must not be pasted into the conversation. The non-JSON table shows only key `set`/`-`. Prefer the spec-file form for keys (the spec is consumed after reading) or `--api-key=<key>` for the simple form.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex providers list --scope=global --json --redact` — output is `{providers, choices}` with inline `apiKey` values omitted (use `--redact`; plain `--json` echoes keys). `providers` mirrors the file structure (source fields `name`, `baseUrl`, optional `enabled`, `contextWindow`, `reasoningEffort`, `supportsImages`, `apiKeyPresent`, `origin`, and `models[]`); `choices` is the flattened active list (`id` = `<provider>/<model>`, effective `contextWindow`/`reasoningEffort`/`supportsImages` with model value over source default, plus `tier` and `params`). Use it to detect name/model conflicts and inspect defaults.
  - `sunshinex paths --json` — get `specDir` (where spec files are staged).
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (provider name, base URL, key, models, limits, modalities, effort, tier, params), map it to fields and validate against the real rules:
  - `name` must be non-empty and unique unless the user confirms updating the existing provider (`add` upserts: on an existing name it patches provided fields, and a provided `models` list or `--models` replaces the whole model group — append one model with `providers model add`).
  - `baseUrl` must be non-empty; a new provider requires `baseUrl`. The flag form also requires a non-empty comma-separated `--models` list; the spec form accepts an omitted/empty `models` array (the source then contributes no choices until a model is added).
  - Model names must be non-empty and unique within a provider. Source-level `contextWindow`, `reasoningEffort`, and `supportsImages` act as defaults for models; model-level values override them. `tier`, `displayName`, `maxOutputTokens`, `supportsVideo`, and `params` are model-level only.
  - `contextWindow` and `maxOutputTokens` must be positive numbers (`maxOutputTokens` a positive integer; `model test` additionally requires an integer `contextWindow >= 100` and rejects `maxOutputTokens >= contextWindow`).
  - `tier` is one of `small|medium|large`; `reasoningEffort` is one of `none|minimal|low|medium|high|xhigh|max`.
  - `params` must be an object and must not use protocol reserved keys `model`, `messages`, `tools`, `tool_choice`, `stream`, `stream_options`; values must be JSON-compatible (finite numbers, max nesting 8).
  - `enabled` is a boolean (source- and model-level, default on). No CLI flag sets `enabled`: use a spec (`providers add --spec-file` or `providers set --spec-file` for the source; a provider spec `models` array for a model entry) or the GUI settings page.
  - Model entry fields: `model` (required), `displayName`, `enabled`, `contextWindow`, `maxOutputTokens`, `supportsImages`, `supportsVideo`, `reasoningEffort`, `tier`, `params`.
  Do not invent context/output limits, modalities, tier, effort, or model IDs. When the user does not know a value, leave it unset and say so. If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present the fields once with recommended defaults and let the user choose, adjust, or say "use defaults": global scope, `enabled` left at default, limits/modalities/tier/effort left unset unless the user knows the model facts, `params` omitted, key provided by the user if the endpoint needs one. Ask for missing required values (provider name, base URL, model names, key). Mark any example model ID as an example, never as a fact.
- Provider entries have no permission, tool, or behavior fields; do not invent them.

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended): provider name, base URL, key masked, scope, and each model row (model, displayName, limits, modalities, effort, tier, params). Include the project-scope shadowing warning when project scope is chosen and note that writes hot-reload the model layer (new choices appear without restarting). Explain that `providers test` is a connectivity probe (`GET <baseUrl>/models`, no completion) while `providers model test` sends a real completion request that may be billed and also sends a vision test when `supportsImages` is set — ask separately before running `model test`. Wait for explicit confirmation before any write.

## 3. Execute

- Simple form:
  `sunshinex providers add <name> --base-url=<url> --models=<m1,m2> --api-key=<key> --scope=global --json`
  Optional flags: `--context-window=<n>`, `--reasoning-effort=<level>`, `--supports-images` (or `--no-supports-images`). `--models` is an ordered comma list (order is priority; choices order is providers order then models order, and the default choice is `choices[0]`).
- Full/spec form (preferred for secrets, per-model fields, params, or `enabled`): write `{name, scope, root?, baseUrl, apiKey?, enabled?, contextWindow?, reasoningEffort?, supportsImages?, models: [{model, displayName?, enabled?, contextWindow?, maxOutputTokens?, supportsImages?, supportsVideo?, reasoningEffort?, tier?, params?}]}` to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`) and run:
  `sunshinex providers add <name> --scope=global --spec-file=<abs> --consume-spec --json`
  Unknown spec keys are rejected (`SPEC_INVALID`); `--spec-file` is mutually exclusive with the resource flags (`--base-url`, `--models`, `--context-window`, `--reasoning-effort`, `--api-key`, `--supports-images`/`--no-supports-images`; only `--scope`, `--root`, `--json`, `--consume-spec` may accompany it); a positional name must match spec `name` when both are present. `--consume-spec` deletes the spec after reading.
- Add or update one model without replacing the group:
  `sunshinex providers model add <provider> <model> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<level>] [--tier=small|medium|large] [--params-file=<path>] --scope=global --json`
  (`model add` has no `--spec-file`; `--params-file` is a JSON object file resolved on the CLI host; duplicate model names are rejected.)
- Incremental provider patch: `sunshinex providers set <name> --base-url=<url> --api-key=<key> --scope=global --json` (or `--spec-file`); remove a model or provider with `providers model remove <provider> <model> --scope=global --json` / `providers remove <name> --scope=global --json`; reorder with `providers model move <provider> <model> --direction=up|down --scope=global --json`.
- Remote workspace: write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing files directly.

## 4. Verify and hand over

Run `sunshinex providers list --scope=global --json --redact` and confirm the provider and models appear with the expected fields; never echo `apiKey` values. Run `sunshinex providers test <name> --scope=global --json` (model-list probe): result is `{ok:true, count?}` or `{ok:false, status? | error?}`; in `--json` mode a failed probe is diagnostic and exits 0, while a missing provider returns an error envelope and exit 1. Only if the user agreed to a paid test, run `sunshinex providers model test <name> <model> --scope=global --json` (`{ok:true, contextWindow?, image}` or `{ok:false, stage, error, status?}`; diagnostic failure in `--json` mode exits 0, missing provider/model exits 1) and report the result honestly. Report the provider name, scope, base URL, models, probe result, that provider writes hot-reload the model layer, and how to change it (`providers set`, `providers model add|remove|move`, `providers remove <name> --scope=global`, `providers key <name> --scope=global` in an interactive TTY). Ask the user to accept or request changes.
