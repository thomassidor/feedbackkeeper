// Offline tests of fixing the agent's filing by hand: merging a duplicate ticket into another and moving a
// message to another ticket, through the desk's API. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const post = (key, author, extra = {}) => ({ key, source: "forum", kind: "discourse", n: Number(key.split(":")[1]), sub: 0, author, role: "reporter",
  date: `2026-11-${key.split(":")[1].padStart(2, "0")}`, url: "", gist: "g", ...extra });
const ticket = (id, project, posts, extra = {}) => ({ id, project, type: "bug", area: "", tags: [], title: `Ticket ${id}`, status: "open",
  summary: "", threadStatus: "", task: "", criteria: [], posts, images: [], reporters: [...new Set(posts.map((p) => p.author))].sort(),
  firstPost: Math.min(...posts.map((p) => p.n)), source: null, notes: "", queued: false, handedOffAt: null, locked: [],
  createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", ...extra });

async function desk(items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
  const project = (id, prefix) => ({ id, name: id, prefix, keyPrefix: "", sources: [] });
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, projects: [project("app", "ap"), project("other", "ot")] }));
  fs.writeFileSync(path.join(dir, "db.json"), JSON.stringify({ version: 4, items, sources: {}, nextIds: {} }));
  const port = await freePort();
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ port }));
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: path.join(dir, "config.json") } });
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => String(d).includes("running at") && resolve());
    child.on("exit", (code) => reject(new Error(`the desk stopped (${code})`)));
  });
  const call = async (p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { call, stop: () => child.kill(), db: () => JSON.parse(fs.readFileSync(path.join(dir, "db.json"), "utf8")) };
}

test("merging a duplicate combines everything into the other ticket and remembers where it went", async () => {
  const d = await desk({
    "ap-001": ticket("ap-001", "app", [post("forum:5", "ann")], { tags: ["Sync"], notes: "Keep it small.", status: "planned", locked: ["status"], images: [{ url: "a.png", postKey: "forum:5" }] }),
    "ap-002": ticket("ap-002", "app", [post("forum:3", "bob"), post("forum:5", "ann")], { tags: ["Login"], notes: "Seen on Android.", release: "1.2.0", queued: true, images: [{ url: "b.png", postKey: "forum:3" }] }),
    "ap-003": ticket("ap-003", "app", [post("forum:9", "cy")]),
    "ot-001": ticket("ot-001", "other", [post("forum:7", "dee")]),
  });
  try {
    assert.equal((await d.call("/api/items/ap-002/merge", { into: "ot-001" })).status, 400, "not across projects");
    assert.equal((await d.call("/api/items/ap-002/merge", { into: "ap-002" })).status, 400, "not into itself");
    assert.equal((await d.call("/api/items/ap-002/merge", { into: "ap-404" })).status, 400);

    const r = await d.call("/api/items/ap-002/merge", { into: "ap-001" });
    assert.equal(r.status, 200);
    const to = r.body.to;
    assert.deepEqual(to.posts.map((p) => p.key), ["forum:3", "forum:5"], "messages in date order, none twice");
    assert.deepEqual(to.reporters, ["ann", "bob"]);
    assert.equal(to.firstPost, 3);
    assert.deepEqual(to.images.map((i) => i.url), ["a.png", "b.png"]);
    assert.deepEqual(to.tags, ["Sync", "Login"]);
    assert.equal(to.notes, "Keep it small.\n\nFrom ap-002 (Ticket ap-002):\nSeen on Android.");
    assert.equal(to.status, "planned", "the kept ticket's status stays");
    assert.equal(to.release, "1.2.0", "a release it lacked comes along");
    assert.equal(to.queued, true);

    // ap-001 then goes into ap-003: the older merge follows it.
    await d.call("/api/items/ap-001/merge", { into: "ap-003" });
    const { items, merged } = d.db();
    assert.deepEqual(Object.keys(items).sort(), ["ap-003", "ot-001"]);
    assert.deepEqual(merged, { "ap-002": "ap-003", "ap-001": "ap-003" });
    assert.deepEqual((await d.call("/api/state")).body.merged, merged);
  } finally { d.stop(); }
});

test("moving a message takes its images along, and a ticket left empty is removed", async () => {
  const d = await desk({
    "ap-001": ticket("ap-001", "app", [post("forum:2", "ann"), post("forum:4", "bob")], { images: [{ url: "x.png", postKey: "forum:4" }] }),
    "ap-002": ticket("ap-002", "app", [post("forum:6", "cy")]),
  });
  try {
    assert.equal((await d.call("/api/items/ap-001/move", { key: "forum:99", to: "ap-002" })).status, 400);
    let r = await d.call("/api/items/ap-001/move", { key: "forum:4", to: "ap-002" });
    assert.deepEqual(r.body.from.posts.map((p) => p.key), ["forum:2"]);
    assert.deepEqual(r.body.from.reporters, ["ann"]);
    assert.deepEqual(r.body.from.images, []);
    assert.deepEqual(r.body.to.posts.map((p) => p.key), ["forum:4", "forum:6"]);
    assert.deepEqual(r.body.to.reporters, ["bob", "cy"]);
    assert.equal(r.body.to.firstPost, 4);
    assert.deepEqual(r.body.to.images.map((i) => i.url), ["x.png"]);

    r = await d.call("/api/items/ap-001/move", { key: "forum:2", to: "ap-002" });
    assert.equal(r.body.from, null);
    assert.deepEqual(d.db().merged, { "ap-001": "ap-002" });
    assert.equal(d.db().items["ap-001"], undefined);
  } finally { d.stop(); }
});
