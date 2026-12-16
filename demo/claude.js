#!/usr/bin/env node
// The demo's stand-in for the Claude CLI: answers like `claude -p --output-format json` with the triage written
// down in demo/seed.js, so the demo shows real tickets without an account, a network or any cost. Feedback you
// paste in the demo gets a rough guess from keywords. It never calls anything.
import { HISTORY, INCOMING } from "./seed.js";

const args = process.argv.slice(2);
if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "demo", email: "demo@example.com", orgName: "Demo (no Claude is asked)" }));
  process.exit(0);
}

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
// Filling in releases (the Releases page's button): the first version each ticket's threadStatus names.
if (prompt.includes("# Tickets without a release")) {
  const tickets = JSON.parse(prompt.split("# Tickets without a release")[1].split("Answer with")[0]);
  const releases = tickets.map((t) => ({ id: t.id, release: (/\b\d+\.\d+(?:\.\d+)?\b/.exec(t.threadStatus) || [""])[0] })).filter((r) => r.release);
  process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: { releases }, total_cost_usd: 0 }));
  process.exit(0);
}
const section = prompt.split("# New messages")[1] || "[]";
const messages = JSON.parse(section.slice(section.indexOf("["), section.lastIndexOf("]") + 1));

// A message is recognised by its author and the start of its text (keys depend on settings, these don't).
const seed = [...HISTORY, ...INCOMING.flat()];
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 60);
// (A review's text starts with its rating, so the seed's text is looked for anywhere in it.)
const find = (m) => seed.find((e) => e.author === m.author && String(m.text).replace(/\s+/g, " ").includes(norm(e.text).slice(0, 40)));
// The tickets the desk sent, to join a message to one by its title (a review isn't a reply to anything).
const existing = (() => { try { return JSON.parse(prompt.split("# Existing tickets")[1].split("# New messages")[0]); } catch { return []; } })();

// Pasted feedback: a guess from its words, good enough to show what a ticket looks like.
function guess(m) {
  const text = String(m.text).trim();
  const type = /\b(crash|bug|broken|wrong|error|fails?|doesn'?t|can'?t|won'?t|stuck|freez)/i.test(text) ? "bug"
    : /\b(add|would be (nice|great)|could (it|you)|wish|feature|support for|please)/i.test(text) ? "feature" : "change";
  const first = text.split(/(?<=[.!?])\s|\n/)[0].replace(/[.!?]+$/, "");
  const title = first.length > 80 ? first.slice(0, 77).replace(/\s+\S*$/, "") + "…" : first;
  return { type, area: "General", tags: [], title: title || "Pasted feedback", status: "open",
    summary: text.length > 240 ? text.slice(0, 237) + "…" : text,
    threadStatus: "Pasted into the demo. (The demo guesses from keywords; the real desk asks Claude.)", task: "", criteria: [] };
}

const out = { report: "", updates: [], creates: [], skipped: [] };
const createdFor = new Map(); // key of a message filed in this batch -> its create
const updateFor = new Map();  // ticket id -> its update

for (const m of messages) {
  const e = find(m);
  if (!e) { const c = { ...guess(m), posts: [{ key: m.key, gist: guess(m).summary.slice(0, 120) }] }; out.creates.push(c); createdFor.set(m.key, c); continue; }
  const t = e.t;
  if (t.skip) { out.skipped.push({ key: m.key, reason: t.skip }); continue; }
  if (t.create) {
    const c = { ...t.create, posts: [{ key: m.key, gist: t.gist }] };
    out.creates.push(c); createdFor.set(m.key, c); continue;
  }
  // A follow-up: to a ticket that exists already, or to one filed earlier in this same batch.
  const extra = { ...(t.status ? { status: t.status } : {}), ...(t.threadStatus ? { threadStatus: t.threadStatus } : {}) };
  const target = m.replyToTicket || (t.joins && existing.find((x) => x.title === t.joins)?.id);
  if (target) {
    const u = updateFor.get(target) || { id: target, posts: [] };
    u.posts.push({ key: m.key, gist: t.gist });
    Object.assign(u, extra, t.statusReason ? { statusReason: t.statusReason } : {});
    if (!updateFor.has(u.id)) { updateFor.set(u.id, u); out.updates.push(u); }
    continue;
  }
  const parent = createdFor.get(m.replyTo) || (t.joins && out.creates.find((c) => c.title === t.joins));
  if (parent) { parent.posts.push({ key: m.key, gist: t.gist }); Object.assign(parent, extra); createdFor.set(m.key, parent); continue; }
  out.skipped.push({ key: m.key, reason: "Demo: no ticket to add this to." });
}
out.report = `Demo triage: ${out.creates.length} new ticket(s), ${out.updates.length} updated.`;
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: out, total_cost_usd: 0 }));
