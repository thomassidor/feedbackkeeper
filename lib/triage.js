// Sends new messages to the Claude CLI in batches and merges the answer into the tickets.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "./config.js";
import { claudeSettings, enabledSources, projectById } from "./settings.js";
import { store } from "./store.js";
import { KIND_LABEL, kindOf, SOURCE_TYPES } from "./sources/index.js";

const TYPES = ["bug", "change", "feature"];
const STATUSES = ["open", "needs_info", "planned", "done", "upstream", "wont_do"];
const MAX_MISSES = 3;

const postRef = { type: "object", additionalProperties: false, required: ["key", "gist"],
  properties: { key: { type: "string" }, gist: { type: "string" } } };

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["report", "updates", "creates", "skipped"],
  properties: {
    report: { type: "string" },
    updates: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "posts"],
      properties: {
        id: { type: "string" },
        posts: { type: "array", items: postRef },
        threadStatus: { type: "string" },
        status: { type: "string", enum: STATUSES },
        statusReason: { type: "string" },
        summary: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      } } },
    creates: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["type", "area", "tags", "title", "status", "summary", "threadStatus", "task", "criteria", "posts"],
      properties: {
        type: { type: "string", enum: TYPES },
        area: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        title: { type: "string" },
        status: { type: "string", enum: STATUSES },
        summary: { type: "string" },
        threadStatus: { type: "string" },
        task: { type: "string" },
        criteria: { type: "array", items: { type: "string" } },
        posts: { type: "array", items: postRef },
      } } },
    skipped: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "reason"],
      properties: { key: { type: "string" }, reason: { type: "string" } } } },
  },
};

// Who the developer is on each source, for the prompt: "me on the forum (forum.example.com) and me-dev on GitHub".
function developers(project) {
  const seen = new Set(), out = [];
  for (const src of enabledSources(project)) {
    if (!src.developer) continue;
    let where = src.name || KIND_LABEL[kindOf(src.type)];
    if (kindOf(src.type) === "discourse") where = `the forum (${String(src.base).replace(/^https?:\/\//, "")})`;
    const line = `${src.developer} on ${where}`;
    if (!seen.has(line)) { seen.add(line); out.push(line); }
  }
  return out.length ? out.join(", ").replace(/, ([^,]*)$/, " and $1") : "";
}

// What Claude is told to do with each batch. The settings page can replace it (settings.json, "claude.prompt");
// {project} becomes the project's name and {tags} its tags. The answer's shape is fixed by SCHEMA either way.
export const DEFAULT_PROMPT = `You get the existing tickets and a batch of NEW messages (forum posts, issues and their comments, or pasted feedback).
For every new message decide one of:
- it continues an existing ticket -> put it in "updates" for that ticket id,
- it raises something new and actionable -> put it in "creates" (one ticket per distinct request or defect; a message may feed several tickets),
- it's praise, chit-chat, thanks, off-topic, or a question that was simply answered -> put it in "skipped" with a short reason.
Every new message key must appear somewhere (updates, creates or skipped).

Use replies and quotes to follow threads: a message replying to a message that belongs to a ticket almost always continues that ticket.
Developer messages announcing a release ("1.0.3 is in testing: ...") should update every ticket they cover: add the message, rewrite threadStatus to say what shipped and in which version, and set status "done".

Classify: bug = existing behaviour is wrong or broken; change = an existing part of the project should work or look differently, or gain a setting; feature = something that doesn't exist yet (a new screen, command, integration, data source or the like).
Status: done = shipped (also in a test version; name the version in threadStatus); planned = promised or on a to-do list; needs_info = the developer asked a question that's unanswered; upstream = it has to be fixed outside this project (a platform, vendor or dependency); wont_do = declined, by design, or not about this project (feedback about another product goes in "skipped", saying which); open = otherwise.

Writing:
- "gist": one line in your own words saying what that message contributes to the ticket (keep brands, models, numbers, versions).
- "summary": what users want or report, 1-3 sentences, plain words. "threadStatus": where it stands now (who said what, what shipped, what's still open), referencing post or issue numbers like (#262) where useful.
- "title": short and specific, sentence case, no trailing period. "area": the part of the project it concerns, with " · " between several.
- "tags": tags for the ticket: {tags}.
- "task": a concrete suggested task for a coding agent working in the repo, or "" if it's too early. "criteria": testable acceptance criteria.
- In "updates" only include fields you want to change; always include "posts". Only change "status" when the new messages justify it, and then give "statusReason".
- "report": 1-3 sentences for the developer about what this batch changed.
Write in English even when messages are in other languages.`;
const DEFAULT_TAGS = "short names of the parts of the project it concerns (a screen, feature or component)";

// The prompt's rules for one project: who and what it is (always generated), the instructions (the default
// or the desk's own), then the project's own notes for Claude.
export function rules(project, prompt = claudeSettings().prompt || DEFAULT_PROMPT) {
  const dev = developers(project);
  const head = `You triage user feedback for ${project.name}${project.about ? `, ${project.about}` : ""}${project.repoUrl ? ` (repo ${project.repoUrl})` : ""}.
${dev ? `The developer is ${dev}; their` : "The developer's"} messages are marked role "developer".`;
  const fill = { project: project.name, tags: project.tags || DEFAULT_TAGS };
  const text = String(prompt).trim().replace(/\{(project|tags)\}/g, (_, k) => fill[k]);
  const notes = String(project.notes || "").trim();
  return `${head}\n\n${text}${notes ? `\n\n# Notes on ${project.name} from the developer\n${notes}` : ""}`;
}

function trim(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n) + " …[truncated]" : s; }

function postIndex() {
  const idx = {};
  for (const it of Object.values(store.db.items)) for (const p of it.posts || []) idx[p.key] = it.id;
  return idx;
}

function buildPrompt(project, keys) {
  const idx = postIndex();
  const tickets = Object.values(store.db.items).filter((it) => it.project === project.id).map((it) => ({
    id: it.id, type: it.type, status: it.status, area: it.area, tags: it.tags, title: it.title,
    threadStatus: trim(it.threadStatus, 400), posts: (it.posts || []).map((p) => p.key),
  }));
  const msgs = keys.map((k) => {
    const m = store.message(k);
    // Messages cached before version 3 have only replyTo (a post or issue number in the same source).
    const replyKey = m.replyToKey || (m.replyTo ? `${project.keyPrefix}${m.source}:${m.replyTo}` : null);
    const parent = replyKey && store.message(replyKey);
    return {
      key: m.key, source: m.kind === "discourse" ? "forum" : m.kind, author: m.author, role: m.role, date: (m.date || "").slice(0, 10),
      ...(m.title ? { issueTitle: m.title, issueState: m.state } : {}),
      ...(replyKey ? { replyTo: replyKey, replyToTicket: idx[replyKey] || null, replyToText: parent ? trim(parent.text, 300) : null } : {}),
      text: trim(m.text, 4000),
      images: (m.images || []).map((i) => i.alt || "image"),
    };
  });
  return `${rules(project)}\n\n# Existing tickets\n${JSON.stringify(tickets)}\n\n# New messages\n${JSON.stringify(msgs, null, 1)}\n\nAnswer with the JSON object only.`;
}

// On Windows, find what "claude" actually is on PATH. An .exe runs without a shell, so arguments
// (like the JSON schema) arrive untouched. Only .cmd/.bat shims (npm installs) need cmd.exe.
function resolveCommand(command) {
  if (process.platform !== "win32") return command;
  const exts = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";").filter(Boolean);
  const hasExt = exts.includes(path.extname(command).toLowerCase());
  const dirs = path.isAbsolute(command) || command.includes("\\") || command.includes("/")
    ? [""] : [process.cwd(), ...(process.env.PATH || "").split(";").filter(Boolean)];
  for (const dir of dirs) {
    for (const ext of hasExt ? [""] : exts) {
      const file = path.resolve(dir, command + ext);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
    }
  }
  return command;
}

// cmd.exe quoting for .cmd/.bat shims: argv-style quotes, then ^-escape cmd's metacharacters twice
// (once for "cmd /c", once more for the batch file's %*). Same approach as the cross-spawn package.
const META = /([()\][%!^"`<>&|;, *?])/g;
function cmdArg(arg) {
  let s = String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  return `"${s}"`.replace(META, "^$1").replace(META, "^$1");
}

export function spawnCommand(command, args, opts) {
  const file = resolveCommand(command);
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(file)) {
    const line = [file.replace(META, "^$1"), ...args.map(cmdArg)].join(" ");
    return spawn(process.env.comspec || "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { ...opts, windowsVerbatimArguments: true });
  }
  return spawn(file, args, opts);
}

// With claude.configDir set, the CLI uses the login stored in that folder (one folder per account).
// API keys and tokens in the environment would take precedence over that login, so they're left out.
export function claudeEnv() {
  const env = { ...process.env };
  const dir = claudeSettings().configDir;
  if (dir) {
    env.CLAUDE_CONFIG_DIR = path.resolve(dir.replace(/^~(?=$|[\\/])/, os.homedir()));
    for (const k of Object.keys(env)) if (/^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)$/i.test(k)) delete env[k];
  }
  return env;
}

// Who the CLI is signed in as (`claude auth status` prints JSON). Null when it can't tell.
export function claudeAccount() {
  return new Promise((resolve) => {
    let out = "";
    const child = spawnCommand(config.claude.command, ["auth", "status"], { cwd: os.tmpdir(), env: claudeEnv() });
    const timer = setTimeout(() => child.kill(), 15000);
    child.on("close", () => clearTimeout(timer));
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => resolve(null));
    child.on("close", () => { try { resolve(JSON.parse(out)); } catch { resolve(null); } });
  });
}

function runClaude(prompt) {
  const { command, model, timeoutSeconds } = claudeSettings();
  const args = ["-p", "--model", model, "--output-format", "json", "--tools", "", "--no-session-persistence", "--json-schema", JSON.stringify(SCHEMA)];
  return new Promise((resolve, reject) => {
    const child = spawnCommand(command, args, { cwd: os.tmpdir(), env: claudeEnv() });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error(`Claude took longer than ${timeoutSeconds} s`)); }, timeoutSeconds * 1000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(new Error(e.code === "ENOENT" ? `Couldn't find the Claude CLI ("${command}"). Install Claude Code or set claude.command in config.json.` : e.message)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      let res;
      try { res = JSON.parse(out); } catch { return reject(new Error(`Claude CLI exited with ${code}: ${(err || out).slice(0, 400)}`)); }
      if (res.is_error) return reject(new Error(`Claude: ${String(res.result || res.subtype).slice(0, 400)}`));
      let data = res.structured_output;
      if (!data && typeof res.result === "string") {
        const m = res.result.match(/\{[\s\S]*\}/);
        try { data = m && JSON.parse(m[0]); } catch {}
      }
      if (!data) return reject(new Error("Claude didn't return the expected JSON."));
      resolve({ data, cost: res.total_cost_usd || 0 });
    });
    child.stdin.end(prompt);
  });
}

function postFromMessage(m, gist) {
  return { key: m.key, source: m.source, kind: m.kind, n: m.n, sub: m.sub || 0, author: m.author, role: m.role,
    date: (m.date || "").slice(0, 10), url: m.url, gist,
    ...(m.topic ? { topic: m.topic, thread: m.title } : {}), ...(m.pr ? { pr: true } : {}), ...(m.ref ? { ref: m.ref } : {}) };
}

// Where a new ticket came from: the source of its first message.
function sourceOf(project, m) {
  const src = project.sources.find((s) => s.id === m.source);
  if (m.kind === "discourse") {
    if (m.topic) return { id: m.source, kind: m.kind, name: m.title || "Forum topic", url: m.url.replace(/\/\d+$/, "") };
    const d = src && SOURCE_TYPES[src.type].describe(src, store.db.sources[project.id]?.[src.id]);
    return { id: m.source, kind: m.kind, name: d?.name || `${project.name} forum thread`, url: d?.url || m.url };
  }
  if (m.origin) return { id: m.source, kind: m.kind, name: m.origin, url: String(m.originUrl || m.url || "").split("#")[0] };
  if (m.kind === "github" || m.kind === "gitlab") {
    return { id: m.source, kind: m.kind, name: `${KIND_LABEL[m.kind]} ${m.pr ? "pull request" : "issue"} #${m.n}`, url: m.url.split("#")[0] };
  }
  if (m.role === "developer") return { id: "internal", kind: "pasted", name: "Your own idea", url: project.repoUrl };
  return { id: "pasted", kind: "pasted", name: "Pasted feedback", url: "" };
}

function addPosts(item, refs, batch, now) {
  const have = new Set((item.posts || []).map((p) => p.key));
  const imgs = new Set((item.images || []).map((i) => i.url || i.assetFile));
  item.posts = item.posts || [];
  item.images = item.images || [];
  for (const ref of refs) {
    if (!batch.has(ref.key) || have.has(ref.key)) continue;
    const m = store.message(ref.key);
    item.posts.push(postFromMessage(m, ref.gist));
    have.add(ref.key);
    for (const im of m.images || []) {
      if (imgs.has(im.url)) continue;
      item.images.push({ url: im.url, file: im.file || null, caption: im.alt || "Image", postKey: m.key, kind: m.kind, post: m.kind === "discourse" && !m.topic ? m.n : null, postUrl: m.url, w: im.w, h: im.h });
      imgs.add(im.url);
    }
  }
  item.posts.sort((a, b) => (a.date + String(a.n).padStart(6, "0")).localeCompare(b.date + String(b.n).padStart(6, "0")));
  item.reporters = [...new Set(item.posts.filter((p) => p.role === "reporter").map((p) => p.author))].sort();
  // The first post in a forum thread, for sorting and the "#12" in the list. Category topics have their own numbering.
  const ns = item.posts.filter((p) => p.kind === "discourse" && !p.topic).map((p) => p.n);
  item.firstPost = ns.length ? Math.min(...ns) : item.firstPost ?? null;
  item.updatedAt = now;
}

function apply(project, data, keys, log) {
  const batch = new Set(keys);
  const now = new Date().toISOString();
  const touched = { updated: [], created: [], suggestions: [] };

  for (const u of data.updates || []) {
    const item = store.db.items[u.id];
    if (!item || item.project !== project.id) { log(`Claude referred to an unknown ticket ${u.id}; ignored.`); continue; }
    addPosts(item, u.posts || [], batch, now);
    if (u.threadStatus) item.threadStatus = u.threadStatus;
    if (u.summary) item.summary = u.summary;
    if (u.tags?.length) item.tags = [...new Set([...(item.tags || []), ...u.tags])];
    if (u.status && u.status !== item.status && STATUSES.includes(u.status)) {
      if ((item.locked || []).includes("status")) {
        item.suggestion = { status: u.status, reason: u.statusReason || "", at: now };
        touched.suggestions.push(`${item.id} → ${u.status}`);
      } else {
        item.status = u.status;
        delete item.suggestion;
      }
    }
    touched.updated.push(item.id);
  }

  for (const c of data.creates || []) {
    const refs = (c.posts || []).filter((r) => batch.has(r.key));
    if (!refs.length) continue;
    const first = store.message(refs[0].key);
    const id = store.nextId(project.id);
    const item = {
      id, project: project.id, type: TYPES.includes(c.type) ? c.type : "change", area: c.area, tags: c.tags || [], title: c.title,
      status: STATUSES.includes(c.status) ? c.status : "open", summary: c.summary, threadStatus: c.threadStatus,
      task: c.task || "", criteria: c.criteria || [], posts: [], images: [], reporters: [], firstPost: null,
      source: sourceOf(project, first), notes: "", queued: false, handedOffAt: null, locked: [], createdAt: now, updatedAt: now,
    };
    addPosts(item, refs, batch, now);
    store.db.items[id] = item;
    touched.created.push(id);
  }

  // Only messages Claude actually filed count as triaged. One it left out stays pending for the next
  // sync, until it has been missed MAX_MISSES times (so a message Claude never files can't cost usage forever).
  const idx = postIndex();
  const skipped = new Map((data.skipped || []).filter((s) => batch.has(s.key)).map((s) => [s.key, s.reason || ""]));
  touched.unplaced = [];
  touched.gaveUp = [];
  for (const k of keys) {
    const m = store.message(k);
    if (!m) continue;
    if (idx[k] || skipped.has(k)) {
      m.triaged = true;
      if (skipped.has(k)) m.skipReason = skipped.get(k);
      delete m.triageMisses;
      continue;
    }
    m.triageMisses = (m.triageMisses || 0) + 1;
    if (m.triageMisses >= MAX_MISSES) { m.triaged = true; touched.gaveUp.push(k); }
    else touched.unplaced.push(k);
  }
  return touched;
}

export async function triage(keys, log) {
  const { batchSize: size, model } = claudeSettings();
  const totals = { updated: new Set(), created: [], suggestions: [], cost: 0, reports: [] };
  const account = await claudeAccount();
  const dir = claudeEnv().CLAUDE_CONFIG_DIR;
  if (account && !account.loggedIn) {
    throw new Error(dir
      ? `The Claude CLI isn't signed in for ${dir}. In PowerShell run  $env:CLAUDE_CONFIG_DIR="${dir}"; claude  and type /login.`
      : "The Claude CLI isn't signed in. Run  claude  and type /login.");
  }
  if (account?.email) log(`Claude: using ${account.email}${account.orgName ? ` (${account.orgName})` : ""}${dir ? ` from ${dir}` : ""}.`);
  // One project at a time: each call sees only that project's tickets, and its messages can only feed them.
  const byProject = new Map();
  for (const k of keys) {
    const project = projectById(store.message(k)?.project);
    if (!project) continue;
    if (!byProject.has(project)) byProject.set(project, []);
    byProject.get(project).push(k);
  }
  for (const [project, pKeys] of byProject) for (let i = 0; i < pKeys.length; i += size) {
    const chunk = pKeys.slice(i, i + size);
    log(`Claude: triaging ${project.name} messages ${i + 1}–${i + chunk.length} of ${pKeys.length} (${model})…`);
    const { data, cost } = await runClaude(buildPrompt(project, chunk));
    const t = apply(project, data, chunk, log);
    store.saveDb();
    store.saveMessages();
    t.updated.forEach((id) => totals.updated.add(id));
    totals.created.push(...t.created);
    totals.suggestions.push(...t.suggestions);
    totals.cost += cost;
    if (data.report) { totals.reports.push(data.report); log(`Claude: ${data.report}`); }
    log(`Claude: ${t.created.length} new, ${t.updated.length} updated${t.suggestions.length ? `, ${t.suggestions.length} status suggestion(s)` : ""}.`);
    if (t.unplaced.length) log(`Claude didn't file ${t.unplaced.length} message(s): ${t.unplaced.join(", ")}. They stay pending for the next sync.`);
    if (t.gaveUp.length) log(`Claude left out ${t.gaveUp.join(", ")} ${MAX_MISSES} times; marked as triaged without a ticket. Add them by hand if they matter.`);
  }
  return totals;
}
