// Sends new messages to the chosen coding agent (lib/agents.js) in batches and merges the answer into the tickets.
import { agentName, AGENTS, agentStatus, checkAnswer, home, runAgent } from "./agents.js";
import { enabledSources, projectById, triageSettings } from "./settings.js";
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
        release: { type: "string" },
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
        release: { type: "string" },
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

// What the agent is told to do with each batch. The settings page can replace it (settings.json, "triage.prompt");
// {project} becomes the project's name and {tags} its tags. The answer's shape is fixed by SCHEMA either way.
export const DEFAULT_PROMPT = `You get the existing tickets and a batch of NEW messages (forum posts, issues and their comments, or pasted feedback).
For every new message decide one of:
- it continues an existing ticket -> put it in "updates" for that ticket id,
- it raises something new and actionable -> put it in "creates" (one ticket per distinct request or defect; a message may feed several tickets),
- it's praise, chit-chat, thanks, off-topic, or a question that was simply answered -> put it in "skipped" with a short reason.
A message that only says its author wants the same thing ("+1", "me too", "would love this as well") is not chit-chat: add it to that ticket in "updates" (gist like "Also wants this."), so the ticket counts everyone who asked.
Every new message key must appear somewhere (updates, creates or skipped).

Use replies and quotes to follow threads: a message replying to a message that belongs to a ticket almost always continues that ticket.
Developer messages announcing a release ("1.0.3 is in testing: ...") should update every ticket they cover: add the message, rewrite threadStatus to say what shipped and in which version, set status "done", and put the version in "release".

Classify: bug = existing behaviour is wrong or broken; change = an existing part of the project should work or look differently, or gain a setting; feature = something that doesn't exist yet (a new screen, command, integration, data source or the like).
Status: done = shipped (also in a test version; name the version in threadStatus); planned = promised or on a to-do list; needs_info = the developer asked a question that's unanswered; upstream = it has to be fixed outside this project (a platform, vendor or dependency); wont_do = declined, by design, or not about this project (feedback about another product goes in "skipped", saying which); open = otherwise.

Writing:
- "gist": one line in your own words saying what that message contributes to the ticket (keep brands, models, numbers, versions).
- "summary": what users want or report, 1-3 sentences, plain words. "threadStatus": where it stands now (who said what, what shipped, what's still open), referencing post or issue numbers like (#262) where useful.
- "title": short and specific, sentence case, no trailing period. "area": the part of the project it concerns, with " · " between several.
- "tags": tags for the ticket: {tags}.
- "release": the version the ticket shipped in (also a test version) or that the developer promised it for, just the version ("1.0.3"), only when a developer message names it. Leave it out otherwise, and when the ticket already has that release.
- "task": a concrete suggested task for a coding agent working in the repo, or "" if it's too early. "criteria": testable acceptance criteria.
- In "updates" only include fields you want to change; always include "posts". Only change "status" when the new messages justify it, and then give "statusReason".
- "report": 1-3 sentences for the developer about what this batch changed.
Write in English even when messages are in other languages.`;
const DEFAULT_TAGS = "short names of the parts of the project it concerns (a screen, feature or component)";

// The prompt's rules for one project: who and what it is (always generated), the instructions (the default
// or the desk's own), then the project's own notes for the agent.
export function rules(project, prompt = triageSettings().prompt || DEFAULT_PROMPT) {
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
    id: it.id, type: it.type, status: it.status, ...(it.release ? { release: it.release } : {}), area: it.area, tags: it.tags, title: it.title,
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

// Spawning helpers moved to lib/spawn.js; re-exported for code and tests that import them from here.
export { spawnCommand } from "./spawn.js";

// One batch through the chosen agent. An agent that doesn't hold its answer to the schema itself is asked once
// more, with what didn't fit, before the batch counts as failed.
async function ask(s, prompt, schema = SCHEMA) {
  const first = await runAgent(s, prompt, schema);
  if (AGENTS[s.agent].holdsSchema) return first;
  let problems = checkAnswer(schema, first.data);
  if (!problems.length) return first;
  const again = await runAgent(s, `${prompt}\n\nYour last answer didn't fit the schema: ${problems.join("; ")}. Answer again with the whole corrected JSON object.`, schema);
  problems = checkAnswer(schema, again.data);
  if (problems.length) throw new Error(`${agentName(s)}'s answer didn't fit the schema twice: ${problems.slice(0, 3).join("; ")}.`);
  return { data: again.data, cost: first.cost + again.cost };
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
  tidy(item, now);
}

// After a ticket's posts change: in date order, who reported it, and its first forum post.
export function tidy(item, now) {
  item.posts.sort((a, b) => (a.date + String(a.n).padStart(6, "0")).localeCompare(b.date + String(b.n).padStart(6, "0")));
  item.reporters = [...new Set(item.posts.filter((p) => p.role === "reporter").map((p) => p.author))].sort();
  // The first post in a forum thread, for sorting and the "#12" in the list. Category topics have their own numbering.
  const ns = item.posts.filter((p) => p.kind === "discourse" && !p.topic).map((p) => p.n);
  // (Posts from before version 3 may not say their kind; then the number the ticket had stays.)
  item.firstPost = ns.length ? Math.min(...ns) : item.firstPost ?? null;
  item.updatedAt = now;
}

// A ticket's suggestion holds what the agent would change on a ticket whose field you set by hand: a status, a
// release, or both, with the agent's reason. A newer suggestion for one field leaves the other's alone.
function suggest(item, change, now) {
  item.suggestion = { reason: "", ...item.suggestion, ...change, at: now };
}
function unsuggest(item, field) {
  if (!item.suggestion) return;
  delete item.suggestion[field];
  if (!item.suggestion.status && !item.suggestion.release) delete item.suggestion;
}

// "v1.2.0", "Version 1.2.0 " → "1.2.0". A version is short and has no spaces; anything else isn't one.
export function cleanRelease(r) {
  const v = String(r ?? "").trim().replace(/^(?:version\s+|v(?=\d))/i, "");
  return v && v.length <= 40 && !/\s/.test(v) ? v : "";
}

// The agent's release for a ticket: filled in when the ticket has none, changed when the agent filled it in
// before, and only suggested when you set the release by hand. Returns true when the release changed.
function setRelease(item, release, now) {
  const r = cleanRelease(release);
  if (!r || r === item.release) return false;
  if ((item.locked || []).includes("release")) { suggest(item, { release: r }, now); return false; }
  item.release = r;
  return true;
}

function apply(project, data, keys, log) {
  const batch = new Set(keys);
  const now = new Date().toISOString();
  const touched = { updated: [], created: [], suggestions: [], releases: [] };

  for (const u of data.updates || []) {
    const item = store.db.items[u.id];
    if (!item || item.project !== project.id) { log(`The agent referred to an unknown ticket ${u.id}; ignored.`); continue; }
    addPosts(item, u.posts || [], batch, now);
    if (u.threadStatus) item.threadStatus = u.threadStatus;
    if (u.summary) item.summary = u.summary;
    if (u.tags?.length) item.tags = [...new Set([...(item.tags || []), ...u.tags])];
    if (u.status && u.status !== item.status && STATUSES.includes(u.status)) {
      if ((item.locked || []).includes("status")) {
        suggest(item, { status: u.status, reason: u.statusReason || "" }, now);
        touched.suggestions.push(`${item.id} → ${u.status}`);
      } else {
        item.status = u.status;
        unsuggest(item, "status");
      }
    }
    if (setRelease(item, u.release, now)) touched.releases.push(`${item.id} ${item.release}`);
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
    if (setRelease(item, c.release, now)) touched.releases.push(`${id} ${item.release}`);
    store.db.items[id] = item;
    touched.created.push(id);
  }

  // Only messages the agent actually filed count as triaged. One it left out stays pending for the next
  // sync, until it has been missed MAX_MISSES times (so a message the agent never files can't cost usage forever).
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
  const st = triageSettings();
  const { batchSize: size, model } = st;
  const name = agentName(st), agent = AGENTS[st.agent];
  const totals = { updated: new Set(), created: [], suggestions: [], cost: 0, reports: [], agent: st.agent };
  const account = await agentStatus(st);
  if (account && !account.loggedIn) throw new Error(`${agent.label} isn't signed in${st.configDir && agent.configDir ? ` for ${home(st.configDir)}` : ""}. ${agent.signIn(st)}`);
  if (account?.who) log(`${name}: using ${account.who}${st.configDir ? ` from ${home(st.configDir)}` : ""}.`);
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
    log(`${name}: triaging ${project.name} messages ${i + 1}–${i + chunk.length} of ${pKeys.length}${model ? ` (${model})` : ""}…`);
    const { data, cost } = await ask(st, buildPrompt(project, chunk));
    const t = apply(project, data, chunk, log);
    store.saveDb();
    store.saveMessages();
    t.updated.forEach((id) => totals.updated.add(id));
    totals.created.push(...t.created);
    totals.suggestions.push(...t.suggestions);
    totals.cost += cost;
    if (data.report) { totals.reports.push(data.report); log(`${name}: ${data.report}`); }
    log(`${name}: ${t.created.length} new, ${t.updated.length} updated${t.suggestions.length ? `, ${t.suggestions.length} status suggestion(s)` : ""}.`);
    if (t.releases.length) log(`${name} tagged ${t.releases.join(", ")}.`);
    if (t.unplaced.length) log(`${name} didn't file ${t.unplaced.length} message(s): ${t.unplaced.join(", ")}. They stay pending for the next sync.`);
    if (t.gaveUp.length) log(`${name} left out ${t.gaveUp.join(", ")} ${MAX_MISSES} times; marked as triaged without a ticket. Add them by hand if they matter.`);
  }
  return totals;
}

// Filling in releases for tickets triaged before the agent named them: one call per project (in batches) with
// the done and planned tickets that have no release, their threadStatus and what the developer said. A release
// you set by hand, or cleared, is never filled in. A ticket the agent found no version for isn't asked about
// again until it changes (releaseChecked).
const FILL_SCHEMA = {
  type: "object", additionalProperties: false, required: ["releases"],
  properties: { releases: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "release"],
    properties: { id: { type: "string" }, release: { type: "string" } } } } },
};
const FILL_PROMPT = `Below are tickets that shipped or are planned, without the release they went into. For each one whose threadStatus or developer posts name the version it shipped in (also a test version) or that the developer promised it for, give that version in "release": just the version, like "1.0.3". When several versions are named, give the one that first shipped it (a later fix to the same thing doesn't count), or for a planned ticket the one it's promised for. Leave out a ticket when no version is named for it; don't guess.`;

export const fillable = (it) => !it.release && !(it.locked || []).includes("release") && (it.status === "done" || it.status === "planned")
  && !(it.releaseChecked && it.releaseChecked >= it.updatedAt);

export async function fillReleases(projects, log) {
  const st = triageSettings(), name = agentName(st);
  const out = { filled: [], asked: 0, cost: 0 };
  for (const project of projects) {
    const tickets = Object.values(store.db.items).filter((it) => it.project === project.id && fillable(it));
    for (let i = 0; i < tickets.length; i += 60) {
      const chunk = tickets.slice(i, i + 60);
      log(`${name}: finding the releases of ${project.name} tickets ${i + 1}–${i + chunk.length} of ${tickets.length}…`);
      const list = chunk.map((it) => ({ id: it.id, status: it.status, title: it.title, threadStatus: it.threadStatus || "",
        developerPosts: (it.posts || []).filter((p) => p.role === "developer").map((p) => p.gist).filter(Boolean) }));
      const prompt = `You help keep the release history of ${project.name}${project.about ? `, ${project.about}` : ""}.\n\n${FILL_PROMPT}\n\n# Tickets without a release\n${JSON.stringify(list, null, 1)}\n\nAnswer with the JSON object only.`;
      const { data, cost } = await ask(st, prompt, FILL_SCHEMA);
      out.asked += chunk.length;
      out.cost += cost;
      const ids = new Set(chunk.map((it) => it.id)), now = new Date().toISOString();
      for (const r of data.releases || []) {
        const it = store.db.items[r.id], v = cleanRelease(r.release);
        if (!ids.has(r.id) || !it || !v || !fillable(it)) continue;
        it.release = v;
        out.filled.push(`${it.id} ${v}`);
      }
      for (const it of chunk) it.releaseChecked = now;
      store.saveDb();
    }
  }
  return out;
}
