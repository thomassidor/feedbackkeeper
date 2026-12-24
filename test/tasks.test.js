// Offline tests of a task list of your own: sending tickets to its command, and the task a ticket shows. Run with
// `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ticket = (id, project, extra = {}) => ({ id, project, type: "bug", area: "", tags: [], title: `Ticket ${id}`, status: "open", summary: "",
  threadStatus: "", task: "", criteria: [], posts: [], images: [], reporters: [], firstPost: null, source: null, notes: "", queued: true, handedOffAt: null,
  locked: [], createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", ...extra });

// The stand-in for the task list's command: writes down its arguments, then does what its first one says.
const COMMAND = `
import fs from "node:fs";
const [how, log, ...ids] = process.argv.slice(2);
fs.appendFileSync(log, JSON.stringify(ids) + "\\n");
if (how === "fail") { console.error("some detail\\nTwo folders fit this project."); process.exit(1); }
console.log("working on it\\n#12 queued: " + ids.join(", "));
`;

async function desk(how, target = "other") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
  const at = (f) => path.join(dir, f), log = at("sent.log");
  const project = (id, prefix) => ({ id, name: id, prefix, keyPrefix: "", sources: [] });
  fs.writeFileSync(at("command.mjs"), COMMAND);
  fs.writeFileSync(at("settings.json"), JSON.stringify({ version: 1, handoff: { target, name: "Codex" }, projects: [project("app", "ap"), project("other", "ot")] }));
  fs.writeFileSync(at("db.json"), JSON.stringify({ version: 4, sources: {}, nextIds: {}, items: Object.fromEntries(
    [ticket("ap-001", "app"), ticket("ap-002", "app"), ticket("ap-003", "app"), ticket("ot-001", "other")].map((t) => [t.id, t])) }));
  const port = await freePort();
  fs.writeFileSync(at("config.json"), JSON.stringify({ port, ...(how ? { taskList: { command: process.execPath, args: [at("command.mjs"), how, log], name: "my list" } } : {}) }));
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: at("config.json") } });
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => String(d).includes("running at") && resolve());
    child.on("exit", (code) => reject(new Error(`the desk stopped (${code})`)));
  });
  const call = async (p, body, method = body ? "POST" : "GET") => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { call, stop: () => child.kill(), item: async (id) => (await call(`/api/items/${id}`)).body,
    sent: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}

test("sending tickets runs the command from config.json with their ids, and nothing else of the request", async () => {
  const d = await desk("work");
  try {
    const state = (await d.call("/api/state")).body;
    assert.deepEqual(state.config.taskList, { name: "my list" }, "the browser hears the name only");
    assert.ok(!JSON.stringify((await d.call("/api/settings")).body).includes("command.mjs"), "nor on the settings page");

    const r = await d.call("/api/tasks", { ids: ["ap-001", "ap-002", "ap-001"], command: "rm", args: ["-rf"], project: "other" });
    assert.deepEqual([r.status, r.body.message], [200, "#12 queued: ap-001, ap-002"]);
    assert.deepEqual(d.sent(), [["ap-001", "ap-002"]]);
    const it = await d.item("ap-001");
    assert.equal(it.queued, false);
    assert.ok(it.handedOffAt, "marked handed off, also when the command says nothing to the desk");

    for (const [ids, status] of [[[], 400], ["ap-001", 400], [["--help"], 404], [["__proto__"], 404], [["ap-003", "ot-001"], 400]])
      assert.equal((await d.call("/api/tasks", { ids })).status, status, JSON.stringify(ids));
    await d.call("/api/items/ap-003/task", { name: "Task #9", state: "running" });
    const taken = await d.call("/api/tasks", { ids: ["ap-003"] });
    assert.deepEqual([taken.status, taken.body.error], [409, "ap-003 is in Task #9 already."]);
    assert.equal(d.sent().length, 1);
  } finally { d.stop(); }
});

test("a command that fails says why, and the tickets stay in the queue", async () => {
  const d = await desk("fail");
  try {
    const r = await d.call("/api/tasks", { ids: ["ap-001"] });
    assert.deepEqual([r.status, r.body.error], [502, "Two folders fit this project."]);
    const it = await d.item("ap-001");
    assert.deepEqual([it.queued, it.handedOffAt], [true, null]);
  } finally { d.stop(); }
});

test("without a command, or with hand-off off, nothing can be sent", async () => {
  for (const [how, target] of [[null, "other"], ["work", "none"]]) {
    const d = await desk(how, target);
    try {
      assert.equal((await d.call("/api/tasks", { ids: ["ap-001"] })).status, 400);
      assert.deepEqual(d.sent(), []);
    } finally { d.stop(); }
  }
});

test("a ticket shows its task, and suggests Done once when the task is done", async () => {
  const d = await desk(null);
  const task = (id, name, state) => d.call(`/api/items/${id}/task`, { name, state });
  try {
    assert.equal((await task("ap-001", "Task #3", "lost")).status, 400);
    assert.equal((await task("ap-001", " ", "queued")).status, 400);
    assert.equal((await task("ap-404", "Task #3", "queued")).status, 404);

    let it = (await task("ap-001", "Task\n#3", "queued")).body;
    assert.deepEqual([it.handoff.name, it.handoff.state, it.queued], ["Task #3", "queued", false]);
    const since = it.handedOffAt;
    it = (await task("ap-001", "Task #3", "running")).body;
    assert.deepEqual([it.handoff.state, it.handedOffAt, it.suggestion], ["running", since, undefined]);

    it = (await task("ap-001", "Task #3", "done")).body;
    assert.equal(it.status, "open", "the status stays yours");
    assert.deepEqual([it.suggestion.status, it.suggestion.reason, it.suggestion.by], ["done", "Task #3 is done.", "Your task list"]);
    await d.call("/api/items/ap-001/suggestion", { accept: false });
    it = (await task("ap-001", "Task #3", "done")).body;
    assert.equal(it.suggestion, undefined, "dismissed stays dismissed when the list repeats itself");

    // Called off: free for another one. An old task's end doesn't touch a newer one's mark.
    await task("ap-002", "Task #4", "queued");
    it = (await task("ap-002", "Task #4", "cancelled")).body;
    assert.deepEqual([it.handoff, it.handedOffAt], [undefined, null]);
    await task("ap-002", "Task #5", "running");
    assert.equal((await task("ap-002", "Task #4", "cancelled")).body.handoff.name, "Task #5");
    // "Clear handed off" clears the task too.
    it = (await d.call("/api/items/ap-002", { handedOffAt: null }, "PATCH")).body;
    assert.equal(it.handoff, undefined);

    // Merged into another ticket: the task goes along, and its news still arrives.
    await task("ap-002", "Task #6", "running");
    await d.call("/api/items/ap-002/merge", { into: "ap-003" });
    assert.equal((await d.item("ap-003")).handoff.name, "Task #6");
    assert.equal((await task("ap-002", "Task #6", "done")).body.id, "ap-003");
    assert.equal((await d.item("ap-003")).handoff.state, "done");
  } finally { d.stop(); }
});
