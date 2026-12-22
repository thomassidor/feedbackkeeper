// npm run demo: the made-up desk starts, triages its history through the real code, plays back a sync, and
// leaves nothing behind. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HISTORY, INCOMING, PROJECTS } from "../demo/seed.js";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the demo desk has made-up tickets, plays back a sync and cleans up", async () => {
  const port = await freePort();
  // Settings that must not leak into the demo: it always runs on this computer, with its own data.
  const child = spawn(process.execPath, ["scripts/demo.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: "0.0.0.0", FEEDBACKKEEPER_DATA: "/nonexistent" } });
  let log = "";
  child.stderr.on("data", (d) => (log += d));
  const ready = new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => { log += d; if (/Demo: made-up/.test(log) && /Data folder: .+\n/.test(log)) resolve(); });
    child.on("exit", (c) => reject(new Error(`demo exited with ${c}: ${log}`)));
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  try {
    await ready;
    const dir = /Data folder: (.+)/.exec(log)[1].trim();
    assert.ok(fs.existsSync(path.join(dir, "db.json")));
    assert.match(log, /running at http:\/\/localhost:/, "only this computer");
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).then((r) => r.json());

    let s = await get("/api/state");
    assert.equal(s.config.demo, true);
    assert.deepEqual(s.projects.map((p) => p.id), PROJECTS.map((p) => p.id));
    const creates = HISTORY.filter((e) => e.t.create).length;
    assert.equal(s.items.length, creates, "every create in the seed became a ticket");
    const byTitle = Object.fromEntries(s.items.map((i) => [i.title, i]));
    const widget = byTitle["Home screen widget with the next high and low tide"];
    assert.equal(widget.status, "planned", "a follow-up changed the status");
    assert.equal(widget.posts.length, 3, "follow-ups joined the ticket");
    assert.equal(widget.release, "2.4.0");
    assert.equal(widget.queued, true);
    assert.equal(byTitle["Tide times are an hour off after the clocks change"].status, "done");
    assert.equal(s.items.filter((i) => i.release === "2.3.0").length, 3);
    const links = JSON.stringify(s).match(/https?:\/\/[^"\s)]+/g) || [];
    assert.ok(links.length > 20);
    assert.deepEqual(links.filter((u) => !/^https:\/\/([\w-]+\.)*example\.com\//.test(u)), [], "every address in the demo is made up");

    // Sync plays back the first group of new messages.
    let r = await fetch(`http://127.0.0.1:${port}/api/sync`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r.status, 202);
    for (let i = 0; i < 50 && (await get("/api/sync")).running; i++) await new Promise((ok) => setTimeout(ok, 100));
    s = await get("/api/state");
    assert.equal(s.items.length, creates + INCOMING[0].filter((e) => e.t.create).length);
    assert.equal(s.items.find((i) => i.id === widget.id).posts.length, 4);

    // The source check doesn't reach out.
    r = await fetch(`http://127.0.0.1:${port}/api/sources/check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://github.com/someone/something" }) });
    assert.match((await r.json()).info, /doesn't fetch anything/);

    child.kill("SIGTERM");
    await exited;
    // On Windows a kill from here ends the process without its exit handlers (Ctrl+C in a console does run them).
    if (process.platform !== "win32") assert.equal(fs.existsSync(dir), false, "the demo's folder is deleted");
    else fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    child.kill();
  }
});
