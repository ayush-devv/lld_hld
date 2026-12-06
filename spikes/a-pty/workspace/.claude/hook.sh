#!/bin/sh
# Forward a Claude Code hook event (JSON on stdin) to the studio server; print its reply (used by UserPromptSubmit).
# Never block or fail the session if the server is down.
curl -s -m 2 -X POST -H 'content-type: application/json' --data-binary @- "http://127.0.0.1:${STUDIO_PORT:-4317}/hook/$1" || true
