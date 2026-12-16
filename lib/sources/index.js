// The kinds of source a project can read feedback from. Each type knows how to fetch its messages, how to
// check its settings, how to read its settings from a pasted URL, and what makes two sources the same one
// (the fingerprint: when it changes, the source's saved progress starts over).
import { discourseCategory, discourseTag, discourseTopic } from "./discourse.js";
import { github } from "./github.js";
import { gitlab } from "./gitlab.js";

export const SOURCE_TYPES = {
  "discourse-topic": discourseTopic,
  "discourse-category": discourseCategory,
  "discourse-tag": discourseTag,
  github,
  gitlab,
};

// A pasted URL as source settings, trying the types in an order where the more specific patterns win.
export function sourceFromUrl(url) {
  for (const type of ["github", "discourse-topic", "discourse-category", "discourse-tag", "gitlab"]) {
    const fields = SOURCE_TYPES[type].fromUrl(url);
    if (fields) return { type, ...fields };
  }
  return null;
}

export { context, KIND_LABEL, kindOf } from "./common.js";
