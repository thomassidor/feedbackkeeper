# Design — Feedbackkeeper's look

One identity for the desk, the website and the README. The idea: feedback comes in as one tangled conversation and leaves sorted into three kinds. Plum is the frame; coral is only for what needs you now.

[identity.html](identity.html) is the visual target: the mark, colours, type, components and mock-ups of the desk in both themes. Open it in a browser (Decision 5).

## 1. The mark

A speech bubble with three lines in it, one per kind of ticket: bug, change, new feature. It is drawn on a 48-unit grid: the bubble is 36 × 26 with a 7-unit corner and its tail on the lower left; the lines sit at y 14.5, 20 and 25.5, 3.6 units thick, 21, 14 and 18 long.

| Mark | File (`assets/brand/`) | Use |
|---|---|---|
| <img src="../assets/brand/mark.svg" width="48" alt=""> | `mark.svg` | On white and light grounds; the favicon (`public/favicon.svg` is a copy) |
| <img src="../assets/brand/mark-night.svg" width="48" alt=""> | `mark-night.svg` | On the plum header: a night bubble with a coral edge |
| <img src="../assets/brand/mark-quiet.svg" width="48" alt=""> | `mark-quiet.svg` | Empty states (no projects yet, nothing to show): the lines are grey |
| <img src="../assets/brand/mark-mono.svg" width="48" alt=""> | `mark-mono.svg` | One colour, for places that tint icons; the lines are cut out |

- **The three lines are the three kinds**, always in that order and those colours: bug on top, change in the middle, new feature at the bottom.
- **Clear space:** the bubble's corner radius (7 units) on every side. The wordmark is "Feedbackkeeper" in Instrument Sans 600, sentence case, with the mark on its left at about 1.6 × the cap height.

## 2. Colour

The desk's variables are in `public/style.css`; dark is used when the browser prefers it.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--brand` | `#3D1A3F` | `#2B1230` | The header band |
| `--night` | `#1C0E1F` | `#1C0E1F` | The mark's bubble, toasts |
| `--coral` | `#FF7A5C` | `#FF8A70` | Needs you now: Sync, the "new" dot, the queue count. Only on plum or night in light mode |
| `--bg` | `#F6F3F5` | `#151017` | Page ground |
| `--panel` | `#FFFFFF` | `#1E1721` | Cards, inputs, the queue bar |
| `--sunk` | `#EFE9EE` | `#120D14` | Briefs, code, recessed areas |
| `--line` | `#E2D8DF` | `#33283A` | Borders and rules |
| `--fg` | `#24141F` | `#EFE6EC` | Text |
| `--muted` | `#6B5A66` | `#A797A3` | Labels, hints, secondary lines |
| `--faint` | `#8F7F8A` | `#7F6F7B` | Ids and placeholders only; never the only place something is said |
| `--accent` | `#7A2E7E` | `#FF8A70` | Links, primary buttons, focus, the selected ticket |
| `--bug` | `#B8283F` | `#FF6F83` | Bug tickets |
| `--change` | `#965800` | `#F0B048` | Changes |
| `--feature` | `#0D7566` | `#4FCDB6` | New features |
| `--ok` | `#2E7D3E` | `#6FCB84` | Done, shipped, signed in |

Every text colour meets 4.5:1 on the panel and the page in both themes; the closest is `--ok` on the light page, 4.6:1. `--faint` is 3.7:1 and is kept for text that repeats something said elsewhere. Coral on white is 2.6:1, so in light mode coral is never text on white: it fills a button with night text (8:1), sits on plum (5.8:1), or is a dot. The kind colours each have a `-soft` ground for pills and selects.

**A kind is never colour alone.** Each has a shape, used in chips, the type select and the brief: ◆ bug, ● change, ▲ new feature. The ticket's left edge carries the colour; the word is always next to it somewhere on screen.

## 3. Type

- **Instrument Sans** (400, 500, 600) for everything people read.
- **JetBrains Mono** (400) for what people copy exactly: ticket ids, versions, message keys, paths, briefs.
- Both are SIL OFL 1.1, bundled as latin WOFF2 in `public/fonts/` with their licences (`OFL-*.txt`). The desk loads nothing from other sites (Decision 3).
- Desk sizes: the name 19 · 600 (17 on a phone), a ticket's title 26 · 600, release versions 19 mono, section labels 11 · 600 in capitals with tracking, body 14/21, buttons 13 · 500.

## 4. Desk parts

- **The header band** runs edge to edge in plum, on one row: the night mark and the name (a link to the overview), then the project picker, then a short status ("6 open of 10 · synced 12 min ago"). Tapping the status opens a popover with each source (its kind, its full name as a link, how far it has been read) and the next automatic sync. On the right, the four views (Overview, Tickets, Releases, Settings) as a segmented control, Add feedback outlined and Sync in coral, last. The picker is hidden on the overview, which always covers every project. On a phone it takes three rows: the name and picker, the status with the two buttons, then the views across the width.
- **The overview** is the start page: projects with open tickets first, a card each, then the others in one list under "Nothing open". A card has the project's name (a link to its tickets) and how its sources stand, its counts in one line (open, new this week with the coral dot, needs info, planned), the open tickets by kind as chips with their shapes, the three most asked for as release-page rows, and a footer with the next release, the last shipped and links to Releases and All tickets. A count of zero is left out, never shown as 0. In the list a project is its name and one line: what's new this week, the last shipped, how its sources stand. There are no holes: cards in a row are equally high, and the last rows share out what's left so each is full (7 cards in 3 columns are 3 + 2 + 2). Three columns on a wide window, two on a tablet, one on a phone; what you see from left to right is also the Tab order.
- **The queue bar** sits under the band only while tickets are queued for the coding agent: the count, Open queue in Claude Code or Cursor as the one primary button (Send queue, when there's a task list of your own and the coding agent has no link; else Copy), and the other ways out. It disappears when the queue is empty.
- **The inbox** on the left: kind chips with counts, search, then the filters (folded behind a button on a phone). A ticket row has its kind colour as a 3 px left edge, the title, then a status pill, its tags and the source reference. A new ticket has a coral dot.
- **The open ticket** on the right: kind, status and release as selects, the id in mono, the title, tags, where it came from, your notes for the coding agent, then what users reported, the state in the thread and the suggested task. Its actions stick to the bottom of the pane on a solid ground.
- **Pills** are filled and soft for states that matter (Open, Done, Shipped) and with a hollow dot for ones that are out of your hands (Upstream, Won't do).
- **A new desk** opens on Settings with two numbered cards, the agent and the first project, and one primary button, **Start**. Everything optional is folded away: a project's other fields under "More about the project", the other cards under "Other settings". What isn't ready says what to type, with Copy.
- **Settings** are cards: Projects, Triage, Coding agent, Automatic sync, Tokens, Other devices, This desk. One primary button per card. Delete is outlined in the bug colour, never filled.
- **Toasts** are night in both themes, with a coral dot.
- **On a phone** (860 px and narrower) the band takes three rows: the mark, name and project; the status beside Add feedback and Sync; then the views. The inbox and the open ticket are one column at a time, with "← All tickets" to go back. Nothing is wider than the screen down to 320 px.

## 5. Words

- *Ticket* for what the desk makes; *feedback* or *message* for what people wrote; *source* for where it is read from; *project* for what it is about.
- The three kinds are *Bug*, *Change* and *New feature*, in that order, everywhere.
- Say what is true and what it means for you: "No token: public projects only, and gitlab.com shows issues without their comments."
- A label says what it sets ("Messages per call"); a hint says what it does for you ("Smaller is quicker per call, but makes more calls"), or is left out.
- Sentence case, no exclamation marks. Name the thing in a confirm: "Delete Example? It has no tickets or messages yet."

### Decisions

1. **Coral means "needs you".** Sync, a new ticket and the queue are the only coral things, so the eye lands on them. Links and primary buttons are plum in light mode for the same reason.
2. **The kind colours are fixed, the shapes are the backup.** Red, amber and teal are what people expect for bug, change and feature, and the shapes make them readable without colour.
3. **Fonts are bundled, not loaded from Google.** The desk runs on your own machine, often on a home network, and shouldn't call out to show a page.
4. **Dark follows the browser.** No switch to remember; both themes are tested with each change.
5. **`identity.html` is the target, not a record.** Where the desk differs from it, the desk changes to match, unless a decision here says otherwise. It loads nothing from other sites either.
6. **Screenshots come from the demo.** Pictures in the docs and on the website show the demo's made-up projects and tickets, never someone's real feedback.
