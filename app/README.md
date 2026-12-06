# Interview Studio app (P1)

One server on one port. It serves the canvas, Claude's MCP tools, and saving.

```
cd app && npm install && npm run build && npm start      # http://127.0.0.1:4400
```

- **State lives on disk** under `course/diagrams/<id>/`: `spec.json` (what Claude wrote) and `canvas.json` (the tldraw
  document plus the step, including your own drawing). Every change saves automatically. Reloads and restarts change nothing.
- **Stable updates:** when Claude re-sends a diagram id, existing nodes keep their positions, including ones you moved. New nodes go next to their
  neighbours, frames grow only when something is added to them, and your drawing is kept.
- **MCP tools** (`http://127.0.0.1:4400/mcp`): `apply_diagram`, `get_canvas`, `highlight`, `reveal_step`, `list_diagrams`, `open_diagram`.
- **Light theme by default**; dark is in tldraw's menu (it's remembered), or use `?theme=dark`.
- **Security:** the server listens on 127.0.0.1 only. Foreign `Host` headers are rejected, and the canvas WebSocket accepts only this page's own origin.
- **Env:** `STUDIO_PORT` (default 4400), `STUDIO_DATA` (default `../course/diagrams`).

**Tests:** `npm run build && npm run verify` runs 36 checks on port 4410 with a throwaway data folder:
- layout at every step, overlays, drags;
- persistence across reload and server restart;
- stability when nodes are added and removed;
- the MCP tools and security guards;
- the user's own arrows.

Screenshots go to `test/shots/`.

**Known gaps:** edge labels on rerouted edges can sit next to another label. The camera doesn't refit after an update
(on purpose, so it doesn't jump).
