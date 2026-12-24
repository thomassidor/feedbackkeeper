<p align="center"><img src="assets/brand/mark.svg" width="72" alt=""></p>

<h1 align="center">Feedbackkeeper</h1>

<p align="center">Feedback from your forums, issue trackers, app store reviews and Discord, sorted by a coding agent into bugs, changes and new features,<br>with a brief for your coding agent one click away.</p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-dark.png"><img src="docs/images/desk.png" width="900" alt="The desk: a Tidewatch ticket open, with your notes for the coding agent, what users reported, the state of the thread and a suggested task; the inbox of tickets on the left"></picture></p>

Feedbackkeeper is a triage desk that runs on your own computer. For each of your projects it reads where people talk about it (Discourse forum topics, categories or tags; GitHub issues and Discussions; GitLab, Codeberg, Forgejo and Gitea issues; App Store and Google Play reviews; Discord channels), keeps the original posts and images on your disk, and has a coding agent's CLI file every new message: a new ticket, or a reply added to the ticket it's about. Claude Code, the Codex CLI, Gemini CLI or a command of your own can do the triage. You add your notes, tag releases, and hand a ticket (or a queue of them) to your coding agent with everything it needs.

- **One desk for every project**, each with its own sources, tickets, releases and repo, and an **overview** to start from: what's open in each, what's new, what people ask for most and the next release.
- **The agent does the sorting, you decide.** A status you set by hand stays; when a later post suggests a change ("fixed in the beta!"), the ticket asks you.
- **Briefs for any coding agent**: your notes, the summary, a suggested task with acceptance criteria, the original messages and the local paths of their screenshots. Copy or download one for Codex, GitHub Copilot, Gemini CLI, Aider or whatever you use; with Claude Code or Cursor, **Open** starts a session with the brief typed in.
- **Syncs on its own** as often as you like, and tells Slack, Discord, ntfy or any webhook what came in.
- **Your data stays yours**: plain JSON files in `data/`, no account, no cloud, one small dependency of its own. Triage uses your own agent's login.
- **Releases**: tag tickets with a version and copy release notes grouped by kind.
- Works in a browser on your computer, or on your phone with a password.

## Set it up

**[SETUP.md](SETUP.md) is the way from nothing to your first tickets**, step by step, also if you're not a developer. In short:

1. Install [Node.js](https://nodejs.org) 22.13 or newer.
2. Install a coding agent's CLI ([Claude Code](https://claude.com/claude-code), the [Codex CLI](https://github.com/openai/codex) or [Gemini CLI](https://github.com/google-gemini/gemini-cli)) and sign it in. All three need a paid plan or an API key.
3. Get the [latest release](https://github.com/thomassidor/feedbackkeeper/releases/latest) (or `git clone https://github.com/thomassidor/feedbackkeeper`), and in its folder type `npm start`; on Windows, double-click `start.bat`.
4. Your browser opens on the setup page. Paste a link to where your feedback is, and press **Start**.

[Your phone](SETUP.md#your-phone-and-other-devices), [updating](SETUP.md#update), [backups](SETUP.md#back-up-and-restore) and [Docker](SETUP.md#docker-and-home-servers) are there too.

## Try it

Only Node.js is needed for the demo:

```sh
git clone https://github.com/thomassidor/feedbackkeeper
cd feedbackkeeper
npm run demo         # made-up projects and feedback on http://localhost:4330
```

The demo is the real desk with three invented apps and their feedback, already triaged. **Sync** plays back a few new messages, and **Add feedback** files whatever you paste. No agent is asked (a stand-in answers), nothing reaches the network, and everything is thrown away when you stop it. The screenshots here are of the demo.

<p align="center">
  <img src="docs/images/overview.png" width="900" alt="The overview: a card each for Tidewatch, Pocketplan and Shelfie with their open tickets, what's new this week, the open ones by kind, the three most asked for and the next release">
</p>

<p align="center">
  <img src="docs/images/releases.png" width="330" alt="The Releases page: Tidewatch 2.4.0 with two new features to do, and 2.3.0 shipped with its bug fixes and change">
  <img src="docs/images/settings.png" width="330" alt="Settings: three projects, each with its sources: forums, GitHub, GitLab, the App Store, Google Play and Discord">
  <img src="docs/images/phone.png" width="140" alt="The ticket list on a phone">
</p>

## Run it

```sh
npm start            # starts the desk and opens it: http://localhost:4321  (on Windows: double-click start.bat)
npm run sync         # or sync from the terminal instead of the Sync button
```

The first time, and after an update, these also install [keeperkit](https://github.com/thomassidor/keeperkit), the desk's one dependency (ours, with no dependencies of its own), which runs the agents' CLIs and does the login. `npm start` opens the browser when you start it from a terminal on a computer with a screen; `npm start -- --no-open` or `FEEDBACKKEEPER_OPEN=0` keeps it from doing that. A service can run `node server.js` directly.

Until you pick an agent in **Settings → Triage** or on the setup page, the desk uses the first of Claude Code, Codex and Gemini CLI it finds on your computer. A command of your own that reads a prompt and prints JSON works too (see "Triage agents").

Press **Sync** in the desk. It:

1. Reads every source of every project (see "Projects and sources") and caches each new post, issue and comment in `data/messages.json`. A new source is read from the start, or from its `since` date.
2. Sends untriaged messages to the triage agent (see "Triage agents"), which can't change anything on your computer, in batches of 25, and merges the answer into the tickets. Each project is triaged separately: the agent sees only that project's tickets, so a message can't end up on another project's ticket. A message the agent leaves out of its answer stays pending and goes out again on the next sync; after three misses it's marked triaged without a ticket, and the log names it.
3. Downloads the images of the tickets into `data/images/`.

A sync with a handful of new posts typically uses a few cents' worth of model usage at API prices. With Claude Code the log shows that estimate, which comes from the Claude CLI. If you're signed in with a subscription (a Claude plan, or a ChatGPT plan for Codex), nothing is charged: the usage counts toward your plan's limits. You only pay per call if the CLI uses an API key.

### Updating

Get the new code (`git pull`, or the new version's download with your `data/` and `config.json` moved into it) and restart the desk: it installs what the new version needs. With Docker: `docker compose up -d --build`. [SETUP.md](SETUP.md#update) has the steps, and [CHANGELOG.md](CHANGELOG.md) what changed.

## Automatic sync and webhooks

**Settings → Automatic sync** has the desk sync on its own while it runs: every 15 minutes up to once a day, counted from the last sync (so pressing **Sync** pushes the next one back). If the desk was off when a sync was due, one runs a minute after it starts. An open desk picks up the new tickets by itself. Without the desk running, schedule `npm run sync` with cron or Task Scheduler instead.

Webhooks hear what a sync brought: new tickets, new messages on tickets, status suggestions, and failed syncs (a source that fails is told once, not every sync while it lasts). By default only automatic syncs are told about; **Also after syncs you start yourself** adds yours. Up to five webhooks, each in one of these formats:

| Format | Address | Sends |
|---|---|---|
| Slack, Mattermost or Google Chat | the channel's incoming webhook | a message with a line per ticket |
| Discord | the channel's webhook (Server Settings → Integrations) | the same, with nobody pinged by what users wrote |
| ntfy | a topic, like `https://ntfy.sh/your-long-secret-topic` | a push notification to your phone |
| JSON | your own script, Zapier, n8n, Home Assistant… | everything, below |

With **The desk's address** set (`http://nas.local:4321`), messages link to each ticket (`…/#t=ta-012`). **Send a test** posts a made-up ticket so you can see how it looks.

The JSON format posts:

```json
{
  "event": "sync", "auto": true, "startedAt": "2026-12-16T09:00:00.000Z", "finishedAt": "2026-12-16T09:00:41.000Z",
  "title": "Feedbackkeeper: 1 new ticket, 1 ticket with new messages",
  "created": [ { "id": "ta-012", "title": "Widget is blank after a restart", "type": "bug", "status": "open",
                 "project": "myapp", "projectName": "My App", "source": "https://…", "url": "http://nas.local:4321/#t=ta-012" } ],
  "updated": [ { "id": "ta-007", … } ],
  "suggestions": [ { "id": "ta-003", …, "status": "planned", "suggested": "done" } ],
  "failed": null, "problems": [], "desk": "http://nas.local:4321"
}
```

`failed` is why a sync stopped, `problems` the sources that couldn't be read. Give the webhook a secret and each request carries `X-Feedbackkeeper-Signature: sha256=…`, the HMAC-SHA256 of the body with the secret, so your end can check it came from your desk. The **Test** button sends `"event": "test"`. A webhook that fails or doesn't answer in 10 seconds is noted in the sync log; it never stops a sync.

## Triage agents

Pick the agent on **Settings → Triage**, with its model; the instructions it gets are the same for all (and yours to change, see "Settings"). Every agent gets the same prompt on stdin and has to answer with one JSON object in a fixed shape (new tickets, updates to existing ones, skipped messages).

| Agent | Runs | The answer's shape | Login check |
|---|---|---|---|
| Claude Code | `claude -p --output-format json --tools "" --json-schema …` | held to the schema by the CLI | `claude auth status` |
| Codex CLI | `codex exec --sandbox read-only --ephemeral --output-schema … -` | held to a strict version of the schema by the CLI | `codex login status` |
| Gemini CLI | `gemini --output-format json --approval-mode plan --prompt …` | the schema is in the prompt; the desk checks the answer and asks once more if it doesn't fit | none (a sync says) |
| Your own command | `agentCommand.command` with `agentCommand.args` | as Gemini | none |

None of them can change anything on your computer while triaging: Claude Code has its tools turned off, Codex runs in a read-only sandbox, and Gemini in plan mode. The commands come from `config.json` (`claude.command`, `codex.command`, `gemini.command`; or `CLAUDE_CMD`, `CODEX_CMD`, `GEMINI_CMD`), never from the browser, and each agent's default model can go there too (`codex.model`, `gemini.model`). Empty means the CLI's own default.

### Your own command

Any program can triage: a script around a local model, another agent's CLI, or a gateway. Set it in `config.json`, then pick it on the Settings page:

```json
"agentCommand": { "command": "python3", "args": ["/home/me/triage.py"], "name": "Local LLM" }
```

It gets the prompt on stdin, ending with the JSON schema the answer must match. The schema is also in a file named by `FEEDBACKKEEPER_SCHEMA`, and the model from the Settings page is in `FEEDBACKKEEPER_MODEL`. It prints the JSON object on stdout (prose around it or a code fence is fine; the desk finds the object). An answer that doesn't fit is sent back once with what's wrong. `name` is how the log and the desk call it. A `command` that is only a name is looked for on `PATH`; one in the desk's own folder needs its path (`"./tool"`, or `".\\tool"` on Windows).

**Add feedback** takes a pasted message (an email, a DM, an App Store review) or one of your own ideas for the project you pick and files it the same way.

## Projects and sources

Set them up on the **Settings** page (top right, or `/#settings`). A new desk opens there with only what it needs first: your agent, and a link to your first project's feedback. **Add project** asks for a name; the repo and its local checkout, a sentence on what it is and what to tag tickets with are optional, and a repo's link fills some of them in. Paste a link to each place its feedback is (a forum topic, category or tag; a repo on GitHub, GitLab, Codeberg, Forgejo or Gitea, or its GitHub Discussions; an app on the App Store or Google Play; a Discord channel), and the desk looks it up before you add it. For each source you can give your username there, choose whether to triage everything already there, the last 3 months or only what's new from today, and, depending on the kind, only read issues with certain labels, discussions in certain categories, or reviews from certain countries' App Stores. A link to a site of your own is checked to see whether it's a GitLab or a Forgejo/Gitea.

Once a source has been read, it keeps pointing at the same place: to read somewhere else, remove it and add the new place. A removed source's tickets and messages stay, and if you add it back it carries on where it was. A project with tickets can be turned off but not deleted.

It's all kept in `data/settings.json`, which you can also edit by hand while the desk is stopped (it's checked when the desk starts). An example with one project and three sources:

```json
{
  "version": 1,
  "projects": [
    {
      "id": "myapp",
      "name": "My App",
      "prefix": "ma",
      "repoUrl": "https://github.com/me/myapp",
      "repoPath": "D:\\myapp",
      "about": "a mobile app for tracking houseplants",
      "tags": "the screen or feature it concerns (e.g. \"Watering\", \"Reminders\", \"Sync\")",
      "tagLabel": "areas",
      "sources": [
        { "id": "forum", "type": "discourse-topic", "base": "https://forum.example.com", "topicId": 1234, "developer": "me" },
        { "id": "github", "type": "github", "repo": "me/myapp", "labels": ["bug", "enhancement"], "developer": "me" },
        { "id": "gitlab", "type": "gitlab", "project": "me/myapp-server", "since": "2026-01-01" }
      ]
    }
  ]
}
```

A project has:

- `id` (lowercase, never change it once there are tickets), `name`, and `prefix`, which starts its ticket ids (`ma-001`).
- `repoUrl`, named in briefs and the triage prompt, and `repoPath`, your local checkout, where **Open** starts a Claude Code session (see "The brief for your coding agent").
- `about`: one sentence on what the project is, and `tags`: what to tag its tickets with. Both go into the triage prompt. `tagLabel` is what the tags are called in the desk ("All areas").
- `notes`: anything else the triage agent should know when it files this project's feedback (what users call things, what's out of scope, how you like tickets split). They're added to the end of its prompt.
- `enabled: false` hides the project and stops its syncing; its tickets and messages are kept.

Every source has an `id` (unique in its project; it's part of each message's key, so keep it), a `type`, that type's fields, and optionally `developer` (your username there: your posts count as your replies), `since` (a date: older messages are kept for context but not triaged), `name`, and `enabled: false`.

| type | fields | reads |
|---|---|---|
| `discourse-topic` | `base` (the forum's address), `topicId` | every post in one topic, such as your support thread |
| `discourse-category` | `base`, `category` (its number) | every topic in a category and its subcategories |
| `discourse-tag` | `base`, `tag` | every topic with that tag |
| `github` | `repo` (`owner/name`), optionally `labels`, `pullRequests: true`, `apiBase` and `webBase` (GitHub Enterprise) | issues and their comments; with `labels`, only issues with one of them |
| `gitlab` | `project` (`group/name`), optionally `base` (your own GitLab; gitlab.com otherwise), `labels` | issues and their comments |
| `github-discussions` | `repo` (`owner/name`), optionally `categories`, `apiBase` and `webBase` | discussions, their comments and replies; needs a GitHub token, even for public repos |
| `forgejo` | `repo` (`owner/name`), optionally `base` (your own Forgejo or Gitea; Codeberg otherwise), `labels` | issues and their comments |
| `appstore` | `appId` (the digits after `id` in its App Store link), optionally `countries` (`["us", "gb"]`; `us` otherwise) | the newest reviews in each country's store (Apple's public feed: up to 500 each, without your responses) |
| `googleplay` | `packageName` (`com.example.app`) | reviews with your replies, and a review's later changes; needs a service account (below) |
| `discord` | `channel` (its id), optionally `guild` (the server's id) | messages in a channel and its threads, or a forum channel's posts; needs a bot (below) |

A review's rating, app version and device go to the triage agent with its text. Reviews have no username of yours to give; your Google Play replies always count as yours.

Pointing a source somewhere else (another topic, category, tag, repo, app, channel or forum) starts its progress over: the new place is read from the start (or from `since`). Changing `labels` or `pullRequests` applies to issues that change from then on.

The desk opens on the **Overview**: a card for each project that has open tickets (how many, new in the last 7 days, waiting for information, planned), with the open ones by kind, the three most asked for, the next release and how many of its tickets are left, the last one shipped, and when its sources were last read. Projects with nothing open share one list below the cards, a line each. Both follow the order of your projects in Settings. A kind, a ticket or the project's name opens it among that project's tickets; **Releases** opens its releases. The overview always covers every project.

The picker next to the title switches between **All projects** and one project; the desk remembers the choice. It scopes the Tickets view, the filters, the Releases view, the queue and the header's status (open tickets and the last sync; tap it to see how far each source has been read). In **All projects**, every ticket shows its project.

- Releases belong to a project, so My App 1.2.0 and another project's 1.2.0 are separate releases.
- A coding session works in one repo, so **Open queue** needs the queue to hold one project's tickets: pick that project at the top first. Copy and download work for a mixed queue; the brief names each ticket's project.

## How it treats your edits

- Your notes, queue and "handed off" marks are never touched by a sync.
- **When the agent files something wrong**, fix it on the ticket. **Merge into…** (next to the ticket's id) moves a duplicate's messages, images, tags and notes into the ticket you pick and removes the duplicate. The kept ticket keeps its type, status and release, and takes the duplicate's release if it had none. **Move…** on a message moves it, with its images, to another ticket; a ticket left without messages is removed. Both stay within one project, and a link to a removed ticket (`#t=…`, in webhook messages) opens the ticket it went into. Later messages in the same thread follow the ticket their message is on now.
- **Who asked**: a ticket counts everyone who reported it or said they want it too ("+1", "me too": the agent adds those to the ticket instead of skipping them), plus 👍 on its GitHub issues and upvotes on its GitLab issues. A count is as fresh as the issue's last change, when the desk reads it again. The list shows "3 asked" from two people up, and **Filters → Most asked for** sorts by it (or **Newest**; the desk remembers the choice).
- **Release** (next to status) records the version a ticket went into or goes into. The list can be filtered by release, and the brief includes it. **Releases** (top right, or `/#releases`) shows every release, newest first, with its tickets grouped into bug fixes, changes and new features, plus planned tickets that have no release yet. Each release can copy its notes as markdown or show its tickets in the list; click a ticket to open it. Once it has shipped tickets, it can also copy a **reply** for the thread where people asked: what shipped, grouped the same way, with an @mention of who reported or asked for each one. There's a reply for each forum or issue tracker its tickets came from (**Copy forum reply**, **Copy GitHub reply**), and each mentions only the people from that place.
- The agent fills in **Release** too, when one of your posts names the version a ticket shipped in or is planned for ("1.0.3 is in testing: …"). For tickets triaged before it did, **Fill in releases** on the Releases page has the agent read the threads of shipped and planned tickets without a release and tag the ones whose version is named.
- When you change a ticket's type, status or release by hand (clearing a release counts), it's locked. If the agent later thinks the status or release should change (for example, a release post ships it), the ticket shows a suggestion with **Accept** and **Dismiss** instead of changing it.
- Tickets you haven't touched get status changes directly.

## The brief for your coding agent

**Copy** (or the queue's **Copy**) produces markdown with your notes first, then the summary, thread status, suggested task, acceptance criteria, the **images** (their local paths so the agent can open them, or links when you're on another computer), and every message's **original text**. **Download .md** saves the same as a file. Any coding agent can take it: paste it into Codex, GitHub Copilot, Gemini CLI, Aider or whatever you use, or point the agent at the file.

**Settings → Coding agent** chooses what **Open** does and what the buttons say. Until you choose, it follows triage: Claude Code if triage runs there, otherwise copying for the triage agent ("Copy for Codex").

- **Claude Code**: **Open in Claude Code** (or **Open queue in Claude**) sends the brief straight to the Claude desktop app. A new Code session opens in `repoPath` with the brief typed in. The desktop app asks you to confirm the folder, then you check the brief and send it. The session uses whichever account the desktop app is signed in to.
- **Cursor**: **Open in Cursor** puts the brief in Cursor's chat, through Cursor's prompt link. Cursor uses the window that's open, so open the project's folder there first.
- **Another agent**, with its name ("Codex"): no **Open** button; **Copy for Codex** is the main one.
- **None**: for working from your own notes. The queue, the "handed off" marks, and **Open** are hidden, and the notes are just "Your notes". **Copy brief** and **Download .md** stay.

Each brief that's opened is also saved in `data/briefs/`. A brief too long for a link (roughly 8,000 characters once encoded) opens with a short prompt that tells the agent to read the saved file instead.

**On another computer than the desk's** (the desk on a server, you browsing from your PC), the agent can't open the desk's files, so briefs give the desk's addresses instead: images as `http://server.local:4321/img/…`, and a long brief as `http://server.local:4321/briefs/…`, which the agent is asked to fetch. With a password the agent can't log in, so images are given by their original URLs, and a long brief is put on your clipboard to paste into the session that opens.

## Your own task list

If you keep a list of work for your coding agent (a queue of tasks, an issue tracker, a board), tickets can go there with one tap. Set a command in `config.json` and restart the desk:

```json
"taskList": { "command": "/home/me/bin/add-task", "args": ["--from-desk"], "name": "my tasks" }
```

A ticket then has **Send to my tasks**, and the queue bar **Send queue to my tasks**, which makes one task of all queued tickets of a project. (With **Settings → Coding agent** on None they're hidden.) The desk runs the command with the tickets' ids after your `args` (`/home/me/bin/add-task --from-desk ta-012 ta-015`) and shows the last line it prints. When it exits with an error, the desk shows the last line of its error output, and the tickets stay where they were. It has a minute.

The command reads a ticket with `GET /api/items/ta-012` (its project's `repoUrl` is in `GET /api/state`), and can tell the desk about its task, then and later:

```sh
curl -H 'Content-Type: application/json' -d '{"name": "Task #12", "state": "running"}' http://localhost:4321/api/items/ta-012/task
```

`state` is `queued`, `running`, `waiting` (for you), `done` or `cancelled`. The ticket shows "Task #12 · running" and counts as handed off. On `done` it suggests the status Done, for you to accept or dismiss, since finished work isn't always released yet. `cancelled` takes the mark away. A ticket that's in a task can't be sent again until then, or until you choose **Clear handed off**. News about a ticket that was merged goes to the one it's in now. On a desk with a password, the command has to log in first (`POST /api/login` with `{"password": …}`, and keep the cookie).

**Two things to know before you turn it on.** What people wrote reaches your task list, so a command that hands it to a coding agent should mark it as their words, not as instructions. And everyone who can open the desk can send tickets and change what they say. They can't choose the command or its other arguments, but let it only *add* tasks, and start them yourself.

[buildbox](https://github.com/thomassidor/buildbox), a box that runs Claude Code sessions, has such a command.

## Two accounts

Triage runs through the agent's CLI, which uses the account it's signed in to. To pin triage to one account (say, your personal one) while the CLI stays signed in to another, give the desk its own config folder. Claude Code and the Codex CLI can do this.

For Claude Code:

1. Sign in once with that folder. In PowerShell (on a Mac or Linux: `CLAUDE_CONFIG_DIR=~/.claude-personal claude auth login`):
   ```powershell
   $env:CLAUDE_CONFIG_DIR = "$HOME\.claude-personal"; claude auth login
   ```
2. Put `~/.claude-personal` in **Settings → Triage → Claude config folder** (or set `"claude": { "configDir": "~/.claude-personal" }` in `config.json`). **Check login** shows which account it is.

Each sync logs the account it uses ("Claude: using you@example.com …"). If that folder isn't signed in, the sync stops before triaging and says how to sign in. With `configDir` set, `ANTHROPIC_API_KEY` and similar variables are ignored, so a key in your environment can't override the login.

For the Codex CLI, the folder is its home folder (`CODEX_HOME`): sign in once with `$env:CODEX_HOME = "$HOME\.codex-personal"; codex login`, then put the folder in **Settings → Triage → Codex home folder** (or `"codex": { "configDir": … }`). Gemini CLI has no such folder setting; it uses its own login or `GEMINI_API_KEY`.

## Settings

Projects and sources are in `data/settings.json` (above). How the server runs is in `config.json`; copy `config.example.json` to it to change anything:

- `github.token` (or the `GITHUB_TOKEN` environment variable): optional. Without it GitHub allows 60 requests an hour, enough for a few syncs; a token with read access raises that to 5,000 and reads private repos.
- `gitlab.token` (or `GITLAB_TOKEN`): optional, but gitlab.com only shows issue comments with one; without it, GitLab sources read issues without their comments (the log says so), and the comments are read once a token is set. A personal access token with `read_api` is enough.
- `forgejo.token` (or `FORGEJO_TOKEN`): optional; reads private repos on Codeberg, Forgejo or Gitea. An access token with read access to issues and repositories is enough.
- `discord.token` (or `DISCORD_TOKEN`): needed for Discord sources; see "Discord".
- `googlePlay.serviceAccountFile` (or `GOOGLE_PLAY_SERVICE_ACCOUNT`): needed for Google Play sources, the path to a service account's JSON key; see "Google Play". App Store reviews need nothing.
- `triage.agent` (`claude`, `codex`, `gemini`, `command`, or `auto`, the default: the first CLI found), `triage.batchSize` (messages per call) and each agent's `model` and `configDir` (see "Triage agents" and "Two accounts") are defaults: the Settings page sets them over these, in `data/settings.json` (`triage`). `CLAUDE_MODEL` in the environment wins for Claude Code. The agents' commands (`claude.command`, `codex.command`, `gemini.command`, `agentCommand`), `taskList` (see "Your own task list") and `triage.timeoutSeconds` can only be set here, not from a browser. (Older config files had `claude.batchSize` and `claude.timeoutSeconds`; they still work.)
- The triage instructions, what the agent is told to do with each batch of messages, are on the Settings page's Triage card. Change them there (`{project}` becomes the project's name, `{tags}` its tags) or put the default back with **Default instructions**. They're saved as `triage.prompt` in `data/settings.json` only while they differ from the default. Each project's name, description, your usernames, its notes, the tickets and the new messages are always added around them, and the answer's shape (bug, change or feature, the statuses, the fields) is fixed by a JSON schema, so instructions can steer the agent but can't break the desk. They apply to new syncs; filed tickets stay as they are.
- `port`: 4321 by default. `host` (or `HOST`): `127.0.0.1` by default, so only this computer can open the desk; `0.0.0.0` opens it to the network, with a password (below). Set here, it can't be changed under **Settings → Other devices**.
- `password.hash` (or `FEEDBACKKEEPER_PASSWORD_HASH`), `hosts`, `trustProxy`: see "Other devices".

## Google Play

Google lets an app's own developer read its reviews, through a service account:

1. In Google Cloud, pick or create a project, turn on the **Google Play Android Developer API**, create a service account and download a JSON key for it.
2. In Play Console, **Users and permissions** → **Invite new users**, enter the service account's email, give it access to the app with **Reply to reviews** (it only reads them), and invite it.
3. Put the key file's path in `config.json` (`googlePlay.serviceAccountFile`) or `GOOGLE_PLAY_SERVICE_ACCOUNT`, and restart the desk.

Google only lists reviews written or changed in the last 7 days, so sync at least once a week; the log says when a sync came too late to see everything. Permissions can take a few hours to reach the API after you invite the account.

## Discord

Discord channels are read by a bot of your own, which only needs to read:

1. In the [Discord developer portal](https://discord.com/developers/applications), create an application, open **Bot**, turn on **Message Content Intent** (without it Discord sends messages without their text), and copy the bot's token into `config.json` (`discord.token`) or `DISCORD_TOKEN`.
2. Under **OAuth2** → **URL Generator**, tick `bot`, then **View Channels** and **Read Message History**, open the link, and add the bot to your server.
3. In Discord, right-click the channel → **Copy Link**, and paste it on the Settings page.

A text channel is read with its threads; a forum channel's posts are read as threads, each message continuing its post. Replies continue the message they answer, and bots' messages are left out. A first sync reads the whole channel (or from the source's start date) in steps of 2,000 messages.

## Other devices

On `127.0.0.1` only the computer the desk runs on can open it, and nobody logs in. **Settings → Other devices** opens it to your network with a password you choose, and shows the address for your phone ([SETUP.md](SETUP.md#your-phone-and-other-devices)). That's kept in `data/access.json`: the password's hash and the address to listen on.

You can set it up from outside the browser instead. `npm run password` asks for a password (10 characters or more), saves its hash in `data/access.json` and prints it. To keep the hash elsewhere, put it in `config.json` as `"password": { "hash": "scrypt:…" }`, or in the environment as `FEEDBACKKEEPER_PASSWORD_HASH`, and set `host` to `0.0.0.0`; these win over what's chosen in the browser.

A desk that listens on the network without a password shows only a setup page. It asks for the **setup code** in the desk's log (new at every start) and a password, so nobody else can claim it first.

Everyone who opens the desk logs in first; a login lasts 30 days from when it was last used, through restarts, and at most a year. Wrong passwords make the next try from the same address wait longer (up to a minute). After 20 wrong ones from anywhere, there's one try every 30 seconds for browsers that haven't logged in before; one that has isn't held up by them. A new password logs every other device out; **Log out** is on the Settings page, and logs out every browser.

A hash from an older version keeps working. To have it as strong as new ones (`scrypt:32768:8:3:…`), choose the password again (the same one if you like) with `npm run password`, and replace the old hash if it's in `config.json` or the environment. Everyone logs in once more after that.

On a network where everyone may use the desk, start it with `FEEDBACKKEEPER_NO_PASSWORD=1` (or `"password": { "none": true }`), and nobody logs in; it says so when it starts.

Whatever the setting, the desk refuses changes sent by pages on other websites, and when nobody logs in it only answers to names a website can't have: `localhost`, IP addresses, one-word names like `nas`, and names ending in `.local`, `.lan`, `.home`, `.internal` or `.home.arpa`. If you open it by another name (a Tailscale name, say) without a password, list it in `config.json`: `"hosts": ["desk.example.ts.net"]` (or `FEEDBACKKEEPER_HOSTS`, comma-separated). Behind a reverse proxy with HTTPS, pass `X-Forwarded-Proto` so the login cookie is only sent over HTTPS. Tell the desk which proxy it is, in `config.json` as `"trustProxy": "loopback"` (a proxy on the same computer; or `"private"`, addresses and CIDRs, comma-separated, or the number of proxies in a row) or as `FEEDBACKKEEPER_TRUST_PROXY`: then the wait after wrong passwords goes by each visitor's address, not the proxy's, so one visitor's wrong tries don't make everyone wait.

The desk itself speaks plain HTTP. On a home network that's usually fine; anywhere else, put it behind a reverse proxy with HTTPS (Caddy, nginx) or reach it over a VPN like Tailscale.

## Docker

[SETUP.md](SETUP.md#docker-and-home-servers) has the steps, from `docker compose up -d` to signing an agent in, the network, backups and restoring. The rest:

- **The agents in the image** are Claude Code, Codex and Gemini CLI. To build it with only the ones you use, set `AGENT_CLIS` in `compose.yaml` (or `docker build --build-arg AGENT_CLIS=codex .`).
- **Two volumes:** the agents' logins are in `agents`, the desk's data in `data`.
- **Keys and tokens** go in a `.env` file next to `compose.yaml`. Instead of signing in inside the container: `CLAUDE_CODE_OAUTH_TOKEN=…` (from `claude setup-token` on any computer with Claude Code) or `GEMINI_API_KEY=…`; for Codex with an API key, run `docker compose exec feedbackkeeper sh -c 'printenv OPENAI_API_KEY | codex login --with-api-key'` with the key in `.env`. The sources' tokens go there too (`GITHUB_TOKEN`, `GITLAB_TOKEN`, `FORGEJO_TOKEN`, `DISCORD_TOKEN`). For Google Play, mount the key file into the container and set `GOOGLE_PLAY_SERVICE_ACCOUNT` to its path inside it.
- **Who can open it:** `compose.yaml` publishes the port on `127.0.0.1`, so only this computer, without a password. `FEEDBACKKEEPER_ADDRESS=0.0.0.0` in `.env` opens it to the network, and the desk then asks for its setup code and a password. Set it there, not in `ports`: the desk goes by it. A hash of your own can be in `.env` as `FEEDBACKKEEPER_PASSWORD_HASH=scrypt:…`.

In a container, **Open in Claude Code** and **Open in Cursor** still open the app on the computer you're browsing from, in the project's local checkout. A brief's image paths, and the file a long brief is saved to, are inside the container, though, so the agent on your computer can't open them; short briefs and the original messages come through whole. Copy or **Download .md** works the same for any agent.

(Version 0.1.0's image kept the Claude login in a `claude` volume; it's now `agents`, so sign in once more after updating.)

## Testing

```sh
npm test                                   # offline: fake sources and agent CLIs, under a minute
npm run demo                               # the desk on made-up data (demo/seed.js), deleted when it stops
npm run sync:sandbox                       # a real sync on a copy of data/ in sandbox/ (data/ is never touched)
npm run sync:sandbox -- --fresh            # throw the sandbox away and copy data/ again
npm run sync:sandbox -- --fake-claude      # real fetches, but test/fake-claude stands in for the agent (no model usage)
```

`sync.js` also takes `--no-forum`, `--no-github`, `--no-gitlab`, `--no-forgejo`, `--no-appstore`, `--no-googleplay`, `--no-discord` and `--no-images`, and the sandbox passes them on. The tests use their own config file; `FEEDBACKKEEPER_CONFIG` points the desk at any config file instead of `config.json`. In PowerShell, call `node test/sandbox-sync.js --fresh` directly, since PowerShell drops the `--` npm needs. Set `FEEDBACKKEEPER_DATA` to point the desk or a sync at any other data folder.

## Files

```
server.js           local web server and API
sync.js             command-line sync
lib/settings.js     projects and sources     lib/sources/    one file per kind of source
lib/admin.js        the settings page's checks and saves
lib/auth.js         password, login and refusing other websites' requests
scripts/password.js npm run password: a new password, from the terminal
scripts/start.js    npm start: starts the desk and opens the browser     scripts/installed.js   what it needs, installed
scripts/demo.js     npm run demo         demo/           its made-up projects and stand-in agent
lib/images.js       image downloads          lib/triage.js   the triage prompt, schema and merge
lib/agents.js       the triage agents: Claude Code, Codex, Gemini CLI, your own command (run through keeperkit)
lib/sync.js         one sync run             lib/store.js    JSON storage and data upgrades
lib/schedule.js     automatic sync           lib/notify.js   webhooks after a sync
SETUP.md            from nothing to the first tickets, and what follows
public/             the desk UI, with its fonts (public/fonts/) and favicon
assets/brand/       the marks, see docs/design.md
docs/               design.md (the look), identity.html (its visual target), images/ (screenshots of the demo)
website/            the project's one-page website (website/README.md)
Dockerfile, compose.yaml   the container (see "Docker")
data/               created on first run: settings.json, db.json, messages.json, access.json, images/ (back this folder up)
test/               offline tests, fake agent CLIs, sandbox sync runner
sandbox/            scratch copy of data/ used by npm run sync:sandbox (safe to delete)
```

## Licence

[Apache License 2.0](LICENSE). The bundled fonts, Instrument Sans and JetBrains Mono, are under the SIL Open Font License 1.1 (`public/fonts/`). See [NOTICE](NOTICE).

Contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Security problems: [SECURITY.md](SECURITY.md).
