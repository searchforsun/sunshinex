---
name: desktop-automation
description: >-
  Drive a Windows desktop with the computer-use plugin (MCP + PowerShell worker): observe with uia_snapshot or screenshot before acting, base click/scroll/drag coordinates on the latest screenshot scale metadata, use wait_for to save steps, and handle sensitive-action approvals and failure recovery.
version: 0.1.1
---

# Desktop Automation with the computer-use Plugin

This skill ships with the computer-use plugin and teaches models to use the `mcp__computer-use__*` tools to observe and control a Windows desktop. The primary loop is structured UIA observation: element lists include id, type, name, and bounding rectangle, so you can act by coordinates or names; screenshots are the fallback and visual verification surface.

Prerequisite: the plugin is enabled on Windows (`plugins.computer-use.enabled: true`; disabled by default). Actual tool names carry the `mcp__computer-use__` prefix, e.g. `mcp__computer-use__screenshot`; short names are used below.

## Standard loop (observe, then act)

1. Observe: prefer `uia_snapshot` (`scope` defaults to `window` for the foreground window; `desktop` gives a top-level overview) to read structured elements (`ControlType`/`Name`/`BoundingRect`/`enabled`), locate controls, and read text — cheaper than screenshots and precisely anchored. Use `screenshot` when you need visual layout or graphical content. `window_list` lists top-level windows (title/pid/Z-order/foreground marker) for finding or verifying the foreground window.
2. Focus the window: if the target window is not foreground, call `app` first (`focus` by title substring; `launch` starts a new process) — keyboard and mouse input always lands in the foreground window, so focus before acting.
3. Act: `click` (coordinate click; double-click with `clicks:2`), `type` (per-character input; `\n` presses Enter), `key` (combo keys such as `["Ctrl","Shift","Esc"]`), `scroll` (wheel, optional coord
