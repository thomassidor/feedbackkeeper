// A tiny JSON-file store. Everything lives in data/: the tickets (db.json), the fetched messages
// (messages.json), the images (images/) and the projects (settings.json, lib/settings.js).
import fs from "node:fs";
import path from "node:path";
import { DATA, IMAGES } from "./config.js";
import { projectById } from "./settings.js";
import { SOURCE_TYPES } from "./sources/index.js";

const DB = path.join(DATA, "db.json");
const MSG = path.join(DATA, "messages.json");
const VERSION = 4;

fs.mkdirSync(path.join(IMAGES, "uploads"), { recursive: true });

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function writeJson(file, value) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  fs.renameSync(tmp, file);
}

let db = readJson(DB, null);
let messages = readJson(MSG, { messages: {} });
if (!db) {
  db = { version: VERSION, items: {}, sources: {}, nextIds: {} };
  writeJson(DB, db);
}

// Version 3 is the first version Feedbackkeeper has had. A later version that changes the shape of the data
// upgrades it here, keeping a copy of the files as they were.
// 3 → 4: triage fills in releases now, and a release set by hand is locked. Every release before 4 was set by hand.
if (db.version === 3) {
  fs.copyFileSync(DB, DB + ".v3.bak");
  for (const it of Object.values(db.items)) if (it.release) it.locked = [...new Set([...(it.locked || []), "release"])];
  db.version = 4;
  writeJson(DB, db);
}
if ((db.version || 1) !== VERSION) {
  console.error(`${DB} is data version ${db.version || 1}; this Feedbackkeeper reads version ${VERSION}.`);
  process.exit(1);
}

export const store = {
  get db() { return db; },
  get messages() { return messages.messages; },
  saveDb() { writeJson(DB, db); },
  saveMessages() { writeJson(MSG, messages); },
  message(key) { return messages.messages[key]; },
  putMessage(m) { messages.messages[m.key] = m; },
  // A source's saved progress (last post read, last sync…). It starts over when the source now points
  // somewhere else (another topic, repo or forum), so the new place is read from the beginning.
  sourceState(projectId, source) {
    const states = (db.sources[projectId] = db.sources[projectId] || {});
    const fp = SOURCE_TYPES[source.type].fingerprint(source);
    if (states[source.id]?.fingerprint !== fp) states[source.id] = { fingerprint: fp };
    return states[source.id];
  },
  nextId(projectId) {
    const p = projectById(projectId);
    const n = db.nextIds[p.id] || 1;
    db.nextIds[p.id] = n + 1;
    return `${p.prefix}-${String(n).padStart(3, "0")}`;
  },
};
