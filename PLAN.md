# Interview Studio: HLD + LLD tutor platform. Plan v2

Status: **approved, P0 spikes in progress** (decisions in §11, results in `spikes/SPIKES.md`). 6 December 2026.
Research behind every choice: `research/01-claude-integration.md`, `research/02-tutor-quality.md`, `research/03-canvas.md`.

---

## 1. Problem → requirement → how we meet it

| Problem today | Requirement | How the platform meets it |
|---|---|---|
| Claude's diagrams are misaligned | Always-aligned diagrams | Claude never writes coordinates. It sends a semantic graph; **ELK.js** places everything (§5) |
| Diagrams are shallow and lost after the session | One master diagram that grows as you learn | Lesson graph laid out once, then **revealed step by step**; everything saved to disk |
| Copy-pasting JSON or files between Claude and the canvas | No copy-paste | Claude reads and writes the canvas **directly through MCP tools** |
| Can't point at a box and ask about it | Ask about any node | Click a node → **Ask** → the question and the node's context go straight into the Claude session |
| Hallucinated facts and numbers | Guardrails | Curated knowledge base with citations, calculator tool, answer keys, schema-validated outputs (§8) |
| "We don't know how to approach a problem" | Teach the method, not just facts | A fixed **HLD mind map** and **LLD mind map**; every design session moves through it stage by stage, with feedback at each stage (§6) |
| No idea whether the tutor is any good | Evals | Automated eval suite for facts, teaching behaviour, diagrams and mock scoring (§9) |
| Interviews make you draw | Drag-and-draw like Eraser | **tldraw** canvas: you draw, Claude reads your drawing and critiques it |

## 2. Platform or skill? Answer: a platform with Claude Code inside it

We compared 8 integration approaches (research 01). The decisive fact is **billing policy**:

- Anthropic's terms let you use your **subscription** with the **unmodified Claude Code binary**.
- Apps built on the Agent SDK (or a scripted `claude -p`) are pointed to **API keys** (pay per token), and
  personal use isn't explicitly carved out.

So the platform **doesn't build its own AI loop**. It **runs real Claude Code inside the app**, which gives us:

- a dedicated single-window platform (canvas, notes, progress, chat in one place)
- Claude Code's full harness (skills, hooks, MCP, memory, sessions) at no extra cost on your subscription
- the **lowest-risk** option on billing policy (the personal-app case isn't explicitly settled anywhere, but this
  is closest to the documented carve-out)

```
┌──────────────────────────── Interview Studio (browser, localhost) ───────────────────────────────┐
│  ┌─ Canvas (tldraw) ──────────────────────────────┐  ┌─ Side panel ──────────────────────────┐ │
│  │ Eraser-style dark canvas, icon shapes, frames  │  │ [Notes] [Mind map] [Progress]          │ │
│  │ You draw  ·  Claude draws  ·  step slider       │  │ ┌─ Claude (real `claude` CLI) ───────┐ │ │
│  │ Click node → [Ask] [Explain] [Quiz me]          │  │ │ embedded terminal (xterm.js)       │ │ │
│  └─────────────────────────────────────────────────┘  │ └────────────────────────────────────┘ │ │
│  Modes:  Learn  ·  Design  ·  Mock  ·  Review          └────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
          ▲  WebSocket (live canvas sync)                     ▲ PTY (runs unmodified `claude`)
┌─────────┴───────────────────────────────────────────────────┴────────────────────────────────────┐
│ Studio server (Node + TypeScript), the single owner of state                                      │
│  • MCP endpoint (HTTP) → tools Claude calls: canvas · learning · knowledge base · calculator      │
│  • Diagram pipeline: validate spec → ELK layout → canvas shapes                                   │
│  • Stores: course/ (diagrams, notes, progress, question log) as JSON/Markdown, git-friendly       │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
          ▲ loaded by Claude Code from this project folder
┌─────────┴─────────────────────────────────────────────────────────────────────────────────────────┐
│ Tutor plugin: skills (Learn / Design / Mock / Review) that contain ALL teaching rules, hooks       │
│ (selection + busy/idle), eval suite. CLAUDE.md only points to the skills (evals don't load it)     │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### How "Ask about this node" works (your second question)

1. You click a node and press **Ask**, then type "why a queue here?".
2. The studio server types that text into the embedded Claude session, with a context line:
   `[canvas: L1-master · step 4 · node "queue" (Kafka) · mode Learn]`.
   **Only when the session is idle.** Hooks (UserPromptSubmit / Stop) tell the server whether Claude is busy.
   While Claude is mid-turn or a dialog is open, questions wait in a queue shown on the Ask button. Otherwise
   typed text could land in a permission prompt and pick an option. Studio tools are allowlisted
   (`mcp__studio__*` in project settings), so canvas calls never open permission dialogs.
3. Claude can call `get_canvas` / `get_selection` for the full picture, answer in the terminal, and
   `highlight` or `annotate` the canvas.

Questions you type straight into the terminal also get the current selection added automatically
(UserPromptSubmit hook). One session, one memory, and your subscription covers it.

Fallbacks, if the embedded terminal is flaky: run `claude` in a normal terminal beside the browser (the hook +
MCP tools still work), or use **Channels**, Anthropic's research-preview push mechanism, for the Ask button.

## 3. Tool surface: what Claude can do (MCP)

| Group | Tools |
|---|---|
| Canvas | `get_canvas` (semantic graph of everything, including your drawn shapes), `apply_diagram(spec)` (validate → layout → draw; returns fixable errors), `reveal_step(n)`, `highlight(ids)`, `annotate(id, text)`, `get_selection`, `snapshot` (PNG, so Claude can *see* the result) |
| Learning | `get_progress`, `record_result(concept, rubric scores, evidence)`, `due_reviews` (spaced repetition), `log_question` |
| Knowledge | `search_kb(query)` → cited chunks, `get_answer_key(problem)` (required properties, hints) |
| Utility | `calc(expr)` for estimates, `write_notes(concept, md)` (shows up in the Notes tab) |

Every write is schema-validated. On a bad spec Claude gets back machine-readable errors and fixes them itself, so
broken diagrams never reach you.

## 4. Canvas: tldraw 5.x

- **Why tldraw:**
  - clean (not sketchy) drawing UX
  - custom icon shapes that arrows stay bound to
  - elbow arrows and frames
  - reactive selection for click-to-ask
  - atomic `editor.run`, theming for the dark Eraser look
  - an official MIT **agent starter kit** with validated actions to borrow from
- **License:** not open source. Free on localhost in development. For daily personal use we take the free
  **hobby key** (small "made with tldraw" watermark + telemetry).
- **Theme (decided 7 Dec):** light by default, using Excalidraw's open-color palette (the user found it cleaner, and spike c2 showed
  the only difference was light vs dark). Dark is still available through tldraw's theme toggle.
- **Fallback:** Excalidraw (MIT), if the license is ever a problem. Our graph + layout layers don't depend on the
  engine, so switching only rewrites the element mapping.
- **Rejected:**
  - React Flow: not a whiteboard
  - draw.io: no selection events
  - embedding Eraser: paid per call, no click hooks
- **Icon set (our own SVGs):** client, DNS, CDN, load balancer, API gateway, service, server, database, read
  replica, cache, queue/topic, worker, blob store, search index, external API, region/zone. LLD adds a
  **class box** shape (name / fields / methods) and relationship arrows.

## 5. Diagram pipeline (the alignment fix)

- **Spec format.** Claude writes a semantic graph, modelled on Eraser's public DSL: no coordinates, stable ids, a
  `step` tag on every element, nested groups, edge labels, and `sync`/`async` markers.
- **Layout.** ELK.js `layered` with nested groups (`INCLUDE_CHILDREN`), run in a Web Worker.
- **Stability rule.**
  - Planned lessons: the **whole lesson graph is laid out once**, and steps only reveal elements.
  - Unplanned additions: get positions from a seeded layout, applied **to new nodes only**. Existing nodes never move.
- **Edges.** A custom `spec-edge` shape draws **ELK's obstacle-avoiding orthogonal route**, with labels placed by ELK.
  Native elbow arrows were tried in spike (c) and cut through nodes, because they can't follow bend points.
  - On a move, edges reroute in the same transaction. A frame drag translates the ELK route. A single-node drag, or any
    route a moved card now blocks, goes through our own orthogonal router around every card (`route.ts`, about 6–9 ms;
    done 7 Dec instead of re-running ELK with pinned nodes).
  - Arrows **you** draw stay native tldraw arrows.
- **Validation before render.** Unknown types, dangling edges, duplicate ids, orphan nodes, overlapping boxes, and
  **edges crossing nodes** (checked on the rendered canvas, at every step).
- **Visual self-check.** `snapshot` lets Claude look at the rendered PNG before saying "look at the canvas".

## 6. Teaching method

### The two mind maps (used in every design session)

**HLD:**
- 0 Restate
- 1 Requirements: top 3 FRs, quantified NFRs, out of scope
- 2 Core entities
- 3 API: one endpoint per FR, idempotency keys
- 4 Data flow (optional)
- 5 High-level design: walk each endpoint from client to store
- 6 Deep dives: per NFR, bottleneck → options → pick → trade-off
- 7 Wrap-up: weaknesses, what changes at 10x

**LLD:**
- 1 Requirements: use cases, rules, errors, concurrency
- 2 Entities and relationships: find the orchestrator
- 3 Class design: rules live with the state they govern
- 4 Patterns, only when a requirement needs one
- 5 Implementation: happy path → edge cases → trace a scenario
- 6 Concurrency
- 7 Extensibility

(Full versions, with sources, in research 02. Built on the Hello Interview, ByteByteGo and primer frameworks.)

The **Mind map** tab shows these stages live. A stage turns green only when its rubric bar is met, so you learn
the *order of thinking*, not just the answers.

### Four modes

| Mode | What happens |
|---|---|
| **Learn** | One concept per lesson: problem → mental model → internals (the canvas reveals steps) → numbers and trade-offs → real systems → interview follow-ups (you answer first) → 3-question recall check |
| **Design** | A guided problem, gated by stage: you do each mind-map stage, get feedback against the problem's answer key, then move on. Claude draws or corrects on the canvas |
| **Mock** | Timed (45 min), interviewer persona, **you draw**, and Claude gives hints only when asked. Ends with rubric scores, evidence quotes, and "what moves you up a band" |
| **Review** | Spaced-repetition (FSRS) recall cards built from your misses and misconceptions; opens each session |

**Teaching policy:**
- Ask before telling.
- One concept per turn.
- Hint ladder: nudge → hint → worked step → full reveal (after N tries, or whenever you ask). Pure Socratic
  questioning backfired for Khanmigo.

### Rubric (SDE-2 bar = 3–4 out of 5)

Requirements · Estimation · API/interface · Design (HLD/class) · Deep dives/scale · Fault tolerance/concurrency ·
Trade-offs · Patterns/extensibility (LLD) · Communication. Full table in research 02.

## 7. Curriculum: Basic → Medium → Advanced (HLD, then LLD)

This reuses the existing `interview-mentor` HLD units (H1–H34) and LLD units. The interview framework moves
**before** the first design problem. Each level has one master diagram that grows concept by concept, and ends
with design problems that must use everything taught so far.

| Level | Concepts | Design problems |
|---|---|---|
| **HLD Basic** | Web basics (DNS/HTTP), estimation, scaling + LBs, databases + indexing, caching + CDN, API design, **the interview framework** | URL shortener |
| **HLD Medium** | Replication, sharding + consistent hashing, CAP/consistency, queues/streaming, rate limiting + resilience, microservices + gateway, observability, security | Rate limiter, distributed cache, notifications, chat, news feed, typeahead |
| **HLD Advanced** | Distributed transactions (2PC, saga, outbox), consensus + locks + fencing, specialized structures (Bloom, geohash, HLL), CDC + event sourcing + streams | Crawler, Dropbox, YouTube, payments/wallet, Uber, BookMyShow, job scheduler, top-K/metrics |
| **LLD Basic → Advanced** | OOP + SOLID → patterns (Strategy, State, Observer, Factory…) → concurrency | Parking lot, vending machine, logger → LRU, elevator, ATM → Splitwise, chess, booking with concurrency |

**Content map (built 6 Dec 2026):**
- `course/syllabus.json` maps every unit to exact chapters and sections in the primer, karanpratapsingh, Alex Xu's notes,
  the AlgoMaster lists and DDIA.
- `course/TRACKER.md` is the generated study tracker: status, checklists and "candidates not in the roadmap".
- `kb/SOURCES.md` records each source's license and trust tier.

**Starting point:** `~/.claude/interview-mentor/progress.md` says you're on H4. Plan: start at the beginning
with a fast pass through Basic, and skip ahead wherever the recall check scores ≥ 3. From then on the platform
is the source of truth for HLD/LLD progress, and `interview-mentor` keeps the AI track and points to it.

## 8. Guardrails (anti-hallucination)

1. **Curated knowledge base** (`kb/`). Every chunk cites a **primary source** (book section, repo file,
   engineering-blog URL), never a summary written by Claude. Sources: DDIA (you own it), the system-design
   primer (public repo; check its license before copying text), official docs and engineering blogs. Hello
   Interview and ByteByteGo are stored as **links + your own notes**, not copied text. Factual claims cite a
   chunk, or are labelled "general knowledge".
2. **No company-specific claims** ("Netflix does X") without a source.
3. **Numbers:** arithmetic goes through `calc`. Latency figures come only from a pinned table (order of magnitude).
4. **Answer keys per problem** hold *required properties*, not one canonical diagram. Valid alternatives aren't
   penalised.
5. **Schema-validated outputs** for diagrams, scores and feedback. Every score quotes your words as evidence.
6. **Over-engineering detector:** flags components that no requirement justifies.
7. **Honest mocks:** scores are practice signals, not hiring predictions.

## 9. Harness and evals

| What we test | How | Tool |
|---|---|---|
| Tutor behaviour (right skill fires, tools called in the right order, doesn't dump answers) | Scripted cases with mocked canvas tools; graders: `tool_used`, `tool_order`, regex, llm-judge | `claude plugin eval` (official; MCP mocks supported) |
| Facts | 100–200 golden Q&As from the KB: must-include facts, must-not-say misconceptions, citation present, abstains when the KB has no answer. **You review a seed set before it counts**; otherwise Claude is grading Claude | `claude plugin eval` llm graders (promptfoo if we outgrow it) |
| Teaching | Simulated learners (confused, overconfident, wrong, "just tell me"); rubric: asks first, names the misconception, hint ladder works, recall check | plugin eval multi-case + human spot checks (LLM judges are weak at pedagogy) |
| Diagrams | Deterministic: no dangling/orphan nodes, every FR → API → path to a store, answer-key components present, **layout stable across steps**, no overlaps | Vitest |
| Mock scoring | 10–20 transcripts you score by hand as anchors; judge agreement within 1 point; 3–5 runs to measure variance | small script |

Evals run on every change to the skills, KB or pipeline. They count against plan usage, so the fast suites run on
every change and the full suite runs weekly.

## 10. Build phases (each starts with a spike that kills the biggest risk)

| Phase | Deliverable | Exit test |
|---|---|---|
| **P0 Spikes** (≈2–3 days) | (a) `claude` runs in xterm.js via node-pty with your login; (b) injecting text while Claude is busy or a dialog is open is safely queued; (c) tldraw + ELK renders the dense L1 master diagram cleanly at every step; (d) Claude calls one MCP tool on the studio server and the canvas updates live; (e) our UserPromptSubmit hook works alongside lean-ctx's; (f) in the embedded session, "teach me caching" / "draw this" fire *our* skills, not the global `interview-mentor` / `excalidraw`; (g) `claude plugin eval` runs one case with a mocked tool. Also apply for the tldraw hobby key | All pass, or we switch to the documented fallback |
| **P1 Canvas** (**done 7 Dec**, `app/`, 36/36 checks) | Studio server + tldraw app: light/dark theme, icon shapes, frames, spec validator, ELK pipeline (Web Worker), step slider, WebSocket sync, persistence | Hand-written L1 master spec renders aligned; nothing moves between steps |
| **P2 Bridge** (**one screen built 7 Dec**: canvas + embedded claude panel, Ask chips, queue, selection hook, 49/49 checks; left: click-node → Ask → highlight with the real Claude) | MCP tools (canvas + utility), embedded terminal, Ask button, selection hook, snapshot | Click a node → Ask → Claude names the node and highlights it |

**Revised 7 Dec 2026 after research 04 + PRODUCT.md:** build one vertical slice first (the URL shortener through every mode), with evals from the start. Numbers in brackets refer to the ideas in PRODUCT.md §3.

| Phase | Deliverable | Exit test |
|---|---|---|
| **P3 Slice: Learn + tutor core** | Answer-key format [1] + the URL-shortener key · interviewer contract [2] and hint ladder [3] in the `studio-tutor` / `studio-design` skills · canvas roles by mode [9] · Learn lesson for its concepts · progress store · **mini eval harness** [5]: 3 simulated learners, leak rate + alternative acceptance on this one problem | The lesson runs end to end with the real Claude; leak rate < 10%; the valid-alternative pair scores the same |
| **P4 Slice: Design + Mock + grader** | Stage-gated Design (mind-map tab) · timed Mock: server clock + hints used in the context hook, curveball from a scenario card · **grader subagent** [4] (`.claude/agents/grader.md`, restricted tools, gets only the transcript, canvas timeline and key; enum scores, a quote per score, total computed in code) · two references + diff [13] · red callouts on your drawing · mistakes → FSRS cards [11] | A URL-shortener mock is scored with evidence; the grader reaches κ ≥ 0.6 against 10 hand-labelled transcripts (grow the set to 30–50 later) |
| **P5 Differentiators** | Napkin-math overlay [6] · failure drills [7] · canvas quality: lints, user-edit diff, `view_canvas`, then row/col hints [10] if our blind A/B on L1 says ELK loses | You find the bottleneck and the failure blast radius on your own drawing, and code agrees |
| **P6 Breadth** | HLD Basic → Medium → Advanced problems and lessons, each with an answer key and eval cases; Review mode daily | Level exit bars met on unseen problems |
| **P7 LLD** | Class-box shapes, LLD mind map, LLD with executable tests [8] (concurrency included) | Parking lot + LRU + elevator pass their test suites; LLD mock scored |
| **Later** | Replay [12], 10-minute drills [14], reverse mode [15], confidence calibration [16], voice [17]: each behind the cheap test in PRODUCT.md §4 | – |

## 10a. Risks

| Risk | Mitigation |
|---|---|
| **Skill trigger collision.** Global `interview-mentor`, `excalidraw` and `architecture-partner` load in every project and can steal prompts inside the studio. Plugin evals exclude other plugins, so they won't catch this | Narrow those skills' descriptions ("not inside Interview Studio") **and** add a project rule; P0 spike (f) checks it in the real environment |
| Typing into the PTY at the wrong moment | Idle-only injection + queue (§2); P0 spike (b) |
| Hook coexistence with lean-ctx's UserPromptSubmit hook (and its MCP server is currently timing out) | Our hook only *adds* context; P0 spike (e) |
| Teaching rules not under test | All rules live in plugin skills, not CLAUDE.md (evals exclude CLAUDE.md and memory) |
| KB becomes Claude grading Claude | Primary-source citations + your review of the golden seed set (§8, §9) |
| tldraw hobby key is granted at their discretion; v5 changes fast | Localhost works meanwhile; pin the version; Excalidraw fallback |
| ELK on dense diagrams / cross-group edges | Prove it on the busiest diagram in P0, not a toy |
| Claude Code auth/channel behaviour changes between releases | Pin and record `claude --version`; never set `ANTHROPIC_API_KEY` or use `--bare` |
| **The build competes with study time** (1–1.5 h on weekdays) | See the effort estimate below; studying starts at the end of P3 |

## 10b. Effort estimate (rough, at your pace with Claude doing most of the coding)

P0 ≈ 1 weekend · P1 ≈ 1 week · P2 ≈ 1 week · P3 ≈ 1–2 weeks → **studying on the platform can start in about 4–5
weeks**. P4 and P5 overlap with studying. Meanwhile, keep learning with the existing `interview-mentor` (DDIA
track), so prep never pauses for the build.

## 11. Decisions (closed 6 Dec 2026, plan approved → P0 started)

- **A. Canvas: tldraw** (hobby key). The user's criterion: *"a drawing tool which have the icons and good design
  drawing env"*. tldraw fits best: clean shapes, plus custom icon shapes that arrows stay bound to.
  **Confirmed 7 Dec 2026:** the user reviewed the spike (c) screenshots (step-5, detail at 100%, user-drawn icons +
  arrows) and said "perfect". tldraw is final, and Excalidraw stays only as a license fallback.
- **B. Chat: embedded** in the app (node-pty + xterm.js).
