// Offline tests of triage through other agents than Claude Code: the Codex CLI, Gemini CLI and your own command
// (test/fake-agent.js stands in for all three), the answer checks, older settings, and where hand-offs go.
// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const fake = path.join(ROOT, "test", win ? "fake-agent.cmd" : "fake-agent.js");
if (!win) fs.chmodSync(fake, 0o755);

function dataWithMessages(settingsExtra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, ...settingsExtra, projects: [{ id: "test", name: "Test App", prefix: "ta", keyPrefix: "", sources: [] }] }));
  const msgs = {};
  for (let i = 1; i <= 2; i++) {
    const key = `pasted:${1000 + i}`;
    msgs[key] = { key, project: "test", source: "pasted", kind: "pasted", n: 0, sub: 0, author: "Tester", role: "reporter", date: `2026-10-0${i}T10:00:00Z`,
      url: "", rawUrl: "", replyTo: null, text: `Test message ${i}`, images: [], triaged: false };
  }
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: msgs }));
  return dir;
}
function env(dir, cfg, extra = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FEEDBACK(DESK|KEEPER)_|CLAUDE_|CODEX_|GEMINI_)/.test(k)));
  const file = path.join(dir, "test-config.json");
  fs.writeFileSync(file, JSON.stringify(cfg));
  return { ...clean, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: file, FAKE_AGENT_LOG: path.join(dir, "calls.jsonl"), ...extra };
}
function sync(dir, cfg, extra) {
  const r = spawnSync(process.execPath, ["sync.js", "--no-images"], { cwd: ROOT, encoding: "utf8", env: env(dir, cfg, extra) });
  const messages = JSON.parse(fs.readFileSync(path.join(dir, "messages.json"), "utf8")).messages;
  const calls = fs.existsSync(path.join(dir, "calls.jsonl")) ? fs.readFileSync(path.join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { code: r.status, out: r.stdout + r.stderr, messages, calls };
}
const allTriaged = (messages) => Object.values(messages).every((m) => m.triaged && m.skipReason === "fake-agent test run");

test("the Codex CLI triages read-only, held to a strict schema, with its own home folder", () => {
  const dir = dataWithMessages();
  const { code, out, messages, calls } = sync(dir, { triage: { agent: "codex" }, codex: { command: fake, model: "gpt-test", configDir: path.join(dir, "codex-home") } });
  assert.equal(code, 0, out);
  assert.match(out, /Codex: using ChatGPT from .*codex-home\./);
  assert.match(out, /Codex: triaging Test App messages 1–2 of 2 \(gpt-test\)/);
  assert.doesNotMatch(out, /Claude usage/, "only Claude reports a cost");
  assert.ok(allTriaged(messages));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(calls[0].args.indexOf("--model"), calls[0].args.indexOf("--model") + 2), ["--model", "gpt-test"]);
  assert.equal(calls[0].env.CODEX_HOME, path.join(dir, "codex-home"));
  assert.doesNotMatch(calls[0].prompt, /# Answer format/, "Codex holds the answer to the schema itself");
});

test("a signed-out Codex stops the sync with how to sign in", () => {
  const dir = dataWithMessages();
  const { code, out, messages } = sync(dir, { triage: { agent: "codex" }, codex: { command: fake } }, { FAKE_AGENT_SIGNED_OUT: "1" });
  assert.notEqual(code, 0);
  assert.match(out, /OpenAI Codex CLI isn't signed in\. Run {2}codex login {2}in a terminal\./);
  assert.ok(Object.values(messages).every((m) => !m.triaged));
});

test("Gemini CLI gets the schema in the prompt, and is asked once more when its answer doesn't fit", () => {
  const dir = dataWithMessages({ triage: { agent: "gemini", models: { gemini: "gemini-2.5-pro" } } });
  let { code, out, messages, calls } = sync(dir, { gemini: { command: fake } }, { FAKE_AGENT_BAD: "1" });
  assert.equal(code, 0, out);
  assert.ok(allTriaged(messages));
  assert.equal(calls.length, 2);
  assert.match(calls[0].prompt, /# Answer format\nAnswer with one JSON object/);
  assert.match(calls[1].prompt, /Your last answer didn't fit the schema: answer is missing "report"\./);
  assert.ok(calls[0].args.includes("gemini-2.5-pro"));

  // Wrong twice: the batch fails and its messages stay pending.
  const dir2 = dataWithMessages({ triage: { agent: "gemini" } });
  ({ code, out, messages } = sync(dir2, { gemini: { command: fake } }, { FAKE_AGENT_BAD: "2" }));
  assert.notEqual(code, 0);
  assert.match(out, /Gemini's answer didn't fit the schema twice: answer is missing "report"/);
  assert.ok(Object.values(messages).every((m) => !m.triaged));
});

test("your own command gets the prompt on stdin and the schema's path, and is named in the log", () => {
  const dir = dataWithMessages({ triage: { agent: "command", models: { command: "local-model" } } });
  const { code, out, messages, calls } = sync(dir, { agentCommand: { command: process.execPath, args: [path.join(ROOT, "test", "fake-agent.js")], name: "Local LLM" } });
  assert.equal(code, 0, out);
  assert.match(out, /Local LLM: triaging Test App messages/);
  assert.ok(allTriaged(messages));
  assert.equal(calls[0].env.model, "local-model");
  assert.ok(calls[0].env.schema, "FEEDBACKKEEPER_SCHEMA was set");
  assert.equal(fs.existsSync(calls[0].env.schema), false, "the schema's temporary folder is cleaned up");
});

test("the answer helpers: strict schemas, nulls, checks and JSON inside text", () => {
  const code = `
    const a = await import("./lib/agents.js");
    const s = { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string" }, status: { type: "string", enum: ["open", "done"] }, tags: { type: "array", items: { type: "string" } } } };
    console.log(JSON.stringify({
      strict: a.strictSchema(s),
      stripped: a.stripNulls({ id: "x", status: null, list: [{ a: null, b: 1 }] }),
      bad: a.checkAnswer(s, { id: 3, status: "nope", extra: 1, tags: ["a", 2] }),
      good: a.checkAnswer(s, { id: "x", tags: [] }),
      fenced: a.jsonIn("Sure!\\n\`\`\`json\\n{\\"id\\": \\"x\\"}\\n\`\`\`"),
      prose: a.jsonIn("The answer is {\\"id\\": \\"y\\"} as asked."),
      none: a.jsonIn("no json here"),
    }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8", env: env(fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-")), {}) });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.strict.required, ["id", "status", "tags"]);
  assert.deepEqual(j.strict.properties.status, { type: ["string", "null"], enum: ["open", "done", null] });
  assert.deepEqual(j.strict.properties.tags.type, ["array", "null"]);
  assert.deepEqual(j.stripped, { id: "x", list: [{ b: 1 }] });
  assert.deepEqual(j.bad, ["answer.id should be string, not integer", "answer.status should be one of open, done", "answer has \"extra\", which isn't in the schema", "answer.tags[1] should be string, not integer"]);
  assert.deepEqual(j.good, []);
  assert.deepEqual([j.fenced, j.prose, j.none], [{ id: "x" }, { id: "y" }, null]);
});

test("older settings still work, the agent is chosen and checked, and hand-offs go where they're set to", async () => {
  // A desk from before there was a choice: "claude" in settings.json, batch size under "claude" in config.json.
  const dir = dataWithMessages({ claude: { model: "opus", configDir: "~/.claude-work", prompt: "Mine." } });
  const repo = path.join(dir, "repo");
  const s = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
  s.projects[0].repoPath = repo;
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify(s));
  const port = 6100 + Math.floor(Math.random() * 300);   // a range no other test file uses
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: env(dir, { claude: { command: fake, batchSize: 7 } }, { PORT: String(port) }) });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on("data", (d) => /running at/.test(d) && resolve());
      server.on("exit", (c) => reject(new Error(`server exited with ${c}`)));
    });
    const call = async (method, p, body) => {
      const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };
    let r = await call("GET", "/api/settings");
    assert.deepEqual([r.body.triage.agent, r.body.triage.model, r.body.triage.configDir, r.body.triage.batchSize, r.body.triage.prompt], ["claude", "opus", "~/.claude-work", 7, "Mine."]);
    assert.deepEqual(r.body.triage.agents.map((a) => [a.id, a.available]), [["claude", true], ["codex", true], ["gemini", true], ["command", false]]);
    assert.deepEqual([r.body.handoff.target, r.body.handoff.name], ["claude", "Claude Code"]);

    // Switching to Codex keeps Claude's model and folder for when you switch back.
    r = await call("PUT", "/api/settings/triage", { agent: "codex", model: "gpt-5-codex", configDir: "" });
    assert.deepEqual([r.body.triage.agent, r.body.triage.model, r.body.triage.models.claude, r.body.triage.prompt], ["codex", "gpt-5-codex", "opus", "Mine."]);
    r = await call("PUT", "/api/settings/triage", { agent: "claude" });
    assert.deepEqual([r.body.triage.model, r.body.triage.configDir], ["opus", "~/.claude-work"]);
    r = await call("PUT", "/api/settings/triage", { agent: "command" });
    assert.match(r.body.error, /needs agentCommand\.command in config\.json/);
    r = await call("PUT", "/api/settings/triage", { agent: "skynet" });
    assert.equal(r.status, 400);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
    assert.equal(saved.claude, undefined, "the old key is replaced by \"triage\"");
    assert.equal(saved.triage.agent, "claude");
    r = await call("GET", "/api/state");
    assert.equal(r.body.config.agent, "Claude");

    // Hand-off: Claude Code (a claude:// link in the repo folder), Cursor (its prompt link), or another agent (no link).
    const brief = { name: "ta-001-bug", markdown: "# Brief\n\nFix it.", project: "test" };
    r = await call("POST", "/api/handoff", brief);
    assert.match(r.body.url, /^claude:\/\/code\/new\?q=%23%20Brief.*&folder=/);
    r = await call("PUT", "/api/settings/handoff", { target: "cursor" });
    assert.deepEqual([r.body.handoff.target, r.body.handoff.name], ["cursor", "Cursor"]);
    r = await call("POST", "/api/handoff", brief);
    assert.equal(r.body.url, "cursor://anysphere.cursor-deeplink/prompt?text=%23%20Brief%0A%0AFix%20it.");
    // A brief too long for a link: read from data/briefs/ on this computer, fetched from the desk from another one.
    const long = { ...brief, name: "ta-002-change", markdown: "# Long\n\n" + "x".repeat(9000) };
    r = await call("POST", "/api/handoff", long);
    assert.equal(r.body.inline, false);
    assert.match(decodeURIComponent(r.body.url), /Read the feedback brief in .*ta-002-change\.md/);
    r = await call("POST", "/api/handoff", { ...long, origin: "http://server.local:4321" });
    assert.deepEqual([r.body.brief, r.body.paste], ["http://server.local:4321/briefs/ta-002-change.md", false]);
    assert.match(decodeURIComponent(r.body.url), /Fetch the feedback brief from http:\/\/server.local:4321\/briefs\/ta-002-change\.md/);
    const got = await fetch(`http://127.0.0.1:${port}/briefs/ta-002-change.md`);
    assert.equal(got.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.equal(await got.text(), long.markdown);
    assert.equal((await fetch(`http://127.0.0.1:${port}/briefs/..%2Fsettings.json`)).status, 403, "only briefs");
    assert.equal((await call("GET", "/api/state")).body.config.needsLogin, false);
    r = await call("PUT", "/api/settings/handoff", { target: "other", name: "Codex" });
    assert.deepEqual([r.body.handoff.name], ["Codex"]);
    r = await call("POST", "/api/handoff", brief);
    assert.equal(r.body.url, null);
    assert.ok(fs.existsSync(r.body.file), "the brief is still saved");
    assert.equal((await call("GET", "/api/state")).body.config.handoff.name, "Codex");
    r = await call("PUT", "/api/settings/handoff", { target: "fax" });
    assert.equal(r.status, 400);
    // Turned off: the setting sticks, and nothing is handed off.
    r = await call("PUT", "/api/settings/handoff", { target: "none" });
    assert.equal(r.body.handoff.target, "none");
    assert.equal((await call("GET", "/api/state")).body.config.handoff.target, "none");
    r = await call("POST", "/api/handoff", brief);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /turned off/);
  } finally {
    server.kill();
  }
});

test("with no agent chosen, triage uses the first CLI found on this computer, and hand-offs follow it", () => {
  const dir = dataWithMessages();
  const { code, out, messages } = sync(dir, { claude: { command: path.join(dir, "no-such-claude") }, codex: { command: fake } });
  assert.equal(code, 0, out);
  assert.match(out, /Codex: triaging Test App messages 1–2 of 2/);
  assert.ok(allTriaged(messages));
  const r = spawnSync(process.execPath, ["--input-type=module", "-e",
    'const a = await import("./lib/admin.js"); const v = a.settingsView(); console.log(JSON.stringify([v.triage.agent, v.triage.detected, v.handoff.target, v.handoff.name]));'],
    { cwd: ROOT, encoding: "utf8", env: env(dir, { claude: { command: path.join(dir, "no-such-claude") }, codex: { command: fake } }) });
  assert.deepEqual(JSON.parse(r.stdout), ["codex", true, "other", "Codex"], r.stderr);
});
