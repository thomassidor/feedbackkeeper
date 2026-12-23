// GitLab issues and their comments ("notes"), through GitLab's REST API (v4), on gitlab.com or your own GitLab.
// Public projects work without a token; a token (config.json gitlab.token or GITLAB_TOKEN) reads private ones.
import { config } from "../config.js";
import { get } from "../http.js";
import { markdownImages, message, sinceOf, trimBase } from "./common.js";
import { wanted } from "./github.js";

const baseOf = (s) => trimBase(s.base || "https://gitlab.com");
const headers = () => (config.gitlab.token ? { "PRIVATE-TOKEN": config.gitlab.token } : {});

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

async function fetchGitlab(ctx) {
  const { source, state } = ctx;
  const base = baseOf(source), project = source.project;
  const API = `${base}/api/v4/projects/${encodeURIComponent(project)}`;
  // Uploads in issues are linked relative to the project ("/uploads/<hash>/screenshot.png").
  const resolve = (u) => (u.startsWith("/uploads/") ? `${base}/${project}${u}` : u.startsWith("/") ? base + u : null);
  // Comments skipped for want of a token are read once a token is there: from the start, not since the last sync.
  const since = state.commentsMissing && config.gitlab.token ? sinceOf(source.since) : sinceOf(state.lastSyncedAt, source.since);
  const started = new Date().toISOString();
  ctx.log(`reading issues for ${project}${since ? " updated since " + since.slice(0, 16).replace("T", " ") : ""}…`);
  let issues;
  try {
    issues = await pages(`${API}/issues?scope=all&order_by=updated_at&sort=asc${since ? "&updated_after=" + since : ""}`);
  } catch (e) {
    if (e.status === 401 || e.status === 403) throw new Error("GitLab refused access. A private project needs a token: gitlab.token in config.json or GITLAB_TOKEN.");
    if (e.status === 404) throw new Error(`GitLab can't find ${project} on ${base}. Check the path; a private project needs a token (gitlab.token or GITLAB_TOKEN).`);
    throw e;
  }
  issues = issues.filter((i) => wanted(source.labels, i.labels || []));
  ctx.log(`${issues.length} issue(s) to check.`);

  let fresh = 0, noComments = false;
  for (const issue of issues) {
    const key = ctx.key(issue.iid);
    const existing = ctx.store.message(key);
    const m = message(ctx, {
      key, n: issue.iid, sub: 0,
      author: issue.author?.username || "unknown",
      date: issue.created_at, updatedAt: issue.updated_at,
      url: issue.web_url, rawUrl: `${API}/issues/${issue.iid}`,
      title: issue.title, state: issue.state, labels: issue.labels || [],
      text: `${issue.title}\n\n${issue.description || ""}`.trim(),
      images: markdownImages(issue.description, "gl", resolve),
      votes: issue.upvotes || 0,   // 👍 on the issue, as on GitHub
    });
    if (existing) {
      m.images = existing.images.length ? existing.images : m.images;
      m.triaged = existing.triaged;
      for (const k of ["skipReason", "triageMisses"]) if (existing[k] != null) m[k] = existing[k];
      if (existing.state !== issue.state) {
        const skey = ctx.key(`${issue.iid}:state:${issue.updated_at}`);
        ctx.store.putMessage(message(ctx, {
          key: skey, n: issue.iid, sub: 0, author: source.developer || "GitLab", role: "developer",
          date: issue.closed_at || issue.updated_at, url: issue.web_url, rawUrl: m.rawUrl,
          title: issue.title, state: issue.state, replyTo: issue.iid, replyToKey: key,
          text: `Issue #${issue.iid} "${issue.title}" is now ${issue.state}.`, triaged: false,
        }));
        fresh++;
      }
    } else {
      if (m.triaged !== true) m.triaged = false;
      fresh++;
    }
    ctx.store.putMessage(m);

    if (issue.user_notes_count > 0 && !noComments) {
      // System notes ("changed the label", "closed") are left out; a state change is its own message above.
      let notes;
      try { notes = (await pages(`${API}/issues/${issue.iid}/notes?sort=asc&order_by=created_at`)).filter((n) => !n.system); }
      catch (e) {
        // gitlab.com only shows comments to signed-in users, even on public projects.
        if (e.status !== 401 || config.gitlab.token) throw e;
        noComments = true;
        ctx.log("GitLab only shows comments with a token, so this sync reads the issues without them. Add gitlab.token in config.json or set GITLAB_TOKEN.");
        continue;
      }
      notes.forEach((c, idx) => {
        const ckey = ctx.key(`${issue.iid}:${c.id}`);
        if (ctx.store.message(ckey)) return;
        const cm = message(ctx, {
          key: ckey, n: issue.iid, sub: idx + 1, commentId: c.id,
          author: c.author?.username || "unknown",
          date: c.created_at, updatedAt: c.updated_at,
          url: `${issue.web_url}#note_${c.id}`, rawUrl: `${API}/issues/${issue.iid}/notes/${c.id}`,
          title: issue.title, state: issue.state,
          text: c.body || "",
          images: markdownImages(c.body, "gl", resolve),
          replyTo: issue.iid, replyToKey: key,
        });
        if (cm.triaged !== true) cm.triaged = false;
        ctx.store.putMessage(cm);
        fresh++;
      });
    }
  }
  state.lastSyncedAt = started;
  if (noComments) state.commentsMissing = true; else delete state.commentsMissing;
  state.url = `${base}/${project}/-/issues`;
  ctx.store.saveMessages();
  return fresh;
}

export const gitlab = {
  label: "GitLab issues",
  help: "Issues of a GitLab project and their comments, on gitlab.com or your own GitLab; optionally only some labels.",
  fields: ["project"],
  // Optional settings: your own GitLab's address (gitlab.com otherwise); only issues with one of these labels.
  options: ["base", "labels"],
  example: "https://gitlab.com/group/project",
  fingerprint: (s) => `gitlab|${baseOf(s)}|${String(s.project).toLowerCase()}`,
  validate(s) {
    if (s.base && !/^https?:\/\//.test(s.base)) return "needs a GitLab address (base) like https://gitlab.example.com, or none for gitlab.com";
    if (!/^[\w.-]+(\/[\w.-]+)+$/.test(s.project || "")) return 'needs the project\'s path, like "group/project" (project)';
  },
  // https://gitlab.com/group/sub/project, optionally followed by /-/issues…
  fromUrl(url) {
    let u; try { u = new URL(url); } catch { return null; }
    const path = u.pathname.split("/-/")[0].replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    if (!/^[\w.-]+(\/[\w.-]+)+$/.test(path)) return null;
    return { ...(u.origin !== "https://gitlab.com" ? { base: u.origin } : {}), project: path };
  },
  async check(s) {
    try {
      const r = await get(`${baseOf(s)}/api/v4/projects/${encodeURIComponent(s.project)}`, { headers: headers(), tries: 2 });
      return { name: r.name_with_namespace, url: `${r.web_url}/-/issues`, repoUrl: r.web_url, about: r.description || "", info: `${r.open_issues_count ?? "?"} open issues${r.visibility && r.visibility !== "public" ? ` · ${r.visibility}` : ""}${config.gitlab.token ? "" : " · comments need a token"}` };
    } catch (e) {
      if (e.status === 404 || e.status === 401) throw new Error(`GitLab can't find ${s.project} on ${baseOf(s)}.${config.gitlab.token ? "" : " A private project needs a token (gitlab.token in config.json or GITLAB_TOKEN)."}`);
      throw e;
    }
  },
  describe: (s, st = {}) => ({ name: s.project, url: st.url || `${baseOf(s)}/${s.project}/-/issues`,
    syncedAt: st.lastSyncedAt || null }),
  authHosts: (s) => [new URL(baseOf(s)).host],
  authHeaders: headers,
  fetch: fetchGitlab,
};
