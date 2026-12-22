// Who may use the desk. On this computer only (127.0.0.1, the default) nobody logs in: the browser on this
// computer is the only way in. Listening on the network (host 0.0.0.0 or an address) needs a password, set as a
// hash with `npm run password`. Either way, changes from another website are refused (checkRequest). The pieces
// are keeperkit's (keeperkit/auth and keeperkit/http); what's the desk's is here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { checkPassword, createCheckQueue, createSessions, createSignInLimit, hashPassword, parseHash } from "keeperkit/auth";
import { proxyTrust, requestRefusal } from "keeperkit/http";
import { config, DATA } from "./config.js";

export { hashPassword, checkPassword };

const env = (name) => process.env[`FEEDBACKKEEPER_${name}`] || "";

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
export const localOnly = LOOPBACK.has(String(config.host).toLowerCase());

// The hash: FEEDBACKKEEPER_PASSWORD_HASH wins over config.json's password.hash.
const HASH = env("PASSWORD_HASH") || config.password?.hash || "";
// Listening on the network without a password is refused, unless this is set on purpose (a network where
// everyone may use the desk). Then the desk says so at start.
const OPEN = env("NO_PASSWORD") === "1" || config.password?.none === true;

// The reverse proxies in front of the desk (trustProxy in config.json, or FEEDBACKKEEPER_TRUST_PROXY): "loopback"
// (a proxy on this computer), "private", addresses and CIDRs, or a number of proxies in a row. Only then does the
// wait after wrong passwords go by each visitor's address rather than the proxy's. Unset, the proxy's
// X-Forwarded-Proto and -Host are still believed, as before, for the cookie's Secure flag and the request check.
const TRUST = env("TRUST_PROXY") || config.trustProxy || "";

// Throws (with a message saying what to do) when the server shouldn't start as configured.
export function startupCheck() {
  if (HASH && !parseHash(HASH)) {
    throw new Error("The password hash isn't one this desk made. Make one with `npm run password` and put it in config.json (password.hash) or FEEDBACKKEEPER_PASSWORD_HASH.");
  }
  try { proxyTrust(TRUST); } catch {
    throw new Error(`trustProxy (or FEEDBACKKEEPER_TRUST_PROXY) "${TRUST}" isn't one the desk reads: give "loopback", "private", addresses or CIDRs (comma-separated), or a number of proxies.`);
  }
  if (!localOnly && !HASH && !OPEN) {
    throw new Error(`The desk listens on the network (host ${config.host}), so it needs a password: run \`npm run password\` and put the hash in config.json (password.hash) or FEEDBACKKEEPER_PASSWORD_HASH. To use it on this computer only, set host to 127.0.0.1. On a network where everyone may use it, start it with FEEDBACKKEEPER_NO_PASSWORD=1.`);
  }
}

// Whether visitors must log in: when a password is set, even on 127.0.0.1 (behind a reverse proxy, say).
export const needsLogin = Boolean(HASH);
export const openOnNetwork = !localOnly && !HASH && OPEN;

// Sessions are signed cookies, so restarting the desk keeps everyone logged in: 30 days, renewed while used.
// The key and the session version are in data/session-key.json (made at the first login). Logging out moves the
// version on, which logs out every browser; so does a new password, which is part of the key.
const SESSION_DAYS = 30;
const COOKIE = "fk_session";
const KEY_FILE = path.join(DATA, "session-key.json");
let key = null;
function sessionKey() {
  if (key) return key;
  try { key = JSON.parse(fs.readFileSync(KEY_FILE, "utf8")); } catch { key = null; }
  if (!key?.secret || !Number.isInteger(key.version)) {
    key = { secret: crypto.randomBytes(32).toString("hex"), version: 1 };
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(KEY_FILE, JSON.stringify(key), { mode: 0o600 });
  }
  return key;
}
const signingSecret = () => crypto.createHmac("sha256", sessionKey().secret).update(HASH).digest("hex");
let sessions = null;
const sessionsFor = () => (sessions ||= createSessions({
  secret: signingSecret(), cookieName: COOKIE, days: SESSION_DAYS, sameSite: "Strict",
  trustProxy: TRUST || true,
}));
const issue = (req) => sessionsFor().issue(req, { subject: "desk", version: sessionKey().version });

function session(req) {
  const s = sessionsFor().read(req);
  return s && s.subject === "desk" && s.version === sessionKey().version ? s : null;
}

export function loggedIn(req) {
  return !needsLogin || Boolean(session(req));
}

// A fresh cookie for a session that's more than a day old, so it lasts 30 days from when it was last used.
export function renewCookie(req) {
  if (!needsLogin) return null;
  const s = session(req);
  return s && s.expires - Date.now() < (SESSION_DAYS - 1) * 864e5 ? issue(req) : null;
}

// Wrong passwords slow the next try down, in two ways (keeperkit's createSignInLimit):
// - from the same address: 1 s, 2 s, 4 s … up to a minute (and never longer: no max). Behind a trusted proxy that's
//   the visitor's address; an IPv6 one counts as its /64. Without trustProxy X-Forwarded-For isn't believed.
// - from everywhere together: 20, then one every 30 s. The desk has one password, so it's one account, LOGIN.
// A browser that has logged in before (the fk_known cookie, for a year) or an address that has (in memory) isn't held
// up by strangers' tries. The cookie logs nobody in, stays after Log out, and stops counting with a new password.
const LOGIN = "desk";
let limit = null;
const signIns = () => (limit ||= createSignInLimit({
  secret: signingSecret(), cookieName: "fk_known", sameSite: "Strict", trustProxy: TRUST || false, max: Infinity,
}));
// A few passwords are checked at once (2, with 16 waiting, at most 2 from one address); beyond that a login is
// refused at once, so many tries at the same time can't use up the memory, and one address can't keep others out.
const checks = createCheckQueue();

export async function login(req, password) {
  let r;
  try {
    r = await signIns().run(req, LOGIN, (who) => checks.run(() => checkPassword(password, HASH), who));
  } catch (err) {
    if (err.code === "busy") return { status: 503, error: "Too many logins at once. Try again in a moment." };
    throw err;
  }
  if (r.wait) return { status: 429, error: `Too many wrong passwords. Try again in ${Math.ceil(r.wait / 1000)} s.` };
  if (!r.who) return { status: 401, error: "That's not the password." };
  return { status: 200, cookies: [issue(req), ...r.cookies] };
}

export function logout(req) {
  if (needsLogin && session(req)) {
    key = { ...sessionKey(), version: sessionKey().version + 1 };
    fs.writeFileSync(KEY_FILE, JSON.stringify(key), { mode: 0o600 });
  }
  return sessionsFor().clear(req);
}

// Host names a page on the internet can't be served from: IP addresses, localhost, one-word names (a NAS's
// name on the home network) and names that only exist locally. Others can be added in config.json (hosts).
const EXTRA_HOSTS = [...(config.hosts || []), ...env("HOSTS").split(",")].map((h) => String(h).trim().toLowerCase()).filter(Boolean);

// Refuses what a page on another website could make a browser send here:
// - without a password, any request for a public host name. That stops DNS rebinding: a website whose name
//   points at this desk's address is "same origin" to the browser, but its Host header gives it away. (With a
//   password it can't get in anyway: the cookie belongs to the desk's own name.)
// - a change (anything but GET, HEAD or OPTIONS) whose Origin isn't this desk (or the name a reverse proxy passes on), or
//   that the browser marks cross-site.
// Returns null when fine, or the reason.
export function checkRequest(req) {
  const why = requestRefusal(req, { needsLogin, hosts: EXTRA_HOSTS, trustProxy: TRUST || true });
  if (!why) return null;
  return why.code === "unknown_host" ? `This desk doesn't answer to "${why.host}". Add the name to "hosts" in config.json if it's yours.` : why.message;
}

export function describe() {
  return { localOnly, needsLogin, openOnNetwork, host: config.host };
}
