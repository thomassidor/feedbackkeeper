// Who may use the desk. On this computer only (127.0.0.1, the default) nobody logs in: the browser on this
// computer is the only way in. On the network it has a password, chosen in the browser (data/access.json) or set as
// a hash (config.json, FEEDBACKKEEPER_PASSWORD_HASH). A desk on the network without one shows only a setup page,
// which asks for the code in the desk's log, so nobody else can claim it (claim). Either way, changes from another
// website are refused (checkRequest). The pieces are keeperkit's (keeperkit/auth and keeperkit/http); what's the
// desk's is here.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkPassword, createCheckQueue, createSessions, createSignInLimit, hashPassword, parseHash } from "keeperkit/auth";
import { proxyTrust, requestRefusal } from "keeperkit/http";
import { access, config, DATA, hostFrom, saveAccess } from "./config.js";

export { hashPassword, checkPassword };

const env = (name) => process.env[`FEEDBACKKEEPER_${name}`] || "";

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const isLocal = (host) => LOOPBACK.has(String(host || "").toLowerCase());
// In the container (the Dockerfile says so) the desk listens on the container's network. compose.yaml passes on the
// address its port is published on, so the desk knows when only this computer can reach it.
const DOCKER = env("DOCKER") === "1";
const PUBLISHED_LOCAL = DOCKER && isLocal(env("ADDRESS"));
const localOnly = () => PUBLISHED_LOCAL || isLocal(config.host);

// The hash: FEEDBACKKEEPER_PASSWORD_HASH wins over config.json's password.hash, and both over the one chosen in the
// browser. passwordFrom says where a hash that can't be changed in the browser is.
const passwordFrom = env("PASSWORD_HASH") ? "FEEDBACKKEEPER_PASSWORD_HASH" : config.password?.hash ? "config.json" : null;
let HASH = env("PASSWORD_HASH") || config.password?.hash || access.hash || "";
// Listening on the network without a password, on purpose (a network where everyone may use the desk). The desk
// says so at start.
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
}

// Whether visitors must log in: when a password is set, even on 127.0.0.1 (behind a reverse proxy, say).
export const needsLogin = () => Boolean(HASH);
export const openOnNetwork = () => !localOnly() && !HASH && OPEN;
// On the network with no password yet: only the setup page answers, until someone with the code chooses one.
export const claiming = () => !localOnly() && !HASH && !OPEN;

// Sessions are signed cookies, so restarting the desk keeps everyone logged in: 30 days, renewed while used, and at
// most a year from the login, so a stolen cookie that's kept in use ends too.
// The key and the session version are in data/session-key.json (made at the first login). Logging out moves the
// version on, which logs out every browser; so does a new password, which is part of the key.
const SESSION_DAYS = 30, LONGEST_DAYS = 365, DAY = 864e5;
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
const issue = (req, renewal) => sessionsFor().issue(req, { subject: "desk", version: sessionKey().version, ...renewal });

function session(req) {
  const s = sessionsFor().read(req);
  return s && s.subject === "desk" && s.version === sessionKey().version ? s : null;
}

export function loggedIn(req) {
  return !claiming() && (!needsLogin() || Boolean(session(req)));
}

// A fresh cookie when that makes the session last more than a day longer: 30 days from now, but never past a year
// from the login. Each renewed cookie says when that was; one never renewed was made at the login itself.
export function renewCookie(req) {
  const s = needsLogin() && session(req);
  if (!s) return null;
  const now = Date.now(), start = s.start ?? s.expires - SESSION_DAYS * DAY;
  const until = Math.min(now + SESSION_DAYS * DAY, start + LONGEST_DAYS * DAY);
  return until - s.expires > DAY ? issue(req, { start, days: (until - now) / DAY }) : null;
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
  if (needsLogin() && session(req)) {
    key = { ...sessionKey(), version: sessionKey().version + 1 };
    fs.writeFileSync(KEY_FILE, JSON.stringify(key), { mode: 0o600 });
  }
  return sessionsFor().clear(req);
}

// ---------- a new desk's setup code, and changing the password in the browser ----------

export const PASSWORD_MIN = 10;
export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  return password.length > 200 ? "Use at most 200 characters." : null;
}

// Eight characters without look-alikes (no 0, O, 1, I or L), new at every start and only ever shown in the desk's log.
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
let code = null;
export const setupCode = () => (code ||= Array.from({ length: 8 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join("").replace(/^.{4}/, "$&-"));
const plain = (v) => crypto.createHash("sha256").update(String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")).digest();
const claimLimit = createSignInLimit({ secret: crypto.randomBytes(32).toString("hex"), cookieName: "fk_setup", sameSite: "Strict", trustProxy: TRUST || false, max: Infinity });

// Saves a new password: everyone else is logged out, this browser gets a new session.
async function usePassword(req, password) {
  const hash = await hashPassword(password);
  saveAccess({ hash });
  HASH = hash; sessions = null; limit = null;
  return [issue(req)];
}

// The setup page: the code from the log and a new password. Whoever is first has the desk, so the second of two at
// the same time is told so.
let claimed = false;
export async function claim(req, given, password) {
  if (!claiming() || claimed) return { status: 409, error: "This desk has a password already. Log in with it." };
  const r = await claimLimit.run(req, null, () => crypto.timingSafeEqual(plain(given), plain(setupCode())));
  if (r.wait) return { status: 429, error: `Too many wrong codes. Try again in ${Math.ceil(r.wait / 1000)} s.` };
  if (!r.who) return { status: 401, error: "That's not the setup code. It's in the desk's log, and new each time the desk starts." };
  const bad = passwordProblem(password);
  if (bad) return { status: 400, error: bad };
  if (claimed) return { status: 409, error: "This desk has a password already. Log in with it." };
  claimed = true;
  try { return { status: 200, cookies: await usePassword(req, password) }; }
  catch (e) { claimed = false; throw e; }
}

// Settings: a first password (only when nobody logs in yet, so on this computer), or a new one, with the old one.
export async function setPassword(req, password, current) {
  if (openOnNetwork()) return { status: 409, error: "This desk is set to run without a password for everyone on the network. Start it without that setting (FEEDBACKKEEPER_NO_PASSWORD, or password.none in config.json) to choose one." };
  if (passwordFrom) return { status: 409, error: `The password is set in ${passwordFrom}. Change it there and restart the desk.` };
  const bad = passwordProblem(password);
  if (bad) return { status: 400, error: bad };
  if (HASH) {
    const r = await login(req, current);
    if (r.status !== 200) return r.status === 401 ? { status: 403, error: "The current password isn't right." } : r;
  }
  return { status: 200, cookies: await usePassword(req, password) };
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
  const why = requestRefusal(req, { needsLogin: needsLogin() || claiming(), hosts: EXTRA_HOSTS, trustProxy: TRUST || true });
  if (!why) return null;
  return why.code === "unknown_host" ? `This desk doesn't answer to "${why.host}". Add the name to "hosts" in config.json if it's yours.` : why.message;
}

// Where another device on this network finds this computer: its IPv4 addresses, home networks' first. The ones of
// virtual networks (Docker, virtual machines) are left out by name. In a container they'd be the container's own.
export function lanAddresses() {
  if (DOCKER) return [];
  if (!["0.0.0.0", "::"].includes(config.host)) return isLocal(config.host) ? [] : [config.host];
  const rank = (ip) => (/^192\.168\./.test(ip) ? 0 : ip.startsWith("10.") ? 1 : 2);
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth|virbr|vmnet|vEthernet|VirtualBox)/i.test(name))
    .flatMap(([, list]) => list.filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => a.address))
    .sort((a, b) => rank(a) - rank(b));
}

export function describe() {
  return { localOnly: localOnly(), needsLogin: needsLogin(), openOnNetwork: openOnNetwork(), host: config.host, hostFrom, passwordFrom, docker: DOCKER,
    openedHere: !hostFrom && Boolean(access.host) && !isLocal(access.host), passwordMin: PASSWORD_MIN,
    addresses: lanAddresses().map((ip) => `http://${ip}:${config.port}`) };
}
