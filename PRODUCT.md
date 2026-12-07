# Interview Studio: product strategy (7 December 2026)

This is the product view on top of PLAN.md (how it's built) and research 01–04 (evidence).

Evidence tags used below:
- **[proven]**: there are measured numbers.
- **[seen]**: another project ships it.
- **[hypothesis]**: new to us, needs a cheap test.
- **[S]**: unverified, from a search snippet only.

## 1. Who, what job, how we know it works

**User.** One learner going from SDE-1 to SDE-2 (HLD + LLD). Local and private, on a Claude subscription.
Not a SaaS, and not a marketplace.
"Beating the competition" means this learner gets more out of it than out of Hello Interview, Codemia, Exponent or the open-source tools.

**Job to be done.** "Walk into an HLD/LLD round knowing how to approach any problem, defend my choices with numbers,
and survive the follow-ups. And know beforehand whether I'm ready."

**North-star metric.** Rubric score on an **unseen problem in a timed Mock**, trending up over the weeks.

| Guardrail metric | Target | Why |
|---|---|---|
| Answer leak rate (Telling@k: the tutor names a must-cover item before you do) | < 10% in Design, ~0% in Mock | ChatGPT as a tutor leaks 47–66% of the time [proven: MRBench, MathDial] |
| Acceptance of valid alternatives (the score doesn't drop for a valid variant) | 100% on the seeded pairs | Users complained that valid alternatives were penalised [S, research 02] |
| Wrong-feedback rate (claimed mistakes that aren't real) | < 5% | 59% wrong feedback without an answer key [proven: MathDial]; an answer key in the prompt fixed it [proven: Bastani] |
| Grader agreement with hand labels | κ ≥ 0.6 on 30–50 labelled transcripts | Small LLM judges correlate ≤ 0 with humans on pedagogy [proven: MRBench] |
| Engagement: reps per week | ≥ 4 sessions | Khanmigo's bottleneck was engagement, not quality [proven: NBER RCT] |

## 2. Five points of view → requirements

| POV | What matters from here | Requirements it creates |
|---|---|---|
| **Learner** | No time; doesn't know how to start a problem; diagrams get lost; no honest signal of readiness | A fixed mind map in every session · one persistent master diagram · short daily reps · a readiness view built on evidence, not vibes |
| **Hiring bar (interviewer)** | Drives the conversation, scopes with numbers, defends trade-offs, goes deep when probed, handles curveballs, manages time. Fails on: jumping to solutions, no numbers, folding under pushback | Mock never leads (design-room contract [seen]) · server-side clock and hint count in the context · a curveball engine · a trade-off audit: every choice has an alternative and a reason [seen: jkhoffman] |
| **Learning science** | Retrieval practice, spaced review, worked example → fading, desirable difficulty, metacognition. Unguarded AI *hurts* exam scores (−17%) [proven: Bastani] | Answer key in the tutor's prompt · a 4-rung hint ladder with a floor and every refusal giving a next move [seen + proven] · mistakes become FSRS cards · predict your score before feedback (calibration) [hypothesis] |
| **Competitors** | Commercial: stage feedback (Hello Interview), opaque grading (Codemia), human mocks (interviewing.io). Pricing not checked. Open source: ~20 tiny projects, **none uses tldraw, none has LLD, none evaluates its tutor** [research 04] | Compete where they're absent: measured tutor quality, LLD, a growing master diagram, deterministic checks on *your* drawing |
| **Builder / cost** | One person; subscription billing; evals use plan quota; content licenses | No `claude -p` or Agent SDK (API-key path, PLAN §2): the grader is a **subagent inside the embedded CLI** · small eval suites · deterministic code wherever possible (cheaper, can't hallucinate) · link-only for paid content (kb/SOURCES.md) |

## 3. Ideas, scored

Impact is against the north star, from 1 to 5. Effort is S (days), M (about a week) or L (more).

| # | Idea | Source | Evidence | Impact | Effort |
|---|---|---|---|---|---|
| 1 | Answer key per problem: crux, listen-for, baseline / acceptable variants / red flags, common mistakes → responses, probe ladder, "if they ask" facts; scenario cards with fresh numbers each round | level-up, design-room, Bastani | proven + seen | 5 | M |
| 2 | Interviewer contract: never name a component first; one probe then wait; "Okay./Noted." in Mock; self-check before each message; LEAK log | design-room | seen | 5 | S |
| 3 | 4-rung hint ladder (re-ask → narrow → name the tension → binary choice), floor set per mode, rung logged | design-room, OATutor, Khanmigo | seen + proven | 5 | S |
| 4 | Firewalled grader subagent: transcript + canvas timeline + answer key only; enum scores + `not_assessed`; quote per score; trade-off audit; total computed in code | jkhoffman, celso, Aria | seen | 5 | M |
| 5 | Small eval harness from P3 on: simulated candidates (weak, misconception, "just tell me", gibberish, injection), binary judges, Telling@k / Success@k / alternative acceptance / pushback | Interviewer, MathDial, MRBench | proven method | 5 | M |
| 6 | **Napkin-math overlay**: your estimates (QPS, sizes) flow along your drawn edges; a node turns red when the load exceeds the capacity in a pinned table; the bottleneck is found by code, not by Claude | none (SystemForge scores wiring only) | hypothesis | 4 | M |
| 7 | **Failure drills on your drawing**: the studio marks a node down (DB, region, cache) and you trace what breaks; Claude probes; impact is checked against graph reachability | design-room curveballs, made visual | hypothesis | 4 | M |
| 8 | **LLD with executable tests**: class-box shapes + your code + an answer-key test suite (incl. concurrency) run locally by Claude Code | none (only an unlicensed YAML rubric exists) | hypothesis | 5 | L |
| 9 | Canvas role by mode: Learn = Claude draws; Design = Claude scribes verbatim; Mock = observe, then red callouts on your drawing | kirilxd, drawthesystem | seen | 4 | S |
| 10 | Canvas quality: row/col hints in the spec, layout lints in the report ("fix on next change, offer once"), user-edit diff in `get_canvas`, `view_canvas` screenshot | draw.io MCP, tldraw kit | proven (A/B) | 3 | M |
| 11 | Mistake bank → FSRS review cards that carry the diagram snippet | PLAN §6 Review | proven (spacing) | 4 | M |
| 12 | Interview replay: canvas time-lapse + transcript, with grader notes pinned to moments | interviewing.io replays (human-annotated) | seen (no AI version found) | 3 | M |
| 13 | Two references after a Mock: the full study map and "what a strong candidate draws in 45 minutes", plus a diff against yours | drawthesystem | seen | 4 | S |
| 14 | 10-minute drills: estimation sprint, spot the SPOF in a planted-flaw diagram, defend a trade-off | none | hypothesis | 3 | S–M |
| 15 | Reverse mode: Claude is a flawed candidate, you interview it | Interviewer's LLM candidate, turned around | hypothesis | 2 | S |
| 16 | Confidence calibration: predict each rubric score before feedback; track the gap | Bastani (students overrated themselves) | hypothesis | 3 | S |
| 17 | Spoken answers (browser dictation into Ask) | – | hypothesis | 2 | S |

## 4. Decisions: Must / Differentiate / Later / Won't

**Must (table stakes; without these the tutor is worse than plain ChatGPT):** 1, 2, 3, 4, 9, 11, 13.

**Differentiate.** Four bets, chosen because they use our stack (a canvas that code can read, plus local Claude Code) and nobody has them:
1. **A measured tutor (#5).** Leak rate, alternative acceptance and grader κ are measured on every change. No competitor publishes this; no open-source project measures it.
2. **The napkin-math overlay (#6).** Your numbers run through *your* graph and the bottleneck is found deterministically. This teaches the core SDE-2 skill (numbers drive design), and code computes it, so it can't be hallucinated.
3. **Failure drills on your own drawing (#7).** It trains the follow-ups that sink candidates, made visual and checked against graph reachability.
4. **LLD with executable tests (#8).** No LLD exists in this space, and "your parking lot passes the concurrency tests" is a real signal, not an opinion.

Plus what we already have that nobody else does: a master diagram that grows across the curriculum, and nodes that stay put when Claude edits.

**Later, each with a cheap test first:**
- 12 replay: build it if you rewatch at least 2 mocks.
- 14 drills: build them if daily reps drop below 4 a week.
- 15 reverse mode, 16 calibration, 17 voice: one-evening prototypes, kept if you use them twice.
- 10 row/col hints: after our own blind A/B on L1 shows ELK losing.

**Won't:**
- multi-user SaaS;
- human mock marketplace;
- hiring predictions (scores are practice signals);
- copying paid content (link-only);
- `claude -p` / Agent SDK loops;
- the AI placing coordinates.

## 5. Sequencing: one thin vertical slice first, then breadth

- **Slice problem:** URL shortener, taken through Learn → Design → Mock with its answer key, hint ladder, grader and evals.
- **Then breadth:** more problems and the differentiators.
- **Phase table:** in PLAN.md §10.
