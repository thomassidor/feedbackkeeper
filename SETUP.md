# Setting up Feedbackkeeper

From nothing to your first tickets in seven steps, on Windows, a Mac or Linux. You don't need to be a developer, but steps 2 and 3 happen in a terminal: PowerShell on Windows, Terminal on a Mac. For a home server or NAS, see [Docker](#docker-and-home-servers).

You need:

- **A coding agent, with an account it works with.** It does the sorting. Claude Code needs a paid Claude plan (Pro or higher) or an API account, the Codex CLI a paid ChatGPT plan or an API key, and Gemini CLI a paid Gemini Code Assist licence or a Gemini API key.
- **A link to where people talk about your project**: a Discourse forum topic, a public repo's issues on GitHub, GitLab, Codeberg, Forgejo or Gitea, or an app on the App Store. Google Play, Discord, GitHub Discussions and private repos work too, but need [a token first](README.md#settings).

Only want to look around? The [demo](README.md#try-it) needs no agent and no account.

## The seven steps

### 1. Install Node.js

Get the version marked **LTS** from [nodejs.org](https://nodejs.org) and install it with the choices it suggests. To check it, open a new terminal and type `node --version`. **You should see** `v22.13` or a higher number.

### 2. Install a coding agent

One is enough. Paste its line into the terminal:

| Agent | Windows (PowerShell) | Mac and Linux |
|---|---|---|
| [Claude Code](https://claude.com/claude-code) | `irm https://claude.ai/install.ps1 \| iex` | `curl -fsSL https://claude.ai/install.sh \| bash` |
| [Codex CLI](https://github.com/openai/codex) | `npm install -g @openai/codex` | `npm install -g @openai/codex` |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | `npm install -g @google/gemini-cli` | `npm install -g @google/gemini-cli` |

### 3. Sign it in

Open a new terminal and type `claude auth login`, `codex login` or `gemini`. **You should see** a browser page that asks you to sign in, and then a message that it worked.

### 4. Get Feedbackkeeper

Open the [latest release](https://github.com/thomassidor/feedbackkeeper/releases/latest), download **Source code (zip)** and unpack it where it can stay, such as your Documents folder. Your tickets will be kept inside this folder.

With git, this does the same and makes updating easier: `git clone https://github.com/thomassidor/feedbackkeeper`

### 5. Start it

- **Windows:** double-click `start.bat` in the folder. If Windows says it protected your PC, choose **More info**, then **Run anyway**: it says that about any script from the internet.
- **Mac and Linux:** in the terminal, go to the folder (`cd`, a space, then drag the folder onto the window) and type `npm start`.

The first time it installs the one package it needs. **You should see** `Feedbackkeeper running at http://localhost:4321`, and your browser opens on the setup page. Leave the window open: closing it stops the desk.

### 6. Paste a link to your feedback

**Under "Your coding agent", you should see** your agent with a green dot and *ready*. If not, the page shows what to type; it looks again when you come back to it.

<p align="center"><img src="docs/images/setup.png" width="700" alt="The setup page: Claude Code is ready, a link to a repo has been checked, the project's name is filled in, and the Start button"></p>

Paste the link under "Your first project". The desk looks it up at once, shows what it found and fills in the project's name. Is there a lot of feedback? Choose **The last 3 months** for a quicker start.

### 7. Press Start

**You should see** the sync's log, and then your tickets. A handful of messages take less than a minute; a long thread takes some minutes. That's it: the desk is in use.

Good things to do next, all under **Settings**:

- **Automatic sync**, so new feedback is sorted without pressing **Sync**.
- **Projects → Edit**: a sentence on what the project is, which helps the agent, and your own username, so your replies count as yours.
- **Other devices**, for [your phone](#your-phone-and-other-devices).

## When something goes wrong

| What you see | What to do |
|---|---|
| `Node.js was not found`, or `node` or `npm` is "not recognized" or "not found" | Install Node.js (step 1), then open a new terminal. |
| `The desk needs Node.js 22.13 or newer` | Install the LTS version from [nodejs.org](https://nodejs.org) over the old one, then open a new terminal. |
| `npm install failed` | Check your internet connection. Move the folder if it's somewhere you can't write, such as Program Files. |
| `Port 4321 is in use` | The desk may already be running: open http://localhost:4321. If that's another program, make a file `config.json` in the folder with `{ "port": 4322 }` and start again. |
| The browser doesn't open | Open the address the window shows. |
| The agent is *not installed*, but you installed it | Stop the desk, open a new terminal and start the desk again. |
| The agent is *not signed in* | Type the command the page shows, then **Check again**. |
| `can't find` the repo | It's private, or the link has a typing mistake. A private repo needs a [token](README.md#settings). |
| "The sync stopped" | The message says why. What was read is kept: fix it and press **Sync**. |
| "Nothing to make a ticket of" | The sync worked, but the messages had no bug, wish or question in them. |

Still stuck? [Open an issue](https://github.com/thomassidor/feedbackkeeper/issues) with what the window says.

## Your phone and other devices

A new desk can only be opened on its own computer, and nobody logs in.

1. On that computer, open **Settings → Other devices**, choose a password and press **Open to my network**.
2. **You should see** an address like `http://10.0.0.20:4321`. Open it on your phone, on the same Wi-Fi, and log in.

It doesn't open on the phone? On Windows, allow Node.js on private networks when the firewall asks. The computer has to be on, with the desk running. **Only this computer** closes it again.

Forgot the password? In the folder, type `npm run password`, choose a new one and restart the desk. (With Docker: `docker compose run --rm feedbackkeeper npm run password`, then `docker compose restart`.)

The desk is made for a home network, not for the open internet. To reach it from elsewhere, use a VPN such as Tailscale, or a reverse proxy with HTTPS ([the details](README.md#other-devices)).

## Start it with the computer

- **Windows:** press Windows+R, type `shell:startup`, and put a shortcut to `start.bat` in the folder that opens.
- **Linux:** make `~/.config/systemd/user/feedbackkeeper.service`, with your own folder, and with what `which node` says instead of `/usr/bin/node`:

  ```ini
  [Service]
  WorkingDirectory=%h/feedbackkeeper
  ExecStart=/usr/bin/node scripts/start.js
  Restart=on-failure

  [Install]
  WantedBy=default.target
  ```

  Then type `systemctl --user enable --now feedbackkeeper`.
- **Anywhere:** [Docker](#docker-and-home-servers) starts the desk with itself.

## Update

[CHANGELOG.md](CHANGELOG.md) says what changed. Make a [backup](#back-up-and-restore) first, and stop the desk (Ctrl+C, or close its window).

- **From a zip:** unpack the new version next to the old folder. Move the `data` folder, and `config.json` if you made one, from the old folder to the new one.
- **With git:** type `git pull` in the folder.

Then start it as usual. It installs what the new version needs.

## Keep your data outside the code

By default `data` and `config.json` are inside the Feedbackkeeper folder. They can also be next to it, so an update can replace the whole code folder, and a backup has only what's yours:

```
my-desk/
  feedbackkeeper/   the code
  data/             your data
  config.json       your settings, if you have any
```

Stop the desk, move the two there, and tell the desk where they are with `FEEDBACKKEEPER_DATA` and `FEEDBACKKEEPER_CONFIG`:

- **Mac and Linux:** in the `feedbackkeeper` folder, type

  ```sh
  FEEDBACKKEEPER_DATA=../data FEEDBACKKEEPER_CONFIG=../config.json npm start
  ```
- **Windows:** make a file `desk.bat` in `my-desk`, and start the desk with that instead of `start.bat`:

  ```bat
  set FEEDBACKKEEPER_DATA=..\data
  set FEEDBACKKEEPER_CONFIG=..\config.json
  call "%~dp0feedbackkeeper\start.bat"
  ```
- **As a Linux service:** set `WorkingDirectory` to the `feedbackkeeper` folder and add two lines under `[Service]`: `Environment=FEEDBACKKEEPER_DATA=../data` and `Environment=FEEDBACKKEEPER_CONFIG=../config.json`.

**You should see** your tickets. The setup page instead means the desk didn't find `data`: stop it and check the path. `npm run sync` and `npm run password` need the same two settings, or they use a `data` folder inside the code.

With Docker the data is already apart from the code, in a volume.

## Back up and restore

Everything of yours is in the `data` folder: projects, tickets, notes, messages, images and the password (as a hash). If you made a `config.json`, it has your tokens.

- **Back up:** stop the desk and copy `data`, and `config.json` if there is one, somewhere safe. Keep the copy private.
- **Restore, or move to another computer:** do steps 1 to 4 there, put the copied `data` folder (and `config.json`) in the Feedbackkeeper folder in place of what's there, and start the desk. **You should see** your tickets instead of the setup page.

Use one copy of the desk at a time. Two copies, on two computers say, don't sync with each other: each files new feedback into its own tickets, and your notes stay in the one you wrote them in. To use the desk from several devices, [open it to your network](#your-phone-and-other-devices).

## Docker and home servers

With Docker Compose, from a copy of the code (step 4). The image is built on your computer, with all three agents in it, which takes some minutes the first time.

1. Type `docker compose up -d` in the folder.
2. Sign your agent in, and follow what it says:

   ```sh
   docker compose exec -it feedbackkeeper claude auth login            # Claude Code
   docker compose exec -it feedbackkeeper codex login --device-auth    # Codex
   docker compose exec -it feedbackkeeper gemini                       # Gemini CLI: sign in, then /quit
   ```
3. Open http://localhost:4321 and go on with step 6.

**On a server or NAS, or to use it from your phone**, open it to the network. Before step 1 (or later, then run it again):

1. Make a file called `.env` next to `compose.yaml`, with the line `FEEDBACKKEEPER_ADDRESS=0.0.0.0`.
2. After `docker compose up -d`, type `docker compose logs feedbackkeeper`. **You should see** a **setup code**, like `ABCD-EFGH`.
3. Open `http://<the server's address>:4321` on any device, and give the code and a password of your choice. Until you do, the desk shows nothing but this page, and only someone who can read its log can set it up.

**Update:** `git pull`, then `docker compose up -d --build`.

**Back up:**

```sh
docker compose cp feedbackkeeper:/data ./feedbackkeeper-backup
```

**Restore:** start it once with `docker compose up -d`, then:

```sh
docker compose stop
docker compose cp ./feedbackkeeper-backup/. feedbackkeeper:/data
docker compose run --rm --user root feedbackkeeper chown -R node:node /data
docker compose start
```

The agent's login isn't in the backup: on another computer, sign it in again. Which agents are in the image, tokens and keys are in the README, under [Docker](README.md#docker).
