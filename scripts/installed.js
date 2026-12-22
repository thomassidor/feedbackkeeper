// Runs before npm start, sync, demo and password, and in start.bat: says what to do when keeperkit (the desk's one dependency)
// isn't installed, or isn't the version this code comes with (the code was updated, npm install wasn't run).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...file) => {
  try { return JSON.parse(fs.readFileSync(path.join(root, ...file), "utf8")); } catch { return null; }
};

const installed = read("node_modules", "keeperkit", "package.json")?.version;
// No package-lock.json: nothing to compare with, so any version will do.
const needed = read("package-lock.json")?.packages?.["node_modules/keeperkit"]?.version;
if (!installed) {
  console.error("The desk's one dependency (keeperkit) isn't installed yet. Run  npm install  once, then try again.");
  process.exit(1);
}
if (needed && installed !== needed) {
  console.error(`This version of the desk needs keeperkit ${needed}, and ${installed} is installed. Run  npm install  and try again.`);
  process.exit(1);
}
