// Offline tests of automatic sync and webhooks: the schedule, each webhook format, and a sync through the
// server that tells a local receiver what came in. test/fake-claude.js stands in for the agent.
// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const fakeClaude = path.join(ROOT, "test", win ? "fake-claude.cmd" : "fake-claude.js");
if (!win) fs.chmodSync(fakeClaude, 0o755);

function data(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, ...extra, projects: [{ id: "test", name: "Test App", prefix: "ta", keyPrefix: "", sources: [] }] }));
  const msgs = {};
  for (let i = 1; i <= 2; i++) {
    const key = `pasted:${1000 + i}`;
    msgs[key] = { key, project: "test", source: "pasted", kind: "pasted", n: 0, sub: 0, author: "Tester", role: "reporter", date: `2026-10-0${i}T10:00:00Z`,
      url: "", rawUrl: "", replyTo: null, text: `Test message ${i}`, images: [], triaged: false };
  }
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: msgs }));
  fs.writeFileSync(path.join(dir, "test-config.json"), JSON.stringify({ claude: { command: fakeClaude } }));
  return dir;
}

// A local webhook receiver: every request's path, headers and body.
async function receiver() {
  const got = [];
  const waiters = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push({ path: req.url, headers: req.headers, body });
      res.writeHead(req.url === "/broken" ? 500 : 200).end("ok");
      waiters.splice(0).forEach((w) => w());
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const until = async (n, ms = 15000) => {
    const end = Date.now() + ms;
    while (got.length < n) {
      if (Date.now() > end) throw new Error(`only ${got.length} of ${n} webhook calls arrived`);
      await new Promise((r) => { waiters.push(r); setTimeout(r, 200); });
    }
  };
  return { got, url, until, close: () => server.close() };
}

test("the schedule, each webhook format, and failures that repeat", async () => {
  const dir = data({ autoSync: { every: 15 } });
  Object.assign(process.env, { FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: path.join(dir, "test-config.json"), CLAUDE_CMD: fakeClaude, FAKE_CLAUDE_CREATE: "1" });
  const schedule = await import("../lib/schedule.js");
  const notify = await import("../lib/notify.js");
  const { store } = await import("../lib/store.js");

  // When a sync is due: from the last one, but never in the desk's first minute.
  const t0 = Date.parse("2026-12-01T10:00:00Z");
  assert.equal(schedule.dueAt(0, null, t0), null);
  assert.equal(schedule.dueAt(15, null, t0), t0 + 60_000);
  assert.equal(schedule.dueAt(60, "2026-12-01T09:30:00Z", t0), t0 + 30 * 60_000);
  assert.equal(schedule.dueAt(60, "2026-12-01T06:00:00Z", t0), t0 + 60_000, "overdue: a minute after the desk starts");

  // Overdue: tick starts a sync (the fake agent files both messages), and the next tick waits.
  store.db.lastSyncAt = new Date(Date.now() - 20 * 60_000).toISOString();
  assert.equal(schedule.tick(Date.now()), null, "not in the first minute");
  const run = schedule.tick(Date.now() + 2 * 60_000);
  assert.ok(run, "a sync started");
  const j = await run;
  assert.equal(j.auto, true);
  assert.equal(j.result.created.length, 2);
  assert.ok(Date.now() - Date.parse(schedule.lastSyncAt()) < 60_000);
  assert.equal(schedule.tick(Date.now() + 2 * 60_000), null, "just synced");
  assert.throws(() => schedule.saveAutoSync({ every: 5 }), /Sync every 15, 30/);

  // What a sync says, and each format.
  const s = notify.summary(j, { auto: true, deskUrl: "http://desk.local:4321" });
  assert.equal(s.created.length, 2);
  assert.equal(s.created[0].url, `http://desk.local:4321/#t=${s.created[0].id}`);
  assert.equal(notify.pick(s, ["failed"]), null, "nothing failed, and only failures were asked for");
  const evil = { ...s, created: [{ ...s.created[0], title: "<!channel> @everyone [x](http://evil) & co" }] };
  const slack = JSON.parse(notify.render("slack", evil).body).text;
  assert.match(slack, /&lt;!channel&gt; @everyone \[x\]\(http:\/\/evil\) &amp; co/);
  assert.match(slack, /<http:\/\/desk\.local:4321\/#t=ta-001\|/);
  const discord = JSON.parse(notify.render("discord", evil).body);
  assert.deepEqual(discord.allowed_mentions, { parse: [] });
  assert.doesNotMatch(discord.content, /@everyone/, "no pings from what users wrote");
  assert.match(discord.content, /\\\[x\\\]\\\(http:\/\/evil\\\)/);
  const ntfy = notify.render("ntfy", { ...s, desk: "http://desk.local:4321" });
  assert.equal(ntfy.headers.Title, "Feedbackkeeper: 2 new tickets");
  assert.equal(ntfy.headers.Click, "http://desk.local:4321");
  const json = notify.render("json", s, "sekrit");
  assert.equal(json.headers["X-Feedbackkeeper-Signature"], "sha256=" + crypto.createHmac("sha256", "sekrit").update(json.body).digest("hex"));
  assert.equal(JSON.parse(json.body).created[0].type, s.created[0].type);

  // Settings are checked.
  assert.throws(() => notify.saveNotify({ webhooks: [{ url: "ftp://example.com", format: "json" }] }), /https:\/\/ or http:\/\//);
  assert.throws(() => notify.saveNotify({ webhooks: [{ url: "https://u:p@example.com", format: "json" }] }), /user name or password/);
  assert.throws(() => notify.saveNotify({ webhooks: [{ url: "https://example.com", format: "telegram" }] }), /isn't one of/);
  assert.throws(() => notify.saveNotify({ events: ["everything"] }), /isn't one of/);

  // A failure is told once, not every sync while it lasts; after a clean sync it's news again.
  const rx = await receiver();
  try {
    notify.saveNotify({ webhooks: [{ url: rx.url + "/hook", format: "json" }], events: ["failed"] });
    const failed = { startedAt: "x", finishedAt: "y", error: "GitHub said 401", result: null, problems: [] };
    await notify.afterSync(failed, { auto: true });
    await notify.afterSync(failed, { auto: true });
    assert.equal(rx.got.length, 1);
    assert.equal(JSON.parse(rx.got[0].body).failed, "GitHub said 401");
    await notify.afterSync({ ...failed, error: null, result: { created: [], updated: [], suggestions: [] } }, { auto: true });
    await notify.afterSync(failed, { auto: true });
    assert.equal(rx.got.length, 2);
    await notify.afterSync(failed, { auto: false });
    assert.equal(rx.got.length, 2, "syncs you start aren't told about unless asked");
    // A receiver that fails is logged, never thrown.
    notify.saveNotify({ webhooks: [{ url: rx.url + "/broken", format: "json" }], events: ["failed"] });
    notify.resetForTests();
    const log = [];
    await notify.afterSync(failed, { auto: true, log: (l) => log.push(l) });
    assert.match(log.join("\n"), /Webhook 127\.0\.0\.1:\d+: failed — 127\.0\.0\.1:\d+ answered 500/);
  } finally { rx.close(); }
});

test("a sync through the server tells every webhook, and the Settings page sets it all", async () => {
  const rx = await receiver();
  const dir = data({ notify: { webhooks: [{ url: `${rx.url}/json`, format: "json", secret: "s3" }, { url: `${rx.url}/slack`, format: "slack" }],
    events: ["created", "updated", "suggestions", "failed"], manual: true, deskUrl: "http://desk.local:4321" } });
  const port = 6400 + Math.floor(Math.random() * 200);   // a range no other test file uses
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FEEDBACK(DESK|KEEPER)_|CLAUDE_|CODEX_|GEMINI_|FAKE_)/.test(k)));
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT,
    env: { ...clean, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: path.join(dir, "test-config.json"), FAKE_CLAUDE_CREATE: "1", PORT: String(port) } });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on("data", (d) => /running at/.test(d) && resolve());
      server.on("exit", (c) => reject(new Error(`server exited with ${c}`)));
    });
    const call = async (method, p, body) => {
      const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };

    let r = await call("POST", "/api/sync", {});
    assert.equal(r.status, 202);
    await rx.until(2);
    const byPath = Object.fromEntries(rx.got.map((g) => [g.path, g]));
    const payload = JSON.parse(byPath["/json"].body);
    assert.equal(byPath["/json"].headers["x-feedbackkeeper-signature"], "sha256=" + crypto.createHmac("sha256", "s3").update(byPath["/json"].body).digest("hex"));
    assert.equal(payload.auto, false);
    assert.deepEqual(payload.created.map((t) => [t.id, t.projectName, t.url]), [["ta-001", "Test App", "http://desk.local:4321/#t=ta-001"], ["ta-002", "Test App", "http://desk.local:4321/#t=ta-002"]]);
    assert.match(JSON.parse(byPath["/slack"].body).text, /^\*Feedbackkeeper: 2 new tickets\*\nNew:\n- <http:\/\/desk\.local:4321\/#t=ta-001\|/);
    r = await call("GET", "/api/sync");
    assert.match(r.body.log.map((l) => l.line).join("\n"), /Webhook 127\.0\.0\.1:\d+: sent\./);
    assert.ok(r.body.autoSync.lastAt);

    // Settings: the schedule's choices, and webhooks checked before they're saved.
    r = await call("GET", "/api/settings");
    assert.deepEqual([r.body.autoSync.every, r.body.autoSync.nextAt, r.body.notify.webhooks.length], [0, null, 2]);
    r = await call("PUT", "/api/settings/autosync", { every: 7 });
    assert.equal(r.status, 400);
    r = await call("PUT", "/api/settings/autosync", { every: 60 });
    assert.equal(r.body.autoSync.every, 60);
    assert.ok(Date.parse(r.body.autoSync.nextAt) > Date.now() + 50 * 60_000);
    r = await call("PUT", "/api/settings/notify", { webhooks: [{ url: "javascript:alert(1)", format: "json" }] });
    assert.equal(r.status, 400);
    r = await call("PUT", "/api/settings/notify", { webhooks: [{ url: `${rx.url}/ntfy`, format: "ntfy", secret: "dropped" }], events: ["created"], manual: false });
    assert.deepEqual(r.body.notify.webhooks, [{ url: `${rx.url}/ntfy`, format: "ntfy", secret: "" }]);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
    assert.deepEqual([saved.autoSync, saved.notify.events, saved.notify.manual, saved.notify.deskUrl], [{ every: 60 }, ["created"], false, undefined]);

    // The Test button: a made-up ticket, to any address; one that can't be reached says why.
    r = await call("POST", "/api/notify/test", { webhook: { url: `${rx.url}/test`, format: "discord" } });
    assert.equal(r.status, 200);
    await rx.until(3);
    assert.match(JSON.parse(rx.got[2].body).content, /A test ticket from Feedbackkeeper/);
    const closed = http.createServer(); await new Promise((res) => closed.listen(0, "127.0.0.1", res));
    const dead = closed.address().port; closed.close();
    r = await call("POST", "/api/notify/test", { webhook: { url: `http://127.0.0.1:${dead}/x`, format: "json" } });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /couldn't reach 127\.0\.0\.1:\d+: ECONNREFUSED/);
  } finally { server.kill(); rx.close(); }
});
