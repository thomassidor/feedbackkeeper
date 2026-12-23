// The coding agents that can triage. Running them is keeperkit's (keeperkit/llm: each CLI without a session or tools
// that change anything, the prompt on stdin, the answer held to the JSON schema, and asked once more when it doesn't
// fit). Here is what the desk says about each: names, models, how to install it and sign it in.
import os from "node:os";
import path from "node:path";
import { createLlm, LlmError } from "keeperkit/llm";

export { checkAnswer, jsonIn, strictSchema, stripNulls } from "keeperkit/llm";

export const home = (d) => path.resolve(String(d).replace(/^~(?=$|[\\/])/, os.homedir()));

const WIN = process.platform === "win32", DOCKER = process.env.FEEDBACKKEEPER_DOCKER === "1";
// A command to type, for the computer (or container) the desk runs on. On Windows it's for PowerShell.
const shell = (dirVar, s, args) => {
  const command = /\s/.test(s.command || "") ? `${WIN ? "& " : ""}"${s.command}"` : s.command;
  const line = [command, args].filter(Boolean).join(" ");
  if (DOCKER) return `docker compose exec ${s.configDir && dirVar ? `-e ${dirVar}="${home(s.configDir)}" ` : ""}-it feedbackkeeper ${line}`;
  if (!s.configDir || !dirVar) return line;
  return WIN ? `$env:${dirVar}="${home(s.configDir)}"; ${line}` : `${dirVar}="${home(s.configDir)}" ${line}`;
};

// backend: keeperkit's name for it. configDir: the environment variable a login folder of its own goes in.
// status: whether it can say who it's signed in as. site: where its own instructions are. getIt: the command that
// installs it, from its own documentation. signInWith: the command that signs it in, and what to do then.
// backend: keeperkit's name for it. configDir: the environment variable a login folder of its own goes in.
// status: whether it can say who it's signed in as.
export const AGENTS = {
  claude: {
    label: "Claude Code", short: "Claude", backend: "claude-code", models: ["sonnet", "opus", "haiku"], recommended: "sonnet", holdsSchema: true, configDir: "CLAUDE_CONFIG_DIR", status: true,
    site: "https://claude.com/claude-code", needs: "a paid Claude plan (Pro or higher) or an API account",
    getIt: WIN ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash",
    install: "Install Claude Code (claude.com/claude-code), or set claude.command in config.json.",
    signInWith: (s) => shell("CLAUDE_CONFIG_DIR", s, "auth login"),
  },
  codex: {
    label: "OpenAI Codex CLI", short: "Codex", backend: "codex", models: [], recommended: "", holdsSchema: true, configDir: "CODEX_HOME", status: true,
    install: "Install the Codex CLI (npm install -g @openai/codex), or set codex.command in config.json.",
    site: "https://github.com/openai/codex", needs: "a paid ChatGPT plan or an API key",
    getIt: "npm install -g @openai/codex",
    signInWith: (s) => shell("CODEX_HOME", s, DOCKER ? "login --device-auth" : "login"),
  },
  gemini: {
    label: "Gemini CLI", short: "Gemini", backend: "gemini", models: ["auto", "gemini-2.5-pro", "gemini-2.5-flash"], recommended: "auto", holdsSchema: false, status: false,
    install: "Install Gemini CLI (npm install -g @google/gemini-cli), or set gemini.command in config.json.",
    site: "https://github.com/google-gemini/gemini-cli", needs: "a paid Gemini Code Assist licence or a Gemini API key",
    getIt: "npm install -g @google/gemini-cli",
    signInWith: (s) => shell(null, s, ""),
  },
  // Your own command (config.json, agentCommand): the prompt on stdin, the JSON answer on stdout. It also gets the
  // schema's path in FEEDBACKKEEPER_SCHEMA and the model in FEEDBACKKEEPER_MODEL.
  command: {
    label: "Your own command", short: "Agent", backend: "command", models: [], recommended: "", holdsSchema: false, status: false,
    install: "Check agentCommand.command in config.json.",
    signInWith: () => "",
  },
};

// What to do about an agent that isn't signed in, for the sync log and the Settings page.
export function signIn(s) {
  const line = AGENTS[s.agent].signInWith(s);
  return line ? `Run  ${line}  in ${WIN && s.configDir && !DOCKER ? "PowerShell" : "a terminal"}.` : "";
}

export const agentName = (s) => (s.agent === "command" && s.name ? s.name : AGENTS[s.agent].short);

const llmFor = (s) => createLlm({
  backend: AGENTS[s.agent].backend, command: s.command, args: s.args, model: s.model || undefined, configDir: s.configDir || undefined,
  timeoutSeconds: s.timeoutSeconds, name: "feedbackkeeper", schemaEnv: "FEEDBACKKEEPER_SCHEMA", modelEnv: "FEEDBACKKEEPER_MODEL",
});

// One call: the prompt in, { data, cost } out. An answer that doesn't fit the schema is asked for once more, with
// what was wrong. Throws with a message for the sync log.
export async function runAgent(s, prompt, schema) {
  const a = AGENTS[s.agent];
  const name = agentName(s);
  if (!s.command) throw new Error(s.agent === "command" ? "No command is set for your own agent: set agentCommand.command in config.json." : `No command for ${a.label}. ${a.install}`);
  try {
    const r = await llmFor(s).ask({ prompt, schema });
    return { data: r.data, cost: r.costUsd || 0 };
  } catch (e) {
    if (!(e instanceof LlmError)) throw e;
    if (e.code === "not_installed") throw new Error(`Couldn't find ${a.label} ("${s.command}"). ${a.install}`);
    if (e.code === "timeout") throw new Error(`${name} took longer than ${s.timeoutSeconds} s`);
    if (e.code === "bad_answer") throw new Error(e.problems ? `${name}'s answer didn't fit the schema twice: ${e.problems.slice(0, 3).join("; ")}.` : `${name} didn't answer with the JSON object.`);
    throw new Error(e.message);
  }
}

// Who the agent is signed in as: { loggedIn, who }, or null when it can't tell (or has no way to say).
export function agentStatus(s) {
  if (!s.command) return Promise.resolve(null);
  return llmFor(s).status();
}
