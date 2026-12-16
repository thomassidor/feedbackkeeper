// Messages in a Discord channel, and in its threads (a forum channel's posts are threads), through a bot you
// add to your server (README, "Discord"). The bot needs to read the channel and its history, and the Message
// Content intent turned on, or Discord sends every message without its text.
import { config } from "../config.js";
import { get } from "../http.js";
import { image, message, trimBase } from "./common.js";

const apiOf = (s) => trimBase(s.apiBase || "https://discord.com/api/v10");
const web = (guild, ...ids) => `https://discord.com/channels/${[guild || "@me", ...ids].join("/")}`;
const FORUMS = new Set([15, 16]);           // forum and media channels: every post is a thread
const KEEP = new Set([0, 19, 21]);          // plain messages, replies, and a thread's first message
const EPOCH = 1420070400000n;
// The id Discord would give a message sent at that moment: messages after it are newer.
const idAt = (iso) => String((BigInt(Date.parse(iso)) - EPOCH) << 22n);
const newer = (a, b) => BigInt(a) > BigInt(b || 0);

function headers() {
  if (!config.discord.token) throw new Error("Discord needs a bot token: discord.token in config.json or DISCORD_TOKEN (README, \"Discord\").");
  return { Authorization: `Bot ${config.discord.token}` };
}

async function api(s, path) {
  try { return await get(`${apiOf(s)}${path}`, { headers: headers(), gap: 250 }); }
  catch (e) {
    if (e.status === 401) throw new Error("Discord refused the bot token (discord.token or DISCORD_TOKEN). Is it still valid?");
    if (e.status === 403) throw new Error("The bot can't read this channel. Give it View Channel and Read Message History there (README, \"Discord\").");
    if (e.status === 404) throw Object.assign(new Error("Discord has no such channel, or the bot isn't in its server."), { status: 404 });
    throw e;
  }
}

// The messages in a channel or thread after the given id, oldest first, at most `max`.
async function messagesAfter(s, channel, after, max = 2000) {
  const out = [];
  for (let last = after; out.length < max;) {
    const batch = await api(s, `/channels/${channel}/messages?limit=100&after=${last}`);
    if (!batch.length) break;
    batch.sort((a, b) => (newer(a.id, b.id) ? 1 : -1));
    out.push(...batch);
    last = batch[batch.length - 1].id;
    if (batch.length < 100) break;
  }
  return out;
}

async function fetchDiscord(ctx) {
  const { source, state } = ctx;
  const started = new Date().toISOString();
  const channel = await api(source, `/channels/${source.channel}`);
  const guild = channel.guild_id || source.guild;
  Object.assign(state, { title: `#${channel.name}`, url: web(guild, channel.id) });
  state.lastIds = state.lastIds || {};
  const start = source.since ? idAt(source.since) : "0";

  // Where to read: the channel itself (unless it's a forum), and its threads that have something new.
  const places = FORUMS.has(channel.type) ? [] : [{ id: channel.id, name: channel.name }];
  const threads = new Map();
  if (guild) for (const t of (await api(source, `/guilds/${guild}/threads/active`)).threads || []) if (t.parent_id === channel.id) threads.set(t.id, t);
  const archived = await api(source, `/channels/${channel.id}/threads/archived/public?limit=100`).catch(() => ({ threads: [] }));
  for (const t of archived.threads || []) threads.set(t.id, t);
  for (const t of threads.values()) {
    if (t.last_message_id && !newer(t.last_message_id, state.lastIds[t.id] || start)) continue;
    places.push({ id: t.id, name: t.name, thread: true });
  }

  let fresh = 0, empty = 0;
  for (const place of places) {
    const list = await messagesAfter(source, place.id, state.lastIds[place.id] || start);
    for (const d of list) {
      state.lastIds[place.id] = d.id;
      if (!KEEP.has(d.type) || d.author?.bot) continue;
      const pics = (d.attachments || []).filter((a) => /^image\//.test(a.content_type || "")).map((a) => image("dc", a.url, a.filename));
      if (!d.content && !pics.length) { empty++; continue; }
      const key = ctx.key(d.id);
      if (ctx.store.message(key)) continue;
      // A reply continues the message it answers; any other message in a thread continues the thread's first one.
      const parent = d.message_reference?.message_id || (place.thread && d.id !== place.id ? place.id : null);
      const m = message(ctx, {
        key, n: 0, sub: 0, author: d.author?.username || "unknown", date: new Date(d.timestamp).toISOString(),
        url: web(guild, place.id, d.id), rawUrl: "", text: d.content || "", images: pics,
        ...(place.thread ? { title: place.name, thread: place.name } : {}),
        replyTo: null, replyToKey: parent ? ctx.key(parent) : null,
        ref: place.thread ? `${place.name}` : `#${place.name}`,
        origin: place.thread ? `Discord: ${place.name}` : `Discord #${place.name}`, originUrl: web(guild, place.id),
      });
      if (m.triaged !== true) m.triaged = false;
      ctx.store.putMessage(m);
      fresh++;
    }
  }
  if (empty && !fresh) ctx.log(`${empty} message(s) came without their text. Turn on the bot's Message Content intent (README, "Discord").`);
  ctx.log(fresh ? `${fresh} new message(s) in ${places.length} place(s).` : "no new messages.");
  state.lastSyncedAt = started;
  ctx.store.saveMessages();
  return fresh;
}

export const discord = {
  label: "Discord channel",
  help: "Messages in a Discord channel and its threads, or a forum channel's posts. Needs a bot in your server (README, \"Discord\").",
  fields: ["channel"],
  // Optional: the server's id, to find the channel's active threads (taken from the channel when it can be).
  options: ["guild", "apiBase"],
  example: "https://discord.com/channels/123456789012345678/234567890123456789",
  fingerprint: (s) => `discord|${apiOf(s)}|${s.channel}`,
  validate(s) {
    if (!/^\d{15,22}$/.test(String(s.channel || ""))) return "needs the channel's id (channel): right-click the channel in Discord and copy its link or id";
    if (s.guild && !/^\d{15,22}$/.test(String(s.guild))) return "the server id (guild) must be digits";
  },
  // https://discord.com/channels/<server>/<channel>, optionally followed by a message id.
  fromUrl(url) {
    const m = String(url).trim().match(/^https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d+)\/(\d+)(?:\/\d+)?\/?$/);
    return m ? { guild: m[1], channel: m[2] } : null;
  },
  async check(s) {
    const c = await api(s, `/channels/${s.channel}`);
    const kind = FORUMS.has(c.type) ? "forum channel: each post is read as a thread" : c.type === 5 ? "announcement channel, and its threads" : "text channel, and its threads";
    return { name: `#${c.name}`, url: web(c.guild_id || s.guild, c.id), info: kind };
  },
  describe: (s, st = {}) => ({ name: st.title || `channel ${s.channel}`, url: st.url || web(s.guild, s.channel), syncedAt: st.lastSyncedAt || null }),
  fetch: fetchDiscord,
};
