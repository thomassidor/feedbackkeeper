// The look stays self-contained: the favicon is the mark, and the desk and identity page load nothing from other sites.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(join(ROOT, ...p), "utf8");

test("public copies of the marks match assets/brand", () => {
  assert.equal(read("public", "favicon.svg"), read("assets", "brand", "mark.svg"));
  assert.equal(read("public", "mark-quiet.svg"), read("assets", "brand", "mark-quiet.svg"));
});

test("the desk and identity page load nothing from other sites", () => {
  const files = [
    ...readdirSync(join(ROOT, "public")).filter((f) => /\.(html|css|js)$/.test(f)).map((f) => ["public", f]),
    ["docs", "identity.html"],
  ];
  // Links people click (<a href>) are fine; anything the browser fetches by itself is not.
  const fetched = /(?:<(?:script|link|img|iframe|source)\b[^>]*\b(?:src|href)=["']?|@import\s+(?:url\()?["']?|url\(\s*["']?)(?:https?:)?\/\//gi;
  for (const f of files) assert.deepEqual(read(...f).match(fetched) || [], [], f.join("/"));
});

test("every bundled font has its licence", () => {
  const fonts = readdirSync(join(ROOT, "public", "fonts"));
  for (const family of ["instrument-sans", "jetbrains-mono"]) {
    assert.ok(fonts.some((f) => f.startsWith(family) && f.endsWith(".woff2")), family);
  }
  assert.ok(fonts.filter((f) => /^OFL.*\.txt$/.test(f)).length >= 2, "OFL texts");
});
