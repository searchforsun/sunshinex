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
- Renderer functions declared with `allowedCallers: "agentOnly"` or `"rendererOrAgent"` can be called from the agent side with the `surface_call` tool: first emit an `a2ui` block that creates the target surface (or has already created it earlier in the conversation), then call `surface_call` with `surfaceId`, `callFunction`, `catalogId` (null = surface default), and `argsJson` (JSON object string, null = `{}`). The renderer executes the function and returns `{"value": ...}`; failures start with `SURFACE_RPC_ERROR: <code>: <message>`. Functions marked `rendererOnly` and passive calls to functions that require user activation (such as `openUrl`) are rejected. After the result arrives, emit another `a2ui` block with the same `surfaceId` (`updateComponents`/`updateDataModel`) to update the existing interface.
- Keep surfaces compact: at most 200 components, at most 500 JSONL messages, at most 128 KB per block; prefer composition over repetition.
- Stream for progressive rendering: emit `createSurface` as its own short first line, then emit `updateComponents` in small batches as separate JSONL lines (root/layout first, then sections/children) instead of packing the whole component tree into one long line. A2UI allows components/bindings to reference ids that arrive in later lines, and `updateDataModel` can follow in its own line. Completed components appear as each line/object closes; Chart points and Table rows also appear progressively while their values/rows arrays are still being written.
- Never emit HTML, CSS classes/styles or JavaScript. The renderer is declarative; unknown components or properties are rejected.
- Customize by adding a new standard catalog through the host catalog registry, not by inventing component names.
- This reference is complete for the supported Basic Catalog. Do not spend steps inspecting installed app resources, bundled JS or the A2UI website to discover component/function schemas; only inspect project files when the user's task itself concerns project source.
- For fully custom interactive HTML pages that the catalog cannot express (for example Canvas/WebGL visualizations, animations or mini-games), use the separate `html-app` skill and fence; keep ordinary charts, tables, forms, dashboards and calculators in A2UI.

## Basic Catalog quick reference

All components accept optional `weight` (number), optional `@accessibility`, and `@checks` where noted. Unknown properties are rejected, so use only the fields below.

Layout:
- `Row` / `Column`: `children` (array of component ids or `{path, componentId}`), optional `justify` (`start|center|end|spaceBetween`), `align` (`start|center|end|stretch`).
- `List`: `children`, optional `direction` (`vertical|horizontal`), `align`.
- `Card`: `child` (one component id; wrap multiple children in a Column/Row first).
- `Tabs`: `tabs` array of `{title, child}`.
- `Modal`: `trigger` (child id), `content` (child id).
- `Divider`: optional `axis` (`horizontal|vertical`).

Content:
- `Text`: `text` (string or `@path`/`@call`), optional `variant` (`body|caption`).
- `Image`: `url` (http(s) or workspace path), optional `description`, `fit`, `variant`.
- `Icon`: `name` (`check|close|info|star|warning|error`; other names render a neutral placeholder).
- `Video`: `url` (http(s)), optional `posterUrl` (http(s)).
- `AudioPlayer`: `url` (http(s)), optional `description`.

Input:
- `Button`: `child` (id of label component), `variant` (`default|primary|borderless`), `action` (`{event:{name, userMessage, context?}}` or `{functionCall:{@call, args}}`), supports `@checks`.
- `TextField`: `label`, `value` (bind `{"@path":"/x"}`), optional `placeholder`, `variant` (`shortText|longText|number|obscured`), supports `@checks`.
- `CheckBox`: `label`, `value` (boolean binding), supports `@checks`.
- `ChoicePicker`: `options` (`[{label, value}]`), `value` (string array binding), optional `variant` (`mutuallyExclusive|multipleSelection`), `displayStyle` (`checkbox|chips`), `filterable`, `label`, supports `@checks`.
- `Slider`: `label`, `max` (required number), `value` (number binding), optional `min` (default 0), `steps` (integer divisions; omit for continuous), supports `@checks`.
- `DateTimeInput`: `label`, `value` (ISO string binding), optional `enableDate`, `enableTime`, `min`, `max`, supports `@checks`.

Functions (call with `{"@call": "<name>", "args": {...}}`, args can be literals or `{"@path":"/x"}`):
- `formatString {value}`: interpolate `${/path}` or `${fn(...)}`; this is the only way to concatenate strings (no `+` operator).
- `formatNumber {value, decimals?, grouping?}`
- `formatCurrency {value, currency?, decimals?, grouping?}`
- `formatDate {value, format?}`
- `pluralize {value, zero?, one?, two?, few?, many?, other?}`
- Validation: `required {value}`, `regex {value, pattern}`, `length {value, min?, max?}`, `numeric {value, min?, max?}`, `email {value}`
- Logic: `and {values}`, `or {values}`, `not {value}`
- `@index {offset?}`: current list template index (0-based; optional integer offset)
- `openUrl {url}` (http/https only; local side effect from `action.functionCall`)

Common patterns:
- Local computation: bind input values to `/data` paths; render derived text with `formatString`/`formatNumber`; edits stay local and never call the model.
- Button actions: resolve bound values into `context`; set `userMessage` so the click becomes a normal user turn. `action.functionCall` is only for local functions such as `openUrl`.
- Validation: `{"@checks":[{"condition":{"@call":"required","args":{"value":{"@path":"/name"}}},"message":"Required"}]}`.

## Sunshinex Catalog (Chart / Table)

For charts or tables use catalogId `urn:sunshinex:catalog:sunshinex:v1` on `createSurface`. This catalog is a superset: it contains all 18 Basic Catalog components and 14 functions plus:
- `Chart`: `categories` (`DynamicStringList`: literal strings or `{"@path":"/labels"}`), `series` (array of `{name, values}`; `values` is a literal number array or a binding like `{"@path":"/values"}`), optional `chartType` (`line|bar`, default `line`), `title`.
- `Table`: `columns` (array of `{key, label?}`), `rows` (literal array of row objects or `{"@path":"/rows"}`), optional `caption`.

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"sales","catalogId":"urn:sunshinex:catalog:sunshinex:v1"}}
{"version":"1.0","updateComponents":{"surfaceId":"sales","components":[{"id":"root","component":"Column","children":["chart","table"]}]}}
{"version":"1.0","updateComponents":{"surfaceId":"sales","components":[{"id":"chart","component":"Chart","title":"Quarterly sales","chartType":"bar","categories":["Q1","Q2","Q3"],"series":[{"name":"Sales","values":[12,18,25]}]}]}}
{"version":"1.0","updateComponents":{"surfaceId":"sales","components":[{"id":"table","component":"Table","caption":"Details","columns":[{"key":"name","label":"Name"},{"key":"total","label":"Total"}],"rows":[{"name":"A","total":12},{"name":"B","total":18}]}]}}
```

## Example: quote calculator with local computation

```a2ui
{"version":"1.0","createSurface":{"surfaceId":"quote","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","dataModel":{"qty":2,"price":15}}}
{"version":"1.0","updateComponents":{"surfaceId":"quote","components":[{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column","children":["qty","price","total","ask"]},{"id":"qty","component":"Slider","label":"Quantity","min":1,"max":10,"value":{"@path":"/qty"}},{"id":"price","component":"TextField","label":"Unit price","variant":"number","value":{"@path":"/price"}},{"id":"total","component":"Text","text":{"@call":"formatString","args":{"value":"Total: ${/qty} x ${/price}"}}},{"id":"ask","component":"Button","variant":"primary","child":"askLabel","action":{"event":{"name":"order","userMessage":"Create an order for this quote.","context":{"qty":{"@path":"/qty"},"price":{"@path":"/price"}}}}},{"id":"askLabel","component":"Text","text":"Create order"}]}}
```
