#!/usr/bin/env node
// npm run password
// Asks for a password (not shown) and prints the hash to put in config.json or FEEDBACKKEEPER_PASSWORD_HASH.
// The password is never an argument, so it stays out of shell history. Without a terminal it reads one line
// from stdin: `echo "$PW" | npm run --silent password`.
import readline from "node:readline";
import { hashPassword } from "../lib/auth.js";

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
if (password.length < 10) {
  console.error("Use at least 10 characters.");
  process.exit(2);
}
if (process.stdin.isTTY && (await ask("Once more: ")) !== password) {
  console.error("The two passwords differ.");
  process.exit(2);
}
const hash = await hashPassword(password);
console.log(`\nIn config.json:\n  "password": { "hash": "${hash}" }`);
console.log(`\nOr in the environment (an .env file, docker-compose.yml):\n  FEEDBACKKEEPER_PASSWORD_HASH=${hash}`);
console.log("\nThen restart the desk.");
