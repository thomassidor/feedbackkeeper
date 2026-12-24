import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The server's own settings, from config.json and the environment. Projects and their sources are in
// data/settings.json (lib/settings.js), since they're data you edit, not how this server runs.
const defaults = {
  port: 4321,
  // The address the server listens on. 127.0.0.1: this computer only; 0.0.0.0: the network too.
  host: "127.0.0.1",
  // What logs people in: a password's hash (or FEEDBACKKEEPER_PASSWORD_HASH). One chosen in the browser is in
  // data/access.json instead, and this one wins over it. lib/auth.js.
  password: { hash: "" },
  // Extra host names the desk answers to without a password (README, "Other devices").
  hosts: [],
  dataDir: "data",
  // Optional. Raises GitHub's rate limit from 60 to 5,000 requests an hour, and reads private repos. Or set GITHUB_TOKEN.
  github: { token: "" },
  // Optional. Reads private GitLab projects (any GitLab: gitlab.com or your own). Or set GITLAB_TOKEN.
  gitlab: { token: "" },
  // Optional. Reads private repos on Codeberg, Forgejo or Gitea (any of them). Or set FORGEJO_TOKEN.
  forgejo: { token: "" },
  // Needed for Discord sources: a bot's token (README, "Discord"). Or set DISCORD_TOKEN.
  discord: { token: "" },
  // Needed for Google Play reviews: a service account's JSON key file (README, "Google Play").
  // Or set GOOGLE_PLAY_SERVICE_ACCOUNT to its path.
  googlePlay: { serviceAccountFile: "" },
  // Triage: which coding agent files feedback (claude, codex, gemini or command; "auto": the first of Claude
  // Code, Codex and Gemini CLI installed here), how many messages it gets per call (smaller batches = more calls,
  // but each is quicker), and how long a call may take. The Settings page chooses the agent and batch size over these.
  triage: { agent: "auto", batchSize: 25, timeoutSeconds: 600 },
  // Each agent's CLI and its default model. Commands are only set here: a browser can't choose what the server
  // runs. configDir (Claude and Codex) pins triage to the account signed in there (README, "Two accounts").
  claude: { command: "claude", model: "sonnet", configDir: "" },
  codex: { command: "codex", model: "", configDir: "" },
  gemini: { command: "gemini", model: "" },
  // "Your own command": reads the prompt on stdin and prints the JSON answer (README, "Your own command").
  agentCommand: { command: "", args: [], name: "" },
  // Optional: a task list of your own that tickets can be sent to (README, "Your own task list"). The command gets
  // the tickets' ids as its last arguments. Only set here, like the agents' commands.
  taskList: { command: "", args: [], name: "" },
};

function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(a[k] || {}, v) : v;
  }
  return out;
}

const env = (name) => process.env[`FEEDBACKKEEPER_${name}`] || "";

let file = {};
// FEEDBACKKEEPER_CONFIG points at another config file (the tests use their own).
const cfgPath = env("CONFIG") ? path.resolve(env("CONFIG")) : path.join(ROOT, "config.json");
if (fs.existsSync(cfgPath)) {
  try { file = JSON.parse(fs.readFileSync(cfgPath, "utf8")); }
  catch (e) { console.error(`config.json is not valid JSON: ${e.message}`); process.exit(1); }
}

export const config = merge(defaults, file);
// Before there was a choice of agent, the batch size and timeout were under "claude".
for (const k of ["batchSize", "timeoutSeconds"]) if (file.claude?.[k] && !file.triage?.[k]) config.triage[k] = file.claude[k];
if (process.env.GITHUB_TOKEN) config.github.token = process.env.GITHUB_TOKEN;
if (process.env.GITLAB_TOKEN) config.gitlab.token = process.env.GITLAB_TOKEN;
if (process.env.FORGEJO_TOKEN) config.forgejo.token = process.env.FORGEJO_TOKEN;
if (process.env.DISCORD_TOKEN) config.discord.token = process.env.DISCORD_TOKEN;
if (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT) config.googlePlay.serviceAccountFile = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT;
if (process.env.PORT) config.port = Number(process.env.PORT);
if (process.env.HOST) config.host = process.env.HOST;
if (process.env.CLAUDE_CMD) config.claude.command = process.env.CLAUDE_CMD;
if (process.env.CODEX_CMD) config.codex.command = process.env.CODEX_CMD;
if (process.env.GEMINI_CMD) config.gemini.command = process.env.GEMINI_CMD;
if (process.env.CLAUDE_MODEL) config.claude.model = process.env.CLAUDE_MODEL;
// Used by the tests and `npm run sync:sandbox` to work on a copy instead of data/.
if (env("DATA")) config.dataDir = env("DATA");

export const DATA = path.resolve(ROOT, config.dataDir);

// What was chosen in the browser about who can open the desk (Settings, or a new desk's setup page): the password's
// hash and the address to listen on. config.json and the environment win, and say so (hostFrom), since a change in
// the browser wouldn't do anything then.
export const ACCESS_FILE = path.join(DATA, "access.json");
export const access = (() => {
  if (!fs.existsSync(ACCESS_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(ACCESS_FILE, "utf8")) || {}; }
  catch (e) { console.error(`${ACCESS_FILE} is not valid JSON: ${e.message}`); process.exit(1); }
})();
export function saveAccess(change) {
  const next = { ...access, ...change };
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = ACCESS_FILE + ".tmp";
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, ACCESS_FILE);
  Object.assign(access, next);
}
export const hostFrom = process.env.HOST ? "HOST" : file.host ? "config.json" : null;
if (!hostFrom && access.host) config.host = access.host;
export const IMAGES = path.join(DATA, "images");
export const CONFIG_PATH = cfgPath;
