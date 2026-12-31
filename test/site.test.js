// The website (website/): it builds, every file it uses is there, its links into the repo point at files that
// exist, and it loads nothing from other sites. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the website builds, and everything it uses and links to exists", async () => {
  const { buildSite, OUT } = await import("../website/build.js");
  buildSite("https://feedbackkeeper.example.com/", { name: "Someone", url: "https://someone.example.com/" });
  const html = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(OUT, "site.css"), "utf8");

  assert.ok(!html.includes("{{"), "every placeholder is filled");
  assert.match(html, /<link rel="canonical" href="https:\/\/feedbackkeeper\.example\.com\/">/);
  assert.match(html, /Made by <a href="https:\/\/someone\.example\.com\/">Someone<\/a>/);

  // Files the page and its CSS use.
  const local = [...html.matchAll(/(?:src|href|srcset)="([^"#:]+)"/g), ...css.matchAll(/url\(([^)]+)\)/g)]
    .map((m) => m[1].replace(/^\.\//, "")).filter((u) => u && u !== ".");
  assert.ok(local.length > 8);
  for (const u of local) assert.ok(fs.existsSync(path.join(OUT, u)), `website uses ${u}, which isn't built`);

  // Links into the repository.
  for (const m of html.matchAll(/https:\/\/github\.com\/thomassidor\/feedbackkeeper\/blob\/main\/([^"#]+)/g)) {
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), `the website links to ${m[1]}, which isn't in the repo`);
  }
  // Sections it links to.
  for (const m of html.matchAll(/href="#([\w-]+)"/g)) assert.match(html, new RegExp(`id="${m[1]}"`), `#${m[1]}`);

  // Nothing fetched from other sites, nothing inline (a strict CSP allows only the site's own files).
  assert.equal(/<(?:script|link|img|source|iframe)\b[^>]*\b(?:src|srcset|href)="(?:https?:)?\/\//i.test(html.replace(/<link rel="canonical"[^>]*>/, "")), false);
  assert.equal(/url\(\s*["']?(?:https?:)?\/\//.test(css), false);
  assert.equal(/<script\b|<style\b|\sstyle="|\son\w+="/i.test(html), false, "no script, and nothing inline");
  // Every picture says what it shows, except the marks beside the name.
  for (const m of html.matchAll(/<img\b[^>]*>/g)) {
    if (/src="mark/.test(m[0])) continue;
    assert.match(m[0], /alt="[^"]{10,}"/, m[0]);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
});

test("the deploy command runs only when nothing else was asked for", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedbackkeeper-deploy-"));
  const marker = path.join(dir, "deployed.txt"), script = path.join(dir, "deploy.cjs");
  fs.writeFileSync(script, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, process.argv[2]);`);
  const { FEEDBACKKEEPER_WEBSITE_HEAD, ...outside } = process.env;
  const env = { ...outside, FEEDBACKKEEPER_LOCAL_ENV: path.join(dir, "none.env"),
    FEEDBACKKEEPER_WEBSITE_URL: "https://feedbackkeeper.example.com/", FEEDBACKKEEPER_WEBSITE_DEPLOY: `"${process.execPath}" "${script}" {dir}` };
  delete env.npm_config_dry_run;
  const run = (args, more) => spawnSync(process.execPath, [path.join(ROOT, "website", "deploy.js"), ...args], { env: { ...env, ...more }, encoding: "utf8" });
  const deployed = () => fs.existsSync(marker);
  try {
    const help = run(["--help"]);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /--dry-run/);
    assert.equal(deployed(), false, "--help deploys nothing");

    for (const args of [["--dryrun"], ["--dry-run", "--force"], ["now"]]) {
      const r = run(args);
      assert.equal(r.status, 2, args.join(" "));
      assert.match(r.stderr, /Nothing was deployed/);
      assert.equal(deployed(), false, `${args.join(" ")} deploys nothing`);
    }

    // The second is `npm run deploy:website --dry-run`, without the "--".
    for (const r of [run(["--dry-run"]), run([], { npm_config_dry_run: "true" })]) {
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /Would run: /);
      assert.equal(deployed(), false, "a dry run deploys nothing");
    }

    const page = () => fs.readFileSync(path.join(ROOT, "website", "_site", "index.html"), "utf8");
    assert.equal(page().includes("<script"), false, "no script unless it's asked for");
    // The site's own line for the <head>, from the settings file, as it is ($& would mean something to replace()).
    const head = '<script defer src="/counter.js" data-site="$&"></script>';
    fs.writeFileSync(path.join(dir, "own.env"), `FEEDBACKKEEPER_WEBSITE_HEAD=${head}\n`);
    const own = run(["--dry-run"], { FEEDBACKKEEPER_LOCAL_ENV: path.join(dir, "own.env") });
    assert.equal(own.status, 0, own.stderr);
    assert.ok(page().split("</head>")[0].trimEnd().endsWith(head), "the setting's line is the last in the head");

    const real = run([]);
    assert.equal(real.status, 0, real.stderr);
    assert.equal(fs.readFileSync(marker, "utf8"), path.join(ROOT, "website", "_site"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(path.join(ROOT, "website", "_site"), { recursive: true, force: true });
  }
});
