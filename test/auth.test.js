// Who may use the desk: the password on the network, the login gate, and refusing requests from other
// websites. Starts server.js with different settings. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword, checkPassword } from "../lib/auth.js";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PASSWORD = "correct horse battery";
const HASH = await hashPassword(PASSWORD);
// One made before keeperkit 0.10.0, with less work: it stays in someone's config until they make a new one.
const OLD_HASH = await hashPassword(PASSWORD, { N: 2 ** 15, r: 8, p: 1 });

async function start(extra, dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-auth-"))) {
  const cfg = path.join(dir, "test-config.json");
  fs.writeFileSync(cfg, "{}");
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FEEDBACK(DESK|KEEPER)_|HOST$|PORT$)/.test(k)));
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: { ...clean, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: cfg, PORT: String(port), ...extra } });
  let log = "";
  const ready = new Promise((resolve) => {
    child.stdout.on("data", (d) => { log += d; if (/Data folder/.test(log)) setTimeout(() => resolve({ ok: true }), 50); });
    child.stderr.on("data", (d) => (log += d));
    child.on("exit", (code) => resolve({ ok: false, code }));
  });
  // http.request, not fetch: fetch won't send a Host header of our choosing.
  const call = (method, p, { body, headers = {}, cookie } = {}) => new Promise((resolve, reject) => {
    const data = body && JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, path: p, method,
      headers: { "Content-Type": "application/json", ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        let json = null; try { json = JSON.parse(text); } catch {}
        const h = res.headers;
        resolve({ status: res.statusCode, json, text, cookies: h["set-cookie"] || [], headers: { get: (k) => { const v = h[k.toLowerCase()]; return v == null ? null : Array.isArray(v) ? v.join(", ") : v; } } });
      });
    });
    req.on("error", reject);
    req.end(data);
  });
  const stopped = new Promise((resolve) => child.on("exit", resolve));
  return { ready, call, port, dir, stop: () => { child.kill(); return stopped; }, log: () => log };
}

test("password hashes check the password and nothing else", async () => {
  assert.match(HASH, /^scrypt:32768:8:3:[\w-]+:[\w-]+$/);
  assert.ok(!HASH.includes("$"), "pastes into docker-compose.yml without escaping");
  assert.equal(await checkPassword(PASSWORD, HASH), true);
  assert.equal(await checkPassword("correct horse batterY", HASH), false);
  assert.equal(await checkPassword(PASSWORD, "not a hash"), false);
  assert.notEqual(await hashPassword(PASSWORD), HASH, "salted");
  assert.match(OLD_HASH, /^scrypt:32768:8:1:/);
  assert.equal(await checkPassword(PASSWORD, OLD_HASH), true, "an older hash still works");
  assert.equal(await checkPassword("correct horse batterY", OLD_HASH), false);
});

test("npm run password makes a hash with today's settings", async () => {
  const child = spawn(process.execPath, ["scripts/password.js"], { cwd: ROOT });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.end(PASSWORD + "\n");
  assert.equal(await new Promise((resolve) => child.on("close", resolve)), 0);
  const hash = /FEEDBACKKEEPER_PASSWORD_HASH=(\S+)/.exec(out)[1];
  assert.match(hash, /^scrypt:32768:8:3:/);
  assert.equal(await checkPassword(PASSWORD, hash), true);
});

test("on the network without a password the desk doesn't start, unless told to", async () => {
  const a = await start({ HOST: "0.0.0.0" });
  const r = await a.ready;
  assert.equal(r.ok, false);
  assert.match(a.log(), /needs a password: run `npm run password`/);

  const b = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: "scrypt:nonsense" });
  assert.equal((await b.ready).ok, false);
  assert.match(b.log(), /isn't one this desk made/);

  const c = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_NO_PASSWORD: "1" });
  try {
    assert.equal((await c.ready).ok, true, c.log());
    assert.match(c.log(), /No password: anyone who can reach this address/);
    assert.equal((await c.call("GET", "/api/settings")).json.server.access.openOnNetwork, true);
  } finally { c.stop(); }
});

test("with a password: log in, use the desk, log out", async () => {
  const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH });
  try {
    assert.equal((await s.ready).ok, true, s.log());
    assert.match(s.log(), /Password: on/);

    // Without logging in: the API says 401, pages go to the login page; the login page and its files load.
    let r = await s.call("GET", "/api/state");
    assert.equal(r.status, 401);
    assert.equal(r.json.login, true);
    r = await s.call("GET", "/");
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "/login");
    r = await s.call("GET", "/app.js");
    assert.equal(r.headers.get("location"), "/login?next=%2Fapp.js");
    for (const f of ["/login", "/login.js", "/style.css", "/favicon.svg", "/fonts/instrument-sans-400.woff2"]) {
      assert.equal((await s.call("GET", f)).status, 200, f);
    }
    assert.equal((await s.call("GET", "/img/../settings.json")).status, 303, "data files stay behind the login");
    assert.equal((await s.call("GET", "/briefs/ta-001-bug.md")).status, 303, "so do briefs");

    // A wrong password, then the right one too soon after: wait.
    r = await s.call("POST", "/api/login", { body: { password: "nope" } });
    assert.equal(r.status, 401);
    assert.equal(r.headers.get("set-cookie"), null);
    r = await s.call("POST", "/api/login", { body: { password: PASSWORD } });
    assert.equal(r.status, 429);
    assert.match(r.json.error, /Try again in \d s/);
    await new Promise((ok) => setTimeout(ok, 1100));

    r = await s.call("POST", "/api/login", { body: { password: PASSWORD } });
    assert.equal(r.status, 200);
    // The session, and a cookie that says this browser has logged in before.
    const [set, known] = r.cookies;
    assert.equal(r.cookies.length, 2);
    assert.match(set, /^fk_session=desk\.\d+\.\d+\.[\w-]{40,}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
    assert.match(known, /^fk_known=[\w.-]{60,}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=31536000$/);
    assert.equal((await s.call("GET", "/api/state", { cookie: known.split(";")[0] })).status, 401, "it logs nobody in");
    const cookie = set.split(";")[0];

    r = await s.call("GET", "/api/state", { cookie });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.projects, []);
    assert.equal((await s.call("GET", "/", { cookie })).status, 200);
    assert.equal((await s.call("GET", "/api/settings", { cookie })).json.server.access.needsLogin, true);

    // A change from another website is refused even with the cookie (a browser wouldn't send it, SameSite).
    r = await s.call("PUT", "/api/settings/claude", { cookie, body: { model: "opus" }, headers: { Origin: "https://evil.example" } });
    assert.equal(r.status, 403);
    // The desk's own page: allowed. With a password, any host name works (a reverse proxy's, say).
    r = await s.call("PUT", "/api/settings/claude", { cookie, body: { model: "opus", batchSize: 25 }, headers: { Origin: `http://127.0.0.1:${s.port}` } });
    assert.equal(r.status, 200, r.text);
    r = await s.call("PUT", "/api/settings/claude", { cookie, body: { model: "sonnet", batchSize: 25 }, headers: { Host: "desk.example.com", Origin: "https://desk.example.com" } });
    assert.equal(r.status, 200, r.text);

    // Out: the cookie stops working.
    r = await s.call("POST", "/api/logout", { cookie });
    assert.match(r.headers.get("set-cookie"), /^fk_session=; .*Max-Age=0/);
    assert.equal((await s.call("GET", "/api/state", { cookie })).status, 401);
    assert.equal((await s.call("GET", "/api/state", { cookie: "fk_session=made-up" })).status, 401);
  } finally { s.stop(); }
});

test("a session lasts through a restart; logging out logs out every browser, and so does a new password", async () => {
  let s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH });
  let laptop, phone;
  try {
    assert.equal((await s.ready).ok, true, s.log());
    laptop = (await s.call("POST", "/api/login", { body: { password: PASSWORD } })).headers.get("set-cookie").split(";")[0];
    phone = (await s.call("POST", "/api/login", { body: { password: PASSWORD } })).headers.get("set-cookie").split(";")[0];
  } finally { await s.stop(); }
  const key = JSON.parse(fs.readFileSync(path.join(s.dir, "session-key.json"), "utf8"));
  assert.equal(key.version, 1);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(s.dir, "session-key.json")).mode & 0o077, 0, "only the desk's user can read the key");

  s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH }, s.dir);
  try {
    assert.equal((await s.ready).ok, true, s.log());
    assert.equal((await s.call("GET", "/api/state", { cookie: laptop })).status, 200, "still logged in after a restart");
    assert.equal((await s.call("POST", "/api/logout", { cookie: phone })).status, 200);
    assert.equal((await s.call("GET", "/api/state", { cookie: laptop })).status, 401, "the laptop is logged out too");
    laptop = (await s.call("POST", "/api/login", { body: { password: PASSWORD } })).headers.get("set-cookie").split(";")[0];
    assert.equal((await s.call("GET", "/api/state", { cookie: laptop })).status, 200);
  } finally { await s.stop(); }

  s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: await hashPassword("another long password") }, s.dir);
  try {
    assert.equal((await s.ready).ok, true, s.log());
    assert.equal((await s.call("GET", "/api/state", { cookie: laptop })).status, 401, "a new password logs everyone out");
  } finally { await s.stop(); }
});

test("without a password, other websites can't use the desk", async () => {
  const s = await start({});
  try {
    assert.equal((await s.ready).ok, true, s.log());
    // Same computer: no login.
    assert.equal((await s.call("GET", "/api/state")).status, 200);
    const page = await s.call("GET", "/");
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-frame-options"), "DENY");

    // DNS rebinding: a public name pointing at this desk. Refused, even for reading.
    let r = await s.call("GET", "/api/state", { headers: { Host: `attacker.example.com:${s.port}` } });
    assert.equal(r.status, 403);
    assert.match(r.json.error, /doesn't answer to "attacker\.example\.com"/);
    // Names a website can't have are fine: localhost, IPs, one-word names, .local.
    for (const host of ["localhost", "127.0.0.1", "[::1]", "nas", "nas.local", "10.0.0.20", "desk.home.arpa"]) {
      assert.equal((await s.call("GET", "/api/state", { headers: { Host: `${host}:${s.port}` } })).status, 200, host);
    }

    // Changes from a page on another site (a form post or fetch), by Origin or by Sec-Fetch-Site.
    r = await s.call("POST", "/api/sync", { body: {}, headers: { Origin: "https://evil.example" } });
    assert.equal(r.status, 403);
    assert.match(r.json.error, /another website/);
    r = await s.call("POST", "/api/sync", { body: {}, headers: { Origin: "null" } });
    assert.equal(r.status, 403);
    r = await s.call("POST", "/api/sync", { body: {}, headers: { "Sec-Fetch-Site": "cross-site" } });
    assert.equal(r.status, 403);
    // The desk's own page can.
    r = await s.call("PUT", "/api/settings/claude", { body: { model: "opus", batchSize: 25 }, headers: { Origin: `http://localhost:${s.port}`, Host: `localhost:${s.port}` } });
    assert.equal(r.status, 200, r.text);
    assert.equal((await s.call("GET", "/api/settings")).json.server.access.localOnly, true);
    // Logging in isn't needed, and doesn't hurt.
    assert.equal((await s.call("POST", "/api/login", { body: { password: "x" } })).status, 200);
  } finally { s.stop(); }
});

test("behind a trusted proxy, the wait after wrong passwords goes by each visitor", async () => {
  const bad = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH, FEEDBACKKEEPER_TRUST_PROXY: "lopback" });
  assert.equal((await bad.ready).ok, false);
  assert.match(bad.log(), /trustProxy .* isn't one the desk reads/);

  const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH, FEEDBACKKEEPER_TRUST_PROXY: "loopback" });
  try {
    assert.equal((await s.ready).ok, true, s.log());
    // the proxy on this computer appends each visitor's address; a visitor can't choose theirs by sending one
    const via = (ip, spoof) => ({ headers: { "X-Forwarded-For": spoof ? `${spoof}, ${ip}` : ip } });
    let r = await s.call("POST", "/api/login", { body: { password: "nope" }, ...via("203.0.113.5") });
    assert.equal(r.status, 401);
    r = await s.call("POST", "/api/login", { body: { password: PASSWORD }, ...via("203.0.113.5", "198.51.100.1") });
    assert.equal(r.status, 429, "the same visitor waits, whatever they put in front");
    r = await s.call("POST", "/api/login", { body: { password: PASSWORD }, ...via("203.0.113.6") });
    assert.equal(r.status, 200, "someone else doesn't");

    // Many tries at once from one visitor: two are checked, the rest refused at once; someone else still gets in.
    const flood = Array.from({ length: 10 }, () => s.call("POST", "/api/login", { body: { password: "guess" }, ...via("203.0.113.7") }));
    const other = s.call("POST", "/api/login", { body: { password: PASSWORD }, ...via("203.0.113.8") });
    const statuses = (await Promise.all(flood)).map((x) => x.status);
    assert.equal(statuses.filter((x) => x === 503).length, 8, statuses.join(" "));
    assert.equal((await other).status, 200);
  } finally { await s.stop(); }
});

test("without trustProxy, a visitor can't get out of the wait by naming another address", async () => {
  const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH });
  try {
    assert.equal((await s.ready).ok, true, s.log());
    const from = (ip) => ({ headers: { "X-Forwarded-For": ip } });
    assert.equal((await s.call("POST", "/api/login", { body: { password: "nope" }, ...from("203.0.113.5") })).status, 401);
    assert.equal((await s.call("POST", "/api/login", { body: { password: PASSWORD }, ...from("203.0.113.6") })).status, 429);
  } finally { await s.stop(); }
});

test("wrong passwords from many addresses slow the desk's login down, but not for a browser that has logged in before", async () => {
  // Also with an older hash in the config: the password it was made from logs in.
  const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: OLD_HASH, FEEDBACKKEEPER_TRUST_PROXY: "loopback" });
  try {
    assert.equal((await s.ready).ok, true, s.log());
    const login = (password, ip, cookie) => s.call("POST", "/api/login", { body: { password }, cookie, headers: { "X-Forwarded-For": ip } });
    let r = await login(PASSWORD, "203.0.113.1");
    assert.equal(r.status, 200);
    const known = r.cookies.find((c) => c.startsWith("fk_known=")).split(";")[0];

    // One guess from each address: no address has to wait, until the 20 for the desk are used up. (On a slow
    // computer one may have come back by then, so a few more are allowed.)
    const statuses = [];
    for (let i = 1; i <= 25 && statuses.at(-1) !== 429; i++) statuses.push((await login("guess", `198.51.100.${i}`)).status);
    assert.equal(statuses.at(-1), 429, statuses.join(" "));
    assert.ok(statuses.length > 20, statuses.join(" "));
    assert.ok(statuses.slice(0, -1).every((x) => x === 401), statuses.join(" "));

    // A new browser at a new address waits for the next try, at most 30 s; a made-up cookie doesn't help.
    r = await login(PASSWORD, "192.0.2.1");
    assert.equal(r.status, 429);
    assert.ok(Number(/Try again in (\d+) s/.exec(r.json.error)[1]) <= 30, r.json.error);
    assert.equal((await login(PASSWORD, "192.0.2.2", known.slice(0, -4) + "AAAA")).status, 429);
    // The browser that logged in before gets in from anywhere, and so does its address.
    assert.equal((await login(PASSWORD, "192.0.2.3", known)).status, 200);
    assert.equal((await login(PASSWORD, "203.0.113.1")).status, 200);
  } finally { await s.stop(); }
});
