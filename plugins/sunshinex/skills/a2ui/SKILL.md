---
name: a2ui
description: >-
  Render interactive visual interfaces in the chat with A2UI v1.0: emit an a2ui fenced block
  containing JSONL A2UI messages (createSurface, updateComponents, updateDataModel, deleteSurface)
  using the standard Basic Catalog. Use for calculators, forms, configurable cards, dashboards,
  comparison panels and step-by-step interactive explanations; do not use for plain answers.
version: 1.0.0
---

# A2UI interactive surfaces

You can render an interactive UI inline in your reply by emitting a fenced code block whose info string is `a2ui`. The block body is newline-delimited JSON (one A2UI v1.0 message per line):

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}
{"version":"1.0","updateComponents":{"surfaceId":"main","components":[{"id":"root","component":"Column","children":["title","name"]},{"id":"title","component":"Text","text":"Greeter"},{"id":"name","component":"TextField","label":"Name","value":{"@path":"/name"}},{"id":"greet","component":"Text","text":{"@call":"formatString","args":{"value":"Hello ${/name}"}}}]}}
{"version":"1.0","updateDataModel":{"surfaceId":"main","path":"/name","value":"Ada"}}
```

## Contract

- Use protocol `version: "1.0"` on every line. Supported agent messages: `createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`.
- Catalog id is exactly `https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`.
- Components use the standard Basic Catalog: layout `Row`, `Column`, `List`, `Card`, `Tabs`, `Modal`, `Divider`; content `Text`, `Image`, `Icon`, `Video`, `AudioPlayer`; input `Button`, `TextField`, `CheckBox`, `ChoicePicker`, `Slider`, `DateTimeInput`.
- Standard functions: `formatString`, `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`, `required`, `regex`, `length`, `numeric`, `email`, `openUrl`, `and`, `or`, `not`.
- Bind data with JSON Pointer objects `{"@path": "/path"}`; call functions with `{"@call": "name", "args": {...}}`.
- Put interactive logic in the data model and component properties before/with the controls: local input edits immediately update the data model and derived bindings without calling the model.
- Use `@checks` on input components for validation (for example `{"condition":{"@call":"required","args":{"value":{"@path":"/name"}}},"message":"Required"}`).
- Buttons use `action.event`:
  - always set `"userMessage"` (the natural-language user reply to send back),
  - put bound values in `"context"` with `{"@path": "/path"}` so they are resolved at click time.
  - Use `action.functionCall` for local side effects such as `openUrl`.
- When you receive a user message containing an `a2ui-action` fenced JSON block, treat it as the user's structured response to the surface action and continue the conversation from it.
- Keep surfaces compact: at most 200 components, at most 500 JSONL messages, at most 128 KB per block; prefer composition over repetition.
- Never emit HTML, CSS classes/styles or JavaScript. The renderer is declarative; unknown components or properties are rejected.
- Customize by adding a new standard catalog through the host catalog registry, not by inventing component names.

## Example: quote calculator with local computation

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"quote","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","dataModel":{"qty":2,"price":15}}}
{"version":"1.0","updateComponents":{"surfaceId":"quote","components":[{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column","children":["qty","price","total","ask"]},{"id":"qty","component":"Slider","label":"Quantity","min":1,"max":10,"value":{"@path":"/qty"}},{"id":"price","component":"TextField","label":"Unit price","variant":"number","value":{"@path":"/price"}},{"id":"total","component":"Text","text":{"@call":"formatString","args":{"value":"Total: ${/qty} x ${/price}"}}},{"id":"ask","component":"Button","variant":"primary","child":"askLabel","action":{"event":{"name":"order","userMessage":"Create an order for this quote.","context":{"qty":{"@path":"/qty"},"price":{"@path":"/price"}}}}},{"id":"askLabel","component":"Text","text":"Create order"}]}}
```
