// Offline tests: no forum, GitHub or real Claude calls. Run with `npm test`.
// Each test works in its own temp data dir (FEEDBACKKEEPER_DATA), never in data/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const script = (name) => path.join(ROOT, "test", win ? `${name}.cmd` : `${name}.js`);
if (!win) for (const n of ["fake-claude", "echo-args"]) fs.chmodSync(script(n), 0o755);

function tempData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
}

// Its own config file, so the tests never pick up the settings in config.json.
function tempConfig(dir, cfg = {}) {
  const file = path.join(dir, "test-config.json");
  fs.writeFileSync(file, JSON.stringify(cfg));
  return file;
}

test("arguments reach a .cmd/.bat shim (or script) unchanged", async () => {
  process.env.FEEDBACKKEEPER_DATA = tempData();
  process.env.FEEDBACKKEEPER_CONFIG = tempConfig(process.env.FEEDBACKKEEPER_DATA);
  const { spawnCommand } = await import("../lib/triage.js");
  const tricky = ["", "a b", '"quoted"', "100%", "%PATH%", "a&b|c<d>e", "^caret", "!bang!", "back\\slash\\", 'end\\"q', "x,y;z", "(paren)",
    JSON.stringify({ type: "object", enum: ["needs info", "wont_do"], s: "it's \"fine\" & ok" })];
  const out = await new Promise((resolve, reject) => {
    const child = spawnCommand(script("echo-args"), tricky, { env: process.env });
    let s = "";
    child.stdout.on("data", (d) => (s += d));
    child.on("error", reject);
    child.on("close", () => resolve(s));
  });
  assert.deepEqual(JSON.parse(out), tricky);
});

// A project's settings in a temp data dir (data/settings.json).
function writeSettings(dir, projects) {
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, projects }));
}
const TEST_PROJECT = { id: "test", name: "Test App", prefix: "ta", keyPrefix: "", sources: [] };

// A temp data dir with one project and three untriaged pasted messages.
function dataWithMessages() {
  const dir = tempData();
  writeSettings(dir, [TEST_PROJECT]);
  const msgs = {};
  for (let i = 1; i <= 3; i++) {
    const key = `pasted:${1000 + i}`;
    msgs[key] = { key, project: "test", source: "pasted", kind: "pasted", n: 0, sub: 0, author: "Tester", role: "reporter", date: `2026-10-0${i}T10:00:00Z`,
      url: "", rawUrl: "", replyTo: null, text: `Test message ${i} with "quotes" & 100% symbols`, images: [], triaged: false };
  }
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: msgs }));
  return dir;
}

function sync(dir, env = {}, { cfg = {}, ok = true } = {}) {
  const res = spawnSync(process.execPath, ["sync.js", "--no-forum", "--no-github", "--no-images"], {
    cwd: ROOT, encoding: "utf8",
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: tempConfig(dir, cfg), CLAUDE_CMD: script("fake-claude"), ...env },
  });
  if (ok) assert.equal(res.status, 0, `sync failed:\n${res.stdout}\n${res.stderr}`);
  else assert.notEqual(res.status, 0, `sync should have failed:\n${res.stdout}`);
  return { out: res.stdout, messages: JSON.parse(fs.readFileSync(path.join(dir, "messages.json"), "utf8")).messages };
}

test("sync triages pending messages through the Claude CLI and saves the result", () => {
  const dir = dataWithMessages();
  const log = path.join(dir, "claude-call.json");
  const { out, messages } = sync(dir, { FAKE_CLAUDE_LOG: log });
  assert.match(out, /3 new message\(s\) to triage/);
  assert.match(out, /Fake triage: skipped 3/);
  assert.ok(Object.values(messages).every((m) => m.triaged), "every message should be marked triaged");
  assert.equal(messages["pasted:1001"].skipReason, "fake-claude test run");

  const call = JSON.parse(fs.readFileSync(log, "utf8"));
  const schema = JSON.parse(call.args[call.args.indexOf("--json-schema") + 1]);
  assert.deepEqual(Object.keys(schema.properties), ["report", "updates", "creates", "skipped"]);
  assert.equal(call.args[call.args.indexOf("--tools") + 1], "");
});

test("the desk's own triage instructions and a project's notes reach Claude; the default comes back when they're cleared", () => {
  const dir = dataWithMessages();
  const log = path.join(dir, "claude-call.json");
  const own = "Be brief. File everything about {project} as a feature, tagged with {tags}.";
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, claude: { prompt: own },
    projects: [{ ...TEST_PROJECT, tags: "Login or Sync", notes: "\"Sync\" means the cloud backup." }] }));
  sync(dir, { FAKE_CLAUDE_LOG: log });
  let { prompt } = JSON.parse(fs.readFileSync(log, "utf8"));
  assert.match(prompt, /^You triage user feedback for Test App\./, "who and what it is stays generated");
  assert.match(prompt, /Be brief\. File everything about Test App as a feature, tagged with Login or Sync\./);
  assert.doesNotMatch(prompt, /For every new message decide one of/, "the default instructions are replaced");
  assert.match(prompt, /# Notes on Test App from the developer\n"Sync" means the cloud backup\.\n\n# Existing tickets/);
  assert.match(prompt, /# New messages/);

  const dir2 = dataWithMessages();
  sync(dir2, { FAKE_CLAUDE_LOG: log });
  ({ prompt } = JSON.parse(fs.readFileSync(log, "utf8")));
  assert.match(prompt, /For every new message decide one of/);
  assert.match(prompt, /"tags": tags for the ticket: short names of the parts of the project/);
  assert.doesNotMatch(prompt, /Notes on/);
});

test("a message Claude leaves out stays pending, and is given up on after 3 misses", () => {
  const dir = dataWithMessages();
  const drop = { FAKE_CLAUDE_DROP: "1" };

  let { out, messages } = sync(dir, drop);
  assert.match(out, /Claude didn't file 1 message\(s\): pasted:1003\. They stay pending/);
  assert.equal(messages["pasted:1003"].triaged, false);
  assert.equal(messages["pasted:1003"].triageMisses, 1);
  assert.ok(messages["pasted:1001"].triaged && messages["pasted:1002"].triaged);

  ({ out } = sync(dir, drop));
  assert.match(out, /1 new message\(s\) to triage/, "only the left-out message is sent again");
  assert.match(out, /Claude didn't file 1 message/);

  ({ out, messages } = sync(dir, drop));
  assert.match(out, /Claude left out pasted:1003 3 times; marked as triaged without a ticket/);
  assert.equal(messages["pasted:1003"].triaged, true);

  ({ out } = sync(dir, drop));
  assert.match(out, /Nothing new to triage/);
});

test("claude.configDir pins triage to that folder's login and leaves API keys out", () => {
  const dir = dataWithMessages();
  const log = path.join(dir, "claude-call.json");
  const profile = path.join(dir, "claude-personal");
  const { out } = sync(dir, { FAKE_CLAUDE_LOG: log, ANTHROPIC_API_KEY: "test-key-not-real" }, { cfg: { claude: { configDir: profile } } });
  assert.match(out, /Claude: using fake@example\.com \(Fake Org\) from .*claude-personal/);
  const call = JSON.parse(fs.readFileSync(log, "utf8"));
  assert.equal(call.env.CLAUDE_CONFIG_DIR, profile);
  assert.equal(call.env.hasApiKey, false);
});

test("without configDir the CLI's own login and environment are used as before", () => {
  const dir = dataWithMessages();
  const log = path.join(dir, "claude-call.json");
  sync(dir, { FAKE_CLAUDE_LOG: log, ANTHROPIC_API_KEY: "test-key-not-real", CLAUDE_CONFIG_DIR: "" });
  const call = JSON.parse(fs.readFileSync(log, "utf8"));
  assert.equal(call.env.CLAUDE_CONFIG_DIR, null);
  assert.equal(call.env.hasApiKey, true);
});

test("a signed-out account stops the sync with sign-in instructions and triages nothing", () => {
  const dir = dataWithMessages();
  const { out, messages } = sync(dir, { FAKE_CLAUDE_SIGNED_OUT: "1" }, { cfg: { claude: { configDir: path.join(dir, "p") } }, ok: false });
  assert.match(out, /isn't signed in for .*[\\/]p\. In PowerShell run {2}\$env:CLAUDE_CONFIG_DIR=/);
  assert.ok(Object.values(messages).every((m) => !m.triaged));
});

test("handoff saves the brief and returns a claude://code/new link for the repo folder", async () => {
  const dir = tempData();
  const repo = path.join(dir, "repo");
  writeSettings(dir, [{ ...TEST_PROJECT, repoPath: repo }, { id: "other", name: "Other", prefix: "ot" }]);
  const port = 4400 + Math.floor(Math.random() * 500);
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT,
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: tempConfig(dir), PORT: String(port) } });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on("data", (d) => /running at/.test(d) && resolve());
      server.on("exit", (c) => reject(new Error(`server exited with ${c}`)));
    });
    const post = (body) => fetch(`http://127.0.0.1:${port}/api/handoff`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

    const short = "## [Bug] Fix it\n\nWith & and 100% and \"quotes\" and Ã¦Ã¸Ã¥.";
    let r = await post({ name: "ta-001-bug", markdown: short, project: "test" });
    const other = await post({ name: "ot-001-bug", markdown: short, project: "other" });
    assert.equal(new URL(other.url).searchParams.get("folder"), null, "Other has no repoPath set");
    assert.match((await post({ name: "x", markdown: short, project: "nope" })).error, /Unknown project/);
    assert.equal(r.inline, true);
    const u = new URL(r.url);
    assert.equal(u.protocol + "//" + u.host + u.pathname, "claude://code/new");
    assert.equal(u.searchParams.get("q"), short);
    assert.equal(u.searchParams.get("folder"), repo);
    assert.equal(fs.readFileSync(path.join(dir, "briefs", "ta-001-bug.md"), "utf8"), short);

    const long = "Line with spaces and Ã¦Ã¸Ã¥\n".repeat(1000);
    r = await post({ name: "../escape attempt", markdown: long, project: "test" });
    assert.equal(r.inline, false);
    assert.ok(r.url.length < 2000);
    assert.equal(path.dirname(r.file), path.join(dir, "briefs"), "the name can't leave data/briefs/");
    assert.match(new URL(r.url).searchParams.get("q"), /Read the feedback brief in .*escape_attempt\.md/);
    assert.equal(fs.readFileSync(r.file, "utf8"), long);
  } finally {
    server.kill();
  }
});

// Two projects, one turned off, each with a pasted message waiting.
test("a disabled project's messages wait until it's enabled again", () => {
  const dir = tempData();
  writeSettings(dir, [TEST_PROJECT, { id: "other", name: "Other App", prefix: "oa", sources: [], enabled: false }]);
  const msg = (key, project) => ({ key, project, source: "pasted", kind: "pasted", n: 0, sub: 0, author: "Tester", role: "reporter",
    date: "2026-11-02T10:00:00Z", url: "", rawUrl: "", replyTo: null, replyToKey: null, text: `Feedback on ${project}`, images: [], triaged: false });
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: { "pasted:1": msg("pasted:1", "test"), "other/pasted:2": msg("other/pasted:2", "other") } }));
  const { out, messages } = sync(dir, { FAKE_CLAUDE_CREATE: "1" });
  assert.match(out, /1 new message\(s\) to triage/);
  assert.equal(messages["pasted:1"].triaged, true);
  assert.equal(messages["other/pasted:2"].triaged, false);
});

test("data from another version is refused, not misread", () => {
  const dir = tempData();
  fs.writeFileSync(path.join(dir, "db.json"), JSON.stringify({ version: 2, items: {}, sources: {} }));
  const res = spawnSync(process.execPath, ["sync.js", "--no-images"], { cwd: ROOT, encoding: "utf8",
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: tempConfig(dir), CLAUDE_CMD: script("fake-claude") } });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /data version 2; this Feedbackkeeper reads version 4/);
});
