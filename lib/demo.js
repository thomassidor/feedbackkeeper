// Demo mode (npm run demo, scripts/demo.js): Sync plays back made-up messages instead of fetching, and nothing
// reaches the network. Off unless the demo script turns it on.
export const demo = {
  on: false,
  // Called by a sync instead of fetching the sources: adds the next made-up messages. (log) => Promise
  fetch: null,
};
