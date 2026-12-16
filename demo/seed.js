// The demo's made-up world: one developer (Mira) with three apps, the feedback people left on a forum, on
// GitHub and on GitLab, and how Claude would triage each message. Every name, address and post is invented;
// the addresses are on example.com, which can't belong to anyone. Used by scripts/demo.js and demo/claude.js.
//
// A message's `t` says what the demo's stand-in for Claude does with it:
//   { create: {...ticket} , gist }   files it as a new ticket
//   { follow: true, gist, status?, statusReason?, threadStatus? }   adds it to the ticket it replies to
//   { skip: "reason" }   leaves it out (thanks, chatter)
// `after` on a create sets what triage doesn't: a release, your notes, the queue, a status you've fixed.

export const PROJECTS = [
  {
    id: "tidewatch", name: "Tidewatch", prefix: "tw",
    repoUrl: "https://github.example.com/mira-builds/tidewatch", repoPath: "",
    about: "a phone app (iOS and Android) with tide times, wave heights and surf forecasts for saved beaches, a tide chart and alarms",
    tags: "the part of the app (e.g. \"Tide chart\", \"Map\", \"Alarms\", \"Widget\", \"Forecast\", \"Settings\")",
    tagLabel: "areas",
    sources: [
      { id: "forum", type: "discourse-topic", base: "https://forum.example.com", topicId: 4182, developer: "mira" },
      { id: "github", type: "github", repo: "mira-builds/tidewatch", apiBase: "https://api.github.example.com", webBase: "https://github.example.com", developer: "mira-builds" },
    ],
  },
  {
    id: "pocketplan", name: "Pocketplan", prefix: "pp",
    repoUrl: "https://gitlab.example.com/mira/pocketplan", repoPath: "",
    about: "a meal planner web app: recipes, a weekly plan and a shopping list made from it",
    tags: "the part of the app (e.g. \"Recipes\", \"Week plan\", \"Shopping list\", \"Sharing\")",
    tagLabel: "areas",
    sources: [
      { id: "gitlab", type: "gitlab", base: "https://gitlab.example.com", project: "mira/pocketplan", developer: "mira" },
      { id: "github", type: "github", repo: "mira-builds/pocketplan", apiBase: "https://api.github.example.com", webBase: "https://github.example.com", developer: "mira-builds" },
    ],
  },
  {
    id: "shelfie", name: "Shelfie", prefix: "sh",
    repoUrl: "https://github.example.com/mira-builds/shelfie", repoPath: "",
    about: "a home library app: scan a book's barcode, sort it onto shelves, and keep track of lent books",
    tags: "the part of the app (e.g. \"Scanner\", \"Shelves\", \"Lending\", \"Search\")",
    tagLabel: "areas",
    sources: [
      { id: "forum", type: "discourse-category", base: "https://forum.example.com", category: 31, developer: "mira" },
    ],
  },
];

// Every message, in the order it was written. `d` is days ago, so the demo always looks recent.
export const HISTORY = [
  // ---------- Tidewatch: the forum topic ----------
  { p: "tidewatch", s: "forum", n: 12, author: "kelpfan", d: 58,
    text: "Love the app! One thing though: since the clocks went back on Sunday, every tide time is an hour late. High tide at my beach was 07:40 this morning and Tidewatch said 08:40.",
    t: { gist: "All tide times are an hour late since the clocks went back.", create: {
      type: "bug", area: "Tide times", tags: ["Tide chart"], title: "Tide times are an hour off after the clocks change", status: "open",
      summary: "After the switch from summer to winter time, every tide time is shown an hour late (07:40 shown as 08:40).",
      threadStatus: "Reported by one user; not answered yet.",
      task: "Find where tide times are converted to local time and make the conversion use the time zone rules for each date, not today's offset. Add a test across a daylight-saving change.",
      criteria: ["Tide times on the day after a clock change match the tide table", "A test covers both clock changes"],
    }, after: { release: "2.3.0" } } },
  { p: "tidewatch", s: "forum", n: 13, author: "mira", d: 57, replyTo: 12,
    text: "Thanks, confirmed! The offset is worked out once when the forecast is downloaded. Fixing it for the next version.",
    t: { follow: true, gist: "Confirmed: the offset is computed once at download; fix planned.", status: "planned", threadStatus: "The developer confirmed the cause and promised a fix in the next version." } },
  { p: "tidewatch", s: "forum", n: 15, author: "surfdad", d: 50,
    text: "Feature wish: a home screen widget with the next high and low tide for my favourite beach. I open the app ten times a day just for that.",
    t: { gist: "Wants a home screen widget with the next high and low tide.", create: {
      type: "feature", area: "Widget", tags: ["Widget"], title: "Home screen widget with the next high and low tide", status: "open",
      summary: "A home screen widget showing the next high and low tide for one saved beach, so people don't have to open the app to check.",
      threadStatus: "Asked by one user.",
      task: "Add a small home screen widget (iOS WidgetKit, Android Glance) that shows the next high and low tide for a beach chosen when the widget is added, refreshed from the cached forecast.",
      criteria: ["The widget can be added on iOS and Android", "It shows the next high and low tide with times", "Tapping it opens that beach"],
    }, after: { release: "2.4.0", queued: true, notes: "Small size only for now. Reuse the forecast cache; the widget must not download anything itself." } } },
  { p: "tidewatch", s: "forum", n: 18, author: "lena_k", d: 47, replyTo: 15,
    text: "+1 für das Widget! Am liebsten auch mit der Wassertemperatur.",
    t: { follow: true, gist: "+1 for the widget, ideally with the water temperature too (in German)." } },
  { p: "tidewatch", s: "forum", n: 19, author: "mira", d: 46, replyTo: 15,
    text: "Two votes is enough for me: the widget goes into 2.4. Water temperature maybe in a bigger size later.",
    t: { follow: true, gist: "Planned for 2.4; water temperature maybe later in a larger size.", status: "planned", threadStatus: "The developer planned the widget for 2.4; water temperature is a maybe for a larger widget." } },
  { p: "tidewatch", s: "forum", n: 20, author: "mira", d: 30, replyTo: 12,
    text: "2.3.0 is out with the clock change fix. Thanks for reporting, kelpfan!",
    t: { follow: true, gist: "Fixed in 2.3.0.", status: "done", threadStatus: "Fixed and released in 2.3.0." } },
  { p: "tidewatch", s: "forum", n: 21, author: "kelpfan", d: 29, replyTo: 20,
    text: "Works perfectly now, thank you!",
    t: { skip: "Thanks; nothing new." } },
  { p: "tidewatch", s: "forum", n: 23, author: "wavewatcher", d: 26,
    text: "Could Tidewatch send me a notification when the conditions at my spot match what I like? Say waves between 1 and 2 metres, offshore wind, and a rising tide in daylight.",
    t: { gist: "Wants a notification when waves, wind and tide match their preferences.", create: {
      type: "feature", area: "Alarms", tags: ["Alarms", "Forecast"], title: "Notify me when conditions at my spot match what I like", status: "open",
      summary: "A condition alert per saved spot: wave height range, wind direction and tide state, only in daylight.",
      threadStatus: "Asked by one user; no answer yet.",
      task: "Add condition alerts to a saved spot: ranges for wave height, a wind direction and a tide phase, checked against each forecast refresh, with at most one notification per window.",
      criteria: ["An alert can be set per spot with wave, wind and tide conditions", "A matching window in daylight sends one notification", "No notification at night"],
    }, after: { release: "2.4.0" } } },
  { p: "tidewatch", s: "forum", n: 27, author: "kelpfan", d: 22,
    text: "Small thing: the tide chart always starts at the current time, so in the evening I can hardly see tomorrow morning. Could it start at midnight instead?",
    t: { gist: "Tide chart starts at 'now'; asks for it to start at midnight.", create: {
      type: "change", area: "Tide chart", tags: ["Tide chart"], title: "Let the tide chart start at midnight instead of now", status: "open",
      summary: "The tide chart starts at the current time, which hides the next morning in the evening. Starting at midnight, or letting people choose, would help.",
      threadStatus: "Asked by one user.",
      task: "Add a setting for the tide chart's start (now or midnight); keep now as the default.",
      criteria: ["A setting chooses where the chart starts", "Midnight shows the whole day with a marker at the current time"],
    }, after: { handedOff: 3 } } },
  { p: "tidewatch", s: "forum", n: 28, author: "mira", d: 21, replyTo: 27,
    text: "Starting at 'now' was on purpose, but I see the point in the evening. I'll make it a setting.",
    t: { follow: true, gist: "Will make the chart's start a setting.", status: "planned", threadStatus: "The developer agreed to make it a setting." } },
  { p: "tidewatch", s: "forum", n: 30, author: "lakeside_ole", d: 18,
    text: "I added a spot on a big lake and the water temperature says 17 °C. The lake is frozen at the edges right now.",
    t: { gist: "Water temperature for a lake spot is far too warm (17 °C on a partly frozen lake).", create: {
      type: "bug", area: "Forecast", tags: ["Forecast"], title: "Wrong water temperature for spots on lakes", status: "open",
      summary: "Spots on lakes show sea temperatures from the nearest coast, which can be far off (17 °C on a frozen lake).",
      threadStatus: "Reported by one user.",
      task: "", criteria: [],
    } } },
  { p: "tidewatch", s: "forum", n: 31, author: "mira", d: 17, replyTo: 30,
    text: "The forecast provider only has sea temperatures, so for lakes it uses the nearest coast. I've asked them about lake data. Until then I'll hide the temperature for inland spots.",
    t: { follow: true, gist: "The provider only has sea temperatures; asked them about lakes.", status: "upstream", threadStatus: "Waiting for the forecast provider to offer lake temperatures; the developer may hide the value for inland spots meanwhile." } },
  { p: "tidewatch", s: "forum", n: 33, author: "surfdad", d: 12,
    text: "An Apple Watch complication would be amazing too.",
    t: { gist: "Asks for an Apple Watch complication.", create: {
      type: "feature", area: "Watch", tags: ["Widget"], title: "Apple Watch complication", status: "open",
      summary: "Show the next tide as an Apple Watch complication.", threadStatus: "Asked by one user.", task: "", criteria: [],
    } } },
  { p: "tidewatch", s: "forum", n: 34, author: "mira", d: 11, replyTo: 33,
    text: "Not this year, sorry: I don't have a watch to test on, and the phone widget comes first.",
    t: { follow: true, gist: "Not this year: no watch to test on, widget first.", status: "wont_do", threadStatus: "Declined for now by the developer." } },

  // ---------- Tidewatch: GitHub issues ----------
  { p: "tidewatch", s: "github", n: 41, author: "boardbro", d: 40, title: "Wave height in feet",
    text: "Wave height in feet\n\nI'm in the US and think in feet. Could the forecast show wave heights in feet, or both?",
    t: { gist: "Wants wave heights in feet.", create: {
      type: "change", area: "Units", tags: ["Forecast", "Settings"], title: "Show wave height in feet as well as metres", status: "open",
      summary: "Add feet as a unit for wave heights, chosen in settings.", threadStatus: "Asked in a GitHub issue.",
      task: "Add a units setting for wave height (metres, feet) and use it everywhere heights are shown.",
      criteria: ["Wave heights can be shown in feet", "The choice is kept between launches"],
    }, after: { release: "2.3.0" } } },
  { p: "tidewatch", s: "github", n: 41, sub: 1, cid: 9101, author: "mira-builds", d: 39,
    text: "Good idea. I'll add a units setting for wave heights.",
    t: { follow: true, gist: "Will add a units setting.", status: "planned" } },
  { p: "tidewatch", s: "github", n: 41, sub: 2, cid: 9188, author: "mira-builds", d: 30,
    text: "Shipped in 2.3.0: Settings → Units → Wave height.",
    t: { follow: true, gist: "Shipped in 2.3.0.", status: "done", threadStatus: "Released in 2.3.0." } },
  { p: "tidewatch", s: "github", n: 44, author: "pixelpaddle", d: 9, title: "Map goes blank after rotating the phone (Android 15)",
    text: "Map goes blank after rotating the phone (Android 15)\n\nOpen the map, rotate to landscape, rotate back: the map is grey with only the spot pins. Pixel 8, Android 15, Tidewatch 2.3.0.",
    t: { gist: "Map turns grey after rotating twice on Android 15.", create: {
      type: "bug", area: "Map", tags: ["Map"], title: "Map goes blank after rotating the phone on Android 15", status: "open",
      summary: "On Android 15, rotating to landscape and back leaves the map grey with only the pins.",
      threadStatus: "Reported on GitHub with steps; confirmed by a second user.",
      task: "Reproduce on an Android 15 emulator; check that the map view's lifecycle is restored on configuration changes instead of re-creating the tile layer without a size.",
      criteria: ["Rotating twice keeps the map tiles", "Works on Android 13–15"],
    }, after: { locked: true } } },
  { p: "tidewatch", s: "github", n: 44, sub: 1, cid: 9240, author: "jt-ocean", d: 8,
    text: "Same here on a Pixel 9.",
    t: { follow: true, gist: "Same on a Pixel 9." } },
  { p: "tidewatch", s: "github", n: 47, author: "sandy-shore", d: 35, title: "Crash when a saved spot was deleted on my tablet",
    text: "Crash when a saved spot was deleted on my tablet\n\nI deleted a spot on my tablet; my phone crashes on start since then, until I reinstall.",
    t: { gist: "Crash on start after a spot was deleted on another device.", create: {
      type: "bug", area: "Sync", tags: ["Settings"], title: "Crash on start when a saved spot was deleted on another device", status: "open",
      summary: "After deleting a saved spot on one device, the app crashes at start on another device until reinstalled.",
      threadStatus: "Reported on GitHub.",
      task: "Make the spot list tolerate synced deletions: drop references to missing spots when loading.",
      criteria: ["Deleting a spot on one device never crashes another"],
    }, after: { release: "2.3.0" } } },
  { p: "tidewatch", s: "github", n: 47, sub: 1, cid: 9150, author: "mira-builds", d: 31,
    text: "Fixed in 2.3.0, thanks for the clear report.",
    t: { follow: true, gist: "Fixed in 2.3.0.", status: "done", threadStatus: "Fixed in 2.3.0." } },

  // ---------- Pocketplan: GitLab and GitHub ----------
  { p: "pocketplan", s: "gitlab", n: 8, author: "cookingcarl", d: 20, title: "Shopping list has duplicates after editing a recipe",
    text: "Shopping list has duplicates after editing a recipe\n\nIf I edit a recipe that's in this week's plan, its ingredients appear twice on the shopping list.",
    t: { gist: "Editing a planned recipe doubles its ingredients on the shopping list.", create: {
      type: "bug", area: "Shopping list", tags: ["Shopping list", "Recipes"], title: "Shopping list duplicates items after editing a recipe", status: "open",
      summary: "Editing a recipe that is in the week plan adds its ingredients to the shopping list a second time.",
      threadStatus: "Reported on GitLab; a second user sees it too.",
      task: "Rebuild the shopping list's entries for a recipe when it's edited, instead of appending; add a test that edits a planned recipe.",
      criteria: ["Editing a planned recipe leaves one entry per ingredient", "Ticked items stay ticked"],
    } } },
  { p: "pocketplan", s: "gitlab", n: 8, sub: 1, cid: 3301, author: "ana.r", d: 19,
    text: "Same for me, and the ticked items come back unticked.",
    t: { follow: true, gist: "Same, and ticked items come back unticked." } },
  { p: "pocketplan", s: "gitlab", n: 11, author: "ana.r", d: 15, title: "Import a recipe from a link",
    text: "Import a recipe from a link\n\nMost of my recipes are on cooking websites. Pasting a link and getting the ingredients and steps would save me so much typing.",
    t: { gist: "Wants to import recipes from a web page link.", create: {
      type: "feature", area: "Recipes", tags: ["Recipes"], title: "Import recipes from a web page link", status: "open",
      summary: "Paste a link to a recipe page and get its title, ingredients and steps.",
      threadStatus: "Asked on GitLab; the developer is looking at schema.org Recipe data.",
      task: "Read schema.org Recipe JSON-LD from the linked page on the server and fill a new recipe from it; show what was found before saving.",
      criteria: ["A link to a page with Recipe data fills a new recipe", "A page without it says so"],
    } } },
  { p: "pocketplan", s: "gitlab", n: 11, sub: 1, cid: 3320, author: "mira", d: 14,
    text: "Most recipe sites have schema.org Recipe data, so this is doable. On the list.",
    t: { follow: true, gist: "Doable with schema.org Recipe data; on the list.", status: "planned" } },
  { p: "pocketplan", s: "github", n: 5, author: "hannah-b", d: 44, title: "Week should start on Monday",
    text: "Week should start on Monday\n\nThe plan starts on Sunday. Here (and in most of Europe) the week starts on Monday.",
    t: { gist: "Wants the week plan to start on Monday.", create: {
      type: "change", area: "Week plan", tags: ["Week plan"], title: "Let the week start on Monday", status: "open",
      summary: "Choose the first day of the week plan; default from the browser's locale.",
      threadStatus: "Asked on GitHub.", task: "Add a first-day-of-week setting, defaulting from the locale.",
      criteria: ["The plan can start on Monday", "The default follows the browser's locale"],
    }, after: { release: "1.8.0" } } },
  { p: "pocketplan", s: "github", n: 5, sub: 1, cid: 7710, author: "mira-builds", d: 37,
    text: "Done in 1.8.0: it follows your browser's locale, and you can change it in settings.",
    t: { follow: true, gist: "Done in 1.8.0.", status: "done", threadStatus: "Released in 1.8.0." } },
  { p: "pocketplan", s: "github", n: 9, author: "teo-dev", d: 6, title: "Servings slider resets to 2",
    text: "Servings slider resets to 2\n\nI set servings to 5 for a recipe, switch to another recipe and back: it's 2 again.",
    t: { gist: "Servings go back to 2 when switching recipes.", create: {
      type: "bug", area: "Recipes", tags: ["Recipes"], title: "Servings slider resets to 2 when switching recipes", status: "open",
      summary: "The servings chosen for a recipe aren't kept when switching to another recipe and back.",
      threadStatus: "Reported on GitHub.", task: "Keep servings per recipe in the plan entry, not in the recipe view's state.",
      criteria: ["Servings stay as set after switching recipes"],
    } } },
  { p: "pocketplan", s: "gitlab", n: 14, author: "familyof5", d: 4, title: "Share the plan with my household",
    text: "Share the plan with my household\n\nMy partner and I both plan meals. Could we share one plan and one shopping list?",
    t: { gist: "Wants one shared plan and shopping list for a household.", create: {
      type: "feature", area: "Sharing", tags: ["Sharing", "Shopping list"], title: "Share a meal plan and shopping list with my household", status: "open",
      summary: "Several people editing the same week plan and shopping list.", threadStatus: "Asked on GitLab.", task: "", criteria: [],
    } } },

  // ---------- Shelfie: a forum category, and something pasted ----------
  { p: "shelfie", s: "forum", topic: 5120, n: 1, author: "bookworm42", d: 16, title: "Scanner can't read old ISBNs",
    text: "The barcode scanner works for new books but not for anything from before about 1975. Those have a 10-digit ISBN printed but no barcode.",
    t: { gist: "Old books have a printed 10-digit ISBN but no barcode, so they can't be scanned.", create: {
      type: "change", area: "Scanner", tags: ["Scanner"], title: "Add books by their printed ISBN when there's no barcode", status: "open",
      summary: "Books from before about 1975 have no barcode, only a printed 10-digit ISBN. Reading the printed number (or typing it) would cover them.",
      threadStatus: "Asked in the Shelfie category.",
      task: "Offer 'type the ISBN' in the scanner, accepting ISBN-10 with its check digit; consider reading the printed number with on-device text recognition.",
      criteria: ["A 10-digit ISBN can be typed and finds the book", "A wrong check digit is caught"],
    } } },
  { p: "shelfie", s: "forum", topic: 5133, n: 1, author: "readinghour", d: 10, title: "Who has my book?",
    text: "I lend books to friends and forget who has them. Could I mark a book as lent, to whom, and since when?",
    t: { gist: "Wants to mark books as lent out, to whom and since when.", create: {
      type: "feature", area: "Lending", tags: ["Lending"], title: "Mark books as lent out, to whom and since when", status: "open",
      summary: "Keep track of lent books: who has a book and since when, with a list of everything that's out.",
      threadStatus: "Asked in the Shelfie category; another user wants reminders too.",
      task: "Add a 'lent to' field with a date on a book and a Lent out list.",
      criteria: ["A book can be marked as lent to a name", "A list shows every lent book with the date"],
    } } },
  { p: "shelfie", s: "forum", topic: 5133, n: 2, author: "papertiger", d: 9, replyTo: 1,
    text: "Yes please, and a gentle reminder after a month would be lovely.",
    t: { follow: true, gist: "+1, with a reminder after a month." } },
  { p: "shelfie", s: "pasted", author: "Email from Grete", d: 3,
    text: "Hello! I sorted my shelves by author, but it sorts by first name, so Virginia Woolf ends up under V. Could it use the surname?",
    t: { gist: "Author sort uses first names; asks for surnames.", create: {
      type: "change", area: "Shelves", tags: ["Shelves"], title: "Sort shelves by author surname, not first name", status: "open",
      summary: "Sorting by author uses the first name (Virginia Woolf under V). It should sort by surname.",
      threadStatus: "Sent by email.", task: "Sort authors by a sort name (surname first), taken from the book data when present, else the last word of the name.",
      criteria: ["Virginia Woolf sorts under W"],
    } } },
];

// What Sync finds, one group per press: a new bug, a +1, and a reporter confirming a fix (which becomes a
// status suggestion, since that ticket's status was set by hand).
export const INCOMING = [
  [
    { p: "tidewatch", s: "forum", n: 36, author: "nightswell", d: 0,
      text: "The tide alarm doesn't ring when my phone is on silent, even though I allowed Tidewatch to break through Do Not Disturb.",
      t: { gist: "The tide alarm stays silent in silent mode despite the Do Not Disturb exception.", create: {
        type: "bug", area: "Alarms", tags: ["Alarms"], title: "Tide alarm doesn't ring when the phone is on silent", status: "open",
        summary: "Alarms don't sound in silent mode even with Tidewatch allowed through Do Not Disturb.",
        threadStatus: "Reported on the forum.", task: "Use the alarm audio stream (Android) and a time-sensitive notification (iOS) for tide alarms.",
        criteria: ["A tide alarm sounds with the phone on silent when the app is allowed through Do Not Disturb"],
      } } },
    { p: "tidewatch", s: "forum", n: 37, author: "wavewatcher", d: 0, replyTo: 15,
      text: "Another vote for the widget. A medium size with the tide curve would be perfect.",
      t: { follow: true, gist: "+1; asks for a medium size with the tide curve." } },
  ],
  [
    { p: "tidewatch", s: "github", n: 44, sub: 2, cid: 9301, author: "mira-builds", d: 0,
      text: "Could you try the 2.3.1 beta? I keep the map view across rotations now.",
      t: { follow: true, gist: "Asks the reporter to try the 2.3.1 beta with a fix." } },
    { p: "tidewatch", s: "github", n: 44, sub: 3, cid: 9302, author: "pixelpaddle", d: 0,
      text: "Works in the beta! Rotated it twenty times.",
      t: { follow: true, gist: "The beta fixes it.", status: "done", statusReason: "The reporter confirms the 2.3.1 beta fixes the blank map." } },
    { p: "pocketplan", s: "gitlab", n: 17, author: "fit_fran", d: 0, title: "Nutrition per serving",
      text: "Nutrition per serving\n\nCould recipes show calories and protein per serving?",
      t: { gist: "Wants calories and protein per serving.", create: {
        type: "feature", area: "Recipes", tags: ["Recipes"], title: "Show calories and protein per serving", status: "open",
        summary: "Nutrition per serving on recipes, at least calories and protein.", threadStatus: "Asked on GitLab.", task: "", criteria: [],
      } } },
  ],
];
