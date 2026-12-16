// Offline tests of the review, chat and other forge sources: GitHub Discussions, Codeberg/Forgejo/Gitea, the
// App Store, Google Play and Discord, each fetching from a fake service served here. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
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

const T = (d, h = 10) => `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00Z`;
const secs = (iso) => String(Date.parse(iso) / 1000);
const CHANNEL = "111111111111111111", GUILD = "999999999999999999", THREAD = "222222222222222222";
const REPLY = "222222222222222299", LATER = "222222222222222399";

// Every service in one fake server. `world` is changed between syncs to add or edit things.
function fakeServices(keys = {}) {
  const seen = [];
  const world = {
    playReviews: [
      { reviewId: "gp-1", authorName: "Sam", comments: [
        { userComment: { text: "Widget never updates.", starRating: 2, appVersionName: "2.3.0", androidOsVersion: 34, reviewerLanguage: "en", lastModified: { seconds: secs(T(10)) } } },
        { developerComment: { text: "Thanks, fixed in 2.3.1.", lastModified: { seconds: secs(T(11)) } } },
      ] },
    ],
    threadMessages: [
      { id: THREAD, type: 0, content: "Dark mode for the shelves?", author: { username: "reader1" }, timestamp: T(12), attachments: [{ url: "https://cdn.example.com/shelf.png", filename: "shelf.png", content_type: "image/png" }] },
      { id: REPLY, type: 19, content: "On the list!", author: { username: "mira" }, timestamp: T(12, 11), message_reference: { message_id: THREAD } },
      { id: "222222222222222300", type: 0, content: "beep", author: { username: "helper", bot: true }, timestamp: T(12, 12) },
    ],
  };
  const discussion = {
    number: 7, title: "Export to CSV?", body: "Could lists export to CSV?", url: "https://github.com/o/r/discussions/7",
    createdAt: T(5), updatedAt: T(6), closed: false, author: { login: "dana" }, category: { name: "Ideas" },
    comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
      { databaseId: 70, body: "Yes, next release.", url: "https://github.com/o/r/discussions/7#c70", createdAt: T(6), isAnswer: true, author: { login: "me" },
        replies: { nodes: [{ databaseId: 71, body: "Great, thanks!", url: "https://github.com/o/r/discussions/7#c71", createdAt: T(6, 12), author: { login: "dana" } }] } },
    ] },
  };
  const routes = {
    "/fj/api/v1/repos/o/r/issues": () => [
      { number: 3, title: "Login loop", body: "Stuck. ![s](/attachments/abc)", user: { login: "erin" }, labels: [{ name: "bug" }], state: "open", comments: 1,
        created_at: T(7), updated_at: T(7), html_url: "https://codeberg.example/o/r/issues/3", url: "x", pull_request: null },
      { number: 4, title: "A PR", body: "", user: { login: "erin" }, labels: [], state: "open", comments: 0, created_at: T(7), updated_at: T(7), html_url: "h", url: "x", pull_request: {} },
    ],
    "/fj/api/v1/repos/o/r/issues/3/comments": () => [{ id: 31, user: { login: "me" }, body: "Looking into it.", created_at: T(8), updated_at: T(8), html_url: "https://codeberg.example/o/r/issues/3#issuecomment-31" }],
    // The same Forgejo at the site's root, for a pasted link to "your own" Forgejo.
    "/api/v1/version": () => ({ version: "9.0.0+gitea-1.22.0" }),
    "/api/v1/repos/team/app": () => ({ full_name: "team/app", html_url: "http://forge/team/app", open_issues_count: 2, private: false }),
    "/as/lookup": () => ({ resultCount: 1, results: [{ trackName: "Shelfie", trackViewUrl: "https://apps.apple.com/us/app/shelfie/id123456789?uo=4", userRatingCount: 12, averageUserRating: 4.25 }] }),
    "/as/us/rss/customerreviews/page=1/id=123456789/sortby=mostrecent/json": () => ({ feed: { entry: [
      { author: { name: { label: "Pat" } }, updated: { label: "2026-12-09T08:00:00-07:00" }, "im:rating": { label: "1" }, "im:version": { label: "2.3.0" },
        id: { label: "9001" }, title: { label: "Crashes" }, content: { label: "Crashes when I scan a barcode.", attributes: { type: "text" } } },
    ] } }),
    "/gp/androidpublisher/v3/applications/com.example.shelfie/reviews": () => ({ reviews: world.playReviews }),
    [`/dc/channels/${CHANNEL}`]: () => ({ id: CHANNEL, name: "feedback", type: 15, guild_id: GUILD }),
    [`/dc/guilds/${GUILD}/threads/active`]: () => ({ threads: [{ id: THREAD, parent_id: CHANNEL, name: "Dark mode?", last_message_id: world.threadMessages.at(-1).id }] }),
    [`/dc/channels/${CHANNEL}/threads/archived/public`]: () => ({ threads: [] }),
    [`/dc/channels/${THREAD}/messages`]: (url) => {
      const after = BigInt(new URL(url, "http://x").searchParams.get("after") || 0);
      return world.threadMessages.filter((m) => BigInt(m.id) > after).reverse();   // Discord answers newest first
    },
  };
  const server = http.createServer(async (req, res) => {
    const p = req.url.split("?")[0];
    seen.push(`${req.method} ${req.url}`);
    let body = "";
    for await (const c of req) body += c;
    const json = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    if (p.startsWith("/dc/") && req.headers.authorization !== "Bot dc-token") return json(401, { message: "401: Unauthorized" });
    if (p === "/oauth/token") {
      // A real check of the service account's signed JWT.
      const assertion = new URLSearchParams(body).get("assertion") || "";
      const [h, c, sig] = assertion.split(".");
      const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${c}`), keys.publicKey, Buffer.from(sig || "", "base64url"));
      const claims = JSON.parse(Buffer.from(c || "", "base64url").toString() || "{}");
      if (!ok || claims.scope !== "https://www.googleapis.com/auth/androidpublisher") return json(400, { error: "invalid_grant" });
      return json(200, { access_token: "gp-access", expires_in: 3600 });
    }
    if (p.startsWith("/gp/") && req.headers.authorization !== "Bearer gp-access") return json(401, { error: "unauthenticated" });
    if (p === "/gh/graphql") {
      if (req.headers.authorization !== "Bearer gh-token") return json(401, { message: "Bad credentials" });
      const { query } = JSON.parse(body);
      if (/discussions\(first/.test(query)) return json(200, { data: { repository: { discussions: { pageInfo: { hasNextPage: false }, nodes: [discussion] } } } });
      return json(200, { data: { repository: { nameWithOwner: "o/r", url: "https://github.com/o/r", isPrivate: false, hasDiscussionsEnabled: true, discussions: { totalCount: 1 } } } });
    }
    if (!(p in routes)) return json(404, {});
    const data = routes[p](req.url);
    json(200, Array.isArray(data) && /[?&]page=[2-9]/.test(req.url) ? [] : data);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, world, base: `http://127.0.0.1:${server.address().port}` })));
}

function setup(base) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyFile = path.join(dir, "play-account.json");
  fs.writeFileSync(keyFile, JSON.stringify({ type: "service_account", client_email: "desk@example.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: `${base}/oauth/token` }));
  const cfg = path.join(dir, "test-config.json");
  fs.writeFileSync(cfg, JSON.stringify({ github: { token: "gh-token" }, discord: { token: "dc-token" }, googlePlay: { serviceAccountFile: keyFile } }));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, projects: [{ id: "shelf", name: "Shelfie", prefix: "sh", sources: [
    { id: "discussions", type: "github-discussions", repo: "o/r", apiBase: `${base}/gh`, categories: ["ideas"], developer: "me" },
    { id: "forgejo", type: "forgejo", base: `${base}/fj`, repo: "o/r", developer: "me" },
    { id: "appstore", type: "appstore", appId: "123456789", apiBase: `${base}/as` },
    { id: "play", type: "googleplay", packageName: "com.example.shelfie", apiBase: `${base}/gp`, developer: "Mira" },
    { id: "discord", type: "discord", channel: CHANNEL, apiBase: `${base}/dc`, developer: "mira" },
  ] }] }));
  return { dir, cfg, publicKey };
}

function env(dir, cfg, extra = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FEEDBACK(DESK|KEEPER)_|GITHUB_TOKEN|GITLAB_TOKEN|FORGEJO_TOKEN|DISCORD_TOKEN|GOOGLE_PLAY_SERVICE_ACCOUNT)/.test(k)));
  return { ...clean, FEEDBACKKEEPER_DATA: dir, FEEDBACKKEEPER_CONFIG: cfg, CLAUDE_CMD: fakeClaude, ...extra };
}
function sync(dir, cfg, extra) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["sync.js", "--no-images"], { cwd: ROOT, env: env(dir, cfg, extra) });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}
const readJson = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));

test("pasted links to discussions, Codeberg, the App Store, Google Play and Discord become source settings", () => {
  const urls = [
    "https://github.com/owner/repo/discussions", "https://github.com/owner/repo/discussions/12",
    "https://codeberg.org/owner/repo", "https://codeberg.org/owner/repo/issues/9",
    "https://apps.apple.com/gb/app/my-app/id123456789", "https://apps.apple.com/app/id123456789",
    "https://play.google.com/store/apps/details?id=com.example.app&hl=en",
    `https://discord.com/channels/${GUILD}/${CHANNEL}`, `https://discord.com/channels/${GUILD}/${CHANNEL}/${THREAD}`,
  ];
  const r = spawnSync(process.execPath, ["--input-type=module", "-e",
    `const { sourceFromUrl } = await import("./lib/sources/index.js"); console.log(JSON.stringify(${JSON.stringify(urls)}.map(sourceFromUrl)))`],
  { cwd: ROOT, encoding: "utf8", env: env(fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-test-")), path.join(os.tmpdir(), "none.json")) });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [
    { type: "github-discussions", repo: "owner/repo" }, { type: "github-discussions", repo: "owner/repo" },
    { type: "forgejo", repo: "owner/repo" }, { type: "forgejo", repo: "owner/repo" },
    { type: "appstore", appId: "123456789", countries: ["gb"] }, { type: "appstore", appId: "123456789", countries: ["us"] },
    { type: "googleplay", packageName: "com.example.app" },
    { type: "discord", guild: GUILD, channel: CHANNEL }, { type: "discord", guild: GUILD, channel: CHANNEL },
  ]);
});

test("discussions, Codeberg issues, store reviews and Discord threads are fetched, filed and read only once", async () => {
  const keys = {};
  const svc = await fakeServices(keys);
  const { dir, cfg, publicKey } = setup(svc.base);
  keys.publicKey = publicKey;
  try {
    let { code, out } = await sync(dir, cfg, { FAKE_CLAUDE_CREATE: "1" });
    assert.equal(code, 0, out);
    assert.doesNotMatch(out, /failed/, out);
    const msgs = readJson(dir, "messages.json").messages;
    assert.deepEqual(Object.keys(msgs).sort(), [
      "shelf/appstore:9001",
      `shelf/discord:${THREAD}`, `shelf/discord:${REPLY}`,
      "shelf/discussions:7", "shelf/discussions:7:70", "shelf/discussions:7:71",
      "shelf/forgejo:3", "shelf/forgejo:3:31",
      "shelf/play:gp-1", `shelf/play:gp-1:reply:${secs(T(11))}`,
    ]);
    // GitHub Discussions: the answer is marked, a reply continues its comment, categories match without case.
    assert.match(msgs["shelf/discussions:7:70"].text, /^\(Marked as the answer\.\)/);
    assert.equal(msgs["shelf/discussions:7:70"].role, "developer");
    assert.equal(msgs["shelf/discussions:7:71"].replyToKey, "shelf/discussions:7:70");
    assert.equal(msgs["shelf/discussions:7"].kind, "github");
    // Codeberg: pull requests left out, attachments made absolute.
    assert.equal(msgs["shelf/forgejo:3"].images[0].url, `${new URL(svc.base).origin}/attachments/abc`);
    assert.equal(msgs["shelf/forgejo:3:31"].role, "developer");
    // Reviews: the rating and version reach Claude; your Google Play reply counts as yours.
    assert.match(msgs["shelf/appstore:9001"].text, /^Rating: 1 of 5 stars · version 2\.3\.0 · US App Store\n\nCrashes\n\nCrashes when I scan/);
    assert.equal(msgs["shelf/appstore:9001"].ref, "★☆☆☆☆ · v2.3.0 · US");
    assert.equal(msgs["shelf/appstore:9001"].date, "2026-12-09T15:00:00.000Z");
    assert.match(msgs["shelf/play:gp-1"].text, /^Rating: 2 of 5 stars · version 2\.3\.0 · Android API 34 · en\n\nWidget never updates\./);
    const reply = msgs[`shelf/play:gp-1:reply:${secs(T(11))}`];
    assert.deepEqual([reply.role, reply.author, reply.replyToKey], ["developer", "Mira", "shelf/play:gp-1"]);
    // Discord: a forum post's messages continue its first one, bots are left out, images come along.
    assert.equal(msgs[`shelf/discord:${REPLY}`].replyToKey, `shelf/discord:${THREAD}`);
    assert.equal(msgs[`shelf/discord:${REPLY}`].role, "developer");
    assert.equal(msgs[`shelf/discord:${THREAD}`].images[0].url, "https://cdn.example.com/shelf.png");
    assert.equal(msgs[`shelf/discord:${THREAD}`].url, `https://discord.com/channels/${GUILD}/${THREAD}/${THREAD}`);

    const db = readJson(dir, "db.json");
    const byKey = (k) => Object.values(db.items).find((t) => t.posts[0].key === k);
    assert.deepEqual(byKey("shelf/appstore:9001").source, { id: "appstore", kind: "appstore", name: "App Store review (1★)", url: "https://apps.apple.com/us/app/id123456789?see-all=reviews" });
    assert.equal(byKey("shelf/appstore:9001").posts[0].ref, "★☆☆☆☆ · v2.3.0 · US");
    assert.deepEqual(byKey(`shelf/discord:${THREAD}`).source, { id: "discord", kind: "discord", name: "Discord: Dark mode?", url: `https://discord.com/channels/${GUILD}/${THREAD}` });
    assert.equal(byKey("shelf/discussions:7").source.name, "GitHub discussion #7");
    assert.equal(byKey("shelf/forgejo:3").source.name, "Forgejo issue #3");
    assert.equal(db.sources.shelf.appstore.title, "Shelfie");
    assert.equal(db.sources.shelf.discord.title, "#feedback");

    // Nothing new: nothing goes to Claude, and Discord asks only for messages after the last one read.
    svc.seen.length = 0;
    ({ out } = await sync(dir, cfg));
    assert.match(out, /Nothing new to triage/, out);
    assert.ok(!svc.seen.some((u) => u.includes(`/channels/${THREAD}/messages`)), "a thread without new messages isn't read");

    // A changed review and a new Discord message are new messages in their threads.
    svc.world.playReviews[0].comments[0].userComment = { ...svc.world.playReviews[0].comments[0].userComment, text: "Fixed now, thanks!", starRating: 5, lastModified: { seconds: secs(T(13)) } };
    svc.world.threadMessages.push({ id: LATER, type: 0, content: "Any news?", author: { username: "reader2" }, timestamp: T(13) });
    ({ out } = await sync(dir, cfg));
    assert.match(out, /2 new message\(s\) to triage/, out);
    const after = readJson(dir, "messages.json").messages;
    const edit = after[`shelf/play:gp-1:${secs(T(13))}`];
    assert.match(edit.text, /^The reviewer changed their review:\n\nRating: 5 of 5 stars/);
    assert.equal(edit.replyToKey, "shelf/play:gp-1");
    assert.equal(after[`shelf/discord:${LATER}`].replyToKey, `shelf/discord:${THREAD}`);
    assert.ok(svc.seen.some((u) => u.includes(`/channels/${THREAD}/messages?limit=100&after=${REPLY}`) || u.includes(`after=222222222222222300`)));
  } finally {
    svc.server.close();
  }
});

test("without their token, Discord, Google Play and GitHub Discussions say what to set up", async () => {
  const svc = await fakeServices();
  try {
    const { dir } = setup(svc.base);
    const cfg = path.join(dir, "empty-config.json");
    fs.writeFileSync(cfg, "{}");
    const { out } = await sync(dir, cfg, {});
    assert.match(out, /Shelfie GitHub Discussions: failed — GitHub Discussions need a token/);
    assert.match(out, /Shelfie Google Play: failed — Google Play needs a service account/);
    assert.match(out, /Shelfie Discord: failed — Discord needs a bot token/);
  } finally {
    svc.server.close();
  }
});

test("the settings page checks the new kinds of link and saves their lists", async () => {
  const keys = {};
  const svc = await fakeServices(keys);
  const { dir, cfg, publicKey } = setup(svc.base);
  keys.publicKey = publicKey;
  fs.rmSync(path.join(dir, "settings.json"));
  const port = 5600 + Math.floor(Math.random() * 400);   // a range no other test file uses (they run in parallel)
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: env(dir, cfg, { PORT: String(port) }) });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => { if (/running at/.test(d)) resolve(); });
    server.on("exit", (c) => reject(new Error(`server exited with ${c}`)));
  });
  const call = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    let r = await call("GET", "/api/settings");
    assert.deepEqual([r.body.tokens.discord, r.body.tokens.googlePlay, r.body.tokens.forgejo], [true, true, false]);
    // A link to a site of your own is a Forgejo when the site says so, not a GitLab.
    r = await call("POST", "/api/sources/check", { url: `${svc.base}/team/app` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.source, r.body.kind, r.body.name], [{ type: "forgejo", base: svc.base, repo: "team/app" }, "forgejo", "team/app"]);
    // Discord with its own fake API (the link only names the server and channel).
    r = await call("POST", "/api/sources/check", { source: { type: "discord", channel: CHANNEL, guild: GUILD, apiBase: `${svc.base}/dc` } });
    assert.deepEqual([r.status, r.body.name, r.body.info], [200, "#feedback", "forum channel: each post is read as a thread"]);
    r = await call("POST", "/api/sources/check", { source: { type: "appstore", appId: "123456789", apiBase: `${svc.base}/as` } });
    assert.deepEqual([r.body.name, r.body.info], ["Shelfie", "12 ratings in the US store · 4.3★"]);
    r = await call("POST", "/api/sources/check", { url: "https://apps.apple.com/us/app/x/idnotanumber" });
    assert.equal(r.status, 400);

    r = await call("PUT", "/api/projects/shelf", { name: "Shelfie", prefix: "sh", sources: [
      { id: "appstore", type: "appstore", appId: "123456789", countries: "US, gb" },
      { id: "discussions", type: "github-discussions", repo: "o/r", categories: "Ideas, Q&A" },
    ] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [as, gd] = r.body.projects[0].sources;
    assert.deepEqual([as.countries, as.kind, gd.categories, gd.kind], [["us", "gb"], "appstore", ["Ideas", "Q&A"], "github"]);
    r = await call("PUT", "/api/projects/shelf", { name: "Shelfie", prefix: "sh", sources: [{ id: "appstore", type: "appstore", appId: "123456789", countries: "usa" }] });
    assert.match(r.body.error, /"usa" isn't a two-letter country code/);
  } finally {
    server.kill();
    svc.server.close();
  }
});
