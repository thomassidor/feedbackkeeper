// GitHub issues (and, if asked, pull requests) with their comments, through GitHub's REST API.
// Public repos work without a token (60 requests an hour); a token raises that to 5,000 and reads private repos.
import { config } from "../config.js";
import { get } from "../http.js";
import { markdownImages, message, sinceOf, trimBase } from "./common.js";

const apiOf = (s) => trimBase(s.apiBase || "https://api.github.com");

function headers() {
  const h = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (config.github.token) h.Authorization = `Bearer ${config.github.token}`;
  return h;
}

async function pages(url) {
  const all = [];
  for (let page = 1; page < 50; page++) {
    const sep = url.includes("?") ? "&" : "?";
    const batch = await get(`${url}${sep}per_page=100&page=${page}`, { headers: headers(), gap: 150 });
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

const labelsOf = (issue) => (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
// With labels set, only issues carrying at least one of them are read.
export function wanted(labels, have) {
  if (!labels?.length) return true;
  const set = new Set(have.map((l) => l.toLowerCase()));
  return labels.some((l) => set.has(String(l).toLowerCase()));
}

async function fetchGithub(ctx) {
  const { source, state } = ctx;
  const API = apiOf(source), repo = source.repo;
  const since = sinceOf(state.lastSyncedAt, source.since);
  const started = new Date().toISOString();
  ctx.log(`reading issues${source.pullRequests ? " and pull requests" : ""} for ${repo}${since ? " updated since " + since.slice(0, 16).replace("T", " ") : ""}…`);
  let issues;
  try {
    issues = await pages(`${API}/repos/${repo}/issues?state=all&sort=updated&direction=asc${since ? "&since=" + since : ""}`);
  } catch (e) {
    if (e.status === 403) throw new Error("GitHub rate limit reached or access refused. Add a token in config.json (github.token) or set GITHUB_TOKEN.");
    if (e.status === 404) throw new Error(`GitHub can't find ${repo}. Check the name; a private repo needs a token (github.token or GITHUB_TOKEN).`);
    throw e;
  }
  issues = issues.filter((i) => (source.pullRequests || !i.pull_request) && wanted(source.labels, labelsOf(i)));
  ctx.log(`${issues.length} to check.`);

  let fresh = 0;
  for (const issue of issues) {
    const pr = !!issue.pull_request;
    const key = ctx.key(issue.number);
    const existing = ctx.store.message(key);
    const m = message(ctx, {
      key, n: issue.number, sub: 0, ...(pr ? { pr: true } : {}),
      author: issue.user?.login || "unknown",
      date: issue.created_at, updatedAt: issue.updated_at,
      url: issue.html_url, rawUrl: issue.url,
      title: issue.title, state: issue.state, labels: labelsOf(issue),
      text: `${issue.title}\n\n${issue.body || ""}`.trim(),
      images: markdownImages(issue.body, "gh"),
      // 👍 on the issue: people who want it too. As fresh as the last time the issue changed and was read again.
      votes: issue.reactions?.["+1"] || 0,
    });
    if (existing) {
      m.images = existing.images.length ? existing.images : m.images;
      m.triaged = existing.triaged;
      for (const k of ["skipReason", "triageMisses"]) if (existing[k] != null) m[k] = existing[k];
      if (existing.state !== issue.state) {
        const skey = ctx.key(`${issue.number}:state:${issue.updated_at}`);
        ctx.store.putMessage(message(ctx, {
          key: skey, n: issue.number, sub: 0, author: source.developer || "GitHub", role: "developer",
          date: issue.closed_at || issue.updated_at, url: issue.html_url, rawUrl: issue.url,
          title: issue.title, state: issue.state, replyTo: issue.number, replyToKey: key,
          text: `${pr ? "Pull request" : "Issue"} #${issue.number} "${issue.title}" is now ${issue.state}${issue.state_reason ? ` (${issue.state_reason})` : ""}.`,
          triaged: false,
        }));
        fresh++;
      }
    } else {
      if (m.triaged !== true) m.triaged = false;
      fresh++;
    }
    ctx.store.putMessage(m);

    if (issue.comments > 0) {
      const comments = await pages(`${API}/repos/${repo}/issues/${issue.number}/comments`);
      comments.forEach((c, idx) => {
        const ckey = ctx.key(`${issue.number}:${c.id}`);
        if (ctx.store.message(ckey)) return;
        const cm = message(ctx, {
          key: ckey, n: issue.number, sub: idx + 1, commentId: c.id, ...(pr ? { pr: true } : {}),
          author: c.user?.login || "unknown",
          date: c.created_at, updatedAt: c.updated_at,
          url: c.html_url, rawUrl: c.url,
          title: issue.title, state: issue.state,
          text: c.body || "",
          images: markdownImages(c.body, "gh"),
          replyTo: issue.number, replyToKey: key,
        });
        if (cm.triaged !== true) cm.triaged = false;
        ctx.store.putMessage(cm);
        fresh++;
      });
    }
  }
  state.lastSyncedAt = started;
  state.url = `${trimBase(source.webBase || "https://github.com")}/${repo}/issues`;
  ctx.store.saveMessages();
  return fresh;
}

export const github = {
  label: "GitHub issues",
  help: "Issues of a GitHub repository and their comments; optionally only some labels, and pull requests too.",
  fields: ["repo"],
  // Optional settings: only issues with one of these labels; pull requests too; GitHub Enterprise's API and site.
  options: ["labels", "pullRequests", "apiBase", "webBase"],
  example: "https://github.com/owner/repo",
  fingerprint: (s) => `github|${apiOf(s)}|${String(s.repo).toLowerCase()}`,
  validate(s) { if (!/^[\w.-]+\/[\w.-]+$/.test(s.repo || "")) return 'needs the repository as "owner/name" (repo)'; },
  fromUrl(url) {
    const m = String(url).trim().match(/^(?:https?:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/(?:issues|pulls)\/?.*)?\/?$/);
    return m ? { repo: m[1] } : null;
  },
  async check(s) {
    try {
      const r = await get(`${apiOf(s)}/repos/${s.repo}`, { headers: headers(), tries: 2 });
      return { name: r.full_name, url: `${r.html_url}/issues`, repoUrl: r.html_url, about: r.description || "", info: `${r.open_issues_count} open issues and pull requests${r.private ? " · private" : ""}${r.has_issues === false ? " · issues are turned off" : ""}` };
    } catch (e) {
      if (e.status === 404) throw new Error(`GitHub can't find ${s.repo}.${config.github.token ? "" : " A private repo needs a token (github.token in config.json or GITHUB_TOKEN)."}`);
      throw e;
    }
  },
  describe: (s, st = {}) => ({ name: s.repo, url: st.url || `${trimBase(s.webBase || "https://github.com")}/${s.repo}/issues`,
    syncedAt: st.lastSyncedAt || null }),
  // Hosts whose images need the token to download (private repos' attachments).
  authHosts: () => ["github.com", "githubusercontent.com"],
  authHeaders: () => (config.github.token ? { Authorization: `Bearer ${config.github.token}` } : {}),
  fetch: fetchGithub,
};
