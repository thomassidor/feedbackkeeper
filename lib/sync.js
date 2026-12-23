// One sync run: fetch every project's sources -> triage untriaged messages with the chosen agent -> download images.
import { PROJECTS, enabledSources, projectById } from "./settings.js";
import { store } from "./store.js";
import { context, kindOf, SOURCE_TYPES } from "./sources/index.js";
import { fetchImages } from "./images.js";
import { fillReleases, triage } from "./triage.js";
import { demo } from "./demo.js";
import { afterSync } from "./notify.js";

export const job = { running: false, auto: false, log: [], startedAt: null, finishedAt: null, error: null, result: null, problems: [] };

function logger(echo) {
  return (line) => {
    const entry = { t: new Date().toISOString(), line };
    job.log.push(entry);
    if (job.log.length > 500) job.log.shift();
    if (echo) console.log(line);
  };
}

function pending() {
  return Object.values(store.messages)
    .filter((m) => !m.triaged && projectById(m.project))   // a disabled project's messages wait until it's enabled again
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.n - b.n))
    .map((m) => m.key);
}

// skip: kinds of source not to fetch this time ("discourse", "github", "gitlab"), from sync.js's --no-* flags.
// auto: started by the schedule (lib/schedule.js), which decides whether webhooks hear about it.
async function run({ skip = [], images = true, onlyKeys = null, echo = false, auto = false } = {}) {
  if (job.running) throw new Error("A sync is already running.");
  Object.assign(job, { running: true, auto, log: [], startedAt: new Date().toISOString(), finishedAt: null, error: null, result: null, problems: [] });
  const log = logger(echo);
  try {
    if (!onlyKeys && demo.on) await demo.fetch(log);
    else if (!onlyKeys) {
      if (!PROJECTS.length) log("No projects yet. Add one in the desk, on the Settings page.");
      for (const project of PROJECTS) {
        for (const source of enabledSources(project)) {
          if (skip.includes(kindOf(source.type))) continue;
          const ctx = context(project, source, store.sourceState(project.id, source), log, store);
          try { await SOURCE_TYPES[source.type].fetch(ctx); }
          catch (e) { log(`${ctx.name}: failed — ${e.message}`); job.problems.push(`${project.name}, ${ctx.name}: ${e.message}`); }
          store.saveDb();
        }
      }
    }
    const keys = onlyKeys || pending();
    if (!keys.length) {
      log("Nothing new to triage.");
      job.result = { created: [], updated: [], suggestions: [] };
    } else {
      log(`${keys.length} new message(s) to triage.`);
      const t = await triage(keys, log);
      // A forum topic remembers the last post that has been triaged, to show how far the desk has read.
      const now = new Date().toISOString();
      for (const project of PROJECTS) {
        for (const source of enabledSources(project).filter((s) => s.type === "discourse-topic")) {
          const ns = keys.map((k) => store.message(k)).filter((m) => m?.project === project.id && m.source === source.id && m.triaged).map((m) => m.n);
          if (!ns.length) continue;
          const st = store.sourceState(project.id, source);
          st.lastPostNumber = Math.max(st.lastPostNumber || 0, ...ns);
          st.lastImportedAt = now;
        }
      }
      store.saveDb();
      job.result = { created: t.created, updated: [...t.updated], suggestions: t.suggestions, cost: t.cost, reports: t.reports };
      log(`Done: ${t.created.length} new ticket(s), ${t.updated.size} updated${t.suggestions.length ? `, ${t.suggestions.length} status suggestion(s)` : ""}.${demo.on || t.agent !== "claude" ? "" : ` Claude Code usage: about $${t.cost.toFixed(2)} at API prices (an estimate; with a Claude subscription it counts toward your plan's limits, not a charge).`}`);
    }
  } catch (e) {
    job.error = e.message;
    log(`Stopped: ${e.message}`);
  }
  // Images last: the agent doesn't need them, and a slow download shouldn't hold up triage.
  try { if (images && !demo.on) await fetchImages(onlyKeys || [], log); } catch (e) { log(`Images: failed — ${e.message}`); }
  finally {
    job.finishedAt = new Date().toISOString();
    // Pasted feedback is triaged on its own; it isn't a sync of the sources, so it doesn't move the schedule.
    try {
      if (!onlyKeys) { store.db.lastSyncAt = job.finishedAt; store.saveDb(); await afterSync(job, { auto, log }); }
    } catch (e) { log(`Webhooks: failed — ${e.message}`); }
    finally { job.running = false; }
  }
  return job;
}

// Filling in releases (the Releases page's button): runs as a job like a sync, so the two never overlap and the
// desk shows its log, but it fetches nothing and tells no webhook.
export async function startFill(projects) {
  if (job.running) throw new Error("A sync is already running.");
  Object.assign(job, { running: true, auto: false, log: [], startedAt: new Date().toISOString(), finishedAt: null, error: null, result: null, problems: [] });
  const log = logger(false);
  try {
    const r = await fillReleases(projects, log);
    job.result = { created: [], updated: r.filled.map((f) => f.split(" ")[0]), suggestions: [], filled: r.filled.length, cost: r.cost };
    log(`Done: ${r.filled.length} of ${r.asked} ticket(s) tagged with a release${r.filled.length ? ` (${r.filled.join(", ")})` : ""}. The rest name no version.`);
  } catch (e) {
    job.error = e.message;
    log(`Stopped: ${e.message}`);
  } finally {
    job.finishedAt = new Date().toISOString();
    job.running = false;
  }
  return job;
}

export function startSync(opts) { const p = run(opts); p.catch(() => {}); return p; }

// Pasted feedback or your own idea for one project: stored as a message, then triaged on its own.
export function addPasted({ project: projectId, text, author, kind }) {
  const project = projectById(projectId);
  if (!project) throw new Error(`Unknown project "${projectId}".`);
  const now = new Date().toISOString();
  const own = kind === "idea";
  const key = `${project.keyPrefix}pasted:${Date.now()}`;
  store.putMessage({
    key, project: project.id, source: "pasted", kind: "pasted", n: 0, sub: 0,
    author: own ? (project.sources.find((s) => s.developer)?.developer || "Developer") : (author || "User (pasted)"),
    role: own ? "developer" : "reporter",
    date: now, url: "", rawUrl: "", replyTo: null, replyToKey: null, text, images: [], triaged: false,
  });
  store.saveMessages();
  return startSync({ onlyKeys: [key] });
}

export function pendingCount() { return pending().length; }
