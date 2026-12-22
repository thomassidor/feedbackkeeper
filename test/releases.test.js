// Offline tests of releases from triage: the agent fills in a ticket's release, a release you set is only
// suggested, filling in releases for older tickets, and upgrading data where every release was set by hand.
// test/fake-claude.js stands in for the agent. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const fakeClaude = path.join(ROOT, "test", win ? "fake-claude.cmd" : "fake-claude.js");
if (!win) fs.chmodSync(fakeClaude, 0o755);

const ticket = (id, extra = {}) => ({ id, project: "test", type: "change", area: "", tags: [], title: `Ticket ${id}`, status: "done",
  summary: "", threadStatus: "", task: "", criteria: [], posts: [], images: [], reporters: [], firstPost: null, source: null, notes: "",
  queued: false, handedOffAt: null, locked: [], createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", ...extra });

// A temp data dir with one project, these tickets and these untriaged pasted messages.
function data({ items = {}, keys = [], version = 4 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, projects: [{ id: "test", name: "Test App", prefix: "ta", keyPrefix: "", sources: [] }] }));
  fs.writeFileSync(path.join(dir, "db.json"), JSON.stringify({ version, items, sources: {}, nextIds: { test: 10 } }));
  const msgs = {};
  for (const [i, key] of keys.entries()) {
    msgs[key] = { key, project: "test", source: "pasted", kind: "pasted", n: 0, sub: 0, author: "Dev", role: "developer", date: `2026-11-0${i + 1}T10:00:00Z`,
      url: "", rawUrl: "", replyTo: null, text: `Message ${i}`, images: [], triaged: false };
  }
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: msgs }));
  fs.writeFileSync(path.join(dir, "test-config.json"), JSON.stringify({ claude: { command: fakeClaude } }));
  return dir;
}
const db = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "db.json"), "utf8"));

function sync(dir, env = {}) {
  const res = spawnSync(process.execPath, ["sync.js", "--no-images"], { cwd: ROOT, encoding: "utf8",
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: path.join(dir, "test-config.json"), CLAUDE_CMD: fakeClaude, ...env } });
  assert.equal(res.status, 0, `sync failed:\n${res.stdout}\n${res.stderr}`);
  return res.stdout;
}

test("triage fills in a release, changes one it filled in, and only suggests a change to one you set", () => {
  const dir = data({
    keys: ["pasted:1", "pasted:2", "pasted:3", "pasted:4"],
    items: {
      "ta-001": ticket("ta-001"),
      "ta-002": ticket("ta-002", { release: "1.0.0", locked: ["status", "release"] }),
      "ta-003": ticket("ta-003", { release: "0.9.0" }),
    },
  });
  const answer = path.join(dir, "answer.json");
  fs.writeFileSync(answer, JSON.stringify({ report: "r", skipped: [], updates: [
    { id: "ta-001", posts: [{ key: "pasted:1", gist: "g" }], release: "v1.1.0" },
    { id: "ta-002", posts: [{ key: "pasted:2", gist: "g" }], release: "1.1.0", status: "open", statusReason: "a regression" },
    { id: "ta-003", posts: [{ key: "pasted:3", gist: "g" }], release: "Version 1.1.0" },
  ], creates: [{ type: "bug", area: "", tags: [], title: "New", status: "done", summary: "", threadStatus: "", task: "", criteria: [],
    posts: [{ key: "pasted:4", gist: "g" }], release: "not a version" }] }));
  const out = sync(dir, { FAKE_CLAUDE_ANSWER: answer, FAKE_CLAUDE_LOG: path.join(dir, "call.json") });
  const { items } = db(dir);
  assert.equal(items["ta-001"].release, "1.1.0");
  assert.equal(items["ta-002"].release, "1.0.0", "a release set by hand stays");
  assert.equal(items["ta-002"].status, "done");
  assert.equal(items["ta-002"].suggestion.release, "1.1.0");
  assert.equal(items["ta-002"].suggestion.status, "open");
  assert.equal(items["ta-002"].suggestion.reason, "a regression");
  assert.equal(items["ta-003"].release, "1.1.0", "a release the agent filled in can change");
  assert.equal(items["ta-010"].release, undefined, "text that isn't a version is ignored");
  assert.match(out, /tagged ta-001 1\.1\.0, ta-003 1\.1\.0/);

  // The agent sees each ticket's release, and is told what to do with one.
  const { prompt } = JSON.parse(fs.readFileSync(path.join(dir, "call.json"), "utf8"));
  assert.match(prompt, /"id":"ta-002","type":"change","status":"done","release":"1\.0\.0"/);
  assert.match(prompt, /"release": the version the ticket shipped in/);
});

test("data from before version 4 keeps its releases as set by hand", () => {
  const dir = data({ version: 3, items: { "ta-001": ticket("ta-001", { release: "1.0.0", locked: ["status"] }), "ta-002": ticket("ta-002") } });
  sync(dir);
  const after = db(dir);
  assert.equal(after.version, 4);
  assert.deepEqual(after.items["ta-001"].locked, ["status", "release"]);
  assert.deepEqual(after.items["ta-002"].locked, []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "db.json.v3.bak"), "utf8")).version, 3, "the old file is kept");
});

// The desk itself, on a free port: setting a release by hand, accepting a suggestion, and filling in releases.
async function desk(dir) {
  const port = await freePort();
  fs.writeFileSync(path.join(dir, "test-config.json"), JSON.stringify({ port, claude: { command: fakeClaude } }));
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: path.join(dir, "test-config.json"), CLAUDE_CMD: fakeClaude } });
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => String(d).includes("running at") && resolve());
    child.on("exit", (code) => reject(new Error(`the desk stopped (${code})`)));
  });
  const call = async (p, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { call, stop: () => child.kill() };
}

test("a release set by hand is locked; accepting a suggestion sets and locks it; filling in releases skips tickets you set", async () => {
  const dir = data({ items: {
    "ta-001": ticket("ta-001", { suggestion: { release: "2.0.0", reason: "", at: "x" } }),
    "ta-002": ticket("ta-002", { threadStatus: "Shipped in 1.4.0 (test)." }),
    "ta-003": ticket("ta-003", { threadStatus: "Shipped in 1.5.0.", locked: ["release"] }),
    "ta-004": ticket("ta-004", { threadStatus: "Planned for 2.0.0.", status: "planned" }),
    "ta-005": ticket("ta-005", { threadStatus: "Will look into it.", status: "planned" }),
    "ta-006": ticket("ta-006", { threadStatus: "Fixed in 1.3.0.", status: "open" }),
    "ta-007": ticket("ta-007", { threadStatus: "Shipped in 1.1.0.", release: "1.0.0" }),
  } });
  const d = await desk(dir);
  try {
    let r = await d.call("/api/items/ta-001/suggestion", "POST", { accept: true });
    assert.equal(r.body.release, "2.0.0");
    assert.deepEqual(r.body.locked, ["release"]);
    assert.equal(r.body.suggestion, undefined);

    r = await d.call("/api/items/ta-006", "PATCH", { release: "" });
    assert.deepEqual(r.body.locked, ["release"], "clearing a release by hand locks it too");

    r = await d.call("/api/releases/fill", "POST", {});
    assert.equal(r.status, 202);
    let job;
    for (let i = 0; i < 100; i++) { job = (await d.call("/api/sync")).body; if (!job.running) break; await new Promise((ok) => setTimeout(ok, 100)); }
    assert.equal(job.error, null, job.log.map((l) => l.line).join("\n"));
    assert.equal(job.result.filled, 2);
    const { items } = db(dir);
    assert.equal(items["ta-002"].release, "1.4.0");
    assert.equal(items["ta-004"].release, "2.0.0", "planned tickets get the release they're promised for");
    assert.equal(items["ta-003"].release, undefined, "a release you cleared or set stays as it is");
    assert.equal(items["ta-005"].release, undefined, "no version, no release");
    assert.equal(items["ta-006"].release, undefined, "open tickets aren't asked about");
    assert.equal(items["ta-007"].release, "1.0.0", "a ticket with a release isn't asked about");
    assert.ok(items["ta-005"].releaseChecked, "a ticket with no version named is remembered");

    // Asked again, only a ticket that changed since goes to the agent.
    await d.call("/api/items/ta-005", "PATCH", { notes: "later" });
    await d.call("/api/releases/fill", "POST", {});
    for (let i = 0; i < 100; i++) { job = (await d.call("/api/sync")).body; if (!job.running) break; await new Promise((ok) => setTimeout(ok, 100)); }
    assert.match(job.log.map((l) => l.line).join("\n"), /0 of 1 ticket\(s\) tagged/);
  } finally { d.stop(); }
});
