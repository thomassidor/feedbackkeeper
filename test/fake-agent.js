#!/usr/bin/env node
// Stands in for the Codex CLI, Gemini CLI and "your own command" in tests (test/agents.test.js), answering the
// way each would: Codex writes the answer to its --output-last-message file, Gemini prints {"response": …}, and
// a command prints the JSON. Every new message is put in "skipped".
//   FAKE_AGENT_LOG         a file to append one JSON line per call to: { args, prompt, env }
//   FAKE_AGENT_SIGNED_OUT  `codex login status` says not signed in
//   FAKE_AGENT_BAD         how many answers, from the first, leave out "report" (counted in FAKE_AGENT_LOG)
import fs from "node:fs";

const args = process.argv.slice(2);
const fail = (msg) => { process.stderr.write(`fake-agent: ${msg}\n`); process.exit(1); };

if (args[0] === "login" && args[1] === "status") {
  if (process.env.FAKE_AGENT_SIGNED_OUT) { process.stderr.write("Not logged in\n"); process.exit(1); }
  process.stderr.write("Logged in using ChatGPT\n");
  process.exit(0);
}

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const log = process.env.FAKE_AGENT_LOG;
const calls = log && fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").length : 0;
if (log) fs.appendFileSync(log, JSON.stringify({ args, prompt, env: { CODEX_HOME: process.env.CODEX_HOME || null, schema: process.env.FEEDBACKKEEPER_SCHEMA || null, model: process.env.FEEDBACKKEEPER_MODEL ?? null } }) + "\n");

const at = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; };
const keys = [...(prompt.split("# New messages")[1] || "").matchAll(/"key":\s*"([^"]+)"/g)].map((m) => m[1]);
if (!keys.length) fail("no new messages in the prompt");
const answer = { report: `Fake triage: skipped ${keys.length} message(s).`, updates: [], creates: [], skipped: keys.map((key) => ({ key, reason: "fake-agent test run" })) };
if (calls < (Number(process.env.FAKE_AGENT_BAD) || 0)) delete answer.report;

if (args[0] === "exec") {
  // Codex: read-only, no session, and a strict schema (every property required) in a file.
  for (const f of ["--skip-git-repo-check", "--ephemeral"]) if (!args.includes(f)) fail(`missing ${f}`);
  if (at("--sandbox") !== "read-only") fail("--sandbox should be read-only");
  if (args.at(-1) !== "-") fail("the prompt should come on stdin (-)");
  const schema = JSON.parse(fs.readFileSync(at("--output-schema"), "utf8"));
  const strict = (n) => !n || typeof n !== "object" || ((!n.properties || JSON.stringify(Object.keys(n.properties)) === JSON.stringify(n.required))
    && Object.values(n.properties || {}).every(strict) && strict(n.items));
  if (!strict(schema)) fail("the schema isn't strict: every property must be required");
  fs.writeFileSync(at("--output-last-message"), JSON.stringify(answer));
  process.exit(0);
}
if (args.includes("--approval-mode")) {
  // Gemini: plan mode, the schema in the prompt, the answer as text (here in a code fence) inside JSON.
  if (at("--approval-mode") !== "plan") fail("--approval-mode should be plan");
  if (at("--output-format") !== "json") fail("--output-format should be json");
  if (!prompt.includes("# Answer format")) fail("the schema isn't in the prompt");
  process.stdout.write(JSON.stringify({ response: "Here it is:\n```json\n" + JSON.stringify(answer) + "\n```", stats: {} }));
  process.exit(0);
}
// Your own command: the schema's path in FEEDBACKKEEPER_SCHEMA, the answer on stdout.
if (!process.env.FEEDBACKKEEPER_SCHEMA || !fs.existsSync(process.env.FEEDBACKKEEPER_SCHEMA)) fail("FEEDBACKKEEPER_SCHEMA isn't a file");
process.stdout.write(JSON.stringify(answer));
