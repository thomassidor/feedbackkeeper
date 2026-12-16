// The coding agents that can triage. Each runs its CLI on this computer without a session or tools that change
// anything, gets the prompt on stdin, and answers with the JSON object the schema describes. Claude Code and the
// Codex CLI hold the answer to the schema themselves; for Gemini CLI and your own command the schema goes in the
// prompt and the answer is checked here (lib/triage.js asks once more when it doesn't fit).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnCommand } from "./spawn.js";

export const home = (d) => path.resolve(String(d).replace(/^~(?=$|[\\/])/, os.homedir()));

// The JSON object in an answer: the whole text, a ```json block, or the outermost {…}.
export function jsonIn(text) {
  if (text && typeof text === "object") return text;
  const s = String(text || "").trim();
  const tries = [s, (s.match(/```(?:json)?\s*([\s\S]*?)```/) || [])[1], s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)];
  for (const t of tries) { if (!t) continue; try { const v = JSON.parse(t); if (v && typeof v === "object") return v; } catch {} }
  return null;
}

// OpenAI's strict structured output wants every property required: optional ones become nullable, and
// stripNulls() takes the nulls out of the answer again.
export function strictSchema(node) {
  if (!node || typeof node !== "object") return node;
  const out = { ...node };
  if (node.items) out.items = strictSchema(node.items);
  if (node.properties) {
    const req = new Set(node.required || []);
    out.properties = Object.fromEntries(Object.entries(node.properties).map(([k, p]) => {
      const q = strictSchema(p);
      if (req.has(k)) return [k, q];
      return [k, { ...q, type: [q.type, "null"].flat(), ...(q.enum ? { enum: [...q.enum, null] } : {}) }];
    }));
    out.required = Object.keys(node.properties);
  }
  return out;
}
export function stripNulls(v) {
  if (Array.isArray(v)) return v.map(stripNulls);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, stripNulls(x)]));
  return v;
}

// What's wrong with an answer, against the schema (the parts of JSON Schema SCHEMA uses). Empty when it fits.
export function checkAnswer(schema, value, at = "answer", out = []) {
  if (out.length >= 8) return out;
  const types = [schema.type].flat();
  const type = Array.isArray(value) ? "array" : value === null ? "null" : typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value;
  if (schema.type && !types.includes(type) && !(type === "integer" && types.includes("number"))) { out.push(`${at} should be ${types.join(" or ")}, not ${type}`); return out; }
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at} should be one of ${schema.enum.join(", ")}`);
  if (type === "array" && schema.items) value.forEach((x, i) => checkAnswer(schema.items, x, `${at}[${i}]`, out));
  if (type === "object" && schema.properties) {
    for (const k of schema.required || []) if (!(k in value)) out.push(`${at} is missing "${k}"`);
    for (const [k, x] of Object.entries(value)) {
      if (schema.properties[k]) checkAnswer(schema.properties[k], x, `${at}.${k}`, out);
      else if (schema.additionalProperties === false) out.push(`${at} has "${k}", which isn't in the schema`);
    }
  }
  return out;
}

export const AGENTS = {
  claude: {
    label: "Claude Code", short: "Claude", models: ["sonnet", "opus", "haiku"], recommended: "sonnet", holdsSchema: true, configDir: "CLAUDE_CONFIG_DIR",
    install: "Install Claude Code (claude.com/claude-code), or set claude.command in config.json.",
    // With a config folder, the CLI uses the login stored there (one folder per account). API keys and tokens in
    // the environment would take precedence over that login, so they're left out.
    env(s) {
      const env = { ...process.env };
      if (s.configDir) {
        env.CLAUDE_CONFIG_DIR = home(s.configDir);
        for (const k of Object.keys(env)) if (/^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)$/i.test(k)) delete env[k];
      }
      return env;
    },
    args: (s, schema) => ["-p", ...(s.model ? ["--model", s.model] : []), "--output-format", "json", "--tools", "", "--no-session-persistence", "--json-schema", JSON.stringify(schema)],
    read(out) {
      const res = jsonIn(out);
      if (!res) return {};
      if (res.is_error) throw new Error(`Claude: ${String(res.result || res.subtype).slice(0, 400)}`);
      return { data: res.structured_output || jsonIn(res.result), cost: res.total_cost_usd || 0 };
    },
    // `claude auth status` prints JSON.
    status: { args: ["auth", "status"], read: (out) => { const j = jsonIn(out); return j && { loggedIn: !!j.loggedIn, who: j.email ? `${j.email}${j.orgName ? ` (${j.orgName})` : ""}` : "" }; } },
    signIn: (s) => (s.configDir ? `In PowerShell run  $env:CLAUDE_CONFIG_DIR="${home(s.configDir)}"; claude  and type /login.` : "Run  claude  and type /login."),
  },
  codex: {
    label: "OpenAI Codex CLI", short: "Codex", models: [], recommended: "", holdsSchema: true, configDir: "CODEX_HOME", files: true,
    install: "Install the Codex CLI (npm install -g @openai/codex), or set codex.command in config.json.",
    env(s) { const env = { ...process.env }; if (s.configDir) env.CODEX_HOME = home(s.configDir); return env; },
    schemaFile: strictSchema,
    // codex exec: no session saved, a read-only sandbox, the answer held to the schema and written to a file.
    args: (s, schema, tmp) => ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--color", "never",
      "--output-schema", tmp.schema, "--output-last-message", tmp.answer, ...(s.model ? ["--model", s.model] : []), "-"],
    read(out, tmp) {
      const text = fs.existsSync(tmp.answer) ? fs.readFileSync(tmp.answer, "utf8") : "";
      const data = jsonIn(text);
      return { data: data && stripNulls(data) };
    },
    // `codex login status` exits 0 when signed in, and says how on stderr.
    status: { args: ["login", "status"], read: (out, code, err) => ({ loggedIn: code === 0, who: code === 0 ? (err || out).trim().split("\n")[0].replace(/^Logged in using /i, "") : "" }) },
    signIn: (s) => (s.configDir ? `In PowerShell run  $env:CODEX_HOME="${home(s.configDir)}"; codex login` : "Run  codex login  in a terminal."),
  },
  gemini: {
    label: "Gemini CLI", short: "Gemini", models: ["auto", "gemini-2.5-pro", "gemini-2.5-flash"], recommended: "auto", holdsSchema: false,
    install: "Install Gemini CLI (npm install -g @google/gemini-cli), or set gemini.command in config.json.",
    env: () => ({ ...process.env }),
    // Headless, in plan mode (it can't change anything); the prompt comes on stdin and --prompt is added to it.
    args: (s) => ["--output-format", "json", "--approval-mode", "plan", ...(s.model && s.model !== "auto" ? ["--model", s.model] : []),
      "--prompt", "Answer as the instructions above say: with the JSON object only."],
    read(out) {
      const res = jsonIn(out);
      if (!res) return {};
      if (res.error) throw new Error(`Gemini: ${String(res.error.message || JSON.stringify(res.error)).slice(0, 400)}`);
      return { data: jsonIn(res.response) };
    },
    status: null,
    signIn: () => "Run gemini in a terminal and sign in.",
  },
  // Your own command (config.json, agentCommand): the prompt on stdin, the JSON answer on stdout. It also gets the
  // schema's path in FEEDBACKKEEPER_SCHEMA and the model in FEEDBACKKEEPER_MODEL.
  command: {
    label: "Your own command", short: "Agent", models: [], recommended: "", holdsSchema: false, files: true,
    install: "Check agentCommand.command in config.json.",
    env: (s, tmp) => ({ ...process.env, FEEDBACKKEEPER_SCHEMA: tmp.schema, FEEDBACKKEEPER_MODEL: s.model || "" }),
    args: (s) => s.args,
    read: (out) => ({ data: jsonIn(out) }),
    status: null,
    signIn: () => "",
  },
};

export const agentName = (s) => (s.agent === "command" && s.name ? s.name : AGENTS[s.agent].short);

// One call: the prompt in, { data, cost } out. Throws with a message for the sync log.
export function runAgent(s, prompt, schema) {
  const a = AGENTS[s.agent];
  const name = agentName(s);
  if (!s.command) return Promise.reject(new Error(s.agent === "command" ? "No command is set for your own agent: set agentCommand.command in config.json." : `No command for ${a.label}. ${a.install}`));
  let tmp = null;
  if (a.files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-agent-"));
    tmp = { dir, schema: path.join(dir, "schema.json"), answer: path.join(dir, "answer.json") };
    fs.writeFileSync(tmp.schema, JSON.stringify(a.schemaFile ? a.schemaFile(schema) : schema, null, 1));
  }
  const full = a.holdsSchema ? prompt
    : `${prompt}\n\n# Answer format\nAnswer with one JSON object and nothing else (no prose, no code fence), matching this JSON schema:\n${JSON.stringify(schema)}`;
  return new Promise((resolve, reject) => {
    const done = (fn, v) => { if (tmp) fs.rmSync(tmp.dir, { recursive: true, force: true }); fn(v); };
    const child = spawnCommand(s.command, a.args(s, schema, tmp), { cwd: os.tmpdir(), env: a.env(s, tmp) });
    let out = "", err = "", over = false;
    const timer = setTimeout(() => { over = true; child.kill("SIGTERM"); }, s.timeoutSeconds * 1000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.stdin.on("error", () => {});
    child.on("error", (e) => { clearTimeout(timer); done(reject, new Error(e.code === "ENOENT" ? `Couldn't find ${a.label} ("${s.command}"). ${a.install}` : e.message)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (over) return done(reject, new Error(`${name} took longer than ${s.timeoutSeconds} s`));
      let r;
      try { r = a.read(out, tmp, err); } catch (e) { return done(reject, e); }
      if (r.data) return done(resolve, { data: r.data, cost: r.cost || 0 });
      done(reject, new Error(code ? `${a.label} exited with ${code}: ${(err || out).trim().slice(-400)}` : `${name} didn't answer with the JSON object.`));
    });
    child.stdin.end(full);
  });
}

// Who the agent is signed in as: { loggedIn, who }, or null when it can't tell (or has no way to say).
export function agentStatus(s) {
  const a = AGENTS[s.agent];
  if (!a.status || !s.command) return Promise.resolve(null);
  return new Promise((resolve) => {
    let out = "", err = "";
    let child;
    try { child = spawnCommand(s.command, a.status.args, { cwd: os.tmpdir(), env: a.env(s, null) }); } catch { return resolve(null); }
    const timer = setTimeout(() => child.kill(), 15000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", () => { clearTimeout(timer); resolve(null); });
    child.on("close", (code) => { clearTimeout(timer); try { resolve(a.status.read(out, code, err)); } catch { resolve(null); } });
  });
}
