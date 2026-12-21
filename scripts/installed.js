// Runs before npm start, sync and demo: says what to do when keeperkit (the desk's one dependency) isn't installed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!fs.existsSync(path.join(root, "node_modules", "keeperkit", "package.json"))) {
  console.error("The desk's one dependency (keeperkit) isn't installed yet. Run  npm install  once, then try again.");
  process.exit(1);
}
