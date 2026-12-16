// What every source type shares: the context a fetch runs in, and the shape of a cached message.
import crypto from "node:crypto";

export const trimBase = (u) => String(u || "").trim().replace(/\/+$/, "");

// ctx: what a source's fetch gets, with the store (passed in, so source modules don't load it themselves and
// settings.js, which loads them, always loads before the store). key() builds message keys ("<keyPrefix><source id>:<rest>"), so a project's
// messages never collide with another project's or another source's.
export function context(project, source, state, log, store) {
  // "My App forum", or "My App forum (bugs)" when the project has several sources of that kind.
  const kind = kindOf(source.type);
  const twin = project.sources.some((s) => s !== source && s.enabled !== false && kindOf(s.type) === kind);
  const name = `${project.name} ${source.name || TYPE_LABEL[source.type] || KIND_LABEL[kind] || source.type}${!source.name && twin ? ` (${source.id})` : ""}`;
  return {
    project, source, state, name, store,
    log: (line) => log(`${name}: ${line}`),
    key: (rest) => `${project.keyPrefix}${source.id}:${rest}`,
  };
}

export const KIND_LABEL = { discourse: "forum", github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", appstore: "App Store",
  googleplay: "Google Play", discord: "Discord", pasted: "pasted" };
// Types named apart from their kind.
const TYPE_LABEL = { "github-discussions": "GitHub Discussions" };
export const kindOf = (type) => String(type || "").split("-")[0];

// A cached message. The fields every message has; each source adds its own (title, state, labels, topic…).
// Optional and shown in the desk: ref, a short label for the post ("★★☆☆☆ · v2.3"), and origin (and originUrl),
// what a ticket that starts with it came from ("App Store review").
export function message(ctx, fields) {
  const dev = String(ctx.source.developer || "").toLowerCase();
  const m = {
    project: ctx.project.id, source: ctx.source.id, kind: kindOf(ctx.source.type),
    role: dev && String(fields.author || "").toLowerCase() === dev ? "developer" : "reporter",
    replyTo: null, replyToKey: null, images: [], ...fields,
  };
  // Messages from before the source's start date are kept for context but not triaged.
  if (ctx.source.since && m.date && m.date < ctx.source.since) { m.triaged = true; m.skipReason = "Before the source's start date"; }
  return m;
}

// Images in markdown or HTML: ![alt](url) and <img src="url">. Relative URLs go through resolve(); a URL it
// can't make absolute is left out. The local file name comes from a hash of the URL.
export const image = (prefix, url, alt) =>
  ({ code: `${prefix}-${crypto.createHash("sha1").update(url).digest("hex").slice(0, 16)}`, alt: alt || "", url, file: null, w: null, h: null });
export function markdownImages(body, prefix, resolve = (u) => u) {
  const out = [], seen = new Set();
  const add = (alt, raw) => {
    const url = /^https?:\/\//.test(raw) ? raw : resolve(raw);
    if (!url || !/^https?:\/\//.test(url) || seen.has(url)) return;
    seen.add(url);
    out.push(image(prefix, url, alt));
  };
  for (const m of (body || "").matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) add(m[1], m[2]);
  for (const m of (body || "").matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) add((m[0].match(/\balt="([^"]*)"/i) || [])[1], m[1]);
  return out;
}

export const sinceOf = (...dates) => dates.filter(Boolean).sort().pop() || null;
