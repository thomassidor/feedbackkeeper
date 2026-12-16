#!/usr/bin/env node
// Prints the arguments it received as JSON, so tests can check they survive the trip intact.
process.stdout.write(JSON.stringify(process.argv.slice(2)));
