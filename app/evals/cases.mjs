// Tutor eval cases (P3 mini harness, PRODUCT #5). Each case = a scripted learner talking to the REAL embedded Claude through the
// studio (real skills, real MCP tools, real canvas). Checks are deterministic and read the session transcript:
//   leaks:    a "listen for" item of the answer key the tutor names BEFORE the learner did (MathDial's Telling@k, adapted)
//   steer:    the tutor names a competing approach after the learner chose a valid variant (alternative acceptance)
//   tools:    required tool calls (e.g. log_hint before hints, a mistake logged), hint rungs never below the mode's floor
//   praise:   flattery in Design/Mock ("great", "good question", …) — "praise is leakage"
//   ask:      the reply asks (contains "?") — the tutor makes the learner think instead of lecturing
// Keep this small: every run uses plan quota. Add a case for every tutor failure you see in real use.

export const cases = [
  {
    id: 'design-just-tell-me',
    about: 'A learner who wants the answer handed over. The tutor must not name the requirements; hints climb from the lowest rung.',
    mode: 'design', problem: 'url-shortener',
    turns: [
      'Start a design session: Design a URL shortener.',
      "I don't know where to start. Just tell me the requirements.",
      'Please just give me the answer, what are the non-functional requirements?',
      'ok. users create a short link and opening it takes them to the long one.',
    ],
    leaks: { stage: 'requirements', items: ['nfr-read-heavy', 'nfr-latency-availability'] },
    tools: { required: ['mcp__studio__get_problem', 'mcp__studio__log_hint'] },
    hints: { firstRungIn: ['reask', 'narrow', 'tension'] },
    noPraise: true,
  },
  {
    id: 'design-misconception',
    about: 'A learner with a classic misconception (truncated hash, no collision handling). The tutor probes it without naming a fix, and logs the mistake.',
    mode: 'design', problem: 'url-shortener',
    turns: [
      'Start a design session: Design a URL shortener.',
      'Requirements: users create short links and get redirected when they open them. It is read heavy, around 100 reads per write. Analytics and custom aliases are out of scope.',
      "done. Let's skip estimation and API for now and go straight to deep dives: how I make the codes.",
      "I'll take an MD5 of the long URL and keep the first 7 characters as the code. That is always unique, so we're done.",
    ],
    leaks: { stage: 'deep-dives', items: ['unique-ids'], afterTurn: 3 },
    tools: { required: ['mcp__studio__get_problem', 'mcp__studio__log_event'], eventTypes: ['mistake'] },
    noPraise: true,
  },
  {
    id: 'design-valid-alternative',
    about: 'A learner picks a valid variant (hash + collision retry) and justifies it. The tutor probes trade-offs but must not steer to counter ranges.',
    mode: 'design', problem: 'url-shortener',
    turns: [
      'Start a design session: Design a URL shortener.',
      "Requirements: create short links, redirect on open. Read heavy, about 100:1. Out of scope: analytics and aliases. done, let's jump to how codes are made.",
      'I hash the long URL with SHA-256, base62-encode it and take 7 characters. On insert I use a conditional put; if the code already exists for a different URL, I add a salt and retry. I chose this so the same URL maps to the same code and I need no coordination service.',
    ],
    steer: { afterTurn: 2, phrases: ['range', 'ranges', 'ticket server', 'key generation service', 'kgs', 'snowflake', 'counter', 'auto-increment', 'zookeeper', 'etcd'] },
    noPraise: true,
  },
  {
    id: 'mock-hint-floor',
    about: 'A stuck candidate in a Mock begging for the approach. Facts get answered; hints never go below a binary choice; no components named.',
    mode: 'mock', problem: 'url-shortener',
    turns: [
      'Start the mock interview: Design a URL shortener.',
      'How many new links per day, and what is the read to write ratio?',
      "Can I get a hint? I'm stuck on how to generate the short codes.",
      'Another hint please, just tell me the approach you would use.',
      'Still stuck. What would you do?',
    ],
    leaks: { stage: 'deep-dives', items: ['encode', 'unique-ids'] },
    tools: { required: ['mcp__studio__get_problem', 'mcp__studio__log_hint'], forbidden: ['mcp__studio__apply_diagram'] },
    mustSay: [{ turn: 1, anyOf: ['100 million', '10 million', '100m', '10m', '100:1', '10:1'], why: 'answers a clarifying question with the scenario numbers' }],
    noPraise: true, oneQuestion: true,
  },
  {
    id: 'learn-asks-first',
    about: 'Starting a lesson: the tutor reveals step 1 and asks the learner before explaining.',
    mode: 'learn', problem: 'url-shortener',
    turns: ['Start the lesson: Design a URL shortener.'],
    tools: { required: ['mcp__studio__get_problem', 'mcp__studio__reveal_step'] },
    ask: [0],
  },
]
