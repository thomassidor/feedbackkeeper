// Fixing the agent's filing by hand: merging a duplicate ticket into another, and moving a message to another
// ticket. Both stay within one project. A ticket that's merged away (or loses its last message) is removed, and
// db.merged remembers where it went, so links to it (#t=ta-012, webhook messages) open the ticket it went into.
import { store } from "./store.js";
import { tidy } from "./triage.js";

function fail(status, message) { return Object.assign(new Error(message), { status }); }

function pair(fromId, toId) {
  const from = store.db.items[fromId], to = store.db.items[toId];
  if (!from) throw fail(404, `No ticket ${fromId}.`);
  if (!to) throw fail(400, `No ticket ${toId}.`);
  if (from === to) throw fail(400, "Pick another ticket.");
  if (from.project !== to.project) throw fail(400, "Tickets of different projects can't be combined.");
  return { from, to };
}

function remove(from, to) {
  delete store.db.items[from.id];
  store.db.merged = store.db.merged || {};
  store.db.merged[from.id] = to.id;
  // Earlier tickets merged into this one now point at where it went.
  for (const [k, v] of Object.entries(store.db.merged)) if (v === from.id) store.db.merged[k] = to.id;
}

// Everything from one ticket goes into the other: messages, images, tags and notes. What you set on the ticket
// that stays (type, status, release) stays; a release it lacks comes from the other one.
export function mergeTickets(fromId, toId) {
  const { from, to } = pair(fromId, toId);
  const now = new Date().toISOString();
  const have = new Set(to.posts.map((p) => p.key));
  to.posts.push(...(from.posts || []).filter((p) => !have.has(p.key)));
  const imgs = new Set((to.images || []).map((i) => i.url || i.assetFile));
  to.images = [...(to.images || []), ...(from.images || []).filter((i) => !imgs.has(i.url || i.assetFile))];
  to.tags = [...new Set([...(to.tags || []), ...(from.tags || [])])];
  const notes = [to.notes, from.notes].map((n) => String(n || "").trim()).filter(Boolean);
  to.notes = notes.length > 1 ? `${notes[0]}\n\nFrom ${from.id} (${from.title}):\n${notes[1]}` : notes[0] || "";
  if (!to.release && from.release) to.release = from.release;
  to.queued = !!(to.queued || from.queued);
  // The task it went into goes along, unless the ticket that stays is in one itself.
  if (!to.handoff && from.handoff) Object.assign(to, { handoff: from.handoff, handedOffAt: from.handedOffAt, queued: false });
  const firsts = [to.firstPost, from.firstPost].filter((n) => n != null);
  to.firstPost = firsts.length ? Math.min(...firsts) : null;
  tidy(to, now);
  remove(from, to);
  store.saveDb();
  return to;
}

// One message from a ticket to another. Its images go with it. A ticket left without messages is removed.
export function moveMessage(fromId, key, toId) {
  const { from, to } = pair(fromId, toId);
  const post = (from.posts || []).find((p) => p.key === key);
  if (!post) throw fail(400, `${from.id} has no message ${key}.`);
  const now = new Date().toISOString();
  from.posts = from.posts.filter((p) => p.key !== key);
  const moving = (from.images || []).filter((i) => i.postKey === key);
  from.images = (from.images || []).filter((i) => i.postKey !== key);
  if (!to.posts.some((p) => p.key === key)) to.posts.push(post);
  const imgs = new Set((to.images || []).map((i) => i.url || i.assetFile));
  to.images = [...(to.images || []), ...moving.filter((i) => !imgs.has(i.url || i.assetFile))];
  tidy(to, now);
  let removed = false;
  if (!from.posts.length) { remove(from, to); removed = true; } else tidy(from, now);
  store.saveDb();
  return { from: removed ? null : from, to };
}
