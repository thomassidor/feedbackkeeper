// Downloads images referenced by messages and tickets into data/images/.
import fs from "node:fs";
import path from "node:path";
import { IMAGES } from "./config.js";
import { get } from "./http.js";
import { PROJECTS } from "./settings.js";
import { store } from "./store.js";
import { SOURCE_TYPES } from "./sources/index.js";

const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/heic": "heic" };

// Map image URL -> local file name, for the images we already have.
function fileFor(im) {
  if (im.assetFile) return im.assetFile;
  if (im.file && fs.existsSync(path.join(IMAGES, im.file))) return im.file;
  const m = (im.url || "").match(/\/uploads\/short-url\/([\w-]+\.\w+)$/);
  if (m && fs.existsSync(path.join(IMAGES, m[1]))) return m[1];
  if (im.code) {
    const hit = fs.readdirSync(IMAGES).find((f) => f.startsWith(im.code + ".") || f === im.code);
    if (hit) return hit;
  }
  return null;
}
export function localFile(im) { return fileFor(im); }

// Images on a source's own host (a private repo's attachments) are fetched with that source's token.
function authFor(url) {
  const host = new URL(url).host;
  for (const p of PROJECTS) for (const s of p.sources) {
    const t = SOURCE_TYPES[s.type];
    if (t?.authHosts?.(s).some((h) => host === h || host.endsWith("." + h))) return t.authHeaders(s);
  }
  return {};
}

async function download(im) {
  const headers = authFor(im.url);
  const { buffer, type } = await get(im.url, { as: "buffer", gap: 200, headers, tries: 2 });
  if (!type.startsWith("image/")) throw new Error(`not an image (${type || "unknown type"})`);
  let name = im.file;
  if (!name) {
    const m = (im.url || "").match(/\/uploads\/short-url\/([\w-]+\.\w+)$/);
    name = m ? m[1] : `${im.code || "img-" + Date.now()}.${EXT[type.split(";")[0]] || "img"}`;
  }
  fs.writeFileSync(path.join(IMAGES, name), buffer);
  return name;
}

// Ensure every image on the given messages (and on all tickets) exists locally.
export async function fetchImages(messageKeys, log) {
  const todo = [];
  for (const key of messageKeys) for (const im of store.message(key)?.images || []) todo.push(im);
  for (const it of Object.values(store.db.items)) for (const im of it.images || []) todo.push(im);
  // im.gone: the server answered 404/410 earlier (e.g. the image was edited out of its post), so don't retry.
  const missing = todo.filter((im) => im.url && !im.gone && !fileFor(im));
  const unique = [...new Map(missing.map((im) => [im.url, im])).values()];
  if (!unique.length) return;
  log(`Images: downloading ${unique.length}…`);
  let ok = 0, failed = 0;
  const strikes = new Map();          // host -> consecutive network failures
  for (const im of unique) {
    const host = new URL(im.url).host;
    if ((strikes.get(host) || 0) >= 3) continue;
    try {
      const name = await download(im);
      for (const other of todo) if (other.url === im.url) other.file = name;
      ok++; strikes.set(host, 0);
    } catch (e) {
      failed++;
      if (e.status === 404 || e.status === 410) {
        for (const other of todo) if (other.url === im.url) other.gone = new Date().toISOString();
        log(`Images: ${im.url} no longer exists (${e.status}); it won't be tried again.`);
        continue;
      }
      log(`Images: skipped ${im.url} (${e.status ? `answered ${e.status}` : e.message})`);
      if (/Couldn't reach/.test(e.message) && (strikes.set(host, (strikes.get(host) || 0) + 1).get(host)) >= 3) {
        log(`Images: ${host} can't be reached right now; its other images will be tried on the next sync.`);
      }
    }
  }
  store.saveMessages();
  store.saveDb();
  log(`Images: ${ok} downloaded${failed ? `, ${failed} failed` : ""}.`);
}
