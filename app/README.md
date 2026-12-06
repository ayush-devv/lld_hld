# Interview Studio app (P1 + P2 bridge)

**One screen:** the diagram canvas on the left, the real `claude` CLI in a panel on the right, and a draggable divider between them.
One server on one port serves the page, Claude's MCP tools, saving and the terminal.

```
cd app && npm install && npm run build && npm start      # open http://127.0.0.1:4400
```

- **The Claude panel** runs the unmodified `claude` CLI in a terminal. It uses your subscription login, and API-key variables are removed from its environment.
  - It starts the first time the page opens and keeps running across reloads.
  - It runs in `app/workspace`, which has its own CLAUDE.md and the `studio-tutor` and `studio-draw` skills.
  - The studio MCP tools are passed with `--mcp-config --strict-mcp-config` and pre-allowed, so there is no `/mcp` approval step. The tutor session also doesn't load your other MCP servers.
- **Ask bar:**
  - The chips name what you selected ("Explain Kafka in this design", "Quiz me on…").
  - While Claude is working, an ask is queued. It is typed in only after Claude is idle and quiet, never into a permission dialog.
  - You can also type straight into the terminal.
  - Every prompt carries the canvas context (diagram, step, selection), added by a hook.
- **Status pill:** ready / thinking / needs your answer / exited, driven by Claude Code hooks. "mark ready" appears while thinking, for use after an Esc interrupt; "restart Claude" appears after an exit.
  - Hide the panel with ⟩ and bring it back with the "⟨ Claude" tab.
  - `?claude=off` gives the canvas alone, without starting Claude.
- **State lives on disk** under `course/diagrams/<id>/`:
  - `spec.json` is what Claude wrote;
  - `canvas.json` is the tldraw document plus the step, including your own drawing.
  - Every change saves automatically. Reloads and restarts change nothing.
- **Stable updates:**
  - When Claude re-sends a diagram id, existing nodes keep their positions, including ones you moved.
  - New nodes go next to their neighbours, and frames grow only when something is added to them.
  - Your drawing is kept.
- **MCP tools** (`/mcp`): `apply_diagram`, `get_canvas`, `highlight`, `reveal_step`, `list_diagrams`, `open_diagram`.
- **Light theme by default.** Dark is in tldraw's menu (it's remembered), or use `?theme=dark`.
- **Security:**
  - The server listens on 127.0.0.1 only and rejects foreign `Host` headers.
  - The canvas and terminal WebSockets accept only this page's origin.
  - Browser POSTs from other origins to `/mcp` or `/hook` are refused.
  - Hooks need a per-run token that only the Claude child process gets.
- **Env:**
  - `STUDIO_PORT` (default 4400);
  - `STUDIO_DATA` (default `../course/diagrams`);
  - `STUDIO_WORKSPACE` (default `app/workspace`);
  - `CLAUDE_BIN` (default `~/.local/bin/claude`, else `claude` on PATH).

**Tests:** `npm run build && npm run verify` runs 49 checks on port 4410, using a throwaway data folder and a fake `claude` (`test/fake-claude.mjs`):
- layout, persistence, stability and the MCP tools;
- the one-screen layout;
- the Claude panel: tools loaded via `--mcp-config`, hooks with the token, an Ask while busy being queued, selection context, typed keys going to Claude rather than tldraw, and hiding/showing the panel;
- the security guards.

`node test/smoke-real.mjs` opens the running studio with the real Claude and prints the terminal. It sends no prompt. Screenshots go to `test/shots/`.

**Known gaps:**
- Edge labels on rerouted edges can sit next to another label.
- The camera doesn't refit after an update (on purpose, so it doesn't jump).
- The terminal is always dark.
