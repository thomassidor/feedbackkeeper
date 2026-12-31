#!/usr/bin/env node
// The website, built into website/_site: the page, its CSS, and the files it uses from the repo (the demo's
// screenshots, the marks, the desk's fonts), with its address filled in. No generator: index.html is the page.
//   node website/build.js            build for http://127.0.0.1:4340/
//   npm run site                     build and serve it there, rebuilt on every reload
// deploy.js builds it for the real address.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(ROOT, "website");
export const OUT = path.join(SITE, "_site");

// Where each file the page uses comes from. Add a line when the page uses a new one.
export const FILES = {
  "site.css": "website/site.css",
  "mark.svg": "assets/brand/mark.svg",
  "mark-night.svg": "assets/brand/mark-night.svg",
  "images/desk.png": "docs/images/desk.png",
  "images/desk-dark.png": "docs/images/desk-dark.png",
  "images/overview.png": "docs/images/overview.png",
  "images/releases.png": "docs/images/releases.png",
  "images/settings.png": "docs/images/settings.png",
  "images/phone.png": "docs/images/phone.png",
  "fonts/instrument-sans-400.woff2": "public/fonts/instrument-sans-400.woff2",
  "fonts/instrument-sans-500.woff2": "public/fonts/instrument-sans-500.woff2",
  "fonts/instrument-sans-600.woff2": "public/fonts/instrument-sans-600.woff2",
  "fonts/jetbrains-mono-400.woff2": "public/fonts/jetbrains-mono-400.woff2",
  "fonts/OFL-instrument-sans.txt": "public/fonts/OFL-instrument-sans.txt",
  "fonts/OFL-jetbrains-mono.txt": "public/fonts/OFL-jetbrains-mono.txt",
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// url: the site's address, ending in /. author: { name, url } for the footer, or nothing. head: HTML of your own for the
// page's <head> (a page-view counter's script, say), put in as it is, or nothing.
export function buildSite(url, author, head) {
  if (!/^https?:\/\/.+\/$/.test(url)) throw new Error(`The address must be http(s) and end in "/": ${url}`);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const by = author ? ` Made by <a href="${esc(author.url)}">${esc(author.name)}</a>.` : "";
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8").replaceAll("{{URL}}", esc(url)).replaceAll("{{AUTHOR}}", by)
    .replace("{{HEAD}}", () => (head ? `\n  ${head}` : ""));
  fs.writeFileSync(path.join(OUT, "index.html"), html);
  for (const [to, from] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, from), path.join(OUT, to));
  }
  fs.writeFileSync(path.join(OUT, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${url}sitemap.xml\n`);
  fs.writeFileSync(path.join(OUT, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${esc(url)}</loc></url></urlset>\n`);
  return OUT;
}

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml" };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4340;
  const url = `http://127.0.0.1:${port}/`;
  buildSite(url);
  if (process.argv.includes("--serve")) {
    http.createServer((req, res) => {
      if (req.url === "/" || req.url === "/index.html") buildSite(url);
      const file = path.normalize(path.join(OUT, decodeURIComponent(req.url.split("?")[0]).replace(/\/$/, "/index.html")));
      if (!file.startsWith(OUT) || !fs.existsSync(file)) { res.writeHead(404); return res.end("Not found"); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    }).listen(port, "127.0.0.1", () => console.log(`The website at ${url}`));
  } else console.log(`Built ${OUT}`);
}
