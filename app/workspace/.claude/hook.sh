#!/bin/sh
# Forward a Claude Code hook event (JSON on stdin) to the studio server and print its reply (UserPromptSubmit uses it).
# The token comes from the environment the studio server started Claude with. Never block or fail the session if the server is down.
curl -s -m 2 -X POST -H 'content-type: application/json' -H "x-studio-token: ${STUDIO_HOOK_TOKEN}" \
  --data-binary @- "http://127.0.0.1:${STUDIO_PORT:-4400}/hook/$1" || true
