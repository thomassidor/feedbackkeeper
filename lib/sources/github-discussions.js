// GitHub Discussions with their comments and replies, through GitHub's GraphQL API. Unlike issues, this API
// needs a token even for public repos (github.token or GITHUB_TOKEN; read access is enough).
import { config } from "../config.js";
import { get } from "../http.js";
import { markdownImages, message, sinceOf, trimBase } from "./common.js";
import { github, wanted } from "./github.js";

// GitHub Enterprise's REST API is at https://host/api/v3 and GraphQL at https://host/api/graphql.
const graphqlOf = (s) => { const api = trimBase(s.apiBase || "https://api.github.com"); return /\/v3$/.test(api) ? api.replace(/\/v3$/, "/graphql") : `${api}/graphql`; };
const webOf = (s) => trimBase(s.webBase || "https://github.com");

async function gql(s, query, variables) {
  if (!config.github.token) throw new Error("GitHub Discussions need a token, even for public repos: github.token in config.json or GITHUB_TOKEN (read access is enough).");
  let r;
  try {
    r = await get(graphqlOf(s), { body: { query, variables }, headers: { Authorization: `Bearer ${config.github.token}` }, gap: 150 });
  } catch (e) {
    if (e.status === 401) throw new Error("GitHub refused the token (github.token or GITHUB_TOKEN). Is it still valid?");
    throw e;
  }
  if (r.errors?.length) {
    throw Object.assign(new Error(`GitHub: ${r.errors.map((x) => x.message).join("; ")}`), r.errors.some((x) => x.type === "NOT_FOUND") ? { status: 404 } : {});
  }
  return r.data;
}

const COMMENT = "databaseId body url createdAt isAnswer author { login } replies(first: 50) { nodes { databaseId body url createdAt author { login } } }";
const LIST = `query($owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) {
  discussions(first: 25, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) { pageInfo { hasNextPage endCursor }
    nodes { number title body url createdAt updatedAt closed author { login } category { name }
      comments(first: 50) { pageInfo { hasNextPage endCursor } nodes { ${COMMENT} } } } } } }`;
const MORE = `query($owner: String!, $name: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $name) {
  discussion(number: $number) { comments(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${COMMENT} } } } } }`;

async function fetchDiscussions(ctx) {
  const { source, state } = ctx;
  const [owner, name] = source.repo.split("/");
  const since = sinceOf(state.lastSyncedAt, source.since);
  const started = new Date().toISOString();
  ctx.log(`reading discussions in ${source.repo}${since ? " updated since " + since.slice(0, 16).replace("T", " ") : ""}…`);

  const put = (fields) => {
    if (ctx.store.message(fields.key)) return 0;
    const m = message(ctx, fields);
    if (m.triaged !== true) m.triaged = false;
    ctx.store.putMessage(m);
    return 1;
  };
  let fresh = 0, checked = 0, after = null, done = false;
  while (!done) {
    let page;
    try { page = (await gql(source, LIST, { owner, name, after })).repository?.discussions; }
    catch (e) {
      if (e.status === 404) throw new Error(`GitHub can't find ${source.repo}, or its discussions. A private repo needs a token that can read it.`);
      throw e;
    }
    if (!page) throw new Error(`GitHub can't find ${source.repo}.`);
    for (const d of page.nodes) {
      // Newest changes first: stop at the first discussion that hasn't changed since the last sync.
      if (since && d.updatedAt < since) { done = true; break; }
      if (!wanted(source.categories, [d.category?.name || ""])) continue;
      checked++;
      const key = ctx.key(d.number), origin = `GitHub discussion #${d.number}`;
      const base = { n: d.number, title: d.title, state: d.closed ? "closed" : "open", labels: [d.category?.name].filter(Boolean), discussion: true, origin, rawUrl: "" };
      fresh += put({ ...base, key, sub: 0, author: d.author?.login || "ghost", date: d.createdAt, updatedAt: d.updatedAt, url: d.url,
        text: `${d.title}\n\n${d.body || ""}`.trim(), images: markdownImages(d.body, "gh"), ref: `GH discussion #${d.number}` });
      let comments = d.comments.nodes, info = d.comments.pageInfo, sub = 0;
      for (;;) {
        for (const c of comments) {
          const ckey = ctx.key(`${d.number}:${c.databaseId}`);
          fresh += put({ ...base, key: ckey, sub: ++sub, commentId: c.databaseId, author: c.author?.login || "ghost", date: c.createdAt, url: c.url,
            text: `${c.isAnswer ? "(Marked as the answer.)\n\n" : ""}${c.body || ""}`, images: markdownImages(c.body, "gh"),
            replyTo: d.number, replyToKey: key, ref: `GH discussion #${d.number} · ${c.isAnswer ? "answer" : "comment"}` });
          for (const r of c.replies?.nodes || []) {
            fresh += put({ ...base, key: ctx.key(`${d.number}:${r.databaseId}`), sub: ++sub, commentId: r.databaseId, author: r.author?.login || "ghost",
              date: r.createdAt, url: r.url, text: r.body || "", images: markdownImages(r.body, "gh"),
              replyTo: d.number, replyToKey: ckey, ref: `GH discussion #${d.number} · reply` });
          }
        }
        if (!info.hasNextPage) break;
        const more = (await gql(source, MORE, { owner, name, number: d.number, after: info.endCursor })).repository.discussion.comments;
        comments = more.nodes; info = more.pageInfo;
      }
    }
    if (!page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  ctx.log(`${checked} discussion(s) checked.`);
  state.lastSyncedAt = started;
  state.url = `${webOf(source)}/${source.repo}/discussions`;
  ctx.store.saveMessages();
  return fresh;
}

export const githubDiscussions = {
  label: "GitHub Discussions",
  help: "Discussions in a GitHub repository, with their comments and replies; optionally only some categories. Needs a GitHub token, even for public repos.",
  fields: ["repo"],
  // Optional settings: only discussions in one of these categories ("Ideas", "Q&A"); GitHub Enterprise's API and site.
  options: ["categories", "apiBase", "webBase"],
  example: "https://github.com/owner/repo/discussions",
  fingerprint: (s) => `github-discussions|${graphqlOf(s)}|${String(s.repo).toLowerCase()}`,
  validate: github.validate,
  fromUrl(url) {
    const m = String(url).trim().match(/^(?:https?:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)\/discussions(?:[/?#].*)?$/);
    return m ? { repo: m[1] } : null;
  },
  async check(s) {
    const [owner, name] = s.repo.split("/");
    let r;
    try {
      r = (await gql(s, "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { nameWithOwner url isPrivate hasDiscussionsEnabled discussions { totalCount } } }", { owner, name })).repository;
    } catch (e) {
      if (e.status === 404) throw new Error(`GitHub can't find ${s.repo}.`);
      throw e;
    }
    if (!r) throw new Error(`GitHub can't find ${s.repo}.`);
    return { name: `${r.nameWithOwner} discussions`, url: `${r.url}/discussions`,
      info: r.hasDiscussionsEnabled ? `${r.discussions.totalCount} discussions${r.isPrivate ? " · private" : ""}` : "Discussions are turned off for this repo" };
  },
  describe: (s, st = {}) => ({ name: `${s.repo} discussions`, url: st.url || `${webOf(s)}/${s.repo}/discussions`, syncedAt: st.lastSyncedAt || null }),
  authHosts: github.authHosts,
  authHeaders: github.authHeaders,
  fetch: fetchDiscussions,
};
