#!/usr/bin/env node
// npm run password
// Asks for a password (not shown) and saves its hash in data/access.json, where one chosen in the browser is too: this
// is also the way back in when it's forgotten. When config.json or the environment sets the password, those win, so
// the new hash is printed to put there instead.
// The password is never an argument, so it stays out of shell history. Without a terminal it reads one line
// from stdin: `echo "$PW" | npm run --silent password`.
import readline from "node:readline";
import { describe, hashPassword, passwordProblem } from "../lib/auth.js";
import { ACCESS_FILE, saveAccess } from "../lib/config.js";

if (process.argv.length > 2) {
  console.error("Type the password at the prompt: arguments end up in shell history.");
  process.exit(2);
}

function ask(question) {
  if (!process.stdin.isTTY) {
    return new Promise((resolve) => {
      let buf = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (d) => (buf += d));
      process.stdin.on("end", () => resolve(buf.split(/\r?\n/)[0]));
    });
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); }; // hide what's typed
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

const password = await ask("Password for the desk (not shown): ");
const bad = passwordProblem(password);
if (bad) {
  console.error(bad);
  process.exit(2);
}
if (process.stdin.isTTY && (await ask("Once more: ")) !== password) {
  console.error("The two passwords differ.");
  process.exit(2);
}
const hash = await hashPassword(password);
const { passwordFrom, hostFrom, localOnly } = describe();
if (!passwordFrom) {
  saveAccess({ hash });
  console.log(`\nSaved in ${ACCESS_FILE}. Restart the desk, then log in with the new password.`);
  if (localOnly && !hostFrom) console.log("To open the desk from other devices too, use Settings > Other devices.");
  console.log("\nTo keep it somewhere else instead, that wins over the saved one:");
} else console.log(`\nThe password is set in ${passwordFrom}. Replace it there:`);
console.log(`\nIn config.json:\n  "password": { "hash": "${hash}" }`);
console.log(`\nOr in the environment (an .env file, for Docker):\n  FEEDBACKKEEPER_PASSWORD_HASH=${hash}`);
if (passwordFrom) console.log("\nThen restart the desk.");
