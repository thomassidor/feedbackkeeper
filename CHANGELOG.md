# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/); while at 0.x, a minor version may break things.

## [Unreleased]

- For contributors: the website has no script of its own any more. A page-view counter's line, or anything else for the
  page's `<head>`, goes in `FEEDBACKKEEPER_WEBSITE_HEAD` ([website/README.md](website/README.md)). If you deploy a copy
  that relied on `/_tk/script.js`, set it there.
- The bug report form lists every kind of source, and the design page describes the desk as it is now.

## [0.10.0] - 2026-12-24

- **Send tickets to a task list of your own.** With a command in `config.json` (`taskList`), a ticket has a button that
  sends it there, and the queue one that makes one task of all of it. Only the command's owner chooses what runs: the
  desk gives it the tickets' ids. Off until you set it. [README](README.md#your-own-task-list).
- **A ticket shows the task it went into** ("Task #12 · running") when the task list tells the desk, and suggests Done
  when the task is done.
- **[SETUP.md](SETUP.md#keep-your-data-outside-the-code) says how to keep `data` and `config.json` outside the code
  folder,** so an update can replace all of it, and why to use one copy of the desk at a time.
- `npm run sync:sandbox` copies the data from where the desk keeps it, also when that isn't `data/` in its folder.
- For contributors: `npm run deploy:website` has `--help`, and stops at an argument it doesn't know instead of putting
  the site live. `npm test` runs every `test/*.test.js`, so a new file needs no line in `package.json`.

## [0.9.0] - 2026-12-23

- **A login ends a year after it began,** also when it's used every day. Until now it was renewed for as long as it
  was used, so a stolen cookie that was kept in use never ended. Otherwise a login still lasts 30 days from when it
  was last used, and logging in again starts a new year. The update logs nobody out: for a login from before, the
  year counts from when it was last renewed. A desk without a password isn't affected.
- **On Windows, a command in `config.json` that's only a name is looked for on `PATH` only,** no longer in the desk's
  own folder first, where a file by that name may be anyone's. One that is there needs its path:
  `"command": ".\\tool"` instead of `"command": "tool"`.
- keeperkit 0.11.0. `npm start` installs it by itself; with Docker, `docker compose up -d --build`.
- Going back to 0.8.0 works, but logs out every browser whose login 0.9.0 has renewed.

## [0.8.0] - 2026-12-23

- **Setting up a new desk takes 7 steps instead of 13,** and [SETUP.md](SETUP.md) goes through them one by one, with
  what you should see, what to do when it goes wrong, and then your phone, updating, backups and restoring.
- **A new desk opens on a setup page.** It shows which agent is installed and signed in, with the command to
  type when it isn't. Paste a link to your feedback, and the project's name and more are filled in; **Start**
  adds it, syncs and shows the tickets. When the agent of a desk in use can't work, Settings says so too.
- **`npm start` installs keeperkit by itself,** the first time and after an update, and opens your browser when
  you start it from a terminal on a computer with a screen (`FEEDBACKKEEPER_OPEN=0` turns that off). `npm run
  sync`, `demo` and `password` install it too. An old Node.js or a port in use is said in words.
- **Settings → Other devices opens the desk to your phone:** choose a password, and it shows the address. No
  hash to copy, no file to edit, no restart. The password can be changed there as well.
- **A desk on the network without a password starts with only a setup page,** instead of refusing to start. It
  asks for the setup code in the desk's log, so nobody else can claim it.
- **Docker:** `FEEDBACKKEEPER_ADDRESS=0.0.0.0` in `.env` opens the desk to the network; `compose.yaml` needs no
  edits any more. How to restore a backup is written down.
- `npm run password` saves the hash in `data/access.json` when neither `config.json` nor the environment has
  one, so a forgotten password is one command and a restart.
- A source can be read from the last 3 months. A link that was pasted but not added is added when you save.
- The demo's instructions on the website work: they left out `npm install`.
- `config.example.json` leaves out `host` and `password`: a copy with them would keep Settings → Other devices from working.
- Fixed: a new desk could open on an empty page when it answered faster than the page had loaded.
- **Nothing to do for a desk in use:** its password, address and settings stay as they are, and what
  `config.json` and the environment say wins over what's chosen in the browser.

## [0.7.0] - 2026-12-22

- **The overview has no more holes, and shows projects with something to do first.** Projects with open tickets
  have a card each, and the cards always fill the width. Projects with nothing open share one short list below
  them, instead of an almost empty card each.
- **Cards on the overview are shorter:** the counts are in one line, and what is zero is left out.
- A long project name no longer runs off the overview on a phone.

## [0.6.0] - 2026-12-22

- **Guessing the password is slowed down wherever the guesses come from.** After 20 wrong passwords there's
  one try every 30 seconds, on top of the wait for each address. A browser that has logged in before isn't
  held up by them: a second cookie, `fk_known`, says so. It lasts a year and logs nobody in.
- **New password hashes take three times the work** (scrypt with p=3). Your password and hash keep working,
  but the hash stays as it is until you make a new one: run `npm run password`, put the new hash in place of
  the old one, and restart the desk. The password can stay the same; everyone logs in once more. Checking a
  password takes about half a second on a small NAS, and no more memory than before.
- **An update without `npm install` no longer goes unnoticed.** `npm start`, `npm run sync`,
  `npm run demo` and `npm run password` stop and say so when the installed keeperkit isn't the version this
  one needs, and `start.bat` installs it. Until now they only looked whether there was one, so an old one
  stayed, without its security fixes.
- keeperkit 0.10.0. **After updating, run `npm install` and restart the desk**; with Docker,
  `docker compose up -d --build`.

## [0.5.2] - 2026-12-22

- **A security update: install it soon.** The fixes are in keeperkit 0.9.1, which this version uses.
- **After updating, run `npm install` and restart the desk.** Starting it (also with `start.bat`) doesn't
  fetch the new keeperkit by itself. With Docker: `docker compose up -d --build`.

## [0.5.1] - 2026-12-22

- **Letters like æ, ø and é stay whole in long answers from the agent.** One split between two pieces of
  the answer could turn into `�`.
- **An answer without JSON is asked for once more**, like one that doesn't fit, instead of failing the sync.
- **An agent that takes too long is stopped on time**, also when it has started a program of its own.
- keeperkit 0.9.0, where these fixes are.

## [0.5.0] - 2026-12-22

- **Only a few passwords are checked at once.** More logins at the same moment are refused at once
  ("Too many logins at once"), at most 2 from one address, so a flood of guesses can't use up the
  computer's memory or keep anyone else out. keeperkit 0.8.0, the version our other apps use.
- **`trustProxy: "private"` no longer counts Tailscale (100.64.0.0/10) or link-local addresses as
  proxies.** A device there isn't your proxy, and believing it let it choose its own address for the
  wait after wrong passwords. Give such a proxy's address itself.
- **Behind a reverse proxy, the wait after wrong passwords goes by each visitor.** Set `trustProxy` in
  `config.json` (or `FEEDBACKKEEPER_TRUST_PROXY`) to `"loopback"` for a proxy on the same computer, or its
  addresses. Until now every visitor came from the proxy's address, so one person's wrong passwords made
  everyone wait.
- **Logins last through a restart.** Sessions are signed cookies now, not kept in the server's memory,
  so restarting the desk no longer logs everyone out. The key is in `data/session-key.json` (made at the
  first login; back it up with the rest of `data/`, or delete it to log everyone out). **Log out** logs out
  every browser, and so does a new password.
- **One dependency: [keeperkit](https://github.com/thomassidor/keeperkit).** Running the agents' CLIs, the
  password hash, the wait after wrong passwords and refusing other websites' requests now come from
  keeperkit, a small package of ours with no dependencies of its own, which our other apps use too.
  Run `npm install` once (`start.bat` does it for you; the Docker image has it).
- **Node.js 22.13 or newer**, as keeperkit needs.

- **A way back from a project's settings.** The editor has **← All projects** at the top, and
  **Settings** in the header takes you back to the list too. Both ask first if you'd lose changes.
- Settings, like the overview, is about the whole desk: the project picker is hidden there (it did
  nothing), and the header counts every project.

## [0.4.0] - 2026-12-16

- **An overview to start from.** The desk opens on **Overview**: a card for each project with its open
  tickets, how many are new this week, need info or are planned, the open ones by kind, the three most
  asked for, the next release and what's left of it, the last one shipped, and when its sources were
  last read. A kind, a ticket or the project's name opens it in the Tickets view, which moves to
  `/#tickets`; ticket links (`#t=…`) still work.
- On a phone the header's views get a row of their own, with Add feedback and Sync beside the status.

## [0.3.1] - 2026-12-16

- **A tidier header.** One row on a computer: the name, the project, a short status ("6 open of 10 ·
  synced 12 min ago"), the views, Add feedback and Sync. The status opens a popover with each source
  and the next automatic sync. Two rows on a phone.

## [0.3.0] - 2026-12-16

Closing the loop with the people who asked: releases filled in by the agent, replies that tell them what
shipped, a count of who wants each ticket, and fixes for the agent's filing.

- **Releases from triage.** The agent tags a ticket with the release a developer post names ("1.0.3
  is in testing: …"). A release you set or clear by hand is locked like type and status: the agent
  only suggests a change, and the suggestion can now carry a release. **Fill in releases** on the
  Releases page has the agent read the threads of shipped and planned tickets without one.
- **Release replies.** A release with shipped tickets can copy a reply for the forum or issue tracker
  where people asked: what shipped, grouped into bug fixes, changes and new features, with an
  @mention of who reported or asked for each one there.
- **Hand-off can be turned off.** Settings → Coding agent → **None** hides the queue, the hand-off
  marks and **Open**, for working from your own notes; a brief can still be copied or downloaded.
- **Merge and move.** Merge a duplicate ticket into another (messages, images, tags and notes), or
  move one message to another ticket. Links to a removed ticket open the one it went into.
- **Most asked for.** A ticket counts the people who reported it or want it too, plus 👍 on its GitHub
  issues and upvotes on GitLab ones; the list shows "3 asked" and can sort by it, or by newest.
  "+1" and "me too" messages now go to their ticket instead of being skipped.
- Data version 4: releases set before it count as set by hand. The desk upgrades `db.json` when it
  starts and keeps the old file as `db.json.v3.bak`.

## [0.2.0] - 2026-12-16

More sources, other agents than Claude, automatic sync with webhooks, and briefs that work from another
computer than the desk's.

- **Briefs from another computer.** With the desk on a server, a brief opened or copied on your PC links
  to the desk's copies of its images (`/img/…`) instead of paths only the server can read, and a brief
  too long for a link is fetched from the desk's new `/briefs/` address. With a password, which the
  agent can't use, images keep their original URLs and a long brief goes by the clipboard.

- **Automatic sync.** Settings → Automatic sync has the desk sync on its own while it runs, every 15
  minutes to once a day, counted from the last sync; one that was due while the desk was off runs a
  minute after it starts. An open desk picks up the new tickets by itself.
- **Webhooks.** After a sync, up to five webhooks hear about new tickets, new messages on tickets,
  status suggestions and failed syncs, as Slack (also Mattermost and Google Chat), Discord, ntfy or
  JSON (signed with HMAC-SHA256 when it has a secret). A failure is told once while it lasts.
  **Send a test** shows how it looks. With the desk's address set, messages link to the ticket
  (`#t=<id>`, which the desk now opens).
- **No agent is the default.** Until one is picked, triage uses the first CLI found (Claude Code,
  Codex, Gemini CLI; `triage.agent: "auto"`), and hand-offs follow it. The docs, the website and the
  demo no longer assume Claude Code.
- **Docker**: the image has the Claude Code, Codex and Gemini CLIs (`AGENT_CLIS` picks), and their
  logins live in one `agents` volume (the home folder) instead of `claude`: sign in once more.

- **Other agents than Claude.** Triage can run through Claude Code, the OpenAI Codex CLI (read-only,
  held to a strict version of the schema), Gemini CLI (plan mode; the answer is checked and sent back
  once when it doesn't fit) or a command of your own (prompt on stdin, JSON on stdout), picked on the
  Settings page's new Triage card with each agent's model and config folder. The commands are only
  set in `config.json`.
- **Hand tickets to any coding agent.** The new Coding agent card chooses Claude Code (as before),
  Cursor (its prompt link) or another agent by name (copy or download), and the desk's buttons and
  words follow it. Briefs no longer assume Claude Code's tools.
- Settings move from `claude` to `triage` in `data/settings.json` (older files are read as before),
  and `config.json` gets `triage.batchSize` and `triage.timeoutSeconds` (the old `claude.*` ones
  still work). `/api/settings/claude` and `/api/claude/status` still answer, as aliases.
- `GEMINI.md` points Gemini CLI at AGENTS.md, like CLAUDE.md does for Claude Code.

- **More sources**: GitHub Discussions (with comments, replies and the marked answer; optionally only
  some categories), issues on Codeberg, Forgejo and Gitea, App Store reviews (no account needed),
  Google Play reviews with your replies (through a service account), and Discord channels, their
  threads and forum channels (through a bot of your own). Paste their links on the Settings page;
  a link to your own site is checked to tell a GitLab from a Forgejo or Gitea. Reviews reach Claude
  with their rating, version and device.
- `sync.js` takes `--no-<kind>` for every kind of source.

- **Your own triage instructions**: the Claude card on the settings page shows what Claude is told
  to do with each batch, and lets you change it (`{project}` and `{tags}` are filled in), with a
  button for the default. The answer's shape stays fixed, so the desk can't be broken from there.
- **Notes for Claude** on each project: what users call things, what's out of scope, how you like
  tickets split. They're added to the end of that project's prompt.

## [0.1.0] - 2026-12-16

The first public version.

- **Projects and sources**: any number of projects, each reading Discourse topics, categories or
  tags, GitHub issues (optionally by label, and pull requests; GitHub Enterprise too) and GitLab
  issues (gitlab.com or your own), plus pasted feedback.
- **Triage with the Claude CLI**: each new message becomes a ticket (bug, change or new feature)
  or joins the ticket it's about, with a summary, the state of the thread and a suggested task.
  Your own edits are never overwritten: a status you set is locked, and Claude can only suggest.
- **Briefs for Claude Code**: copy, download, or open a session in the project's checkout with the
  brief typed in; a queue hands off several tickets at once.
- **Releases**: tag tickets with a version and copy release notes grouped by kind.
- **Settings page**: projects and their sources (paste a link, **Check**, add), the Claude model,
  batch size and config folder with **Check login**, and which tokens are set.
- **Other devices**: listening on the network needs a password (`npm run password`); requests
  from other websites are refused, and without a password only private host names are answered.
- **`npm run demo`**: the desk with made-up projects and feedback, no network and no Claude.
- Docker image and `compose.yaml`; a one-page website in `website/`.

[Unreleased]: https://github.com/thomassidor/feedbackkeeper/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/thomassidor/feedbackkeeper/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/thomassidor/feedbackkeeper/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/thomassidor/feedbackkeeper/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/thomassidor/feedbackkeeper/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/thomassidor/feedbackkeeper/releases/tag/v0.1.0
