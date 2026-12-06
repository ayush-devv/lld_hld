---
name: studio-draw
description: Interview Studio diagrams. Use for any request to draw, diagram, sketch or change an architecture inside Interview Studio, such as "draw this", "draw a URL shortener" or "add a cache in front of the DB". It draws on the live studio canvas with mcp__studio__apply_diagram. Use it instead of the global excalidraw skill inside this project; never write .excalidraw files here.
---

# Studio draw

- To change the open diagram, call `mcp__studio__get_canvas`, then send the WHOLE updated spec with the same `id` to `mcp__studio__apply_diagram`.
  Existing nodes keep their places (including ones the user moved); new nodes go next to their neighbours.
- A new `id` creates and opens a new diagram. `list_diagrams` / `open_diagram` switch between saved ones.
- The spec has `id`, `title`, `direction?` (RIGHT|DOWN), `steps` [{n,title}], `groups` [{id,label,parent?}],
  `nodes` [{id,type,label,tech?,group?,step,until?}] and `edges` [{id,from,to,label?,async?,step,until?}].
- Node types (only these): client, mobile, dns, cdn, lb, gateway, service, server, database, replica, cache, queue, worker, blob, search, external.
- Every node needs at least one edge, and an edge's step must be no earlier than the steps of both its ends.
- Never give coordinates; the canvas lays out and routes everything. If it returns errors, fix them and call again.
- Read the returned report: if it lists overlaps or crossings, say so instead of claiming the diagram is clean.
