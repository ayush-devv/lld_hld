---
name: studio-draw
description: Interview Studio diagrams (spike f stub). Use for any request to draw, diagram, sketch or update an architecture inside Interview Studio, such as "draw this" or "draw a URL shortener". It draws on the live studio canvas with mcp__studio__apply_diagram. Use it instead of the global excalidraw skill inside this project; never write .excalidraw files here.
---

# Studio draw (spike stub)

Start your reply with the line `[studio-draw]` so the spike can see which skill fired.
Build a semantic spec and call `mcp__studio__apply_diagram`. The spec has `id`, `title`, `steps` [{n,title}], `groups` [{id,label}], `nodes` [{id,type,label,tech?,group?,step}] and `edges` [{id,from,to,label?,async?,step}].
Node types (only these): client, mobile, dns, cdn, lb, gateway, service, server, database, replica, cache, queue, worker, blob, search, external.
Every node must have at least one edge, and each edge's step must be no earlier than the steps of both its ends.
If it returns errors, fix them and call it again. Don't give coordinates; the canvas lays out the diagram itself.
