---
name: web-testing
description: >-
  Drive a real browser with the browser-use plugin (Playwright MCP) for web automation and end-to-end verification: the snapshot -> ref-based action -> verify loop, browser_find and snapshot budget tips, tab management, session isolation and browser modes, and recommended deny rules for unsafe browser tools.
version: 0.2.0
---

# Web Testing with the browser-use Plugin

This skill ships with the browser-use plugin and teaches models to use the `mcp__browser-use__*` tools to operate and verify web pages. The primary loop is the accessibility snapshot: read the structured page tree and act on element refs, so pages can be driven reliably without a vision model.

Prerequisite: the plugin is enabled (`plugins.browser-use.enabled: true`; disabled by default). Actual tool names carry the `mcp__browser-use__` prefix, e.g. `mcp__browser-use__browser_snapshot`; short names are used below.

## Standard loop (snapshot first)

1. Open: call `browser_navigate` with a URL.
2. Read: call `browser_snapshot` for the accessibility tree. Interactive elements carry a `ref` (e.g. `s1e3`). This is the source of truth for locating and acting on elements.
3. Act: use refs from the latest snapshot — `browser_click`, `browser_type` (`submit: true` presses Enter), `browser_fill_form` (prefer for multiple fields), `browser_select_option`, `browser_hover`, `browser_press_key`.
4. Verify: call `browser_wait_for` (wait for text to appear/disappear) after mutations, then assert with `browser_verify_text_visible`, `browser_verify_element_visible`, or `browser_verify_value` (checkbox values use "true"/"false"). Verification tools are always available.
5. Diagnose: inspect `browser_console_messages` and `browser_network_requests` (`filter` accepts a URL regex) when behavior differs from expectations.

Every action can change the page: refs go stale. Take a fresh snapshot before the next interaction; reusing old refs either errors or clicks the wrong element.

## Saving snapshot budget and avoiding stale refs

- Prefer `browser_find` to search the current snapshot by text (case-insensitive substring) or regex and return matching nodes with root-path context. When you only need one element's ref, `browser_find` is far cheaper than a full-page snapshot — use it on large pages first and fall back to snapshot only when needed.
- Use full-page `browser_snapshot` only when you need to read the whole structure or enumerate actionable elements; `depth` and `target` limit scope and budget.
- `browser_take_screenshot` is for humans and visual confirmation only — never act from screenshots. Always act on snapshot refs.
- Screenshots, snapshots, and downloaded files are written to this session's `<project data>/plugins/browser-use/output/<session>/` (even with an explicit `filename`); tool results return the absolute path. Use that path directly with Read or in references — do not search or guess relative paths in the project tree.

## Tab management

`browser_tabs` supports `list`, `new` (optional URL), `close` (index), and `select` (index). Clicking links with `target=_blank`, popups, and windows opened by scripts create new tabs: if a page appears unchanged, run `browser_tabs list`, then `select` the new tab and continue.

## Browser modes and session isolation

The runtime chooses the browser mode automatically and it cannot be configured: desktop app = embedded sidebar browser (you operate the tab the user sees), web serve = system default browser, CLI/TUI = headless browser. Each session has isolated browser state (cookies, login, local storage, tabs); state persists across restarts, so sites you logged into in this session remain logged in next time. Other sessions' tabs are invisible to you.

There is no "restart browser" operation: the browser is long-lived and the tool surface has no restart. Do not fake one with tab closing, repeated navigation, or killing processes, and never claim you restarted it. If the user asks to restart, explain that the browser is long-lived and cannot be restarted; if they need clean page state, call `browser_navigate` again. Never kill browser processes through the command surface: the desktop sidebar browser lives inside the Sunshinex app, and the automated web browser may be the user's everyday browser — killing it takes down the app or the user's open pages.

## Sensitive tools and deny recommendations

Two tools execute code in the browser process and are exposed to untrusted page injection; strict permission profiles should deny them:

- `browser_run_code_unsafe`: run arbitrary JS in the Playwright server process (equivalent to RCE).
- `browser_evaluate`: evaluate a JS expression inside the page.

Example `permissions.deny` in `settings.json` (rule syntax `mcp__<server>__<tool>`, `*` wildcard suffix supported; two scopes merge by union and project cannot loosen global deny):

```json
{
  "permissions": {
    "deny": ["mcp__browser-use__browser_run_code_unsafe", "mcp__browser-use__browser_evaluate"]
  }
}
```

Denied tools fail immediately; the remaining browser-use tools are unaffected. Note that the persistent `userDataDir` is a credential surface (login cookies and site credentials); see the plugin README for Profile and security notes.

## End-to-end examples

Open a page and assert its visible text:

```
browser_navigate { "url": "https://example.com" }
browser_verify_text_visible { "text": "Example Domain" }
```

A full interactive round:

```
browser_navigate -> browser_snapshot (read the page; record refs)
-> browser_fill_form (batch fill by ref) -> browser_click (submit button ref)
-> browser_wait_for (wait for success text)
-> browser_verify_text_visible / browser_verify_value (assert final state)
-> browser_console_messages (confirm no new errors)
```
