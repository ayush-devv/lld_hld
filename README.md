# Interview Studio

A local HLD + LLD system-design interview tutor. It has a tldraw canvas with icon cards and auto-layout (ELK), and runs the real
`claude` CLI embedded in the page. A studio MCP server lets Claude read and draw on the canvas.

- `PLAN.md`: the plan (architecture, curriculum, build phases).
- `spikes/`: P0 risk spikes (throwaway code). Results are in `spikes/SPIKES.md`.
- `course/`: the syllabus keyed to the roadmap, and the generated `TRACKER.md`.
- `kb/`: the source index and `SOURCES.md`, the source registry with licenses (most sources are link-only).
- `research/`: background research behind the plan.

Run the spike demo: `node spikes/dev.mjs` (canvas at :5318, embedded Claude at :4317).
