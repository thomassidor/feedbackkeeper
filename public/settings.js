/* The settings page (#settings): projects and their sources, triage, the coding agent, tokens, and where this desk keeps its files.
   Uses app.js's helpers ($, esc, api, toast, load, SRC_LABEL). Edits go into a draft until Save. */

let S = null;          // GET /api/settings
let draft = null;      // the project being edited: a copy, with isNew for one that isn't saved yet
let draftStart = "";   // the draft as it was opened, to tell whether leaving it loses changes
let found = null;      // a checked source, waiting for "Add source"
let checking = false;
let checks = null;     // GET /api/agents: which agents are installed and signed in
let setupAgent = null; // the one picked on a new desk's setup page

// A desk without a project shows the setup page: the agent, the first project, and the rest folded away.
const settingUp = () => S && !S.projects.length;
const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
// Initials of the name ("Light Keeper" → "lk"), or its first two letters.
const initials = (s) => { const w = slug(s).split("-").filter(Boolean); return (w.length > 1 ? w.map((x) => x[0]).join("") : (w[0] || "").slice(0, 2)).slice(0, 8); };
// A new source's id, from its type or kind: "forum", "github", "discussions", "play"…
const KIND_ID = { discourse: "forum", "github-discussions": "discussions", googleplay: "play" };
// Review sources: no username of yours to give.
const REVIEWS = ["appstore", "googleplay"];

async function loadSettings() { S = await api("/api/settings"); }

function newDraft() {
  draft = { isNew: true, id: "", name: "", prefix: "", repoUrl: "", repoPath: "", about: "", tags: "", tagLabel: "", notes: "", enabled: true, sources: [], tickets: 0, usedSourceIds: [], readFrom: {} };
  draftStart = JSON.stringify(draft); found = null;
}
function editDraft(id) {
  const p = S.projects.find((x) => x.id === id);
  draft = JSON.parse(JSON.stringify(p));
  draft.sources.forEach((s) => { if (Array.isArray(s.labels)) s.labels = s.labels.join(", "); });
  draftStart = JSON.stringify(draft); found = null;
}
// Back to the list of projects, asking first if that drops changes. False if you'd rather stay.
function closeDraft() {
  if ((found || JSON.stringify(draft) !== draftStart) && !confirm(draft.isNew ? "Drop this new project?" : `Drop your changes to ${draft.name || "this project"}?`)) return false;
  draft = null; found = null; return true;
}
// The id for a source being added: its old id if it was here before (so its messages aren't read again),
// else a free one (forum, forum-2, …) that no older messages of this project use.
function freeSourceId(kind, fingerprint, type) {
  const inDraft = new Set(draft.sources.map((s) => s.id));
  const back = Object.entries(draft.readFrom || {}).find(([id, fp]) => fp === fingerprint && !inDraft.has(id));
  if (back) return back[0];
  const base = KIND_ID[type] || KIND_ID[kind] || kind;
  const taken = new Set([...inDraft, ...(draft.usedSourceIds || []), ...Object.keys(draft.readFrom || {})]);
  for (let i = 1; ; i++) { const id = i === 1 ? base : `${base}-${i}`; if (!taken.has(id)) return id; }
}

// The page scrolls inside its own box; on a phone the window does.
const toTop = () => { $("#settingsView").scrollTop = 0; window.scrollTo(0, 0); };

/* ---------- render ---------- */
async function renderSettings() {
  const v = $("#settingsView");
  if (!S) {
    v.innerHTML = `<div class="blank">Loading settings…</div>`;
    try { await loadSettings(); } catch (e) { v.innerHTML = `<div class="blank">Couldn't load the settings: ${esc(e.message)}</div>`; return; }
  }
  if (!S.projects.length && !draft) newDraft();
  const typed = $("#triageForm")?.elements.prompt.value; // unsaved instructions survive a re-render
  const cards = `${triageCard()}
    ${handoffCard()}
    ${autoCard()}
    ${tokenCard()}
    ${accessCard()}
    ${deskCard()}`;
  const othersOpen = $("#otherSettings")?.open;
  v.innerHTML = settingUp() ? `<div class="setwrap">
    <div id="agentStep">${agentStep()}</div>
    ${projectStep()}
    <details id="otherSettings" ${othersOpen ? "open" : ""}><summary>Other settings</summary><div class="setwrap">${cards}</div></details>
  </div>` : `<div class="setwrap">
    <div id="agentStep">${agentNotice()}</div>
    ${draft ? projectEditor() : projectList()}
    ${cards}
  </div>`;
  if (!checks) checkAgents();
  if (draft) fillDraft();
  const cf = $("#triageForm"); if (cf) cf.elements.prompt.value = typed ?? (S.triage.prompt || S.triage.defaultPrompt);
}

/* ---------- the agent: is it there, is it signed in, and if not, what to type ---------- */
let agentsAsked = 0;
async function checkAgents() {
  agentsAsked = Date.now();
  try { checks = await api("/api/agents"); } catch (e) { checks = checks || { agents: [], error: e.message }; }
  drawAgents();
}
// Only this part of the page, so what's typed in the rest stays.
function drawAgents() {
  const box = $("#agentStep"); if (!box || !S) return;
  box.innerHTML = settingUp() ? agentStep() : agentNotice();
  const go = $("#startBtn"); if (go) go.textContent = startLabel();
  const hint = $("#startHint"); if (hint) hint.textContent = startHint();
}
// Ready: signed in, or there without a way to say so (Gemini CLI, a command of your own).
const agentReady = (a) => !!a?.found && a.loggedIn !== false;
function pickedAgent() {
  const list = checks?.agents || [];
  if (setupAgent && list.some((a) => a.id === setupAgent)) return list.find((a) => a.id === setupAgent);
  const chosen = list.find((a) => a.chosen);
  return agentReady(chosen) ? chosen : list.find((a) => a.found && a.loggedIn) || chosen || list[0];
}
const cmd = (text) => `<span class="cmd"><code>${esc(text)}</code><button type="button" class="linkbtn" data-copy="${esc(text)}">Copy</button></span>`;
function agentFix(a) {
  if (!a || agentReady(a)) return "";
  const where = checks.docker ? "in a terminal, in the folder with compose.yaml" : checks.windows ? "in PowerShell" : "in a terminal";
  const steps = [];
  if (!a.found) steps.push(!a.getIt ? `Its command isn't there. Check <span class="mono">agentCommand.command</span> in <span class="mono">config.json</span>.`
    : checks.docker ? `This container was built without it. Add it to <span class="mono">AGENT_CLIS</span> in <span class="mono">compose.yaml</span>, then run ${cmd("docker compose up -d --build")}`
      : `Install it: run this ${where}. ${cmd(a.getIt)}`);
  if (a.signIn) steps.push(`Sign in: run this ${where}, and follow what it says. ${cmd(a.signIn)}`);
  return `<ol class="fix">${steps.map((s) => `<li>${s}</li>`).join("")}</ol>
    <p class="row2"><button type="button" class="btn" data-s="checkAgents">Check again</button><span class="small muted">${a.needs ? `It needs ${esc(a.needs)}. ` : ""}${a.site ? `<a href="${esc(a.site)}" target="_blank" rel="noopener">More about it</a>` : ""}</span></p>
    ${!a.found && !checks.docker && a.getIt ? `<p class="small muted">Installed, but still not found? Stop the desk, open a new terminal and start it again.</p>` : ""}`;
}
const agentState = (a) => (!a.found ? "not installed" : a.loggedIn ? `ready${a.who ? `, signed in as ${a.who}` : ""}` : a.loggedIn === null ? "found; the first sync tells whether it's signed in" : "not signed in");
function agentStep() {
  const now = pickedAgent();
  return `<article class="card">
    <header class="cardhead"><h2>1. Your coding agent</h2></header>
    <p class="cardintro">It reads the feedback and sorts it into bugs, changes and new features, through its own program on ${checks?.docker ? "the desk's container" : "this computer"} and your own login.</p>
    ${!checks ? `<p class="muted" role="status">Looking for Claude Code, Codex and Gemini CLI…</p>` : checks.error ? `<p class="formerr">${esc(checks.error)}</p>` : `
    <div class="agents" role="radiogroup" aria-label="Agent">${checks.agents.map((a) => `<label class="check"><input type="radio" name="setupAgent" value="${esc(a.id)}" ${a === now ? "checked" : ""}>
      <span><b>${esc(a.label)}</b> <span class="dot ${agentReady(a) ? "on" : a.found ? "warn" : ""}" aria-hidden="true"></span><span class="muted">${esc(agentState(a))}</span></span></label>`).join("")}</div>
    ${agentFix(now)}`}
  </article>`;
}
// On a desk in use: only when the agent a sync would use can't work.
let fixedNow = false;
function agentNotice() {
  const a = checks?.agents.find((x) => x.chosen);
  if (!a || S.triage.demo) return "";
  if (agentReady(a)) return fixedNow ? `<article class="card"><p class="row2 access"><span><span class="dot on" aria-hidden="true"></span>${esc(a.label)} is ${esc(agentState(a))}.</span><button type="button" class="btn primary" data-s="syncNow">Sync now</button></p></article>` : "";
  return `<article class="card"><header class="cardhead"><h2>${esc(a.label)} is ${a.found ? "not signed in" : "not installed"}</h2></header>
    <p class="cardintro">Syncs can fetch feedback, but not sort it into tickets until this is done. Another agent can be picked under Triage.</p>${agentFix(a)}</article>`;
}
// Back from the terminal: look again by itself.
window.addEventListener("focus", () => {
  if (view !== "settings" || !checks || Date.now() - agentsAsked < 3000) return;
  if (!agentReady(settingUp() ? pickedAgent() : checks.agents.find((a) => a.chosen))) checkAgain();
});
async function checkAgain() { await checkAgents(); if (agentReady(checks.agents.find((a) => a.chosen))) { fixedNow = true; drawAgents(); } }

/* ---------- a new desk's first project ---------- */
const startLabel = () => (agentReady(pickedAgent()) || !checks ? "Start" : "Save without syncing");
const startHint = () => (agentReady(pickedAgent()) || !checks ? "Reads the feedback, sorts it and shows the tickets. Nothing is sent to the places it comes from." : "The agent isn't ready yet, so nothing can be sorted. You can save the project now and sync later.");
function projectStep() {
  const d = draft;
  return `<article class="card">
    <header class="cardhead"><h2>2. Your first project</h2></header>
    <form id="projForm" class="pform" novalidate>
      ${d.sources.length ? `<ul class="srclist">${d.sources.map(sourceRow).join("")}</ul>` : ""}
      <label>${d.sources.length ? "Another place its feedback is" : "Where is its feedback?"}
        <div class="row2"><input class="inp grow" id="srcUrl" type="url" autocomplete="off" placeholder="Paste a link: a forum topic, a repo, an app in a store">
        <button type="button" class="btn" data-s="checkSrc" ${checking ? "disabled" : ""}>${checking ? "Checking…" : "Check"}</button></div>
        <small>For example <span class="mono">github.com/you/my-app</span> (also GitLab, Codeberg, Forgejo and Gitea), <span class="mono">forum.example.com/t/my-app/123</span> (a Discourse forum's topic, category or tag) or an app's page on the App Store. Google Play, Discord and private repos need a token first (README).</small></label>
      ${found ? foundCard(true) : ""}
      <label>The project's name<input class="inp" name="name" autocomplete="off" placeholder="${d.sources.length || found ? "" : "Filled in from the link"}"></label>
      <details class="more" ${d.more ? "open" : ""}><summary>More about the project (optional)</summary><div class="grid2">${projectFields(d)}</div></details>
      <p class="formerr" id="formErr" role="alert" hidden></p>
      <div class="row2"><button type="submit" class="btn primary" id="startBtn">${startLabel()}</button><span class="small muted" id="startHint">${startHint()}</span></div>
    </form>
  </article>`;
}

function projectList() {
  return `<article class="card">
    <header class="cardhead"><h2>Projects</h2><button class="btn" data-s="newProject">+ Add project</button></header>
    <p class="muted cardintro">Each project has its own tickets, releases and repo folder, and reads feedback from its sources.</p>
    <ul class="plist">${S.projects.map((p) => `
      <li>
        <div class="pmain">
          <div class="pname"><b>${esc(p.name)}</b> <span class="mono muted">${esc(p.prefix)}-</span>${p.enabled ? "" : ` <span class="pill s-upstream">Off</span>`}</div>
          <div class="psrc muted">${p.tickets} ticket${p.tickets === 1 ? "" : "s"} · ${p.sources.length ? p.sources.map((s) => `<span class="srcbadge">${SRC_LABEL[s.kind]}</span> ${esc(s.view.name)}${s.enabled === false ? " (off)" : ""}`).join(" · ") : "no sources yet: only pasted feedback"}</div>
        </div>
        <button class="btn" data-edit="${esc(p.id)}">Edit</button>
      </li>`).join("")}</ul>
  </article>`;
}

function sourceRow(s, i) {
  const v = s.view || {};
  const where = v.upTo ? `read up to #${v.upTo}` : v.syncedAt ? `synced ${new Date(v.syncedAt).toLocaleString()}` : "not synced yet";
  return `<li class="srcrow">
    <div class="srctop">
      <span class="srcbadge">${SRC_LABEL[s.kind] || s.kind}</span>
      ${v.url ? `<a href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.name || s.id)}</a>` : `<b>${esc(v.name || s.id)}</b>`}
      <span class="muted small">${s.isNew ? "new" : where}${s.since ? ` · from ${esc(String(s.since).slice(0, 10))}` : ""}</span>
      <button type="button" class="linkbtn rm" data-rm="${i}">Remove</button>
    </div>
    <div class="srcfields">
      ${REVIEWS.includes(s.kind) ? "" : `<label>Your username there<input class="inp" data-i="${i}" data-f="developer" autocomplete="off" placeholder="so your replies count as the developer's"></label>`}
      ${["github", "gitlab", "forgejo"].includes(s.type) ? `<label>Only issues labelled<input class="inp" data-i="${i}" data-f="labels" placeholder="any label (comma-separated)"></label>` : ""}
      ${s.type === "github" ? `<label class="check"><input type="checkbox" data-i="${i}" data-f="pullRequests"> Pull requests too</label>` : ""}
      ${s.type === "github-discussions" ? `<label>Only categories<input class="inp" data-i="${i}" data-f="categories" placeholder="any category (comma-separated, e.g. Ideas, Q&amp;A)"></label>` : ""}
      ${s.type === "appstore" ? `<label>Countries' stores<input class="inp" data-i="${i}" data-f="countries" placeholder="us (comma-separated codes, e.g. us, gb, de)"></label>` : ""}
      <label class="check"><input type="checkbox" data-i="${i}" data-f="enabled"> Read this source</label>
    </div>
  </li>`;
}

// Everything about a project but its name and sources: all of it can stay empty.
function projectFields(d) {
  const locked = !d.isNew && d.tickets > 0;
  return `        <label>Ticket prefix<input class="inp mono" name="prefix" maxlength="8" autocomplete="off" ${locked ? "readonly" : ""} placeholder="ma">
          <small>${locked ? `Fixed: ${d.tickets} tickets already start with it.` : "Ticket ids start with it: “ma” gives ma-001."}</small></label>
        <label class="wide">Repository<input class="inp" name="repoUrl" autocomplete="off" placeholder="https://github.com/you/my-app">
          <small>Named in briefs and in the triage prompt.</small></label>
        <label class="wide">Local checkout<input class="inp mono" name="repoPath" autocomplete="off" placeholder="D:\\code\\my-app  or  ~/code/my-app">
          <small>Where <b>Open in Claude Code</b> starts a session, on the computer you open the desk from. Also named in briefs.</small></label>
        <label class="wide">What it is<textarea class="inp" name="about" rows="2" placeholder="a mobile app for tracking houseplants"></textarea>
          <small>One sentence for the triage agent: "You triage user feedback for ${esc(d.name || "My App")}, …"</small></label>
        <label class="wide">Tags<textarea class="inp" name="tags" rows="2" placeholder='the screen or feature it concerns (e.g. "Watering", "Reminders")'></textarea>
          <small>What the agent tags tickets with. Empty: the parts of the project they concern.</small></label>
        <label>Tags are called<input class="inp" name="tagLabel" autocomplete="off" placeholder="tags"></label>
        <label class="wide">Notes for the agent<textarea class="inp" name="notes" rows="3" maxlength="4000" placeholder='e.g. "Sync" means the cloud backup. Crashes on Android 9 are a known upstream bug.'></textarea>
          <small>Anything else the triage agent should know when it files this project's feedback: what users call things, what's out of scope, how you like tickets split. Added to the end of the prompt.</small></label>`;
}

function projectEditor() {
  const d = draft;
  return `<article class="card">
    <button type="button" class="linkbtn back" data-s="cancelEdit">← All projects</button>
    <header class="cardhead"><h2>${d.isNew ? "New project" : `Edit ${esc(d.name)}`}</h2></header>
    <form id="projForm" class="pform" novalidate>
      <div class="grid2">
        <label>Name<input class="inp" name="name" required autocomplete="off" placeholder="My App"></label>
        ${projectFields(d)}
        ${d.isNew ? "" : `<label class="check end"><input type="checkbox" name="enabled"> Sync this project and show its tickets</label>`}
      </div>
      <p class="idline muted small">${d.isNew ? `Id: <span class="mono" id="idPreview">${esc(d.id || "—")}</span> (from the name; it can't change later)` : `Id: <span class="mono">${esc(d.id)}</span>`}</p>

      <h3 class="subhead">Sources</h3>
      ${d.sources.length ? `<ul class="srclist">${d.sources.map(sourceRow).join("")}</ul>` : `<p class="muted small">No sources yet. Without one, the project only gets feedback you paste with <b>Add feedback</b>.</p>`}
      <div class="addsrc">
        <label class="wide">Add a source
          <div class="row2"><input class="inp grow" id="srcUrl" autocomplete="off" placeholder="Paste a link: a forum, a repo or its discussions, an app in a store, a Discord channel">
          <button type="button" class="btn" data-s="checkSrc" ${checking ? "disabled" : ""}>${checking ? "Checking…" : "Check"}</button></div>
          <small>For example a Discourse topic, category or tag (<span class="mono">forum.example.com/t/my-app/123</span>, <span class="mono">…/c/feedback/12</span>, <span class="mono">…/tag/my-app</span>), a repo on GitHub, GitLab, Codeberg, Forgejo or Gitea (<span class="mono">github.com/you/my-app</span>, <span class="mono">…/discussions</span> for GitHub Discussions), an app on the App Store or Google Play (<span class="mono">apps.apple.com/us/app/my-app/id123456789</span>, <span class="mono">play.google.com/store/apps/details?id=com.you.myapp</span>) or a Discord channel (<span class="mono">discord.com/channels/…/…</span>).</small>
        </label>
        ${found ? foundCard() : ""}
      </div>

      <p class="formerr" id="formErr" role="alert" hidden></p>
      <div class="row2 end">
        ${!d.isNew && !d.tickets ? `<button type="button" class="btn danger" data-s="deleteProject">Delete project</button><span class="grow"></span>` : ""}
        <button type="button" class="btn" data-s="cancelEdit">Cancel</button>
        <button type="submit" class="btn primary">${d.isNew ? "Add project" : "Save"}</button>
      </div>
    </form>
  </article>`;
}

// first: on the setup page, where Start adds it.
function foundCard(first) {
  const f = found;
  return `<div class="found">
    <div><span class="srcbadge">${SRC_LABEL[f.kind]}</span> <a href="${esc(f.url)}" target="_blank" rel="noopener"><b>${esc(f.name)}</b></a> <span class="muted small">${esc(f.label)} · ${esc(f.info || "")}</span></div>
    <div class="srcfields">
      ${REVIEWS.includes(f.kind) ? `<input type="hidden" id="foundDev" value="">` : `<label>Your username there<input class="inp" id="foundDev" autocomplete="off" value="${esc(f.developer || "")}" placeholder="optional"></label>`}
      <fieldset class="radios"><legend>Triage</legend>
        <label class="check"><input type="radio" name="foundFrom" value="all" checked> Everything already there</label>
        <label class="check"><input type="radio" name="foundFrom" value="quarter"> The last 3 months</label>
        <label class="check"><input type="radio" name="foundFrom" value="today"> Only what's new from today</label>
      </fieldset>
    </div>
    ${first ? `<p class="small muted">A long thread or hundreds of issues can take the agent some minutes, and count toward your plan's limits. Older messages are kept either way.</p>` : ""}
    <div class="row2"><button type="button" class="btn ${first ? "" : "primary"}" data-s="addSrc">${first ? "Add another link" : "Add source"}</button><button type="button" class="linkbtn" data-s="dropSrc">${first ? "Remove" : "Cancel"}</button></div>
  </div>`;
}

// How each agent runs, for the card's first line.
const AGENT_NOTE = {
  claude: "with tools turned off. With a Claude subscription it counts toward your plan's limits.",
  codex: "in a read-only sandbox, its answer held to the ticket format. With a ChatGPT plan it counts toward that plan's limits.",
  gemini: "in plan mode, so it can't change anything. Gemini CLI can't be held to the ticket format, so the desk checks each answer and asks once more when it doesn't fit.",
  command: "with the prompt on stdin; it prints the JSON answer (README, \"Your own command\"). The desk checks it and asks once more when it doesn't fit.",
};
let agentPick = null;   // an agent picked on the card but not saved yet

function triageCard() {
  const c = S.triage;
  const id = agentPick || c.agent;
  const a = c.agents.find((x) => x.id === id) || c.agents[0];
  const model = c.models[id] || "";
  return `<article class="card">
    <header class="cardhead"><h2>Triage</h2></header>
    <p class="muted cardintro">${c.demo ? "In the demo a stand-in answers instead of an agent, so nothing is sent anywhere and nothing is used. The real desk runs the agent you pick here, on this computer." : `Triage runs <span class="mono">${esc(a.command || "(no command set)")}</span> (${esc(a.label)}) on this computer, ${AGENT_NOTE[id]}${c.detected && !agentPick ? ` ${esc(a.label)} is the one found here; pick another and save to change.` : ""}`}</p>
    <form id="triageForm" class="grid2">
      <label>Agent<select class="inp" name="agent" ${c.demo ? "disabled" : ""}>${c.agents.map((x) => `<option value="${esc(x.id)}" ${x.id === id ? "selected" : ""} ${x.available ? "" : "disabled"}>${esc(x.label)}${x.available ? "" : " (set agentCommand in config.json)"}</option>`).join("")}</select></label>
      <label>Model<input class="inp" name="model" list="modelList" autocomplete="off" value="${esc(model)}" placeholder="${esc(a.defaultModel || a.recommended || "the CLI's default")}">
        <datalist id="modelList">${a.models.map((m) => `<option value="${esc(m)}">${m === a.recommended ? "recommended" : ""}</option>`).join("")}</datalist>
        <small>${id === "claude" && c.modelFromEnv ? "CLAUDE_MODEL is set on the server, so it wins." : `Empty: ${a.defaultModel ? `${esc(a.defaultModel)}, from config.json` : a.recommended ? esc(a.recommended) : "whatever the CLI uses by default"}.`}</small></label>
      <label>Messages per call<input class="inp" type="number" name="batchSize" min="1" max="100" value="${esc(c.batchSize)}"><small>Smaller is quicker per call, but makes more calls.</small></label>
      ${a.configDir ? `<label class="wide">${id === "codex" ? "Codex home folder" : "Claude config folder"}<input class="inp mono" name="configDir" value="${esc(c.configDirs[id] ?? "")}" autocomplete="off" placeholder="empty: whatever the CLI is signed in to">
        <small>To triage with another account than the CLI's usual one: a folder signed in to it (see the README, "Two accounts").</small></label>` : ""}
      <label class="wide"><span>Triage instructions <span class="muted">${c.prompt ? "(your own)" : "(the default)"}</span></span><textarea class="inp mono prompt" name="prompt" rows="16" maxlength="20000" spellcheck="false"></textarea>
        <small>What the agent is told to do with each batch of messages, whichever agent it is. <span class="mono">{project}</span> becomes the project's name and <span class="mono">{tags}</span> its tags. Each project's name, description, your usernames and its notes for the agent are added around it, and the shape of the answer (bug, change or feature; the statuses) stays fixed, so a change here can't break the desk. New syncs use it; filed tickets stay as they are.</small></label>
      <div class="row2 wide"><button class="btn primary">Save</button>${a.id === "claude" || a.id === "codex" ? `<button type="button" class="btn" data-s="checkLogin">Check login</button>` : ""}<button type="button" class="linkbtn" data-s="resetPrompt">Default instructions</button><span id="loginOut" class="small" role="status"></span></div>
    </form>
  </article>`;
}

function handoffCard() {
  const h = S.handoff;
  const radio = (v, text) => `<label class="check"><input type="radio" name="target" value="${v}" ${h.target === v ? "checked" : ""}> <span>${text}</span></label>`;
  return `<article class="card">
    <header class="cardhead"><h2>Coding agent</h2></header>
    <p class="muted cardintro">Where a ticket goes when you hand it off. Any brief can also be copied or downloaded as Markdown, for any agent.</p>
    <form id="handoffForm" class="grid2">
      <fieldset class="radios wide"><legend>Hand tickets to</legend>
        ${radio("claude", "<b>Claude Code</b>: <b>Open</b> starts a session in the Claude desktop app, in the project's local checkout.")}
        ${radio("cursor", "<b>Cursor</b>: <b>Open</b> puts the brief in Cursor's chat. Open the project's folder in Cursor first.")}
        ${radio("other", "<b>Another agent</b> (Codex, GitHub Copilot, Gemini CLI, Aider…): copy or download the brief and paste it in.")}
        ${radio("none", "<b>None</b>: you work from your own notes. The queue, the hand-off marks and <b>Open</b> are hidden; a ticket's brief can still be copied or downloaded.")}
      </fieldset>
      <label>Its name<input class="inp" name="name" maxlength="40" autocomplete="off" value="${esc(h.own)}" placeholder="e.g. Codex"><small>For another agent: shown on the buttons, as in "Copy for Codex".</small></label>
      ${h.taskList ? `<p class="muted wide">Tickets can also be sent to <b>${esc(h.taskList)}</b>, with the command in <span class="mono">config.json</span>${h.target === "none" ? ", once this isn't None" : ""}.</p>` : ""}
      <div class="row2 wide"><button class="btn primary">Save</button></div>
    </form>
  </article>`;
}

// Automatic sync and webhooks: one form, kept in autoDraft until Save so a redraw doesn't lose what's typed.
let autoDraft = null;
const EVERY_LABEL = (m) => (m === 0 ? "Off" : m < 60 ? `Every ${m} minutes` : m === 60 ? "Every hour" : m === 1440 ? "Once a day" : `Every ${m / 60} hours`);
const when = (iso) => { if (!iso) return ""; const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); };
function autoCard() {
  const a = S.autoSync, n = S.notify;
  if (!autoDraft) autoDraft = { every: a.every, webhooks: n.webhooks.map((h) => ({ ...h })), events: [...n.events], manual: n.manual, deskUrl: n.deskUrl };
  const d = autoDraft;
  const fmt = (h, i) => `<select class="inp" data-h="format" data-i="${i}" aria-label="Format">${Object.entries(n.formats).map(([k, l]) => `<option value="${k}" ${h.format === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const hook = (h, i) => `<div class="hook">
      <input class="inp mono" data-h="url" data-i="${i}" value="${esc(h.url)}" placeholder="https://hooks.slack.com/services/…" autocomplete="off" spellcheck="false" aria-label="Webhook address">
      ${fmt(h, i)}
      ${h.format === "json" ? `<input class="inp mono" data-h="secret" data-i="${i}" value="${esc(h.secret || "")}" placeholder="Secret (optional): signs each request" autocomplete="off" spellcheck="false" aria-label="Secret">` : ""}
      <span class="hookbtns"><button type="button" class="btn" data-s="testHook" data-i="${i}">Send a test</button><button type="button" class="linkbtn" data-s="dropHook" data-i="${i}">Remove</button></span>
    </div>`;
  const status = a.every ? `${a.lastAt ? `Last sync ${when(a.lastAt)}. ` : ""}${a.nextAt ? `Next ${when(a.nextAt)}.` : ""}` : a.lastAt ? `Last sync ${when(a.lastAt)}.` : "";
  return `<article class="card">
    <header class="cardhead"><h2>Automatic sync</h2></header>
    <p class="muted cardintro">While the desk runs, it can sync on its own and tell a chat or a script what came in.${S.triage.demo ? " The demo plays its messages back and sends nothing." : ""}</p>
    <form id="autoForm" class="grid2">
      <label>Sync<select class="inp" name="every">${a.choices.map((m) => `<option value="${m}" ${d.every === m ? "selected" : ""}>${EVERY_LABEL(m)}</option>`).join("")}</select><small>${esc(status) || "Counted from the last sync, yours or automatic."}</small></label>
      <label>The desk's address<input class="inp mono" name="deskUrl" value="${esc(d.deskUrl)}" placeholder="http://nas.local:4321" autocomplete="off" spellcheck="false"><small>Optional: messages link to the tickets here.</small></label>
      <fieldset class="wide hooks"><legend>Webhooks</legend>
        ${d.webhooks.map(hook).join("") || `<p class="muted small">None yet. Slack, Mattermost, Google Chat and Discord take an incoming webhook's address; ntfy a topic's (https://ntfy.sh/your-topic); JSON goes to anything else (README, "Webhooks").</p>`}
        ${d.webhooks.length < 5 ? `<button type="button" class="btn" data-s="addHook">Add a webhook</button>` : ""}
      </fieldset>
      <fieldset class="wide checks"><legend>Tell them about</legend>
        ${Object.entries(n.eventLabels).map(([k, l]) => `<label class="check"><input type="checkbox" name="ev" value="${k}" ${d.events.includes(k) ? "checked" : ""}> <span>${esc(l)}</span></label>`).join("")}
        <label class="check"><input type="checkbox" name="manual" ${d.manual ? "checked" : ""}> <span>Also after syncs you start yourself</span></label>
      </fieldset>
      <div class="row2 wide"><button class="btn primary">Save</button><span id="hookOut" class="small muted" role="status"></span></div>
    </form>
  </article>`;
}

function tokenCard() {
  const t = S.tokens;
  const row = (ok, name, yes, no) => `<li><span class="dot ${ok ? "on" : ""}" aria-hidden="true"></span><b>${name}</b> <span class="muted">${ok ? yes : no}</span></li>`;
  return `<article class="card">
    <header class="cardhead"><h2>Tokens</h2></header>
    <ul class="tokens">
      ${row(t.github, "GitHub", "Token set: 5,000 requests an hour, private repos too.", "No token: 60 requests an hour, public repos only.")}
      ${row(t.gitlab, "GitLab", "Token set: issues with their comments, private projects too.", "No token: public projects only, and gitlab.com shows issues without their comments.")}
      ${row(t.forgejo, "Codeberg, Forgejo, Gitea", "Token set: private repos too.", "No token: public repos only.")}
      ${row(t.discord, "Discord", "Bot token set.", "No bot token: Discord channels can't be read.")}
      ${row(t.googlePlay, "Google Play", "Service account set.", "No service account: Google Play reviews can't be read.")}
    </ul>
    <p class="muted small">Tokens aren't set here, so they never end up in <span class="mono">data/</span> or a backup of it. Put them in <span class="mono">config.json</span> (<span class="mono">github.token</span>, <span class="mono">gitlab.token</span>, <span class="mono">forgejo.token</span>, <span class="mono">discord.token</span>, <span class="mono">googlePlay.serviceAccountFile</span>) or the environment (<span class="mono">GITHUB_TOKEN</span>, <span class="mono">GITLAB_TOKEN</span>, <span class="mono">FORGEJO_TOKEN</span>, <span class="mono">DISCORD_TOKEN</span>, <span class="mono">GOOGLE_PLAY_SERVICE_ACCOUNT</span>), then restart the desk. Tokens only need read access; GitHub Discussions need a GitHub token even for public repos. The App Store needs nothing.</p>
  </article>`;
}

// Who can open the desk: a password and the network, chosen here unless config.json or the environment says.
function accessCard() {
  if (S.triage.demo) return "";
  const a = S.server.access, dot = (on, text) => `<p class="small access"><span class="dot ${on}" aria-hidden="true"></span> ${text}`;
  const fields = (current) => `${current ? `<label class="wide">Current password<input class="inp" type="password" name="current" autocomplete="current-password" required></label>` : ""}
    <label>${current ? "New password" : "Choose a password"}<input class="inp" type="password" name="password" autocomplete="new-password" minlength="${a.passwordMin}" required><small>At least ${a.passwordMin} characters.</small></label>
    <label>The password again<input class="inp" type="password" name="again" autocomplete="new-password" required></label>`;
  const form = (open, inner, button) => `<form class="grid2 accessForm" ${open ? `data-network="1"` : ""}>${inner}<p class="formerr wide" role="alert" hidden></p><div class="row2 wide"><button type="submit" class="btn primary">${button}</button></div></form>`;
  const logout = a.needsLogin ? `<button class="btn" type="button" data-s="logout">Log out</button>` : "";
  let body;
  if (a.openOnNetwork) body = `${dot("warn", "No password: anyone on the network who can reach this address can use the desk. It was started that way (FEEDBACKKEEPER_NO_PASSWORD, or password.none in config.json).")}</p>`;
  else if (a.localOnly) body = `${dot(a.needsLogin ? "on" : "", `Only this computer can open the desk${a.needsLogin ? ", with a password." : ", and nobody logs in."}`)}${logout}</p>
    ${a.docker ? `<p class="small muted">To use it from your phone too: put <span class="mono">FEEDBACKKEEPER_ADDRESS=0.0.0.0</span> in a file called <span class="mono">.env</span> next to <span class="mono">compose.yaml</span>, run ${cmd("docker compose up -d")} and open <span class="mono">http://&lt;this computer's address&gt;:4321</span>.${a.needsLogin ? "" : ` The desk then asks for a setup code, which ${cmd("docker compose logs feedbackkeeper")} shows, and a password of your choice.`}</p>`
      : a.hostFrom ? `<p class="small muted">${a.hostFrom === "HOST" ? "HOST in the environment" : `"host" in <span class="mono">config.json</span>`} keeps it that way. Remove it and restart the desk to open it to your phone from here.</p>`
        : `<p class="cardintro">To use it from your phone or another computer on your network${a.needsLogin ? ", open it here." : ", choose a password. Everyone who opens the desk logs in with it, on this computer too."}</p>${form(true, a.needsLogin ? "" : fields(false), "Open to my network")}`}`;
  else body = `${dot("on", "Password on: everyone who opens the desk logs in first.")}${logout}</p>
    ${a.docker ? "" : `<p>On your phone, on the same Wi-Fi, open ${a.addresses.map((u) => `<span class="mono">${esc(u)}</span>`).join(" or ") || "this computer's address, with the desk's port"}.</p>
    <p class="small muted">It doesn't open? This computer's firewall may be in the way: on Windows, allow Node.js on private networks. Keep the desk on your home network: it isn't made for the open internet.</p>`}
    ${a.openedHere ? `<p><button type="button" class="btn" data-s="closeAccess">Only this computer</button></p>` : ""}`;
  if (a.needsLogin) body += a.passwordFrom ? `<p class="small muted">The password is set in ${esc(a.passwordFrom)}. Change it there.</p>` : `<details class="more"><summary>Change the password</summary>${form(false, fields(true), "Change password")}</details>`;
  return `<article class="card" id="accessCard"><header class="cardhead"><h2>Other devices</h2></header>${body}</article>`;
}

function deskCard() {
  const s = S.server;
  const row = (k, v) => `<dt>${k}</dt><dd class="mono">${esc(v)}</dd>`;
  return `<article class="card">
    <header class="cardhead"><h2>This desk</h2></header>
    <dl class="kv">
      ${row("Data folder", s.dataDir)}
      ${row("Projects, triage and hand-off", s.settingsFile)}
      ${row("Server settings", s.configFile)}
      ${row("Listening on", `${s.host}:${s.port}${s.access.localOnly ? " (this computer only)" : " (the network)"}`)}
    </dl>
    <p class="muted small">Back up the data folder: it holds the tickets, your notes, the cached messages and the images.</p>
  </article>`;
}

// Puts the draft's values into the form (values set this way never need escaping).
function fillDraft() {
  const f = $("#projForm");
  for (const k of ["name", "prefix", "repoUrl", "repoPath", "about", "tags", "tagLabel", "notes"]) if (f.elements[k]) f.elements[k].value = draft[k] || "";
  if (f.elements.enabled) f.elements.enabled.checked = draft.enabled !== false;
  f.querySelectorAll("[data-f]").forEach((el) => {
    const s = draft.sources[el.dataset.i], k = el.dataset.f;
    if (el.type === "checkbox") el.checked = k === "enabled" ? s.enabled !== false : !!s[k];
    else el.value = Array.isArray(s[k]) ? s[k].join(", ") : s[k] || "";
  });
  if (found) $("#srcUrl").value = found.pasted || "";
}

function showErr(msg) { const e = $("#formErr"); if (e) { e.textContent = msg; e.hidden = !msg; if (msg) e.scrollIntoView({ block: "nearest" }); } }

/* ---------- adding a source ---------- */
const NAMED_BY_REPO = ["github", "gitlab", "forgejo", "github-discussions"];
// A project's name from what was found: "my-app" → "My app", a store's app name, a topic's title without its [tags].
function nameFrom(f) {
  const repo = NAMED_BY_REPO.includes(f.source.type) ? String(f.source.repo || f.source.project || "").split("/").pop() : "";
  const n = repo ? repo.replace(/[-_]+/g, " ") : String(f.name || "").replace(/\[[^\]]*\]/g, " ").replace(/ category$/, "").replace(/^#/, "").replace(/\s+/g, " ").trim();
  return (n.charAt(0).toUpperCase() + n.slice(1)).slice(0, 60);
}
function setName(name) {
  draft.name = name;
  if (!draft.isNew) return;
  draft.id = slug(name) || "project";
  const base = draft.id, taken = new Set(S.projects.map((p) => p.id));
  for (let i = 2; taken.has(draft.id); i++) draft.id = `${base.slice(0, 36)}-${i}`;
  if (!draft.prefixTouched) draft.prefix = initials(name);
}
// Looks a pasted link up, and shows what it is. False when it can't be read (the form says why).
async function checkLink() {
  const url = $("#srcUrl").value.trim();
  if (!url) { showErr("Paste a link first."); return false; }
  checking = true; found = null; showErr(""); renderSettings(); $("#srcUrl").value = url;
  try {
    found = { ...(await api("/api/sources/check", { method: "POST", body: JSON.stringify({ url }) })), pasted: url };
    // Your username on the same kind of site is usually the same as on this project's other sources.
    const same = [draft, ...S.projects].flatMap((p) => p.sources).find((s) => s.kind === found.kind && s.developer);
    found.developer = same?.developer || "";
    if (draft.isNew) {
      if (!draft.name?.trim()) setName(nameFrom(found));
      if (!draft.repoUrl) draft.repoUrl = found.repoUrl || "";
      if (!draft.about) draft.about = (found.about || "").slice(0, 300);
    }
  } catch (err) { checking = false; renderSettings(); $("#srcUrl").value = url; showErr(err.message); return false; }
  checking = false; renderSettings(); return true;
}
// The source that was found, into the draft.
function addFound() {
  const from = document.querySelector('input[name="foundFrom"]:checked')?.value;
  const day = new Date(); if (from === "quarter") day.setMonth(day.getMonth() - 3);
  draft.sources.push({ ...found.source, id: freeSourceId(found.kind, found.fingerprint, found.source.type), kind: found.kind, view: { name: found.name, url: found.url }, isNew: true,
    developer: $("#foundDev").value.trim(), enabled: true, ...(from === "today" || from === "quarter" ? { since: day.toISOString().slice(0, 10) } : {}) });
  found = null;
}
async function startSyncNow() { await api("/api/sync", { method: "POST", body: "{}" }); openPanel(); await poll(); }

// The desk listens on another address after this: wait until it answers again, then show how things are.
async function changeAccess(body) {
  const r = await api("/api/access", { method: "POST", body: JSON.stringify(body) });
  if (r.moves && body.network === false && remote()) { document.body.innerHTML = `<p class="blank" style="padding:24px">The desk is closed to other devices now. Open it on its own computer.</p>`; return; }
  for (let i = 0; i < 20; i++) {
    if (r.moves) await new Promise((ok) => setTimeout(ok, 400));
    try { await loadSettings(); if (!r.moves || body.network === !S.server.access.localOnly) break; } catch {}
  }
  await load(); renderSettings();
  if (r.moves && body.network === S.server.access.localOnly) toast("That didn't work. The desk's window says why.");
  else toast(body.network === undefined ? "Password changed. Other devices log in again." : body.network ? "Other devices can open the desk now." : "Only this computer can open the desk now.");
  $("#accessCard")?.scrollIntoView({ block: "nearest" });
}

/* ---------- events ---------- */
document.addEventListener("change", (e) => {
  if (e.target.name === "setupAgent") { setupAgent = e.target.value; drawAgents(); document.querySelector('[name="setupAgent"]:checked')?.focus(); }
});
// Pasting a link checks it at once.
document.addEventListener("paste", (e) => {
  if (e.target.id === "srcUrl" && !e.target.value.trim()) setTimeout(() => { if (/\S+\.\S+/.test($("#srcUrl")?.value || "") && !checking) checkLink(); }, 0);
});
document.addEventListener("toggle", (e) => { if (draft && e.target.matches?.("#projForm details.more")) draft.more = e.target.open; }, true);
document.addEventListener("click", async (e) => {
  const c = e.target.closest("[data-copy]"); if (!c) return;
  await copy(c.dataset.copy, "Copied.");
});
document.addEventListener("change", (e) => {
  if (e.target.name === "agent" && e.target.closest("#triageForm")) { agentPick = e.target.value; renderSettings(); }
});
function readAuto(t) {
  const f = $("#autoForm"); if (!f || !autoDraft) return;
  if (t.dataset.h) autoDraft.webhooks[t.dataset.i][t.dataset.h] = t.value;
  autoDraft.every = Number(f.elements.every.value);
  autoDraft.deskUrl = f.elements.deskUrl.value;
  autoDraft.events = [...f.querySelectorAll('input[name="ev"]:checked')].map((x) => x.value);
  autoDraft.manual = f.elements.manual.checked;
  // The secret field is only for JSON: redraw when the format changes.
  if (t.dataset.h === "format") renderSettings();
}
document.addEventListener("change", (e) => { if (e.target.closest("#autoForm")) readAuto(e.target); });
document.addEventListener("input", (e) => { if (e.target.closest("#autoForm")) readAuto(e.target); });
document.addEventListener("input", (e) => {
  if (!draft || !e.target.closest("#projForm")) return;
  const t = e.target;
  if (t.dataset.f) {
    const s = draft.sources[t.dataset.i];
    s[t.dataset.f] = t.type === "checkbox" ? t.checked : t.value;
    return;
  }
  if (!t.name || t.name === "foundFrom") return;
  if (t.name === "enabled") { draft.enabled = t.checked; return; }
  draft[t.name] = t.value;
  if (t.name === "prefix") draft.prefixTouched = true;
  if (draft.isNew && t.name === "name") {
    setName(t.value);
    if ($("#idPreview")) $("#idPreview").textContent = draft.id || "—";
    $("#projForm").elements.prefix.value = draft.prefix;
  }
});
document.addEventListener("keydown", (e) => {
  if (e.target.id === "srcUrl" && e.key === "Enter") { e.preventDefault(); document.querySelector('[data-s="checkSrc"]')?.click(); }
});

document.addEventListener("click", async (e) => {
  // Settings in the header, clicked on the settings page while a project is open: back to the list.
  if (e.target.closest("#viewSettings") && view === "settings" && draft && S.projects.length) {
    e.preventDefault(); if (closeDraft()) { renderSettings(); toTop(); } return;
  }
  if (!e.target.closest("#settingsView")) return;
  const edit = e.target.closest("[data-edit]");
  if (edit) { editDraft(edit.dataset.edit); renderSettings(); return; }
  const rm = e.target.closest("[data-rm]");
  if (rm && draft) {
    const s = draft.sources[rm.dataset.rm];
    if (!s.isNew && !confirm(`Stop reading ${s.view?.name || s.id}? Its messages and tickets stay; it just isn't read any more.`)) return;
    draft.sources.splice(Number(rm.dataset.rm), 1);
    renderSettings(); return;
  }
  const b = e.target.closest("[data-s]");
  if (!b) return;
  try {
    switch (b.dataset.s) {
      case "newProject": newDraft(); renderSettings(); break;
      case "cancelEdit": if (closeDraft()) renderSettings(); break;
      case "checkSrc": await checkLink(); break;
      case "addSrc": addFound(); renderSettings(); break;
      case "checkAgents": b.disabled = true; await checkAgain(); break;
      case "syncNow": fixedNow = false; location.hash = "#tickets"; await startSyncNow(); break;
      case "closeAccess":
        if (!confirm(remote() ? "Close the desk to other devices? This one can't open it any more after that." : "Close the desk to other devices?")) break;
        await changeAccess({ network: false }); break;
      case "dropSrc": found = null; renderSettings(); break;
      case "deleteProject":
        if (!confirm(`Delete ${draft.name}? It has no tickets or messages yet.`)) break;
        S = await api(`/api/projects/${encodeURIComponent(draft.id)}`, { method: "DELETE" });
        draft = null; await load(); renderSettings(); toast("Project deleted"); break;
      case "addHook": autoDraft.webhooks.push({ url: "", format: "json", secret: "" }); renderSettings(); $(`[data-h="url"][data-i="${autoDraft.webhooks.length - 1}"]`)?.focus(); break;
      case "dropHook": autoDraft.webhooks.splice(Number(b.dataset.i), 1); renderSettings(); break;
      case "testHook": {
        const h = autoDraft.webhooks[b.dataset.i], out = $("#hookOut");
        if (!h.url.trim()) { toast("Put the webhook's address in first."); break; }
        out.className = "small muted"; out.textContent = "Sending a test…";
        try {
          await api("/api/notify/test", { method: "POST", body: JSON.stringify({ webhook: h, deskUrl: autoDraft.deskUrl }) });
          out.className = "small ok"; out.textContent = `Test sent to ${new URL(h.url).host}.`;
        } catch (err) { out.className = "small bad"; out.textContent = err.message; }
        break;
      }
      case "resetPrompt": $("#triageForm").elements.prompt.value = S.triage.defaultPrompt; toast("Default instructions put back. Save to use them."); break;
      case "logout":
        await api("/api/logout", { method: "POST" });
        location.href = "/login"; break;
      case "checkLogin": {
        const out = $("#loginOut"); out.textContent = "Asking the agent's CLI…"; out.className = "small muted";
        const r = await api("/api/agent/status");
        out.className = `small ${r.ok ? "ok" : r.ok === null ? "muted" : "bad"}`;
        out.textContent = r.ok ? `Signed in${r.who ? ` as ${r.who}` : ""}${r.configDir ? ` from ${r.configDir}` : ""}.` : r.error || `Not signed in. ${r.signIn || ""}`;
        break;
      }
    }
  } catch (err) { showErr(err.message); toast(err.message); }
});

document.addEventListener("submit", async (e) => {
  if (e.target.id === "projForm") {
    e.preventDefault();
    if (checking) return;
    // A link that was pasted but not checked or added yet is meant to be added.
    const link = $("#srcUrl").value.trim();
    if (link && link !== found?.pasted && !(await checkLink())) return;
    if (!draft.name?.trim()) { showErr("The project needs a name."); return; }
    if (found) addFound();
    const first = settingUp(), agent = pickedAgent(), go = first && agentReady(agent) && draft.sources.length;
    const { more, prefixTouched, ...rest } = draft;
    const body = { ...rest, sources: draft.sources.map(({ kind, view, isNew, ...s }) => (isNew ? { ...s, checked: view } : s)) };
    try {
      if (first && agent && !agent.chosen) await api("/api/settings/triage", { method: "PUT", body: JSON.stringify({ agent: agent.id }) });
      S = await api(`/api/projects/${encodeURIComponent(draft.id)}`, { method: "PUT", body: JSON.stringify(body) });
      const name = draft.name; draft = null;
      if (first) { checks = null; setupAgent = null; }
      if (go) { location.hash = "#tickets"; await load(); await startSyncNow(); return; }
      await load(); renderSettings(); toTop();
      toast(`Saved ${name}.`);
    } catch (err) { if (draft) renderSettings(); showErr(err.message); }
  }
  if (e.target.classList.contains("accessForm")) {
    e.preventDefault();
    const f = e.target.elements, err = e.target.querySelector(".formerr"), b = e.target.querySelector("[type=submit]");
    const say = (m) => { err.textContent = m; err.hidden = !m; };
    if (f.password && f.password.value !== f.again.value) { say("The two passwords differ."); return; }
    say(""); b.disabled = true;
    try { await changeAccess({ ...(e.target.dataset.network ? { network: true } : {}), ...(f.password ? { password: f.password.value } : {}), ...(f.current ? { current: f.current.value } : {}) }); }
    catch (x) { say(x.message); }
    b.disabled = false;
  }
  if (e.target.id === "triageForm") {
    e.preventDefault();
    const f = e.target.elements;
    try {
      const body = { agent: f.agent.value, model: f.model.value, batchSize: f.batchSize.value, prompt: f.prompt.value, ...(f.configDir ? { configDir: f.configDir.value } : {}) };
      S = await api("/api/settings/triage", { method: "PUT", body: JSON.stringify(body) });
      agentPick = null;
      f.prompt.value = S.triage.prompt || S.triage.defaultPrompt;
      toast("Triage settings saved."); renderSettings(); load();
    } catch (err) { toast(err.message); }
  }
  if (e.target.id === "autoForm") {
    e.preventDefault();
    const d = autoDraft;
    try {
      await api("/api/settings/notify", { method: "PUT", body: JSON.stringify({ webhooks: d.webhooks, events: d.events, manual: d.manual, deskUrl: d.deskUrl }) });
      S = await api("/api/settings/autosync", { method: "PUT", body: JSON.stringify({ every: d.every }) });
      autoDraft = null;
      toast(S.autoSync.every ? `Syncing ${EVERY_LABEL(S.autoSync.every).toLowerCase()}.` : "Automatic sync is off."); renderSettings(); load();
    } catch (err) { const out = $("#hookOut"); if (out) { out.className = "small bad"; out.textContent = err.message; } toast(err.message); }
  }
  if (e.target.id === "handoffForm") {
    e.preventDefault();
    const f = e.target.elements;
    try {
      S = await api("/api/settings/handoff", { method: "PUT", body: JSON.stringify({ target: f.target.value, name: f.name.value }) });
      toast(S.handoff.target === "none" ? "Hand-off is off." : `Tickets now go to ${S.handoff.name}.`); renderSettings(); load();
    } catch (err) { toast(err.message); }
  }
});
