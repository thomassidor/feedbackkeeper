// Offline tests of projects and sources: settings.json, pasted URLs, and every source type fetching from a
// fake forum, GitHub and GitLab served here. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const fakeClaude = path.join(ROOT, "test", win ? "fake-claude.cmd" : "fake-claude.js");
if (!win) fs.chmodSync(fakeClaude, 0o755);

const tempData = () => fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
function env(dir, extra = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FEEDBACK(DESK|KEEPER)_|GITHUB_TOKEN|GITLAB_TOKEN|FORGEJO_TOKEN|DISCORD_TOKEN|GOOGLE_PLAY_SERVICE_ACCOUNT)/.test(k)));
  const cfg = path.join(dir, "test-config.json");
  if (!fs.existsSync(cfg)) fs.writeFileSync(cfg, "{}");
  return { ...clean, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: cfg, CLAUDE_CMD: fakeClaude, ...extra };
}
const writeSettings = (dir, projects) => fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, projects }));
const readJson = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const node = (dir, code) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8", env: env(dir) });

// sync.js in a child process, without blocking this one (the fake servers answer from here).
function sync(dir, args = [], extra = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["sync.js", "--no-images", ...args], { cwd: ROOT, env: env(dir, extra) });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("a new install starts empty: no projects, no tickets", () => {
  const dir = tempData();
  const r = node(dir, 'const { store } = await import("./lib/store.js"); const { PROJECTS } = await import("./lib/settings.js"); console.log(JSON.stringify([PROJECTS.length, Object.keys(store.db.items).length, store.db.version]))');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [0, 0, 4]);
  assert.equal(fs.existsSync(path.join(dir, "settings.json")), false, "nothing is invented for a new install");
});

test("settings.json is checked when the desk starts", () => {
  const dir = tempData();
  writeSettings(dir, [
    { id: "one", name: "One", prefix: "ab", sources: [{ id: "forum", type: "discourse-topic", base: "https://f.example.com", topicId: 1 }] },
    { id: "two", name: "Two", prefix: "ab", sources: [{ id: "x", type: "jira" }, { id: "gh", type: "github", repo: "not a repo" }] },
  ]);
  const r = node(dir, 'await import("./lib/settings.js")');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /"one" already uses the prefix "ab"/);
  assert.match(r.stderr, /unknown type "jira"/);
  assert.match(r.stderr, /source "gh": needs the repository as "owner\/name"/);
});

test("a pasted URL becomes source settings", () => {
  const dir = tempData();
  const urls = [
    "https://community.example.com/t/my-app-support/160453",
    "https://community.example.com/t/my-app-support/160453/12",
    "https://example.com/forum/t/42",
    "https://community.example.com/c/apps/feedback/12",
    "https://community.example.com/tag/my-app",
    "https://github.com/owner/repo",
    "https://github.com/owner/repo/issues/3",
    "https://gitlab.com/group/sub/project/-/issues",
    "https://git.example.com/team/app",
    "not a url",
  ];
  const r = node(dir, `const { sourceFromUrl } = await import("./lib/sources/index.js"); console.log(JSON.stringify(${JSON.stringify(urls)}.map(sourceFromUrl)))`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [
    { type: "discourse-topic", base: "https://community.example.com", topicId: 160453 },
    { type: "discourse-topic", base: "https://community.example.com", topicId: 160453 },
    { type: "discourse-topic", base: "https://example.com/forum", topicId: 42 },
    { type: "discourse-category", base: "https://community.example.com", category: 12 },
    { type: "discourse-tag", base: "https://community.example.com", tag: "my-app" },
    { type: "github", repo: "owner/repo" },
    { type: "github", repo: "owner/repo" },
    { type: "gitlab", project: "group/sub/project" },
    { type: "gitlab", base: "https://git.example.com", project: "team/app" },
    null,
  ]);
});

// A forum, GitHub and GitLab in one fake server. Each answers only what the desk should ask for.
function fakeServices() {
  const T = (d) => `2026-12-${d}T10:00:00.000Z`;
  const seen = [];
  const routes = {
    // Discourse: category 5 has topic 77 (active) and topic 78 (quiet since before the source's start date).
    "/c/5/show.json": { category: { id: 5, name: "Feedback", slug: "feedback" } },
    "/c/5.json": { topic_list: { more_topics_url: null, topics: [
      { id: 77, highest_post_number: 2, bumped_at: T("05"), pinned: false },
      { id: 78, highest_post_number: 1, bumped_at: "2026-10-01T10:00:00.000Z", pinned: false },
    ] } },
    "/t/77.json": { id: 77, title: "Dark mode please", slug: "dark-mode-please", highest_post_number: 2, post_stream: { stream: [701, 702] } },
    "/t/77/posts.json": { post_stream: { posts: [
      { id: 701, post_number: 1, username: "alice", created_at: T("04"), updated_at: T("04"), raw: "Please add a dark mode.", cooked: "<p>Please add a dark mode.</p>" },
      { id: 702, post_number: 2, username: "dev", created_at: T("05"), updated_at: T("05"), raw: "On the list for 1.3.", cooked: "<p>On the list for 1.3.</p>" },
    ] } },
    // GitHub: issue 1 (labelled bug, one comment), issue 2 (another label) and pull request 3.
    "/gh/repos/o/r/issues": [
      { number: 1, title: "Crash on start", body: "It crashes. ![screenshot](https://img.example.com/crash.png)", user: { login: "bob" }, labels: [{ name: "bug" }], reactions: { "+1": 4, heart: 1 },
        state: "open", comments: 1, created_at: T("06"), updated_at: T("07"), html_url: "https://github.com/o/r/issues/1", url: "x" },
      { number: 2, title: "How do I…", body: "", user: { login: "bob" }, labels: [{ name: "question" }], state: "open", comments: 0, created_at: T("06"), updated_at: T("06"), html_url: "h", url: "x" },
      { number: 3, title: "Fix crash", body: "", user: { login: "eve" }, labels: [{ name: "bug" }], pull_request: {}, state: "open", comments: 0, created_at: T("06"), updated_at: T("06"), html_url: "h", url: "x" },
    ],
    "/gh/repos/o/r/issues/1/comments": [
      { id: 11, user: { login: "me" }, body: "Fixed in 1.2.1.", created_at: T("07"), updated_at: T("07"), html_url: "https://github.com/o/r/issues/1#issuecomment-11", url: "x" },
    ],
    // GitLab: one issue with an upload; its comments need a token, as on gitlab.com.
    "/gl/api/v4/projects/g%2Fp/issues": [
      { iid: 4, title: "Slow sync", description: "Takes ages ![graph](/uploads/abc/graph.png)", author: { username: "carol" }, state: "opened", labels: [], upvotes: 2,
        user_notes_count: 2, created_at: T("08"), updated_at: T("08"), web_url: "http://gl/g/p/-/issues/4" },
    ],
  };
  const server = http.createServer((req, res) => {
    const p = req.url.split("?")[0];
    seen.push(req.url);
    if (p === "/gl/api/v4/projects/g%2Fp/issues/4/notes") { res.writeHead(401, { "Content-Type": "application/json" }); return res.end('{"message":"401 Unauthorized"}'); }
    if (!(p in routes)) { res.writeHead(404); return res.end("{}"); }
    const body = routes[p];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(Array.isArray(body) && /[?&]page=[2-9]/.test(req.url) ? [] : body));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, base: `http://127.0.0.1:${server.address().port}` })));
}

test("forum categories, GitHub issues and GitLab issues are fetched, filed and read only once", async () => {
  const { server, seen, base } = await fakeServices();
  try {
    const dir = tempData();
    const project = (category) => ({ id: "shop", name: "Shop", prefix: "sh", sources: [
      { id: "forum", type: "discourse-category", base, category, developer: "dev", since: "2026-11-01" },
      { id: "gh", type: "github", apiBase: `${base}/gh`, repo: "o/r", labels: ["Bug"], developer: "me" },
      { id: "gl", type: "gitlab", base: `${base}/gl`, project: "g/p" },
    ] });
    writeSettings(dir, [project(5)]);

    let { code, out } = await sync(dir, [], { FAKE_CLAUDE_CREATE: "1" });
    assert.equal(code, 0, out);
    assert.match(out, /Shop forum: 1 topic\(s\) with new posts/);
    assert.match(out, /Shop GitLab: GitLab only shows comments with a token/);
    assert.match(out, /5 new message\(s\) to triage/);
    assert.ok(!seen.some((u) => u.startsWith("/t/78")), "a topic quiet since before the start date isn't read");

    const msgs = readJson(dir, "messages.json").messages;
    assert.deepEqual(Object.keys(msgs).sort(), ["shop/forum:77-1", "shop/forum:77-2", "shop/gh:1", "shop/gh:1:11", "shop/gl:4"]);
    assert.equal(msgs["shop/forum:77-2"].replyToKey, "shop/forum:77-1", "a post in a category topic continues its topic");
    assert.equal(msgs["shop/forum:77-2"].role, "developer");
    assert.equal(msgs["shop/forum:77-1"].title, "Dark mode please");
    assert.equal(msgs["shop/gh:1:11"].role, "developer");
    assert.equal(msgs["shop/gh:1"].images[0].url, "https://img.example.com/crash.png");
    assert.equal(msgs["shop/gl:4"].images[0].url, `${base}/gl/g/p/uploads/abc/graph.png`);
    assert.equal(msgs["shop/gl:4"].kind, "gitlab");
    assert.equal(msgs["shop/gh:1"].votes, 4, "👍 on an issue are its votes");
    assert.equal(msgs["shop/gl:4"].votes, 2, "upvotes on a GitLab issue are its votes");

    const db = readJson(dir, "db.json");
    const tickets = Object.values(db.items);
    const byKey = (k) => tickets.find((t) => t.posts[0].key === k);
    assert.deepEqual(byKey("shop/forum:77-1").source, { id: "forum", kind: "discourse", name: "Dark mode please", url: `${base}/t/77` });
    assert.equal(byKey("shop/forum:77-1").posts[0].thread, "Dark mode please");
    assert.equal(byKey("shop/forum:77-1").firstPost, null, "category posts aren't numbered in one thread");
    assert.equal(byKey("shop/gh:1").source.name, "GitHub issue #1");
    assert.equal(byKey("shop/gl:4").source.name, "GitLab issue #4");
    assert.equal(byKey("shop/gl:4").images[0].kind, "gitlab");
    assert.ok(tickets.every((t) => t.project === "shop" && /^sh-\d{3}$/.test(t.id)));
    assert.equal(db.sources.shop.forum.topics["77"], 2);
    assert.equal(db.sources.shop.gl.commentsMissing, true);

    // Nothing new: nothing is fetched again or sent to Claude.
    seen.length = 0;
    ({ code, out } = await sync(dir));
    assert.match(out, /Nothing new to triage/);
    assert.ok(!seen.some((u) => u.startsWith("/t/")), "unchanged topics aren't read again");

    // Pointing the source at another category starts its progress over.
    writeSettings(dir, [project(6)]);
    ({ out } = await sync(dir, ["--no-github", "--no-gitlab"]));
    assert.match(out, /Shop forum: failed/);
    assert.equal(readJson(dir, "db.json").sources.shop.forum.fingerprint, `discourse-category|${base}|6`);
    assert.equal(readJson(dir, "db.json").sources.shop.forum.topics, undefined);
  } finally {
    server.close();
  }
});

// server.js on a free port, for the API tests. Resolves with a fetch helper and a stop function.
async function startServer(dir) {
  const port = await freePort();
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: env(dir, { PORT: String(port) }) });
  let log = "";
  server.stderr.on("data", (d) => (log += d));
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => { log += d; if (/running at/.test(d)) resolve(); });
    server.on("exit", (c) => reject(new Error(`server exited with ${c}: ${log}`)));
  });
  const call = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { call, stop: () => server.kill(), log: () => log };
}

test("the settings API adds, checks, edits and protects projects", async () => {
  const fake = await fakeServices();
  const dir = tempData();
  const srv = await startServer(dir);
  try {
    let r = await srv.call("GET", "/api/settings");
    assert.deepEqual(r.body.projects, [], "a new desk has no projects, not the old built-in apps");
    assert.equal(r.body.tokens.github, false);

    // A pasted forum link is checked against the forum.
    r = await srv.call("POST", "/api/sources/check", { url: `${fake.base}/c/feedback/5` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.source.type, r.body.name, r.body.info], ["discourse-category", "Feedback category", "undefined topics"]);
    r = await srv.call("POST", "/api/sources/check", { url: `${fake.base}/c/feedback/99` });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Not found/);
    r = await srv.call("POST", "/api/sources/check", { url: "mailto:someone" });
    assert.match(r.body.error, /isn't a link Feedbackkeeper can read/);

    const shop = { name: "Shop", prefix: "sh", about: "a web shop", sources: [
      { id: "forum", type: "discourse-category", base: fake.base, category: 5, developer: "dev", checked: { name: "Feedback category", url: `${fake.base}/c/feedback/5` } },
      { id: "gh", type: "github", repo: "o/r", labels: "bug, help wanted", pullRequests: true, nonsense: "dropped" },
    ] };
    r = await srv.call("PUT", "/api/projects/shop", shop);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const saved = readJson(dir, "settings.json").projects[0];
    assert.deepEqual(saved.sources[1], { id: "gh", type: "github", repo: "o/r", labels: ["bug", "help wanted"], pullRequests: true });
    assert.equal(r.body.projects[0].sources[0].view.name, "Feedback category", "the checked name shows before the first sync");

    // Two projects can't share a prefix; ids and prefixes must be well-formed.
    r = await srv.call("PUT", "/api/projects/shop2", { name: "Shop 2", prefix: "sh" });
    assert.match(r.body.error, /"shop" already uses the prefix "sh"/);
    r = await srv.call("PUT", "/api/projects/Bad%20Id", { name: "X", prefix: "x" });
    assert.match(r.body.error, /lowercase letters, digits and dashes/);

    // Once a source has messages, its id can't be pointed somewhere else, and the project can't be deleted.
    r = await srv.call("POST", "/api/sync", {});
    assert.equal(r.status, 202);
    while ((await srv.call("GET", "/api/sync")).body.running) await new Promise((ok) => setTimeout(ok, 100));
    const moved = { ...shop, sources: [{ ...shop.sources[0], category: 6 }] };
    r = await srv.call("PUT", "/api/projects/shop", moved);
    assert.match(r.body.error, /source id "forum" belongs to messages from another source/);
    r = await srv.call("PUT", "/api/projects/shop", { ...shop, sources: [{ ...shop.sources[0], id: "forum-2", category: 6 }] });
    assert.equal(r.status, 200, "a new source id for the new place is fine");
    r = await srv.call("PUT", "/api/projects/shop", { ...shop, sources: [shop.sources[0]] });
    assert.equal(r.status, 200, "a source can be removed and added back as it was");
    r = await srv.call("DELETE", "/api/projects/shop");
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Turn it off instead/);

    // Claude's settings are checked; the command can't be set from here.
    r = await srv.call("PUT", "/api/settings/triage", { model: "opus; rm -rf /", batchSize: 10 });
    assert.equal(r.status, 400);
    r = await srv.call("PUT", "/api/settings/triage", { model: "opus", batchSize: 500 });
    assert.match(r.body.error, /1 to 100/);
    r = await srv.call("PUT", "/api/settings/triage", { model: "claude-opus-5-5", batchSize: "10", configDir: "", command: "/bin/evil" });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.triage.model, r.body.triage.batchSize, r.body.triage.command], ["claude-opus-5-5", 10, fakeClaude]);
    assert.equal(r.body.triage.prompt, "", "no instructions of its own: the default");
    const defaultPrompt = r.body.triage.defaultPrompt;
    assert.match(defaultPrompt, /For every new message decide one of/);

    // The triage instructions: kept when they're the desk's own, dropped when they're the default again,
    // left alone when a request doesn't mention them, and not endless.
    r = await srv.call("PUT", "/api/settings/triage", { model: "opus", prompt: "  File {project}'s feedback.\r\nBe brief.  " });
    assert.equal(r.body.triage.prompt, "File {project}'s feedback.\nBe brief.");
    r = await srv.call("PUT", "/api/settings/triage", { model: "sonnet" });
    assert.equal(r.body.triage.prompt, "File {project}'s feedback.\nBe brief.");
    r = await srv.call("PUT", "/api/settings/triage", { model: "opus", prompt: "x".repeat(20001) });
    assert.match(r.body.error, /too long/);
    r = await srv.call("PUT", "/api/settings/triage", { model: "opus", prompt: defaultPrompt });
    assert.equal(r.body.triage.prompt, "");
    await srv.call("PUT", "/api/settings/triage", { model: "opus", prompt: "Custom" });
    r = await srv.call("PUT", "/api/settings/triage", { model: "opus", prompt: "" });
    assert.equal(r.body.triage.prompt, "", "an empty box means the default");

    // A project's notes for the agent are saved with it.
    r = await srv.call("PUT", "/api/projects/shop", { ...shop, sources: [shop.sources[0]], notes: "  Checkout means the web shop's.  " });
    assert.equal(r.body.projects.find((p) => p.id === "shop").notes, "Checkout means the web shop's.");
    // The old address still works, for scripts written against it.
    r = await srv.call("PUT", "/api/settings/claude", { batchSize: 12 });
    assert.deepEqual([r.status, r.body.triage.batchSize, r.body.triage.agent], [200, 12, "claude"]);
    r = await srv.call("GET", "/api/agent/status");
    assert.deepEqual([r.body.ok, r.body.who, r.body.agent], [true, "fake@example.com (Fake Org)", "Claude Code"]);
  } finally {
    srv.stop();
    fake.server.close();
  }
});
