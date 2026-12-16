#!/usr/bin/env node
// npm run demo
// The real desk on made-up data (demo/seed.js): three apps, their feedback triaged into tickets, a couple of
// releases. Sync plays back a few new messages; pasted feedback gets a ticket too. Claude isn't asked (a
// stand-in answers, demo/claude.js), nothing goes to the network, and everything lives in a temporary folder
// that's deleted when the demo stops. PORT changes the port (4330); the screenshots in docs/ come from here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-demo-"));
const port = Number(process.env.PORT) || 4330;
const responder = path.join(ROOT, "demo", process.platform === "win32" ? "claude.cmd" : "claude.js");
if (process.platform !== "win32") fs.chmodSync(responder, 0o755);

// Only this computer, no password, the stand-in Claude: whatever config.json and the environment say.
const cfg = path.join(dir, "config.json");
fs.writeFileSync(cfg, JSON.stringify({ host: "127.0.0.1", port, claude: { command: responder, model: "sonnet", batchSize: 25, timeoutSeconds: 60 } }));
for (const k of Object.keys(process.env)) if (/^(FEEDBACK(DESK|KEEPER)_|HOST$|CLAUDE_(CMD|MODEL)$|GITHUB_TOKEN$|GITLAB_TOKEN$)/.test(k)) delete process.env[k];
Object.assign(process.env, { FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: cfg, PORT: String(port) });

const { PROJECTS, HISTORY, INCOMING } = await import("../demo/seed.js");
fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, projects: PROJECTS }, null, 2));

let cleaned = false;
function cleanUp() {
  if (cleaned) return;
  cleaned = true;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
process.on("exit", cleanUp);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { cleanUp(); process.exit(0); });

const { projectById } = await import("../lib/settings.js");
const { store } = await import("../lib/store.js");
const { context } = await import("../lib/sources/index.js");
const { startSync, job } = await import("../lib/sync.js");
const { demo } = await import("../lib/demo.js");

const HOUR = 3600e3, DAY = 24 * HOUR;
const quiet = () => {};

// A seed entry as the message its source would have cached, through the same helpers the sources use.
function toMessage(e, when) {
  const project = projectById(e.p);
  const date = new Date(when).toISOString();
  if (e.s === "pasted") {
    return { key: `${project.keyPrefix}pasted:${when}`, project: project.id, source: "pasted", kind: "pasted", n: 0, sub: 0,
      author: e.author, role: "reporter", date, url: "", rawUrl: "", replyTo: null, replyToKey: null, text: e.text, images: [], triaged: false };
  }
  const source = project.sources.find((s) => s.id === e.s);
  const ctx = context(project, source, {}, quiet, store);
  const base = String(source.base || source.webBase || "").replace(/\/+$/, "");
  const common = { author: e.author, date, updatedAt: date, text: e.text, images: [], triaged: false,
    project: project.id, source: source.id, role: [source.developer].includes(e.author) ? "developer" : "reporter" };
  const kind = source.type.split("-")[0];
  if (source.type === "discourse-topic") {
    return { ...common, kind, key: ctx.key(e.n), n: e.n, sub: 0, url: `${base}/t/${source.topicId}/${e.n}`, rawUrl: `${base}/raw/${source.topicId}/${e.n}`,
      replyTo: e.replyTo || null, replyToKey: e.replyTo ? ctx.key(e.replyTo) : null };
  }
  if (source.type === "discourse-category") {
    const parent = e.replyTo || (e.n > 1 ? 1 : null);
    return { ...common, kind, key: ctx.key(`${e.topic}-${e.n}`), n: e.n, sub: 0, topic: e.topic, title: e.title || HISTORY.find((h) => h.topic === e.topic && h.n === 1)?.title,
      url: `${base}/t/${e.topic}/${e.n}`, rawUrl: `${base}/raw/${e.topic}/${e.n}`, replyTo: e.replyTo || null, replyToKey: parent ? ctx.key(`${e.topic}-${parent}`) : null };
  }
  // GitHub and GitLab: an issue, or a comment on one.
  const web = kind === "github" ? `${base}/${source.repo}/issues/${e.n}` : `${base}/${source.project}/-/issues/${e.n}`;
  const issue = [...HISTORY, ...INCOMING.flat()].find((h) => h.p === e.p && h.s === e.s && h.n === e.n && !h.sub);
  const fields = { ...common, kind, n: e.n, title: issue?.title || e.title, state: "open", rawUrl: "" };
  if (!e.sub) return { ...fields, key: ctx.key(e.n), sub: 0, labels: [], url: web, replyTo: null, replyToKey: null };
  return { ...fields, key: ctx.key(`${e.n}:${e.cid}`), sub: e.sub, commentId: e.cid,
    url: kind === "github" ? `${web}#issuecomment-${e.cid}` : `${web}#note_${e.cid}`, replyTo: e.n, replyToKey: ctx.key(e.n) };
}

// Sources look recently synced, with the names their forum or repo would give them.
function touchSources(at) {
  for (const project of PROJECTS.map((p) => projectById(p.id))) {
    for (const source of project.sources) {
      const st = store.sourceState(project.id, source);
      st.lastSyncedAt = st.lastImportedAt = new Date(at).toISOString();
      if (source.type === "discourse-topic") Object.assign(st, { title: `${project.name}: tides and surf forecasts for your beach`, url: `${source.base}/t/${source.topicId}` });
      if (source.type === "discourse-category") Object.assign(st, { title: `${project.name} category`, url: `${source.base}/c/${project.id}/${source.category}` });
    }
  }
}

// The history: cached, then triaged by the stand-in through the desk's own triage.
const now = Date.now();
touchSources(now - 2 * HOUR); // first, so tickets take the sources' names
const keys = [];
HISTORY.forEach((e, i) => {
  const m = toMessage(e, now - e.d * DAY - 6 * HOUR + i * 60e3);
  store.putMessage(m);
  keys.push(m.key);
  e.key = m.key;
});
store.saveMessages();
await startSync({ onlyKeys: keys, images: false });
if (job.error) { console.error(`The demo's triage failed: ${job.error}\n${job.log.map((l) => l.line).join("\n")}`); process.exit(1); }

// What triage doesn't set: releases, notes, the queue, hand-offs, a status set by hand; and real dates.
for (const e of HISTORY) {
  if (!e.t.create) continue;
  const item = Object.values(store.db.items).find((it) => it.posts.some((p) => p.key === e.key));
  if (!item) continue;
  const a = e.t.after || {};
  if (a.release) item.release = a.release;
  if (a.notes) item.notes = a.notes;
  if (a.queued) item.queued = true;
  if (a.handedOff) item.handedOffAt = new Date(now - a.handedOff * DAY).toISOString();
  if (a.locked) item.locked = ["status"];
}
for (const item of Object.values(store.db.items)) {
  const dates = item.posts.map((p) => store.message(p.key)?.date).filter(Boolean).sort();
  if (dates.length) { item.createdAt = dates[0]; item.updatedAt = dates[dates.length - 1]; }
}
touchSources(now - 2 * HOUR);
store.saveDb();

// Sync: the next group of made-up messages, then the desk's own triage.
let press = 0;
demo.on = true;
demo.fetch = async (log) => {
  const group = INCOMING[press++];
  if (!group) { log("Demo: nothing new on the forum, GitHub or GitLab. Restart the demo to see the new messages again."); return; }
  group.forEach((e, i) => {
    const m = toMessage(e, Date.now() + i * 1000);
    store.putMessage(m);
    log(`${context(projectById(m.project), projectById(m.project).sources.find((s) => s.id === m.source), {}, quiet, store).name}: 1 new message`);
  });
  store.saveMessages();
  touchSources(Date.now());
  store.saveDb();
  await new Promise((ok) => setTimeout(ok, 600)); // long enough to see the sync run
};

await import("../server.js");
console.log(`\nDemo: made-up projects and feedback. Open http://localhost:${port}. Sync plays back new messages; nothing reaches the network or Claude, and everything is deleted when you stop the demo (Ctrl+C).`);
