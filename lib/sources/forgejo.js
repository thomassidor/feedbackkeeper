// Issues and their comments on Codeberg, Forgejo or Gitea (they share one API, /api/v1). Public repos work
// without a token; a token (forgejo.token or FORGEJO_TOKEN) reads private ones.
import { config } from "../config.js";
import { get } from "../http.js";
import { markdownImages, message, sinceOf, trimBase } from "./common.js";
import { wanted } from "./github.js";

const baseOf = (s) => trimBase(s.base || "https://codeberg.org");
const hostName = (s) => (new URL(baseOf(s)).host === "codeberg.org" ? "Codeberg" : "Forgejo");

function headers() {
  return { Accept: "application/json", ...(config.forgejo.token ? { Authorization: `token ${config.forgejo.token}` } : {}) };
}

async function pages(url) {
  const all = [];
  for (let page = 1; page < 100; page++) {
    const batch = await get(`${url}${url.includes("?") ? "&" : "?"}limit=50&page=${page}`, { headers: headers(), gap: 200 });
    all.push(...batch);
    if (batch.length < 50) break;
  }
  return all;
}

// Is there a Forgejo or Gitea at this address? (Used to tell one apart from a GitLab when a link is pasted.)
export async function isForgejo(origin) {
  try { const r = await get(`${trimBase(origin)}/api/v1/version`, { tries: 1, gap: 0 }); return typeof r?.version === "string"; }
  catch { return false; }
}

async function fetchForgejo(ctx) {
  const { source, state } = ctx;
  const base = baseOf(source), repo = source.repo, site = hostName(source);
  const since = sinceOf(state.lastSyncedAt, source.since);
  const started = new Date().toISOString();
  const resolve = (u) => (u.startsWith("/") ? `${new URL(base).origin}${u}` : null);
  ctx.log(`reading issues for ${repo}${since ? " updated since " + since.slice(0, 16).replace("T", " ") : ""}…`);
  let issues;
  try {
    issues = await pages(`${base}/api/v1/repos/${repo}/issues?state=all&type=issues${since ? "&since=" + encodeURIComponent(since) : ""}`);
  } catch (e) {
    if (e.status === 404 || e.status === 401) throw new Error(`${site} can't find ${repo} on ${base}.${config.forgejo.token ? "" : " A private repo needs a token (forgejo.token in config.json or FORGEJO_TOKEN)."}`);
    throw e;
  }
  issues = issues.filter((i) => !i.pull_request && wanted(source.labels, (i.labels || []).map((l) => l.name)));
  ctx.log(`${issues.length} to check.`);

  let fresh = 0;
  for (const issue of issues) {
    const key = ctx.key(issue.number);
    const existing = ctx.store.message(key);
    const m = message(ctx, {
      key, n: issue.number, sub: 0, author: issue.user?.login || "unknown",
      date: issue.created_at, updatedAt: issue.updated_at, url: issue.html_url, rawUrl: issue.url,
      title: issue.title, state: issue.state, labels: (issue.labels || []).map((l) => l.name),
      text: `${issue.title}\n\n${issue.body || ""}`.trim(), images: markdownImages(issue.body, "fj", resolve),
      ref: `#${issue.number}`, origin: `${site} issue #${issue.number}`,
    });
    if (existing) {
      m.images = existing.images.length ? existing.images : m.images;
      m.triaged = existing.triaged;
      for (const k of ["skipReason", "triageMisses"]) if (existing[k] != null) m[k] = existing[k];
      if (existing.state !== issue.state) {
        ctx.store.putMessage(message(ctx, {
          key: ctx.key(`${issue.number}:state:${issue.updated_at}`), n: issue.number, sub: 0, author: source.developer || site, role: "developer",
          date: issue.closed_at || issue.updated_at, url: issue.html_url, rawUrl: issue.url, title: issue.title, state: issue.state,
          replyTo: issue.number, replyToKey: key, ref: `#${issue.number} · ${issue.state}`, triaged: false,
          text: `Issue #${issue.number} "${issue.title}" is now ${issue.state}.`,
        }));
        fresh++;
      }
    } else {
      if (m.triaged !== true) m.triaged = false;
      fresh++;
    }
    ctx.store.putMessage(m);

    if (issue.comments > 0) {
      const comments = await pages(`${base}/api/v1/repos/${repo}/issues/${issue.number}/comments`);
      comments.forEach((c, idx) => {
        const ckey = ctx.key(`${issue.number}:${c.id}`);
        if (ctx.store.message(ckey)) return;
        const cm = message(ctx, {
          key: ckey, n: issue.number, sub: idx + 1, commentId: c.id, author: c.user?.login || "unknown",
          date: c.created_at, updatedAt: c.updated_at, url: c.html_url, rawUrl: "", title: issue.title, state: issue.state,
          text: c.body || "", images: markdownImages(c.body, "fj", resolve), replyTo: issue.number, replyToKey: key,
          ref: `#${issue.number} · comment`, origin: `${site} issue #${issue.number}`,
        });
        if (cm.triaged !== true) cm.triaged = false;
        ctx.store.putMessage(cm);
        fresh++;
      });
    }
  }
  state.lastSyncedAt = started;
  state.url = `${base}/${repo}/issues`;
  ctx.store.saveMessages();
  return fresh;
}

export const forgejo = {
  label: "Codeberg, Forgejo or Gitea issues",
  help: "Issues and their comments in a repository on Codeberg, or on your own Forgejo or Gitea; optionally only some labels.",
  fields: ["repo"],
  // Optional settings: the site's address (Codeberg otherwise); only issues with one of these labels.
  options: ["base", "labels"],
  example: "https://codeberg.org/owner/repo",
  fingerprint: (s) => `forgejo|${baseOf(s)}|${String(s.repo).toLowerCase()}`,
  validate(s) {
    if (s.base && !/^https?:\/\//.test(s.base)) return "needs the site's address (base) like https://git.example.com, or none for Codeberg";
    if (!/^[\w.-]+\/[\w.-]+$/.test(s.repo || "")) return 'needs the repository as "owner/name" (repo)';
  },
  // Codeberg links. Links to your own Forgejo or Gitea are recognised when checked (lib/admin.js).
  fromUrl(url) {
    const m = String(url).trim().match(/^https?:\/\/codeberg\.org\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/(?:issues|pulls)\/?.*)?\/?$/);
    return m ? { repo: m[1] } : null;
  },
  async check(s) {
    try {
      const r = await get(`${baseOf(s)}/api/v1/repos/${s.repo}`, { headers: headers(), tries: 2 });
      return { name: r.full_name, url: `${r.html_url}/issues`, repoUrl: r.html_url, about: r.description || "", info: `${r.open_issues_count ?? "?"} open issues${r.private ? " · private" : ""}${r.has_issues === false ? " · issues are turned off" : ""}` };
    } catch (e) {
      if (e.status === 404 || e.status === 401) throw new Error(`${hostName(s)} can't find ${s.repo} on ${baseOf(s)}.${config.forgejo.token ? "" : " A private repo needs a token (forgejo.token in config.json or FORGEJO_TOKEN)."}`);
      throw e;
    }
  },
  describe: (s, st = {}) => ({ name: s.repo, url: st.url || `${baseOf(s)}/${s.repo}/issues`, syncedAt: st.lastSyncedAt || null }),
  authHosts: (s) => [new URL(baseOf(s)).host],
  authHeaders: headers,
  fetch: fetchForgejo,
};
