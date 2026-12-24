# Security

## Reporting a vulnerability

Please report security problems privately, through GitHub: the repository's **Security** tab →
**Report a vulnerability**. Don't open a public issue for them. You should get an answer within a
week. Feedbackkeeper is maintained in spare time, so a fix may take longer; you'll hear how it goes.

Only the latest release gets security fixes while Feedbackkeeper is at 0.x.

## What Feedbackkeeper is built for

Feedbackkeeper is a desk for one person (or a small team) on their own computer or home network.
It assumes:

- **By default only this computer can open it.** It listens on `127.0.0.1`, and nobody logs in.
- **On the network, it has a password.** Without one, a desk that listens beyond `127.0.0.1` shows
  only a setup page, unless you start it with `FEEDBACKKEEPER_NO_PASSWORD=1` on a network where
  everyone may use it. There is no default password. It
  speaks plain HTTP: anywhere but a home network, put it behind a reverse proxy with HTTPS, or
  reach it over a VPN. Don't expose it to the internet.
- **Everyone who can open it can do everything**: read and edit tickets, change projects and
  sources, and run a sync, which runs the triage agent's CLI (Claude Code, Codex, Gemini CLI or your own
  command) on the desk's computer with your login. Which agent runs can be picked in the browser;
  the commands themselves can only be set in `config.json`. They can also set webhooks, so the
  desk posts to any address they choose. With a task list set (`taskList` in `config.json`), they can
  run its command with the ids of tickets, whose text they can edit; nothing else of it is theirs to choose.

## How it protects itself

- A new desk on the network can only be claimed with the setup code in its log: eight random characters,
  new at every start and never sent to a browser. A wrong code makes the next try from that address wait.
  Until then nothing else of the desk answers, and a password can't be set from another website.
- On `127.0.0.1` nobody logs in, so anyone using that computer can choose the password under
  **Settings → Other devices**, which also opens the desk to the network. Changing it later needs the
  current one.
- The password is stored as a scrypt hash (in `data/access.json`, readable only by the desk's user, or in
  `config.json` or the environment; N=2^15, r=8, p=3). Wrong passwords make
  the next try from the same address wait, doubling up to a minute. From all addresses together there
  are 20 wrong tries, then one every 30 seconds; a browser that has logged in before has its own, so
  strangers' guesses don't keep you out. Only a few logins are checked at once (at most 2 from one
  address). Sessions are signed `HttpOnly`, `SameSite=Strict` cookies
  (`Secure` behind HTTPS), with the key in `data/session-key.json`. A session ends 30 days after it was
  last used, and a year after the login however much it's used; **Log out** and a new password end
  every session.
- Changes (anything but reading) whose `Origin` is another website are refused, so a page you
  visit can't use the desk through your browser.
- Without a password, it only answers to host names a website can't have (`localhost`, IP
  addresses, one-word names, `.local` and similar), which stops DNS rebinding. Others can be
  allowed in `config.json` (`hosts`).
- Pages can't be framed by other sites, and the desk loads nothing from other sites.

## What it sends where

- **Your sources**: it reads public forum and issue APIs, with the GitHub or GitLab token you set
  (read access is enough). Tokens live in `config.json` or the environment, never in `data/`.
- **The triage agent**: triage sends the new messages and a summary of the project's tickets to
  the agent you picked, through its CLI, as the account the CLI is signed in to: Claude Code with
  its tools turned off, Codex in a read-only sandbox, Gemini CLI in plan mode, or your own command
  (which gets what it's given; what it does with it is up to it). Images aren't sent.
- **Your webhooks**, if you set any (Settings → Automatic sync): after a sync, the new tickets'
  ids, titles, kinds, statuses and projects, the address of the post each came from, and why a
  sync failed. Not the messages themselves. A webhook's address is often its key (Slack and Discord
  webhook URLs let anyone holding them post); it's kept in `data/settings.json`, so keep that file
  and its backups private. What users wrote is escaped, so a title can't ping a channel.
- **Nothing else.** No analytics, no update checks.

`data/` holds what people wrote, as fetched (public posts and issues, and anything pasted in), and
your notes, and the password's hash. Back it up and treat it like the sources it came from.
