// Runs before npm start, sync, demo and password, and in start.bat: the Node.js version is new enough, and keeperkit (the
// desk's one dependency) is there in the version this code comes with. When it isn't (the first time, or after an
// update), it's installed. Only plain, old JavaScript here, so an old Node.js can still say that it's too old.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...file) => {
  try { return JSON.parse(fs.readFileSync(path.join(root, ...file), "utf8")); } catch { return null; }
};
const stop = (message) => { console.error(message); process.exit(1); };

const want = String(read("package.json")?.engines?.node || "").replace(/[^\d.]/g, "");
const [major, minor] = process.versions.node.split(".").map(Number), [needMajor, needMinor = 0] = want.split(".").map(Number);
if (major < needMajor || (major === needMajor && minor < needMinor)) {
  stop(`The desk needs Node.js ${want} or newer, and this is ${process.versions.node}. Get the newest LTS version from https://nodejs.org, then open a new terminal and try again.`);
}

// No package-lock.json: nothing to compare with, so any version will do.
const needed = read("package-lock.json")?.packages?.["node_modules/keeperkit"]?.version;
const installed = () => read("node_modules", "keeperkit", "package.json")?.version;
const fine = () => Boolean(installed()) && (!needed || installed() === needed);
if (!fine()) {
  console.error(installed() ? `Updating keeperkit from ${installed()} to ${needed}...` : "Installing keeperkit, the one package the desk needs...");
  // npm's messages go to stderr, so what npm run password prints stays clean. Under npm its own path is known;
  // otherwise (start.bat) the shell finds it.
  const args = ["install", "--no-audit", "--no-fund"], opts = { cwd: root, stdio: ["ignore", 2, 2] };
  const npm = process.env.npm_execpath;
  const r = npm && /\.[cm]?js$/.test(npm) ? spawnSync(process.execPath, [npm, ...args], opts) : spawnSync(`npm ${args.join(" ")}`, { ...opts, shell: true });
  if (r.status !== 0) stop("npm install failed. Check your internet connection, and that this folder can be written to, then try again.");
  if (!fine()) stop(`npm install finished, but keeperkit ${needed || ""} still isn't there. Delete the node_modules folder and try again.`);
}
