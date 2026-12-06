# Research 01: How to integrate Claude (researched 6 December 2026)

Sources: code.claude.com docs (legal-and-compliance, authentication, agent-sdk/*, headless, channels, mcp, hooks, plugin-evals).

## Key finding: subscription vs API billing

- The Agent SDK docs say to use an **API key**. The legal page says: "Developers building products or services
  … including those using the Agent SDK, should use API key authentication." Subscription credentials are
  for "ordinary use of Claude Code and other native Anthropic applications."
- Carve-out: an end user may sign in to the **unmodified Claude Code binary** with their own subscription.
- A personal, single-user app that embeds the SDK or `claude -p` on a subscription is **not explicitly
  addressed**, so treat it as gray.
- Gotchas: in `-p` mode, `ANTHROPIC_API_KEY` in the environment is always used, which silently switches to
  pay-per-token. `--bare` ignores the subscription login.

## Options

| Approach | Subscription OK? | Push events into session | Canvas read/write without copy-paste | Complexity |
|---|---|---|---|---|
| A. Interactive `claude` + own MCP server that also serves the canvas | Yes (carve-out) | Only via B | Yes (MCP tools) | Medium |
| B. Channels (MCP pushes into session) | Yes | Yes, but **research preview**. Needs `--dangerously-load-development-channels server:<name>`; interactive only | Yes | Medium-high |
| C. UserPromptSubmit hook injects selection | Yes | No (pull on each prompt) | Read-only context | Low |
| D. `claude` in an embedded web terminal (xterm.js + node-pty) | Yes-leaning (unmodified binary) | Same as B | Yes (via A's MCP) | Medium-high |
| E. Agent SDK backend (`@anthropic-ai/claude-agent-sdk`) | **Unclear**; docs say API key | Yes (you own the turns) | Yes (in-process MCP) | Medium |
| F. Headless `claude -p` stream-json + `--resume` | Gray, same as E | Turns only | Yes | Low-medium |
| G. Plugin packaging (skills + MCP + hooks) | Inherits A | Inherits A | Inherits A | Low once built |
| H. Managed Agents | No (API only) | No | Via tools | Not a fit for a local app |

## Evals tooling (official)

- `claude plugin eval` / `claude plugin eval init`: cases in `evals/<case>/prompt.md`, graders in `graders/*.md`.
  Grader types: regex, tool_used, tool_order, file_exists, llm, baseline. Results go to `results/<ts>/report.html`.
- MCP **mocks** (`evals/mocks/<server>/<tool>.md`) let us test the tutor's skills without the real canvas.
- Runs are sandboxed (no personal CLAUDE.md or memory) and count against plan usage.

## Recommendation from this track

Plugin (skills + canvas MCP server that also serves the browser UI + optional hook), run inside an
interactive `claude` session on your own login. Channels are an optional add-on for push. The Agent SDK or
`-p` is a fallback only if we accept API billing.
