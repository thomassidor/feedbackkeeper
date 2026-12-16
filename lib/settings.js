// The projects Feedbackkeeper tracks and where their feedback comes from, in data/settings.json.
//
//   { "version": 1, "projects": [ {
//       "id": "myapp", "name": "My App", "prefix": "ma",        ticket ids start with the prefix: ma-001
//       "repoUrl": "https://github.com/me/myapp",                 named in briefs and the triage prompt
//       "repoPath": "D:\\myapp",                                  where "Open in Claude Code" starts the session
//       "about": "a mobile app for …",                            one sentence on what it is, for Claude
//       "tags": "the screen or feature (e.g. \"Login\")",          what to tag tickets with, for Claude
//       "tagLabel": "areas",                                      what the tags are called in the desk
//       "notes": "\"Sync\" means the cloud backup, not …",          anything else Claude should know, added to the prompt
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

// Claude's model, batch size, config folder and triage instructions (prompt; empty: the default) are set in the desk (settings.json, "claude") over config.json's.
// CLAUDE_MODEL in the environment wins over both. The command and timeout are only in config.json: a browser
// shouldn't be able to choose what the server runs.
export const MODEL = /^[\w.:\[\]-]{1,80}$/;
export function claudeSettings() {
  const own = settings.claude || {};
  const c = { ...config.claude };
  if (own.model) c.model = own.model;
  if (own.batchSize) c.batchSize = own.batchSize;
  if (own.configDir !== undefined) c.configDir = own.configDir;
  c.prompt = typeof own.prompt === "string" ? own.prompt : "";
  if (process.env.CLAUDE_MODEL) c.model = process.env.CLAUDE_MODEL;
  return c;
}
