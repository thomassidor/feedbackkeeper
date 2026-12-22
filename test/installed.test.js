// The check before npm start, sync, demo and password (scripts/installed.js), and start.bat's use of it: an update without
// npm install doesn't go unnoticed. Run with `npm test`.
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

function check(t, versions) {
  const r = spawnSync(process.execPath, [path.join(desk(t, versions).dir, "scripts/installed.js")], { encoding: "utf8" });
  return { code: r.status, says: r.stderr };
}

test("keeperkit at the version the code needs: nothing to say", (t) => {
  assert.deepEqual(check(t, { needed: "1.2.3", installed: "1.2.3" }), { code: 0, says: "" });
});

test("keeperkit older or newer than the code needs: says which, and to run npm install", (t) => {
  for (const installed of ["1.2.2", "1.10.0"]) {
    const { code, says } = check(t, { needed: "1.2.3", installed });
    assert.equal(code, 1);
    assert.ok(says.includes(`needs keeperkit 1.2.3, and ${installed} is installed`), says);
    assert.match(says, /npm install/);
  }
});

test("keeperkit not installed: says to run npm install", (t) => {
  const { code, says } = check(t, { needed: "1.2.3" });
  assert.equal(code, 1);
  assert.match(says, /isn't installed yet.*npm install/);
});

test("without a package-lock.json any keeperkit will do", (t) => {
  assert.deepEqual(check(t, { installed: "1.2.3" }), { code: 0, says: "" });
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
  for (const installed of [undefined, "1.2.2"]) {
    const { dir, write } = desk(t, { needed: "1.2.3", installed });
    write("npm.cmd", "@echo off\r\necho %* > npm-called.txt\r\nexit /b 1\r\n");
    const r = spawnSync("cmd.exe", ["/d", "/c", path.join(dir, "start.bat")], { cwd: dir, encoding: "utf8", input: "\r\n", timeout: 30000 });
    assert.match(fs.readFileSync(path.join(dir, "npm-called.txt"), "utf8"), /^install /, r.stdout + r.stderr);
    assert.match(r.stdout, /npm install failed/);
    assert.equal(r.status, 1);
  }
});
