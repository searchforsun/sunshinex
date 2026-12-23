---
name: plugin-creator
description: >-
  Create, validate, and enable a Sunshinex plugin: scaffold a plugin package with plugin.json, a stdio MCP server, optional skills, safety declarations, and configuration. Use when the user asks to build a new plugin, turn a tool or script into a plugin, or fix a plugin's manifest, installation path, or discovery.
version: 1.0.0
---

# Plugin Creator

Build a Sunshinex plugin as a directory package containing a `plugin.json` manifest and its backing MCP server, then validate and enable it so a new session can use its tools. Do not edit `settings.json` by hand to register a plugin; the plugin loader and enable/disable flows own that state.

## What a plugin is

A plugin contributes capabilities through three layers:

- Governance: `plugin.json` declares identity, defaults, safety classes, and config schema.
- Protocol: an MCP server communicating over stdio JSON-RPC (`@modelcontextprotocol/sdk` is available in the repo; a plugin can also write a minimal stdio server).
- Backend: the actual implementation (Node script, PowerShell worker, or existing CLI wrapper) spawned by the host.

Plugins contain no code loaded directly into the harness; the harness only reads the manifest and launches enabled MCP servers. A plugin can also contribute one or more skill directories (`skills/<id>/SKILL.md`).

## Where plugins live

- User plugins (global, recommended): `~/.sunshinex/plugins/<plugin-id>/`
- Built-in plugins shipped with Sunshinex: `<package>/plugins/<plugin-id>/` (in an installed app, seeded to `~/.sunshinex/plugins/<plugin-id>/`; do not reuse built-in ids `sunshinex`, `browser-use`, `computer-use`)

The directory name must equal the manifest `id`. A plugin folder is discovered automatically; there is no separate registry file.

## Step 1: Scaffold the package

```text
~/.sunshinex/plugins/hello-tool/
├── plugin.json
├── server.js          # stdio MCP server
├── README.md          # usage, safety rationale, prerequisites (recommended)
└── skills/            # optional
    └── hello-guide/
        └── SKILL.md
```

Use this minimal `plugin.json` (strict JSON: no comments, no trailing commas):

```json
{
  "manifestVersion": 1,
  "id": "hello-tool",
  "name": "Hello Tool",
  "version": "0.1.0",
  "description": "Short description of the capability the plugin adds.",
  "defaultEnabled": false
}
```

Required manifest fields: `manifestVersion` (must be `1`), `id`, `name`, `version`, `description`. `id` and directory name must match `^[a-z0-9]+(-[a-z0-9]+)*$` (lowercase kebab-case).

Optional fields:

- `platforms`: array of Node platform names such as `["win32"]`; omit for all platforms. A mismatch marks the plugin unavailable and hides its tools.
- `defaultEnabled`: initial enabled state when settings has no override (`false` by default).
- `mcpServers`: map of server name to stdio server configuration (below).
- `skills`: array of skill directories relative to the plugin root, typically `["skills"]`.
- `configSchema`: map of config keys to `{ "type": "string", "description": "...", "options": ["a", "b"], "multi": true }` for the settings form.
- `exposedTools`: default short-name list of MCP tools shown in the settings card. The server's tool caps still control what is actually exposed.

Reserved contribution names (`commands`, `hooks`, `agents`, `tools`) are accepted with a warning and ignored in manifest v1.

## Step 2: Declare the MCP server

Add `mcpServers` entries; the key is the server name used in tool names (`mcp__<server>__<tool>`):

```json
{
  "mcpServers": {
    "hello-tool": {
      "command": "node",
      "args": ["server.js"],
      "cwd": ".",
      "env": {},
      "transport": "stdio"
    }
  }
}
```

- `command` is required; `transport` supports only `stdio` in v1 (`http`/`sse` declarations are skipped).
- `cwd: "."` resolves to the plugin root, so relative `args` such as `server.js` or `server/host.js` work from any install path. Prefer `"."` or absolute paths.
- `args` and `env` are optional. `env` overlays the inherited host environment (same keys override host values).
- `configArgs`, `configEnv`, and `configDefaults` map settings config keys into args/env (for example `configDefaults` supplies defaults and `configArgs` expands `{value}` placeholders; boolean `true` appends flag patterns).
- `exposedTools` or tool-level caps determine which tools the settings UI shows; tools not exposed still follow the server's advertised caps.
- Keep the server runnable from the plugin directory with Node's standard library or dependencies bundled into the plugin (for example a single-file esbuild bundle). Do not assume repo `node_modules` exists on user machines.

## Step 3: Declare safety classes

For servers with side effects, add `safety` to the server entry. The guard asks for approval based on these declarations; undeclared tools fall back to generic MCP approval (fail-closed):

```json
"hello-tool": {
  "command": "node",
  "args": ["server.js"],
  "cwd": ".",
  "safety": {
    "act": ["run"],
    "confirm": ["inspect"],
    "observe": ["list"]
  }
}
```

Three classes:

- `act`: side-effecting actions (forced approval in every permission mode; not exempted by full-access; rejected in read-only).
- `confirm`: sensitive reads (approval by default, allowed after "always allow in this session", auto-allowed in full-access).
- `observe`: pure read-only observations (eligible for direct read-only allowance).
- Safety declarations must match tool short names; a malformed `safety` shape skips the whole server contribution rather than silently dropping a promise.

## Step 4: Add skills (optional)

If the plugin contributes instructions, create `skills/<skill-id>/SKILL.md` with standard YAML frontmatter:

```markdown
---
name: hello-guide
description: >-
  Explain when this skill should trigger and what workflow it guides.
version: 1.0.0
---

Workflow instructions...
```

Declare `"skills": ["skills"]` in `plugin.json`. Skill ids become `<plugin-id>:<skill-id>` globally, and are usable as `/plugin-id:skill-id` after plugin enablement.

## Step 5: Validate and enable

```bash
sunshinex plugins validate ~/.sunshinex/plugins/hello-tool
sunshinex plugins list
sunshinex plugins enable hello-tool --scope=global
```

- `validate` prints `error:` / `warn:` lines and exits 0/1; fix errors before enabling.
- Enablement is read from settings (`plugins.<id>.enabled`); the GUI Plugins panel can also toggle it.
- Plugin tools and skills are assembled at session start: start a new session after enabling or changing the plugin server.
- Test the server directly if needed (send an MCP `initialize` request over stdio), then verify the tool appears as `mcp__hello-tool__<tool>` and the plugin has no load warnings.

## Rules

- Do not reuse built-in plugin ids or install over `~/.sunshinex/plugins/sunshinex`; choose a unique kebab-case id.
- Keep `plugin.json` strict JSON and keep all paths relative to the plugin root.
- Ask before enabling a plugin with `act` tools or broad file/network side effects; explain its safety classes and how to disable it.
- Report the created plugin path, validation result, enabled state, and the tool/skill ids added.
