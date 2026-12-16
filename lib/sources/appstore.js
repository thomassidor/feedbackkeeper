// App Store reviews of an iPhone, iPad or Mac app, from Apple's public review feed: no account or key needed.
// The feed has the newest 500 reviews per country (10 pages of 50), without developer responses, so a
// sync reads until it reaches reviews it already has.
import { get } from "../http.js";
import { message, trimBase } from "./common.js";

const apiOf = (s) => trimBase(s.apiBase || "https://itunes.apple.com");
const countriesOf = (s) => (s.countries?.length ? s.countries : ["us"]).map((c) => String(c).toLowerCase());
export const stars = (n) => "★".repeat(Math.max(0, Math.min(5, n))) + "☆".repeat(Math.max(0, 5 - n));
const label = (v) => (v && typeof v === "object" ? v.label : v) || "";
const storeUrl = (s, cc) => `https://apps.apple.com/${cc}/app/id${s.appId}?see-all=reviews`;

async function lookup(s, cc) {
  const r = await get(`${apiOf(s)}/lookup?id=${encodeURIComponent(s.appId)}&country=${cc}`, { tries: 2 });
  return r.results?.[0] || null;
}

async function fetchAppStore(ctx) {
  const { source, state } = ctx;
  const started = new Date().toISOString();
  if (!state.title) {
    const app = await lookup(source, countriesOf(source)[0]).catch(() => null);
    if (app) Object.assign(state, { title: app.trackName, url: app.trackViewUrl?.split("?")[0] });
  }
  let fresh = 0;
  for (const cc of countriesOf(source)) {
    let added = 0, known = false;
    for (let page = 1; page <= 10 && !known; page++) {
      // Past the last page Apple may answer with an error instead of an empty feed.
      const r = await get(`${apiOf(source)}/${cc}/rss/customerreviews/page=${page}/id=${encodeURIComponent(source.appId)}/sortby=mostrecent/json`)
        .catch((e) => { if (page > 1) return {}; throw e; });
      const raw = r.feed?.entry;
      const entries = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((e) => e["im:rating"]);
      if (!entries.length) break;
      for (const e of entries) {
        const key = ctx.key(label(e.id));
        if (ctx.store.message(key)) { known = true; continue; }
        const rating = Number(label(e["im:rating"])) || 0, version = label(e["im:version"]), title = label(e.title);
        const m = message(ctx, {
          key, n: 0, sub: 0, author: label(e.author?.name) || "App Store user",
          date: new Date(label(e.updated) || Date.now()).toISOString(), url: storeUrl(source, cc), rawUrl: "",
          title, rating, version, country: cc,
          text: `Rating: ${rating} of 5 stars${version ? ` · version ${version}` : ""} · ${cc.toUpperCase()} App Store\n\n${title}\n\n${label(e.content)}`.trim(),
          ref: `${stars(rating)}${version ? ` · v${version}` : ""} · ${cc.toUpperCase()}`,
          origin: `App Store review (${rating}★)`,
        });
        if (m.triaged !== true) m.triaged = false;
        ctx.store.putMessage(m);
        added++;
      }
      if (entries.length < 50) break;
    }
    if (added) ctx.log(`${added} new review(s) in the ${cc.toUpperCase()} store.`);
    fresh += added;
  }
  if (!fresh) ctx.log("no new reviews.");
  state.lastSyncedAt = started;
  ctx.store.saveMessages();
  return fresh;
}

export const appstore = {
  label: "App Store reviews",
  help: "Reviews of an iPhone, iPad or Mac app on the App Store, in one or more countries' stores. No account needed.",
  fields: ["appId"],
  // Optional settings: the countries' stores to read (two-letter codes; "us" otherwise).
  options: ["countries", "apiBase"],
  example: "https://apps.apple.com/us/app/my-app/id123456789",
  reviews: true,
  fingerprint: (s) => `appstore|${apiOf(s)}|${s.appId}`,
  validate(s) {
    if (!/^\d{5,12}$/.test(String(s.appId || ""))) return "needs the app's numeric id (appId), the digits after \"id\" in its App Store link";
    const bad = (s.countries || []).find((c) => !/^[a-z]{2}$/i.test(c));
    if (bad) return `"${bad}" isn't a two-letter country code (countries), like us, gb or de`;
  },
  // https://apps.apple.com/us/app/my-app/id123456789
  fromUrl(url) {
    const m = String(url).trim().match(/^https?:\/\/(?:apps|itunes)\.apple\.com\/(?:([a-z]{2})\/)?app\/(?:[^/]+\/)?id(\d+)/i);
    return m ? { appId: m[2], countries: [(m[1] || "us").toLowerCase()] } : null;
  },
  async check(s) {
    const cc = countriesOf(s)[0];
    const app = await lookup(s, cc);
    if (!app) throw new Error(`The ${cc.toUpperCase()} App Store has no app with the id ${s.appId}. Is it sold there?`);
    return { name: app.trackName, url: app.trackViewUrl?.split("?")[0] || storeUrl(s, cc),
      info: `${app.userRatingCount ?? 0} ratings in the ${cc.toUpperCase()} store${app.averageUserRating ? ` · ${app.averageUserRating.toFixed(1)}★` : ""}` };
  },
  describe: (s, st = {}) => ({ name: st.title || `App ${s.appId}`, url: st.url || storeUrl(s, countriesOf(s)[0]), syncedAt: st.lastSyncedAt || null }),
  fetch: fetchAppStore,
};
