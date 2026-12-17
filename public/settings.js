/* The settings page (#settings): projects and their sources, triage, the coding agent, tokens, and where this desk keeps its files.
   Uses app.js's helpers ($, esc, api, toast, load, SRC_LABEL). Edits go into a draft until Save. */

let S = null;          // GET /api/settings
let draft = null;      // the project being edited: a copy, with isNew for one that isn't saved yet
let draftStart = "";   // the draft as it was opened, to tell whether leaving it loses changes
let found = null;      // a checked source, waiting for "Add source"
let checking = false;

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

/* ---------- render ---------- */
async function renderSettings() {
  const v = $("#settingsView");
  if (!S) {
    v.innerHTML = `<div class="blank">Loading settings…</div>`;
    try { await loadSettings(); } catch (e) { v.innerHTML = `<div class="blank">Couldn't load the settings: ${esc(e.message)}</div>`; return; }
  }
  if (!S.projects.length && !draft) newDraft();
  const typed = $("#triageForm")?.elements.prompt.value; // unsaved instructions survive a re-render
  v.innerHTML = `<div class="setwrap">
    ${draft ? projectEditor() : projectList()}
    ${triageCard()}
    ${handoffCard()}
    ${autoCard()}
    ${tokenCard()}
    ${deskCard()}
  </div>`;
  if (draft) fillDraft();
  const cf = $("#triageForm"); if (cf) cf.elements.prompt.value = typed ?? (S.triage.prompt || S.triage.defaultPrompt);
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

function projectEditor() {
  const d = draft, locked = !d.isNew && d.tickets > 0;
  return `<article class="card">
    ${S.projects.length ? `<button type="button" class="linkbtn back" data-s="cancelEdit">← All projects</button>` : ""}
    <header class="cardhead"><h2>${d.isNew ? (S.projects.length ? "New project" : "Set up your first project") : `Edit ${esc(d.name)}`}</h2></header>
    ${d.isNew && !S.projects.length ? `<p class="cardintro">Feedbackkeeper reads feedback from your project's forum threads and issue trackers, has a coding agent (Claude Code, Codex, Gemini CLI or your own) file it as bugs, changes and new features, and writes briefs for the coding agent you work with. Start with the project and where its feedback comes from.</p>` : ""}
    <form id="projForm" class="pform" novalidate>
      <div class="grid2">
        <label>Name<input class="inp" name="name" required autocomplete="off" placeholder="My App"></label>
        <label>Ticket prefix<input class="inp mono" name="prefix" maxlength="8" autocomplete="off" ${locked ? "readonly" : ""} placeholder="ma">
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
          <small>Anything else the triage agent should know when it files this project's feedback: what users call things, what's out of scope, how you like tickets split. Added to the end of the prompt.</small></label>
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
        ${S.projects.length ? `<button type="button" class="btn" data-s="cancelEdit">Cancel</button>` : ""}
        <button type="submit" class="btn primary">${d.isNew ? "Add project" : "Save"}</button>
      </div>
    </form>
  </article>`;
}

function foundCard() {
  const f = found;
  return `<div class="found">
    <div><span class="srcbadge">${SRC_LABEL[f.kind]}</span> <a href="${esc(f.url)}" target="_blank" rel="noopener"><b>${esc(f.name)}</b></a> <span class="muted small">${esc(f.label)} · ${esc(f.info || "")}</span></div>
    <div class="srcfields">
      ${REVIEWS.includes(f.kind) ? `<input type="hidden" id="foundDev" value="">` : `<label>Your username there<input class="inp" id="foundDev" autocomplete="off" value="${esc(f.developer || "")}" placeholder="optional"></label>`}
      <fieldset class="radios"><legend>Triage</legend>
        <label class="check"><input type="radio" name="foundFrom" value="all" checked> Everything already there</label>
        <label class="check"><input type="radio" name="foundFrom" value="today"> Only what's new from today</label>
      </fieldset>
    </div>
    <div class="row2"><button type="button" class="btn primary" data-s="addSrc">Add source</button><button type="button" class="linkbtn" data-s="dropSrc">Cancel</button></div>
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

// Who can open the desk, and Log out when there's a password.
function accessLine(a) {
  if (a.needsLogin) return `<p class="small access"><span class="dot on"></span> Password on. Anyone who opens the desk logs in first. <button class="btn" type="button" data-s="logout">Log out</button></p>`;
  if (a.openOnNetwork) return `<p class="small access"><span class="dot warn"></span> No password: anyone on the network who can reach this address can use the desk. Set one with <span class="mono">npm run password</span>.</p>`;
  return `<p class="small access muted"><span class="dot"></span> No password needed: only this computer can open the desk. To use it from other devices, see the README, "Other devices".</p>`;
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
    ${accessLine(s.access)}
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

/* ---------- events ---------- */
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
    draft.id = slug(t.value);
    const taken = new Set(S.projects.map((p) => p.id));
    for (let i = 2; taken.has(draft.id); i++) draft.id = `${slug(t.value).slice(0, 36)}-${i}`;
    $("#idPreview").textContent = draft.id || "—";
    if (!draft.prefixTouched) { draft.prefix = initials(t.value); $("#projForm").elements.prefix.value = draft.prefix; }
  }
});
document.addEventListener("keydown", (e) => {
  if (e.target.id === "srcUrl" && e.key === "Enter") { e.preventDefault(); document.querySelector('[data-s="checkSrc"]')?.click(); }
});

document.addEventListener("click", async (e) => {
  // Settings in the header, clicked on the settings page while a project is open: back to the list.
  if (e.target.closest("#viewSettings") && view === "settings" && draft && S.projects.length) {
    e.preventDefault(); if (closeDraft()) { renderSettings(); window.scrollTo(0, 0); } return;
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
      case "checkSrc": {
        const url = $("#srcUrl").value.trim();
        if (!url) { showErr("Paste a link first."); break; }
        checking = true; found = null; showErr(""); renderSettings();
        try {
          found = { ...(await api("/api/sources/check", { method: "POST", body: JSON.stringify({ url }) })), pasted: url };
          // Your username on the same kind of site is usually the same as on this project's other sources.
          const same = [draft, ...S.projects].flatMap((p) => p.sources).find((s) => s.kind === found.kind && s.developer);
          found.developer = same?.developer || "";
        } catch (err) { checking = false; renderSettings(); $("#srcUrl").value = url; showErr(err.message); break; }
        checking = false; renderSettings(); break;
      }
      case "addSrc": {
        const from = document.querySelector('input[name="foundFrom"]:checked')?.value;
        const s = { ...found.source, id: freeSourceId(found.kind, found.fingerprint, found.source.type), kind: found.kind, view: { name: found.name, url: found.url }, isNew: true,
          developer: $("#foundDev").value.trim(), enabled: true, ...(from === "today" ? { since: new Date().toISOString().slice(0, 10) } : {}) };
        draft.sources.push(s); found = null; renderSettings(); break;
      }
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
    if (!draft.name?.trim()) { showErr("The project needs a name."); return; }
    if (found) { showErr(`Add or cancel the source you checked (${found.name}) first.`); return; }
    const body = { ...draft, sources: draft.sources.map(({ kind, view, isNew, ...s }) => (isNew ? { ...s, checked: view } : s)) };
    try {
      S = await api(`/api/projects/${encodeURIComponent(draft.id)}`, { method: "PUT", body: JSON.stringify(body) });
      const name = draft.name; draft = null;
      await load(); renderSettings();
      toast(`Saved ${name}.`);
    } catch (err) { showErr(err.message); }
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
