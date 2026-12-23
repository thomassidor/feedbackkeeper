#!/usr/bin/env node
// Runs a real sync against a copy of data/ in sandbox/, so data/ is never touched.
//   npm run sync:sandbox                      copy data/ on first use, then sync the copy
//   npm run sync:sandbox -- --fresh           start over from a new copy of data/
//   npm run sync:sandbox -- --fake-claude     use test/fake-claude instead of the real CLI (no Claude usage)
// Other flags (--no-forum, --no-github, --no-images) are passed on to sync.js.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA } from "../lib/config.js"; // data/, or wherever this desk keeps it

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SANDBOX = path.join(ROOT, "sandbox");

const args = process.argv.slice(2);
const own = new Set(["--fresh", "--fake-claude"]);
const flag = (f) => args.includes(f);

if (flag("--fresh")) fs.rmSync(SANDBOX, { recursive: true, force: true });
if (!fs.existsSync(SANDBOX)) {
  if (fs.existsSync(DATA)) {
    fs.cpSync(DATA, SANDBOX, { recursive: true, filter: (src) => !src.endsWith(".tmp") });
    console.log("Sandbox: copied data/ to sandbox/.");
  } else {
    fs.mkdirSync(SANDBOX);
    console.log("Sandbox: no data/ yet, starting empty.");
  }
}

const env = { ...process.env, FEEDBACKKEEPER_DATA: SANDBOX };
if (flag("--fake-claude")) env.CLAUDE_CMD = path.join(ROOT, "test", process.platform === "win32" ? "fake-claude.cmd" : "fake-claude.js");

const res = spawnSync(process.execPath, ["sync.js", ...args.filter((a) => !own.has(a))], { cwd: ROOT, env, stdio: "inherit" });
process.exit(res.status ?? 1);
