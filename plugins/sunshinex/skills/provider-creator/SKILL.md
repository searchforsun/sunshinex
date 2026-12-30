---
name: provider-creator
description: >-
  Guide the user through adding or updating a model provider and its models with plain-language choices, validation, secret-safe confirmation and verification.
version: 1.1.0
---

# Provider Creator

Add or update a model provider (an endpoint plus API key and the models it serves) so Sunshinex can use those models. Work through the CLI silently; the user only sees plain-language choices and results.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.pane.providers,provider.pane.title,common.field.name,provider.field.baseUrl,provider.field.apiKey,provider.section.models,provider.action.addModel,provider.field.modelId,provider.field.displayName,settings.key.contextWindow,provider.field.maxOutputTokens,provider.aria.imageInput,provider.aria.videoInput,provider.field.params,provider.field.defaultEffort,settings.key.reasoningEffort,provider.field.defaultTier,settings.level.small,settings.level.medium,settings.level.large,common.action.enable,common.status.disabled,agent.scope.global,agent.scope.project,provider.tip.keyConfigured,provider.tip.keyMissing,common.action.testConnection` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for providers and models. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Generate an id or name from the display name when the CLI needs one; show an id only when the user supplied it or explicitly asks for it.
- Never echo an API key in the confirmation, report, final reply, or quoted command output. Always show only whether a key is configured.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex providers list --scope=global --json --redact` - existing providers and active model choices. Always pass `--redact`; never request or quote unredacted values. Present providers by display name and models by `displayName || model` together with their provider name; keep bare model keys and composite choice ids internal.
  - `sunshinex paths --json` - locate where temporary spec files are staged.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want (provider name, base URL, API key, models, limits, input types, reasoning effort, default reasoning level, extra parameters, enabled), map it to those options and validate:
  - A provider needs a display Name and a Base URL; an API key is optional when the endpoint needs none.
  - Each model needs its real model name that the endpoint expects. Never invent model names, context/output limits, input types, default reasoning level, reasoning effort or extra parameters; when the user does not know a value, leave it unset and say so. Leave the model list empty when the user has no model name yet; they can add models later.
  - Optional per-model details: Display name, Context window, Max output tokens, Image input, Video input, Default reasoning effort, and a default reasoning level (Small, Medium, Large). Extra parameters are only for advanced users who have a specific JSON object to send.
  - If the user's idea conflicts with the rules (empty base URL, duplicate model within a provider, invalid limit, reserved extra parameter, unknown reasoning level), explain the conflict plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the provider fields once with recommended defaults and let the user choose, adjust, or accept the recommendations: Global scope, key provided if the endpoint requires one, models listed by the names the user knows, optional limits/input types/effort left unset unless the user knows the facts, enabled. Ask only for the missing essentials (provider display Name, Base URL, and model names if they have them; API key if required).
- A provider has no permission, tool or agent-behavior fields; do not invent any.
- Generate the internal provider name from the user's display name if they did not supply one; show the chosen Name in the confirmation. If an existing provider has the same name, ask whether to update it.

## Modifying an existing provider or model

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the provider by display name and models by display name in `sunshinex providers list --scope=global --json --redact`; map names to internal identifiers yourself.
- Editable: provider Base URL, API key, Enabled, Context window, Reasoning effort, Image input; per model Display name, limits, input types, Reasoning effort, Default reasoning level, More parameters; add/remove/reorder models.
- Fixed: provider name and model identifier cannot be renamed in place (remove and re-add; warn about references if needed); scope cannot be moved in place.
- Underlying support: `sunshinex providers set` patches provider fields; `providers model add|remove|move` manages models; `providers key` updates keys; `providers remove` removes a provider.
- Flow: show current provider/model settings with key status hidden; explain recommended change; confirm before/after; apply; verify with list and connectivity test; report the result.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: provider Name, Base URL, API key status (Key configured / No key configured, never the value), each model by Display name (show Model ID only when the user supplied it or asks), the optional details the user chose, Enable, and where it applies (Global or Project). If Project scope is selected, explain plainly that project-level settings replace the global provider list inside that project and recommend Global unless the user specifically wants a project override.
Say that the change takes effect immediately without restarting: new providers and models appear in the model picker (including in this conversation) and can be used from the next message. Explain that the connectivity check talks to the endpoint without generating text, while a model test sends a real request that may be billed; ask separately before running any paid test. Wait for explicit confirmation before writing anything.

## 3. Create or update (internal)

- Default to global scope (`--scope=global`; `providers add`, `set` and `model` default to project scope, so always pass it). Project scope requires a local workspace project root (`--scope=project --root <local dir>`), and a project-level provider list hides the global list there.
- Simple form:
  `sunshinex providers add <name> --base-url=<url> --models=<m1,m2> --api-key=<key> --scope=global --json`
  Optional flags: `--context-window=<n>`, `--reasoning-effort=<level>`, `--supports-images`, `--no-supports-images`. `--api-key` is for the simple form only; prefer the spec file for secrets. `--models` is an ordered comma list where order becomes the default choice order.
- Preferred spec form for secrets, per-model details, parameters or disabled entries: write `{name, scope, root?, baseUrl, apiKey?, enabled?, contextWindow?, reasoningEffort?, supportsImages?, models: [{model, displayName?, enabled?, contextWindow?, maxOutputTokens?, supportsImages?, supportsVideo?, reasoningEffort?, tier?, params?}]}` to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) and run:
  `sunshinex providers add <name> --scope=global --spec-file=<abs> --consume-spec --json`
  Unknown fields are rejected; `--spec-file` cannot be combined with the resource flags. The spec is deleted after it is read. Adding an existing provider patches the fields provided; a provided models list replaces the whole model group, so use model add/remove to change one model.
- Add one model without replacing the group:
  `sunshinex providers model add <provider> <model> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<level>] [--tier=small|medium|large] [--params-file=<path>] --scope=global --json`
  (`--params-file` points to a JSON object file on the CLI host; duplicate model names are rejected.)
- Incremental updates: `sunshinex providers set <name> --base-url=<url> --api-key=<key> --scope=global --json` (or `--spec-file`); remove a model with `providers model remove <provider> <model> --scope=global --json`; remove a provider with `providers remove <name> --scope=global --json`; reorder with `providers model move <provider> <model> --direction=up|down --scope=global --json`.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never edit `settings.json` by hand.

## 4. Verify and hand over

- Run `sunshinex providers list --scope=global --json --redact` internally and confirm the provider and its models appear with the intended settings. Never echo key values.
- Run `sunshinex providers test <name> --scope=global --json` (a connectivity check; a failed probe is diagnostic and still exits 0). Report the result in plain language: reachable, or what to check about the Base URL/key/network.
- Only if the user agreed to a paid model test, run `sunshinex providers model test <name> <model> --scope=global --json` and report honestly whether it responded, without raw fields or error codes.
- Tell the user: provider display name, model display names, key status (configured or not), where it applies, test result, and that it is available immediately without a restart (including in this conversation from the next message). If the user asked for the id or model identifier, include it; otherwise do not list internal ids or paths.
- Explain how to change it later: ask in chat or use the localized Models & providers settings page (edit, test, disable or remove). Ask the user to accept the result or request changes.

## Related creator skills

- agent-creator - give a subagent role a model from this provider.
- sunx-creator - choose a model from this provider for a Sunx session.
- channel-creator - set a default model for an IM channel.
- voice-creator - configure a separate speech-to-text endpoint and key.
