// Who may use the desk: the password on the network, the login gate, and refusing requests from other
// websites. Starts server.js with different settings. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSessions } from "keeperkit/auth";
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

test("npm run password makes a hash with today's settings, and saves it unless config.json or the environment has one", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-auth-")), cfg = path.join(dir, "c.json"), saved = path.join(dir, "data", "access.json");
  const run = async (extra = {}) => {
    const child = spawn(process.execPath, ["scripts/password.js"], { cwd: ROOT, env: { ...process.env, FEEDBACKKEEPER_DATA: path.join(dir, "data"), FEEDBACKKEEPER_CONFIG: cfg, FEEDBACKKEEPER_PASSWORD_HASH: "", ...extra } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stdin.end(PASSWORD + "\n");
    assert.equal(await new Promise((resolve) => child.on("close", resolve)), 0);
    return { out, hash: /FEEDBACKKEEPER_PASSWORD_HASH=(\S+)/.exec(out)[1] };
  };
  let r = await run({ FEEDBACKKEEPER_PASSWORD_HASH: HASH });
  assert.match(r.out, /The password is set in FEEDBACKKEEPER_PASSWORD_HASH/);
  assert.equal(fs.existsSync(saved), false);

  r = await run();
  assert.match(r.hash, /^scrypt:32768:8:3:/);
  assert.equal(await checkPassword(PASSWORD, r.hash), true);
  assert.match(r.out, /Saved in .*access\.json\. Restart the desk/);
  assert.equal(JSON.parse(fs.readFileSync(saved, "utf8")).hash, r.hash);
  if (process.platform !== "win32") assert.equal(fs.statSync(saved).mode & 0o077, 0, "only the desk's user can read it");
});

test("on the network without a password: refused with a bad hash, open only when told to", async () => {
  const b = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: "scrypt:nonsense" });
  try {
    assert.equal((await b.ready).ok, false);
    assert.match(b.log(), /isn't one this desk made/);
  } finally { b.stop(); }

  const c = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_NO_PASSWORD: "1" });
  try {
    assert.equal((await c.ready).ok, true, c.log());
    assert.match(c.log(), /No password: anyone who can reach this address/);
    assert.equal((await c.call("GET", "/api/settings")).json.server.access.openOnNetwork, true);
    // Someone else on the network can't lock the owner out with a password of theirs.
    assert.equal((await c.call("POST", "/api/access", { body: { password: PASSWORD } })).status, 409);
    assert.equal(fs.existsSync(path.join(c.dir, "access.json")), false);
  } finally { c.stop(); }
});

test("a new desk on the network shows only its setup page, until someone with the code from its log chooses a password", async () => {
  let s = await start({ HOST: "0.0.0.0" }), cookie;
  try {
    assert.equal((await s.ready).ok, true, s.log());
    const code = /Setup code: ([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})\n/.exec(s.log())?.[1];
    assert.ok(code, s.log());

    // Nothing of the desk answers: not the API, not its files, not a login.
    for (const [m, p] of [["GET", "/api/state"], ["GET", "/api/settings"], ["GET", "/api/agents"], ["POST", "/api/sync"], ["PUT", "/api/projects/x"], ["POST", "/api/access"]]) {
      assert.equal((await s.call(m, p, m === "GET" ? {} : { body: { password: PASSWORD, network: true } })).status, 401, p);
    }
    for (const p of ["/", "/login", "/app.js", "/img/x.png", "/briefs/x.md"]) assert.equal((await s.call("GET", p)).headers.get("location"), "/setup", p);
    for (const p of ["/setup", "/setup.js", "/style.css", "/fonts/instrument-sans-400.woff2"]) assert.equal((await s.call("GET", p)).status, 200, p);
    assert.equal((await s.call("POST", "/api/login", { body: { password: "x" } })).status, 401);
    // By any name (a Tailscale one, say), but not from another website, and the code is never told.
    assert.equal((await s.call("GET", "/setup", { headers: { Host: "desk.example.com" } })).status, 200);
    assert.equal((await s.call("POST", "/api/claim", { body: { code, password: PASSWORD }, headers: { Origin: "https://evil.example" } })).status, 403);
    assert.ok(!(await s.call("GET", "/setup")).text.includes(code));

    let r = await s.call("POST", "/api/claim", { body: { code: "AAAA-AAAA", password: PASSWORD } });
    assert.equal(r.status, 401);
    assert.equal(r.cookies.length, 0);
    assert.equal((await s.call("POST", "/api/claim", { body: { code, password: PASSWORD } })).status, 429, "a wrong code makes the next try wait");
    await new Promise((ok) => setTimeout(ok, 1100));
    r = await s.call("POST", "/api/claim", { body: { code, password: "short" } });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /at least 10 characters/);

    // Two at the same moment: one of them has the desk. Typed in lower case and without the dash is fine.
    const both = await Promise.all([PASSWORD, "another long password"].map((password) => s.call("POST", "/api/claim", { body: { code: code.toLowerCase().replace("-", " "), password } })));
    assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
    const won = both.find((x) => x.status === 200);
    cookie = won.cookies[0].split(";")[0];
    assert.equal((await s.call("GET", "/api/state", { cookie })).status, 200, "logged in at once");
    assert.equal((await s.call("GET", "/api/state")).status, 401);
    assert.equal((await s.call("POST", "/api/claim", { body: { code, password: PASSWORD } })).status, 409, "the code is spent");
    assert.equal((await s.call("GET", "/setup")).headers.get("location"), "/");
  } finally { await s.stop(); }
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(s.dir, "access.json")).mode & 0o077, 0, "only the desk's user can read the hash");

  s = await start({ HOST: "0.0.0.0" }, s.dir);
  try {
    assert.equal((await s.ready).ok, true, s.log());
    assert.doesNotMatch(s.log(), /Setup code/);
    assert.equal((await s.call("GET", "/api/state", { cookie })).status, 200, "the password and the login last through a restart");
  } finally { await s.stop(); }
});

test("in Docker, a port published on this computer only needs no password; on the network it does", async () => {
  const cases = [["127.0.0.1", 200], ["0.0.0.0", 401], ["", 401]];
  await Promise.all(cases.map(async ([address, status]) => {
    const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_DOCKER: "1", FEEDBACKKEEPER_ADDRESS: address });
    try {
      assert.equal((await s.ready).ok, true, s.log());
      assert.equal((await s.call("GET", "/api/state")).status, status, address);
    } finally { await s.stop(); }
  }));
  // Only the image may say so: elsewhere the address means nothing.
  const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_ADDRESS: "127.0.0.1" });
  try { await s.ready; assert.equal((await s.call("GET", "/api/state")).status, 401); } finally { await s.stop(); }
});

test("Settings opens the desk to the network with a password, changes it, and closes it again", async () => {
  const s = await start({});
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal)?.address;
  const reachable = () => new Promise((resolve) => http.get({ host: lan, port: s.port, path: "/api/state", timeout: 1000 }, (r) => { r.resume(); resolve(r.statusCode); }).on("error", () => resolve(null)).on("timeout", function () { this.destroy(); }));
  const until = async (fn) => { for (let i = 0; i < 40; i++) { try { if (await fn()) return; } catch {} await new Promise((ok) => setTimeout(ok, 100)); } assert.fail(s.log()); };
  try {
    assert.equal((await s.ready).ok, true, s.log());
    if (lan) assert.equal(await reachable(), null);
    assert.equal((await s.call("POST", "/api/access", { body: { network: true } })).status, 400, "not without a password");
    assert.equal((await s.call("POST", "/api/access", { body: { network: true, password: PASSWORD }, headers: { Origin: "https://evil.example" } })).status, 403);
    let r = await s.call("POST", "/api/access", { body: { network: true, password: PASSWORD } });
    assert.equal(r.status, 200, r.text);
    let cookie = r.cookies[0].split(";")[0];
    await until(async () => (await s.call("GET", "/api/settings", { cookie })).json.server.access.localOnly === false);
    assert.equal((await s.call("GET", "/api/state")).status, 401, "this computer logs in too");
    if (lan) assert.equal(await reachable(), 401);

    // A new password needs the current one, and logs the others out.
    assert.equal((await s.call("POST", "/api/access", { body: { password: "another long password", current: "nope" }, cookie })).status, 403);
    await new Promise((ok) => setTimeout(ok, 1100));
    r = await s.call("POST", "/api/access", { body: { password: "another long password", current: PASSWORD }, cookie });
    assert.equal(r.status, 200, r.text);
    assert.equal((await s.call("GET", "/api/state", { cookie })).status, 401);
    cookie = r.cookies[0].split(";")[0];

    assert.equal((await s.call("POST", "/api/access", { body: { network: false }, cookie })).status, 200);
    await until(async () => (await s.call("GET", "/api/settings", { cookie })).json.server.access.localOnly === true);
    if (lan) assert.equal(await reachable(), null);
    assert.equal((await s.call("GET", "/api/state")).status, 401, "the password stays");
  } finally { await s.stop(); }
});

test("what config.json or the environment says about access can't be changed in the browser", async () => {
  const s = await start({ HOST: "127.0.0.1", FEEDBACKKEEPER_PASSWORD_HASH: HASH });
  try {
    assert.equal((await s.ready).ok, true, s.log());
    const cookie = (await s.call("POST", "/api/login", { body: { password: PASSWORD } })).cookies[0].split(";")[0];
    let r = await s.call("POST", "/api/access", { body: { network: true }, cookie });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /set in HOST/);
    r = await s.call("POST", "/api/access", { body: { password: "another long password", current: PASSWORD }, cookie });
    assert.match(r.json.error, /set in FEEDBACKKEEPER_PASSWORD_HASH/);
  } finally { await s.stop(); }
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

test("a login that's used is renewed for 30 days at a time, and ends a year after it began", async () => {
  // Cookies as the desk makes them, from its key and password, at any age.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-auth-")), DAY = 864e5;
  fs.writeFileSync(path.join(dir, "session-key.json"), JSON.stringify({ secret: "ab".repeat(32), version: 1 }));
  const sessions = createSessions({ secret: crypto.createHmac("sha256", "ab".repeat(32)).update(HASH).digest("hex"), cookieName: "fk_session" });
  const at = (set) => sessions.read({ headers: { cookie: set.split(";")[0] } });
  const days = (ms) => Math.round((ms - Date.now()) / DAY * 100) / 100;
  const s = await start({ HOST: "0.0.0.0", FEEDBACKKEEPER_PASSWORD_HASH: HASH }, dir);
  try {
    assert.equal((await s.ready).ok, true, s.log());
    // What the desk answers to a login that began `began` days ago and has `left` days to go. renewed: false for a
    // cookie from the login itself (and from before 0.9.0), which doesn't say when it began.
    const use = async (began, left, renewed = true) => {
      const cookie = sessions.issue({ headers: {} }, { subject: "desk", version: 1, days: left, ...(renewed && { start: Date.now() - began * DAY }) }).split(";")[0];
      const r = await s.call("GET", "/api/state", { cookie });
      assert.equal(r.status, 200);
      return r.cookies.length ? { left: days(at(r.cookies[0]).expires), began: -days(at(r.cookies[0]).start), maxAge: Number(/Max-Age=(\d+)/.exec(r.cookies[0])[1]) } : null;
    };
    const near = (r, left, began) => {
      assert.ok(r, "renewed");
      assert.ok(Math.abs(r.left - left) < 0.02 && Math.abs(r.began - began) < 0.02 && Math.abs(r.maxAge / 86400 - left) < 0.02, JSON.stringify(r));
    };
    assert.equal(await use(0.5, 29.5, false), null, "not within a day of the login");
    near(await use(10, 20, false), 30, 10);
    near(await use(100, 28), 30, 100);
    assert.equal(await use(100, 29.5), null, "nor within a day of a renewal");
    near(await use(350, 5), 15, 350);
    assert.equal(await use(350, 14.5), null, "not for less than a day more");
    assert.equal(await use(364, 1), null, "nor past the year");
    // The year is over: the cookie has expired, and it can't be made to last longer.
    const over = sessions.issue({ headers: {} }, { subject: "desk", version: 1, days: -0.001, start: Date.now() - 365 * DAY }).split(";")[0];
    assert.equal((await s.call("GET", "/api/state", { cookie: over })).status, 401);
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
