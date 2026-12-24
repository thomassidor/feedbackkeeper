#!/usr/bin/env node
// Feedbackkeeper — local web app. Start with:  npm start   then open http://localhost:4321
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { config, hostFrom, ROOT, DATA, IMAGES, saveAccess } from "./lib/config.js";
import { PROJECTS, projectById } from "./lib/settings.js";
import { store } from "./lib/store.js";
import { kindOf, SOURCE_TYPES } from "./lib/sources/index.js";
import { localFile } from "./lib/images.js";
import { sendTickets, setTask, taskList } from "./lib/tasks.js";
import { mergeTickets, moveMessage } from "./lib/tickets.js";
import { job, startFill, startSync, addPasted, pendingCount } from "./lib/sync.js";
import { agentChecks, checkSource, deleteProject, handoffSettings, saveHandoff, saveProject, saveTriage, settingsView } from "./lib/admin.js";
import { AGENTS, agentName, agentStatus, home, signIn } from "./lib/agents.js";
import { triageSettings } from "./lib/settings.js";
import * as auth from "./lib/auth.js";
import { demo } from "./lib/demo.js";
import { saveAutoSync, startScheduler, status as autoSyncStatus } from "./lib/schedule.js";
import { saveNotify, sendTest } from "./lib/notify.js";

try { auth.startupCheck(); }
catch (e) { console.error(e.message); process.exit(1); }

const PUBLIC = path.join(ROOT, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".heic": "image/heic", ".json": "application/json",
  ".md": "text/markdown; charset=utf-8" };

function send(res, status, body, type = "application/json", headers = {}) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
async function json(req) { const b = await readBody(req); return b.length ? JSON.parse(b.toString("utf8")) : {}; }

function withImages(it) {
  return { ...it, images: (it.images || []).map((im) => {
    const file = localFile(im);
    return { ...im, local: file ? `/img/${file}` : null, path: file ? path.join(IMAGES, file) : null };
  }) };
}
// 👍 on a ticket's issues (GitHub, GitLab): people who want it without saying so. Counted from the cached
// messages, so a re-read issue's new count shows at once.
function votesOf(it) {
  return (it.posts || []).reduce((n, p) => n + (store.message(p.key)?.votes || 0), 0);
}
function withOriginals(it) {
  const out = withImages(it);
  out.posts = (it.posts || []).map((p) => {
    const m = store.message(p.key);
    return { ...p, original: m?.text ?? p.text ?? null, rawUrl: m?.rawUrl || null, replyTo: m?.replyTo || null, issueTitle: m?.title || null };
  });
  return out;
}
function jobSummary() {
  return { running: job.running, auto: job.auto, startedAt: job.startedAt, finishedAt: job.finishedAt, error: job.error, result: job.result, problems: job.problems || [], log: job.log.slice(-200), autoSync: autoSyncStatus() };
}

// release: the version a ticket went into or is planned for. Triage fills it in when a developer post names it;
// once you set or clear it by hand it's locked, like type and status, and the agent can only suggest a change.
// Claude desktop cuts a linked prompt at about 14,000 characters, Cursor has its own limit, and Windows caps the
// command line that hands a link to an app at 32,767. Keep links well under all of them; longer briefs go by file.
const MAX_LINK = 8000;

const EDITABLE = new Set(["notes", "type", "status", "queued", "handedOffAt", "title", "area", "tags", "task", "criteria", "summary", "release"]);

async function api(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const m = req.method;

  if (parts[1] === "state" && m === "GET") {
    return send(res, 200, {
      // Tickets of a disabled project stay in db.json but aren't shown.
      items: Object.values(store.db.items).filter((it) => projectById(it.project)).map((it) => ({ ...withImages(it), votes: votesOf(it) })),
      job: jobSummary(),
      pending: pendingCount(),
      merged: store.db.merged || {},
      projects: PROJECTS.map((p) => ({ id: p.id, name: p.name, prefix: p.prefix, repoUrl: p.repoUrl, repoPath: p.repoPath, tagLabel: p.tagLabel,
        sources: p.sources.map((s) => ({ id: s.id, type: s.type, kind: kindOf(s.type), enabled: s.enabled !== false,
          ...SOURCE_TYPES[s.type].describe(s, store.db.sources[p.id]?.[s.id]) })) })),
      config: { dataDir: DATA, imagesDir: IMAGES, model: triageSettings().model, agent: demo.on ? "The stand-in" : agentName(triageSettings()), demo: demo.on,
        needsLogin: auth.needsLogin(), handoff: handoffSettings(), taskList: taskList(), autoSync: autoSyncStatus() },
    });
  }

  // From a task list of your own: which task a ticket is in, and how that goes. Before the ticket is looked up, as it
  // may have been merged into another since.
  if (parts[1] === "items" && parts[2] && parts[3] === "task" && m === "POST") return send(res, 200, withImages(setTask(parts[2], await json(req))));
  // And to it: runs the command in config.json with these tickets' ids.
  if (parts[1] === "tasks" && m === "POST") return send(res, 200, await sendTickets((await json(req)).ids));

  if (parts[1] === "items" && parts[2]) {
    const item = store.db.items[parts[2]];
    if (!item) return send(res, 404, { error: "No such ticket" });
    if (!parts[3] && m === "GET") return send(res, 200, withOriginals(item));
    if (!parts[3] && m === "PATCH") {
      const patch = await json(req);
      for (const [k, v] of Object.entries(patch)) {
        if (!EDITABLE.has(k)) continue;
        if (k === "release") {
          const r = String(v ?? "").trim();
          if (r) item.release = r; else delete item.release;
          item.locked = [...new Set([...(item.locked || []), "release"])];
          if (item.suggestion) { delete item.suggestion.release; if (!item.suggestion.status) delete item.suggestion; }
          continue;
        }
        item[k] = v;
        if (k === "handedOffAt" && !v) delete item.handoff;
        if (k === "type" || k === "status") item.locked = [...new Set([...(item.locked || []), k])];
        if (k === "status" && item.suggestion) { delete item.suggestion.status; if (!item.suggestion.release) delete item.suggestion; }
      }
      item.updatedAt = new Date().toISOString();
      store.saveDb();
      return send(res, 200, withImages(item));
    }
    if (parts[3] === "suggestion" && m === "POST") {
      const { accept } = await json(req);
      if (item.suggestion && accept) {
        const { status, release } = item.suggestion;
        if (status) item.status = status;
        if (release) item.release = release;
        item.locked = [...new Set([...(item.locked || []), ...(status ? ["status"] : []), ...(release ? ["release"] : [])])];
      }
      delete item.suggestion;
      item.updatedAt = new Date().toISOString();
      store.saveDb();
      return send(res, 200, withImages(item));
    }
    // Fixing the agent's filing: this ticket into another, or one of its messages to another ticket.
    if ((parts[3] === "merge" || parts[3] === "move") && m === "POST") {
      if (job.running) return send(res, 409, { error: "A sync is running. Try again when it's finished." });
      const b = await json(req);
      if (parts[3] === "merge") return send(res, 200, { to: withImages(mergeTickets(item.id, b.into)) });
      const r = moveMessage(item.id, b.key, b.to);
      return send(res, 200, { from: r.from && withImages(r.from), to: withImages(r.to) });
    }
    if (parts[3] === "images" && m === "POST") {
      const name = (url.searchParams.get("name") || "screenshot.png").replace(/[^\w.\-]+/g, "_").slice(-80);
      const buf = await readBody(req);
      if (!buf.length) return send(res, 400, { error: "Empty upload" });
      const file = `uploads/${Date.now()}-${name}`;
      fs.writeFileSync(path.join(IMAGES, file), buf);
      item.images = item.images || [];
      item.images.push({ assetFile: file, caption: name.replace(/\.[^.]+$/, ""), postKey: null, post: null });
      item.updatedAt = new Date().toISOString();
      store.saveDb();
      return send(res, 200, withImages(item));
    }
  }

  if (parts[1] === "queue" && m === "POST") {
    const action = parts[2];
    const { project } = await json(req);     // only that project's queue; without it, every project's
    const now = new Date().toISOString();
    let n = 0;
    for (const it of Object.values(store.db.items)) {
      if (!it.queued || (project && it.project !== project)) continue;
      it.queued = false;
      if (action === "handoff") it.handedOffAt = now;
      it.updatedAt = now;
      n++;
    }
    store.saveDb();
    return send(res, 200, { changed: n });
  }

  if (parts[1] === "sync") {
    if (m === "GET") return send(res, 200, jobSummary());
    if (m === "POST") {
      if (job.running) return send(res, 409, { error: "A sync is already running." });
      await json(req);
      startSync({});
      return send(res, 202, jobSummary());
    }
  }

  // Hands a brief to a coding agent through a link: the Claude desktop app (Code tab) with claude://code/new, which
  // opens a new session in repoPath with the brief typed in, or Cursor's prompt link (the window that's open).
  // Every brief is also saved to data/briefs/. A long brief doesn't fit in a link, so the link asks the agent to
  // read the saved file instead. Opened from another computer (the browser sends its address as origin), the
  // agent can't read the desk's files: it's asked to fetch the brief from /briefs/ instead, or, when the desk has
  // a password it can't log in with, to take it from the clipboard (the browser copies it).
  if (parts[1] === "handoff" && m === "POST") {
    const { name, markdown, project: projectId, origin } = await json(req);
    let from = "";
    try { const o = new URL(origin); if (o.protocol === "http:" || o.protocol === "https:") from = o.origin; } catch { /* on this computer */ }
    const project = projectById(projectId);
    if (!project) return send(res, 400, { error: `Unknown project "${projectId}".` });
    if (!markdown || !markdown.trim()) return send(res, 400, { error: "The brief is empty." });
    const dir = path.join(DATA, "briefs");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${String(name || "brief").replace(/[^\w.\-]+/g, "_").slice(0, 80)}.md`);
    fs.writeFileSync(file, markdown);
    // repoPath is a folder on the computer whose browser opens the link: with the desk on a server, a Windows path
    // like D:\\myapp, which path.resolve on Linux would mangle. Only a relative path is resolved here.
    const { repoPath } = project;
    const abs = path.win32.isAbsolute(repoPath) || path.posix.isAbsolute(repoPath);
    const repo = abs ? repoPath : path.resolve(repoPath);
    const folder = repoPath ? `&folder=${encodeURIComponent(repo)}` : "";
    const { target } = handoffSettings();
    if (target === "none") return send(res, 400, { error: "Hand-off is turned off on the Settings page." });
    if (target === "other") return send(res, 200, { url: null, file, inline: false });
    const link = target === "cursor" ? (q) => `cursor://anysphere.cursor-deeplink/prompt?text=${encodeURIComponent(q)}`
      : (q) => `claude://code/new?q=${encodeURIComponent(q)}${folder}`;
    let url = link(markdown), inline = true;
    if (url.length > MAX_LINK) {
      const brief = from && !auth.needsLogin() ? `${from}/briefs/${encodeURIComponent(path.basename(file))}` : null;
      url = link(!from ? `Read the feedback brief in ${file} and work through it as it describes.`
        : brief ? `Fetch the feedback brief from ${brief} (with curl, say) and work through it as it describes.`
          : "The feedback brief is on the clipboard: paste it here and work through it as it describes.");
      return send(res, 200, { url, file, inline: false, brief, paste: !!from && !brief });
    }
    return send(res, 200, { url, file, inline });
  }

  // The Releases page's "Fill in releases": the agent reads the threads of done and planned tickets without one.
  if (parts[1] === "releases" && parts[2] === "fill" && m === "POST") {
    if (job.running) return send(res, 409, { error: "A sync is running. Try again when it's finished." });
    const { project } = await json(req);
    const list = project ? [projectById(project)].filter(Boolean) : PROJECTS;
    if (!list.length) return send(res, 400, { error: `Unknown project "${project}".` });
    startFill(list).catch(() => {});
    return send(res, 202, jobSummary());
  }

  if (parts[1] === "paste" && m === "POST") {
    if (job.running) return send(res, 409, { error: "A sync is running. Try again when it's finished." });
    const { text, author, kind, project } = await json(req);
    if (!text || !text.trim()) return send(res, 400, { error: "Paste some text first." });
    if (!projectById(project)) return send(res, 400, { error: "Pick the project this feedback is about." });
    addPasted({ project, text: text.trim(), author: (author || "").trim(), kind });
    return send(res, 202, jobSummary());
  }

  // The settings page: projects and sources, triage, hand-off, and what can only be set in config.json.
  // ("claude" is the old name of "triage".)
  if (parts[1] === "settings" && !parts[2] && m === "GET") return send(res, 200, settingsView());
  if (parts[1] === "settings" && (parts[2] === "triage" || parts[2] === "claude") && m === "PUT") {
    saveTriage(await json(req), { busy: job.running });
    return send(res, 200, settingsView());
  }
  if (parts[1] === "settings" && parts[2] === "handoff" && m === "PUT") {
    saveHandoff(await json(req));
    return send(res, 200, settingsView());
  }
  if (parts[1] === "settings" && parts[2] === "autosync" && m === "PUT") {
    saveAutoSync(await json(req));
    return send(res, 200, settingsView());
  }
  if (parts[1] === "settings" && parts[2] === "notify" && m === "PUT") {
    saveNotify(await json(req));
    return send(res, 200, settingsView());
  }
  // The Test button: sends a made-up result to one webhook, saved or not.
  if (parts[1] === "notify" && parts[2] === "test" && m === "POST") {
    const b = await json(req);
    try { return send(res, 200, await sendTest(b.webhook || {}, b.deskUrl)); }
    catch (e) { return send(res, e.status || 502, { error: e.name === "TimeoutError" ? "No answer in 10 seconds." : e.message }); }
  }
  if (parts[1] === "projects" && parts[2] && !parts[3]) {
    if (m === "PUT") { saveProject(parts[2], await json(req), { busy: job.running }); return send(res, 200, settingsView()); }
    if (m === "DELETE") { deleteProject(parts[2], { busy: job.running }); return send(res, 200, settingsView()); }
  }
  if (parts[1] === "sources" && parts[2] === "check" && m === "POST") return send(res, 200, await checkSource(await json(req)));
  // Which agents are on this computer and signed in, with how to install or sign in to each (the setup page).
  if (parts[1] === "agents" && m === "GET") return send(res, 200, await agentChecks());
  // Who can open the desk (Settings → Other devices): a password, and the network or only this computer.
  if (parts[1] === "access" && m === "POST") return changeAccess(req, res, await json(req));
  // Who triage would run as: the agent's own login check, with the desk's settings. ("claude" is the old path.)
  if ((parts[1] === "agent" || parts[1] === "claude") && parts[2] === "status" && m === "GET") {
    const s = triageSettings(), agent = AGENTS[s.agent];
    const dir = s.configDir && agent.configDir ? home(s.configDir) : null;
    if (!agent.status) return send(res, 200, { ok: null, agent: agent.label, error: `${agent.label} has no way to say who it's signed in as. A sync will tell.`, configDir: dir });
    const a = await agentStatus(s);
    if (!a) return send(res, 200, { ok: false, agent: agent.label, error: `Couldn't ask ${agent.label} ("${s.command}"). Is it installed on this computer?`, configDir: dir });
    return send(res, 200, { ok: !!a.loggedIn, agent: agent.label, who: a.who || null, signIn: a.loggedIn ? null : signIn(s), configDir: dir });
  }

  return send(res, 404, { error: "Unknown API route" });
}

function serveFile(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, "Not found", "text/plain");
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
  fs.createReadStream(file).pipe(res);
}

// What the login page needs before anyone has logged in.
const OPEN_FILES = new Set(["/login", "/login.html", "/login.js", "/style.css", "/favicon.svg", "/mark-quiet.svg"]);
// And what a new desk on the network shows until someone with the code from its log has chosen a password.
const SETUP_FILES = new Set(["/setup", "/setup.js", "/style.css", "/favicon.svg", "/mark-quiet.svg"]);

async function changeAccess(req, res, { network, password, current }) {
  if (demo.on) return send(res, 400, { error: "The demo stays on this computer." });
  let cookies = [];
  if (network !== undefined && hostFrom) return send(res, 409, { error: `The address to listen on is set in ${hostFrom}. Change it there and restart the desk.` });
  if (password || !(network === false || auth.needsLogin())) {
    const r = await auth.setPassword(req, password, current);
    if (r.status !== 200) return send(res, r.status, { error: r.error });
    cookies = r.cookies;
  }
  const host = network === undefined ? config.host : network ? "0.0.0.0" : "127.0.0.1";
  const moves = host !== config.host;
  // Answer first, over the address the browser came by, then listen on the other one.
  if (moves) res.on("finish", () => moveTo(host));
  return send(res, 200, { ok: true, moves }, "application/json", { ...(cookies.length ? { "Set-Cookie": cookies } : {}), ...(moves ? { Connection: "close" } : {}) });
}

async function loginRoutes(req, res, url) {
  if (url.pathname === "/api/claim" && req.method === "POST") {
    const { code, password } = await json(req);
    const r = await auth.claim(req, code, password);
    if (r.status !== 200) return send(res, r.status, { error: r.error });
    console.log("The desk has a password now.");
    return send(res, 200, { ok: true }, "application/json", { "Set-Cookie": r.cookies });
  }
  if (auth.claiming()) return false;
  if (url.pathname === "/api/login" && req.method === "POST") {
    if (!auth.needsLogin()) return send(res, 200, { ok: true });
    const { password } = await json(req);
    const r = await auth.login(req, password);
    if (r.status !== 200) return send(res, r.status, { error: r.error });
    return send(res, 200, { ok: true }, "application/json", { "Set-Cookie": r.cookies });
  }
  if (url.pathname === "/api/logout" && req.method === "POST") {
    return send(res, 200, { ok: true }, "application/json", { "Set-Cookie": auth.logout(req) });
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  // Every answer: no framing by other sites, no guessing of content types, no referrer leaking ticket URLs.
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  try {
    const refused = auth.checkRequest(req);
    if (refused) return send(res, 403, { error: refused });
    if ((await loginRoutes(req, res, url)) !== false) return;
    if (auth.claiming()) {
      if (url.pathname.startsWith("/fonts/") || (SETUP_FILES.has(url.pathname) && url.pathname !== "/setup")) return serveFile(res, path.join(PUBLIC, path.normalize(url.pathname)));
      if (url.pathname === "/setup") return serveFile(res, path.join(PUBLIC, "setup.html"));
      if (url.pathname.startsWith("/api/")) return send(res, 401, { error: "This desk isn't set up yet. Open it in a browser.", login: true });
      return send(res, 303, "", "text/plain", { Location: "/setup" });
    }
    if (url.pathname === "/setup") return send(res, 303, "", "text/plain", { Location: "/" });
    if (!auth.loggedIn(req) && !OPEN_FILES.has(url.pathname) && !url.pathname.startsWith("/fonts/")) {
      if (url.pathname.startsWith("/api/")) return send(res, 401, { error: "Log in first.", login: true });
      return send(res, 303, "", "text/plain", { Location: "/login" + (url.pathname === "/" ? "" : `?next=${encodeURIComponent(url.pathname + url.search)}`) });
    }
    const renewed = auth.renewCookie(req);
    if (renewed) res.setHeader("Set-Cookie", renewed);
    if (url.pathname === "/login") return serveFile(res, path.join(PUBLIC, "login.html"));
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (url.pathname.startsWith("/img/")) {
      const file = path.normalize(path.join(IMAGES, decodeURIComponent(url.pathname.slice(5))));
      if (!file.startsWith(IMAGES)) return send(res, 403, "Forbidden", "text/plain");
      return serveFile(res, file);
    }
    // Saved briefs, for a coding agent on another computer (POST /api/handoff gives the link).
    if (url.pathname.startsWith("/briefs/")) {
      const dir = path.join(DATA, "briefs");
      const file = path.normalize(path.join(dir, decodeURIComponent(url.pathname.slice(8))));
      if (!file.startsWith(dir + path.sep) || path.extname(file) !== ".md") return send(res, 403, "Forbidden", "text/plain");
      return serveFile(res, file);
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC)) return send(res, 403, "Forbidden", "text/plain");
    return serveFile(res, file);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.message });
  }
});

// What the port being taken, or not allowed, means and what to do about it, instead of a stack trace.
function listenProblem(e) {
  if (e.code === "EADDRINUSE") return `Port ${config.port} is in use: by this desk, already running in another window, or by another program. Close that one, or give this desk another port: "port": ${config.port + 1} in config.json, or PORT=${config.port + 1} in the environment.`;
  if (e.code === "EACCES") return `This computer doesn't let the desk use port ${config.port}. Give it another one: "port": 4321 in config.json, or PORT=4321 in the environment.`;
  if (e.code === "EADDRNOTAVAIL") return `This computer doesn't have the address ${config.host}. Set "host" in config.json (or HOST) to 127.0.0.1 for this computer only, or 0.0.0.0 for the network.`;
  return `The desk couldn't start listening: ${e.message}`;
}
function listen(host) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, host, () => { server.off("error", reject); resolve(); });
  });
}
// Settings opened the desk to the network, or closed it: listen on the other address, without a restart. When that
// doesn't work, the desk goes on as it was.
async function moveTo(host) {
  const before = config.host;
  const closed = new Promise((resolve) => server.close(resolve));
  // What's still open after a moment is cut off; not later, when new ones have come in on the new address.
  const cut = setTimeout(() => server.closeAllConnections(), 300);
  await closed;
  clearTimeout(cut);
  try { await listen(host); config.host = host; saveAccess({ host }); }
  catch (e) {
    console.error(`${listenProblem(e)} The desk stays on ${before}.`);
    await listen(before).catch((err) => { console.error(listenProblem(err)); process.exit(1); });
    return;
  }
  sayWhere();
}
function sayWhere() {
  const { addresses, docker, localOnly } = auth.describe();
  console.log(`Feedbackkeeper running at http://${localOnly || config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port}`);
  if (!localOnly) console.log(docker ? `From other devices: http://<this computer's address>:${config.port}` : `From other devices: ${addresses.join(" or ") || `http://<this computer's address>:${config.port}`}`);
}

try { await listen(config.host); }
catch (e) { console.error(listenProblem(e)); process.exit(1); }
startScheduler();
sayWhere();
if (auth.needsLogin()) console.log("Password: on");
if (auth.openOnNetwork()) console.log("No password: anyone who can reach this address can use the desk (FEEDBACKKEEPER_NO_PASSWORD).");
if (auth.claiming()) console.log(`\nThis desk has no password yet, so it shows only its setup page. Open it in a browser and give this code:\n\n    Setup code: ${auth.setupCode()}\n`);
console.log(`Data folder: ${DATA}`);
