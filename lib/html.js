// Minimal HTML helpers for Discourse "cooked" post HTML. No dependencies.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decode(s) {
  return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`, "i"));
  return m ? decode(m[1]) : "";
}

// Replace each <aside class="quote" ...>...</aside> with a marker. Handles nesting by
// repeatedly replacing innermost quotes.
function replaceQuotes(html, fn) {
  const re = /<aside class="quote[^"]*"([^>]*)>((?:(?!<aside class="quote)[\s\S])*?)<\/aside>/i;
  let guard = 0;
  while (re.test(html) && guard++ < 50) {
    html = html.replace(re, (_, attrs, inner) => fn(attrs, inner));
  }
  return html;
}

// Images that belong to the post itself (not to quoted posts, not emoji or link previews).
export function postImages(cooked) {
  const own = replaceQuotes(cooked, () => "");
  const out = [];
  const seen = new Set();
  for (const m of own.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const sha = attr(tag, "data-base62-sha1");
    if (!sha || seen.has(sha)) continue;
    seen.add(sha);
    const src = attr(tag, "src");
    const ext = (src.match(/\.(png|jpe?g|gif|webp|heic|svg)(\?|$)/i) || [])[1] || "png";
    out.push({ code: `${sha}.${ext.toLowerCase()}`, alt: attr(tag, "alt"), w: Number(attr(tag, "width")) || null, h: Number(attr(tag, "height")) || null });
  }
  return out;
}

// Readable plain text with quotes kept as "> " blocks.
export function toText(cooked) {
  let h = cooked;
  h = h.replace(/<div class="meta">[\s\S]*?<\/div>/gi, "");          // lightbox filename/size
  h = h.replace(/<div class="quote-controls">[\s\S]*?<\/div>/gi, "");
  h = replaceQuotes(h, (attrs, inner) => {
    const user = attr(" " + attrs, "data-username");
    const post = attr(" " + attrs, "data-post");
    const body = inner.replace(/<div class="title">[\s\S]*?<\/div>/i, "");
    const text = toText(body).split("\n").map((l) => "> " + l).join("\n");
    return `\n\n> [${user || "someone"}${post ? " #" + post : ""}]\n${text}\n\n`;
  });
  h = h.replace(/<img\b[^>]*class="emoji[^"]*"[^>]*>/gi, (t) => attr(t, "alt") || "");
  h = h.replace(/<img\b[^>]*>/gi, (t) => {
    const alt = attr(t, "alt");
    return attr(t, "data-base62-sha1") ? `[image: ${alt || "image"}]` : "";
  });
  h = h.replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const label = inner.replace(/<[^>]+>/g, "").trim();
    const url = decode(href);
    if (!label) return "";
    if (label === url || /^https?:/.test(label)) return label;
    return url.startsWith("/") ? label : `${label} (${url})`;
  });
  h = h.replace(/<br\s*\/?>/gi, "\n");
  h = h.replace(/<li[^>]*>/gi, "\n- ");
  h = h.replace(/<\/(p|div|h\d|li|ul|ol|blockquote|pre|tr)>/gi, "\n");
  h = h.replace(/<(p|div|h\d|ul|ol|blockquote|pre|tr)[^>]*>/gi, "\n");
  h = h.replace(/<code>([\s\S]*?)<\/code>/gi, "`$1`");
  h = h.replace(/<[^>]+>/g, "");
  h = decode(h);
  return h.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
