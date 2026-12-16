// fetch with a polite delay, retries on 429/5xx, and a clear error message. A body (an object, sent as JSON, or
// URLSearchParams, sent as a form) makes it a POST unless a method is given.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;

export async function get(url, { headers = {}, gap = 350, tries = 4, as = "json", method, body } = {}) {
  const form = body instanceof URLSearchParams;
  const init = body === undefined ? {} : { method: method || "POST", body: form ? body.toString() : JSON.stringify(body),
    headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" } };
  for (let attempt = 1; ; attempt++) {
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let res;
    try {
      res = await fetch(url, { method: init.method || method || "GET", body: init.body, headers: { "User-Agent": "feedbackkeeper (local)", ...init.headers, ...headers }, redirect: "follow" });
    } catch (e) {
      if (attempt >= tries) throw new Error(`Couldn't reach ${new URL(url).host}: ${e.message}`);
      await sleep(1000 * attempt);
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= tries) throw new Error(`${url} answered ${res.status} after ${tries} tries`);
      const ra = Number(res.headers.get("retry-after"));
      await sleep((Number.isFinite(ra) && ra > 0 ? ra : 2 * attempt) * 1000);
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const err = new Error(`${url} answered ${res.status}${body ? ": " + body.slice(0, 200) : ""}`);
      err.status = res.status;
      throw err;
    }
    if (as === "json") return res.json();
    if (as === "buffer") return { buffer: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") || "" };
    return res.text();
  }
}
