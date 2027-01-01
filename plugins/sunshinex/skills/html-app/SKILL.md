---
name: html-app
description: >-
  Render a self-contained interactive HTML page inline in the chat with an html-app fenced block:
  Canvas/WebGL visualizations, animations, mini-games and custom interactions that A2UI cannot express.
  Do not use for ordinary charts, tables, forms or dashboards (use A2UI), and do not use ordinary html fences.
version: 1.0.0
---

# Interactive HTML app (`html-app`)

You can render an interactive HTML page inline in your reply by emitting a fenced code block whose info string is `html-app`:

```html-app
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Counter</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; color-scheme: light dark; background: transparent; }
    button { font: inherit; padding: 8px 14px; }
  </style>
</head>
<body>
  <button id="b">Count: <span id="n">0</span></button>
  <script>
    let count = 0;
    const btn = document.getElementById('b');
    btn.addEventListener('click', () => {
      count += 1;
      document.getElementById('n').textContent = String(count);
      window.sunshinexHtmlApp.sendMessage('The counter is now ' + count);
    });
  </script>
</body>
</html>
```

## When to use

- Use for interactive HTML that A2UI cannot express: Canvas/WebGL visualizations, draggable simulations, animations, mini-games, custom rich widgets and creative interactive explanations.
- Do not use for ordinary charts, tables, forms, calculators or dashboards: emit an `a2ui` block instead.
- Do not use for external service UIs supplied by MCP servers (MCP Apps).
- Do not use `html-app` to show HTML code examples; use a normal `html` code fence, which is never executed.

## Contract

- Output a complete, self-contained HTML document inside the `html-app` fence. Inline CSS and JavaScript only.
- No external requests or resources: `fetch`, XHR, WebSocket, external scripts, stylesheets, fonts, images and CDN URLs are blocked. Use data/blob URLs when local media is needed.
- The page runs in an opaque-origin sandbox with a strict CSP. Do not try to access cookies, localStorage, files, Electron, Node or the host window.
- The only host API is `window.sunshinexHtmlApp.sendMessage(text)`.
  - `text` must be a non-empty string of at most 4000 characters.
  - The host shows a confirmation dialog with the message preview; only after the user confirms is it sent as the user's next turn to the current conversation.
  - Do not rely on sending automatically on page load; wait for an explicit user click/action inside the page.
- The host reports page height automatically and clamps the iframe to 160–600px. Design for roughly 700px width and at most 600px height; avoid `100vh`; make layouts responsive.
- Use `color-scheme: light dark`, transparent page background, system fonts and clear contrast so the page fits light/dark chat themes. Add aria labels/roles for controls where practical.
- Close all HTML tags and the closing fence cleanly. While streaming, the host renders a throttled live preview and auto-closes unfinished tags, but the final page should be valid HTML.
- Page state is local to the rendered page and is not persisted across turns, source/preview toggles or session reloads.
- Do not emit `html-app` when the user only asked for information; use normal Markdown.
