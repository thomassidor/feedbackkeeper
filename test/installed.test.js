// The check before npm start, sync, demo and password (scripts/installed.js), and start.bat's use of it: the Node.js
// version, and keeperkit installed the first time and after an update. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A folder with the script, a package-lock.json that needs one version of keeperkit, and another one installed.
function desk(t, { needed, installed }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fk-installed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  for (const f of ["package.json", "scripts/installed.js", "start.bat"]) write(f, fs.readFileSync(path.join(ROOT, f)));
  if (needed) write("package-lock.json", JSON.stringify({ packages: { "node_modules/keeperkit": { version: needed } } }));
  if (installed) write("node_modules/keeperkit/package.json", JSON.stringify({ name: "keeperkit", version: installed }));
  return { dir, write };
}

// npm, as npm run names it to its scripts: writes down how it was called, and installs that version (or fails).
function check(t, { npm, ...versions }) {
  const { dir, write } = desk(t, versions);
  write("npm.mjs", npm ? `import fs from "node:fs"; fs.writeFileSync("called.txt", process.argv.slice(2).join(" "));
fs.mkdirSync("node_modules/keeperkit", { recursive: true }); fs.writeFileSync("node_modules/keeperkit/package.json", '{"version":"${npm}"}'); console.log("npm says hello");` : "process.exit(1)");
  const r = spawnSync(process.execPath, [path.join(dir, "scripts/installed.js")], { encoding: "utf8", env: { ...process.env, npm_execpath: path.join(dir, "npm.mjs") } });
  const called = fs.existsSync(path.join(dir, "called.txt")) ? fs.readFileSync(path.join(dir, "called.txt"), "utf8") : null;
  return { code: r.status, says: r.stderr, out: r.stdout, called };
}

test("keeperkit at the version the code needs: nothing to do or say", (t) => {
  assert.deepEqual(check(t, { needed: "1.2.3", installed: "1.2.3", npm: "1.2.3" }), { code: 0, says: "", out: "", called: null });
});

test("keeperkit missing, older or newer than the code needs: installed, and nothing of it on stdout", (t) => {
  for (const installed of [undefined, "1.2.2", "1.10.0"]) {
    const r = check(t, { needed: "1.2.3", installed, npm: "1.2.3" });
    assert.equal(r.code, 0, r.says);
    assert.match(r.called, /^install /);
    assert.match(r.says, installed ? /Updating keeperkit from .* to 1\.2\.3/ : /Installing keeperkit/);
    assert.equal(r.out, "");
  }
});

test("npm install that fails, or brings another version: stops and says what to do", (t) => {
  let r = check(t, { needed: "1.2.3" });
  assert.equal(r.code, 1);
  assert.match(r.says, /npm install failed\. Check your internet connection/);
  r = check(t, { needed: "1.2.3", npm: "1.2.2" });
  assert.equal(r.code, 1);
  assert.match(r.says, /Delete the node_modules folder/);
});

test("a Node.js that's too old is told so, before anything is installed", (t) => {
  const { dir, write } = desk(t, { needed: "1.2.3" });
  write("package.json", JSON.stringify({ type: "module", engines: { node: ">=99.1" } }));
  const r = spawnSync(process.execPath, [path.join(dir, "scripts/installed.js")], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs Node\.js 99\.1 or newer, and this is \d+\..*nodejs\.org/);
});

test("without a package-lock.json any keeperkit will do", (t) => {
  assert.equal(check(t, { installed: "1.2.3" }).code, 0);
});

test("the real package-lock.json names keeperkit's version, and npm start, sync, demo and password check it", () => {
  const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
  const { version } = json("package-lock.json").packages["node_modules/keeperkit"];
  const { scripts, dependencies } = json("package.json");
  assert.ok(dependencies.keeperkit.endsWith(`/v${version}.tar.gz`), `package.json and package-lock.json agree on ${version}`);
  for (const s of ["prestart", "presync", "predemo", "prepassword"]) assert.equal(scripts[s], "node scripts/installed.js");
});

// An npm that writes down how it was called and fails, so start.bat stops there instead of starting a desk.
test("start.bat runs npm install when keeperkit is missing or another version", { skip: process.platform !== "win32" && "Windows only" }, (t) => {
  // As after a double-click: npm test's own npm isn't named in the environment.
  const { npm_execpath, ...env } = process.env;
  for (const installed of [undefined, "1.2.2"]) {
    const { dir, write } = desk(t, { needed: "1.2.3", installed });
    write("npm.cmd", "@echo off\r\necho %* > npm-called.txt\r\nexit /b 1\r\n");
    const r = spawnSync("cmd.exe", ["/d", "/c", path.join(dir, "start.bat")], { cwd: dir, encoding: "utf8", input: "\r\n", timeout: 30000, env });
    assert.match(fs.readFileSync(path.join(dir, "npm-called.txt"), "utf8"), /^install /, r.stdout + r.stderr);
    assert.match(r.stderr, /npm install failed/);
    assert.equal(r.status, 1);
  }
});
