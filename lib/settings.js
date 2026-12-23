// The projects Feedbackkeeper tracks and where their feedback comes from, in data/settings.json.
//
//   { "version": 1, "projects": [ {
//       "id": "myapp", "name": "My App", "prefix": "ma",        ticket ids start with the prefix: ma-001
//       "repoUrl": "https://github.com/me/myapp",                 named in briefs and the triage prompt
//       "repoPath": "D:\\myapp",                                  where an opened coding-agent session starts
//       "about": "a mobile app for …",                            one sentence on what it is, for the triage agent
//       "tags": "the screen or feature (e.g. \"Login\")",          what to tag tickets with, for the agent
//       "tagLabel": "areas",                                      what the tags are called in the desk
//       "notes": "\"Sync\" means the cloud backup, not …",          anything else the agent should know, added to the prompt
//       "sources": [ { "id": "forum", "type": "discourse-topic", "base": "https://forum.example.com", "topicId": 123,
//                      "developer": "me" }, … ] } ] }
//
// Every source has an id (unique in its project, part of its messages' keys), a type (lib/sources), the
// type's own fields, and optionally: developer (your username there, whose posts count as your replies),
// since (an ISO date: older messages are kept for context but not triaged), name, and enabled: false.
import fs from "node:fs";
import path from "node:path";
import { DATA, config } from "./config.js";
import { SOURCE_TYPES } from "./sources/index.js";
import { demo } from "./demo.js";
import { onPath } from "keeperkit/llm";

export const SETTINGS = path.join(DATA, "settings.json");

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PREFIX = /^[a-z0-9]{1,8}$/;

// Fills in defaults and checks one project. Returns a list of problems, empty when it's fine.
export function checkProject(p, others = []) {
  const problems = [];
  const where = `project "${p.id || p.name || "?"}"`;
  if (!ID.test(p.id || "")) problems.push(`${where}: the id must be lowercase letters, digits and dashes`);
  if (!String(p.name || "").trim()) problems.push(`${where}: needs a name`);
  if (!PREFIX.test(p.prefix || "")) problems.push(`${where}: the prefix must be 1 to 8 lowercase letters or digits`);
  for (const o of others) {
    if (o.id === p.id) problems.push(`${where}: another project has the same id`);
    else if (o.prefix === p.prefix) problems.push(`${where}: "${o.id}" already uses the prefix "${p.prefix}"`);
  }
  const ids = new Set();
  for (const s of p.sources || []) {
    const sw = `${where}, source "${s.id || "?"}"`;
    if (!ID.test(s.id || "") || s.id === "pasted") problems.push(`${sw}: the id must be lowercase letters, digits and dashes (and not "pasted")`);
    else if (ids.has(s.id)) problems.push(`${sw}: two sources have this id`);
    ids.add(s.id);
    const type = SOURCE_TYPES[s.type];
    if (!type) { problems.push(`${sw}: unknown type "${s.type}" (one of ${Object.keys(SOURCE_TYPES).join(", ")})`); continue; }
    const bad = type.validate(s);
    if (bad) problems.push(`${sw}: ${bad}`);
    if (s.since && Number.isNaN(Date.parse(s.since))) problems.push(`${sw}: "since" must be a date like 2026-01-31`);
  }
  return problems;
}

function normalise(p) {
  return {
    ...p,
    keyPrefix: p.keyPrefix ?? `${p.id}/`,
    repoUrl: p.repoUrl || "", repoPath: p.repoPath || "", about: p.about || "", tags: p.tags || "", tagLabel: p.tagLabel || "tags", notes: p.notes || "",
    sources: (p.sources || []).map((s) => ({ ...s, ...(s.since ? { since: new Date(s.since).toISOString() } : {}) })),
  };
}

function load() {
  if (fs.existsSync(SETTINGS)) {
    try { return JSON.parse(fs.readFileSync(SETTINGS, "utf8")); }
    catch (e) { console.error(`${SETTINGS} is not valid JSON: ${e.message}`); process.exit(1); }
  }
  return { version: 1, projects: [] };
}

function write(s) {
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  const tmp = SETTINGS + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n");
  fs.renameSync(tmp, SETTINGS);
}

export const settings = load();
settings.projects = settings.projects || [];
{
  const problems = settings.projects.flatMap((p, i) => checkProject(p, settings.projects.slice(0, i)));
  if (problems.length) { console.error(`${SETTINGS} has problems:\n- ${problems.join("\n- ")}`); process.exit(1); }
}

// The enabled projects, in settings order, with defaults filled in. A live array: saveSettings() updates it.
export const PROJECTS = [];
function refresh() {
  PROJECTS.length = 0;
  PROJECTS.push(...settings.projects.filter((p) => p.enabled !== false).map(normalise));
}
refresh();

export function projectById(id) { return PROJECTS.find((p) => p.id === id) || null; }
export const enabledSources = (p) => p.sources.filter((s) => s.enabled !== false);

export function saveSettings() { write(settings); refresh(); }

// Triage: the agent (claude, codex, gemini or command), each agent's model and config folder, the batch size
// and the triage instructions (prompt; empty: the default). The Settings page sets them in settings.json
// ("triage"; older desks have "claude") over config.json's. CLAUDE_MODEL wins for Claude. Commands and the
// timeout are only in config.json: a browser shouldn't be able to choose what the server runs.
export const AGENT_IDS = ["claude", "codex", "gemini", "command"];
export const MODEL = /^[\w.:\[\]\/-]{1,80}$/;
export const ownTriage = () => settings.triage || settings.claude || {};
// Until an agent is chosen (here or in config.json), triage uses the first of these CLIs found on this computer.
// Not finding one isn't remembered: it may be installed while the desk runs.
let found = null;
export function detectAgent() {
  if (!found) found = ["claude", "codex", "gemini"].find((id) => onPath(config[id]?.command)) || null;
  return found;
}
// only: that agent's settings, whichever one is chosen (the setup page asks about each).
export function triageSettings(only) {
  const own = ownTriage();
  // Older desks: one model and config folder, for Claude.
  const models = own.models || (own.model ? { claude: own.model } : {});
  const dirs = own.configDirs || (own.configDir !== undefined ? { claude: own.configDir } : {});
  // The demo's stand-in answers as Claude Code would, whatever is picked.
  const chosen = AGENT_IDS.includes(own.agent) ? own.agent : AGENT_IDS.includes(config.triage.agent) ? config.triage.agent : null;
  const agent = only || (demo.on ? "claude" : chosen || detectAgent() || "claude");
  const base = config[agent === "command" ? "agentCommand" : agent] || {};
  const c = {
    agent, command: base.command || "", args: Array.isArray(base.args) ? base.args : [], name: base.name || "",
    model: models[agent] || base.model || "", configDir: dirs[agent] ?? base.configDir ?? "",
    batchSize: own.batchSize || config.triage.batchSize, timeoutSeconds: config.triage.timeoutSeconds,
    prompt: typeof own.prompt === "string" ? own.prompt : "", models, configDirs: dirs, detected: !demo.on && !chosen,
  };
  if (agent === "claude" && process.env.CLAUDE_MODEL) c.model = process.env.CLAUDE_MODEL;
  return c;
}
