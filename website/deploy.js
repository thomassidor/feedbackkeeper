#!/usr/bin/env node
// npm run deploy:website [-- --dry-run | --help]
// Builds the website for its real address and hands the folder to your own deploy command. Both are yours,
// so they live outside the repository: in the environment or in deploy/local.env (gitignored;
// FEEDBACKKEEPER_LOCAL_ENV names another file), for example
//
//   FEEDBACKKEEPER_WEBSITE_URL=https://feedbackkeeper.example.com/
//   FEEDBACKKEEPER_WEBSITE_DEPLOY=rsync -a --delete {dir}/ www@example.com:/srv/feedbackkeeper/
//
// {dir} becomes the built folder. FEEDBACKKEEPER_WEBSITE_AUTHOR_NAME and _AUTHOR_URL, if set, put who made the
// site in the footer; FEEDBACKKEEPER_WEBSITE_HEAD is HTML for the page's <head>, on one line.
// --dry-run builds it and prints the command.
// Any other argument stops it: a mistyped one must not put the site live.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildSite, ROOT } from "./build.js";

const args = process.argv.slice(2);
const usage = `npm run deploy:website                  build the website and run your deploy command
npm run deploy:website -- --dry-run     build it, and only show the command
npm run deploy:website -- --help        this text

The site's address and the deploy command are your own settings: website/README.md says which, and where they go.`;
if (args.includes("--help") || args.includes("-h")) { console.log(usage); process.exit(0); }
const unknown = args.filter((a) => a !== "--dry-run");
if (unknown.length) { console.error(`Nothing was deployed. Unknown argument: ${unknown.join(" ")}\n\n${usage}`); process.exit(2); }
// Without the "--" (PowerShell drops it), npm keeps the flag to itself and only says so in the environment.
const dryRun = args.includes("--dry-run") || process.env.npm_config_dry_run === "true";

const localEnv = process.env.FEEDBACKKEEPER_LOCAL_ENV || path.join(ROOT, "deploy", "local.env");
// KEY=value lines; # comments; values may be quoted.
const file = {};
if (fs.existsSync(localEnv)) {
  for (const line of fs.readFileSync(localEnv, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) file[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const optional = (name) => process.env[name] ?? file[name];
const setting = (name) => {
  const v = optional(name);
  if (!v) { console.error(`Needs ${name} in the environment or in ${localEnv}.`); process.exit(2); }
  return v;
};

const url = new URL(setting("FEEDBACKKEEPER_WEBSITE_URL")).href;
const template = setting("FEEDBACKKEEPER_WEBSITE_DEPLOY");
if (!template.includes("{dir}")) { console.error("FEEDBACKKEEPER_WEBSITE_DEPLOY needs {dir} where the folder goes."); process.exit(2); }
const name = optional("FEEDBACKKEEPER_WEBSITE_AUTHOR_NAME"), authorUrl = optional("FEEDBACKKEEPER_WEBSITE_AUTHOR_URL");
const dir = buildSite(url, name && authorUrl ? { name, url: new URL(authorUrl).href } : undefined, optional("FEEDBACKKEEPER_WEBSITE_HEAD"));
const command = template.replaceAll("{dir}", `"${dir}"`);
console.log(`Built the website for ${url}`);
if (dryRun) { console.log(`Would run: ${command}`); process.exit(0); }
const { status, error } = spawnSync(command, { shell: true, stdio: "inherit" });
if (error) throw error;
if (status !== 0) process.exit(status ?? 1);
console.log(`The website is at ${url}`);
