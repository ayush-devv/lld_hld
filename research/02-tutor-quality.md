# Research 02: Tutor quality — approach frameworks, rubric, evals, guardrails (researched 6 December 2026)

Labels: [F] = page fetched and read; [S] = search snippet only, unverified. "Synthesis" = our own design proposal.

## 1. Source frameworks

- **Hello Interview HLD delivery framework** [F] hellointerview.com/learn/system-design/in-a-hurry/delivery —
  Requirements (~5m: top 3 FRs, 3–5 quantified NFRs) → Core entities (~2m) → API (~5m, REST default) →
  optional data flow → High-level design (10–15m, one endpoint at a time) → Deep dives (~10m, against the NFRs).
  Estimate only when the numbers change the design.
- **ByteByteGo 4 steps** [F] — scope (3–10m) → high-level design + buy-in (10–15m) → deep dive (10–25m) → wrap-up
  (3–5m). Red flags: over-engineering, answering before scoping, silence.
- **system-design-primer** [F] — use cases and constraints → high-level design → core components → scale.
- **Grokking RESHADED** [S] — Requirements, Estimation, Storage, High-level design, APIs, Detailed design,
  Evaluation, Distinctive component.
- **Hello Interview LLD framework** [F] — Requirements (~5m) → Entities and relationships (~3m) → Class design
  (10–15m; rules live with the state owner) → Implementation (~10m; happy path, then edge cases, then trace a scenario)
  → Extensibility (~5m).
- **awesome-low-level-design** [F] — OOP, relationships, SOLID, GoF patterns, UML, concurrency; problem ladder
  easy → medium → hard.
- **SDE-2 bar** [F] (Hello Interview levels post): mid-level candidates lead requirements, API, schema and HLD. The
  interviewer drives deep dives. Breadth is probed more than depth.
- **Exponent/Aced rubric** [F] aced.io: scores 1–5 on Requirements, Design + trade-offs, Scalability, Fault
  tolerance, Communication.

## 2. HLD mind map (Synthesis — walk it every time)

- 0. Restate (30s): one sentence; the actor; the core verb
- 1. Requirements (~5m)
  - Functional: top 3 "Users can…", plus what's out of scope
  - Non-functional, quantified: DAU/RPS, read:write ratio, p99 latency, consistency vs availability per
    feature, durability (fintech: correctness, idempotency, audit)
  - Estimation only if it changes a decision (done with a calculator tool, not recall)
- 2. Core entities (~2m): nouns + key fields
- 3. API (~5m): one endpoint per FR; auth from the token; pagination; idempotency key on writes
- 4. Data flow (optional): pipelines and async work
- 5. High-level design (10–15m): walk each endpoint from client → LB/gateway → service → store; justify each
  store; mark "later" spots (cache, queue, CDN)
- 6. Deep dives (~10m): per NFR, bottleneck → options → pick → trade-off. Common topics: caching and
  invalidation, shard key, replication and consistency, queues + retries + DLQ, rate limiting, hot keys,
  failure modes, idempotency, observability
- 7. Wrap-up (2–3m): recap, known weaknesses, what changes at 10x
- Cross-cutting: think aloud; check in; give 2 options before picking; no over-engineering

## 3. LLD mind map (Synthesis)

- 1. Requirements: use cases (actor → action), rules and invariants, errors, out of scope, concurrency?
- 2. Entities and relationships: an entity has state or rules (otherwise it's a field or enum); identify the
  orchestrator (e.g. ParkingLot); composition vs aggregation vs inheritance (inheritance only when behaviour varies)
- 3. Class design: minimal state + small public API per class; rule lives with its state; interfaces at
  variation points; SOLID check
- 4. Patterns, only when a requirement justifies them: Strategy, State, Observer, Factory
- 5. Implementation: confirm format; happy path → edge cases → trace a scenario
- 6. Concurrency: shared mutable state; locks vs atomics vs single writer; double-booking; idempotency
- 7. Extensibility: show which class or interface absorbs the change

## 4. Rubric (1–5; the SDE-2 bar is 3–4)

| Dimension | Weak (1–2) | SDE-2 bar (3–4) | Applies to |
|---|---|---|---|
| Requirements and scoping | Starts designing before scoping | Top FRs + quantified NFRs, out-of-scope stated, answers drive the design | HLD + LLD |
| Estimation | Skipped when it mattered, or numbers implausible | Order-of-magnitude math that leads to a decision | HLD |
| API / interface | Missing or inconsistent | One endpoint per FR, idempotent writes | HLD (LLD: public methods) |
| HLD / class design | Missing parts; god classes | Works end to end; clear responsibilities | HLD / LLD |
| Deep dives / scale | Names tech with no reasoning | Handles 1–2 bottlenecks well when prompted | HLD |
| Fault tolerance / concurrency | Ignores failures and races | Names them and proposes standard fixes | HLD + LLD |
| Trade-offs | Doesn't justify choices | Gives alternatives, justifies the pick | HLD + LLD |
| Patterns / extensibility | Pattern-stuffing or rigid | Patterns tied to requirements; a change lands in one place | LLD |
| Communication | Silent; has to be steered | Thinks aloud, checks in, takes hints | HLD + LLD |

## 5. Lessons from existing products

1. **Stage-gated feedback** (Hello Interview Guided Practice): feedback at each step, not one review at the end.
2. **Grade against a per-problem answer key** (Show HN tool) plus a published rubric. Codemia's opaque
   grading is the anti-example.
3. **Required properties, not one canonical diagram.** Blind users complained that valid alternatives were
   penalised [S].
4. **Replayable, structured sessions** (interviewing.io's Excalidraw replay; Codemia's design form).
5. **Socratic needs an escape hatch.** Khanmigo users quit when answers were withheld (NBER RCT, via KQED [F]).
   Use a hint ladder that reveals after N tries or on request.

## 6. Evals plan

| What | How | Tool |
|---|---|---|
| (a) Facts | 100–200 golden Q&As from our knowledge base, each with must-include facts and must-not-say misconceptions; citation faithfulness; questions with no KB answer to test abstention | promptfoo / Inspect AI |
| (b) Pedagogy | Simulated learners (confused, overconfident, wrong, "just tell me"); rubric: asks first, one concept per turn, names the misconception, hint ladder works, recall check (LearnLM [F] arxiv 2407.12687, MRBench [S]) | promptfoo simulated-user (set `PROMPTFOO_DISABLE_REMOTE_GENERATION=true`) / Inspect / plugin eval |
| (c) Diagrams | Deterministic graph checks: no dangling or orphan nodes; every FR → API → path to a store; required components from the answer key; anti-patterns flagged; over-engineering flagged. LLD class-graph equivalents | node:test / Vitest |
| (d) Mock scoring | 10–20 human-scored anchor transcripts; judge-vs-human agreement within 1 point; 3–5 runs to measure variance; judge prompt separate from tutor | small script + Inspect |

Caveat: LLM pedagogy judges correlate poorly with humans (TutorBench [S] reports frontier models < 60% on
tutoring rubrics), so keep human spot-checks.

## 7. Guardrails

1. Curated knowledge base + required citations; otherwise label a claim "general knowledge, unverified".
2. No company-specific claims without a source.
3. Arithmetic via a tool. Latency numbers only from a pinned table (Dean/Norvig ~2012, order of magnitude only).
4. Schema-validated outputs for scores, feedback and diagrams; each score quotes the evidence span.
5. Load the answer key before evaluating (Khan: accuracy rose when human solutions were in context [F]).
6. Accept alternatives that meet the required properties.
7. Pedagogy policy: one concept per turn; ask, then hint ladder, then reveal; end with a recall question.
8. Spaced repetition: missed items become FSRS cards (ts-fsrs, MIT [S]); each session opens with a 3–5 question recall check.
9. Mocks end with per-dimension scores, evidence, and "what moves you up a band". They are practice signals,
   not hiring predictions.
10. Over-engineering detector: flag components that no requirement justifies.
