<div align="center">

# Sunshinex

**A general-purpose AI agent for individual developers, running on your own machine**

Cloud models reason · Your machine handles orchestration, execution, security and memory

Built for complex, long-running coding tasks · TUI / GUI / CLI with phone access · Comparable to Claude Code / OpenAI Codex

[简体中文](README.md) · English

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.9-339933?logo=nodedotjs&logoColor=white)](docs/PLATFORM.md)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6?logo=windows95&logoColor=white)](docs/PLATFORM.md)
[![Release](https://img.shields.io/badge/release-v1.1.0-blue)](https://github.com/searchforsun/sunshinex/releases/tag/v1.1.0)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](AGENTS.md)
[![Tests](https://img.shields.io/badge/tests-4800%2B%20passing-4c1)](AGENTS.md)

</div>

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/gui-workspace.png" alt="Sunshinex workbench" width="100%" />
      <p align="center"><b>Workbench</b> — remote (SSH) and local projects side by side; rich Markdown rendering</p>
    </td>
    <td width="50%">
      <img src="docs/images/gui-sunx.png" alt="Sunx orchestration session" width="100%" />
      <p align="center"><b>Sunx orchestration</b> — tasks dispatched to subagents, auto-woken on completion; artifacts library</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/gui-remote-access.png" alt="Phone remote access" width="100%" />
      <p align="center"><b>Phone access</b> — scan a QR code for the mobile GUI; Feishu / Telegram channels in the same dialog</p>
    </td>
    <td width="50%">
      <img src="docs/images/gui-settings-models.png" alt="Settings · models & providers" width="100%" />
      <p align="center"><b>Settings · models</b> — any OpenAI-compatible provider, model tier and reasoning effort</p>
    </td>
  </tr>
</table>

## Highlights

| Area | Highlights |
|:---|:---|
| **Three entry points** | TUI / GUI / CLI share one session kernel; sessions are interoperable |
| **Sunx orchestration** | Router-style orchestrator: dispatches subagents, auto-wakes on completion; the whole fleet revives after restart |
| **GUI workbench** | 16 tab types + VS Code-style file tree: chat, review, terminal, browser and artifacts in one place |
| **Phone access** | Scan a QR code to open the mobile GUI; custom-domain permanent link |
| **Remote workspace** | SSH directories work like local ones; zero network listeners on the remote host |
| **Scheduled tasks** | Auto-dispatch on schedule; "every N" cadence; create tasks in natural language |
| **IM channels** | Feishu / Telegram bots with two-way delivery and remote commands |
| **Multi-agent** | Task board + approval gates + resident teammates; crash-recoverable |
| **External agents** | Dispatch whole tasks to external coding CLI / ACP agents (Codex, Claude Code, OpenCode and four more presets); session resume and install probing |
| **Long-task reliability** | Verify-fix loop + message queue + resume / rewind / fork; worktree isolation |
| **Production security** | Three permission modes + three-state approval + Landlock; tunnel auth; SSH fingerprint pinning |
| **Memory & knowledge** | Three-level memory + learned skills + vector search + web tools |
| **Models** | Any OpenAI-compatible provider; three compute tiers and seven reasoning levels; image input |
| **Extensibility** | MCP + skill roots with shadowing + plugin governance |
| **Cross-platform** | Windows / macOS / Linux; 4800+ automated tests |

## External agents

Use coding CLI / ACP agents installed and signed in on your machine as subagents: the model passes `external` to `spawn` and the whole task is handed to that product, while Sunshinex handles orchestration, lifecycle and result write-back.

- **Seven presets**: Codex, Claude Code, OpenCode, DeepSeek Harness, Antigravity, Grok Build, GLM Agent — each preset bundles CLI / ACP transport plus the command, dialect and login hint, so one line `{ "id": "codex", "preset": "codex" }` enables it
- **Works across every subagent surface**: `spawn` / `dispatch_task` / `schedule_task` / graph nodes / external team members (agent definition `executor: external:<entry-id>`) all dispatch through `ExternalAgentRunner`
- **Result into context, stream into UI**: the external process receives only a self-contained brief (no session snapshot, no tools from this harness); its output is translated by dialect into the subagent card's token stream, and the final report is written back to the main chain as the observation
- **Shared lifecycle**: concurrency caps, timeouts, parent-abort cascade, background two-phase execution and insert-yield behave the same as built-in subagents; `codex` / `claude-code` support `resume` on `spawn` to continue the same external CLI session
- **Config and probing**: entries live under the global `settings.json` key `externalAgents` (global file only — project-level declarations of local commands are ignored); the GUI Settings → External agents page offers one-click presets, install probing (Test, showing the login hint on failure) and entry editing

```json
{
  "externalAgents": [
    { "id": "codex", "preset": "codex" },
    { "id": "claude-work", "preset": "claude-code", "env": { "CLAUDE_CONFIG_DIR": "~/.claude-work" } }
  ]
}
```

The same preset may have multiple entries (multiple accounts / endpoints, distinguished by `id` and `description`); `env` values support `~` and `$ENV:NAME` references (secrets are not stored on disk and are expanded at dispatch time). See the "External agents" section in [MANUAL](MANUAL.md) for the full preset table and options.

## Architecture

A single runtime spine — five stages chained into a closed loop by data flow, one pipeline with no side channels:

```mermaid
graph LR
  C[1. Context<br/>unified pipeline] --> L[2. Loop<br/>decision loop]
  L --> T[3. Tool<br/>unified action surface]
  T --> S[4. Safety<br/>unified safety chain]
  S --> T
  T --> L
  L --> M[5. Memory<br/>memory lifecycle]
  M --> C
```

Layering: `graph → loop → harness → model / storage`; CLI / TUI / GUI share one assembly root, so new capabilities land on all surfaces at once. File-level layout: [AGENTS.md](AGENTS.md) (Chinese).

## Install

**GUI desktop** — download the installer from [GitHub Releases](https://github.com/searchforsun/sunshinex/releases) (e.g. Windows x64: `sunshinex-<version>-win-x64-setup.exe`), double-click and install.

**TUI / CLI** (global npm install, three options):

```bash
# ① Install straight from GitHub Release (recommended)
npm install -g https://github.com/searchforsun/sunshinex/releases/download/v1.1.0/sunshinex-agent-1.1.0.tgz

# ② npm registry
npm install -g sunshinex-agent

# ③ Local pack install (version follows package.json; use the actual artifact name)
npm pack && npm install -g ./sunshinex-agent-<version>.tgz
```

**From source** (developers):

```bash
git clone https://github.com/searchforsun/sunshinex.git && cd sunshinex
corepack enable && pnpm install
pnpm cli                       # build and launch the interactive terminal
```

## Quick start

Configure models in `~/.sunshinex/settings.json` (any OpenAI-compatible provider works):

```json
{
  "version": 1,
  "providers": [
    {
      "name": "<provider>",
      "baseUrl": "https://<endpoint>/v1",
      "models": [{ "model": "<model>" }],
      "apiKey": "sk-…"
    }
  ]
}
```

```bash
sunshinex                # enter the TUI in the current workspace
sunshinex ../my-project  # launch against a specific project directory
sunshinex --mode=acceptEdits   # permission mode (read-only / acceptEdits / full-access)
```

More options, commands and shortcuts: [MANUAL](MANUAL.md) (CLI + TUI) and [MANUAL-GUI](MANUAL-GUI.md) (desktop / browser). Docs are written in Chinese.

## Documentation

| Document | Contents |
|------|------|
| `docs/GOAL.md` | Product goal and boundaries (positioning / north star / non-goals) |
| `docs/Arch-Plan.md` | Architecture design and phased plan |
| `docs/PLATFORM.md` | Platform compatibility and deployment requirements |
| `docs/ROADMAP.md` | Development roadmap |
| `docs/PLUGIN-DEV.md` | Plugin development guide |
| `docs/REMOTE-ACCESS-CUSTOM-DOMAIN.md` | Phone access with a custom domain (Cloudflare named tunnel) |
| `docs/RELEASE-DEPLOY.md` | Test layers · integration · desktop deploy/reinstall · release chain |
| `docs/DEPS-LEDGER.md` | Dependency ledger (convergence boundaries and fallback plans) |
| `docs/GUI-STYLE.md` | GUI build spec · component selection register · nine style rules |
| `docs/REPO-MAP.md` | Repository map (full tree directory responsibilities) |
| `docs/VERIFY-GUI.md` | GUI verification manual (gui-verify CLI + feature map) |
| `docs/REVIEW-PROTOCOL.md` | Adversarial review and blind ablation protocols |
| `MANUAL.md` | User manual (CLI + TUI: commands, shortcuts, permission modes, full config) |
| `MANUAL-GUI.md` | GUI user manual (desktop shell / browser) |
| `AGENTS.md` | AI collaboration spec (full layout / coding conventions / architecture rules) |
| `CLAUDE.md` | One-line shim (@AGENTS.md; for environments that only read CLAUDE.md) |
