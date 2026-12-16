// What the settings page reads and changes: projects and their sources, and Claude's settings, in
// data/settings.json. Every change is checked here before it's saved, so the file stays valid.
import { CONFIG_PATH, config, DATA } from "./config.js";
import { checkProject, claudeSettings, MODEL, saveSettings, settings, SETTINGS } from "./settings.js";
import { store } from "./store.js";
import { describe as access } from "./auth.js";
import { demo } from "./demo.js";
import { DEFAULT_PROMPT } from "./triage.js";
import { kindOf, sourceFromUrl, SOURCE_TYPES } from "./sources/index.js";
import { isForgejo } from "./sources/forgejo.js";

// Settings are written in this order, so settings.json reads the same whether edited here or by hand.
const HEAD = ["id", "type", "name"], TAIL = ["developer", "since", "enabled"];
const PROJECT_FIELDS = ["name", "prefix", "repoUrl", "repoPath", "about", "tags", "tagLabel", "notes"];
const LONG = { notes: 4000 };

const ticketsOf = (id) => Object.values(store.db.items).filter((it) => it.project === id).length;
// The source ids that have cached messages in a project. Such an id can't be given to a different source:
// its messages' keys would collide with the old ones.
function usedSourceIds(project) {
  const ids = new Set();
  for (const m of Object.values(store.messages)) if (m.project === project.id && m.source !== "pasted") ids.add(m.source);
  return ids;
}

export function settingsView() {
  const c = claudeSettings();
  return {
    projects: settings.projects.map((p) => ({
      ...p, enabled: p.enabled !== false, tickets: ticketsOf(p.id), usedSourceIds: [...usedSourceIds(p)],
      // Where each source id has read from, so a source that's removed and added again gets its old id back.
      readFrom: Object.fromEntries(Object.entries(store.db.sources[p.id] || {}).map(([sid, st]) => [sid, st?.fingerprint]).filter(([, f]) => f)),
      sources: (p.sources || []).map((s) => ({ ...s, kind: kindOf(s.type), view: SOURCE_TYPES[s.type].describe(s, store.db.sources[p.id]?.[s.id]) })),
    })),
    claude: { model: c.model, batchSize: c.batchSize, configDir: c.configDir || "", command: c.command, demo: demo.on, modelFromEnv: !!process.env.CLAUDE_MODEL,
      prompt: c.prompt, defaultPrompt: DEFAULT_PROMPT },
    tokens: { github: !!config.github.token, gitlab: !!config.gitlab.token, forgejo: !!config.forgejo.token, discord: !!config.discord.token,
      googlePlay: !!config.googlePlay.serviceAccountFile },
    server: { host: config.host, port: config.port, dataDir: DATA, settingsFile: SETTINGS, configFile: CONFIG_PATH, access: access() },
    types: Object.entries(SOURCE_TYPES).map(([type, t]) => ({ type, kind: kindOf(type), label: t.label, help: t.help, example: t.example })),
  };
}

const fail = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max = 2000) => String(v ?? "").trim().slice(0, max);
const labels = (v) => (Array.isArray(v) ? v : String(v || "").split(",")).map((l) => str(l, 100)).filter(Boolean);

// A source as the page sent it, with only the fields its type knows.
function cleanSource(raw) {
  const type = SOURCE_TYPES[raw?.type];
  if (!type) throw fail(400, `Unknown kind of source "${raw?.type}".`);
  const out = {};
  for (const k of [...HEAD, ...type.fields, ...(type.options || []), ...TAIL]) {
    const v = raw[k];
    if (v === undefined || v === null || v === "") continue;
    if (k === "enabled") { if (v === false) out.enabled = false; continue; }
    if (k === "labels" || k === "categories" || k === "countries") { const l = labels(v).map((x) => (k === "countries" ? x.toLowerCase() : x)); if (l.length) out[k] = l; continue; }
    if (k === "pullRequests") { if (v === true) out.pullRequests = true; continue; }
    if (k === "topicId" || k === "category") { out[k] = Number(v); continue; }
    if (k === "since") { const d = new Date(v); if (Number.isNaN(+d)) throw fail(400, `"${v}" isn't a date.`); out.since = d.toISOString().slice(0, 10); continue; }
    out[k] = typeof v === "string" ? str(v, 300) : v;
  }
  return out;
}

// Creates or replaces a project. The id can't change, the prefix can't once there are tickets, and a source
// id with messages can't be pointed somewhere else (add a new source instead).
export function saveProject(id, body, { busy }) {
  if (busy) throw fail(409, "A sync is running. Save when it has finished.");
  const i = settings.projects.findIndex((p) => p.id === id);
  const old = i >= 0 ? settings.projects[i] : null;
  const p = { id };
  for (const k of PROJECT_FIELDS) {
    const v = str(body[k], LONG[k]);
    if (v) p[k] = k === "prefix" ? v.toLowerCase() : v;
    if (k === "prefix" && old?.keyPrefix !== undefined) p.keyPrefix = old.keyPrefix;
  }
  if (body.enabled === false) p.enabled = false;
  p.sources = (Array.isArray(body.sources) ? body.sources : []).map(cleanSource);

  const problems = checkProject(p, settings.projects.filter((o) => o.id !== id));
  if (problems.length) throw fail(400, problems.map((x) => x.replace(/^project "[^"]*"(, )?:? ?/, "")).join("; "));
  if (old && old.prefix !== p.prefix && ticketsOf(id)) throw fail(400, `The prefix can't change: ${ticketsOf(id)} tickets already start with "${old.prefix}-".`);
  // A source's saved progress remembers where it read from; its messages are from there.
  const used = usedSourceIds({ id });
  for (const s of p.sources) {
    const fp = SOURCE_TYPES[s.type].fingerprint(s);
    if (used.has(s.id) && store.db.sources[id]?.[s.id]?.fingerprint !== fp) {
      throw fail(400, `The source id "${s.id}" belongs to messages from another source. Remove this source and add a new one instead.`);
    }
  }
  if (old) settings.projects[i] = p; else settings.projects.push(p);
  saveSettings();
  // A source added after checking it keeps the name found then (a topic's title), until its first sync.
  (Array.isArray(body.sources) ? body.sources : []).forEach((raw, n) => {
    if (!raw?.checked?.name) return;
    const st = store.sourceState(id, p.sources[n]);
    if (!st.title) Object.assign(st, { title: str(raw.checked.name, 300), url: str(raw.checked.url, 500) });
  });
  store.saveDb();
  return p;
}

export function deleteProject(id, { busy }) {
  if (busy) throw fail(409, "A sync is running. Try again when it has finished.");
  const i = settings.projects.findIndex((p) => p.id === id);
  if (i < 0) throw fail(404, "No such project.");
  const n = ticketsOf(id), m = Object.values(store.messages).filter((x) => x.project === id).length;
  if (n || m) throw fail(409, `${settings.projects[i].name} has ${n} tickets and ${m} messages. Turn it off instead; that keeps them.`);
  settings.projects.splice(i, 1);
  saveSettings();
}

const PROMPT_MAX = 20000;
export function saveClaude(body, { busy }) {
  if (busy) throw fail(409, "A sync is running. Save when it has finished.");
  const c = {};
  const model = str(body.model, 80);
  if (model && !MODEL.test(model)) throw fail(400, `"${model}" doesn't look like a model name (e.g. sonnet, opus or a full model id).`);
  if (model) c.model = model;
  const size = Number(body.batchSize);
  if (body.batchSize !== undefined && body.batchSize !== "") {
    if (!Number.isInteger(size) || size < 1 || size > 100) throw fail(400, "The batch size must be a whole number from 1 to 100.");
    c.batchSize = size;
  }
  c.configDir = str(body.configDir, 500);
  // The triage instructions. Only kept when they differ from the default, so a better default reaches
  // desks that never changed it. Left out of the request: unchanged.
  if (body.prompt === undefined) { if (settings.claude?.prompt) c.prompt = settings.claude.prompt; }
  else {
    const prompt = String(body.prompt ?? "").replace(/\r\n/g, "\n").trim();
    if (prompt.length > PROMPT_MAX) throw fail(400, `The instructions are too long: keep them under ${PROMPT_MAX.toLocaleString("en")} characters.`);
    if (prompt && prompt !== DEFAULT_PROMPT) c.prompt = prompt;
  }
  settings.claude = c;
  saveSettings();
  return claudeSettings();
}

// A pasted URL (or settings) checked against the real forum, GitHub or GitLab: what it is and how big.
export async function checkSource(body) {
  let fields = body.url ? sourceFromUrl(str(body.url, 500)) : cleanSource(body.source || {});
  if (!fields) throw fail(400, "That isn't a link Feedbackkeeper can read: a Discourse topic, category or tag, a GitHub repo or its discussions, a GitLab, Codeberg, Forgejo or Gitea repo, an App Store or Google Play app, or a Discord channel.");
  // A link to a site of your own could be a GitLab or a Forgejo/Gitea; only the site can say which.
  if (body.url && !demo.on && fields.type === "gitlab" && fields.base && /^[\w.-]+\/[\w.-]+$/.test(fields.project) && await isForgejo(fields.base)) {
    fields = { type: "forgejo", base: fields.base, repo: fields.project };
  }
  const type = SOURCE_TYPES[fields.type];
  const bad = type.validate(fields);
  if (bad) throw fail(400, bad);
  // The demo doesn't reach the network: a source can still be added, to try the settings out.
  if (demo.on) return { source: fields, kind: kindOf(fields.type), label: type.label, fingerprint: type.fingerprint(fields),
    name: `${type.label} (not checked in the demo)`, url: body.url || null, info: "The demo doesn't fetch anything, so this source won't be read." };
  try {
    return { source: fields, kind: kindOf(fields.type), label: type.label, fingerprint: type.fingerprint(fields), ...(await type.check(fields)) };
  } catch (e) {
    throw fail(400, e.status === 404 ? `Not found: ${type.label.toLowerCase()} at ${body.url || fields.base || fields.repo || fields.project}.` : e.message);
  }
}
