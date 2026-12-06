# P0 spike results

Throwaway code. Each spike is judged against the exit test in PLAN.md §10. Started 6 Dec 2026.

| Spike | Status | Evidence |
|---|---|---|
| (a) `claude` in xterm.js via node-pty | **Plumbing passes; real login still to check (user)** | `a-pty/smoke.js` gets a real TTY. Server + browser terminal built |
| (b) Safe injection while busy or in a dialog | **Logic passes 7/7; real-claude adversarial test still to run (user)** | `node a-pty/selftest.js` |
| (c) tldraw + ELK, dense L1 diagram, every step | **Passes; look approved by the user 7 Dec ("perfect"). Drag-reroute gap fixed 7 Dec** (19 single-node drags, 0 crossings) | `c-canvas/shots/*.png`, `cd c-canvas && npm run build && npm run preview` + `npm run verify` |
| (c2) Same L1 diagram in Excalidraw (clean mode), for a side-by-side look test | **Decided 7 Dec: stay on tldraw, light theme by default.** User: "the diff is just the dark and the light mode" | `c2-excalidraw/shots/excalidraw-{light,dark}.png` vs `c-canvas/shots/step-5.png` |
| (d) Claude calls a studio MCP tool → canvas updates | **Plumbing passes 17/17 with a real MCP client; the real-Claude call is folded into your (a) run** | `node d-mcp/selftest.mjs`, `d-mcp/shots/url-shortener-*.png` |
| (e) Our UserPromptSubmit hook alongside lean-ctx's | **Ready; graded in the combined run** (see "Combined run") | `node check-run.mjs` |
| (f) Our skills win over global `interview-mentor` / `excalidraw` | **Ready; graded in the combined run**. Stub skills `studio-tutor` / `studio-draw` + project CLAUDE.md in `a-pty/workspace` | `node check-run.mjs` |
| (g) `claude plugin eval` with a mocked tool | **Billing checked: uses your subscription login, counts against plan usage.** Run waits for your OK | docs: code.claude.com/docs/en/plugin-evals |

## (a) PTY

- node-pty 1.1.0 on Node 24.16 / darwin-arm64: the prebuilt `spawn-helper` ships **without its execute bit**, so
  `posix_spawnp failed`. Fixed with a `postinstall` chmod in `a-pty/package.json`. Carry this into P1.
- The child env strips `ANTHROPIC_API_KEY`, `CLAUDECODE` and `CLAUDE_CODE_*`, so there's no API-key billing and no nested-session detection.
  It runs the absolute `~/.local/bin/claude` (2.1.337).
- **Still to do (user):** `cd spikes/a-pty && npm start`, open http://127.0.0.1:4317, and confirm Claude starts
  logged in with no login prompt. Accept the folder-trust dialog in the browser terminal.

## (b) Injection gate

- State machine driven by hooks: `SessionStart`/`Stop` → idle; `UserPromptSubmit` → busy;
  `PermissionRequest`, `Notification(permission_prompt|elicitation)`, `PreToolUse(AskUserQuestion)` → dialog;
  `PostToolUse` → back to busy.
- Injection happens only when **idle and the PTY has been quiet for 1.5 s**: Claude's spinner animates while it works. Text goes in as a
  bracketed paste, then Enter, so multi-line asks stay one prompt.
- The `UserPromptSubmit` reply adds the canvas context line (`[canvas: L1-master · step 4 · node "queue" …]`).
  The self-test verifies this.
- Every hook payload is logged to `a-pty/hook-events.log`, so we learn which events and fields this Claude version actually sends.
- **Known gap:** an Esc interrupt doesn't fire `Stop`, so the state sticks at busy. The spike has a "force idle" button. For P1: treat
  "busy + PTY quiet > N s + no dialog" as idle, or watch for the input box redrawing.
- **Still to do (user), adversarial:**
  - The sandbox pins `permissions.defaultMode: "default"`, so dialogs really appear: auto mode or lean-ctx would otherwise
    approve or block silently, and the test would pass by testing nothing.
  1. Ask "run `sleep 20` in bash" (not allowlisted → permission dialog). While the dialog is open, type an Ask in the top bar.
  2. Ask "use AskUserQuestion to ask me my favourite colour" (a dialog that doesn't depend on Bash). Ask again while it's open.
  3. Ask again while Claude is mid-answer.
  - Pass = each dialog is untouched, the queue shows 1, the Ask runs after the turn ends, **and** `hook-events.log`
    shows the dialog event fired (PermissionRequest/Notification, or PreToolUse AskUserQuestion). A run without that log line doesn't count.

## (c) Canvas

Answers the user's canvas criterion, *"a drawing tool which have the icons and good design drawing env"*.

- **Exit test passes** (`npm run verify`, asserted, not eyeballed):
  - 14 icon nodes, 19 edges, 4 nested frames; ELK took 130–400 ms (main thread);
  - **0 node overlaps**; **0 edge-through-node crossings at every step 1→5**;
  - **no element moves between steps**;
  - `until` edges disappear on cue (the direct Web→App 1 edge is replaced by the LB at step 2);
  - after dragging one node, and after dragging a whole frame, all 19 edges still start and end on their nodes' borders;
  - **you draw:** clicking palette buttons places icon cards, and a native tldraw arrow bound between two placed cards
    keeps both bindings and follows a drag (`shots/user-drawn.png`).
- **Look:**
  - our own icon set and category colours on dark cards;
  - rounded orthogonal edges with arrowheads;
  - labels in pills, which ELK places so they reserve space;
  - dashed violet async edges;
  - an **icon palette** (left; all 16 icon types) for placing cards yourself, plus the full tldraw toolbar
    (arrow tool `A`, pen, text, frames).
  - Shots: `shots/step-1..5.png`, `shots/detail-100pct.png`, `shots/after-drag-*.png`.
- **Iterations it took** (each one found by looking at the screenshots or by the verifier):
  1. Native tldraw elbow arrows bound to node centres cut through nodes and had oversized labels.
  2. Binding at ELK's side points helped, but 3 edges still crossed nodes. An elbow arrow can't follow ELK's bend
     points, and `elbowMidPoint` can't fix it geometrically. The first verifier printed PASS anyway because it only checked
     node–node overlaps; it now counts edge–node crossings too.
  3. **A custom `spec-edge` shape draws ELK's own obstacle-avoiding route.** A side-effect handler reroutes on every move,
     inside the same transaction:
     - unmoved, or both ends moved together (frame drag) → the ELK route, translated;
     - otherwise → a simple orthogonal fallback route.
     - So **PLAN.md §5 changed:** spec edges are not native arrows. User-drawn arrows stay native tldraw arrows.
  4. ELK spacing options don't inherit into nested groups, so they're set on every group.
  5. tldraw's UI inherits the page font. Without one it renders in Times, so `index.html` sets a sans stack.
  6. tldraw's `Vec` instance methods (`.uni()`, `.per()`) mutate in place, which had broken the arrowheads. Use the static forms.
- **Gap for P1:** the fallback route after dragging a single node ignores obstacles. In `after-drag-app2.png`, LB → App 2
  crosses App 1. Fix: after a drag ends, rerun ELK routing with nodes pinned (or a small orthogonal A* router), then
  extend the verifier's crossing check to post-drag states.
- **Polish for P1:**
  - edge rerouting is registered before `onMount`'s early return, so it survives reloads once persistence lands
    (already fixed in the spike);
  - placed icons get a generic label: add inline label editing (double-click);
  - frames are plain outlines: restyle to Eraser's tinted, rounded groups;
  - hide the style panel until something is selected;
  - the "Get a license for production" badge goes away with the hobby key;
  - move ELK into a Web Worker;
  - the one 404 is a page-level resource the response listener never sees. It's likely the favicon, not a font: all tldraw fonts return 200 from `cdn.tldraw.com`.
- **Note:** tldraw fetches its fonts from `cdn.tldraw.com` at runtime. To work offline, self-host them via `assetUrls` in P1.

## (d) Studio MCP server → canvas

- `d-mcp/studio-server.mjs` speaks MCP over Streamable HTTP (stateless, SDK 1.32). It has 4 tools: `apply_diagram(spec)`,
  `get_canvas`, `highlight(ids)` and `reveal_step(n)`. The canvas page connects over a WebSocket and answers each call.
- **Self-test (`node d-mcp/selftest.mjs`) passes 17/17.** It uses a real MCP client, the real server, and the canvas in headless Chrome:
  - the tool list is correct;
  - with no canvas open, the server returns a clear error;
  - a bad spec gets fixable errors (`dangling_edge`, `orphan_node`), and **nothing is drawn**;
  - a good spec (URL shortener, 3 steps) is drawn live, replaces the old diagram, and reports 0 overlaps and 0 crossings;
  - `get_canvas` sees **your own** placed icons and your selection;
  - `highlight` selects by id and reports missing ids;
  - `reveal_step(1)` shows only step-1 nodes.
- **Security:**
  - the server binds to 127.0.0.1 only;
  - the MCP endpoint rejects a foreign `Host` header (403, DNS-rebinding guard);
  - the canvas WebSocket rejects foreign `Origin`s and wrong paths, and the real tab stays connected.
  - (The first Host test was invalid: `fetch` silently drops a custom Host header. It now uses `http.request`.)
- **Bug found and fixed:** the icon palette selected "the last sorted shape" instead of the card it had just created.
- **Registration:** the sandbox workspace has `.mcp.json` (`studio` over HTTP) and allowlists only `mcp__studio__*`.
  - A project's own `settings.json` **can't approve its own MCP server**; `claude mcp list` shows "Pending approval".
  - Approval needs a one-time prompt on the first interactive run, after folder trust. `enabledMcpjsonServers` in
    `settings.local.json` alone didn't clear it, presumably because the folder isn't trusted yet.
  - For P2: document a one-time "trust + approve" step.
- **Machine finding:** loading node modules is very slow in this environment, even warm. `zod` took 7 s and the MCP SDK about 18 s, so
  the unbundled server needed about 20 s to start. **Bundling with esbuild** (`npm run build` → `dist/studio-server.mjs`) brings
  that to about 5 s.
  - These numbers were measured inside the agent's shell, which runs through a `lean-ctx -c` wrapper. A normal
    terminal may be faster.
  - For P1, ship the studio server bundled.
- **Still to do (user):** `node spikes/dev.mjs` starts the studio server, canvas and embedded Claude together. In the embedded
  Claude, accept trust, approve `studio`, then ask it to draw a URL shortener and highlight the cache.
  - Pass = the diagram appears on the canvas with no permission dialog, and `hook-events.log` shows the session.
- **Polish for P1:**
  - zoom-to-fit should leave room for the palette (it currently covers the left-most node);
  - the "Claude link" badge overlaps tldraw's license badge.

## (e) Environment blocker found already

lean-ctx's hook is installed globally. In this machine's setup:

- it blocks `claude`, `xcode-select`, `node -e` and our own `hook.sh` in the Bash tool (shell allowlist);
- its project root is set to `snoozehire`, so its `ctx_*` tools refuse this project.

The embedded `claude` will inherit the same global hooks, so its Bash calls and `ctx_*` tools hit the same walls in this
project. Our own hook commands are probably **not** affected: Claude Code runs them directly, not through the Bash tool
that lean-ctx gates. That is unverified, and spike (e) checks it (`hook-events.log` fills up = our hooks run). lean-ctx also
needs this project as a root.

## Combined run (a, b, d, e, f): one session by the user

`node spikes/dev.mjs`, then in the embedded Claude at http://127.0.0.1:4317 (canvas at http://127.0.0.1:5318):
1. Accept folder trust, approve the `studio` MCP server.
2. `teach me caching`. (f) expects the `studio-tutor` skill, not `interview-mentor`.
3. `What canvas context do you see attached to my message?`. (e) expects it to quote `[canvas: L1-master … Kafka …]`.
4. `draw a URL shortener with 3 steps, then highlight the cache`. (d) and (f) expect `studio-draw`, a diagram on the canvas and no permission dialog.
5. (b) While Claude is still working on step 4, type in the page's **Ask** box and press Ask; it must wait. Then send
   `run ls in the shell`, and while its permission dialog is open press Ask again. It must not type into the dialog. Answer the dialog yourself.
6. `node spikes/check-run.mjs` grades the session from `a-pty/hook-events.log` and the transcript.

The server now also logs `_state`, `_ask` and `_inject` events to the hook log for the (b) grade. The grader was tested on fake
passing and failing logs; `a-pty/selftest.js` still passes 7/7.

## (c) follow-up fixes, 7 Dec

- **Edges route around cards after a single-node drag.** `src/route.ts` does orthogonal shortest-path routing over a grid
  of card edges, port stubs and the midlines between them, with a penalty per bend. An edge keeps its (translated) ELK route
  while that route is clear; if a moved card now sits on it, or its two ends moved differently, it is rerouted. Every card,
  the user's included, is an obstacle.
  - Verifier stress test: 11 nodes × 3 far drags. 19 valid cases (14 skipped because the card landed on another card), **0 crossings,
    0 detached edges**, worst reroute 6–9 ms.
- **Fit leaves room for overlays.** `fitToFreeArea()` fits the diagram into the screen area not covered by the palette, the step
  panel or tldraw's style panel. `highlight` uses it too. The verifier now fails if any overlay covers a card or frame.
- **The Claude-link badge moved into the step panel header**, so it is off tldraw's license badge (verifier-checked).
- The canvas takes `?studio=<port>` and `?link=off`, so test pages never take over a running session's link. `shoot.mjs`
  defaults to `link=off`.
- Known artifact: moving a card out of its frame with `updateShape` (the tests do this) leaves it clipped inside the frame.
  A real mouse drag reparents it. Not a router issue.

## (g) plugin eval: billing answer (docs, 7 Dec)

- "Eval runs, judge-scored graders, and `claude plugin eval init` call the model with your credentials, so they count against
  your plan's usage limits or your API bill." The subscription login works; there is no flag to force subscription or API.
- It runs sandboxed: a temporary home and config, with no personal settings, hooks, CLAUDE.md, other plugins or global skills.
  So (g) cannot catch the skill collision that (f) tests.
- Cost of one case at the default `runs: 3`: about 6 agent runs (3 with the plugin, plus a 3-run no-plugin baseline) and 3 judge
  calls per `llm` grader per run. `--ablation none` skips the baseline. `--max-cost-usd` caps the list-price estimate, not plan usage.

## (c2) Excalidraw look test, 7 Dec

The user said Excalidraw's style looked cleaner, so `c2-excalidraw` renders the **same spec with the same ELK positions**
in Excalidraw 0.18.1 (MIT): roughness 0 (no sketch), the Nunito font, Excalidraw's own palette, and our icons as SVG images.
Light and dark themes (dark is Excalidraw's own colour-invert filter). `npm run build && npm run preview`, then `node shoot.mjs`.

What switching would cost:
- **Frames can't nest** in Excalidraw, and L1 nests App and Data tiers inside Region. Groups are drawn as rounded
  rectangles plus a label, so you lose frame behaviour (drag the frame and its children follow; clipping).
- **A card is 4 elements** (box, icon image, 2 texts) instead of one custom shape. They need to be grouped so they move as one, and
  "click a node" has to map any of the four back to the node.
- **Edges.** ELK's route draws fine as a plain arrow. But a bound arrow (one that follows a drag) gets its endpoints recomputed
  by Excalidraw, and elbow arrows auto-route themselves (they won't follow ELK). So our drag rerouting (`route.ts`)
  would have to be redone against Excalidraw's binding model.
- **Step reveal.** There is no visibility API, so steps mean rebuilding the scene, or using opacity.
- Text is measured when created, so fonts must load first (the first shots clipped "Mobile app" → "Mobile apr").
- **Gains:** no license key or watermark, a very familiar UI, and a clean light look by default.

**Outcome:** the user saw that the difference was only light vs dark. tldraw stays (nested frames, one-shape cards,
our routing). It gets a **light theme by default**, with Excalidraw's open-color palette and thin full-colour borders; dark stays
available. Our colours follow tldraw's own theme switch (menu → dark mode), and `?theme=dark` forces dark. The verifier passes in light
and also shoots `step-5-dark.png`.
