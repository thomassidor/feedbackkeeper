const TYPES = { bug: "Bug", change: "Change", feature: "New feature" };
// Each type has a shape as well as a colour, so it never relies on colour alone (docs/design.md).
const SHAPE = { bug: "◆", change: "●", feature: "▲" };
const STATUSES = { open: "Open", needs_info: "Needs info", planned: "Planned", done: "Done", upstream: "Upstream", wont_do: "Won't do" };
const CLOSED = new Set(["done", "wont_do"]);
const RANK = { open: 0, needs_info: 1, planned: 2, upstream: 3, done: 4, wont_do: 5 };
const TRANK = { bug: 0, change: 1, feature: 2 };
const SRC_LABEL = { discourse: "Forum", github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", appstore: "App Store", googleplay: "Google Play", discord: "Discord", pasted: "Pasted" };
// Posts and tickets from before version 3 name their source by id; these were the ids then.

let items = new Map(), cfg = {}, job = {}, pending = 0, projects = [], merged = {};
let projectFilter = "all";             // "all" or a project id: scopes the list, releases, queue and header
try { projectFilter = localStorage.getItem("fk.project") || "all"; } catch {}
let view = "overview";                // "overview" (the start page), "tickets", "releases" or "settings"
let sel = null, typeFilter = "all", tagFilter = "all", sourceFilter = "all", releaseFilter = "all";
let sortBy = "status";                 // "status", "asked" (most people first) or "new"; the desk remembers it
try { sortBy = localStorage.getItem("fk.sort") || "status"; } catch {}
const details = new Map();            // id -> item with original post text
let fresh = { created: new Set(), updated: new Set() };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

try { const v = localStorage.getItem("fk.showClosed") || localStorage.getItem("fd.showClosed"); if (v) $("#showClosed").checked = v === "1"; } catch {}

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600); }

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  const body = await res.json().catch(() => ({}));
  // Logged out (the desk restarted, or the session ran out): back to the login page, then here again.
  if (res.status === 401 && body.login) { location.href = `/login?next=${encodeURIComponent(location.pathname + location.hash)}`; throw new Error("Log in first."); }
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

/* ---------- helpers ---------- */
const projectById = (id) => projects.find((p) => p.id === id) || { id, name: id, tagLabel: "tags", sources: [] };
const projectOf = (it) => projectById(it.project);
const curProject = () => (projectFilter === "all" ? null : projectById(projectFilter));
// The overview and the settings page are about the whole desk: no project picker, every project counted.
const deskWide = () => view === "overview" || view === "settings";
// The project the header, the status and the queue are about: the picked one, or none on a desk-wide page.
const pickedProject = () => (deskWide() ? null : curProject());
const inProject = (it) => projectFilter === "all" || deskWide() || it.project === projectFilter;
const scoped = () => [...items.values()].filter(inProject);
const multi = () => projects.length > 1 && projectFilter === "all";
const kindOfPost = (p) => p.kind || "pasted";
// Where an image came from: a forum post, an issue, or attached here.
function imageFrom(im) {
  if (im.post) return `Post #${im.post}`;
  const kind = im.kind || (/(^|\/)github:/.test(im.postKey || "") ? "github" : im.postKey ? "discourse" : null);
  return kind ? SRC_LABEL[kind] : "Attached here";
}
// Tags; tickets without any use the parts of their area ("Clock · Settings").
function tagsOf(it) {
  if (Array.isArray(it.tags) && it.tags.length) return it.tags;
  return String(it.area || "").split(/\s*·\s*/).map((s) => s.replace(/\s*\(new [^)]*\)\s*$/i, "").trim()).filter(Boolean);
}
// The kinds of source a ticket's messages came from (discourse, github, gitlab, pasted).
function sourcesOf(it) {
  const s = new Set((it.posts || []).map(kindOfPost));
  if (!s.size) s.add(it.source?.kind || "pasted");
  return s;
}
function postLabel(p) {
  const kind = kindOfPost(p);
  if (p.ref) return p.ref;
  if (kind === "github" || kind === "gitlab") return `${kind === "github" ? "GH" : "GL"} ${p.pr ? "PR " : ""}#${p.n}${p.sub ? " · comment" : ""}`;
  if (kind === "pasted") return "pasted";
  return p.topic ? `#${p.n} · ${p.thread || "topic " + p.topic}` : `#${p.n}`;
}
// How many people asked for a ticket: everyone who reported it or said they want it too, plus 👍 on its issues.
const asked = (it) => (it.reporters || []).length + (it.votes || 0);
const ORDER = {
  status: (a, b) => (RANK[a.status] - RANK[b.status]) || (TRANK[a.type] - TRANK[b.type]) || (sortKey(a) - sortKey(b)),
  asked: (a, b) => (asked(b) - asked(a)) || ORDER.status(a, b),
  new: (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || (sortKey(b) - sortKey(a)),
};
function sortKey(it) { return it.firstPost ?? 9000 + Date.parse(it.createdAt || 0) / 1e12; }
// Newest first, comparing the numeric parts so 1.10.0 sorts above 1.9.2.
const cmpRelease = (a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
// Each project numbers its own releases, so a release is keyed by project and version: "myapp|1.2.0".
const relKey = (it) => (it.release ? `${it.project}|${it.release}` : "");
const relParts = (key) => { const i = key.indexOf("|"); return { project: key.slice(0, i), version: key.slice(i + 1) }; };
const relName = (key) => { const { project, version } = relParts(key); return multi() ? `${projectById(project).name} ${version}` : version; };
const projectOrder = (id) => { const i = projects.findIndex((p) => p.id === id); return i < 0 ? 99 : i; };
const releases = () => [...new Set(scoped().map(relKey).filter(Boolean))].sort((a, b) => {
  const x = relParts(a), y = relParts(b);
  return (projectOrder(x.project) - projectOrder(y.project)) || cmpRelease(x.version, y.version);
});
// The versions of one project, for the release picker on its tickets.
const projectReleases = (id) => [...new Set([...items.values()].filter((it) => it.project === id).map((it) => it.release).filter(Boolean))].sort(cmpRelease);
const relTagHtml = (it) => it.release ? `<button class="tag reltag${relKey(it) === releaseFilter ? " on" : ""}" data-r="${esc(relKey(it))}" title="Show all tickets in ${esc(projectOf(it).name)} ${esc(it.release)}">${esc(it.release)}</button>` : "";
const tagsHtml = (it) => relTagHtml(it) + tagsOf(it).map((w) => `<button class="tag${w === tagFilter ? " on" : ""}" data-w="${esc(w)}" title="Show all ${esc(w)} tickets">${esc(w)}</button>`).join("");

/* ---------- the brief for a coding agent ---------- */
// Where tickets go (Settings, "Coding agent"): Claude Code or Cursor open with a link; any other agent gets the
// brief copied or downloaded. And which agent triages, for "… suggests".
const hand = () => cfg?.handoff || { target: "claude", name: "Claude Code" };
// "none" on Settings → Coding agent: no queue, no hand-off marks, no Open; briefs can still be copied.
const handOff = () => hand().target === "none";
const canOpen = () => hand().target !== "other" && !handOff();
const handShort = () => (hand().target === "claude" ? "Claude" : hand().name);
// A task list of your own (config.json, "taskList"), or none: tickets can be sent to it.
const tasksTo = () => (handOff() ? null : cfg?.taskList);
const TASK_STATES = { queued: "queued", running: "running", waiting: "waiting for you", done: "done" };
const taskOf = (it) => (it.handoff ? `${it.handoff.name} · ${TASK_STATES[it.handoff.state] || it.handoff.state}` : "");
const triager = () => cfg?.agent || "Claude";
// Opened from another computer than the desk's, the agent can't read the desk's files: briefs link to the desk's
// copies instead, unless it has a password (the agent can't log in), and then only to the originals.
const remote = () => !/^(localhost|127(\.\d+){3}|\[::1\])$/i.test(location.hostname);
const deskCopies = () => !remote() ? "files" : cfg?.needsLogin ? null : "urls";
function imgLines(it) {
  return (it.images || []).map((im) => {
    const where = deskCopies() === "files" ? (im.path ? `\`${im.path}\`` : "") : deskCopies() === "urls" && im.local ? location.origin + im.local : "";
    const url = im.url ? ` (${im.url})` : "";
    const from = im.post ? ` — post #${im.post}` : im.assetFile ? " — attached here" : "";
    return `- ${im.caption || "Image"}${from}: ${where || im.url}${where ? url : ""}`;
  });
}
function handoffMd(it) {
  const L = [];
  L.push(`## [${TYPES[it.type] || it.type}] ${it.area ? it.area + ": " : ""}${it.title}`, "");
  const project = projectOf(it);
  L.push(`- **ID:** ${it.id} · **Project:** ${project.repoUrl ? `${project.name} ([repo](${project.repoUrl}))` : project.name}  `);
  L.push(`- **Type:** ${TYPES[it.type] || it.type} · **Status:** ${STATUSES[it.status] || it.status}${it.release ? " · **Release:** " + it.release : ""}${it.area ? " · **Area:** " + it.area : ""}  `);
  if (it.source) L.push(`- **Source:** ${it.source.url ? `[${it.source.name}](${it.source.url})` : it.source.name}  `);
  if (it.reporters?.length) L.push(`- **Reported by:** ${it.reporters.join(", ")}`);
  L.push("");
  if (it.notes?.trim()) L.push("### Notes from the developer (take these as the brief)", it.notes.trim(), "");
  L.push("### What users reported", it.summary || "—", "");
  if (it.threadStatus) L.push("### Status in the thread", it.threadStatus, "");
  if (it.task) L.push("### Suggested task", it.task, "");
  if (it.criteria?.length) { L.push("### Acceptance criteria"); it.criteria.forEach((c) => L.push(`- [ ] ${c}`)); L.push(""); }
  if (it.images?.length) {
    L.push("### Images", { files: "_Saved locally: open the files to look at them. URLs in brackets are the originals._",
      urls: "_Copies on the desk (fetch them, with curl say). URLs in brackets are the originals._" }[deskCopies()] || "_The originals' URLs._");
    L.push(...imgLines(it), "");
  }
  if (it.posts?.length) {
    L.push("### Messages (original text)");
    for (const p of it.posts) {
      L.push(`#### ${postLabel(p)} — ${p.author}${p.role === "developer" ? " (developer)" : ""}, ${p.date}${p.url ? ` · [link](${p.url})` : ""}`);
      if (p.gist) L.push(`_${p.gist}_`);
      if (p.original) {
        const text = p.original.length > 3000 ? p.original.slice(0, 3000) + " …" : p.original;
        L.push("", text.split("\n").map((l) => "> " + l).join("\n"));
      }
      L.push("");
    }
  }
  return L.join("\n");
}
function briefMd(list) {
  const ids = [...new Set(list.map((it) => it.project))];
  const one = ids.length === 1 ? projectById(ids[0]) : null;
  const head = [`# ${one ? one.name : "Multi-project"} feedback handoff`, "",
    `${list.length} ticket${list.length === 1 ? "" : "s"} from Feedbackkeeper, ${new Date().toISOString().slice(0, 10)}. ${one ? (one.repoUrl ? `Repo: ${one.repoUrl}` : "") : `Projects: ${ids.map((id) => `${projectById(id).name} (${projectById(id).repoUrl})`).join(", ")}. Each ticket names its project.`}`,
    "", "Work through the tickets in order. For each: read the notes and the original messages, look at the images, find the relevant code, make the change, and check it against the acceptance criteria. Ask me before changing anything outside a ticket's scope.", "", "---", ""];
  return head.join("\n") + list.map(handoffMd).join("\n---\n\n");
}
async function detailOf(id) {
  if (!details.has(id)) details.set(id, await api(`/api/items/${id}`));
  return details.get(id);
}

/* ---------- list ---------- */
function visible() {
  const q = $("#q").value.trim().toLowerCase();
  const showClosed = $("#showClosed").checked;
  return scoped().filter((it) => {
    if (!showClosed && CLOSED.has(it.status)) return false;
    if (typeFilter !== "all" && it.type !== typeFilter) return false;
    if (tagFilter !== "all" && !tagsOf(it).includes(tagFilter)) return false;
    if (sourceFilter !== "all" && !sourcesOf(it).has(sourceFilter)) return false;
    if (releaseFilter === "none" ? it.release : releaseFilter !== "all" && relKey(it) !== releaseFilter) return false;
    if (q && !`${it.id} ${it.title} ${it.area} ${it.release || ""} ${(it.reporters || []).join(" ")} ${it.summary} ${it.notes}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort(ORDER[sortBy] || ORDER.status);
}
function renderFilters() {
  const showClosed = $("#showClosed").checked;
  const base = scoped().filter((it) => showClosed || !CLOSED.has(it.status))
    .filter((it) => sourceFilter === "all" || sourcesOf(it).has(sourceFilter));
  const n = (t) => base.filter((it) => (t === "all" || it.type === t) && (tagFilter === "all" || tagsOf(it).includes(tagFilter))).length;
  $("#typeChips").innerHTML = ["all", "bug", "change", "feature"].map((t) =>
    `<button class="chip" data-t="${t}" aria-pressed="${typeFilter === t}">${t === "all" ? "All" : `<span class="shape s-${t}" aria-hidden="true">${SHAPE[t]}</span>${TYPES[t]}`} <span class="n">${n(t)}</span></button>`).join("");
  const wc = new Map();
  base.filter((it) => typeFilter === "all" || it.type === typeFilter).forEach((it) => tagsOf(it).forEach((w) => wc.set(w, (wc.get(w) || 0) + 1)));
  const allW = [...new Set(scoped().flatMap(tagsOf))].sort((a, b) => a.localeCompare(b));
  if (tagFilter !== "all" && !allW.includes(tagFilter)) tagFilter = "all";
  $("#tagSel").innerHTML = `<option value="all">All ${esc(curProject()?.tagLabel || "tags")}</option>` + allW.map((w) => `<option value="${esc(w)}">${esc(w)} (${wc.get(w) || 0})</option>`).join("");
  $("#tagSel").value = tagFilter;
  // The source filter lists the kinds of source this view's tickets came from.
  const kinds = [...new Set(scoped().flatMap((it) => [...sourcesOf(it)]))].sort((a, b) => Object.keys(SRC_LABEL).indexOf(a) - Object.keys(SRC_LABEL).indexOf(b));
  if (sourceFilter !== "all" && !kinds.includes(sourceFilter)) sourceFilter = "all";
  $("#sourceSel").innerHTML = `<option value="all">All sources</option>` + kinds.map((k) => `<option value="${k}">${k === "pasted" ? "Pasted / ideas" : SRC_LABEL[k]}</option>`).join("");
  $("#sourceSel").value = sourceFilter;
  const rel = releases();
  if (releaseFilter !== "all" && releaseFilter !== "none" && !rel.includes(releaseFilter)) releaseFilter = "all";
  const rc = (r) => base.filter((it) => (r === "none" ? !it.release : relKey(it) === r)).length;
  $("#releaseSel").innerHTML = `<option value="all">All releases</option><option value="none">No release (${rc("none")})</option>` +
    rel.map((r) => `<option value="${esc(r)}">${esc(relName(r))} (${rc(r)})</option>`).join("");
  $("#releaseSel").value = releaseFilter;
  $("#sortSel").value = sortBy;
  // On phones the dropdowns sit behind a Filters button; its badge says how many are set.
  const set = [tagFilter, sourceFilter, releaseFilter].filter((f) => f !== "all").length + (showClosed ? 1 : 0);
  $("#filtN").textContent = set; $("#filtN").hidden = !set;
}
// A desk without any tickets: what the sync is doing, or why it brought none.
function emptyReason() {
  if (job.running) return "Reading your feedback and sorting it. The tickets appear here when it's done; a long thread takes some minutes.";
  if (job.error) return `The sync stopped, and what it read is kept. ${esc(job.error)} Then press Sync again. <a href="#settings">Settings</a>`;
  if (job.result?.reports?.length) return `The sync worked, but there was nothing to make a ticket of. ${esc(job.result.reports.join(" "))}`;
  if (job.problems?.length) return `This couldn't be read: ${esc(job.problems.join("; "))} <a href="#settings">Settings</a>`;
  if (job.result && !pending) return "The sync worked, and found no feedback there yet. It can look again by itself: see Automatic sync in <a href=\"#settings\">Settings</a>.";
  return "";
}
function renderList() {
  renderFilters();
  const v = visible(), list = $("#list");
  if (!projects.length) {
    list.innerHTML = `<li class="empty welcome"><img src="/mark-quiet.svg" width="44" height="44" alt=""><b>Welcome to Feedbackkeeper.</b> Add a project and where its feedback comes from (a forum thread, GitHub or GitLab issues) to get started.<br><a class="btn primary" href="#settings">Set up a project</a></li>`;
    $("#detail").innerHTML = "";
    return;
  }
  if (!scoped().length && !items.size && emptyReason()) { list.innerHTML = `<li class="empty">${emptyReason()}</li>`; return; }
  if (!scoped().length) { list.innerHTML = `<li class="empty">No ${curProject() ? esc(curProject().name) + " " : ""}tickets yet. Press Sync to fetch new feedback.</li>`; return; }
  if (!v.length) { list.innerHTML = `<li class="empty">Nothing matches these filters.</li>`; return; }
  list.innerHTML = v.map((it) => `
    <li class="item t-${it.type}" role="option" data-id="${esc(it.id)}" aria-selected="${sel === it.id}" tabindex="0">
      <span class="stripe"></span>
      <div style="min-width:0">
        <div class="ttl">${esc(it.title)}</div>
        <div class="meta">
          <span class="pill s-${it.status}">${STATUSES[it.status] || it.status}</span>
          ${multi() ? `<span class="projtag">${esc(projectOf(it).name)}</span>` : ""}
          ${tagsHtml(it)}
          <span class="mono">${it.firstPost ? "#" + it.firstPost : (k => k ? SRC_LABEL[k] : it.posts?.[0]?.role === "developer" ? "idea" : "pasted")([it.source?.kind, ...sourcesOf(it)].find((k) => k && k !== "pasted" && sourcesOf(it).has(k)))}</span>
          ${fresh.created.has(it.id) ? `<span class="flag new">new</span>` : fresh.updated.has(it.id) ? `<span class="flag new">updated</span>` : ""}
          ${it.suggestion ? `<span class="flag sugg">◆ suggests ${esc(suggested(it))}</span>` : ""}
          ${asked(it) > 1 ? `<span class="flag" title="${asked(it)} people asked for this${it.votes ? `, ${it.votes} of them with a 👍` : ""}">${asked(it)} asked</span>` : ""}
          ${it.notes?.trim() ? `<span class="flag">✎ notes</span>` : ""}
          ${it.queued && !handOff() ? `<span class="flag">● queued</span>` : ""}
          ${it.handoff ? `<span class="flag" style="color:var(--ok)">↗ ${esc(taskOf(it))}</span>` : it.handedOffAt && !handOff() ? `<span class="flag" style="color:var(--ok)">↗ handed off</span>` : ""}
        </div>
      </div>
    </li>`).join("");
}
function renderProjects() {
  const s = $("#projectSel");
  s.hidden = projects.length < 2 || deskWide();
  s.innerHTML = (projects.length > 1 ? `<option value="all">All projects</option>` : "") +
    projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${[...items.values()].filter((it) => it.project === p.id && !CLOSED.has(it.status)).length})</option>`).join("");
  s.value = projectFilter;
  $("#pasteProject").innerHTML = projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
}
// "just now", "12 min ago", "3 h ago", "yesterday", or the date.
function ago(iso) {
  const t = Date.parse(iso || "");
  if (!t) return "";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  if (m < 48 * 60) return "yesterday";
  return new Date(t).toLocaleDateString([], { day: "numeric", month: "short" });
}
// One source in the status popover: its kind (its full name, linked) and how far it has been read.
function statusRow(s, all) {
  const twin = all.some((o) => o !== s && o.kind === s.kind);
  const label = `${SRC_LABEL[s.kind] || s.kind}${twin ? ` (${s.id})` : ""}`;
  const name = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name || label)}</a>` : esc(s.name || label);
  const where = !s.enabled ? "off" : s.upTo ? `read up to #${s.upTo}` : s.syncedAt ? `synced ${ago(s.syncedAt)}` : "not synced yet";
  return `<li><span class="srcbadge">${esc(label)}</span><span class="sname">${name}</span><span class="swhen">${esc(where)}</span></li>`;
}
function renderHeader() {
  renderProjects();
  const all = scoped();
  const open = all.filter((i) => !CLOSED.has(i.status)).length;
  const project = pickedProject();
  // The header says how things stand in a few words; the popover has each source and the schedule.
  const auto = job?.autoSync || cfg?.autoSync || {};
  const last = auto.lastAt || job?.finishedAt;
  $("#demoTag").hidden = !cfg?.demo;
  $("#sub").textContent = [`${open} open of ${all.length}`, job.running ? "syncing…" : last ? `synced ${ago(last)}` : "not synced yet"].join(" · ");
  if (!projects.length) $("#sub").textContent = "no projects yet";
  $("#sub").title = last ? `Last sync ${new Date(last).toLocaleString()}` : "";
  const shown = project ? [project] : projects;
  $("#statusPop").innerHTML = shown.map((p) => `
    ${shown.length > 1 ? `<h4>${esc(p.name)}</h4>` : ""}
    <ul>${p.sources.map((s) => statusRow(s, p.sources)).join("") || `<li class="muted">No sources yet. Add them in <a href="#settings">Settings</a>.</li>`}</ul>`).join("") +
    `<p class="muted">${last ? `Last sync ${esc(new Date(last).toLocaleString())}.` : "Not synced yet."} ${auto.nextAt ? `Next automatic sync ${esc(new Date(auto.nextAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}.` : `Automatic sync is off (<a href="#settings">Settings</a>).`}</p>`;
  const q = all.filter((i) => i.queued).length;
  $("#qn").textContent = q;
  $("#qlabel").textContent = `ticket${q === 1 ? "" : "s"} queued for ${hand().name}`;
  $("#openQueue").hidden = !canOpen();
  $("#openQueue").textContent = `Open queue in ${handShort()}`;
  $("#openQueue").title = `Start a new ${hand().name} session with all queued tickets as one brief`;
  $("#sendQueue").hidden = !tasksTo();
  $("#sendQueue").textContent = `Send queue to ${tasksTo()?.name || ""}`;
  $("#sendQueue").title = "Makes one task of all queued tickets";
  $("#sendQueue").classList.toggle("primary", !canOpen());
  $("#copyQueue").title = `Copy all queued tickets as one brief for ${hand().name}`;
  const nextAt = (job?.autoSync || cfg?.autoSync)?.nextAt;
  $("#syncBtn").title = `Fetch new feedback from every source, then triage it with ${triager()}${nextAt ? `. Next automatic sync: ${new Date(nextAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`;
  $("#queueBar").hidden = !q || handOff();
  const b = $("#syncBtn");
  // A new desk has nothing to sync, and nowhere to file feedback yet.
  b.hidden = $("#pasteBtn").hidden = !projects.length;
  b.disabled = !!job.running; b.classList.toggle("busy", !!job.running);
  b.textContent = job.running ? "Syncing…" : pending ? `Sync (${pending} waiting)` : "Sync";
  $("#pasteBtn").disabled = !!job.running;
}

/* ---------- detail ---------- */
let noteTimer = null, noteDirty = false;
async function renderDetail(force) {
  const d = $("#detail");
  const base = sel && items.get(sel);
  $("#main").classList.toggle("showing", !!base);
  if (!projects.length) { d.innerHTML = ""; return; }
  if (!base) { d.innerHTML = `<div class="blank">Pick a ticket to read the context${handOff() ? " and add your notes" : `, add your notes and copy a brief for ${esc(hand().name)}`}.</div>`; return; }
  const notesEl = d.querySelector("#notes");
  if (!force && notesEl && notesEl.dataset.id === base.id && (document.activeElement === notesEl || noteDirty)) return;
  let it;
  try { it = { ...(await detailOf(base.id)), ...base, posts: (await detailOf(base.id)).posts }; }
  catch (e) { d.innerHTML = `<div class="blank">Couldn't load this ticket: ${esc(e.message)}</div>`; return; }
  if (sel !== base.id) return;
  const scroll = d.scrollTop;
  d.innerHTML = `
    <div class="dhead">
      <button class="btn back" id="back">← All tickets</button>
      <div class="ctrls">
        <select class="sel t-${it.type}" id="typeSel" aria-label="Type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === it.type ? "selected" : ""}>${SHAPE[k]} ${v}</option>`).join("")}</select>
        <select class="sel" id="statusSel" aria-label="Status">${Object.entries(STATUSES).map(([k, v]) => `<option value="${k}" ${k === it.status ? "selected" : ""}>${v}</option>`).join("")}</select>
        <select class="sel relin" id="releasePick" aria-label="Release" title="The release this went into or goes into">
          <option value="">No release</option>
          ${projectReleases(it.project).map((r) => `<option value="${esc(r)}" ${r === it.release ? "selected" : ""}>${esc(r)}</option>`).join("")}
          <option value="__new">+ New release…</option>
        </select>
        <span class="mono" style="color:var(--faint)">${esc(it.id)}</span>
        <button class="linkbtn" id="mergeBtn" title="This ticket is a duplicate: move its messages, images, tags and notes into another ticket">Merge into…</button>
      </div>
      ${it.suggestion ? `<div class="suggest"><span>${esc(it.suggestion.by || triager())} suggests ${[it.suggestion.status && `<b>${esc(STATUSES[it.suggestion.status])}</b>`, it.suggestion.release && `release <b>${esc(it.suggestion.release)}</b>`].filter(Boolean).join(" and ")}${it.suggestion.reason ? ": " + esc(it.suggestion.reason) : ""}</span>
        <button class="btn" data-sugg="1">Accept</button><button class="linkbtn" data-sugg="0">Dismiss</button></div>` : ""}
      <h2>${esc(it.title)}</h2>
      <div class="tags">${tagsHtml(it)}</div>
      <div class="src"><b>${esc(projectOf(it).name)}</b> · ${it.source ? (it.source.url ? `<a href="${esc(it.source.url)}" target="_blank" rel="noopener">${esc(it.source.name)}</a>` : esc(it.source.name)) : ""} · from ${esc((it.reporters || []).join(", ") || "—")}${it.votes ? ` · ${it.votes} more with a 👍` : ""}</div>
    </div>

    <section class="blk"><h3>${handOff() ? "Your notes" : `Your notes for ${esc(hand().name)}`}</h3>
      <textarea class="notes" id="notes" data-id="${esc(it.id)}" placeholder="Decisions, constraints, the approach you want, what to leave alone…"></textarea>
      <div class="savehint" id="savehint">${it.handedOffAt && (it.handoff || !handOff()) ? "Handed off " + new Date(it.handedOffAt).toLocaleString() + (it.handoff ? `: ${esc(taskOf(it))}` : "") : ""}</div>
    </section>

    <section class="blk"><h3>What users reported</h3><p>${esc(it.summary)}</p></section>
    ${it.threadStatus ? `<section class="blk"><h3>Status in the thread</h3><p class="callout">${esc(it.threadStatus)}</p></section>` : ""}
    ${it.task || it.criteria?.length ? `<section class="blk"><h3>Suggested task</h3>${it.task ? `<p>${esc(it.task)}</p>` : ""}${it.criteria?.length ? `<ul class="crit">${it.criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}</section>` : ""}

    <section class="blk"><h3>Images · ${(it.images || []).length}</h3>
      <div class="imgs">
        ${(it.images || []).map((im) => `<a class="img" href="${esc(im.local || im.url)}" target="_blank" rel="noopener">
          <div class="thumb">${im.local ? `<img src="${esc(im.local)}" alt="${esc(im.caption)}" loading="lazy">` : `not downloaded · open ↗`}</div>
          <div class="cap"><span>${esc(im.caption || "Image")}</span><span>${esc(imageFrom(im))}</span></div></a>`).join("")}
        <label class="img attach" for="attachIn">+ Attach a screenshot<br><span style="font-size:11.5px">PNG, JPG or WebP</span><input id="attachIn" type="file" accept="image/*" hidden></label>
      </div>
    </section>

    <section class="blk" ${(it.posts || []).length ? "" : "hidden"}><h3>Messages</h3>
      <ul class="timeline">${(it.posts || []).map((p) => `
        <li class="${p.role === "developer" ? "dev" : ""}">
          <div class="who"><span class="srcbadge">${SRC_LABEL[kindOfPost(p)]}</span>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener" class="mono">${esc(postLabel(p))} ↗</a>` : `<span class="mono">${esc(postLabel(p))}</span>`} · <b>${esc(p.author)}</b>${p.role === "developer" ? " (you)" : ""} · ${esc(p.date)}
            <button class="linkbtn movebtn" data-move="${esc(p.key)}" title="This message is about another ticket: move it there">Move…</button></div>
          <div>${esc(p.gist)}</div>
          ${p.original ? `<details class="orig"><summary>Original text</summary><pre>${esc(p.original)}</pre></details>` : ""}
        </li>`).join("")}</ul>
    </section>

    <details class="prev"><summary>Preview the brief</summary><pre class="md" id="mdprev"></pre></details>

    <div class="actions">
      ${canOpen() ? `<button class="btn primary" id="openOne" title="Start a new ${esc(hand().name)} session${hand().target === "claude" && projectOf(it).repoPath ? " in " + esc(projectOf(it).repoPath) : ""} with this brief typed in">Open in ${esc(hand().name)}</button>` : ""}
      ${tasksTo() && !it.handoff ? `<button class="btn${canOpen() ? "" : " primary"}" id="sendOne" title="Makes a task of this ticket">Send to ${esc(tasksTo().name)}</button>` : ""}
      <button class="btn${canOpen() || handOff() || (tasksTo() && !it.handoff) ? "" : " primary"}" id="copyOne">${handOff() ? "Copy brief" : `Copy for ${esc(hand().name)}`}</button>
      <button class="btn" id="dlOne">Download .md</button>
      ${handOff() ? "" : `<button class="btn" id="queueOne">${it.queued ? "Remove from queue" : "Add to queue"}</button>
      <button class="btn" id="markOne">${it.handedOffAt ? "Clear handed off" : "Mark handed off"}</button>`}
    </div>`;
  const n = d.querySelector("#notes");
  n.value = noteDirty && notesEl?.dataset.id === it.id ? notesEl.value : it.notes || "";
  d.querySelector("#mdprev").textContent = handoffMd({ ...it, notes: n.value });
  d.scrollTop = force ? 0 : scroll;
}

/* ---------- releases view ---------- */
// What the agent suggests for a ticket whose status or release you set: "Done", "1.2.0" or "Done · 1.2.0".
const suggested = (it) => [STATUSES[it.suggestion.status], it.suggestion.release].filter(Boolean).join(" · ");
// Shipped or planned tickets the agent may fill in a release for: none set, not one you set or cleared, and not
// asked about already since the ticket last changed (lib/triage.js, the same rule).
const fillable = (it) => !it.release && !(it.locked || []).includes("release") && (it.status === "done" || it.status === "planned")
  && !(it.releaseChecked && it.releaseChecked >= it.updatedAt);
function fillBar() {
  const n = scoped().filter(fillable).length;
  if (!n) return "";
  return `<div class="suggest rvfill"><span>${n} shipped or planned ticket${n === 1 ? " has" : "s have"} no release. ${esc(triager())} can read ${n === 1 ? "its thread" : "their threads"} and fill in the versions named there.</span>
    <button class="btn" id="fillReleases" ${job.running ? "disabled" : ""}>Fill in releases</button></div>`;
}
const GROUPS = [["bug", "Bug fixes"], ["change", "Changes"], ["feature", "New features"]];
const ONE = { bug: "bug fix", change: "change", feature: "new feature" };
const relItems = (r) => [...items.values()].filter((it) => relKey(it) === r)
  .sort((a, b) => (TRANK[a.type] - TRANK[b.type]) || (RANK[a.status] - RANK[b.status]) || (sortKey(a) - sortKey(b)));
function releaseNotesMd(r) {
  const list = relItems(r), L = [`## ${relParts(r).version}`, ""];
  for (const [t, label] of GROUPS) {
    const g = list.filter((it) => it.type === t && it.status !== "wont_do");
    if (!g.length) continue;
    L.push(`### ${label}`, ...g.map((it) => `- ${tagsOf(it).length ? tagsOf(it).join(", ") + ": " : ""}${it.title}${it.status === "done" ? "" : ` _(${STATUSES[it.status] || it.status})_`}`), "");
  }
  return L.join("\n");
}
// A reply for the place the feedback came from, announcing what a release shipped: its done tickets grouped by
// kind, each with an @mention of the people who reported or asked for it there. Mentions only work where the
// author is a username: forums and issue trackers. Without such a place, the reply has no mentions.
const MENTIONS = ["discourse", "github", "gitlab", "forgejo"];
const REPLY_LABEL = { discourse: "forum", github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo" };
const shippedIn = (r) => relItems(r).filter((it) => it.status === "done");
const askers = (it, kind) => [...new Set((it.posts || []).filter((p) => p.role === "reporter" && p.kind === kind && p.author).map((p) => p.author))];
const replyKinds = (r) => MENTIONS.filter((k) => shippedIn(r).some((it) => askers(it, k).length));
function releaseReplyMd(r, kind) {
  const shipped = shippedIn(r), L = [`${relParts(r).version} is out. What's in it:`, ""];
  for (const [t, label] of GROUPS) {
    const g = shipped.filter((it) => it.type === t);
    if (!g.length) continue;
    L.push(`**${label}**`, ...g.map((it) => {
      const who = kind ? askers(it, kind) : [];
      return `- ${it.title}${who.length ? ` (${who.map((a) => "@" + a).join(", ")})` : ""}`;
    }), "");
  }
  L.push(shipped.some((it) => kind && askers(it, kind).length) ? "Thanks to everyone who reported these or asked for them." : "Thanks for the reports and ideas.");
  return L.join("\n");
}
function replyBtns(r) {
  if (!shippedIn(r).length) return "";
  const kinds = replyKinds(r);
  return (kinds.length ? kinds : [""]).map((k) => `<button class="linkbtn" data-relreply="${esc(r)}" data-kind="${k}"
    title="Copy a reply announcing what shipped${k ? `, mentioning who asked for each on ${esc(SRC_LABEL[k])}` : ""}">Copy ${k ? REPLY_LABEL[k] + " " : ""}reply</button>`).join("");
}
function rvRow(it) {
  return `<button class="rvrow t-${it.type}" data-open="${esc(it.id)}" title="Open this ticket">
    <span class="stripe"></span>
    <span class="rvttl">${esc(it.title)}</span>
    <span class="rvmeta"><span class="pill s-${it.status}">${STATUSES[it.status] || it.status}</span>${multi() ? `<span class="projtag">${esc(projectOf(it).name)}</span>` : ""}${tagsOf(it).map((w) => `<span class="wt">${esc(w)}</span>`).join("")}<span class="mono">${esc(it.id)}</span></span>
  </button>`;
}
function renderReleases() {
  const v = $("#releasesView"), rel = releases();
  const unplanned = scoped().filter((it) => !it.release && it.status === "planned")
    .sort((a, b) => (TRANK[a.type] - TRANK[b.type]) || (sortKey(a) - sortKey(b)));
  if (!rel.length && !unplanned.length) { v.innerHTML = fillBar() + `<div class="blank">No releases yet. Open a ticket and pick <b>+ New release…</b> next to its status to tag it.</div>`; return; }
  const cards = rel.map((r) => {
    const list = relItems(r);
    const left = list.filter((it) => !CLOSED.has(it.status)).length;
    const counts = GROUPS.map(([t, label]) => [t, label.toLowerCase(), list.filter((it) => it.type === t).length]).filter((x) => x[2]);
    return `<article class="rvcard">
      <header class="rvhead">
        <h2>${esc(relName(r))}</h2>
        <span class="pill ${left ? "s-planned" : "s-done"}">${left ? `${left} of ${list.length} to do` : "Shipped"}</span>
        <span class="rvcounts">${counts.map(([t, label, n]) => `<span class="c-${t}">${n} ${n === 1 ? ONE[t] : label}</span>`).join(" · ")}</span>
        <span class="rvbtns">
          <button class="linkbtn" data-relnotes="${esc(r)}" title="Copy the release notes as markdown">Copy notes</button>
          ${replyBtns(r)}
          <button class="linkbtn" data-relfilter="${esc(r)}" title="Show these tickets in the ticket list">Show in list</button>
        </span>
      </header>
      ${GROUPS.map(([t, label]) => { const g = list.filter((it) => it.type === t); return g.length ? `<h3>${label}</h3><div class="rvlist">${g.map(rvRow).join("")}</div>` : ""; }).join("")}
    </article>`;
  });
  if (unplanned.length) cards.push(`<article class="rvcard faded">
      <header class="rvhead"><h2>Planned, no release yet</h2><span class="rvcounts">${unplanned.length} ticket${unplanned.length === 1 ? "" : "s"}</span></header>
      <div class="rvlist">${unplanned.map(rvRow).join("")}</div>
    </article>`);
  v.innerHTML = fillBar() + `<p class="rvintro muted">${rel.length} release${rel.length === 1 ? "" : "s"}, newest first. Tag tickets from the release picker next to a ticket's status. ${esc(triager())} tags them too when a post of yours names the version.</p>` + cards.join("");
}
/* ---------- overview: the start page, projects with open tickets first ---------- */
const WEEK = 7 * 24 * 3600e3;
const isNew = (it) => Date.now() - Date.parse(it.createdAt || 0) < WEEK;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const KIND_N = { bug: ["bug", "bugs"], change: ["change", "changes"], feature: ["new feature", "new features"] };
// Opens one project's tickets (of one kind) or releases, with the other filters cleared.
async function goProject(id, to = "tickets", type) {
  await flushNotes();
  projectFilter = projects.length > 1 ? id : projectFilter;
  try { localStorage.setItem("fk.project", projectFilter); } catch {}
  typeFilter = type || "all"; tagFilter = "all"; sourceFilter = "all"; releaseFilter = "all"; sel = null;
  history.pushState(null, "", location.pathname + location.search + "#" + to);
  setView(); renderAll(true);
}
// How a project's sources stand, in a few words: "2 sources · synced 3 h ago".
function sourcesLine(p) {
  const on = p.sources.filter((s) => s.enabled);
  if (!p.sources.length) return `No sources yet · <a href="#settings">add one</a>`;
  const last = on.map((s) => Date.parse(s.syncedAt || "")).filter(Boolean).sort((a, b) => b - a)[0];
  const off = p.sources.length - on.length;
  return [plural(p.sources.length, "source"), off ? `${off} off` : "", !on.length ? "" : last ? `synced ${esc(ago(new Date(last).toISOString()))}` : "not synced yet"].filter(Boolean).join(" · ");
}
// The release to ship next (the oldest one with work left) and the last one shipped.
function releaseLine(p) {
  const mine = [...items.values()].filter((it) => it.project === p.id);
  const vers = [...new Set(mine.map((it) => it.release).filter(Boolean))].sort(cmpRelease);
  const of = (v) => mine.filter((it) => it.release === v);
  const left = (v) => of(v).filter((it) => !CLOSED.has(it.status)).length;
  const next = [...vers].reverse().find((v) => left(v));
  const shipped = vers.find((v) => !left(v) && of(v).some((it) => it.status === "done"));
  const planned = mine.filter((it) => !it.release && it.status === "planned").length;
  const parts = [
    next ? `Next <span class="mono">${esc(next)}</span>: ${left(next)} of ${of(next).length} to do` : "",
    shipped ? `last shipped <span class="mono">${esc(shipped)}</span>` : "",
    planned ? `${plural(planned, "planned ticket")} without a release` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ").replace(/^l/, "L") : "No releases yet";
}
// A count and its word. What is zero is left out, so a card says only what there is.
function ovStat(n, label, title, cls = "") {
  return n ? `<span class="ovstat ${cls}" title="${esc(title)}"><b>${n}</b> ${label}</span>` : "";
}
const ovName = (p) => `<a href="#tickets" data-ovproj="${esc(p.id)}" title="Show ${esc(p.name)}'s tickets">${esc(p.name)}</a>`;
// A project with open tickets.
function ovCard(p) {
  const mine = [...items.values()].filter((it) => it.project === p.id);
  const open = mine.filter((it) => !CLOSED.has(it.status));
  const kinds = GROUPS.map(([t]) => [t, open.filter((it) => it.type === t).length]).filter(([, n]) => n);
  const top = [...open].sort(ORDER.asked).slice(0, 3);
  const id = esc(p.id);
  return `<article class="ovcard">
    <header class="ovhead"><h2>${ovName(p)}</h2><span class="ovsrc">${sourcesLine(p)}</span></header>
    <div class="ovcounts"><div class="ovstats">
      ${ovStat(open.length, "open", `${open.length} open of ${plural(mine.length, "ticket")}`)}
      ${ovStat(mine.filter(isNew).length, "new this week", "Tickets made in the last 7 days", "hot")}
      ${ovStat(open.filter((it) => it.status === "needs_info").length, "needs info", "Waiting for an answer from someone who reported it")}
      ${ovStat(open.filter((it) => it.status === "planned").length, "planned", "Open tickets you plan to do")}
    </div>
    <div class="ovkinds" role="group" aria-label="Open tickets by kind">
      ${kinds.map(([t, n]) => `<button class="chip" data-ovproj="${id}" data-t="${t}" title="Show ${esc(p.name)}'s ${KIND_N[t][1]}"><span class="shape s-${t}" aria-hidden="true">${SHAPE[t]}</span>${plural(n, ...KIND_N[t])}</button>`).join("")}
    </div></div>
    <h3>Most asked for</h3>
    <div class="rvlist">${top.map((it) => `<button class="rvrow t-${it.type}" data-open="${esc(it.id)}" title="Open this ticket">
        <span class="stripe"></span><span class="rvttl">${esc(it.title)}</span>
        <span class="rvmeta"><span class="pill s-${it.status}">${STATUSES[it.status] || it.status}</span>${asked(it) > 1 ? `<span class="flag">${asked(it)} asked</span>` : ""}<span class="mono">${esc(it.id)}</span></span>
      </button>`).join("")}</div>
    <footer class="ovfoot"><span>${releaseLine(p)}</span>
      <span class="rvbtns"><a class="linkbtn" href="#releases" data-ovproj="${id}" data-ovview="releases">Releases</a><a class="linkbtn" href="#tickets" data-ovproj="${id}">All tickets</a></span></footer>
  </article>`;
}
// A project with nothing open: its name and a line under it.
function ovQuiet(p) {
  const mine = [...items.values()].filter((it) => it.project === p.id), fresh7 = mine.filter(isNew).length;
  const shipped = mine.filter((it) => it.release && it.status === "done").map((it) => it.release).sort(cmpRelease)[0];
  const parts = mine.length ? [
    fresh7 ? `<span class="ovstat hot" title="Tickets made in the last 7 days"><b>${fresh7}</b> new this week</span>` : "",
    shipped ? `last shipped <a class="mono" href="#releases" data-ovproj="${esc(p.id)}" data-ovview="releases" title="Show ${esc(p.name)}'s releases">${esc(shipped)}</a>` : `${mine.length} closed`,
  ] : p.sources.length ? ["No tickets yet"] : [];
  return `<li><h3>${ovName(p)}</h3><p>${[...parts, sourcesLine(p)].filter(Boolean).join(" · ").replace(/^l/, "L")}</p></li>`;
}
function renderOverview() {
  const v = $("#overviewView");
  if (!projects.length) {
    v.innerHTML = `<div class="blank welcome"><img src="/mark-quiet.svg" width="44" height="44" alt=""><b>Welcome to Feedbackkeeper.</b> Add a project and where its feedback comes from (a forum thread, GitHub or GitLab issues) to get started.<br><a class="btn primary" href="#settings">Set up a project</a></div>`;
    return;
  }
  const all = [...items.values()], open = all.filter((it) => !CLOSED.has(it.status)), fresh7 = all.filter(isNew).length;
  // Projects with something to do first, each a card; the others together in a list. Both in the order of Settings.
  const busy = projects.filter((p) => open.some((it) => it.project === p.id)), quiet = projects.filter((p) => !busy.includes(p));
  const where = projects.length < 2 ? "" : quiet.length && busy.length ? ` in ${busy.length} of ${projects.length} projects` : ` across ${projects.length} projects`;
  v.innerHTML = `<p class="rvintro muted">${all.length ? `${open.length ? plural(open.length, "open ticket") : "No open tickets"}${where}, ${fresh7} new in the last 7 days.` : `No tickets yet. ${projects.some((p) => p.sources.length) ? "Sync to fetch your feedback, or add some by hand." : `Add where your feedback comes from in <a href="#settings">Settings</a>.`}`}</p>
    ${busy.length ? `<div class="ovgrid">${busy.map(ovCard).join("")}</div>` : ""}
    ${quiet.length ? `<section class="ovquiet" aria-labelledby="ovQuietT"><h2 id="ovQuietT">Nothing open</h2><ul>${quiet.map(ovQuiet).join("")}</ul></section>` : ""}`;
}

function setView() {
  const was = view;
  // A ticket's link (#t=tw-012, as in webhook messages): open it, then tidy the address.
  const t = /^#t=(.+)$/.exec(location.hash);
  if (t) {
    const raw = decodeURIComponent(t[1]), id = merged[raw] || raw;   // a merged ticket's link opens the one it went into
    history.replaceState(null, "", location.pathname + location.search + "#tickets");
    if (items.has(id)) { if (projects.length > 1) projectFilter = "all"; sel = id; renderAll(true); }
  }
  view = { "#tickets": "tickets", "#releases": "releases", "#settings": "settings" }[location.hash] || "overview";
  $("#main").hidden = view !== "tickets";
  $("#overviewView").hidden = view !== "overview";
  $("#releasesView").hidden = view !== "releases";
  $("#settingsView").hidden = view !== "settings";
  for (const [id, v] of [["#viewOverview", "overview"], ["#viewTickets", "tickets"], ["#viewReleases", "releases"], ["#viewSettings", "settings"]]) {
    if (view === v) $(id).setAttribute("aria-current", "page"); else $(id).removeAttribute("aria-current");
  }
  if (view === "releases") renderReleases();
  if (view === "overview") renderOverview();
  // The header counts every project on the overview and the picked one elsewhere.
  if (was !== view && load.done) { renderHeader(); if (view === "tickets") renderList(); }
  // The settings page keeps what you're typing: it's only drawn when you open it (settings.js redraws it after a save).
  if (view === "settings" && was !== "settings") renderSettings();
}
window.addEventListener("hashchange", async () => { await flushNotes(); setView(); });
function showTickets() { if (location.hash !== "#tickets") history.pushState(null, "", location.pathname + location.search + "#tickets"); setView(); }

/* ---------- writes ---------- */
async function patch(id, data) {
  const updated = await api(`/api/items/${id}`, { method: "PATCH", body: JSON.stringify(data) });
  items.set(id, updated);
  if (details.has(id)) details.set(id, { ...details.get(id), ...updated, posts: details.get(id).posts });
  return updated;
}
function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// navigator.clipboard only exists in secure contexts (https or localhost); the desk is served over plain
// http from the NAS, so fall back to the older execCommand copy, which still works there.
function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(ta);
  ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}
async function copy(text, done = handOff() ? "Copied." : `Copied. Paste it into ${hand().name}.`) {
  let ok = false;
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = false; }
  }
  if (!ok) ok = legacyCopy(text);
  if (ok) toast(done);
  else { download("brief.md", text); toast("Clipboard blocked, so it was downloaded instead."); }
}
// Starts a new session in Claude Code (the desktop app's Code tab) or Cursor, with the brief typed in, ready to send.
async function openInAgent(name, text, project) {
  const r = await api("/api/handoff", { method: "POST", body: JSON.stringify({ name, markdown: text, project, ...(remote() ? { origin: location.origin } : {}) }) });
  if (!r.url) { await copy(text); return; }
  // Copied before the link opens, so a blocked clipboard's download and message aren't lost.
  if (r.paste) await copy(text, `Opening ${hand().name}. The brief is long and on your clipboard: paste it in, then send it.`);
  location.href = r.url;
  if (!r.paste) toast(r.inline ? `Opening ${hand().name}. Check the brief, then send it.`
    : `Opening ${hand().name}. The brief is long, so it's asked to read it from ${r.brief ? "the desk" : "data/briefs/"}.`);
}
async function flushNotes() {
  const n = $("#notes"); if (!n || !noteDirty) return;
  const id = n.dataset.id, val = n.value; noteDirty = false; clearTimeout(noteTimer);
  if ((items.get(id)?.notes || "") === val) return;
  $("#savehint").textContent = "Saving…";
  try { await patch(id, { notes: val }); if ($("#notes")?.dataset.id === id) $("#savehint").textContent = "Saved"; }
  catch (e) { toast("Couldn't save notes: " + e.message); }
}
// Sends tickets to your own task list, as one task. The desk marks them when it took them.
async function sendTo(ids, button) {
  button.disabled = true;
  try {
    const r = await api("/api/tasks", { method: "POST", body: JSON.stringify({ ids }) });
    toast(r.message);
  } finally { button.disabled = false; }
  ids.forEach((id) => details.delete(id));
  await load();
}
const queued = () => scoped().filter((i) => i.queued).sort((a, b) => (TRANK[a.type] - TRANK[b.type]) || (sortKey(a) - sortKey(b)));
async function queuedDetails() { const out = []; for (const q of queued()) out.push({ ...(await detailOf(q.id)), ...q, posts: (await detailOf(q.id)).posts }); return out; }

document.addEventListener("click", async (e) => {
  const ov = e.target.closest("[data-ovproj]");
  if (ov) { e.preventDefault(); await goProject(ov.dataset.ovproj, ov.dataset.ovview || "tickets", ov.dataset.t); return; }
  const open = e.target.closest("[data-open]");
  if (open) {
    sel = open.dataset.open;
    // From the overview, a ticket opens among its own project's tickets.
    const t = items.get(sel);
    if (view === "overview" && t && projects.length > 1 && projectFilter !== t.project) {
      projectFilter = t.project; tagFilter = "all"; releaseFilter = "all"; sourceFilter = "all"; typeFilter = "all";
      try { localStorage.setItem("fk.project", projectFilter); } catch {}
    }
    showTickets(); renderList(); renderDetail(true); return;
  }
  const rf = e.target.closest("[data-relfilter]");
  if (rf) { releaseFilter = rf.dataset.relfilter; tagFilter = "all"; $("#showClosed").checked = true; sel = null; showTickets(); renderList(); renderDetail(); return; }
  const rn = e.target.closest("[data-relnotes]"); if (rn) { await copy(releaseNotesMd(rn.dataset.relnotes), "Release notes copied."); return; }
  const rr = e.target.closest("[data-relreply]"); if (rr) { await copy(releaseReplyMd(rr.dataset.relreply, rr.dataset.kind), "Reply copied. Paste it into the thread."); return; }
  const chip = e.target.closest(".chip"); if (chip) { typeFilter = chip.dataset.t; renderList(); return; }
  const rtag = e.target.closest(".reltag"); if (rtag) { e.stopPropagation(); releaseFilter = releaseFilter === rtag.dataset.r ? "all" : rtag.dataset.r; renderList(); if (sel) renderDetail(); return; }
  const tag = e.target.closest(".tag"); if (tag) { e.stopPropagation(); tagFilter = tagFilter === tag.dataset.w ? "all" : tag.dataset.w; renderList(); if (sel) renderDetail(); return; }
  const li = e.target.closest(".item"); if (li) { await flushNotes(); sel = li.dataset.id; renderList(); renderDetail(true); return; }
  const b = e.target.closest("button"); if (!b) return;
  const it = sel && items.get(sel);
  if (b.dataset.move && it) { openPick(it, b.dataset.move); return; }
  if (b.dataset.sugg && it) {
    const updated = await api(`/api/items/${it.id}/suggestion`, { method: "POST", body: JSON.stringify({ accept: b.dataset.sugg === "1" }) });
    items.set(it.id, updated); details.delete(it.id); renderList(); renderDetail(true); renderHeader(); return;
  }
  try {
    switch (b.id) {
      case "back": await flushNotes(); sel = null; renderList(); renderDetail(); break;
      case "openOne": await flushNotes(); await openInAgent(`${it.id}-${it.type}`, handoffMd({ ...(await detailOf(it.id)), ...items.get(it.id), posts: (await detailOf(it.id)).posts }), it.project); break;
      case "openQueue": {
        // One session works in one repo, so the queue has to be a single project's.
        const ids = [...new Set(queued().map((it) => it.project))];
        if (ids.length > 1) { toast(`The queue has tickets from ${ids.map((id) => projectById(id).name).join(" and ")}. Pick one project at the top, then open its queue.`); break; }
        await flushNotes(); await openInAgent(`${ids[0]}-handoff-${new Date().toISOString().slice(0, 10)}`, briefMd(await queuedDetails()), ids[0]); break;
      }
      case "sendOne": await flushNotes(); await sendTo([it.id], b); break;
      case "sendQueue": {
        const list = queued(), ids = [...new Set(list.map((q) => q.project))];
        if (ids.length > 1) { toast(`The queue has tickets from ${ids.map((id) => projectById(id).name).join(" and ")}. Pick one project at the top, then send its queue.`); break; }
        await flushNotes(); await sendTo(list.map((q) => q.id), b); break;
      }
      case "copyOne": await flushNotes(); await copy(handoffMd({ ...(await detailOf(it.id)), ...items.get(it.id), posts: (await detailOf(it.id)).posts })); break;
      case "dlOne": await flushNotes(); download(`${it.id}-${it.type}.md`, handoffMd({ ...(await detailOf(it.id)), ...items.get(it.id), posts: (await detailOf(it.id)).posts })); break;
      case "queueOne": await patch(it.id, { queued: !it.queued }); toast(it.queued ? "Removed from queue" : "Added to handoff queue"); renderAll(); break;
      case "markOne": await patch(it.id, { handedOffAt: it.handedOffAt ? null : new Date().toISOString() }); renderAll(); break;
      case "copyQueue": await flushNotes(); await copy(briefMd(await queuedDetails())); break;
      case "dlQueue": await flushNotes(); download(`${pickedProject()?.id || "feedback"}-handoff-${new Date().toISOString().slice(0, 10)}.md`, briefMd(await queuedDetails())); break;
      case "doneQueue": { const r = await api("/api/queue/handoff", { method: "POST", body: JSON.stringify({ project: pickedProject()?.id }) }); await load(); toast(`Marked ${r.changed} ticket(s) handed off`); break; }
      case "clearQueue": { const r = await api("/api/queue/clear", { method: "POST", body: JSON.stringify({ project: pickedProject()?.id }) }); await load(); toast(`Cleared ${r.changed} ticket(s) from the queue`); break; }
      case "syncBtn": await api("/api/sync", { method: "POST", body: "{}" }); openPanel(); poll(); break;
      case "fillReleases":
        await api("/api/releases/fill", { method: "POST", body: JSON.stringify(projectFilter === "all" ? {} : { project: projectFilter }) });
        openPanel(); poll(); break;
      case "filtBtn": { const open = $(".filters").classList.toggle("open"); b.setAttribute("aria-expanded", open); break; }
      case "syncClose": $("#syncPanel").hidden = true; break;
      case "mergeBtn": if (it) openPick(it, null); break;
      case "pasteBtn": if (curProject()) $("#pasteProject").value = curProject().id; $("#pasteDlg").showModal(); $("#pasteText").focus(); break;
    }
  } catch (err) { toast(err.message); }
});
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.classList?.contains("item")) { e.preventDefault(); e.target.click(); }
  if (e.key === "Escape" && e.target.id === "releaseIn") { e.target.value = ""; renderDetail(true); }
});
document.addEventListener("change", async (e) => {
  const it = sel && items.get(sel);
  try {
    if (e.target.id === "projectSel") {
      await flushNotes();
      projectFilter = e.target.value; tagFilter = "all"; releaseFilter = "all";
      try { localStorage.setItem("fk.project", projectFilter); } catch {}
      if (sel && !inProject(items.get(sel) || {})) sel = null;
      renderAll(true); return;
    }
    if (e.target.id === "showClosed") { try { localStorage.setItem("fk.showClosed", e.target.checked ? "1" : "0"); } catch {} renderList(); }
    if (e.target.id === "tagSel") { tagFilter = e.target.value; renderList(); if (sel) renderDetail(); }
    if (e.target.id === "sourceSel") { sourceFilter = e.target.value; renderList(); }
    if (e.target.id === "releaseSel") { releaseFilter = e.target.value; renderList(); }
    if (e.target.id === "sortSel") { sortBy = e.target.value; try { localStorage.setItem("fk.sort", sortBy); } catch {} renderList(); }
    if (e.target.id === "releasePick" && it && e.target.value === "__new") {
      // Swap the dropdown for a text box to name the new release; Enter saves, Escape cancels.
      const input = Object.assign(document.createElement("input"), { id: "releaseIn", className: "sel relin", placeholder: "e.g. 1.2.0" });
      input.setAttribute("aria-label", "New release");
      e.target.replaceWith(input); input.focus();
    } else if ((e.target.id === "releasePick" || (e.target.id === "releaseIn" && e.target.value.trim())) && it && e.target.value.trim() !== (it.release || "")) {
      await patch(it.id, { release: e.target.value }); renderAll(true);
      toast(items.get(it.id).release ? `Tagged ${items.get(it.id).release}` : "Release cleared");
    }
    if (e.target.id === "typeSel" && it) { await patch(it.id, { type: e.target.value }); renderAll(true); }
    if (e.target.id === "statusSel" && it) { await patch(it.id, { status: e.target.value }); renderAll(true); }
    if (e.target.id === "attachIn" && it && e.target.files[0]) {
      const f = e.target.files[0]; toast("Uploading…");
      const res = await fetch(`/api/items/${it.id}/images?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
      if (!res.ok) throw new Error((await res.json()).error);
      items.set(it.id, await res.json()); details.delete(it.id); renderDetail(true); toast("Screenshot attached");
    }
  } catch (err) { toast(err.message); }
});
// The status popover closes when you click or tap anywhere else.
document.addEventListener("click", (e) => { const st = $("#status"); if (st.open && !st.contains(e.target)) st.open = false; });
document.addEventListener("input", (e) => {
  if (e.target.id === "q") renderList();
  if (e.target.id === "notes") {
    noteDirty = true; $("#savehint").textContent = "Editing…";
    const base = items.get(e.target.dataset.id), det = details.get(e.target.dataset.id);
    if (base) $("#mdprev").textContent = handoffMd({ ...det, ...base, posts: det?.posts || base.posts, notes: e.target.value });
    clearTimeout(noteTimer); noteTimer = setTimeout(flushNotes, 900);
  }
});
document.addEventListener("focusout", (e) => {
  if (e.target.id === "notes") flushNotes().then(() => renderList());
  // Leaving the new-release box empty puts the dropdown back.
  if (e.target.id === "releaseIn" && !e.target.value.trim()) setTimeout(() => renderDetail(true));
});

$("#pasteForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "ok") return;
  e.preventDefault();
  try {
    await api("/api/paste", { method: "POST", body: JSON.stringify({ project: $("#pasteProject").value, text: $("#pasteText").value, author: $("#pasteAuthor").value, kind: $("#pasteKind").value }) });
    $("#pasteDlg").close(); $("#pasteText").value = ""; $("#pasteAuthor").value = "";
    openPanel(); poll();
  } catch (err) { toast(err.message); }
});

/* ---------- merge and move ---------- */
// One dialog for both: merging the open ticket into another, or moving one of its messages (key) to another.
// The other ticket is picked from the same project's tickets, by number or title.
let picking = null;
function openPick(it, key) {
  picking = { id: it.id, key };
  const others = [...items.values()].filter((o) => o.project === it.project && o.id !== it.id).sort(ORDER.status);
  $("#pickList").innerHTML = others.map((o) => `<option value="${esc(o.id)} · ${esc(o.title)}"></option>`).join("");
  $("#pickTitle").textContent = key ? "Move a message to another ticket" : `Merge ${it.id} into another ticket`;
  $("#pickHelp").textContent = key
    ? `The message and its images leave ${it.id}${(it.posts || []).length === 1 ? `, its only message, so ${it.id} is removed` : ""}.`
    : `Its messages, images, tags and notes go into the ticket you pick, and ${it.id} is removed. The other ticket keeps its own type, status and release.`;
  $("#pickGo").textContent = key ? "Move" : "Merge";
  $("#pickIn").value = "";
  $("#pickDlg").showModal(); $("#pickIn").focus();
}
$("#pickForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "ok" || !picking) return;
  e.preventDefault();
  const target = $("#pickIn").value.trim().split(/\s/)[0];
  const to = items.get(target);
  if (!to) { toast(`Pick a ticket from the list (no ticket "${target}").`); return; }
  try {
    const { id, key } = picking;
    if (key) {
      const r = await api(`/api/items/${id}/move`, { method: "POST", body: JSON.stringify({ key, to: to.id }) });
      if (r.from) items.set(id, r.from); else { items.delete(id); merged[id] = to.id; sel = to.id; }
      items.set(to.id, r.to);
      toast(r.from ? `Moved to ${to.id}.` : `Moved to ${to.id}; ${id} had no other message and was removed.`);
    } else {
      const r = await api(`/api/items/${id}/merge`, { method: "POST", body: JSON.stringify({ into: to.id }) });
      items.delete(id); merged[id] = to.id; items.set(to.id, r.to); sel = to.id;
      toast(`Merged ${id} into ${to.id}.`);
    }
    details.delete(id); details.delete(to.id);
    $("#pickDlg").close(); picking = null;
    renderAll(true);
  } catch (err) { toast(err.message); }
});

/* ---------- sync panel ---------- */
function openPanel() { $("#syncPanel").hidden = false; }
function renderJob() {
  $("#syncLog").textContent = (job.log || []).map((l) => `${new Date(l.t).toLocaleTimeString()}  ${l.line}`).join("\n");
  $("#syncLog").scrollTop = 1e9;
  $("#syncState").textContent = job.running ? "running…" : job.error ? "stopped with an error" : job.finishedAt ? "finished " + new Date(job.finishedAt).toLocaleTimeString() : "";
}
let polling = false;
async function poll() {
  if (polling) return; polling = true;
  try {
    for (;;) {
      job = await api("/api/sync"); renderJob(); renderHeader();
      if (!items.size && view === "tickets") renderList();
      if (!job.running) break;
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (job.result) fresh = { created: new Set(job.result.created || []), updated: new Set(job.result.updated || []) };
    details.clear();
    await load();
    if (job.result && !job.error) toast(job.result.filled !== undefined ? `Releases filled in: ${job.result.filled}`
      : `Sync done: ${job.result.created?.length || 0} new, ${job.result.updated?.length || 0} updated`);
  } finally { polling = false; }
}

/* ---------- boot ---------- */
function renderAll(force) { renderHeader(); renderList(); renderDetail(force); if (view === "releases") renderReleases(); if (view === "overview") renderOverview(); }
async function load() {
  const s = await api("/api/state");
  items = new Map(s.items.map((i) => [i.id, i])); cfg = s.config; job = s.job; pending = s.pending; projects = s.projects; merged = s.merged || {};
  // A new desk has nothing to show yet: start on the settings page, where the first project is set up.
  if (!projects.length && !location.hash && !load.done) history.replaceState(null, "", "#settings");
  load.done = true;
  if (projects.length < 2) projectFilter = projects[0]?.id || "all";
  else if (projectFilter !== "all" && !projects.some((p) => p.id === projectFilter)) projectFilter = "all";
  if (sel && !items.has(sel)) sel = null;
  setView();
  renderAll();
  if (job.running) { openPanel(); renderJob(); poll(); }
}
// A sync the desk started on its own (Settings → Automatic sync): pick up its tickets when it's done.
setInterval(async () => {
  if (polling || document.hidden || !load.done) return;
  try {
    const j = await api("/api/sync");
    if (j.running || (j.finishedAt && j.finishedAt !== job?.finishedAt)) poll();
    else { job = j; renderHeader(); }
  } catch {}
}, 60_000);
// Not before settings.js is there too: a new desk opens on its page.
document.addEventListener("DOMContentLoaded", () => load().catch((e) => {
  $("#list").innerHTML = `<li class="empty">Couldn't reach the local server: ${esc(e.message)}</li>`;
}));
