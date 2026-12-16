# AGENTS.md: working on Feedbackkeeper

Instructions for AI coding agents. Codex, Cursor, GitHub Copilot and most others read this file
directly; Claude Code reads it through `CLAUDE.md` and Gemini CLI through `GEMINI.md`. People can read
them too; [CONTRIBUTING.md](CONTRIBUTING.md) says the same things for humans.

Feedbackkeeper is a local triage desk: it reads feedback from forums, issue trackers, app store
reviews and Discord, has a coding agent's CLI (Claude Code, Codex, Gemini CLI or your own command)
file it into tickets, on a schedule or on demand, and builds briefs for whichever coding agent you use. Plain Node.js (18+) and plain
browser JavaScript, **no dependencies**. Read [README.md](README.md) before you change behaviour.

## Where things are

| Path | What |
|---|---|
| `server.js` | HTTP server: the API, static files, the login gate |
| `sync.js` | Command-line sync (`npm run sync`) |
| `lib/config.js` | `config.json` and the environment: how the server runs |
| `lib/settings.js` | `data/settings.json`: projects and their sources, checked at start |
| `lib/sources/` | One file per source type; `index.js` is the registry (`SOURCE_TYPES`, `sourceFromUrl`) |
| `lib/sync.js` | One sync: fetch every source, triage what's new, download images, tell the webhooks |
| `lib/schedule.js` | Automatic sync: when the next one is due, and the server's timer |
| `lib/notify.js` | Webhooks: what a sync brought, in each format (JSON, Slack, Discord, ntfy) |
| `lib/triage.js` | The prompt, the JSON Schema the agent answers in, and merging the answer into tickets |
| `lib/agents.js` | The agents that can triage (`AGENTS`): how each CLI is run, read and checked; answer checks |
| `lib/spawn.js` | Starting a CLI the same way on every system (Windows `.cmd` shims included) |
| `lib/store.js` | `data/db.json` and `data/messages.json`, and upgrading old data |
| `lib/admin.js` | The Settings page's API: views, checks, saves |
| `lib/auth.js` | Password, sessions, refusing requests from other websites |
| `public/` | The desk: `index.html`, `app.js` (tickets, releases), `settings.js`, `login.*`, `style.css`, fonts |
| `demo/`, `scripts/demo.js` | `npm run demo`: made-up projects and a stand-in for the agent (it answers the way a triage agent would) |
| `test/` | `node:test` suites; `fake-claude.js` and `fake-agent.js` (Codex, Gemini, a command) stand in for the CLIs |
| `docs/design.md` | The look and the words; `docs/identity.html` is its visual target |

## Commands

```sh
npm test                          # everything, offline, in seconds: run it before you finish
node --test test/sources.test.js  # one file
npm run demo                      # see a UI change on made-up data: http://localhost:4330
```

## Rules that matter most

- **No dependencies**, in Node or in the browser. Use `node:` modules and the platform.
- **Nothing real in the repo**: no real people's posts, usernames, tokens, addresses or paths.
  Tests and the demo use made-up data on `example.com`.
- **Never touch a real `data/`.** Tests set `FEEDBACKKEEPER_DATA` to a temp folder; do the same
  when you try something. A change to the shape of `data/` needs a version bump and an upgrade in
  `lib/store.js`, with a test that upgrades old data.
- **A message key never changes**: `${keyPrefix}${sourceId}:${rest}`. Tickets point at messages
  by key, so changing how keys are made orphans every ticket.
- **Your edits win over the agent's**: notes, releases, the queue and hand-offs are never changed by
  a sync; a type or status set by hand is locked, and the agent can only suggest a change to it.
- **Tokens and the agents' commands stay out of the browser**: they're only in `config.json` or the
  environment, never in `data/` and never settable through the API.
- **Nothing from a feedback message runs or pings anyone**: titles and text reach webhooks escaped for
  their format (no Slack `<!channel>`, no Discord mentions). A webhook that fails is logged; it never
  stops a sync.
- A new source type: a file in `lib/sources/` with `label, help, fields, fingerprint, validate,
  fromUrl, check, describe, fetch`, registered in `index.js`, with a fake server in
  `test/sources.test.js` or `test/more-sources.test.js` and a row in the README's table. Give its
  messages a `ref` (the short label the desk shows for a post) and an `origin` (what a ticket that
  starts with it came from) unless the desk already knows how to label its kind, add it to
  `SRC_LABEL` in `public/app.js`, and to the demo when it helps to see it there.
- A new triage agent: an entry in `AGENTS` in `lib/agents.js` (how to run it with tools off or
  read-only, the prompt on stdin, how to read its answer, `holdsSchema` if it enforces the schema
  itself, and its login check if it has one), its command in `config.json`, and a case in
  `test/fake-agent.js` and `test/agents.test.js`. Say "the agent" in shared wording, not "Claude";
  no agent is the default in the docs or the UI (when none is picked, the first CLI found is used).
- The UI follows [docs/design.md](docs/design.md): its tokens, the shapes beside kind colours, its
  words ("ticket", "Bug / Change / New feature"). Check light, dark and 390 px wide. When a change
  alters what the README's screenshots show, retake them ([docs/images/README.md](docs/images/README.md)).
- Write for people: short sentences, say what happened and what to do. No exclamation marks.
