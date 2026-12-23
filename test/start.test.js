// npm start and start.bat (scripts/start.js): the desk starts, the browser opens on it, a second start only opens the
// browser, and a port that's taken is said in words. Also which agents the setup page finds. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WIN = process.platform === "win32";

async function setUp(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fk-start-"));
  const opened = path.join(dir, "opened.txt"), browser = path.join(dir, "browser");
  fs.writeFileSync(browser, `#!/bin/sh\necho "$1" >> "${opened}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "config.json"), "{}");
  const port = await freePort();
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FEEDBACKKEEPER_|HOST$|PORT$|CI$)/.test(k)));
  const env = { ...clean, FEEDBACKKEEPER_DATA: path.join(dir, "data"), FEEDBACKKEEPER_CONFIG: path.join(dir, "config.json"), PORT: String(port), BROWSER: browser, ...(WIN ? { FEEDBACKKEEPER_OPEN: "0" } : {}), ...extra };
  const children = [];
  t.after(async () => {
    for (const c of children) if (c.exitCode === null) { const gone = new Promise((ok) => c.on("exit", ok)); if (WIN) spawn("taskkill", ["/pid", String(c.pid), "/t", "/f"]); else c.kill(); await gone; }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });
  const run = (cmd, args) => {
    const child = spawn(cmd, args, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    const r = { log: "" };
    child.stdout.on("data", (d) => (r.log += d)); child.stderr.on("data", (d) => (r.log += d));
    r.done = new Promise((ok) => child.on("exit", (code) => ok(code)));
    r.says = async (re) => { for (let i = 0; i < 200 && !re.test(r.log); i++) await new Promise((ok) => setTimeout(ok, 50)); assert.match(r.log, re); };
    return r;
  };
  const browsed = async (n) => { for (let i = 0; i < 100; i++) { const l = fs.existsSync(opened) ? fs.readFileSync(opened, "utf8").trim().split("\n") : []; if (l.length >= n) return l; await new Promise((ok) => setTimeout(ok, 50)); } return []; };
  return { dir, port, run, opened, browsed, start: (...a) => run(process.execPath, ["scripts/start.js", ...a]) };
}

test("npm start opens the desk in the browser, and a second start only opens it again", { skip: WIN && "tried with start.bat" }, async (t) => {
  const s = await setUp(t);
  const first = s.start("--open");
  await first.says(/Ctrl\+C to stop/);
  assert.deepEqual(await s.browsed(1), [`http://localhost:${s.port}`]);
  const second = s.start("--open");
  assert.equal(await second.done, 0);
  assert.match(second.log, /already running at http:\/\/localhost/);
  assert.equal((await s.browsed(2)).length, 2);
  // Not by hand (a service): no browser, and it hears that the port is taken.
  const service = s.start();
  assert.equal(await service.done, 1);
  assert.match(service.log, new RegExp(`Port ${s.port} is in use`));
  assert.doesNotMatch(service.log, /^\s+at /m, "no stack trace");
  assert.equal((await s.browsed(2)).length, 2);
});

test("another program on the port: says so, and how to use another port", async (t) => {
  const s = await setUp(t);
  const other = http.createServer((req, res) => res.end("something else"));
  await new Promise((ok) => other.listen(s.port, "127.0.0.1", ok));
  t.after(() => other.close());
  const r = s.start("--open");
  assert.equal(await r.done, 1);
  assert.match(r.log, new RegExp(`Port ${s.port} is in use.*PORT=${s.port + 1}`));
});

test("start.bat starts a desk that answers, and says when it already runs", { skip: !WIN && "Windows only" }, async (t) => {
  const s = await setUp(t);
  const bat = () => s.run("cmd.exe", ["/d", "/c", path.join(ROOT, "start.bat")]);
  const first = bat();
  await first.says(/Data folder/);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/api/state`)).status, 200);
  const second = bat();
  assert.equal(await second.done, 0, second.log);
  assert.match(second.log, /already running/);
});

test("the setup page hears which agents are installed and signed in, and what to type when they aren't", async (t) => {
  const fake = path.join(ROOT, "test", WIN ? "fake-claude.cmd" : "fake-claude.js");
  const ask = async (extra) => {
    const s = await setUp(t, { CODEX_CMD: "no-such-codex", GEMINI_CMD: "no-such-gemini", ...extra });
    const r = s.run(process.execPath, ["server.js"]);
    await r.says(/Data folder/);
    const { agents } = await (await fetch(`http://127.0.0.1:${s.port}/api/agents`)).json();
    return Object.fromEntries(agents.map((a) => [a.id, a]));
  };
  const [ready, out, none] = await Promise.all([ask({ CLAUDE_CMD: fake }), ask({ CLAUDE_CMD: fake, FAKE_CLAUDE_SIGNED_OUT: "1" }), ask({ CLAUDE_CMD: "no-such-claude" })]);
  assert.deepEqual([ready.claude.found, ready.claude.loggedIn, ready.claude.who, ready.claude.chosen], [true, true, "fake@example.com (Fake Org)", true]);
  assert.deepEqual([ready.codex.found, ready.codex.loggedIn, ready.codex.chosen], [false, null, false]);
  assert.equal(ready.command, undefined, "a command of your own only when config.json has one");
  assert.deepEqual([out.claude.found, out.claude.loggedIn], [true, false]);
  assert.match(out.claude.signIn, /auth login$/);
  assert.equal(none.claude.found, false);
  assert.match(none.claude.getIt, /claude\.ai\/install/);
});
