// Discourse forums, through their public JSON API: one topic (a support thread), every topic in a category,
// or every topic with a tag. Every post is cached in data/messages.json; triage picks up the untriaged ones.
import { get } from "../http.js";
import { postImages, toText } from "../html.js";
import { message, sinceOf, trimBase } from "./common.js";

const MAX_PAGES = 40;     // topic-list pages read per sync (30 topics each)

// The postIds of this source's cached posts, so each post is fetched once.
function knownPosts(ctx) {
  const known = new Set();
  for (const m of Object.values(ctx.store.messages)) if (m.project === ctx.project.id && m.source === ctx.source.id && m.postId) known.add(m.postId);
  return known;
}

function toMessage(ctx, topic, p, { multi, lastPostNumber }) {
  const base = trimBase(ctx.source.base);
  const n = p.post_number, id = topic.id;
  const key = (k) => ctx.key(multi ? `${id}-${k}` : k);
  // In a category, a post that replies to nobody in particular continues its topic: link it to the first post.
  const parent = p.reply_to_post_number || (multi && n > 1 ? 1 : null);
  const m = message(ctx, {
    key: key(n), n, postId: p.id,
    ...(multi ? { topic: id, title: topic.title } : {}),
    author: p.username,
    date: p.created_at, updatedAt: p.updated_at,
    url: `${base}/t/${id}/${n}`, rawUrl: `${base}/raw/${id}/${n}`,
    replyTo: p.reply_to_post_number || null, replyToKey: parent ? key(parent) : null,
    text: (p.raw && p.raw.trim()) || toText(p.cooked || ""),
    images: postImages(p.cooked || "").map((im) => ({ ...im, url: `${base}/uploads/short-url/${im.code}`, file: im.code })),
  });
  // Posts up to lastPostNumber were triaged before (by an older version, or before this source was added).
  if (n <= (lastPostNumber || 0)) m.triaged = true;
  else if (m.triaged !== true) m.triaged = false;
  return m;
}

// Caches a topic's posts that aren't cached yet. Returns the topic as Discourse describes it.
async function readTopic(ctx, id, known, opts, topic = null) {
  const base = trimBase(ctx.source.base);
  topic = topic || await get(`${base}/t/${id}.json`);
  const ids = topic.post_stream.stream.filter((pid) => !known.has(pid));
  for (let i = 0; i < ids.length; i += 20) {
    const q = ids.slice(i, i + 20).map((pid) => `post_ids[]=${pid}`).join("&");
    const res = await get(`${base}/t/${id}/posts.json?${q}&include_raw=true`);
    for (const p of res.post_stream.posts) {
      ctx.store.putMessage(toMessage(ctx, topic, p, opts));
      known.add(p.id);
    }
    if (!opts.multi) ctx.log(`cached ${Math.min(i + 20, ids.length)} of ${ids.length}`);
  }
  return { topic, fresh: ids.length };
}

async function fetchTopic(ctx) {
  const { source, state } = ctx;
  const base = trimBase(source.base);
  ctx.log(`reading topic ${source.topicId}…`);
  const known = knownPosts(ctx);
  const topic = await get(`${base}/t/${source.topicId}.json`);
  if (topic.title) state.title = topic.title;
  state.url = `${base}/t/${topic.slug || "-"}/${source.topicId}`;
  const cached = topic.post_stream.stream.filter((pid) => !known.has(pid)).length;
  ctx.log(`${topic.highest_post_number} posts in the thread, ${cached} not cached yet.`);
  const { fresh } = cached ? await readTopic(ctx, source.topicId, known, { multi: false, lastPostNumber: state.lastPostNumber }, topic) : { fresh: 0 };
  state.lastImportedAt = new Date().toISOString();
  ctx.store.saveMessages();
  return fresh;
}

// A category or tag: page through its topic list (most recently active first) until the topics are older than
// the last sync, and read each topic whose post count changed.
async function fetchList(ctx, listPath, describe) {
  const { source, state } = ctx;
  const base = trimBase(source.base);
  const started = new Date().toISOString();
  await describe(base);
  const stopAt = sinceOf(state.lastSyncedAt, source.since);
  ctx.log(`reading ${state.title || listPath}${stopAt ? " active since " + stopAt.slice(0, 16).replace("T", " ") : ""}…`);
  state.topics = state.topics || {};
  const changed = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await get(`${base}${listPath}.json${page ? `?page=${page}` : ""}`);
    const topics = res.topic_list?.topics || [];
    let older = false;
    for (const t of topics) {
      const active = t.bumped_at || t.last_posted_at || t.created_at;
      // Pinned topics come first whatever their age; the rest are newest first.
      if (stopAt && active < stopAt) { if (!t.pinned) older = true; continue; }
      if (state.topics[t.id] !== t.highest_post_number) changed.push(t);
    }
    if (older || !topics.length || !res.topic_list.more_topics_url) break;
    if (page === MAX_PAGES - 1) ctx.log(`stopped after ${MAX_PAGES} pages of topics; the rest are read on the next sync.`);
  }
  ctx.log(`${changed.length} topic(s) with new posts.`);
  const known = knownPosts(ctx);
  let fresh = 0;
  for (const t of changed) {
    const { topic, fresh: n } = await readTopic(ctx, t.id, known, { multi: true });
    state.topics[t.id] = topic.highest_post_number;
    fresh += n;
  }
  state.lastSyncedAt = started;
  ctx.store.saveMessages();
  if (fresh) ctx.log(`cached ${fresh} new post(s).`);
  return fresh;
}

const parse = (url) => { try { return new URL(url); } catch { return null; } };

export const discourseTopic = {
  label: "Discourse topic",
  help: "One thread on a Discourse forum, such as your project's support topic.",
  fields: ["base", "topicId"],
  example: "https://forum.example.com/t/my-app-support/1234",
  fingerprint: (s) => `discourse-topic|${trimBase(s.base)}|${s.topicId}`,
  validate(s) {
    if (!/^https?:\/\//.test(s.base || "")) return "needs the forum's address (base), like https://forum.example.com";
    if (!(Number(s.topicId) > 0)) return "needs the topic's number (topicId)";
  },
  // https://forum.example.com/t/some-slug/1234 or /t/1234, optionally with a post number after it.
  fromUrl(url) {
    const u = parse(url), m = u?.pathname.match(/^(.*?)\/t\/(?:[^/]+\/)?(\d+)(?:\/\d+)?\/?$/);
    return m ? { base: trimBase(u.origin + m[1]), topicId: Number(m[2]) } : null;
  },
  async check(s) {
    const t = await get(`${trimBase(s.base)}/t/${s.topicId}.json`, { tries: 2 });
    return { name: t.title, url: `${trimBase(s.base)}/t/${t.slug}/${t.id}`, info: `${t.posts_count ?? t.highest_post_number} posts` };
  },
  describe: (s, st = {}) => ({ name: st.title || `Topic ${s.topicId}`, url: st.url || `${trimBase(s.base)}/t/${s.topicId}`,
    upTo: st.lastPostNumber || null, syncedAt: st.lastImportedAt || null }),
  fetch: fetchTopic,
};

export const discourseCategory = {
  label: "Discourse category",
  help: "Every topic in a category of a Discourse forum (its subcategories too), such as a Feedback or Bugs category.",
  fields: ["base", "category"],
  example: "https://forum.example.com/c/feedback/12",
  fingerprint: (s) => `discourse-category|${trimBase(s.base)}|${s.category}`,
  validate(s) {
    if (!/^https?:\/\//.test(s.base || "")) return "needs the forum's address (base), like https://forum.example.com";
    if (!(Number(s.category) > 0)) return "needs the category's number (category), the last number in its address";
  },
  // https://forum.example.com/c/feedback/12 or /c/parent/child/12
  fromUrl(url) {
    const u = parse(url), m = u?.pathname.match(/^(.*?)\/c\/(?:[^/]+\/)*?(\d+)(?:\/[a-z]+)?\/?$/);
    return m ? { base: trimBase(u.origin + m[1]), category: Number(m[2]) } : null;
  },
  async check(s) {
    const c = (await get(`${trimBase(s.base)}/c/${s.category}/show.json`, { tries: 2 })).category;
    return { name: `${c.name} category`, url: `${trimBase(s.base)}/c/${c.slug}/${c.id}`, info: `${c.topic_count} topics` };
  },
  describe: (s, st = {}) => ({ name: st.title || `Category ${s.category}`, url: st.url || `${trimBase(s.base)}/c/${s.category}`,
    syncedAt: st.lastSyncedAt || null }),
  fetch: (ctx) => fetchList(ctx, `/c/${ctx.source.category}`, async (base) => {
    if (ctx.state.title) return;
    const c = (await get(`${base}/c/${ctx.source.category}/show.json`)).category;
    ctx.state.title = `${c.name} category`;
    ctx.state.url = `${base}/c/${c.slug}/${c.id}`;
  }),
};

export const discourseTag = {
  label: "Discourse tag",
  help: "Every topic with a tag on a Discourse forum, such as your app's name.",
  fields: ["base", "tag"],
  example: "https://forum.example.com/tag/my-app",
  fingerprint: (s) => `discourse-tag|${trimBase(s.base)}|${String(s.tag).toLowerCase()}`,
  validate(s) {
    if (!/^https?:\/\//.test(s.base || "")) return "needs the forum's address (base), like https://forum.example.com";
    if (!s.tag) return "needs the tag";
  },
  fromUrl(url) {
    const u = parse(url), m = u?.pathname.match(/^(.*?)\/tags?\/(?:c\/.+\/)?([^/]+)\/?$/);
    return m ? { base: trimBase(u.origin + m[1]), tag: decodeURIComponent(m[2]) } : null;
  },
  async check(s) {
    const url = `${trimBase(s.base)}/tag/${encodeURIComponent(s.tag)}`;
    const l = (await get(`${url}.json`, { tries: 2 })).topic_list || {};
    const n = (l.topics || []).length;
    return { name: `#${s.tag}`, url, info: n ? `${n}${l.more_topics_url ? "+" : ""} topics` : "no topics yet" };
  },
  describe: (s, st = {}) => ({ name: `#${s.tag}`, url: `${trimBase(s.base)}/tag/${encodeURIComponent(s.tag)}`,
    syncedAt: st.lastSyncedAt || null }),
  fetch: (ctx) => fetchList(ctx, `/tag/${encodeURIComponent(ctx.source.tag)}`, async (base) => {
    ctx.state.title = `#${ctx.source.tag}`;
    ctx.state.url = `${base}/tag/${encodeURIComponent(ctx.source.tag)}`;
  }),
};
