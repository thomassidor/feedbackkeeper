// Who may use the desk. On this computer only (127.0.0.1, the default) nobody logs in: the browser on this
// computer is the only way in. Listening on the network (host 0.0.0.0 or an address) needs a password, set as a
// hash with `npm run password`. Either way, changes from another website are refused (checkRequest).
import crypto from "node:crypto";
import { config } from "./config.js";

const env = (name) => process.env[`FEEDBACKKEEPER_${name}`] || "";

// A hash looks like scrypt:<N>:<r>:<p>:<salt>:<key>, salt and key in base64url. No "$" in it, so it can go
// into a shell, an .env file or docker-compose.yml without escaping.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1 };
const scrypt = (password, salt, { N, r, p }) => new Promise((resolve, reject) =>
  crypto.scrypt(password, salt, 32, { N, r, p, maxmem: 128 * N * r * 2 }, (e, key) => (e ? reject(e) : resolve(key))));

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password).normalize("NFC"), salt, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), key.toString("base64url")].join(":");
}

function parseHash(hash) {
  const m = /^scrypt:(\d+):(\d+):(\d+):([\w-]{16,}):([\w-]{40,})$/.exec(String(hash || "").trim());
  if (!m) return null;
  const [N, r, p] = [m[1], m[2], m[3]].map(Number);
  if (N < 2 ** 10 || N > 2 ** 20 || (N & (N - 1)) || r < 1 || r > 32 || p < 1 || p > 16) return null;
  return { N, r, p, salt: Buffer.from(m[4], "base64url"), key: Buffer.from(m[5], "base64url") };
}

export async function checkPassword(password, hash) {
  const h = parseHash(hash);
  if (!h) return false;
  const key = await scrypt(String(password ?? "").normalize("NFC"), h.salt, h);
  return key.length === h.key.length && crypto.timingSafeEqual(key, h.key);
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
export const localOnly = LOOPBACK.has(String(config.host).toLowerCase());

// The hash: FEEDBACKKEEPER_PASSWORD_HASH wins over config.json's password.hash.
const HASH = env("PASSWORD_HASH") || config.password?.hash || "";
// Listening on the network without a password is refused, unless this is set on purpose (a network where
// everyone may use the desk). Then the desk says so at start.
const OPEN = env("NO_PASSWORD") === "1" || config.password?.none === true;

// Throws (with a message saying what to do) when the server shouldn't start as configured.
export function startupCheck() {
  if (HASH && !parseHash(HASH)) {
    throw new Error("The password hash isn't one this desk made. Make one with `npm run password` and put it in config.json (password.hash) or FEEDBACKKEEPER_PASSWORD_HASH.");
  }
  if (!localOnly && !HASH && !OPEN) {
    throw new Error(`The desk listens on the network (host ${config.host}), so it needs a password: run \`npm run password\` and put the hash in config.json (password.hash) or FEEDBACKKEEPER_PASSWORD_HASH. To use it on this computer only, set host to 127.0.0.1. On a network where everyone may use it, start it with FEEDBACKKEEPER_NO_PASSWORD=1.`);
  }
}

// Whether visitors must log in: when a password is set, even on 127.0.0.1 (behind a reverse proxy, say).
export const needsLogin = Boolean(HASH);
export const openOnNetwork = !localOnly && !HASH && OPEN;

// Sessions live in memory: restarting the desk logs everyone out. 30 days, renewed while used.
const SESSION_DAYS = 30;
const COOKIE = "fk_session";
const sessions = new Map(); // token -> expiry (ms)

function cookieToken(req) {
  for (const part of String(req.headers.cookie || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return "";
}

export function loggedIn(req) {
  if (!needsLogin) return true;
  const token = cookieToken(req);
  const until = token && sessions.get(token);
  if (!until) return false;
  if (until < Date.now()) { sessions.delete(token); return false; }
  sessions.set(token, Date.now() + SESSION_DAYS * 864e5);
  return true;
}

// Behind HTTPS (directly or through a proxy that says so), the cookie is only sent over HTTPS.
const secure = (req) => req.socket.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
const cookie = (req, value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure(req) ? "; Secure" : ""}`;

// Wrong passwords slow the next try from the same address down: 1 s, 2 s, 4 s … up to a minute.
const failures = new Map(); // address -> { count, until }
const address = (req) => req.socket.remoteAddress || "";

export async function login(req, password) {
  const who = address(req);
  const f = failures.get(who);
  if (f && f.until > Date.now()) {
    const wait = Math.ceil((f.until - Date.now()) / 1000);
    return { status: 429, error: `Too many wrong passwords. Try again in ${wait} s.` };
  }
  if (!(await checkPassword(password, HASH))) {
    const count = (f?.count || 0) + 1;
    failures.set(who, { count, until: Date.now() + Math.min(60, 2 ** (count - 1)) * 1000 });
    return { status: 401, error: "That's not the password." };
  }
  failures.delete(who);
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, Date.now() + SESSION_DAYS * 864e5);
  if (sessions.size > 1000) for (const [t, until] of sessions) if (until < Date.now()) sessions.delete(t);
  return { status: 200, cookie: cookie(req, token, SESSION_DAYS * 86400) };
}

export function logout(req) {
  sessions.delete(cookieToken(req));
  return cookie(req, "", 0);
}

// Host names a page on the internet can't be served from: IP addresses, localhost, one-word names (a NAS's
// name on the home network) and names that only exist locally. Others can be added in config.json (hosts).
const LOCAL_SUFFIX = /\.(local|lan|home|internal|home\.arpa|localhost)$/;
const EXTRA_HOSTS = new Set([...(config.hosts || []), ...env("HOSTS").split(",")].map((h) => String(h).trim().toLowerCase()).filter(Boolean));
const hostName = (host) => String(host || "").replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1").toLowerCase();
function privateName(name) {
  if (!name) return false;
  if (LOOPBACK.has(name) || EXTRA_HOSTS.has(name) || LOCAL_SUFFIX.test(name)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(":")) return true; // IPv4 or IPv6
  return !name.includes(".");
}

// Refuses what a page on another website could make a browser send here:
// - without a password, any request for a public host name. That stops DNS rebinding: a website whose name
//   points at this desk's address is "same origin" to the browser, but its Host header gives it away. (With a
//   password it can't get in anyway: the cookie belongs to the desk's own name.)
// - a change (anything but GET/HEAD) whose Origin isn't this desk, or that the browser marks cross-site.
// Returns null when fine, or the reason.
export function checkRequest(req) {
  const host = String(req.headers.host || "").toLowerCase();
  if (!needsLogin && !privateName(hostName(host))) {
    return `This desk doesn't answer to "${hostName(host)}". Add the name to "hosts" in config.json if it's yours.`;
  }
  if (req.method === "GET" || req.method === "HEAD") return null;
  const origin = req.headers.origin;
  if (origin && origin !== "null") {
    let o;
    try { o = new URL(origin); } catch { return "Bad Origin header."; }
    // Behind a reverse proxy, Host can be the desk's inside address; X-Forwarded-Host is the name people used.
    const forwarded = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase();
    if (o.host.toLowerCase() !== host && o.host.toLowerCase() !== forwarded) return "Changes from another website are refused.";
    return null;
  }
  if (origin === "null" || req.headers["sec-fetch-site"] === "cross-site") return "Changes from another website are refused.";
  return null;
}

export function describe() {
  return { localOnly, needsLogin, openOnNetwork, host: config.host };
}
