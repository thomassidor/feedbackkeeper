#!/usr/bin/env node
// Stands in for the Claude CLI in tests. Checks the arguments the desk passes, then answers
// like `claude -p --output-format json` would: every new message is put in "skipped".
// Set FAKE_CLAUDE_LOG to a file path to record the arguments and prompt it received,
// FAKE_CLAUDE_DROP to a number to leave that many messages (the last ones) out of the answer,
// FAKE_CLAUDE_CREATE to file each message as a new ticket instead of skipping it, and FAKE_CLAUDE_ANSWER to a
// JSON file to give as the answer instead. Asked to fill in releases, it gives each ticket the first version
// its threadStatus names.
import fs from "node:fs";

const args = process.argv.slice(2);

// `claude auth status`: signed in as a fake account, unless FAKE_CLAUDE_SIGNED_OUT is set.
if (args[0] === "auth") {
  const loggedIn = !process.env.FAKE_CLAUDE_SIGNED_OUT;
  process.stdout.write(JSON.stringify(loggedIn
    ? { loggedIn, authMethod: "claude.ai", email: "fake@example.com", orgName: "Fake Org", configDirectory: process.env.CLAUDE_CONFIG_DIR || "default" }
    : { loggedIn }));
  process.exit(0);
}

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;

const fail = (msg) => { process.stderr.write(`fake-claude: ${msg}\n`); process.exit(1); };

const at = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; };
if (process.env.FAKE_CLAUDE_LOG) {
  const env = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || null, hasApiKey: !!process.env.ANTHROPIC_API_KEY };
  fs.writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, prompt, env }));
}

if (!args.includes("-p")) fail("missing -p");
if (at("--tools") !== "") fail(`--tools should be "" but was ${JSON.stringify(at("--tools"))}`);
let schema;
try { schema = JSON.parse(at("--json-schema")); } catch (e) { fail(`--json-schema is not valid JSON: ${e.message}`); }
if (schema.type !== "object" || !(schema.properties?.skipped || schema.properties?.releases)) fail("--json-schema is not the triage schema");
const answer = (structured_output) => {
  if (process.env.FAKE_CLAUDE_ANSWER) structured_output = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_ANSWER, "utf8"));
  process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output, total_cost_usd: 0 }));
};

if (schema.properties.releases) {
  const tickets = JSON.parse(prompt.split("# Tickets without a release")[1].split("Answer with")[0]);
  answer({ releases: tickets.map((t) => ({ id: t.id, release: (/\d+\.\d+(\.\d+)?/.exec(t.threadStatus) || [""])[0] })).filter((r) => r.release) });
} else triageAnswer();

function triageAnswer() {
  const section = prompt.split("# New messages")[1] || "";
  let keys = [...section.matchAll(/"key":\s*"([^"]+)"/g)].map((m) => m[1]);
  if (!keys.length) fail("no new messages in the prompt");
  keys = keys.slice(0, keys.length - (Number(process.env.FAKE_CLAUDE_DROP) || 0));

  const create = !!process.env.FAKE_CLAUDE_CREATE;
  const structured_output = {
    report: `Fake triage: ${create ? "filed" : "skipped"} ${keys.length} message(s).`,
    updates: [],
    creates: create ? keys.map((key) => ({ type: "bug", area: "Test", tags: ["Test"], title: `Ticket for ${key}`, status: "open",
      summary: "s", threadStatus: "t", task: "", criteria: [], posts: [{ key, gist: "g" }] })) : [],
    skipped: create ? [] : keys.map((key) => ({ key, reason: "fake-claude test run" })),
  };
  answer(structured_output);
}
