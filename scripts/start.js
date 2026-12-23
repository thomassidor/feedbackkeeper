#!/usr/bin/env node
// npm start, and start.bat: starts the desk and opens it in your browser. Already running? Then it only opens it.
//   --open / --no-open   open the browser, or don't, whatever this would do by itself
// By itself it opens a browser when started by hand (from a terminal) on a computer with a screen. FEEDBACKKEEPER_OPEN=0
// turns it off for good. The desk itself is server.js, which a service or container can also start directly.
import { spawn } from "node:child_process";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const WIN = process.platform === "win32", MAC = process.platform === "darwin";
const byHand = Boolean(process.stdout.isTTY && process.stdin.isTTY) && !process.env.CI && !process.env.SSH_CONNECTION;
const screen = WIN || MAC || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
const open = process.env.FEEDBACKKEEPER_OPEN !== "0" && !process.argv.includes("--no-open") && (process.argv.includes("--open") || (byHand && screen));

// Where the agents' own installers put their CLIs. A terminal that was open before has them not on its PATH yet, so
// they're looked for there too, last.
const extra = [path.join(os.homedir(), ".local", "bin"), ...(WIN ? [process.env.APPDATA && path.join(process.env.APPDATA, "npm")] : ["/usr/local/bin", ...(MAC ? ["/opt/homebrew/bin"] : [])])];
const onPath = (process.env.PATH || "").split(path.delimiter);
process.env.PATH = [...onPath, ...extra.filter((d) => d && !onPath.includes(d))].join(path.delimiter);

const { config } = await import("../lib/config.js");
// 127.0.0.1 on Windows, where localhost can be ::1 first and the desk listens on IPv4.
const local = ["127.0.0.1", "localhost", "0.0.0.0", "::", "::1"].includes(config.host) ? (WIN ? "127.0.0.1" : "localhost") : config.host;
const url = `http://${local}:${config.port}`;

// Whether this address answers as a desk. Its login page says so without logging in.
function running() {
  return new Promise((resolve) => {
    const req = http.get({ host: local === "localhost" ? "127.0.0.1" : local, port: config.port, path: "/login", timeout: 2000 }, (r) => {
      let text = r.headers.location === "/setup" ? "Feedbackkeeper" : "";   // a new desk on the network
      r.setEncoding("utf8");
      r.on("data", (d) => (text += d));
      r.on("end", () => resolve(text.includes("Feedbackkeeper")));
      r.on("error", () => resolve(false));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

function openBrowser() {
  const [cmd, args] = process.env.BROWSER ? [process.env.BROWSER, [url]] : WIN ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : [MAC ? "open" : "xdg-open", [url]];
  const say = () => console.log(`Open ${url} in your browser.`);
  try { const c = spawn(cmd, args, { stdio: "ignore", detached: true }); c.on("error", say); c.unref(); } catch { say(); }
}

// Started by hand while it runs: show it. A service should hear that the port is taken, which server.js says.
if ((open || byHand) && await running()) {
  console.log(`Feedbackkeeper is already running at ${url}`);
  if (open) openBrowser();
  process.exit(0);
}
await import("../server.js");
if (byHand || open) console.log("Close this window or press Ctrl+C to stop the desk.");
if (open) openBrowser();
