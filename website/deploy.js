#!/usr/bin/env node
// npm run deploy:website [-- --dry-run]
// Builds the website for its real address and hands the folder to your own deploy command. Both are yours,
// so they live outside the repository: in the environment or in deploy/local.env (gitignored;
// FEEDBACKKEEPER_LOCAL_ENV names another file), for example
//
//   FEEDBACKKEEPER_WEBSITE_URL=https://feedbackkeeper.example.com/
//   FEEDBACKKEEPER_WEBSITE_DEPLOY=rsync -a --delete {dir}/ www@example.com:/srv/feedbackkeeper/
//
// {dir} becomes the built folder. FEEDBACKKEEPER_WEBSITE_AUTHOR_NAME and _AUTHOR_URL, if set, put who made the
// site in the footer. --dry-run builds it and prints the command.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildSite, ROOT } from "./build.js";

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
const dir = buildSite(url, name && authorUrl ? { name, url: new URL(authorUrl).href } : undefined);
const command = template.replaceAll("{dir}", `"${dir}"`);
console.log(`Built the website for ${url}`);
if (process.argv.includes("--dry-run")) { console.log(`Would run: ${command}`); process.exit(0); }
const { status, error } = spawnSync(command, { shell: true, stdio: "inherit" });
if (error) throw error;
if (status !== 0) process.exit(status ?? 1);
console.log(`The website is at ${url}`);
