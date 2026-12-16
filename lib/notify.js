// Webhooks: after a sync, tell chat or a script what's new (new tickets, new messages on tickets, status
// suggestions) or that the sync failed. Set on the Settings page, saved in data/settings.json ("notify").
//
//   "notify": { "webhooks": [ { "url": "https://hooks.slack.com/…", "format": "slack" },
//                             { "url": "https://example.com/hook", "format": "json", "secret": "…" } ],
//               "events": ["created", "updated", "suggestions", "failed"], "manual": false, "deskUrl": "http://nas:4321" }
//
// format: json (the whole result, signed with the secret if there is one), slack (also Mattermost and Google
// Chat), discord, or ntfy. A webhook that fails is logged and never stops a sync.
import crypto from "node:crypto";
import { settings, saveSettings, projectById } from "./settings.js";
import { store } from "./store.js";
import { demo } from "./demo.js";

export const FORMATS = { json: "JSON", slack: "Slack, Mattermost or Google Chat", discord: "Discord", ntfy: "ntfy" };
export const EVENTS = { created: "New tickets", updated: "New messages on tickets", suggestions: "Status suggestions", failed: "Failed syncs" };
const DEFAULT_EVENTS = ["created", "updated", "suggestions", "failed"];
const MAX_HOOKS = 5, LISTED = 10, TIMEOUT = 10_000;
const TYPES = { bug: "Bug", change: "Change", feature: "New feature" };
const SHAPE = { bug: "◆", change: "●", feature: "▲" };
const STATUSES = { open: "Open", needs_info: "Needs info", planned: "Planned", done: "Done", upstream: "Upstream", wont_do: "Won't do" };

const fail = (status, message) => Object.assign(new Error(message), { status });

export function notifySettings() {
  const own = settings.notify || {};
  return {
    webhooks: (own.webhooks || []).filter((h) => h?.url).map((h) => ({ url: h.url, format: FORMATS[h.format] ? h.format : "json", secret: h.secret || "" })),
    events: Array.isArray(own.events) ? own.events.filter((e) => EVENTS[e]) : DEFAULT_EVENTS,
    manual: !!own.manual,
    deskUrl: own.deskUrl || "",
  };
}

export function checkUrl(raw, what = "The webhook") {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { throw fail(400, `${what} needs a full address, like https://example.com/hook.`); }
  if (!/^https?:$/.test(u.protocol)) throw fail(400, `${what} must start with https:// or http://.`);
  if (u.username || u.password) throw fail(400, `${what} can't have a user name or password in it; put a secret in the URL's path or use the JSON format's secret.`);
  return u.href;
}

export function cleanHook(h) {
  const format = String(h?.format || "json");
  if (!FORMATS[format]) throw fail(400, `"${format}" isn't one of ${Object.keys(FORMATS).join(", ")}.`);
  const secret = String(h?.secret || "").trim().slice(0, 200);
  return { url: checkUrl(h?.url), format, ...(format === "json" && secret ? { secret } : {}) };
}

export function saveNotify(body) {
  const hooks = (Array.isArray(body.webhooks) ? body.webhooks : []).filter((h) => String(h?.url || "").trim());
  if (hooks.length > MAX_HOOKS) throw fail(400, `Up to ${MAX_HOOKS} webhooks.`);
  const events = (Array.isArray(body.events) ? body.events : []).map(String);
  const bad = events.find((e) => !EVENTS[e]);
  if (bad) throw fail(400, `"${bad}" isn't one of ${Object.keys(EVENTS).join(", ")}.`);
  const deskUrl = String(body.deskUrl || "").trim() ? checkUrl(body.deskUrl, "The desk's address").replace(/\/+$/, "") : "";
  settings.notify = { webhooks: hooks.map(cleanHook), events, manual: !!body.manual, ...(deskUrl ? { deskUrl } : {}) };
  saveSettings();
  return notifySettings();
}

// What happened in a sync, as data: the payload of the json format and what the others are written from.
export function summary(job, { auto = false, deskUrl = "" } = {}) {
  const link = (id) => (deskUrl ? `${deskUrl}/#t=${encodeURIComponent(id)}` : "");
  const ticket = (id) => {
    const it = store.db.items[id];
    if (!it) return null;
    return { id, title: it.title, type: it.type, status: it.status, project: it.project, projectName: projectById(it.project)?.name || it.project,
      ...(it.source?.url ? { source: it.source.url } : {}), ...(deskUrl ? { url: link(id) } : {}) };
  };
  const r = job.result || {};
  return {
    event: "sync", auto, startedAt: job.startedAt, finishedAt: job.finishedAt || new Date().toISOString(),
    created: (r.created || []).map(ticket).filter(Boolean),
    updated: (r.updated || []).filter((id) => !(r.created || []).includes(id)).map(ticket).filter(Boolean),
    suggestions: (r.suggestions || []).map((s) => { const [id, status] = String(s).split(" → "); const t = ticket(id); return t && { ...t, suggested: status }; }).filter(Boolean),
    failed: job.error || null,
    problems: job.problems || [],
    ...(deskUrl ? { desk: deskUrl } : {}),
  };
}

// The parts of a summary these events ask for; null when there's nothing to say.
export function pick(s, events) {
  const out = { ...s };
  for (const k of ["created", "updated", "suggestions"]) if (!events.includes(k)) out[k] = [];
  if (!events.includes("failed")) { out.failed = null; out.problems = []; }
  const any = out.created.length || out.updated.length || out.suggestions.length || out.failed || out.problems.length;
  return any ? out : null;
}

function headline(s) {
  const n = (k, one, many) => (s[k].length ? `${s[k].length} ${s[k].length === 1 ? one : many}` : "");
  const parts = [n("created", "new ticket", "new tickets"), n("updated", "ticket with new messages", "tickets with new messages"),
    n("suggestions", "status suggestion", "status suggestions")].filter(Boolean);
  if (s.failed) return `Sync stopped: ${s.failed}`;
  return parts.join(", ") || "Sync had problems";
}

// One line per ticket, through esc (each chat's escaping) and a link maker.
function lines(s, esc, linkTo) {
  const row = (t, extra = "") => {
    const title = esc(`${SHAPE[t.type] || "•"} ${t.id} ${t.title}`);
    return `${t.url ? linkTo(t.url, title) : title} (${esc(t.projectName)}${extra})`;
  };
  const out = [];
  const list = (label, arr, extra) => {
    if (!arr.length) return;
    out.push(label);
    for (const t of arr.slice(0, LISTED)) out.push(`- ${row(t, extra ? extra(t) : "")}`);
    if (arr.length > LISTED) out.push(`- and ${arr.length - LISTED} more`);
  };
  list("New:", s.created, (t) => `, ${TYPES[t.type] || t.type}`);
  list("New messages:", s.updated);
  list("Status suggestions:", s.suggestions, (t) => `: ${STATUSES[t.status] || t.status} → ${STATUSES[t.suggested] || t.suggested}`);
  if (s.failed) out.push(esc(`Stopped: ${s.failed}`));
  for (const p of s.problems.slice(0, LISTED)) out.push(esc(`Problem: ${p}`));
  if (s.desk) out.push(linkTo(s.desk, "Open the desk"));
  return out;
}

const slackEsc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Discord: no pings from what users wrote, and no markdown tricks in titles.
const discordEsc = (t) => String(t).replace(/([\\*_~`|>\[\]()#-])/g, "\\$1").replace(/@/g, "@\u200b");

// The request for one webhook: { body, headers }.
export function render(format, s, secret = "") {
  const title = `Feedbackkeeper: ${headline(s)}`;
  if (format === "slack") {
    return { body: JSON.stringify({ text: [`*${slackEsc(title)}*`, ...lines(s, slackEsc, (u, t) => `<${u}|${t}>`)].join("\n") }), headers: { "Content-Type": "application/json" } };
  }
  if (format === "discord") {
    let content = [`**${discordEsc(title)}**`, ...lines(s, discordEsc, (u, t) => `[${t}](<${u}>)`)].join("\n");
    if (content.length > 1900) content = content.slice(0, 1900) + "\n…";
    return { body: JSON.stringify({ content, allowed_mentions: { parse: [] } }), headers: { "Content-Type": "application/json" } };
  }
  if (format === "ntfy") {
    // ntfy takes the title in a header (ASCII only), the message as the body, and opens Click when tapped.
    const plain = (t) => String(t);
    const headers = { "Content-Type": "text/plain; charset=utf-8", Title: `Feedbackkeeper: ${headline(s)}`.replace(/[^\x20-\x7e]/g, "").slice(0, 200),
      Tags: s.failed ? "warning" : "speech_balloon", ...(s.failed ? { Priority: "high" } : {}) };
    if (s.desk) headers.Click = s.desk;
    return { body: lines(s, plain, (u, t) => t).join("\n") || headline(s), headers };
  }
  const body = JSON.stringify({ ...s, title });
  const headers = { "Content-Type": "application/json", "X-Feedbackkeeper-Event": s.event };
  if (secret) headers["X-Feedbackkeeper-Signature"] = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
  return { body, headers };
}

export async function send(hook, s) {
  const { body, headers } = render(hook.format, s, hook.secret);
  let res;
  try { res = await fetch(hook.url, { method: "POST", body, headers: { "User-Agent": "Feedbackkeeper", ...headers }, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" }); }
  catch (e) {
    if (e.name === "TimeoutError") throw e;
    // fetch says "fetch failed"; the reason is in its cause (ENOTFOUND, ECONNREFUSED, a certificate, a redirect).
    throw new Error(`couldn't reach ${new URL(hook.url).host}: ${e.cause?.code || e.cause?.message || e.message}`);
  }
  if (!res.ok) throw new Error(`${new URL(hook.url).host} answered ${res.status}${res.statusText ? " " + res.statusText : ""}`);
}

// The failure last told about, so a source that stays broken doesn't send the same news every sync.
let lastFailure = null;

// After a sync: send what the chosen events ask for, to every webhook. Never throws.
export async function afterSync(job, { auto = false, log = () => {} } = {}) {
  const n = notifySettings();
  if (!n.webhooks.length || (!auto && !n.manual)) return;
  const s = pick(summary(job, { auto, deskUrl: n.deskUrl }), n.events);
  if (!s) { lastFailure = null; return; }
  const failure = s.failed || s.problems.length ? JSON.stringify([s.failed, s.problems]) : null;
  if (failure && failure === lastFailure && !s.created.length && !s.updated.length && !s.suggestions.length) return;
  lastFailure = failure;
  if (demo.on) { log(`Webhooks: the demo sends nothing (${n.webhooks.length} set).`); return; }
  await Promise.all(n.webhooks.map((h) => send(h, s).then(
    () => log(`Webhook ${new URL(h.url).host}: sent.`),
    (e) => log(`Webhook ${new URL(h.url).host}: failed — ${e.name === "TimeoutError" ? "no answer in 10 seconds" : e.message}`))));
}

// The Settings page's Test button: a made-up result, so you can see how it looks.
export async function sendTest(raw, deskUrl = "") {
  const hook = cleanHook(raw);
  if (demo.on) throw fail(400, "The demo doesn't send anything.");
  const desk = String(deskUrl || "").trim() ? checkUrl(deskUrl, "The desk's address").replace(/\/+$/, "") : "";
  const t = (id, title, type, status) => ({ id, title, type, status, project: "example", projectName: "Example", ...(desk ? { url: `${desk}/#t=${id}` } : {}) });
  const s = { event: "test", auto: false, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    created: [t("ex-001", "A test ticket from Feedbackkeeper", "bug", "open")], updated: [], suggestions: [], failed: null, problems: [], ...(desk ? { desk } : {}) };
  await send(hook, s);
  return { ok: true };
}

export function resetForTests() { lastFailure = null; }
