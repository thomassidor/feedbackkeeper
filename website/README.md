# The website

Feedbackkeeper's one-page website. Every guide link goes to the docs on GitHub, so the page is all
there is to keep up to date.

```sh
npm run site                          # http://127.0.0.1:4340, rebuilt on every reload
npm run deploy:website -- --dry-run   # build for the real address and show the deploy command
npm run deploy:website -- --help      # what it takes; any other argument stops it
```

- `index.html` and `site.css` are the site; there is no generator, and the only script is the
  host's page-view counter (`/_tk/script.js`, served from the site's own address; a host without it
  just answers 404). The screenshots,
  marks and fonts stay where the repo keeps them; [build.js](build.js) lists where each comes from.
- The look and words follow [docs/design.md](../docs/design.md); the screenshots are the README's,
  taken from `npm run demo`. It loads nothing from other sites, and has no inline script or style.
- `test/site.test.js` checks that every file it uses is built, every link into the repo points at a
  file that exists, every picture has alt text, and the counter is the only script.
- `npm run deploy:website` builds it for its real address and runs your own deploy command on the
  folder. Both are yours, so they go in `deploy/local.env` (gitignored; `FEEDBACKKEEPER_LOCAL_ENV`
  names another file) or the environment:

  ```sh
  FEEDBACKKEEPER_WEBSITE_URL=https://feedbackkeeper.example.com/
  FEEDBACKKEEPER_WEBSITE_DEPLOY=rsync -a --delete {dir}/ www@example.com:/srv/feedbackkeeper/
  FEEDBACKKEEPER_WEBSITE_AUTHOR_NAME=Your Name          # optional, for the footer
  FEEDBACKKEEPER_WEBSITE_AUTHOR_URL=https://you.example.com/
  ```

  `{dir}` becomes the built folder. Any host that serves static files will do.
