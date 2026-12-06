# Research 03: Canvas engine and layout (researched 6 December 2026)

## Eraser.io

- Product: canvas + documents + diagram-as-code (architecture, flowchart, ERD, sequence, BPMN), AI generation,
  icon library, MCP server.
- Its **DSL is public** and has no coordinates: `Name [icon: aws-rds, color: blue]`, nested `Group { }`, edges
  `>` `<>` `--` `-->` with `: label`, plus `direction` and `connectorStyle`. It's a good template for our spec.
- API pricing: $80 per 100 `/render/prompt` calls and $20 per 100 `/render/elements` calls, on a paid plan only.
- No embeddable editable canvas and no selection events. **Verdict: copy the UX and DSL ideas; don't embed it.**

## Engines (npm versions checked 6 December 2026)

| | tldraw 5.7.0 | Excalidraw 0.18.1 | React Flow 13 | draw.io embed |
|---|---|---|---|---|
| Drawing UX | Excellent, clean (not sketchy), frames, elbow arrows, theming | Excellent, hand-drawn by default; can be made cleaner | Not a whiteboard (freehand is Pro) | Old-style |
| Agent write API | `editor.createShapes/updateShapes`, `editor.run` (atomic), bindings | Skeleton API → `updateScene` (replaces the whole array) | React state | postMessage XML |
| Selection | Reactive `getSelectedShapeIds()` | via `onChange` appState | onNodeClick | none |
| Custom icon nodes | `ShapeUtil` custom shapes; arrows bind | Skeleton **can't bind arrows to images** (workaround needed) | Any React component | Big stencils |
| AI kit | **Official Agent starter kit** (MIT; recommends Anthropic; validated actions; selection + screenshot context) | Official excalidraw-mcp (MIT), community mcp_excalidraw | — | next-ai-draw-io |
| License | Not OSS. Free on localhost in dev; production needs a key. Free **hobby key** = watermark + telemetry | **MIT** | MIT (+Pro) | Apache-2.0 |

Recommendation from this track: **tldraw 5.x** (pin the version) with a hobby key. Fallback: Excalidraw. Our
semantic-graph and layout layers don't depend on the engine, so switching later only rewrites the element mapping.

## Layout

- **ELK.js 0.12** `layered`, `hierarchyHandling: INCLUDE_CHILDREN` for nested groups. Run it in a Web Worker.
- Stability: **lay out the whole lesson graph once, then reveal by step.** For unplanned additions, run ELK
  interactive seeded with current positions, **apply only the new nodes' positions**, and nudge off any
  overlaps. ELK's interactive mode is a hint, not a pin.
- Use ELK for node placement only. Edges are canvas-native bound elbow arrows (so they survive user drags).
- Groups map to tldraw frames sized from ELK's compound bounds.
- dagre: no pinning, weaker groups. mermaid-to-excalidraw: fine for one-off imports, but not stable across steps.

## Worth copying

- tldraw agent kit: action schema + validation + selection/screenshot context. (Its LLM loop calls the API
  directly; we'd replace that with Claude Code via MCP.)
- yctimlin/mcp_excalidraw: tool surface (get_selection, align, snapshot) and WebSocket sync.
- Archify: "validate the model's JSON, return machine-readable fixable errors" loop.
- Ship our own SVG icon set as custom shapes.
