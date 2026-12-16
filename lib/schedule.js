// Automatic sync: while the desk runs, sync every so many minutes (Settings → Automatic sync, saved in
// data/settings.json as "autoSync": { "every": 60 }; 0 or missing: off). The clock counts from the last
// sync, whoever started it, so pressing Sync pushes the next automatic one back. When the desk starts and a
// sync is overdue, one runs a minute later. Only the server schedules; `npm run sync` is for cron and the like.
import { settings, saveSettings } from "./settings.js";
import { store } from "./store.js";
import { job, startSync } from "./sync.js";

export const EVERY = [0, 15, 30, 60, 120, 180, 360, 720, 1440];
const MINUTE = 60_000;
const fail = (status, message) => Object.assign(new Error(message), { status });

export function autoSyncSettings() {
  const every = Number(settings.autoSync?.every) || 0;
  return { every: EVERY.includes(every) ? every : 0 };
}

export function saveAutoSync(body) {
  const every = Number(body.every) || 0;
  if (!EVERY.includes(every)) throw fail(400, `Sync every ${EVERY.filter(Boolean).join(", ")} minutes, or 0 for off.`);
  settings.autoSync = { every };
  saveSettings();
  return status();
}

// When the last sync finished, kept in db.json so a restart knows.
export const lastSyncAt = () => store.db.lastSyncAt || null;

// When the next automatic sync is due (ms), or null when it's off. Never before the desk has been up a minute.
export function dueAt(every, last, startedAt) {
  if (!every) return null;
  const due = last ? Date.parse(last) + every * MINUTE : startedAt;
  return Math.max(due, startedAt + MINUTE);
}

let started = Date.now();
export function status() {
  const { every } = autoSyncSettings();
  const due = dueAt(every, lastSyncAt(), started);
  return { every, lastAt: lastSyncAt(), nextAt: due === null ? null : new Date(due).toISOString(), running: job.running };
}

// One check: start a sync when one is due and none is running. Returns the sync's promise, or null.
export function tick(now = Date.now()) {
  const due = dueAt(autoSyncSettings().every, lastSyncAt(), started);
  if (due === null || now < due || job.running) return null;
  return startSync({ auto: true });
}

let timer = null;
export function startScheduler() {
  started = Date.now();
  if (timer) clearInterval(timer);
  timer = setInterval(() => tick(), 30_000);
  timer.unref?.();
}
