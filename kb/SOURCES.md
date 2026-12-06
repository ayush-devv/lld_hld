# Source registry

Which outside content Interview Studio uses, **what we're allowed to store**, and **how much to trust it**.
Surveyed 6 Dec 2026 (stars and licenses from the GitHub API and each repo's LICENSE/README).

## Rules

1. **Store vs link.** Only sources marked **store** may have text copied into `kb/`, always with attribution.
   Everything else is **link-only**: we keep titles and URLs (the `kb/index/*.json` files) plus your own notes, never
   their text or images.
2. **Tiers decide what can be cited as fact** (PLAN.md §8).
   - **Primary:** books you own, papers, official docs, engineering blogs. KB facts must cite one of these.
   - **Secondary:** good summaries; use them for learning, problem lists and "read this".
   - **Index:** link lists; use them for coverage checks and discovery.
   - Secondary and index sources **feed the syllabus, not KB citations**. In particular, `liquidslr` notes are never
     cited as fact.
3. **Links are generated, never hand-typed.**
   - `node kb/tools/build-index.mjs` refreshes the indexes from the live repos. GitHub anchors are self-checked
     against each README's own table of contents.
   - `node course/tools/build-tracker.mjs` resolves every syllabus reference and fails on any it can't resolve.
4. **Non-GitHub resources** (Hello Interview, YouTube channels, courses) get no URL unless it was fetched and checked
   in the same session. This is the existing interview-mentor `resources.md` rule.

## Indexed sources (used by `course/syllabus.json`)

| id | Repo | ⭐ | License | Use | Tier | What it gives us |
|---|---|---|---|---|---|---|
| `primer` | donnemartin/system-design-primer | 379k | CC BY 4.0 | **store** (attribute) | secondary | Concept sections, 8 worked problems, estimation tables, OOD index |
| `karan` | karanpratapsingh/system-design | 47k | CC BY-NC-ND 4.0 | link-only | secondary | Course-style chapters (networking → security), 5 worked problems |
| `xu` | liquidslr/system-design-notes | 30k | none, notes on Alex Xu's copyrighted *System Design Interview* Vol 1+2 | link-only (no text, no images) | secondary | 28 chapters: 3 method chapters + 25 problems |
| `algomaster-hld` | ashishps1/awesome-system-design-resources | 44k | GPL-3.0 (list); articles on algomaster.io | link-only | index | Concept checklist (73) + 45 problems by difficulty |
| `algomaster-lld` | ashishps1/awesome-low-level-design | 28k | GPL-3.0 (list); articles on algomaster.io | link-only | index | OOP, SOLID, UML, 22 patterns, concurrency + 42 problems |

## Surveyed, not indexed yet

| Repo | ⭐ | License | Why it matters | When |
|---|---|---|---|---|
| ByteByteGoHq/system-design-101 | 92k | CC BY-NC-ND 4.0 | Visual one-pagers. Good quick refreshers, link-only | Add to Review mode cards (P3) |
| binhnguyennus/awesome-scalability | 76k | MIT | Curated **engineering-blog** links by topic, which leads to **primary** sources | First stop when building KB v1 citations (P3) |
| madd86/awesome-system-design | 13k | CC0 | Link list (papers, blogs) | Discovery only |
| theanalyst/awesome-distributed-systems | 12k | none | Papers and courses for the Advanced level | H13/H14 deep dives |
| InterviewReady/system-design-resources | 19k | GPL-3.0 | Engineering-blog and paper links | Discovery only |
| checkcheckzz/system-design-interview | 24k | none | Older list of company-architecture links (last push 2023) | Low priority |
| DovAmir/awesome-design-patterns | 50k | none | Architecture and cloud patterns lists | Beyond LLD scope for now |
| yangshun/tech-interview-handbook | 144k | MIT | General interview prep (behavioural, DSA) | Out of scope (HLD/LLD only) |
| prasadgujar/low-level-design-primer | 8k | none | Small LLD link list, covered by algomaster-lld | Skip |

## Primary sources already in the plan

- **DDIA** (Kleppmann), which you own. The syllabus refers to it by **chapter title**, using the **2nd edition**
  (Kleppmann & Riccomini, 2026), as decided on 7 Dec 2026.
- Engineering blogs and papers, reached through `awesome-scalability` and the papers lists above.
- Official docs (Postgres, Redis, Kafka, etc.), cited per KB chunk.
- Hello Interview, Alex Xu's books, and YouTube channels: see `~/.claude/skills/interview-mentor/resources.md`.
  Store links and your own notes only.
