#!/usr/bin/env node
// Run a sync from the terminal:  npm run sync   (or: node sync.js --no-forum --no-github --no-gitlab --no-images)
import { startSync } from "./lib/sync.js";

const args = new Set(process.argv.slice(2));
const skip = [["--no-forum", "discourse"], ["--no-github", "github"], ["--no-gitlab", "gitlab"]].filter(([f]) => args.has(f)).map(([, k]) => k);
const job = await startSync({ skip, images: !args.has("--no-images"), echo: true });
process.exit(job.error ? 1 : 0);
