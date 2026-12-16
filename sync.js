#!/usr/bin/env node
// Run a sync from the terminal:  npm run sync   (or: node sync.js --no-forum --no-github --no-gitlab --no-images)
import { startSync } from "./lib/sync.js";

const args = new Set(process.argv.slice(2));
// --no-<kind> skips that kind of source: --no-forum, --no-github, --no-gitlab, --no-forgejo, --no-appstore, --no-googleplay, --no-discord.
const skip = [...args].filter((a) => a.startsWith("--no-") && a !== "--no-images").map((a) => (a === "--no-forum" ? "discourse" : a.slice(5)));
const job = await startSync({ skip, images: !args.has("--no-images"), echo: true });
process.exit(job.error ? 1 : 0);
