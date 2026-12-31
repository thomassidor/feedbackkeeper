// Google Play reviews of an Android app, with your replies, through the Google Play Developer API. It needs a
// service account with access to the app in Play Console (README, "Google Play"). Google only lists reviews
// written or changed in the last 7 days, so sync at least weekly.
import crypto from "node:crypto";
import fs from "node:fs";
import { config } from "../config.js";
import { get } from "../http.js";
import { message, trimBase } from "./common.js";
import { stars } from "./appstore.js";

const apiOf = (s) => trimBase(s.apiBase || "https://androidpublisher.googleapis.com");
const storeUrl = (s) => `https://play.google.com/store/apps/details?id=${s.packageName}&showAllReviews=true`;
const WEEK = 7 * 24 * 3600e3;
const b64url = (b) => Buffer.from(b).toString("base64url");
const when = (t) => new Date(Number(t?.seconds || 0) * 1000).toISOString();

function account() {
  const file = config.googlePlay.serviceAccountFile;
  if (!file) throw new Error("Google Play needs a service account: set googlePlay.serviceAccountFile in config.json or GOOGLE_PLAY_SERVICE_ACCOUNT to its JSON key file (README, \"Google Play\").");
  let a;
  try { a = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new Error(`Couldn't read the Google Play service account file (${e.code || e.message}).`); }
  if (!a.client_email || !a.private_key) throw new Error("The Google Play service account file has no client_email or private_key. Download a JSON key for the service account.");
  return a;
}

// An access token for the service account (a signed JWT exchanged at Google), reused until it nearly expires.
let cached = null;
async function token() {
  const a = account();
  if (cached?.email === a.client_email && cached.until > Date.now()) return cached.token;
  const aud = a.token_uri || "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: a.client_email, scope: "https://www.googleapis.com/auth/androidpublisher", aud, iat: now, exp: now + 3600 }));
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${claims}`), a.private_key).toString("base64url");
  let r;
  try {
    r = await get(aud, { body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${sig}` }), tries: 2 });
  } catch (e) {
    throw new Error(`Google refused the service account's sign-in${e.status ? ` (${e.status})` : ""}. Is the key still valid?`);
  }
  cached = { email: a.client_email, token: r.access_token, until: Date.now() + ((r.expires_in || 3600) - 120) * 1000 };
  return cached.token;
}

async function reviews(s, { max = 100, pageToken } = {}) {
  const q = new URLSearchParams({ maxResults: String(max), ...(pageToken ? { token: pageToken } : {}) });
  try {
    return await get(`${apiOf(s)}/androidpublisher/v3/applications/${encodeURIComponent(s.packageName)}/reviews?${q}`,
      { headers: { Authorization: `Bearer ${await token()}` }, gap: 200 });
  } catch (e) {
    if (e.status === 401 || e.status === 403) throw new Error(`Google Play won't show ${s.packageName}'s reviews to the service account. In Play Console, invite its email under Users and permissions, with access to this app and "Reply to reviews".`);
    if (e.status === 404) throw Object.assign(new Error(`Google Play has no app ${s.packageName} for this account.`), { status: 404 });
    throw e;
  }
}

async function fetchGooglePlay(ctx) {
  const { source, state } = ctx;
  const started = new Date().toISOString();
  if (state.lastSyncedAt && Date.now() - Date.parse(state.lastSyncedAt) > WEEK) {
    ctx.log("the last sync was over a week ago, and Google only lists the last 7 days' reviews: older ones were missed.");
  }
  let fresh = 0, pageToken;
  for (let page = 0; page < 50; page++) {
    const r = await reviews(source, { pageToken });
    for (const rv of r.reviews || []) {
      const user = rv.comments?.find((c) => c.userComment)?.userComment;
      const reply = rv.comments?.find((c) => c.developerComment)?.developerComment;
      if (!user) continue;
      const key = ctx.key(rv.reviewId);
      const rating = user.starRating || 0, version = user.appVersionName || "";
      const device = [user.deviceMetadata?.productName || user.device, user.androidOsVersion ? `Android API ${user.androidOsVersion}` : ""].filter(Boolean).join(", ");
      const fields = {
        n: 0, sub: 0, author: rv.authorName || "Google Play user", url: storeUrl(source), rawUrl: "", rating, version,
        ref: `${stars(rating)}${version ? ` · v${version}` : ""}`, origin: `Google Play review (${rating}★)`,
      };
      const body = `Rating: ${rating} of 5 stars${version ? ` · version ${version}` : ""}${device ? ` · ${device}` : ""}${user.reviewerLanguage ? ` · ${user.reviewerLanguage}` : ""}\n\n${String(user.text || "").trim()}`;
      const first = ctx.store.message(key);
      if (!first) {
        const m = message(ctx, { ...fields, key, date: when(user.lastModified), text: body, editedAt: when(user.lastModified) });
        if (m.triaged !== true) m.triaged = false;
        ctx.store.putMessage(m);
        fresh++;
      } else if (first.editedAt !== when(user.lastModified)) {
        // A changed review is a new message in the same thread, so the agent sees what changed.
        const ekey = ctx.key(`${rv.reviewId}:${user.lastModified?.seconds}`);
        if (!ctx.store.message(ekey)) {
          const m = message(ctx, { ...fields, key: ekey, date: when(user.lastModified), text: `The reviewer changed their review:\n\n${body}`,
            replyToKey: key, ref: `${fields.ref} · edited` });
          if (m.triaged !== true) m.triaged = false;
          ctx.store.putMessage(m);
          ctx.store.putMessage({ ...first, editedAt: when(user.lastModified) });
          fresh++;
        }
      }
      if (reply?.text) {
        const rkey = ctx.key(`${rv.reviewId}:reply:${reply.lastModified?.seconds}`);
        if (!ctx.store.message(rkey)) {
          const m = message(ctx, { ...fields, key: rkey, author: source.developer || "Developer", date: when(reply.lastModified),
            text: reply.text, replyToKey: key, ref: "your reply", origin: "Google Play review" });
          m.role = "developer";
          if (m.triaged !== true) m.triaged = false;
          ctx.store.putMessage(m);
          fresh++;
        }
      }
    }
    pageToken = r.tokenPagination?.nextPageToken;
    if (!pageToken) break;
  }
  ctx.log(fresh ? `${fresh} new review(s), changes or replies.` : "no new reviews.");
  state.lastSyncedAt = started;
  state.url = storeUrl(source);
  ctx.store.saveMessages();
  return fresh;
}

export const googleplay = {
  label: "Google Play reviews",
  help: "Reviews of an Android app on Google Play, with your replies. Needs a service account (README, \"Google Play\"); Google lists the last 7 days' reviews.",
  fields: ["packageName"],
  options: ["apiBase"],
  example: "https://play.google.com/store/apps/details?id=com.example.app",
  reviews: true,
  fingerprint: (s) => `googleplay|${apiOf(s)}|${s.packageName}`,
  validate(s) { if (!/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(s.packageName || "")) return 'needs the app\'s package name (packageName), like "com.example.app"'; },
  fromUrl(url) {
    let u; try { u = new URL(String(url).trim()); } catch { return null; }
    if (u.host !== "play.google.com" || !u.searchParams.get("id")) return null;
    return { packageName: u.searchParams.get("id") };
  },
  async check(s) {
    if (!config.googlePlay.serviceAccountFile) {
      return { name: s.packageName, url: storeUrl(s), info: "Not checked yet: it needs a service account first (README, \"Google Play\")." };
    }
    const r = await reviews(s, { max: 10 });
    const n = r.reviews?.length || 0;
    return { name: s.packageName, url: storeUrl(s), info: `Readable · ${n}${r.tokenPagination?.nextPageToken ? "+" : ""} review(s) in the last 7 days` };
  },
  describe: (s, st = {}) => ({ name: st.title && st.title !== s.packageName ? st.title : s.packageName, url: st.url || storeUrl(s), syncedAt: st.lastSyncedAt || null }),
  fetch: fetchGooglePlay,
};
