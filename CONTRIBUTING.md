# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome. For a bigger change, open
an issue first, so we can agree on the approach before you spend time on it.

## Setting up

You need Node.js 22.13 or newer and git. Feedbackkeeper has one dependency,
[keeperkit](https://github.com/thomassidor/keeperkit) (ours, with no dependencies of its own), which
`npm start` and `npm run demo` install by themselves; before the tests, run `npm install` once.

```sh
npm install      # once: keeperkit
npm run demo     # the desk on made-up data, at http://localhost:4330
npm test         # every test, offline: fake sources, and fake Claude, Codex and Gemini CLIs
npm start        # the real desk, on your own data/ (http://localhost:4321)
```

To try a real sync without touching your `data/`, use `npm run sync:sandbox` (README, "Testing").

Using an AI coding agent? [AGENTS.md](AGENTS.md) is written for it: the layout, the commands, and
the rules that matter most.

## How the project is organised

- `server.js` serves the desk (`public/`) and its API; `lib/` holds the rest: one file per source
  type in `lib/sources/`, triage in `lib/triage.js`, storage and data upgrades in `lib/store.js`.
- `docs/design.md` is the look and the words of everything people see, and ends with its
  **Decisions**. When a change makes it wrong, fix it in the same pull request. Add a new decision
  at the end, and don't renumber.
- `docs/images/` holds the screenshots in the README, taken from `npm run demo`. When a change
  alters a page they show, take them again ([docs/images/README.md](docs/images/README.md)).
- `demo/seed.js` is the demo's made-up world. A new feature worth showing can get a ticket there.

## Pull requests

- Write or update the tests first, then the code. `npm test` must pass on Linux and Windows.
- One concern per commit, in [Conventional Commits](https://www.conventionalcommits.org/) style:
  `feat(sources): …`, `fix(triage): …`, `docs: …`.
- No dependencies beyond keeperkit. The desk is plain Node and plain browser JavaScript on purpose, so it
  runs anywhere Node does. What several of our apps need (running the agents' CLIs, passwords, sessions)
  goes into keeperkit instead. If you think another one is needed, say why in an issue first.
- A change to the data in `data/` needs an upgrade in `lib/store.js` (bump the version, keep a
  backup of the old files) and a test that upgrades old data.
- Never commit secrets or real feedback: tokens belong in `config.json` (gitignored) or the
  environment, and test data is made up.
- Check a UI change in a browser in both themes and at a phone width (390 px).

## Releases

A maintainer sets the version in `package.json`, moves the changes under a new heading
`## [0.2.0] - <date>` in `CHANGELOG.md` with its link at the bottom, and tags the merged commit
(`git tag v0.2.0 && git push origin v0.2.0`).

By contributing, you agree that your contribution is licensed under the Apache License 2.0
(`LICENSE`), like the rest of the project.

Security problems: see [SECURITY.md](SECURITY.md); please don't open a public issue for them.
