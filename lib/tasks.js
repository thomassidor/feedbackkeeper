// A task list of your own: sending tickets to it, and showing on a ticket which task it went into and how that goes.
//
// Sending runs the command in config.json ("taskList") with the tickets' ids as its arguments, and nothing else from
// the request: whoever can open the desk picks tickets, never a command, a folder or an argument. What it prints
// last is what the desk says. The task's text is the command's to fetch (GET /api/items/<id>), and strangers wrote
// most of it.
//
// The task list tells the desk about a task with POST /api/items/<id>/task { name: "Task #12", state: "running" }.
import { execFile } from "node:child_process";
import { config } from "./config.js";
import { store } from "./store.js";
import { projectById } from "./settings.js";
import { handoffSettings } from "./admin.js";
import { demo } from "./demo.js";

export const TASK_STATES = ["queued", "running", "waiting", "done", "cancelled"];
const CLOSED = ["done", "wont_do", "upstream"];
const MAX_TICKETS = 20, TIMEOUT = 60_000;

const fail = (status, message) => Object.assign(new Error(message), { status });
const oneLine = (v, max) => String(v ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

// What the browser may know: that there is one, and its name.
export function taskList() {
  const { command, name } = config.taskList;
  return command && !demo.on ? { name: oneLine(name, 40) || "the task list" } : null;
}

// A ticket that was merged into another is that one now.
export function ticketNow(id) {
  const merged = store.db.merged || {};
  return (Object.hasOwn(store.db.items, id) && store.db.items[id]) || (Object.hasOwn(merged, id) && store.db.items[merged[id]]) || null;
}

// The ticket's task, or how it goes now. The same news twice changes nothing, so a list may repeat itself.
export function setTask(id, body) {
  const item = ticketNow(id);
  if (!item) throw fail(404, "No such ticket");
  const name = oneLine(body?.name, 40), state = String(body?.state || "");
  if (!name) throw fail(400, "A task needs a name, like \"Task #12\".");
  if (!TASK_STATES.includes(state)) throw fail(400, `"${state}" isn't one of ${TASK_STATES.join(", ")}.`);
  const now = new Date().toISOString(), old = item.handoff;
  if (old?.name === name && old.state === state) return item;
  if (state === "cancelled") {
    // Only its own mark: the ticket may be in another task by now.
    if (old?.name !== name) return item;
    delete item.handoff;
    item.handedOffAt = null;
  } else {
    item.handoff = { name, state, at: now };
    item.queued = false;
    if (old?.name !== name || !item.handedOffAt) item.handedOffAt = now;
    // Finished work isn't always out yet, so the status stays yours: the ticket only suggests it.
    if (state === "done" && !CLOSED.includes(item.status)) item.suggestion = { ...item.suggestion, status: "done", reason: `${name} is done.`, by: "Your task list", at: now };
  }
  item.updatedAt = now;
  store.saveDb();
  return item;
}

let sending = false;
export async function sendTickets(ids) {
  const list = taskList();
  if (!list) throw fail(400, "No task list is set: taskList.command in config.json.");
  if (handoffSettings().target === "none") throw fail(400, "Hand-off is turned off on the Settings page.");
  if (!Array.isArray(ids) || !ids.length) throw fail(400, "Pick a ticket to send.");
  const items = [...new Set(ids.map(String))].map((id) => (Object.hasOwn(store.db.items, id) ? store.db.items[id] : null));
  if (items.includes(null)) throw fail(404, "No such ticket");
  if (items.length > MAX_TICKETS) throw fail(400, `Up to ${MAX_TICKETS} tickets go into one task.`);
  if (new Set(items.map((it) => it.project)).size > 1) throw fail(400, "A task is for one project. Pick one at the top first.");
  if (!projectById(items[0].project)) throw fail(400, `Unknown project "${items[0].project}".`);
  const taken = items.find((it) => it.handoff);
  if (taken) throw fail(409, `${taken.id} is in ${taken.handoff.name} already.`);
  if (sending) throw fail(409, "Tickets are being sent already. Try again in a moment.");
  sending = true;
  try {
    const said = await run(items.map((it) => it.id));
    // A command that doesn't tell the desk about its task still took the tickets.
    const now = new Date().toISOString();
    for (const { id } of items) {
      const it = ticketNow(id);
      if (it && !it.handoff) Object.assign(it, { queued: false, handedOffAt: now, updatedAt: now });
    }
    store.saveDb();
    return { message: said || `Sent to ${list.name}.` };
  } finally { sending = false; }
}

function run(ids) {
  const { command, args } = config.taskList;
  return new Promise((resolve, reject) => {
    execFile(command, [...(args || []).map(String), ...ids], { timeout: TIMEOUT, windowsHide: true, maxBuffer: 1024 * 1024 }, (e, stdout, stderr) => {
      const last = (text) => oneLine(String(text).trim().split("\n").pop(), 300);
      if (!e) return resolve(last(stdout));
      console.error(`taskList.command failed for ${ids.join(", ")}: ${String(stderr).trim() || e.message}`);
      reject(fail(502, e.code === "ENOENT" ? "The desk can't find the program in taskList.command (config.json)."
        : e.killed ? "The task list didn't answer in a minute. Look there before you send it again."
          : last(stderr) || "The task list's command failed. The desk's log says more."));
    });
  });
}
