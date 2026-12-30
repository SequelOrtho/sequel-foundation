# Building on the Sequel Foundation

**Developer quick start.** Sequel family applications — for **Sequel Ortho, Fox Valley Orthopedics, or OrthoNebraska** — share one platform layer: this package. It carries each entity's brand theme with dark mode, the shared UI components and UX conventions, the branded PowerPoint/Excel/Word export machinery, and our Claude (AI) integration patterns — extracted from [Project Hub](https://sequelorthoprojects.com) and the [Acquisition Hub](https://sequelorthoplaybook.com), which both run on it in production. Build on it and your tool automatically looks, feels, and exports like the rest of the family.

## Starting a new application (the fast path)

Create your repo from the template — it boots already themed, with working sample exports and the AI pattern wired:

```bash
gh repo create my-new-app --private \
  --template SequelOrtho/sequel-app-template --clone
cd my-new-app && npm install && npm run dev
```

**First question: which entity is this app for?** Sequel Ortho, Fox Valley Orthopedics, or OrthoNebraska — every app serves exactly one. Answer it before anything else, then brand the app in one step:

```bash
node scripts/set-entity.mjs FVO   # SEQ | FVO | ON — sets lib/entity.ts + the favicon
```

That single constant drives the theme (`<html data-entity>`), the header logo, fonts, deck layouts and export colors. Then work through the rest of the short **Template checklist** at the bottom of the template's `CLAUDE.md` — rename the app, pick a theme-storage key, set `ANTHROPIC_API_KEY`, and replace the sample pages/exports with your own.

## Adding the foundation to an existing application

**1. Install** (public repo — no tokens needed anywhere):

```bash
npm i "@sequel/foundation@github:SequelOrtho/sequel-foundation#v0.62.2"
```

```ts
// next.config.ts
transpilePackages: ["@sequel/foundation"],
```

**2. Styles** — in `app/globals.css`:

```css
@import "tailwindcss";
@import "@sequel/foundation/brand/theme.css";
@source "../node_modules/@sequel/foundation";
```

**3. Layout** — decide the app's entity (`SEQ` / `FVO` / `ON`) and put it on `<html data-entity="…">` (omit for Sequel Ortho); render the header logo with `<EntityLogo entity={…}/>` (`@sequel/foundation/brand/EntityLogo`); load Montserrat + Geist Mono with `next/font/local` from `app/fonts.ts` — files from `@fontsource-variable/montserrat` and `geist/font/mono`, never `next/font/google`, which downloads at build time and fails the build on a network blip (DESIGN-CONVENTIONS §1 "Fonts are local" has the file) — plus Open Sans (`@fontsource-variable/open-sans`) as `--font-open-sans` for Fox Valley Orthopedics, whose body face it is, render `themeInitScript(<your key>)` as the first element of `<body>`, and put `<ThemeToggle storageKey={…}/>` in your header. Render the header logo + app title as one `<HomeLink>` (fires the standard "Bringing you back to Home…" toast on the way back). Mount `<NavProgress/>` (route-transition top bar) and `<ToastViewport/>` once in `<body>` too. **The bar needs one more file for presses of Next's `<Link>` and for `router.push()`** (v0.58.2): `instrumentation-client.ts` at the app's root (beside `package.json`, or under `src/` where the app has one), holding `export { onRouterTransitionStart } from "@sequel/foundation/nav-progress";`. Next calls that export when its router begins a navigation, and not when a handler cancelled the click. **Expect the bar in more places than links once the file is in:** `router.replace()` with only a new query (filters, search boxes) draws it when the server is slow, and a server action's redirect draws it once the redirect begins; an error page, `notFound()` and redirects draw it and finish. `router.refresh()`, a prefetch, a server action with no redirect, revalidation and save-then-refresh draw nothing. Without the file the bar shows for plain `<a>` links, back and forward only, which on a hub is almost never. A hub that already has that file for something else adds the export to it, or calls the foundation's function from its own. **A plain `<a>` whose answer is sent as an attachment** (`Content-Disposition: attachment`), and no other link, carries `{...NAV_PROGRESS_OFF}` from `@sequel/foundation/ui` (v0.60.2; "At the v0.60.2 pin" below). One line in the unit suite holds the export: `expect(typeof (await import("@/instrumentation-client")).onRouterTransitionStart).toBe("function")`. Mount `<FrozenTableHeaders/>` there as well: every table's header row then stays in view while the table scrolls past, with nothing to add per table; an app with a bar fixed to the top of the window puts `data-frozen-inset` on that bar, so headers freeze under it and not behind it (DESIGN-CONVENTIONS §3 "Table headers follow the page"). Put `<SkipLink/>` first in `<body>`, the page in `<main id={MAIN_CONTENT_ID} tabIndex={-1}>`, and set `metadata.title = titleTemplate(APP_NAME)` so every page can name itself (`export const metadata = { title: "Master Schedule" }`). A hub that signs in through Auth.js wires sign-out in three files ("Making Sign Out hold" below). Signed-in hubs pass `idleTimeoutSeconds` to `<SessionWatch>` for the warning before an idle sign-out. Copy the exact wiring from the template's [`app/layout.tsx`](https://github.com/SequelOrtho/sequel-app-template/blob/main/app/layout.tsx).

## What's in the box

| Import path | What you get |
|---|---|
| `…/brand/theme.css` | Brand tokens with dark mode (incl. dark native `<select>` option lists), per-entity brands via `<html data-entity>`, RYG status colors, a text-safe brand color with the guide color kept as `--brand-bright`, focus ring, Windows High Contrast rules, print rules |
| `…/brand/entities` + `…/brand/EntityLogo` | The three entities' brand facts (names, how to write them, official colors, fonts, logo rules) and the theme-aware logo component; logos + favicons under `…/brand/assets/` |
| `…/theme` | Light / Dark / Browser theme with a no-flash pre-hydration script. Since v0.61.0, on a page that script did not stamp (one Next draws in the browser), `ThemeToggle` stamps the theme before the paint and holds transitions off for that one stamp ("At the v0.61.0 pin" below) |
| `…/ui` | Button (incl. the accent assign/hand-off variant — Sequel chartreuse, FVO yellow, ON lime; since v0.48.0 an app whose owner wants its main buttons in the entity's dark blue sets `data-main-button="navy"` on every `<html>` it renders, `app/global-error.tsx` included, and leaves its buttons on the default variant), `IconButton` (glyph-only controls with a real hit area + focus ring + required label), Callout (v0.58.7: pass `announce` on a result message that appears on a page already on screen; a test of it finds the words at once and, to see them un-hidden, advances its timers by `CALLOUT_ANNOUNCE_DELAY_MS`; leave it off a box that is part of the page), Field + `RequiredMark` / `RequiredLegend` / `FieldError` + `checkRequired` (required-field convention; since v0.53.3 the error words and the asterisks read the red for words, `text-ryg-red-text`: at the pin bump delete any local darker-red stopgap for field errors, turn hand-rolled `text-brand-danger` error lines into `FieldError`, and fix a test that finds an error line or an asterisk by the old class, or the Save row's refused-save line by `.text-red-700` / `.dark\:text-red-400`, which reads the same token now), badges, toasts (with next-step action links, and `toastUndo` for reversible actions), `HomeLink` (the header brand link home, with the family-standard departure toast), the save-surface kit (`useSaveRunner` / `useFormDirty` / `useDraftSave` / `SectionSaveBar` + `SaveStateIndicator` + `useUnsavedGuard` — dirty-disabled, save-in-place, per-section saves, tab-close warning; since v0.50.0 a long form's commit row follows the user while there is something to save — wrap the row in `FloatingSaveBar active={dirty || saving || !!error}` as the LAST child of the form (or pass `float` to `SectionSaveBar`), with no `overflow` other than visible/clip on any ancestor (a development console warning names one that breaks it); nothing in the layout changes; since v0.60.1 the held row keeps what has the focus clear of itself (the control it comes to stand over, the messages its `aria-describedby` names, the caret's line in a tall textarea): nothing to wire, "At the v0.60.1 pin" below; since v0.39.3 `useFormDirty` measures changes against the form as the server sent it (`serverSnapshot`), so a value picked while the page was still loading is saved), ShowMore, Breadcrumbs, `TileIcon` + `AreaTile` (every hub tile — admin, landing and section grids alike — carries a glyph from the shared set, muted with `TILE_ICON_MUTED_CLASS` on a locked tile; area hubs render `AreaTileGrid` of `AreaTile`s), `Tabs` + `pickTab` (URL-backed tabs — the page resolves `?tab=` through a strict allow-list and the bar renders links, default tab as the bare URL), ExportBar, `NavProgress` + `LinkPendingHint` (route-transition pending feedback; the bar needs `instrumentation-client.ts` for `<Link>` presses, step 3 above, v0.58.2), `BackToTop`, `MultiSelectFilter` + `passesMulti` (list filters take several values: OR within, AND across; v0.58.7: `aria-describedby` goes on its button, so a form that worked round its absence with a described group can move the description to the button), `AdaptiveSelect` + `SearchCombobox` (the dropdown rule — native up to 12 options, fuzzy-searchable beyond, picked automatically), `NoAccessNotice` / `NotFoundNotice` / `PageErrorNotice` (render them from `app/forbidden.tsx`, `app/not-found.tsx`, `app/error.tsx` + `app/global-error.tsx`; page gates call `forbidden()` with `experimental.authInterrupts` — DESIGN-CONVENTIONS §4), `INPUT_CLASS` (the pickers' box for hand-rolled text inputs, so they never take a tinted card's ground), `useFitInViewport` (popovers stay on screen — the ref on any menu/popover panel keeps it inside the window), `useBrandColors` (themed palette for chart/SVG code); `SkipLink` + `titleTemplate`, `Dialog`, `useConfirmStep`, `RygStatus`, `useChartTheme` (v0.29.0); `FILE_INPUT_CLASS` (file pickers look like a button), and disabled buttons that look disabled in dark mode (`BUTTON_DISABLED_CLASS`, applied by `buttonClasses`) (v0.30.0); `UnreadBadge` (v0.31.0) puts a bell's unread count in the tab title and on the tab's icon — mount it beside the bell; `useRememberedState` (v0.32.0) keeps a list's filters, search and sort for the tab, so coming back from an item never resets them `FrozenTableHeaders` (once in the layout: table header rows follow the page as it scrolls). `UnsavedLeaveGuard` (v0.42.0) beside an editor that keeps a draft: give it `dirty`, `busy`, the save and the router's push/replace, and wait for its `release()` before the editor navigates by itself (DESIGN-CONVENTIONS §3 "Unsaved edits ask before you leave"). `tonedClass(base, tone, { border })` (v0.44.0) colours a status label by what it means: `success` green, `danger` red, `warning` amber, `neutral` untouched; pass `border: true` when the label has a box of its own, and check it in a component test with `statusToneProblems` (DESIGN-CONVENTIONS §2 "A status reads in its colour"). `firstNameOf` (v0.44.0; also `@sequel/foundation/first-name`): the first name for a greeting, never a credential or a surname ("John Smith, MD" and "Smith, John" both give John; no usable name gives null); since v0.46.0 initials are greeted ("Smith, TJ"), dotted credentials are credentials ("Jordan Avery, M.Ed.") and a name all in capitals comes back in normal case ("AVERY, JORDAN" gives Jordan). `greetingNameOf` (v0.46.0, same subpath): the words after "Good Morning, ", which are "Dr. Anderson" for a physician credential written first ("MD Anderson"; `firstNameOf` gives null for it) and otherwise `firstNameOf`; use it for a greeting line, and `firstNameOf` where only a first name will do. `LandingBand` + `LandingCardGrid` + `LandingCard` inside `Landing` (v0.45.0): the landing page, a branded band with a greeting over one large card per destination (since v0.47.0 a card takes up to two marks, `mark` and `marks`, and `waiting` as one line or a list of lines); the rules (`greetingFor`, `dateInWords`, `landingWeek`, `landingShortcuts`) are also at `@sequel/foundation/landing` for your loader. See "Adding the landing page" below (DESIGN-CONVENTIONS §5 "A landing page greets and shows the doors"). **Tables that never scroll sideways** (v0.51.0): `TableBox` + `StackCell` for a record table that stacks into labelled cards under its box's stack width, `ColumnWindowBox` + `useColumnWindow` + `ColumnWindowControls` for a grid that shows a window of its columns with Previous / Next; since v0.52.0 a stacking table can also print as a table at any page width (`<TableBox print="table">`) and lay its cards' cells three across on a wide box (`stackAttrs(size, { cardColumns: true })`, `<StackCell span>`); see "Adopting no-sideways-scroll tables" below. At the v0.58.7 pin, with nothing to wire: the toast's ✕ and its action label are full white and darken their ground under the pointer; Ask the Hub's error line reads the red for words (a stronger red in the dark theme); `UnsavedLeaveGuard` holds a link pressed the moment a save ends with the form still unsaved; and `allowNextUnload` is on the barrel for a hub's own session-ended screen (call it only in the handler of the press that unloads the page). |
| `…/brand/palette` | The brand palette as JavaScript, per entity — for charts and exporters, which can't take a Tailwind class. Kept in sync with `theme.css` by a test that parses the CSS |
| `…/llm` | Claude client seam (hard timeout budget + retries), per-task model configuration with fallback, locked to the approved models (v0.34.0: `withModelFallback` refuses any model outside `APPROVED_MODELS` before the call, with a 503 the screen shows as written, and never tries an unapproved fallback; env vars choose only among approved models), streaming that survives serverless timeouts and narrates progress stages, deterministic input gate (size cap + secret/PII redaction), output-contract parsing (`parseLlmJson` — never raw `JSON.parse` on model text), identity-aware rate-limit core (your app supplies the one-method store), per-request trace records (your app supplies the sink), golden-set runner (your app supplies the cases) |
| `…/assistant` (+ `/server`, `/panel`) | Ask the Hub: the header button and side panel where a signed-in person asks a question and Claude answers from read-only tools with links into the hub. The foundation gives the conversation parser, the step loop (step budget, last-step no tools, nothing logged), the request reader, the rate budget, the off switch and `AskHubPanel`; your hub writes its tools (each through its page's own access rule), its prompt and its help text, and a route in the order 404 off → 401 → 413/422 → 429 → `streamJob(runAssistantStep)`; every step is held to the family `APPROVED_MODELS`, and a hub may pass a narrower `allowedModels`; a tool that leaves fields out by rule returns `withheld(fields, howToSee?)`, and `AskHubPanel` shows a standing `privacyNote` under the question box saying details are left out on purpose (on by default; a hub may pass its own sentence, or `false` to hide it) ; a hub may give the assistant its own name with `AskHubPanel name="Ask the …"` (the button, heading, privacy line and error lines follow) — AI-CRAFT §2.6 (v0.33.0; lock, `allowedModels`, `withheld` and `privacyNote` v0.34.0; `name` v0.37.0) Since v0.43.0 a hub may let it offer wording for a form: name the tool in `offerTools`, answer with `offerResult(…)`, pass `offers` through the step route's answer, and have the form take it with `onAssistantOffer(kind, handler)` (AI-CRAFT §2.6 "An offer is added by a click"; the assistant still saves nothing). |
| `…/connector` (+ `/server`) | The Claude connector: people use the hub's read tools from their own Claude. The foundation gives the OAuth server pieces (signed client ids, PKCE, codes, rotating refresh tokens, reuse detection), the connection rules over your store, the MCP server, the scope that makes `auth()` answer as the connected person, the notices and an optional Claude member check; your hub writes the routes, the consent page, the grant table and the tools. See "Adding the Claude connector" below (AI-CRAFT §2.7, v0.35.0) |
| `…/access` | The no-role sign-in policy for apps on Microsoft sign-in: the family "no role yet" message, the 403 page body with a **Request access** button, the access-request log (your app supplies the one store), and the once-a-day email to every System Administrator (your app supplies its mail sender). Wiring: DESIGN-CONVENTIONS §4 "No role, no entry" |
| `…/session` | One sign-out flow for every hub: the header Sign Out button, the `/auth/sign-out` route, the proxy's answer when a session has ended (back to the same page after signing in, a clean 401 for background fetches), and a "You've been signed out" dialog for other open tabs. On Auth.js, wrap the proxy as `export default bypassOnSignOut(auth(…))` or Sign Out silently fails on Netlify, and wrap the `jwt` callback in `holdSignOut(…)`, or a request answered just after Sign Out can sign the person back in (v0.54.0; "Making Sign Out hold" below). The route takes `leftover` (v0.62.1), so the second post of a held Sign Out cannot sign out somebody who has signed in since ("At the v0.62.1 pin" below). The Sign Out button waits, five seconds at most, for a save the page still has under way, so the save is not refused by the sign-out (v0.58.3); when that save is refused or fails, the Sign Out is called off and a dialog says so (v0.58.6; nothing to wire; what to check at the pin, `ignoreSavePaths`, `onBeforeSignOut` and `trackSave`: "Sign Out waits for a save" below). The sign-in button is a plain form that posts to `signInStartRoute`, so it works in a tab left open across a deploy (v0.55.0; "Making the sign-in button survive a deploy" below). A hub with one small table can also end a session on the server, on Sign Out or by an administrator, and holds every session to seven days, with a line on the page during the last hour (v0.56.0, the line v0.57.0; "Ending a session on the server" below). Wiring: DESIGN-CONVENTIONS §4 "Signing out and ended sessions". Pass `idleTimeoutSeconds` to `SessionWatch` for the two-minute warning before an idle sign-out (v0.29.0). Sign Out asks before it discards unsaved edits, on any page whose editors use `useUnsavedGuard`; nothing to wire (v0.53.4). An editor that stays unsaved until its save is answered can pass `{ saving }`, so the question does not call an edit lost that may be saved (v0.58.4), and the Sign Out goes ahead by itself when everything is saved while that question is up (v0.58.5; not while another save is under way); `{ toRead }` keeps the person on the page when the saved answer has something to read ("Sign Out while a form is being sent" below). **Sign In Again**, on the screen shown once the session has ended, drops them without asking (v0.53.5); a hub with a link guard of its own lets a link marked `data-discard` through. Since v0.58.0 the proxy asks `signedOutHere` before it says a session "has ended", so a person who has just signed out is not told so (a hub with a `lib/auth/signed-out-here.ts` of its own deletes it); the proxy's API 401 is `private, no-cache`, and `settleRefusal` is for a call that reads only a refusal's status ("Ending a session on the server", steps 2 and 4). Since v0.60.0 the list of ended sessions is given ten seconds, the hub is told when it was not read (`onUnread`), and `endedSessionsRead` reads it over a pool of its own ("Ending a session on the server", "The list is given ten seconds"). |
| `…/dates` | One set of date helpers for every hub (v0.53.0): an instant's day, month and year in Central time (or a zone you pass last), a picked day read as written, "now" against a due date by either rule (`pastDue`: overdue from the day after; `dueOrPastDue`: overdue on the due date), the instant a day begins with its own daylight-saving offset, and today for a date box. Pure and client-safe. "Adopting the shared date helpers and clock guard" below |
| `…/testing/clock-guard` | One unit test fails on a date read off the machine's clock, in UTC or with no zone named, outside a reasoned allow-list, and on an allow-list entry that has gone stale (v0.53.0; same section below) |
| `…/testing/a11y` | The shared rules for a CI accessibility + dead-link check: which WCAG tags axe scans, what fails the build, readable reports, same-origin link collection, and a light/dark theme pin for Playwright. Since v0.61.0 also `waitForPageAtRest(page, key)`, which every scan calls before axe reads ("At the v0.61.0 pin" below). Your app's Playwright test brings `@axe-core/playwright` |
| `…/testing/scrollers` | One unit test fails on any sideways scroller that is not on a reasoned allow-list: `expect(findHorizontalScrollers(collectSourceFiles(process.cwd(), ["app", "components"]), { allow: ALLOW })).toEqual([])` (v0.51.0, "Adopting no-sideways-scroll tables" below). And one keeps every scrolling wrapper that remains `relative`, so screen-reader-only text can't widen the page on a phone: `expect(findUnpositionedScrollers(collectSourceFiles(process.cwd(), ["app", "components"]), { vertical: true })).toEqual([])` — `vertical: true` checks `overflow-y-auto` lists too; a list known to hold nothing absolute goes in `allow` with a reason (v0.30.0) |
| `…/testing/fit` | One browser check per table keeps it inside its box: `expect(await page.getByTestId("my-table").evaluate(fitsItsBox)).toEqual(FITS)` at each of `FIT_WIDTHS` (DESIGN-CONVENTIONS §3 "No table scrolls sideways"); `FIT_WIDTHS_NARROW` adds 320 and 360 (v0.51.0). |
| `…/testing/browser` | One line in `playwright.config.ts` lets the browser checks start in a Claude Code cloud session, whose Chromium is not the build the pinned Playwright asks for: `use: { ...devices["Desktop Chrome"], launchOptions: chromiumLaunchOptions(chromium.executablePath()) }` — CI and laptops keep the pinned build (v0.41.0). Also `keepAliveFlag()` for the `webServer` command's `next start`, so the check's server keeps an idle connection for the whole run (v0.60.6) |
| `…/testing/no-send` | The browser check sends nothing: `noSend({ off, blank, prefixes, quiet })` takes the app's own list of settings that can switch a send on and gives the environment for every server the check starts (`withEnv`) and the reason the check may not start on this machine (`refusal`) (v0.62.0; "At the v0.62.0 pin" below) |
| `…/testing/fonts` | One unit test keeps `next/font/google` out for good: `const hits = findGoogleFontImports(collectSourceFiles(process.cwd(), ["app", "components", "lib"])); expect(hits, formatGoogleFontImports(hits)).toEqual([])` — catches static, dynamic and `require` imports in any quote style (v0.36.0) |
| `…/testing/model-lock` | One unit test keeps every Anthropic SDK call inside the model lock: `expect(findUnlockedModelCalls(collectSourceFiles(process.cwd(), ["app", "lib", "scripts", "netlify"]), { lockWrappers: ["tracedModelCall"] })).toEqual([])` — each `messages.create` / `parse` / `stream` / `toolRunner` / `batches.create` must sit inside a `withModelFallback` callback (or a wrapper named in `lockWrappers` whose own definition hands its callback to `withModelFallback(primary, call)`) and use that callback's `model`, with no later spread, second `model` key or reassignment that could replace it; `.mts` Netlify functions are scanned; a reviewed exception goes in `allow` with a reason (v0.34.0) |
| `…/testing/claude-md` | One unit test keeps `CLAUDE.md` small enough to load: `expect(claudeMdIssues(process.cwd())).toEqual([])` — under 150 KB, and its index lines and the files under `docs/claude/` in step. When it fails on size, run `node node_modules/@sequel/foundation/scripts/slim-claude-md.mjs` in the app's folder: it moves the long entries to `docs/claude/` word for word, leaves one index line each, adds a short section that explains the layout, and writes nothing it cannot check. Review the change like any other; nothing is reworded. A new long note then goes straight into the `docs/claude/` file where its neighbours are, with one index line in `CLAUDE.md`: the check fails an entry that has none (a paragraph that continues an entry is indented, or it reads as a new entry). Since v0.53.6 an index line keeps an underscore that has a letter or digit on both sides, so a search for `user_id` finds it (the back-quotes are still dropped); lines written before still pass, and nothing rewrites them. (v0.49.0) Since v0.58.1 the script takes `--keep "A section's heading"` (repeatable) for a section that must stay in `CLAUDE.md` whole, and `--under <bytes>` for a smaller result; without them it splits as it did. An option it does not know, and a second folder, are now refused, where an unknown option used to be ignored. |
| `…/testing/sign-out` | One unit test proves a hub's Sign Out is wired to hold: `expect(await signOutHoldsIssues({ config, POST, setCookies })).toEqual([])`, required on every hub that signs in through Auth.js ("Making Sign Out hold" below, step 4; v0.54.0); since v0.62.1 it fails until the route is given `leftover` ("At the v0.62.1 pin" below). `signOutWaitIssues(files)` reads the hub's source for a Sign Out that would not wait for a save (v0.58.3; "Sign Out waits for a save" below) |
| `…/testing/ended-sessions` | One unit test proves a hub's list of ended sessions is wired everywhere it must be: `expect(await endedSessionIssues({ config, proxy, library, POST, … })).toEqual([])`, required on every hub that keeps one ("Ending a session on the server" below, step 7; v0.56.0); since v0.62.1 it also says when the route's `leftover` writes nothing on the list |
| `…/testing/sign-in-start` | One unit test proves a hub's sign-in button works across a deploy: `expect(await signInStartIssues({ POST, config, library, setSignIn, files })).toEqual([])`, required on every hub that signs in through Auth.js ("Making the sign-in button survive a deploy" below, step 3; v0.55.0) |
| `…/testing/unread-badge` | Tests that mount `UnreadBadge` call `resetUnreadBadgeForTests()` from here between cases; a restore test that sets "(2) Page · Hub" by hand marks it with `rememberBadgedTitleForTests` first (v0.31.0) |
| `…/graph` + `…/notify` | The Microsoft Graph app-only sender and the `NOTIFY_MODE` email seam every hub used to copy (v0.39.0): `deliverEmail` logs off, sends through Graph as `NOTIFY_FROM` on `graph`, holds recipients to `AUTH_ALLOWED_EMAIL_DOMAINS`, logs counts and error codes only, never throws. A hub keeps its own templates and recipient rules and passes the message in; `readGraphCreds` reads the sign-in registration's values, and the Entra settings check (`entraCredentialIssues`) is the same one its `/auth/signin` uses |
| `…/alerts` + `…/alerts/ui` | In-app alerts (DESIGN-CONVENTIONS §3): the per-person receipt rules over a hub's own store (`markAlerts`, `alertsFor`, `expiredAlerts`, `rowsFor` — what GET /api/alerts answers: `{ alerts: rowsFor(all, viewer) }`, the client counts unread itself — and `pickAlertTab` for the list page's `?tab=`, all importable from a server page or route) and the client half — one `createAlertsFeed()` per hub, `AlertsBell` in the header beside `UnreadBadge` (always drawn, with no count until its feed has loaded, so a header never moves when the count arrives: v0.42.1; never wrap it in a placeholder or hide it while loading; a feed that cannot be read says "Alerts could not be loaded." with Try Again on the bell and the list, v0.43.1, with nothing for the hub to wire), `AlertsManager` on the `/alerts` page (v0.39.0; Remove is undoable from the toast and from an inline strip that stays for the 30-minute Undo window or until the next removal replaces it, v0.39.1) |
| `…/undo` + `…/undo/postgres` | Undo for deletes: the 30-minute window and its one restore rule (only the person who deleted, once), the delete-route ticket, and — for Postgres hubs — a snapshot engine that records everything a delete removes (cascades and unlinked references) and puts it back. Pair with `offerUndo` from `…/ui` (the `ToastViewport` docks the strip). **At the v0.59.0 pin:** an Undo whose request got no answer (the connection dropped, an abort, a timeout) no longer shows the browser's words ("Failed to fetch") in a toast; the person sees "The undo of <label> wasn't confirmed. Check your connection, then press Undo Delete again." in the strip beside Undo Delete, or, where the page has no Undo for that delete any more, the toast "The undo of <label> wasn't confirmed, so it may or may not be back. This page may not show it yet." (DESIGN-CONVENTIONS §3 "Deletes can be undone for 30 minutes"). A hub test that expects the browser's words after a dropped Undo must change (one is known: the Missed Punch Hub's `e2e/sign-out-refused.spec.ts`); a hub that calls `dismissUndo()` itself now gets that toast when it clears an offer whose undo was not confirmed. After an unconfirmed undo the package does not re-read the hub's view (a re-read at that moment can make Next reload the page and lose the strip and unsaved work), so the refused sentence and the toast say the page may not show the record yet and tell the person nothing to press or reload (a known limit). A hub that passes its own `restore` must let the `TypeError`, `AbortError` or `TimeoutError` through (or throw an error with one of those names) when no answer came; otherwise it keeps its present toast and the strip shows nothing. The sentences are exported from `…/ui` (`undoNotConfirmedRetry`, `undoNotConfirmedRefused`, `undoNotConfirmedFact`) |
| `…/deck-kit` | Branded PowerPoint engine (approved template, native editable charts, auto-slimming) |
| `…/docs-kit/*` | Word/Excel brand constants and styles (per entity: `docxBrand(entity)`, `headerFill(entity)`), clickable-contents machinery for generated guides |
| `review-gate/` (not an import) | The review gate: a commit status, `independent-review`, on every pull request, green only when a finished independent review covers the exact head — so a pull request can't merge unreviewed without it showing. Add it by copying `review-gate/caller.yml` to your `.github/workflows/review-gate.yml`, then paste the working rules into your `CLAUDE.md` — [docs/REVIEW-GATE.md](docs/REVIEW-GATE.md) (v0.38.0) |

The full subpath reference and consumption details are in the [README](README.md).

## Adopting no-sideways-scroll tables

No table in a hub scrolls sideways (DESIGN-CONVENTIONS §3 "No table scrolls sideways", v0.51.0; owner, 2026-12-17). Nothing changes for a hub at the pin bump: every piece is opt-in, table by table. The rules are in `brand/theme.css`, which the hub already imports; there is nothing to mount.

**1. Sort each table.** It already fits with wrapping cells: remove its `overflow-x-auto` wrapper, its `min-w-*` and the `whitespace-nowrap` on free text, and stop. Its rows are records people read whole and act on: stack it (step 2). Its columns are like items with a row header (days, periods, roles, scenarios): window it (step 3).

**2. A record table.** Wrap it, mark the table, and label the cells. The page stays a server component.

```tsx
import { TableBox, StackCell, stackSize } from "@sequel/foundation/ui";

<TableBox data-testid="users-table">
  <table data-stack={stackSize(61)} className="w-full text-sm">
    <thead>…as before…</thead>
    <tbody>
      {users.map((u) => (
        <tr key={u.id}>
          <StackCell kind="headline" className="px-3 py-2">{u.name}</StackCell>
          <StackCell label="Email" wrap className="px-3 py-2">{u.email}</StackCell>
          <StackCell label="Status" className="px-3 py-2"><StatusPill status={u.status} /></StackCell>
          <StackCell kind="actions" className="px-3 py-2">…the same fixed-width slots…</StackCell>
        </tr>
      ))}
    </tbody>
  </table>
</TableBox>
```

- **The stack width** is the narrowest box at which the table fits with its longest real values: 30 / 40 / 45 / 61 / 76 rem. In the family page box, 45 is a table from a 768px window, 61 from 1024, 76 from 1280. A row that must stay on one line at desktop takes 76 and keeps its `whitespace-nowrap`; as a table it is exactly the table it was (no padding is added).
- **Labels** are the column headings, in the heading's words. The row's name is `kind="headline"` and takes none.
- **A card shows every cell**, one the table hid with a display utility (`hidden lg:table-cell`) included. Hiding a cell or a column with CSS is never an access control: a value a role must not see is not rendered. (An engineering note, not an owner ruling.)
- **Other rows:** `ShowMoreTbody` needs nothing (it marks its own control row); an empty-state row or a group heading takes `data-stack-row="plain"`; a `<td colSpan>` editor or history row takes `data-stack-row="detail"`.
- **A table that sorts** draws a Sort by control for the card mode from the header's own URL parameter or remembered state, inside the `TableBox`, shown under the same width (`className="hidden @max-[61rem]:block"`).
- Put the `TableBox` where a block fills the row: it takes its width from its parent.

**2a. Two opt-ins for a record table (v0.52.0).** Both are marks on the markup; the rules are in the theme. Neither changes a table that is not marked.

```tsx
import { TableBox, StackCell, stackAttrs } from "@sequel/foundation/ui";

{/* a keying list: cards on a narrow screen, always a table on paper */}
<TableBox print="table">
  <div data-print-keep-with-next>…the list's heading line (a <div>, never a <header>)…</div>
  <table {...stackAttrs(45)} className="w-full text-sm">…</table>
</TableBox>

{/* a wide record table: its cards' cells three across on a tablet */}
<TableBox>
  <table {...stackAttrs(61, { cardColumns: true })} className="w-full text-sm">
    …
    <StackCell label="Reason / note" span className="…">{entry.reason}</StackCell>
    …
  </table>
</TableBox>
```

- **`print="table"`** (renders `data-print="table"`): on paper the table is a table at any page width; the screen is as before. Use it where people work down the printed list. The table must fit a portrait page as a table: `wrap` on free-text cells, small `min-w-*` floors, `data-no-print` on the row's buttons AND on their heading cell. On paper the box is no longer a size container, so `@max-[…rem]:` and `@min-[…]` classes inside it are measured against the nearest size-container ancestor, and do not apply when there is none (the table then prints in its table look): do not hang table-mode styling on a container class, and do not put a marked box inside any `@container` element (another `TableBox`, a `ColumnWindowBox`, a card or wrapper with `@container`), or those classes follow that element's width on paper. Check it: `await page.emulateMedia({ media: "print" })` at a 680px window (A4 portrait) and a 960px one (Letter landscape), then `fitsItsBox`, the header row drawn, no `[data-cell-label]` drawn.
- **`data-print-keep-with-next`** on a heading line keeps it with what follows across a page break, where the browser allows.
- **`stackAttrs(size, { cardColumns: true })`** (renders `data-stack` and `data-card-columns`; writing the attributes by hand is the same) with **`<StackCell span>`** (renders `data-card-span`): from 36rem of box up to the stack width, a card's cells sit three across, the headline and every `span` cell across the whole card. For stack widths 61 and 76 mostly; a narrow band for 40 and 45; nothing for 30. Check it at a box between 36rem and the stack width (a 768px window for a 61 table): `fitsItsBox`, and no cell clipped.

**The Missed Punch Hub's adoption** (the rules were lifted from it; one pull request there, drawing and printing as before):

1. Pin this release (`scripts/pin-foundation.sh`, with npm 11 first on PATH) and move the review-gate caller's line.
2. In `app/globals.css`, delete both blocks under the `@source` line: the `@container seq-table (min-width: 36rem) and (not (min-width: 61rem))` card-columns block and the whole `@media print { [data-table-box][data-print="table"] … }` block, with their comments. The file then ends after `@source`.
3. In `app/admin/workday/page.tsx`, the period's heading line takes `data-print-keep-with-next` (in place of `data-period-heading`, or beside it if the browser test keeps finding the heading by that attribute). Nothing else is renamed: `data-print="table"`, `data-card-columns` and `data-card-span` are the same attributes. Moving to the typed forms (`<TableBox print="table">`, `stackAttrs(61, { cardColumns: true })`, `<StackCell span>`) is optional and renders the same markup.
4. Re-run its browser checks of both ("Workday Entry prints as a table …" and "layout at …" in `e2e/a11y.spec.ts`) and update the notes in its `CLAUDE.md` that say the two rules live in `app/globals.css`. Measured before release with that hub's markup: every box the same to the hundredth of a pixel on screen and on paper; on paper at a portrait width the rows no longer take the card ground (`@max-[45rem]:bg-white`) under the same-coloured frame, which moves a few edge pixels at the frame's two rounded bottom corners and nothing else.

**3. A grid.** Every column stays in the DOM; mark every cell of a column and let the theme decide how many show.

```tsx
"use client";
import { ColumnWindowBox, ColumnWindowControls, useColumnWindow } from "@sequel/foundation/ui";

const days = useColumnWindow({ count: 7, defaultStart: todayIndex });
<ColumnWindowBox preset="wide" window={days} data-testid="week-grid">
  <ColumnWindowControls window={days} axis="days" labels={dayLabels} />
  <table className="w-full table-fixed text-sm">
    <thead>
      <tr>
        <th className="w-44">Provider</th>
        {dayLabels.map((d, i) => <th key={d} {...days.col(i)}>{d}</th>)}
      </tr>
    </thead>
    <tbody>
      {rows.map((r) => (
        <tr key={r.id}>
          <th scope="row" className="w-44">{r.name}</th>
          {r.days.map((cell, i) => <td key={i} {...days.col(i)}>…</td>)}
        </tr>
      ))}
    </tbody>
  </table>
</ColumnWindowBox>
```

- `preset="wide"` (8rem a column: chips, controls) or `"narrow"` (4rem: a number, a button, a small select). `held` is the width of the columns that always show (the row header plus any pinned column) when it is not the preset's 11rem / 12rem.
- Remove the sticky first column, the `min-w-*` on the table and the scroller: nothing scrolls, so nothing needs holding.
- A server page that knows the start can write the marks itself with `columnWindowAttrs(count, start)`; only the Previous / Next row is a client component.
- A page that prints the whole axis needs nothing: print shows every column, held to the paper's width with wrapping cells. More than about 7 `wide` columns want landscape.
- Up to 10 `wide` or 20 `narrow` columns show whole where they fit. A longer axis always windows, at 9 / 19 columns in any wider box (a console line says so in development).
- From two columns up the grid's own markup has to wrap inside the preset's column width (`table-fixed`, no `whitespace-nowrap` chip wider than the column); the fit check catches it when it does not. Only the narrowest band (one column) overrides a cell's minimums for you.

**4. Wire the two checks.** In the unit suite, beside the positioning check:

```ts
import { collectSourceFiles, findHorizontalScrollers, formatHorizontalScrollers } from "@sequel/foundation/testing/scrollers";

const ALLOW = {
  "app/me/CalendarFeed.tsx:105": "a calendar address kept on one line to copy; not a table",
};
it("no table scrolls sideways", () => {
  const hits = findHorizontalScrollers(collectSourceFiles(process.cwd(), ["app", "components"]), { allow: ALLOW });
  expect(hits, formatHorizontalScrollers(hits)).toEqual([]);
});
```

In the browser suite, for each converted table, seeded with realistic long values (a 40-character address, a long name, an id: a table with no rows fits trivially):

```ts
import { FITS, FIT_WIDTHS, fitsItsBox } from "@sequel/foundation/testing/fit";

for (const width of FIT_WIDTHS) { // 390 / 768 / 1024 / 1280
  await page.setViewportSize({ width, height: 800 });
  expect(await page.getByTestId("users-table").evaluate(fitsItsBox)).toEqual(FITS);
}
```

Run it on the `TableBox` / `ColumnWindowBox`, again with a row's editor open, and for a grid again after pressing Next. Replace any test that asserted a scroller (a scroll cue, a sticky-column focus reveal, "scrolls at 768") with this check; a hub ruling that chose sideways scroll is rewritten in the hub's own `CLAUDE.md`, with the owner's words, in the same pull request.

## Adopting the shared date helpers and clock guard

Opt-in, hub by hub (v0.53.0; DESIGN-CONVENTIONS §4 "Two kinds of date"). The pin alone changes one thing a person sees: the date in `ApprovedBadge` (step 4). Nothing else moves until a hub imports the helpers.

**The rule.** A hub holds two kinds of date. An **instant** (a `createdAt`, a sign-off, "now") is shown and counted as its day in the hub's zone: Central, unless the hub's owner ruled otherwise (the Missed Punch Hub shows moments in the viewer's zone and passes that zone as the last argument). A **calendar date** (a day picked in a date box) has no zone: it is shown and compared as written. Never read either with `getFullYear()`, `toISOString().slice(0, 10)`, `toLocaleDateString()` or `new Date(y, m, d)`.

**1. Swap the hub's own helper, one function at a time, keeping its tests.** The hub's tests are the proof nothing moved: change the import, leave the assertions. Months are **1 for January** in the shared module.

| A hub has | Shared helper |
|---|---|
| Incident `centralDay` / `centralDayKey`, Audit and Outreach `centralDay`, Market Expansion `centralDayOf` / `centralToday`, Scheduler `calendarDateIn` / `centralToday`, Missed Punch `ymdIn` / `todayIn`, Continuity `centralDate` | `dayKey(at)` / `todayKey(now)`; with a zone, `dayKey(at, tz)` |
| Incident `centralMonthKey`, `centralYearMonth`, Audit `centralYear` | `monthKey(at)`, `yearOf(at)`, `zoneParts(at)` |
| Incident `centralDateParts` (month 0 for January), Audit `centralParts` (month 1) | `zoneParts(at)` (month 1: an Incident call site subtracts 1, or keeps a two-line wrapper) |
| Incident / Audit / Outreach `centralDayTime`, Incident `centralDayTimeSeconds` | `dayTimeKey`, `dayTimeSecondsKey` |
| Incident `centralLongDate`, Market Expansion `centralLongDate` | `longDate` |
| Market Expansion `centralStamp`, Missed Punch `formatInstant(date, tz)` | `dateTimeWords(at, tz?)` ("Dec 31, 2026, 7:30 PM CST"). Audit's "… 7:30 PM Central" and Missed Punch's `{ year, zone }` options are their own wording: keep those two as they are |
| Incident `calendarDay`, `calendarMonthKey`, `calendarLongDate`, `isCalendarDate`, `asCalendarDate`, `stampDay` / `stampMonth` / `stampYear` / `stampLongDate` | `calendarDayKey`, `calendarMonthKey`, `calendarLongDate`, `isCalendarDate`, `asCalendarDate`, `stampDayKey` / `stampMonthKey` / `stampYear` / `stampLongDate` |
| Incident `centralWallClock`, `clockFor`, `sinceAnchor`, `centralToday` (a Date) | `wallClock`, `clockFor`, `sinceAnchor`, `todayAsCalendarDate` |
| Incident `pastDue` (overdue from the day after) | `pastDue`. A deadline that is overdue ON its due date takes `dueOrPastDue`. Which rule a deadline takes is the hub's ruling, never a default |
| Incident `centralDayStart(y, m0, d)` (month 0) | `dayStart(y, m0 + 1, d)`, or `dayStartOf("YYYY-MM-DD")` |
| Incident `todayInputValue` | `todayInputValue` (read it when the form opens) |
| Market Expansion `addCalendarDays`, Scheduler `addDays` / `daysBetween` / `parseIsoDate` | `addCalendarDays`, `calendarDaysBetween`, `parseCalendarDay` (which answers null for text that is not a day, where `parseIsoDate` gave an invalid Date) |
| Missed Punch `isValidTimeZone`, `isRealDate` | `isValidTimeZone`, `isCalendarDay` |
| A zone constant (`CENTRAL_TIME_ZONE`, `HUB_TIME_ZONE`) | `CENTRAL_TIME_ZONE` |

Stay in the hub: anything that is the hub's own rule and not a date reading (Incident's `scorecardYear`, Scheduler's `pinnedToday` hold for the browser check, `mondayOf` and the "HH:MM" clinic-time math, Missed Punch's zone picker, `civilToInstant` and its pay periods, Continuity's copy stamp). A helper whose imports must stay inside its own files (a scheduled function that restates the Central rules) keeps its copy and a test that holds the two together.

Three answers differ from some hubs' own helpers, so check the call sites: an unreadable date gives `""` (or `NaN`, or `null` parts) where a hub's helper threw or printed "Invalid Date"; a zone name the runtime does not know reads as Central; and **text with no zone is a picked day in every helper**. "2026-12-18", and a date-time with no "Z" and no offset ("2026-12-18T12:00:00"), are read as the day they name, in any zone and on any machine: `dayKey("2026-12-18")` is "2026-12-18" (a hub helper built on `new Date(text)` answers the 17th in Central), `shortDate("2026-12-17T12:00:00")` is "12/17/2026", and the helpers that also give a time of day give the day alone (`dayTimeKey("2026-12-18")` is "2026-12-18", `dateTimeWords("2026-12-18")` "Dec 18, 2026"). Text that carries its zone ("…Z", "…-06:00") is an instant, as is every Date and number handed to an instant helper. `pickedDayKey(value)` answers "is this a picked day, and which" for a field that may hold either kind: the day for text with no zone or a value at exactly UTC midnight, null for an instant.

**2. Add the guard test.** One file in the unit suite:

```ts
import { collectSourceFiles, findClockReads, findStaleClockAllowances, formatClockReads, formatStaleClockAllowances, type ClockAllowance } from "@sequel/foundation/testing/clock-guard";

const ALLOW: ClockAllowance[] = [
  { path: "lib/admin/area-summary.ts", snippet: "n.toLocaleString()", reason: "formats a number (a count), not a date" },
  // While the hub still has a helper module of its own, the whole file:
  { path: "lib/central-date.ts", reason: "the hub's date helper module, where a date is read on purpose" },
];
const files = collectSourceFiles(process.cwd(), ["app", "components", "lib", "netlify"]);

it("no date is read off the machine's clock, in UTC or with no zone named", () => {
  const hits = findClockReads(files, { allow: ALLOW });
  expect(hits, formatClockReads(hits)).toEqual([]);
});
it("every reviewed exception still covers a flagged line and gives a reason", () => {
  const stale = findStaleClockAllowances(files, ALLOW);
  expect(stale, formatStaleClockAllowances(stale)).toEqual([]);
});
```

Expect a first run to flag every `n.toLocaleString()` on a number and every piece of calendar arithmetic on a stored date: read each line, fix the ones that read an instant, and allow the rest with the reason. A hub with a pattern of its own (the Scheduler's `toIsoDate(new Date())`) adds it as `extraRules: [{ name, pattern }]`. The Incident & Event Hub's `tests/central-clock-guard.test.ts` and the Scheduler Hub's `tests/scheduling/utc-today-guard.test.ts` become this file with their own allow-lists; keep any assertion of theirs the shared check does not make (that the scan read more than N files, a named file among them). The guard reads text: it does not see a date compared with `now` by `<`, or a folder it was not handed.

**3. Test the way the fault happens.** A date test pins its clock or passes the instant in, and covers 6 to 7 p.m. Central the evening before, late evening on the day itself, the first moment of the next Central day, and a month's and a year's turn where they apply. Run the file with `TZ=UTC`, `TZ=America/Chicago` and `TZ=Pacific/Auckland`.

**4. The Approved badge at the pin.** From v0.53.0 `ApprovedBadge` shows the approval's day **in Central time, in US figures** ("10/21/2026"), where it showed the day in the device's zone and language. This reaches every hub that draws the badge, with no code change. At the pin: (a) a hub that hands the badge a **picked day** passes it as its own text, `approvedAt="2026-10-20"`, which is shown as written. The badge also reads the two dressed-up forms as the picked day they are, the same on the server and on every device: a date-time with no zone (`` `${day}T12:00:00` ``, with "T" or a space: its date part) and a value at exactly UTC midnight (`new Date("2026-07-14")`). Two call sites in the fleet pass those forms today, and each passes the text in its own pin-bump pull request all the same, so the call site says what it holds: **scheduler-hub `components/TimeOffStatusBadge.tsx:38`** passes `` `${view.on}T12:00:00` `` and should pass `view.on` (the day text); **sequel-app-template `app/page.tsx:133`** passes `new Date("2026-07-14")` and should pass `"2026-07-14"`. What the badge cannot tell apart is an approval stamped at exactly UTC midnight to the millisecond, which reads as a picked day; (b) a hub whose owner ruled that moments follow the viewer's zone passes `timeZone`, with a value the server and the browser agree on (a cookie the server reads), or the first paint and the page disagree again; (c) a test that expects `new Date(x).toLocaleDateString()` passes only where the machine's day and the Central day agree: expect the text.

## Making Sign Out hold

For every hub that signs in through Auth.js (v0.54.0; DESIGN-CONVENTIONS §4 "Sign Out holds"). Auth.js re-issues the session cookie on every answer, so an answer to a request sent just before Sign Out can land just after it and put a working session back, while the page says "You have been signed out". Three pieces close that. No database, no schema change.

**Do the pin and step 1 in one pull request.** From this release `signOutRoute` sets the marker whether or not the callback is wrapped. If the pin goes out alone, someone who signs out and in again has a marker and a session with no sign-in time, and is signed out once when the wrap follows. Taking the wrap out for a while and putting it back does the same.

**1. The `jwt` callback** (`lib/auth/index.ts`). Wrap the one the hub has; its body does not change, and its own `return null` still ends a session. `cookies()` can be read there from the proxy, a page and the auth routes.

```ts
import { cookies } from "next/headers";
import { holdSignOut } from "@sequel/foundation/session/policy";

callbacks: {
  jwt: holdSignOut(
    { readCookie: async (name) => (await cookies()).get(name)?.value },
    ({ token, profile, user }) => {
      // … the hub's own callback, as it was …
      return token;
    },
  ),
}
```

**2. The sign-out route** (`app/auth/sign-out/route.ts`). `leftover` (v0.62.1) is what lets it tell the second post of a held Sign Out from a person's own (DESIGN-CONVENTIONS §4 "Sign Out waits for a save under way"): the library's cookie reader, the secret the hub passes to the library (the pair its proxy hands to `signedOutHere`), and the function of its `signOut` event. `secret` is the value itself, so export it where the hub works it out (beside `authConfig` in `lib/auth/config.ts`; in a hub with no such file, a small file of its own, imported by that name below), and pass the same name to the library:

```ts
export const secret = process.env.AUTH_SECRET; // or the hub's own list of secrets, as it stands
```

A hub that keeps a list of ended sessions ("Ending a session on the server" below):

```ts
import { getToken } from "next-auth/jwt";
import { recordSignOut, signOutRoute } from "@sequel/foundation/session/policy";
import { signOut } from "@/lib/auth";
import { secret } from "@/lib/auth/config";
import { endedSessionStore } from "@/lib/auth/ended-session-store"; // the hub's own store

export const { GET, POST } = signOutRoute({
  endSession: () => signOut({ redirect: false }),
  leftover: { getToken, secret, recordEnded: recordSignOut(endedSessionStore) },
  onError: (error) => console.error("[auth] sign-out failed; session cookie cleared by hand", error),
});
```

A hub with no such list leaves out the `endedSessionStore` import and `recordSignOut`, and passes `recordEnded: null`:

```ts
  leftover: { getToken, secret, recordEnded: null },
```

A hub shown inside another site's frame has a `SameSite=None` session cookie, and the marker must match it, or the browser never sends the marker there and the check is off without a word. Such a hub passes `cookieSameSite: "none"`. Every other hub leaves it out.

**3. The proxy** (`proxy.ts`). As before; the pin alone adds the two auth routes to what it skips:

```ts
export default bypassOnSignOut(auth((req) => { /* … */ }));
```

**4. The test that proves the wiring (required).** Each way this can be off is silent: the pin moved and the callback was never wrapped, the reader gives nothing back, or a framed hub left the marker Lax. The hub still builds, its tests pass, and the marker is there to see. `signOutHoldsIssues` runs the hub's real callback, reader and route through one Sign Out and says what is wrong:

```ts
// tests/auth/sign-out-holds.test.ts
import { expect, it, vi } from "vitest";
import { signOutHoldsIssues, type SignOutWiring } from "@sequel/foundation/testing/sign-out";

// The object the hub gives NextAuth, and a stand-in for the request's cookies.
const hub = vi.hoisted(() => ({ config: null as unknown, cookies: {} as Record<string, string> }));
vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    hub.config = config;
    return { auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn(async () => undefined), handlers: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name in hub.cookies ? { name, value: hub.cookies[name] } : undefined) }),
}));

it("Sign Out holds: the wiring from the foundation's ADOPTING.md is in place", async () => {
  await import("@/lib/auth");
  const { POST } = await import("@/app/auth/sign-out/route");
  const config = hub.config as SignOutWiring["config"];
  expect(await signOutHoldsIssues({ config, POST, setCookies: (c) => (hub.cookies = c) })).toEqual([]);
});
```

A hub whose callback refuses a sign-in without some claim passes that claim in `signIn: { profile: { … } }`; the check says so rather than passing. It does not look at `proxy.ts`: a hub keeps its own test that the proxy never runs on `/auth/sign-out`.

**What a refused person is told (v0.58.0).** A hub whose proxy passes `sayEnded` also hands the check its proxy and its library's seal, as `refused`. It sends four page requests with no session through the proxy and says so when a person who has just signed out would read "Your session has ended", when a session refused for another reason would not, or when nothing could be checked. Two things the test needs that the one above does not: the sign-in secret must be set before the hub's files load (a unit test has none, and the seal then fails on its key), and the library's `auth` must be stood in for by something that hands the proxy's own function back (with `auth: vi.fn()` the proxy module's default export is not a function). The whole file, in place of the one above:

```ts
// tests/auth/sign-out-holds.test.ts
import { encode } from "next-auth/jwt";
import { expect, it, vi } from "vitest";
import { signOutHoldsIssues, type SignOutWiring } from "@sequel/foundation/testing/sign-out";

// Set before any file of the hub loads: the hub reads it when its config loads.
vi.hoisted(() => void (process.env.AUTH_SECRET = "a-secret-for-this-test-only-0123456789"));
const hub = vi.hoisted(() => ({ config: null as unknown, cookies: {} as Record<string, string> }));
vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    hub.config = config;
    // `auth` hands the proxy's own function back, so the proxy can be called with a request that has no session.
    return { auth: (handler: unknown) => handler, signIn: vi.fn(), signOut: vi.fn(async () => undefined), handlers: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name in hub.cookies ? { name, value: hub.cookies[name] } : undefined) }),
}));

it("Sign Out holds, and a person who signed out is not told their session has ended", async () => {
  await import("@/lib/auth");
  const { POST } = await import("@/app/auth/sign-out/route");
  const proxy = (await import("@/proxy")).default as unknown as (req: unknown) => Promise<Response | undefined>;
  const config = hub.config as SignOutWiring["config"];
  const refused: SignOutWiring["refused"] = {
    signInAddress: async (cookie) => {
      const url = new URL("https://hub.example/a-page-of-the-hub"); // a page the hub does not leave open
      const headers = new Headers({ cookie, "sec-fetch-mode": "navigate", accept: "text/html" });
      return (await proxy({ method: "GET", url: url.toString(), nextUrl: url, headers, auth: null }))?.headers.get("location");
    },
    // Sealed as the library seals the hub's own: the secret the hub passes to NextAuth (here the one set above).
    sessionCookie: async (claims) => `authjs.session-token=${await encode({ token: claims, salt: "authjs.session-token", secret: process.env.AUTH_SECRET! })}`,
  };
  expect(await signOutHoldsIssues({ config, POST, setCookies: (c) => (hub.cookies = c), refused })).toEqual([]);
});
```

A hub whose proxy takes `auth` from a file of its own (a set-up for the proxy with no database) stands that file in the same way: `vi.mock("@/lib/auth/proxy-auth", () => ({ auth: (handler: unknown) => handler }))`. A hub that passes NextAuth a list of secrets, or one worked out from `AUTH_SECRET`, seals with that value in place of `process.env.AUTH_SECRET`.

**What this check can and cannot tell.** Given `refused`, it catches a proxy that lacks the logic or has it wrong. It cannot tell a hub that still carries a file of its own with the same logic from one that uses `signedOutHere`: both pass, so deleting the file is a step for a person (below, "Ending a session on the server", step 2). Left out, nothing is checked and nothing says so.

A hub that turns `SameSite=None` on from a setting runs the test **twice, with the setting off and with it on**. With it off the session cookie is Lax, a Lax marker is right, and the test passes whatever the framed deployment would do:

```ts
it.each(["", "true"])("Sign Out holds with the frame setting %j", async (setting) => {
  vi.resetModules(); // the config is read when the module loads
  vi.stubEnv("HUB_FRAMED", setting); // the hub's own setting
  await import("@/lib/auth");
  const { POST } = await import("@/app/auth/sign-out/route");
  const config = hub.config as SignOutWiring["config"];
  if (setting) expect(config.cookies?.sessionToken?.options?.sameSite).toBe("none"); // the setting took effect
  expect(await signOutHoldsIssues({ config, POST, setCookies: (c) => (hub.cookies = c) })).toEqual([]);
  vi.unstubAllEnvs();
});
```

**What the hub sees.** Nobody is signed out by the release: a session from before it has no sign-in time, and goes on until its holder signs out in that browser. The rolling timeout, the two-minute warning and Stay Signed In are unchanged. A test that calls the hub's `jwt` callback now gets a promise, and must pass `account: {…}` (or `trigger: "signIn"`) to stand for a sign-in, as Auth.js does. A browser test that makes its own session cookie puts `signedInAt: Date.now()` in it, and uses a new browser context after a sign-out: a made-up cookie does not carry the marker a real sign-in records, so it is refused where one is present. The sign-out answer now sets the marker beside the session deletion; a test looks each up by name, because their order differs between the ordinary path and a failed sign-out.

**A newer sign-in wins (v0.57.1): nothing to wire.** The pin alone is enough for a hub wrapped as in step 1 (DESIGN-CONVENTIONS §4 "A newer sign-in wins"). A sign-in made while the browser still holds a session, or within ten minutes of a Sign Out there, sets one more cookie, `sequel.newest-sign-in`, for ten minutes. It counts only for a session with the same sign-in address (`email`), and nothing is added to the session cookie. It is sealed with `AUTH_SECRET` (or `NEXTAUTH_SECRET`), which must be there under one of those names both where the sign-in callback runs and where the proxy does; every Auth.js hub has it. Where it is missing, or a session is too large to copy, the sign-in works as before and the log says "could not be kept beside the one it follows" (a hub that passes `onError` words that line itself). After the deploy, on the `*.netlify.app` address: sign in over a session that is still good, look for that cookie on the callback's answer beside the session's, put the older session cookie back by hand within five minutes, and load a page. It must show the newer sign-in, and its answer must give the session cookie the newer one's value.

**What this does not do.** It does not end the Microsoft session, which the signed-out page offers and does not force (DESIGN-CONVENTIONS §4, "owner decision Oct 14 2026: offered, never forced"), so never tell people a shared computer is safe because of it. A session cookie copied to another browser still works until it expires, and is ended only in a hub that also does "Ending a session on the server" below (v0.56.0). Until then a person at the same browser who removes or alters the marker by hand can also still use a session cookie a late answer put back. A Sign Out may not hold when the servers' clocks are more than five minutes apart. The shared alerts feed still polls after Sign Out is pressed; an answer of its that lands late is refused like any other. The full list is DESIGN-CONVENTIONS §4 "Sign Out holds", "What it does not do".

**The browser test that holds the rule.** Keep the session cookie from before Sign Out, press Sign Out, put it back with `context.addCookies`, then open a page, call an API route, open `/auth/signin` and read `/api/auth/session`: each must answer signed out, give the session cookie no value, and leave it deleted. Take the wrap out once and see it fail.

**After the deploy, on the hub's `*.netlify.app` address**, before the next hub follows. None of this can be shown by a unit test or by `next start`: Netlify adds the proxy's cookies after the route's, and `next start` before.

- The answer to `POST /auth/sign-out` both deletes the session cookie and sets `sequel.signed-out-at`.
- The browser test above passes there. That is also the proof that `cookies()` can be read in the deployed proxy; if it can't, the check is off and the log says "signed-out marker could not be read". For the proxy that is Netlify's Edge Functions log, for a page or a route the function log (inferred from the Netlify adapter's code, not seen).
- With an old session cookie put back after a sign-out, a real Microsoft sign-in works the first time, as the person who signed in. A deploy preview may not be able to finish a Microsoft sign-in (its address has to be registered), so this one may need the live site and a person.
- A hub in a frame: the first two again, inside the frame.

## Ending a session on the server

For every hub that signs in through Auth.js and already has "Making Sign Out hold" above (v0.56.0; DESIGN-CONVENTIONS §4 "A session can be ended on the server"). Until a hub does this, Sign Out ends the session in that browser only. With it, Sign Out ends that sign-in wherever its cookie is held, and an administrator can end every open session of a person. The rules are here; the hub brings one table. **The pin alone changes nothing:** without `endedSessions` every piece behaves as in v0.55.0. It is a pull request of its own, because it adds a table and a read of the database on each signed-in request.

**1. The table and its store** (`lib/auth/ended-session-store.ts`). One additive table, `EndedSession`: `id`, `key` (text, unique), `endedAt`, `reason`, and an index on `endedAt` for the erase job. All four are required columns, `endedAt` above all: a person's row with no time ends nothing, and is logged as a failed read. A Sign Out row holds a random id and no name. A row an administrator caused holds the person's address. Who did it goes in the hub's audit log, not here.

```ts
import type { EndedSessionStore } from "@sequel/foundation/session/policy";
import { prisma } from "@/lib/prisma";

// Longer than the foundation waits (five seconds at most). Prisma gives up after two
// seconds without a connection and takes the write back after five: an end the
// database answers late would then be lost, not late.
const LATE_WRITE = { maxWait: 10_000, timeout: 15_000 };

export const endedSessionStore: EndedSessionStore = {
  // All rows or none, and a key already there keeps the later time. Update, insert,
  // update: the first takes hold of an old row, so the erase job can't delete it
  // between the insert that skips it and the last update, and lose the end. In the
  // order of the keys: two ends of the same people in opposite order would each hold
  // a row the other waits for, and the database would stop one of them.
  end: (rows) =>
    prisma.$transaction(
      [...rows].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).flatMap((row) => {
        const later = () =>
          prisma.endedSession.updateMany({ where: { key: row.key, endedAt: { lt: row.endedAt } }, data: { endedAt: row.endedAt, reason: row.reason } });
        return [later(), prisma.endedSession.createMany({ data: [row], skipDuplicates: true }), later()];
      }),
      LATE_WRITE,
    ),
  // Exact keys, straight from the database: no pattern match, no cache, no catch. The check waits ten seconds for it.
  find: (keys) => prisma.endedSession.findMany({ where: { key: { in: [...keys] } }, select: { key: true, endedAt: true } }),
};
```

Let both throw. What happens then is decided once, in the foundation: a failed read lets people carry on and writes one log line a minute; a failed Sign Out write is tried twice, logged, and the person is still signed out of that browser. The read is waited for up to ten seconds (`ENDED_SESSIONS_READ_LIMIT_MS`, v0.60.0; "The list is given ten seconds" below), and then counts as failed. The two writes have limits too. After four seconds in all (`SIGN_OUT_WRITE_LIMIT_MS`) a Sign Out's counts as failed, so a person can always sign out; after five (`END_PERSON_WRITE_LIMIT_MS`, v0.56.1) an administrator's end does, so the hub can still write its audit row and answer. A hub needs no shorter limit of its own.

**The write must be allowed to outlive that wait** (*an engineering choice; the example had this wrong before v0.57.1*). The foundation stops waiting; it does not stop the write, and it does not try again after its limit. So a store whose database client takes a write back at five seconds loses every end the database answers later than that. Prisma does so by default, for the list form of `$transaction` as for the function form. It also gives up when no connection comes free within two seconds, so a busy pool loses the end the same way, second try included. Give both longer, as above: `{ maxWait: 10_000, timeout: 15_000 }`, the second argument of `$transaction`. `maxWait` is the wait for a connection, `timeout` the time for the write once it has one. Both are well past the foundation's waits, and still end a write that is stuck; the person is answered by five seconds all the same. The numbers are a choice; more than five seconds is the rule. **What a hub sees without it:** the administrator is told, rightly, that the sessions may still be open, and nothing is recorded, then or later. Even with it a late write lands only while the server goes on running after its answer, which a hosting platform may not allow. So an answer of `false` always means press End Sessions again. A hub that copied the example from an earlier release adds the two lines; the unit test in step 7 asks for them. **A hub whose store options are a named constant adds `maxWait: 10_000` to that constant by hand at this pin** (the Project Hub is one): the unit test takes a constant at its word, so it passes without it.

A store on a database without `skipDuplicates` keeps the same three steps in the same key order, or uses one statement that inserts or moves the time forward. A catch, a time limit on the read shorter than the check's ten seconds, one of five seconds or less on the write, or a cache in the store undoes one of those without a word.

**The list is given ten seconds (v0.60.0).** Nothing to wire for the limit: `holdSignOut` stops waiting for `find` at `ENDED_SESSIONS_READ_LIMIT_MS`, lets the person carry on and logs `EndedSessionsReadTimeout`. The owner's words are in DESIGN-CONVENTIONS §4 "The list is given ten seconds"; what follows is engineering. At the pin, in the pin's pull request:

- *The notes.* Any sentence of the hub's that says the read has no time limit, or that a slow list is waited for, is no longer so. Say what a person sees: with the list silent and the rest answering, a page opens after about ten seconds, and an ended session works again until the list answers.
- *The read's own connections (optional, recommended).* The check does not stop the read. Asked with Prisma, it stays on the hub's one pool until the database answers. To give it a pool of its own, with the hub's own `pg`:

  ```ts
  import pg from "pg";
  import { ENDED_SESSIONS_READ_POOL, endedSessionsRead } from "@sequel/foundation/session/policy";

  const list = endedSessionsRead(() => new pg.Pool({ connectionString: process.env.DATABASE_URL, ...ENDED_SESSIONS_READ_POOL }));
  // … and in the store:  find: list.find,
  ```

  It reads the table as Prisma makes it from the model above (`"EndedSession"`, `"key"`, `"endedAt"` in UTC without a zone), in three round trips, or four when `BEGIN`'s took more than a quarter of a second (the database's stop is then set once more with what is left, and the list is asked whatever that took, while anything is left; DESIGN-CONVENTIONS §4 has the bound and what is not counted). Test it on the hub's own database: a locked table (`LOCK TABLE "EndedSession" IN ACCESS EXCLUSIVE MODE` on another connection) lets a session carry on at ten seconds, leaves no read in `pg_stat_activity` (for that database) a second and a half after the last waiting request carried on, also with more reads than the pool has connections arriving a little apart and with `BEGIN` held back for nine seconds on its way, never asks the list when `BEGIN` is held back past the ten seconds, and the session is refused once the lock is gone. With the table not locked and every round trip slow (300 ms each), an ended session is still refused, in about a second. A hub whose list is not on `pg` (a serverless driver, a list in memory) keeps its own read.
- *A hub with a Claude connector* refuses the connection while the list is silent, on the owner's answer to "3. A Claude connection made while the list is silent. On the Scheduler Hub you ruled it is refused. I recommend the same refusal on the Project Hub and the Market Expansion Hub.": "2-7 agree" (Mike, 2026-12-28; shown in a list numbered 2 to 7). It is built in the hub, not here. Pass `onUnread` in the check: it is called, in the asking's own async context, each time a session is let through without the list's answer. For a second read such as `authAgain`, run it inside an `AsyncLocalStorage` whose store `onUnread` marks, and have the route refuse when it is marked. Until each connector hub builds the refusal on `onUnread` at its pin, an ended session can still make a Claude connection while the list is silent.
- *A hub with a limit of its own in its store* (the Scheduler Hub) takes it out, or keeps it at ten seconds or more: a shorter one decides first.

**2. Two sign-in set-ups from one config.** `proxy.ts` must not carry a database, and may not be able to reach one, so it gets a set-up of its own. Move the object the hub gives `NextAuth` into a function in `lib/auth/config.ts`:

```ts
import type { NextAuthConfig } from "next-auth";
import { cookies } from "next/headers";
import { holdSignOut, withSecondsLeft, type HoldSignOutOptions } from "@sequel/foundation/session/policy";

export function authConfig(endedSessions: HoldSignOutOptions["endedSessions"]): NextAuthConfig {
  return {
    // … providers, session, pages and the other callbacks, as they were …
    callbacks: {
      jwt: holdSignOut({ readCookie: async (name) => (await cookies()).get(name)?.value, endedSessions }, ({ token }) => {
        // … the hub's own callback, as it was …
        return token;
      }),
      // How long this sign-in has left, for the line in its last hour (v0.57.0; step 4).
      session: ({ session, token }) => withSecondsLeft(session, token),
    },
  };
}
```

A hub with a `session` callback of its own wraps what that returns: `return withSecondsLeft(session, token)`. `lib/auth/index.ts` keeps its exports, and gains the list and the record of each Sign Out:

```ts
import NextAuth from "next-auth";
import { headers } from "next/headers";
import { recordSignOut } from "@sequel/foundation/session/policy";
import { authConfig } from "./config";
import { endedSessionStore } from "./ended-session-store";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig({
    store: endedSessionStore,
    // Every address the token carries for the person: mail, sign-in name, any other.
    addresses: (token) => [token.email, token.altEmails],
    perRequest: () => headers(),
  }),
  events: { signOut: recordSignOut(endedSessionStore) },
});
```

A hub with `events` of its own keeps them beside `signOut`. `lib/auth/proxy-auth.ts` is for `proxy.ts` and nothing else. It carries the sign-in's id and holds the seven days, and reads nothing:

```ts
import NextAuth from "next-auth";
import { authConfig } from "./config";

export const { auth } = NextAuth(authConfig("proxy"));
```

In `proxy.ts`, import `auth` from there, and answer a refused session with `signedOutResponse(req, { sayEnded: !(await signedOutHere(req, { getToken, secret })) })` (v0.58.0; `signedOutHere` from `@sequel/foundation/session/policy`, `getToken` from `next-auth/jwt`, `secret` as the hub passes it to `NextAuth`, one or a list). A person who has just signed out, and whose old cookie a late answer put back, then lands on the plain sign-in page, not on "Your session has ended". **A hub that kept this as a file of its own (`lib/auth/signed-out-here.ts`) deletes the file** and changes two lines of `proxy.ts`: the import, and `signedOutHere(req, secret)` to `signedOutHere(req, { getToken, secret })`. Six hubs carry that file, and the six are the same text. The hub's tests that go through its proxy stay as they are and are the proof nothing moved. **Its tests of the file itself do not:** a test that imports the local file is deleted or pointed at the foundation's function (`signedOutHere(req, { getToken, secret })`; the cases are held here in `tests/signed-out-here.test.ts`), and a test or a note that quotes the old proxy line as text is brought to the new line. Both fail loudly when the hub takes this step, not at the pin: the pin alone leaves the local file working. After `next build`, read the proxy's list of traced files once: no database client in it.

**3. Every page and route asks.** An ended session still gets past the proxy, which cannot read the list, so each page and route that shows or changes data must ask `auth()` itself. A page with no session goes to sign-in, never to a "no access" page: `redirect(signInHref(path, { ended: true }))` when the request carries a session cookie (`sessionCookieNames(cookieHeader).length > 0`), and `signInHref(path)` when it does not. A route refuses with 401 (or the 403 it gives today). Keep a test in the hub that walks its route folder and calls each handler with no session.

**4. What the person sees.** The sign-in page shows `SESSION_ENDED_MESSAGE` ("Your session has ended. Sign in again to continue.") when its address carries `SESSION_ENDED_PARAM` (`ended`) and no `error`. It must ask the server's `auth()`, or it would greet someone whose session is over. Add `recheckOnRefusal` to `<SessionWatch>`: when a call of the page's own is answered 401 or 403 the tab checks the session, and shows the "You've been signed out" screen if it is over.

**A refused call the page never hears of (v0.58.0).** `recheckOnRefusal` learns of a refused call from the browser's record of finished requests, and two kinds of call are missing from it or have no status there: one whose answer says `Cache-Control: no-store` and whose body is never read, and one that is aborted once its status has been looked at (an `AbortController` in an effect's clean-up, `AbortSignal.timeout`, a library that cancels for you). The pin alone takes `no-store` off the proxy's own 401. For the rest: a hub's own signed-out 401 for an `/api/` call sends `Cache-Control: private, no-cache` (`REFUSED_API_CACHE_CONTROL`). **Only a 401: a 403 keeps `no-store`.** In Chromium a 403 the browser may keep is shown again on Back with no request to the server, also after access was given back; a 401 is asked for again. For a 403, and for any call that can be aborted, a browser call that uses only `res.ok` or `res.status` passes the answer through `settleRefusal` first, which works with `no-store`: `const res = await settleRefusal(await fetch(url, { signal }));` (from `@sequel/foundation/session`, or `…/session/policy` outside React). It waits for a 401 or 403 to arrive whole (two seconds at most), leaves the body for you to read, never throws, and does nothing to any other answer. A call that reads the refusal's body before it can be aborted needs nothing. The foundation's alerts feed uses it. To find candidates:

```sh
grep -rnE "\.(ok|status)\b" app components lib --include=*.ts --include=*.tsx | grep -vE "\.(json|text|blob|arrayBuffer)\(\)"
grep -rnE "no-store" app lib proxy.ts --include=*.ts | grep -nE "40[13]|json\("
```

The first lists lines that read a status without reading a body on the same line; open each and see whether the refused branch reads the body before anything can abort the call. It reports too much (server code, a body read on the next line, `.status` on things that are not responses) and misses a fetch behind the hub's own wrapper (search for the wrapper's name), a data library that aborts on unmount, and `XMLHttpRequest`. The second lists the hub's own refusals that say `no-store`: change the signed-out 401s, leave the 403s.

**And the line in the last hour (v0.57.0).** Pass `<SessionWatch>` the number step 2 put on the session. Where the layout or account control already has the session: `<SessionWatch idleTimeoutSeconds={…} recheckOnRefusal secondsLeft={session.secondsLeft} />`. TypeScript needs the field named once, beside the hub's other additions to the library's types:

```ts
declare module "next-auth" {
  interface Session {
    secondsLeft?: number | null;
  }
}
```

During the last hour a line shows at the foot of the toast stack with Sign In Again and Not Now (DESIGN-CONVENTIONS §4 "A line warns in the last hour"). Sign In Again posts to `/auth/signin/start`, so the hub needs "Making the sign-in button survive a deploy" below first. It asks before it drops unsaved edits only on pages whose editors use `useUnsavedGuard`. **Then look for sticky bottom rows of the hub's own** (`grep -rnE "sticky[^\"]*bottom-" app components`). The line covers such a row, its Save button included. Move the row to `FloatingSaveBar`, which stands on the line by itself, or give it the line's height to stand on, in place of `bottom-0`: `bottom-[var(--seq-notice-room,0px)]`. The same goes for anything else of the hub's own that is fixed or sticky to the foot of the window (a side panel that runs to the foot, a floating button): replace its `bottom-*` class, never add a second one beside it, with `bottom-[calc(<its offset>+var(--seq-notice-room,0px))]`; an element inside the toast stack, or one that covers the whole window, changes nothing. `BackToTop` does this itself since v0.58.0. The property is there only while the line shows; without it the row sits where it did. A hub already on v0.56 sees its wiring test (step 7) fail at this pin until both lines are in. If the hub's user guide says the seven-day end gives no notice, change that sentence.

**A form that keeps its draft (v0.58.0).** When a session ends under a page with unsaved edits, the signed-out screen adds "Changes you had not saved on this page are lost." That is false for a form that keeps what was typed in the tab (browser storage) and puts it back after the sign-in. Such a form passes a third argument, at this pin: `useUnsavedGuard(key, dirty, { keepsDraft: true })`. Nothing else changes for it: leaving the page still asks. To find them: `grep -rlE "useUnsavedGuard" app components lib | xargs grep -lE "sessionStorage|localStorage"`, and any editor whose guard or draft is kept by a hook or helper in another file.

**5. An administrator's end.** From the route that removes a person, changes their roles or ends their sessions, once the caller's right to do it is checked:

```ts
const ended = await endPersonSessions(endedSessionStore, everyAddressTheHubKnows, "ended-by-admin"); // or "access-removed", "roles-changed"
```

**A change of a person's roles ends their sessions too,** by the owner's word: "A role change should end the person's session" (Mike, 2026-12-25). Which changes count, and what the person is told, are settled in each hub.

**A hub with a Claude connector, or any other lane that takes a token of its own, decides for each kind of end whether that ends too.** Those requests never pass through this check, so ending a person's sessions does not reach them, and a connection goes on reading as that person until it runs out or the hub ends it.

- **End Sessions ends them, in the same action.** Asked "When an Admin presses End Sessions for a person, should their Claude connections end too?", the owner answered "G1-agree" (Mike, 2026-12-25; the recommendation shown was yes).
- **A change of roles does not.** His answer, on the Project Hub: "1. Should a role change also end the person's Claude connections? No. (Agree)" (Mike, 2026-12-25).
- **A removal is settled by each hub.** The Project Hub ends them there.

End the sessions first and the connections second, because a session still open could allow a new one. *An engineering choice:* a route that writes a connection asks who is signed in again after writing it, and takes the connection back when that session is over. When the end was confirmed (`true`), either it sees the connection or the route sees the end. When it answers `false` neither is certain: a connection allowed in the meantime can stay, also when a late write then ends the session. So tell the administrator that sessions and connections may still be open; End Sessions, pressed again and confirmed, ends both. That second `auth()` must read the list again: in one request the answer is remembered on the object `perRequest` gives, so give it another object for that one call. When that read fails the connection stands, as for every read of this list.

**Pass the addresses the person had before, too.** A session is found by the addresses it signed in with. After an address is changed in the hub, an end under the new one alone answers `true` and misses a session that carries only the old one. End the sessions under the old address when it is changed, or keep it and pass it.

It answers within five seconds, both tries together (`END_PERSON_WRITE_LIMIT_MS`; before v0.56.1 it waited without limit). `false` means the end can't be confirmed (the write failed twice or ran out of time, and was logged): say so on the screen, and never report it as done. **Send the administrator to End Sessions.** After a removal or a change of roles, pressing the same button again repairs nothing, because the change is already saved. After a change of roles, that End Sessions press also ends the person's Claude connections, which the change itself leaves alone. Asked "Should an Admin's End Sessions press after an unconfirmed role change stay as built, ending the person's Claude connections as well?", the owner answered "Yes" (Mike, 2026-12-25). Say so on the screen. A write that lands after the five seconds still ends the sessions that were open at the press, and harms nothing; it can land only when the store lets it outlive the wait (step 1). When the store does not, nothing is recorded and the sessions go on. In a removal or a change of roles, call it afterwards and outside that transaction, so a fault here never blocks one. Say in the confirmation what it does not do: the person can sign in again if they still may, and a lost device also needs their Microsoft sign-ins ended.

**6. Erasing.** In a job the hub already runs, delete the rows with `endedAt` before `eraseEndedSessionsBefore()` (31 days), and never sooner: a row must outlive every session it could have ended, and a session lives up to seven days (`LONGEST_SESSION_SECONDS`). **The job passes over a row that is in use, and never waits for one.** An end of several addresses holds some rows while it asks for others; an erase that waited in its turn could stop it, or be stopped. A row passed over is fresh again, or goes at the next run. **A hub already on v0.56.0 changes its own erase job to this statement:** the job is the hub's code, so the new pin does not bring it. On Postgres:

```sql
DELETE FROM "EndedSession" WHERE "id" IN (
  SELECT "id" FROM "EndedSession" WHERE "endedAt" < $1 FOR UPDATE SKIP LOCKED
) -- $1: eraseEndedSessionsBefore(), in UTC like the column
```

After the database is restored to an earlier time the rows written since are gone, and what they ended would work again: make everyone sign in again.

**7. The test that proves the wiring (required).** Every way to get this wrong is silent. `endedSessionIssues` signs in, signs out and reads the session through the library itself, over the hub's real config and sign-out route, with the list in memory. No network and no database:

```ts
// tests/auth/ended-sessions.test.ts
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import * as library from "@auth/core"; // what next-auth is built on; already installed with it
import type { EndedSessionStore } from "@sequel/foundation/session/policy";
import { endedSessionIssues, writeLimitsNotRead, type TestRequest } from "@sequel/foundation/testing/ended-sessions";
import { collectSourceFiles } from "@sequel/foundation/testing/scrollers";

// Before the hub's files load: the secret its settings and its sign-out route both read (v0.62.1).
vi.hoisted(() => void (process.env.AUTH_SECRET = "a-secret-for-this-test-only-0123456789"));
const hub = vi.hoisted(() => ({
  configs: [] as object[],
  request: { headers: new Headers(), cookies: {} } as TestRequest,
  store: null as unknown as EndedSessionStore,
  signOut: async (): Promise<unknown> => undefined,
}));
vi.mock("next-auth", () => ({
  default: (config: object) => {
    hub.configs.push(config);
    return { auth: vi.fn(), signIn: vi.fn(), signOut: () => hub.signOut(), handlers: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => hub.request.headers,
  cookies: async () => ({ get: (name: string) => (name in hub.request.cookies ? { name, value: hub.request.cookies[name] } : undefined) }),
}));
vi.mock("@/lib/auth/ended-session-store", () => ({
  endedSessionStore: {
    end: (...args: Parameters<EndedSessionStore["end"]>) => hub.store.end(...args),
    find: (...args: Parameters<EndedSessionStore["find"]>) => hub.store.find(...args),
  } satisfies EndedSessionStore,
}));

it("a session can be ended on the server: the wiring from the foundation's ADOPTING.md is in place", async () => {
  await import("@/lib/auth"); // first: the server's set-up
  await import("@/lib/auth/proxy-auth"); // second: the proxy's
  const [config, proxy, ...rest] = hub.configs;
  expect(rest).toEqual([]); // a third set-up goes in `others`
  const { POST } = await import("@/app/auth/sign-out/route");
  const files = [...collectSourceFiles(process.cwd(), ["app", "components", "lib"]), { path: "proxy.ts", source: readFileSync("proxy.ts", "utf8") }];
  const issues = await endedSessionIssues({
    config,
    proxy,
    library,
    POST,
    setStore: (store) => (hub.store = store),
    setRequest: (request) => (hub.request = request),
    setSignOut: (signOut) => (hub.signOut = signOut),
    // The claims the hub's callback reads, with two addresses, and every address they give.
    signIn: { user: { email: "pat@example.test" }, profile: { email: "pat@example.test", preferred_username: "pat.upn@example.test" } },
    addresses: ["pat@example.test", "pat.upn@example.test"],
    files,
  });
  expect(issues).toEqual([]);
  // The store's time limits the check could not read, and so did not check (never an issue above). With the
  // example store, whose limits are a named constant, these two; where the limits are written out in the call, [].
  expect(writeLimitsNotRead(files)).toEqual([
    "lib/auth/ended-session-store.ts: maxWait was not read (the options are not written out in the call), so it was not checked. It must be more than 5000 ms.",
    "lib/auth/ended-session-store.ts: timeout was not read (the options are not written out in the call), so it was not checked. It must be more than 5000 ms.",
  ]);
}, 30_000);
```

It sends the route the second post of a held Sign Out (v0.62.1), and reports one that writes nothing on the list, or that the route did not open (then set `AUTH_SECRET` as above). It also reports a set-up that never reads the list, a page or route that uses the proxy's `auth`, an answer kept between requests, a second read in one request, an address that is missed, a Sign Out that is not recorded or ends more than that sign-in, a failed read that signs people out or is not logged once, a session that outlives seven days, a page that is not told how long is left or a `<SessionWatch>` without `secondsLeft` (v0.57.0), a Prisma store that certainly gives up a write at five seconds or sooner (v0.57.1), two set-ups that do not open each other's cookies, a proxy that imports the server's set-up, and a number of `NextAuth(…)` calls in `files` that differs from the number of set-ups it was given. It counts set-ups and does not tell which is which, so call `NextAuth` once for each and pass a third in `others`. **What it can't see:** an unlisted set-up where the total still comes out right, because two listed ones share one call (a helper, a loop) or an entry in `others` has no call of its own; a call by a second name (`const make = NextAuth`, a re-export from the hub's own module); a call through the whole module (`import * as Library from "next-auth"`, then `Library.default(…)`); a call after a comment opener (`/*` or `//`) that stands inside a pattern or a template string, where the text up to `*/` or the end of the line is taken for a comment; a set-up reached another way (a dynamic import, the library's own `Auth`, a session cookie opened by hand); a file left out of `files`; and what an expression given to `recheckOnRefusal` or `secondsLeft` comes to. **Of the write's limits** it reads only plain numbers, or their absence, in a `$transaction` written in the file that names `EndedSessionStore`, and then in a client's `transactionOptions`. Since v0.58.0 it reads the file as code (a quoted key, a quoted key in brackets, hex or an exponent, a typed callback, and a division or a pattern beside the limits are read rightly), and it reports what is written out too short wherever that is written, a client's `transactionOptions` included. It never reports a limit it could not read: a sum, a conditional, a name, a constant for the options as in the example above, a spread or a worked-out key before the limit, a getter, a `.tsx` file with tags, or anything in a file the reader cannot read with certainty (a string or comment that never closes, brackets that do not pair). `writeLimitsNotRead(files)` from the same module lists those with the reason, and also every limit that reads as long enough while something leaves room for another answer (a client's options not given straight to `new …(`, a spread after them, a `$transaction` that is named and not called). So an empty `endedSessionIssues` means "nothing the reader could read is written out too short", not "long enough": the sample above asserts that list as the example store gives it, so a hub sees what was not read when it adds the test, and asserts it empty where it writes its limits out in the call. It also can't see: a `$transaction` in a helper's file, or a store file that does not name the type; a short one beside another `$transaction` in the same file that is right or can't be read; a short client beside one that is right; a client set up in a file left out of `files` (its limits then read as Prisma's own); and a limit set by another database client or in the database itself. An ended session is let in wherever such a set-up is asked, with this test green, so look for them when you add it. It does not run the hub's store: a test against the hub's own database does (with the list locked for seven seconds, and with the pool's connections all taken for six, `endPersonSessions` answers `false` and the row is there afterwards; a second end keeps the later time; `j_doe@` never matches `j.doe@`; the erase at 30 and 32 days; an end and the erase started together on a 32-day-old row, many times, always leave the fresh row; two ends of the same two addresses in opposite order both land; the erase finishes while an end holds a row). It does not see whether each page and route asks (step 3).

**What the hub sees.** Nobody who signed in within the last seven days, on v0.54.0 or later, is signed out by the release. A session kept busy for longer than that has passed its longest life and signs in once more. A session that is already open has no id of its own and is known by the library's `sub`, a random value for each sign-in, so its own Sign Out ends it too. A session from before v0.54.0 has no sign-in time and signs in once more. The idle timeout, the two-minute warning and Stay Signed In do not change; the seven-day end has a line of its own during its last hour, which almost nobody will see: only a session never idle all week gets that far. **To see it,** make a browser test's session cookie with `signedInAt` six days, 23 hours and five minutes ago. A browser test that makes its own session cookie gives each one a `sid` of its own and `signedInAt: Date.now()`: with `sub` set to the person's address, one test's Sign Out would end every other's session. The test of "Making Sign Out hold" now reaches the store as well, so it mocks the store module too.

**After the deploy, on the hub's `*.netlify.app` address.** Sign in with two browsers, sign out of one: the other still works. End your own sessions from the administrator's screen: both go to sign-in with the message, and signing in works at once. Then read the site's log for "ended sessions could not be read": there should be none.

## Sign Out waits for a save

For every hub (v0.58.3; DESIGN-CONVENTIONS §4 "Sign Out waits for a save under way"). A save sent just before Sign Out is pressed could be handled after it and refused, on a hub that ends sessions on the server, and the edit was lost with no word. The Sign Out button now waits for the page's saves, five seconds at most from the press, reading "Signing Out…", and then signs out. **When one of them is refused or fails, it does not** (v0.58.6): the person stays signed in and a dialog says so, below. (A Sign Out that a save finished under the question, v0.58.5, waits for none and does not go while one is under way; next section.)

**At the pin a hub does nothing** when its header renders `SignOutForm` and `SessionWatch`, as every hub's does: `SessionWatch` counts each request the page sends to the hub's own site with `fetch` that is not a read, server actions included, and the button waits for those. What a person notices: Sign Out takes as long as a save that is still under way, with a busy button, and is as quick as before with none.

**Three things to look for, each only where it applies.**

1. **A long call that is not a save** (a report built on request that answers only when it is finished, an export made by POST, a long poll). Sign Out would wait up to five seconds for it. Name its path:

   ```tsx
   <SessionWatch idleTimeoutSeconds={…} ignoreSavePaths={["/api/reports/build", "/api/export"]} />
   ```

   An entry names whole path segments: `/api/export` covers `/api/export` and `/api/export/7`, not `/api/exports`; `/` alone names nothing. A streamed answer (the family's assistant route) needs no entry: it is counted only until its first bytes arrive.

   **An entry can bring the lost edit back.** Every write under it stops being waited for, so name the one call, never a folder that also holds saves. A server action's path is its page's own: naming a page there, for a long action on it, stops the wait for every save that page sends as an action. Move the long work to a route of its own before naming it.

2. **A page that holds an edit and sends it later** (it saves on a timer, or when the page is left). Register the function that sends it; the press calls it and waits for what it sends:

   ```tsx
   import { onBeforeSignOut } from "@sequel/foundation/session";

   useEffect(() => onBeforeSignOut(() => saveNow()), [saveNow]); // return the save's promise
   ```

   Return the promise. A flush that returns nothing is given 150 ms to begin its save; one it begins later is not waited for. While a flush is registered the press is always held for that moment, with the button busy, even when there was nothing to send.

   Do not also mark that edit with `useUnsavedGuard`, or the person is asked about unsaved changes before anything is sent. The page then has no warning from the browser when its tab is closed, so it must send the held edit itself as the page goes (on `pagehide`, in a request that outlives the page).

3. **A save that does not use `fetch`** (`XMLHttpRequest`, a library with its own transport): `trackSave(promise)` from the same import, around the save. The same goes for every save of a hub that passes `trackSaves={false}` because it wants its `fetch` left alone.

   **What the promise gives back is all Sign Out knows of that save** (v0.58.6). Resolve it with the save's last `Response`, or with `{ ok, status }` where `status` is the HTTP status; reject it when there was no answer. Three shapes go wrong with no error. A promise that resolves with nothing, because the save function caught its own refusal to show a message, is read as saved: the person is signed out and the refused edit is lost with no dialog. One that rejects on a refusal, or gives `{ ok: false }` with no `status`, hides a 401: "You are still signed in" then shows over a session that has ended. And one that gives a `status` under 400 is read as saved whatever its `ok` says: when there was no answer, reject, and never resolve with status 0 (what an `XMLHttpRequest` reports then).

**A refused save calls the Sign Out off** (v0.58.6; the owner's ruling is quoted in DESIGN-CONVENTIONS §4). A press during whose wait a save is answered with 400 or more, gets no answer, or is a flush that throws or rejects, ends in a dialog instead of a sign-out: "You are still signed in" / "The hub refused or did not confirm a save on this page, so Sign Out stopped. Check the page, then sign out again.", with **Back to the Page** and **Sign Out Without Saving**. It comes from `SignOutForm`; there is nothing to wire. A save answered 401 is the exception (known only where the answer carries its status; "A save that does not use `fetch`", above, for `trackSave`): the session has already ended, so the sign-out is posted as before and no dialog shows. So is one that fails after a reload or a link has begun in the wait. Three things for a page to know:

- **A page with a flush is asked again.** Its refused edit is still held, so the next press sends it again and may be called off again. **Sign Out Without Saving** calls no flush and always goes.
- **Drop nothing at the press.** Whatever a hub clears when somebody signs out (a kept draft, a filter of its own) is cleared at the form's `submit`, and on `pagehide` while the button is `aria-busy` (a tab closed during the wait is signed out with no submit). Cleared at the click, it is gone though the person is still signed in.
- **Silence nothing for a time after the press.** A hub with a "Leave site?" of its own that it switches off at a Sign Out press (in a click handler, or in the flush it gives `onBeforeSignOut`) must switch it on again when the press is called off, or a tab closed after **Back to the Page** loses the refused edit with no question. Go by the button and not by a clock: quiet while it is `aria-busy`, and while `isSigningOutHere()`. (`useUnsavedGuard` does this by itself.)

**At the v0.58.6 pin,** in the pin's pull request, because the hub's own diff will not show the change:

1. Search the hub for anything cleared at a Sign Out *click*, and for any leave prompt or flag of its own switched off at the press, in a flush included, and change each as above.
2. Search its guide and notes for words that say Sign Out goes whatever the save answered ("and then you are signed out", "signs out whatever the save answered") and correct them.
3. Look at the calls the page makes by itself that are not reads (marking an alert as read, a status check). One that fails during a press now stops that Sign Out. Fix the call; name it in `ignoreSavePaths` only when it saves nothing.
4. A route that saves and then answers 4xx or 5xx now stops people who did save. Fix the route. One that answers 401 to somebody who is signed in (a role they lack) is taken for an ended session, and the refusal is not shown: answer 403.
5. A save that is replaced (the one under way aborted, a newer one sent) or tried again, and then succeeds within the wait, still stops the Sign Out: the first request failed. A page that writes this way has the whole save counted once, by its last attempt: `trackSave(promise)` around it, and its path in `ignoreSavePaths` so that the attempts are not counted one by one. The promise is then the only signal, so it must resolve with the last attempt's `Response`, or with `{ ok, status }` ("A save that does not use `fetch`", under "Three things to look for" above, says what goes wrong otherwise). Never the path alone, or Sign Out no longer waits for that save.
6. A form that says nothing when its save is refused: the dialog covers the Sign Out, but only the page can say what was not saved.
7. Search the hub's tests for one that refuses a save, presses Sign Out and expects the signed-out page. It fails at this pin (unless the refusal is a 401): expect the dialog and no sign-out, then press **Sign Out Without Saving** and expect the signed-out page. Look also for tests that still pass while their name or comment states the old rule: one that renders `SignOutForm` with no `SessionWatch` counts no request, so it sees no refusal. Render both, and expect the dialog.
8. Add one browser test: refuse the save, press Sign Out, read the dialog, then **Sign Out Without Saving** signs out:

```ts
test("a refused save stops Sign Out, and Sign Out Without Saving leaves", async ({ page }) => {
  // …signed in, and on the page.
  const signOuts: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/auth/sign-out") signOuts.push(req.url());
  });
  await page.route(
    (url) => url.pathname.startsWith("/api/notes"),
    async (route) => {
      if (route.request().method() === "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 500)); // the press comes while it is under way
      await route.fulfill({ status: 403, contentType: "application/json", body: "{}" });
    },
  );
  await page.getByLabel("Notes").fill("an edit");
  await page.getByRole("button", { name: "Sign Out" }).click();
  const dialog = page.getByRole("dialog", { name: "You are still signed in" });
  await expect(dialog).toBeVisible();
  expect(signOuts).toEqual([]);
  await dialog.getByRole("button", { name: "Sign Out Without Saving" }).click();
  await page.waitForURL(/\/auth\/signin/);
});
```

**A Sign Out button of the hub's own does not wait.** A second form that posts to `/auth/sign-out` (a menu, a settings page) is replaced by `SignOutForm`. One unit test reads the source for that and for counting switched off with nothing wrapped:

```ts
import { collectSourceFiles } from "@sequel/foundation/testing/scrollers";
import { signOutWaitIssues } from "@sequel/foundation/testing/sign-out";

it("Sign Out waits for a save under way", () => {
  expect(signOutWaitIssues(collectSourceFiles(process.cwd(), ["app", "components", "lib"]))).toEqual([]);
});
```

It reports three things only (no `SignOutForm`, a `<form>` of the hub's own that posts the sign-out, counting switched off with nothing wrapped) and only what the source says for certain; it does not find a single save that skips the wait. The wait itself is shown by one browser test, on a page of the hub's that saves without a Save button (a box that saves as it is left, a tick, a list). The save's answer is held back, so the press comes while it is under way:

```ts
// The path the page's save goes to. For a save sent as a server action it is the page's own path.
const SAVE_PATH = "/api/notes";

test("Sign Out waits for a save under way", async ({ page }) => {
  // …signed in, and on the page.
  const isSave = (url: string, method: string) => method !== "GET" && new URL(url).pathname.startsWith(SAVE_PATH);
  const order: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith(SAVE_PATH),
    async (route) => {
      // Only the save is held back: the page's reads of the same address go straight on.
      if (route.request().method() !== "GET") await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    },
  );
  page.on("response", (res) => {
    if (isSave(res.url(), res.request().method())) order.push(`save ${res.status()}`);
  });
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/auth/sign-out") order.push("sign-out");
  });
  await page.getByLabel("Notes").fill("an edit");
  await page.getByRole("button", { name: "Sign Out" }).click(); // the box is left, then the button is pressed
  await page.waitForURL(/\/auth\/signin/);
  expect(order).toEqual(["save 200", "sign-out"]);
  // …and the edit is there after signing in again.
});
```

A test that presses Sign Out while a save is under way and then looks for the button by its name finds "Signing Out…" during the wait, and Playwright's `click()` waits on a button marked `aria-disabled`: assert the attribute, or wait for the sign-in page.

**A check of the sign-out a page sends as it goes** (v0.60.4). The measurements in this note are another session's, on one hub. The two examples above are not such checks: they hold the save with `page.route` and assert the form's own post.

A browser check that asserts the page-goes sign-out arrived (the request the page sends as it is reloaded, left or closed while Sign Out waits) must not have a Playwright route registered on that page or its context. A registered route pauses every request of the page, and the browser drops a request paused while the page goes: measured on the Market Expansion Hub, 11 of 90 runs lost the sign-out with a route registered and 0 of 150 with none, on the pinned build and on main's source alike, so it is the test harness, not the hub. To hold a save open in such a check, hold it outside the browser (a forward proxy on 127.0.0.1 that the test controls, or a server-side delay), or in the page with an init script that replaces window.fetch (as missed-punch-hub e2e/sign-out.spec.ts does), never with page.route.

A check that reloads or leaves the page during the wait must not sign in again in the same browser until the page-goes request has been answered.

**Not covered** (DESIGN-CONVENTIONS has the list): a press before the page's script loads, a save in another tab, a sign-out sent by anything but `SignOutForm`, a save refused after **Sign Out Without Saving** or **Sign Out Anyway**, a refusal the count cannot see (in the body of a 200), a save slower than five seconds. And one more, read from the code and not seen in a browser: A person who leaves the page during Sign Out's wait and signs in again before that request is answered can be signed out once more; the next sign-in works; the new session is not put on the ended list. ("That request" is the one the page sends as it is reloaded, left or closed during the wait.)

## Sign Out while a form is being sent

Optional (v0.58.4; DESIGN-CONVENTIONS §4 "While everything unsaved is being sent, the question says so"). A form that counts as unsaved until its save is answered makes Sign Out ask "Sign out without saving?" and say the changes are lost, when they may well be saved. Tell the guard when what is on the page is exactly what has been sent and not yet answered:

```tsx
const now = JSON.stringify({ name, quantity }); // every field the form sends
const [sent, setSent] = useState<string | null>(null); // what the request under way carries
const [notice, setNotice] = useState(""); // what a saved answer may say that must be read
useUnsavedGuard("entry-form", dirty, { saving: sent !== null && now === sent, toRead: notice !== "" });

async function submit() {
  if (busy || !valid) return; // every check that can stop the send, first
  try {
    setSent(now);
    setNotice("");
    // send it; when the answer is "saved", clear the fields here, but keep words typed since the send,
    // and in the same update setNotice(…) if the answer says something the person must read
  } finally {
    setSent((s) => (s === now ? null : s)); // its own mark only: a later send may be under way
  }
}
```

- **Set the mark where the request is sent,** after every check that can return and inside the `try` whose `finally` clears it. Set any earlier, a check that stops the send leaves the mark on, and Sign Out says "still being saved" of words that are in no request.
- **`toRead`** (optional): pass it when a saved answer can carry a message the person has to act on ("Saved, but the email could not be sent"), so that a Sign Out waiting on that save does not take the page away before it is read. Set it in the same update that clears the fields, and clear it when the message is gone (the recipe does at the next send): while any form on the page has `toRead` true, a save that lands under the question only closes it. Leave it out where a saved answer has nothing to add.
- **Not for a form sent by a React form action** (`<form action={…}>`): React holds the mark back until the action ends, so the new words never show. Nothing is lost; the ordinary words show. Send from an `onSubmit` or click handler to use it.
- **A form with attachments says more about each file.** `JSON.stringify` writes every `File` as `{}`, so a file swapped after the send would still count as being saved. Put its `name`, `size` and `lastModified` in the object, or lock the file input during the send.

**Not `saving: busy` alone, unless the fields are locked while the form sends** (a `<fieldset disabled={busy}>`, say). In a form that stays editable, words typed after the send are in no request: with a bare busy flag the question would say they are being saved, and Sign Out Anyway would lose them. The same goes for one guard that covers several drafts of which only one is sent.

While every unsaved edit on the page is being sent, Sign Out then asks "Your changes are still being saved", with **Wait** and **Sign Out Anyway**, and the last-hour line's Sign In Again asks the same with **Sign In Anyway**. If anything else on the page is unsaved, the ordinary question shows.

- `saving` is false again with the answer, whatever the answer was (the `finally`).
- When the answer is "saved", clear `dirty` in the same update that clears `saving`; in between, the question would say the changes have not been saved, and the Sign Out would not go ahead by itself.
- **Clear `dirty` while `saving` is true only for "saved"** (v0.58.5). That is how the question knows the save landed, and it signs the person out. A form that puts the old values back when it is refused must not pass `saving`: its refusal would be taken for a save.
- **Keep the guard's key while a send is unanswered.** An editor that moves on to another record under a new key has not said how the first was answered: the question closes and nobody is signed out.
- **A form that closes itself when it is saved** clears its fields first and is taken off the page in a later update. Taken away while `saving` is still true, it has not said how it was answered: the question closes and the person stays signed in.
- Keep `dirty` true while sending. A form that passes `dirty && !busy` is not asked about at all while it sends: Sign Out waits for the save and then goes with no word about the edit; only a refusal in that wait stops it (v0.58.6).
- `saving` changes the words, and what a saved answer does under the question (next). How long Sign Out waits still goes by the requests the page has under way ("Sign Out waits for a save" above).
- **If the save is answered "saved" while the question is up,** and nothing else is unsaved, the Sign Out that was pressed goes ahead without another press (v0.58.5; the owner's ruling, quoted in DESIGN-CONVENTIONS §4). Refused, or with anything else unsaved, the question turns into the ordinary one and nobody is signed out, also when the rest is saved later under the same question. After **Wait**, a later answer signs nobody out, and a saved answer with `toRead`, or one that lands under the signed-out screen, only closes the question. The last-hour line's Sign In Again does not go by itself: its question closes and the person presses again. A hub test that lets a save land under the question and expects the person to be still signed in changes at this pin.
- **It goes only when nothing else on the page is under way or unsaved.** With another save still under way, or one that begins in the 150 ms before the sign-out is sent, the question only closes and the person stays signed in; nothing is posted later. The owner's ruling (2026-12-28), shown "once the automatic Sign Out starts, a different save still under way can be refused inside its five-second wait without the person being told. That has been the rule for a pressed Sign Out since v0.58.3.": "We should notify the person when this happens so they know work was not saved." Having no such wait is how that is met, decided here. A Sign Out the person pressed does wait, and is called off when a save is refused in that wait (v0.58.6; "Sign Out waits for a save" above).
- **Show your own refusal.** The foundation adds no words when it closes the question or calls off a Sign Out that a saved answer had finished: a save that fails silently leaves the person signed in and still untold.
- **What it knows of:** a save sent with `fetch` or given to `trackSave`, and an editor's guard. Nothing to wire for those. Name a background call that is not a save in `ignoreSavePaths`, or the person stays signed in while it is under way or after it fails. **Never list a save's path there** unless the save is wrapped in `trackSave`: the Sign Out would no longer know of it, could be sent over it, and the save could be refused with nobody told. A page that cancels and resends its own save will see the question close and the person stay signed in: a request the page aborts counts as failed, because a timeout made by hand rejects the same way. A flush registered with `onBeforeSignOut` is called first: with nothing to send the Sign Out goes. A save the flush begins with `fetch`, or wraps in `trackSave`, calls the Sign Out off. So does a flush that throws, whose promise rejects, or that has not settled after 150 ms. A save the flush sends any other way (`XMLHttpRequest`, with `trackSaves={false}`, to a path in `ignoreSavePaths`) must be wrapped in `trackSave`, or the flush's promise must reject when the save is refused: answered within the 150 ms it is not seen otherwise.
- **`useDraftSave` does not pass `saving`, on purpose:** its existing callers keep the words they have. A form that wants the new words holds its draft itself, with `useSaveRunner` and a `useUnsavedGuard` of its own wired as above, in place of `useDraftSave` (a second guard beside it changes nothing, because the first still counts as unsaved).

A form that passes nothing is asked about as before.

## Making the sign-in button survive a deploy

For every hub that signs in through Auth.js (v0.55.0; DESIGN-CONVENTIONS §4 "The sign-in button is a plain form"). A Server Action's id changes with every fresh build, so a sign-in button that is one does nothing when it is pressed in a tab left open across a deploy, until the page is reloaded. A plain form to a fixed address has nothing to go stale. Who may sign in, where they land and how the page looks do not change.

**1. The route** (`app/auth/signin/start/route.ts`):

```ts
import { signInStartRoute } from "@sequel/foundation/session/policy";
import { signIn } from "@/lib/auth";

export const { GET, POST } = signInStartRoute({
  signIn,
  provider: "microsoft-entra-id",
  // fallback: "/projects",   only if the sign-in page passes something other than "/" to safeCallbackUrl
});
```

A hub that logs errors by name only passes its own `onError`; without one the error goes to `console.error`. The address is the same in every hub and stays where it is: a page from an older release still posts there.

**2. The form** (`app/auth/signin/page.tsx`). The button and its look stay the hub's. `destination` is what the page already works out with `safeCallbackUrl`; the route applies the same rule again.

```tsx
import { CALLBACK_URL_FIELD, SIGN_IN_START_PATH, safeCallbackUrl } from "@sequel/foundation/session/policy";

<form className="mt-8" method="post" action={SIGN_IN_START_PATH}>
  <input type="hidden" name={CALLBACK_URL_FIELD} value={destination} />
  <Button type="submit" size="lg">Sign In with Microsoft</Button>
</form>
```

**A named step of this pull request: the page shows a plain message for every `?error=` value, not only `AccessDenied`.** A sign-in that cannot be started (the identity provider can't be reached, a setting is missing) returns here with `error=Configuration` and the page the person asked for, also when the library answers with an error page of its own rather than an error, and the route calls `onError`. With no message for it the person sees the button again and no reason. The unit test in step 3 cannot see what the page says, so check it by opening `/auth/signin?error=Configuration`.

**3. The test that proves the wiring (required).** A test that loads the page and presses the button in one build passes with the old button too. `signInStartIssues` reads the hub's source for a sign-in that is still a Server Action, and runs the hub's real route and Auth.js config through the library itself, with no network, a start that fails included:

```ts
// tests/auth/sign-in-start.test.ts
import { expect, it, vi } from "vitest";
import * as library from "@auth/core"; // what next-auth is built on; already installed with it
import { collectSourceFiles } from "@sequel/foundation/testing/scrollers";
import { signInStartIssues, type SignInStartWiring } from "@sequel/foundation/testing/sign-in-start";

type SignIn = Parameters<SignInStartWiring["setSignIn"]>[0];
const hub = vi.hoisted(() => ({ config: null as unknown, signIn: null as unknown }));
vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    hub.config = config;
    return { auth: vi.fn(), signOut: vi.fn(), handlers: {}, signIn: (...args: Parameters<SignIn>) => (hub.signIn as SignIn)(...args) };
  },
}));

it("the sign-in button works in a tab left open across a deploy", async () => {
  // Made-up values in the shape the hub's settings check accepts, so its provider is registered.
  vi.stubEnv("AUTH_MICROSOFT_ENTRA_ID_ID", "00000000-0000-4000-8000-000000000001");
  vi.stubEnv("AUTH_MICROSOFT_ENTRA_ID_SECRET", "for~this-test-only-0123456789abcdefghijkl");
  vi.stubEnv("AUTH_MICROSOFT_ENTRA_ID_ISSUER", "https://login.microsoftonline.com/00000000-0000-4000-8000-000000000002/v2.0");
  await import("@/lib/auth");
  const { POST } = await import("@/app/auth/signin/start/route");
  const files = collectSourceFiles(process.cwd(), ["app", "components", "lib"]);
  expect(await signInStartIssues({ POST, config: hub.config as object, library, setSignIn: (fn) => (hub.signIn = fn), files })).toEqual([]);
  vi.unstubAllEnvs();
});
```

A hub with a `fallback` passes the same one here. A file that has to keep a Server Action goes in `allow` with its reason; an entry nothing needs any more fails the test. It reads source text, so a sign-in action under a name of its own outside `app/auth` is not seen, a hidden field filled from an expression or a spread is taken at its word (only a plainly empty value is reported), and it does not look at `proxy.ts`.

**4. The proxy: nothing to do** for a hub that already has `export default bypassOnSignOut(auth(…))`. The pin alone adds the new address to what it skips. The library's own cookies ride on the route's answer, the page to come back to among them, and Auth.js's proxy wrapper writes that same cookie; one layer writes it, never two. The address is public like the rest of `/auth/`; a hub test that lists its public routes gains `/auth/signin/start`.

**What is not covered.** Only a tab loaded **after** the deploy that carries this is protected: one loaded before it still holds the old button and needs one reload. The same after a roll-back: a page from this release posts to an address the older release does not have, so it needs one reload too.

**Sign Out changes with the pin, by a little.** Both routes now ask one question about where a press came from. For Sign Out that means a press the browser's `Origin` places on another site is refused also where the browser sends no `Sec-Fetch-Site`. The hub's own address is read from `AUTH_URL` (or the older `NEXTAUTH_URL` where that is not set, as Auth.js reads it), and a hub with neither sees no change. The hub's own Sign Out button works as before, with one limit: on an address of the hub's other than the one in that setting, in a browser that sends no `Sec-Fetch-Site`, where the route sees only the deploy's own host, Sign Out does not go through, and the person lands on the front page still signed in at that address.

**After the deploy.** Sign in from a private window by way of a link to an inner page, and land on that page: the order of the proxy's cookies can only be seen on Netlify. After the *next* deploy, press the button in a tab that was open on the sign-in page before it.

## Adding the landing page

The band and the cards draw what they are handed. Your hub supplies the rest: a loader on the server, the counts, and the list of pages each viewer may open.

```tsx
// app/page.tsx (a server component)
import { Landing, LandingBand, LandingCardGrid, LandingCard } from "@sequel/foundation/ui";
import { greetingFor, dateInWords, landingWeek, landingShortcuts } from "@sequel/foundation/landing";

export default async function Home() {
  const now = new Date(); // inside the page, per request: at the top of the module it would freeze at server start
  // ... your session, role and counts
  return (
    <Landing>
      <LandingBand hubName={APP_NAME} greeting={greetingFor(session.user.name, now)} heading="Where to Next" dateLine={dateInWords(now)} sentence="Choose where you want to work." />
      <LandingCardGrid>
        <LandingCard icon="calendar" title="Requests" href="/requests" description="Everything asked of your team."
          weekLabel={landingWeek(now).label} stats={[{ label: "Open", value: counts?.open }, { label: "Overdue", value: counts?.overdue, alert: (counts?.overdue ?? 0) > 0 }]}
          waiting={canOpen(role, "/requests") ? { count: counts?.waiting ?? 0, href: "/requests?mine=1" } : undefined}
          shortcuts={landingShortcuts(REQUEST_SHORTCUTS, (s) => canOpen(role, s.href))} />
      </LandingCardGrid>
    </Landing>
  );
}
```

- **Work out the greeting and the date on the server** and pass them in as text. Nothing in the browser reads the clock, so the page cannot differ between the server and the browser. The clock is Central unless you pass a time zone.
- **Counts only, never names.** A card carries numbers and fixed labels. The viewer's name in the greeting is the only name, note or identifier on the page: `greetingFor` reads it with `greetingNameOf` (v0.46.0), so it is the first name, or "Dr. Anderson" where the display name opens with a physician credential ("MD Anderson"), or the record's title and surname where a title and one credential follow the comma ("Avery, Dr. MD" → "Dr. Avery", v0.46.4), and a hub that greets with `greetingFor` gets this from the pin bump with no change of its own. A hub that builds its own greeting line calls `greetingNameOf`, not `firstNameOf`.
- **Scope each number to its viewer.** A count is what the destination's own list would show that person, worked out with the list's own rule and under the word the list uses for it.
- **A count that cannot be read never fails the page.** Catch the failed read in your loader and pass `null` (or leave the number out): the card shows without it, and without the whole "This week" block when no number could be read.
- **A number that needs the viewer takes `alert: true`.** The box turns red with a ⚠ before its label, and a screen reader hears ", needs attention" after it. Set it from the count (an overdue or uncovered count above zero), never for a number that is merely large.
- **The waiting line only where the viewer may open its queue.** Pass `waiting` under the same page rule as the shortcuts; a count of zero draws nothing.
- **Several queues: a list of lines (v0.47.0).** `waiting` also takes a list, `waiting={[{ count: 3, href: "/requests", label: "decisions waiting for you" }, { count: 1, href: "/swaps", label: "swap waiting for you" }]}`, and draws one link per line. In a list the link is named "count + label" for a screen reader, so the label leaves the number out; a line without a label reads `waitingWords(count)`. From v0.47.1 those default words group thousands as the badge does ("1,500 items waiting for you"); under 1,000 they are unchanged, and a `label` of your own is drawn exactly as you wrote it, so a hub that passes one for the single form sees no change. A single `waiting` object is drawn and named as before. **Moving from one `waiting` object to a list, take the number out of your `label`**: a single line is named by its label alone, a list line by "count + label", so `label: "3 decisions waiting for you"` in a list is spoken "3 3 decisions waiting for you".
- **A count that exists but cannot be shown is `null` with words, never zero.** `{ count: null, href, label: "Requests may be waiting for you" }` draws an outlined "?" badge and your words (too many to count, or the read failed and you know the queue is not empty). `null` without a label draws nothing.
- **Shortcuts only where the viewer may open the page.** Run your list through `landingShortcuts(list, allowed)` with your hub's own page rule; it keeps three at most.
- **The mark has no words of its own.** Pass `mark={{ label }}` only with words your data can back ("Your Current Role"), never a visit nobody recorded.
- **Two marks at most (v0.47.0).** `marks={[{ label: "Your Current Role" }, { label: "Opened Last", glyph: "return" }]}` draws them in the order given (`mark`, when also passed, comes first; the third and later are left off, `LANDING_MARK_MAX`). `glyph` is `"check"` (the default, ✓) or `"return"` (↩) and is hidden from readers; `explained` is the tooltip and the sentence a screen reader hears. A mark stays on one line, so keep it to a few words: on a phone two marks sit one under the other. A mark with an empty label is not drawn.
- **One h1.** The band's `heading` is the page's h1 and each card title is an h2, so the page around them adds no h1 of its own. Labels are Title Case.
- A card takes `data-*` attributes and event handlers (a hub that sets something before following a card's links reads them from the grid), and takes no `className`.

## Adding the Claude connector

The connector lets a person ask the hub's read tools from their own Claude. The hub is its own OAuth server, so Entra needs no change. Nothing can be changed from Claude: every tool is read-only. Project Hub has the first working copy; port from it.

**Your hub supplies three things to `createConnectorGrants`** (from `@sequel/foundation/connector/server`):

- A `GrantStore`. One row per connection, tokens kept only as SHA-256 hashes. `update` writes only while the row's `version` still matches, and bumps it. `touch` counts a call and leaves `version` alone. The three ends touch only live rows (`isGrantLive`, written as a where clause) and return the rows they ended. `createMemoryGrantStore()` is the reference and the test store.
- An `IdentityAdapter`. `signInAllowed(email)` (your domain allow-list) and, optionally, `hubRoles(addresses)`. Read hub roles only, never an Entra claim. With `hubRoles`, a connection whose chosen role is gone ends. A failed lookup answers "retry" and ends nothing.
- A `NoticeAdapter`. `audit(event)` writes your audit row. `tell(ended, reason)` sends the bell and email, worded by `noticeFor`. The module audits first, then tells. It never tells about the person's own end, and a failed notice is logged, never thrown.

**Routes** (defaults in `DEFAULT_CONNECTOR_PATHS`):

- `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-authorization-server`: `protectedResourceMetadata` and `authorizationServerMetadata`.
- `POST /api/connector/register`: `checkRegistration`, then `registrationResponse`. It writes nothing.
- `/connect/authorize`: the consent page, on the hub's own address, behind sign-in, never framed. Run `checkAuthorize`, name the person, warn about links sent by others, ask for a role the person holds and a company-account confirmation (`companyAccountLabel`). Its Allow post runs the member check when one is set (`members.membership`; `"not-member"` and `"unavailable"` refuse), calls `createGrant` and redirects with `withParams`. Send a refusal back to the page with `consentPath`.
- `POST /api/connector/token`: `exchangeCode` or `refresh`, answered with `tokenResponse`.
- `POST /api/mcp`: `verifyAccessToken(token, { resource: <this endpoint's MCP address> })` (a token issued for another hub's endpoint is refused), then `answerMcp` inside `runAsConnector`. Answer a bad token with 401 and `bearerChallenge`; a `retry` answer (the sign-in check couldn't run) is a 503, never an ended connection. Pass `onToolError` to log a tool that throws (its name only); the model gets a fixed "didn't work" line. GET and DELETE answer 405.
- A Connections page: `listGrants` and `endOwnGrant`, plus the admin ends.

**Proxy.** Let through exactly what `isConnectorOpenRequest(method, path)` allows. The consent page and its post stay behind sign-in.

**Auth.** Wrap your `auth` with `scopedAuth`, so a bare `auth()` call inside `runAsConnector` answers with the connected person. Every role, scope and page rule then reads from your database as it does for a browser.

**Environment:**

- `CONNECTOR_ENABLED`: true, 1, on or yes switches it on. Off by default.
- `AUTH_SECRET`: signs the client ids. Without it the connector stays off.
- `CONNECTOR_ORIGIN`: optional. Only http on localhost or https on a `*.netlify.app` host is used. Otherwise the address is `https://<SITE_NAME>.netlify.app`, never the custom domain, which Cloudflare fronts.
- `CLAUDE_COMPLIANCE_API_KEY` and `CLAUDE_ORG_ID`: optional. With both set, `claudeMemberCheckFromEnv` checks that the person holds a seat in the company's Claude. The key needs a scope that also reads the organization's chats, so most hubs leave it off. Unset, the check answers "not-configured" and the hub's own checks decide.

Test on a draft deploy before switching it on.

## House rules

- **One app, one entity — asked first.** Before naming or building anything, settle which entity the app serves (Sequel Ortho, Fox Valley Orthopedics, OrthoNebraska). Never mix entities' logos or colors in one app, never hand-pick a brand hex, and write names exactly as `ENTITIES[k].writtenForms` gives them ("OrthoNebraska" is one word). [brand/BRAND.md](brand/BRAND.md) has each guide's rules.
- **Read the three docs first.** [DESIGN-CONVENTIONS.md](docs/DESIGN-CONVENTIONS.md) (the UX rules that make Sequel apps feel like one product — including §3's post-action feedback rule and §5's navigation patterns), [DECK-CRAFT.md](docs/DECK-CRAFT.md) (everything we learned generating board-quality decks), and [AI-CRAFT.md](docs/AI-CRAFT.md) (the demo-to-production rules for AI features) will save you weeks.
- **At the v0.60.1 pin (the floating Save row keeps the focus clear).** Nothing to wire and no prop changed. Check in a browser, on one long form that uses `FloatingSaveBar` or `SectionSaveBar float`: (1) with the form clean, put a field at the very foot of the window with the keyboard and type: the field and its hint end 8px above the row (after a click the move comes half a second later: nothing moves during a press); (2) a refused save that names the focused field: its error is above the row; (3) with the form unsaved and the last field focused, scroll to the form's end and back up: the page goes where it is scrolled. A hub that measures the row itself to scroll a field clear (its own `scrollBy` after a refused save) can delete that code; left in, the two agree. A browser test that expected the page at an exact scroll position after a first change or a refused save near the row may need its number changed, and a unit test that fakes `ResizeObserver` and takes "the last one made" still gets the one that follows the bar's height. **Not changed:** focus arriving on a button inside the held row (Tab to Save) can still move the page, by the browser's own rule; a hub that works round that keeps its code. DESIGN-CONVENTIONS §3 "The Save row follows you…", items 3 and 8, has the rule and its limits.
- **At the v0.60.2 pin (the top bar and file links).** Put the marker on every link whose answer is sent as an attachment (`Content-Disposition: attachment`), `<a href="/api/…" {...NAV_PROGRESS_OFF}>` (from `@sequel/foundation/ui`; it is `data-nav-progress="off"`, and works in a server component); never add `download` for this. Never mark a file the browser shows in the tab (an inline PDF or image): open that one in a new tab with `target="_blank"`, which the bar and the guard already leave alone. The reason for not adding `download`: a refused download then saves the sign-in page as if it were the file (measured on the Incident Hub). Until a hub does, nothing breaks: the bar runs for about 15 seconds after each such download, as before. It is read on a plain `<a>` only: a Next `<Link>` starts the bar from the router, so a file link is an `<a>`. Never put the marker on a `<Link>` (it does not stop the bar there) or on a plain link to a page (it takes away the bar that page needs); on either it turns off the unsaved-edits question. `UnsavedLeaveGuard` leaves a marked link to the browser, as it does a `download` link: no dialog of ours, and when an attachment comes the edits stay on screen. If the answer is anything but an attachment (a sign-in page, an error page, a JSON error), the page unloads, and only the browser's own "Leave site?" protects the edits, which exists only where the editor also registers `useUnsavedGuard`; there the browser asks at every press of a marked link while edits are unsaved, a good file included (seen in Chromium; it does not ask for a `download` link); the v0.60.3 pin ends that, so take that one before marking links on a page with an editor. `ExportBar` carries the marker already. At this pin `SessionWatch` counts only an `<a download>` click as activity and `ExportBar` keeps its `download`; both change at the v0.60.3 pin, next. DESIGN-CONVENTIONS §3 "Navigation shows pending state too".
- **At the v0.60.3 pin (`ExportBar` without `download`).** Nothing to wire. `ExportBar`'s Excel link keeps the marker and no longer has the `download` attribute, and `SessionWatch` counts a click on a marked link (the link's own `data-nav-progress`, exactly `"off"`, to this hub's own address) as activity just as it counts one on an `<a download>`, which still counts. What a hub gets: an export pressed after the session has ended no longer saves the sign-in page as the file; the browser goes to the sign-in page. This was seen in Chromium with the answers made up on the machine, not on a hub: what a refused `download` saves was measured on the Incident Hub, and that a hub answers `ExportBar`'s press with its sign-in page is read from the code. What to check: (1) **every address handed to `ExportBar` as `xlsxHref` must answer the file with `Content-Disposition: attachment`.** Without `download` the browser goes by the answer: with no such header a type it can show (text, HTML, JSON) opens in place of the page, and the file's name is lost. (2) A test that finds `ExportBar`'s link by `download` (`a[download]`, `toHaveAttribute("download")`) no longer finds it: look for the link's address or name. (3) With nothing unsaved, an answer that is a refusal or a failure (a 403, a 500) now takes the place of the page and shows what the route wrote; with `download` the page stayed. A hub that fetches its own downloads (the Project Hub's `DownloadGuard`) is not affected. **A marked link on a page with unsaved edits:** where the editor registers `useUnsavedGuard`, a plain press now opens the answer in a new tab for that press, `ExportBar`'s link included: the browser no longer asks "Leave site?", a file is saved and Chromium closes the tab, and a refusal (the sign-in page, an error) shows in the new tab while the page keeps its edits. So a hub may mark its file links on such pages too. Limits: Chromium only was seen (another browser may leave an empty tab open); a hub shown in a frame that forbids new tabs would open nothing; an editor that registers only `UnsavedLeaveGuard` gets none of this, and a refusal there unloads the page with no question; a press whose click a handler stops (`stopPropagation`) opens in the same tab, and the browser asks as before; with nothing registered as unsaved, a press of `ExportBar`'s Excel link while Sign Out is waiting for a save hides a refusal of that save that comes after it: the person is signed out with no word (DESIGN-CONVENTIONS §4, "What it does not cover"). DESIGN-CONVENTIONS §3 "Navigation shows pending state too".
- **At the v0.60.4 pin (notes only).** Nothing to wire: no code of the package changed. Two things a hub does in that pin's pull request:
  1. Add `X-Content-Type-Options: nosniff` to every response, in the three places DESIGN-CONVENTIONS §4 names, wherever it is not there: (a) in `next.config`, `async headers() { return [{ source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }] }]; }`, beside any rule the hub already has; (b) on the answers the hub's proxy makes itself (the redirect to sign-in, the signed-out 401), set on that response in the proxy; (c) in the hosting platform's own headers file, for every path, for the files its network serves without the app. Then look at the answers of a page, an API route and a file, on the built app: each carries it. That look shows (a) only, because on the built app one server answers everything; a unit test of the proxy's refusals holds (b); (b) and (c) on the platform are shown only by a deploy. On one hub's deploy the header was present on the answers of both kinds that were asked (v0.60.5; a header check by the coordinating session that the owner allowed on 2026-12-28: six unauthenticated GET requests, five read for their headers and one that fetched the sign-in page's body to find a build file's address, whose headers were not recorded): all five carried it, the proxy's signed-out 307 for a guarded page, the proxy's signed-out 401 for a guarded API route, the sign-in page (200), one file under `/_next/static/chunks/` (200, with a cache status naming the platform's edge), and a guarded page's address with a closing slash, which the proxy answered with its 307. The check read only whether the header was there, not which of the three places set it (§4). Not checked there: an image resized under `/_next/image`, Next's bare 500, any signed-in page or signed-in API answer, and whether Next's path-tidying 308 occurs there for a doubled slash or for a path the proxy lets through. A hub still reads its own deploy. Two answers are known not to carry it (Next's own path-tidying 308, seen under `next start`, and on the platform a resized image under `/_next/image`): §4 has both, with the others found since, and the hub's check names the first as an exception. A platform function of the hub's own that answers a browser sets the header itself. A route that serves stored or uploaded bytes also sends `Content-Disposition: attachment`, unless the server found, from the bytes, a type on its short allow-list (DESIGN-CONVENTIONS §4 "A browser runs only what the hub says a response is").
  2. If it has a browser check that reloads, leaves or closes the page while Sign Out waits, read "A check of the sign-out a page sends as it goes" (under "Sign Out waits for a save" above) and change the check to match.
- **At the v0.60.6 pin (the browser check's server keeps its connections for the whole run).** In `playwright.config.ts`, add the keep-alive flag to the `next start` of the `webServer` command, and nowhere else: `import { keepAliveFlag } from "@sequel/foundation/testing/browser";` then ``webServer: { command: `npx next start -p 3100 ${keepAliveFlag()}`, … }`` (the hub's own command and port, with the flag after `next start`'s other arguments; it is the text `--keepAliveTimeout 3600000`). Never put it on the deployed app's start command. A hub whose check already starts its server with a keep-alive timeout longer than the run changes nothing, or takes the shared value so the number is written once. A hub that retries its link check's GET (`maxRetries`, or a try/catch that asks again) takes the retry off when it adds the flag. A hub whose own test holds the text of its `webServer` command changes that test in the same pull request. Never answer such a failure with a retry, and never weaken `failOnFlakyTests`. DESIGN-CONVENTIONS §8 has the rule, the cause as measured and the cost. *An engineering choice, not an owner ruling.*
- **At the v0.61.0 pin (the first theme stamp without a flash; a scan reads the page at rest).** *Engineering choices, not owner rulings.* Nothing to wire for the stamp: it is inside `ThemeToggle` and `brand/theme.css`. In the pin's pull request: one change to the browser check (1 to 3) and one look at a page (4):
  1. In every helper that runs an axe scan, wait for the page to be at rest before axe reads: `import { waitForPageAtRest } from "@sequel/foundation/testing/a11y";` then `await waitForPageAtRest(page, THEME_STORAGE_KEY);` on the line before `new AxeBuilder({ page })…analyze()`. The key is the app's theme key, the one the check hands `themeInitFor`. Where a scan stored no theme (the Browser mode), pass the theme the check expects, `{ mode: "dark" }`, or leave it out and either stamped theme counts. It changes nothing on the page, and it fails with Playwright's timeout when the page never comes to rest, which is a finding: read it, do not lengthen it.
  2. An app that already has a hand-written wait of the same kind (the theme on `<html>`, no `CSSTransition` running) may keep it and move to the shared one later. An app that answers a one-frame contrast failure with a retry, a weaker contrast rule, a flaky-test setting, reduced-motion emulation or an injected `transition: none` takes that off when it adds the wait (DESIGN-CONVENTIONS §8 "A scan reads the page at rest" has the measurements).
  3. Nothing else changes for a check: the inline script's text is the same, a page the script stamped gets no new attribute, and a click on the toggle fades as before. A unit test of the app's that renders `ThemeToggle` in dark on a document with no `data-theme`, and replaces `requestAnimationFrame`, sees `data-theme-stamping` on `<html>` until two frames have run.
  4. Open the app's own not-found page in dark mode, on a production build, and see that its buttons are dark with no fade; say in the pin's notes that it was seen, or that it was not. The measurement behind this release was made in one app (next item), so each app confirms its own.
  - **What a person newly sees.** In dark mode, the buttons of a not-found or no-access page that Next drew in the browser are no longer drawn in their light colours and faded to dark; they are dark from the first frame they are in. Nothing changes in light mode, on a page the server drew, or when the person switches the theme. Say so in the pin's notes. *What this rests on:* this package's own check page, and one real Next 16.2.10 app of the family in headless Chromium (off-colour frames in 39 and 40 of 50 dark loads of its not-found and no-access pages before, 0 of 50 on both after, in two runs). DESIGN-CONVENTIONS §1 "The first stamp on a page drawn in the browser…" has the record and its limits: computed styles, not painted pixels; three files laid over an older release; no Safari or Firefox.
- **At the v0.62.0 pin (the browser check sends nothing).** *Engineering choices, not owner rulings.* Nothing changes for a person using the app, and nothing in the package's shipped screens. In the pin's pull request, for every app that has a browser check:
  1. List every setting the app's code reads that can switch a send on (email, text messages, alerts, a webhook, a job's token): the mode switches with the word that turns each off, and the providers' settings. Read the code for them (`process.env`), not the runbook.
  2. Build the object in one file on the check's side, for example `e2e/no-send.ts`, which no app code imports: `import { noSend } from "@sequel/foundation/testing/no-send";` then `export const sends = noSend({ off: { MESSAGE_MODE: "off" }, blank: ["PROVIDER_TOKEN"], prefixes: ["PROVIDER_"], quiet: ["DIRECTORY_ID", "DIRECTORY_SECRET"] });`. `off` is a mode switch and its safe word; `blank` is a provider's setting; `prefixes` is the start of a provider's names, for one nobody listed yet (list the names the app reads on `blank` too); `quiet` is a setting that sends nothing by itself, blanked and never a reason to refuse (the directory registration's). An app with a mode switch checks that its code reads the safe word as off, and a blank provider setting as not set.
  3. Wrap the environment of **every** server the check starts: `webServer: { …, env: sends.withEnv({ … }) }`, and `spawn(…, { env: sends.withEnv({ ...process.env, … }) })` in each file that starts one of its own. Nothing is spread after it. Keep `reuseExistingServer: false`: a server that is already running has neither lock. A server whose check signs in against a stand-in for the identity provider passes the made-up values as the second argument, `sends.withEnv(env, { DIRECTORY_ID: "stand-in" })`: it takes names on `quiet` only. A check that shows directory results answers that request in the browser.
  4. Refuse in `playwright.config.ts`, before `defineConfig`, passing the app's own folder, the one with its `package.json`, where `next start` runs and reads the env files (`__dirname` when the config stands there): `const refusal = sends.refusal(process.env, __dirname); if (refusal) throw new Error(refusal);`.
  5. Hold it with a unit test: the list against the names the app's code reads; each server's environment (the loaded config's `webServer.env`, and the text of each file that starts another); and the refusal, by loading the real config with a value in the environment and with one in an env file. In that test hand `refusal` a temporary folder with a `package.json` in it in place of the app's own (replace `e2e/no-send` for the load, with `refusal: (env) => sends.refusal(env, folder)`), so the test never reads a developer's env files.
  - An app that already wrote this by hand may keep it, or move onto the helper later. Moving may change what is refused (this one refuses on a prefix, on a typo in a mode switch and in the env files): read the four lists' meanings first.
  - Never take the refusal out, or a name off the list, to get past it on one machine: do what the message says for that setting. The CI job that runs the check should hold none of these settings; if the refusal fires there, that is a finding.
  - DESIGN-CONVENTIONS §8 "The browser check sends nothing" has the rule, the reason and the limits: a text pattern and not Next's loader; a setting the app never listed is not known; a value written into the build is not covered, so build for the check with the settings off too; the deployed app is not covered.
- **At the v0.62.1 pin (the second post of a held Sign Out never ends a new sign-in).** *Engineering choices, not owner rulings.* **The pin alone does not cure this: step 1 does.** An app that skips it behaves as before: in a rare order (a late answer, then a sign-in within moments of a Sign Out that had to wait) the person who signed in lands on the plain sign-in page and signs in once more. Nothing else is lost.
  1. In `app/auth/sign-out/route.ts`, pass `signOutRoute` the setting `leftover: { getToken, secret, recordEnded: recordSignOut(store) }` ("Making Sign Out hold", step 2, has the file). `getToken` is the library's (`next-auth/jwt`); `secret` is the very value the app passes to the library, a list included; `store` is the app's own list of ended sessions. An app with no such list passes `recordEnded: null`; one that has a list must not: its "ended sessions" test (`endedSessionIssues`) says so. Export the route's `POST` as it is, not a function around it.
  2. Run the app's "Sign Out holds" test (`signOutHoldsIssues`). **It fails at this pin until step 1 is done**, and says so. With `refused` it also sends the route both kinds of session, sealed as the library seals them, and says when the secret or the reader does not open the app's own cookie. No change to that test is needed. An app with a list runs its "ended sessions" test too: it needs `AUTH_SECRET` set before the app's files load ("Ending a session on the server", step 7), and says so when it is not. (The test calls `recordEnded`: an app whose test stands in for its store already needs nothing.)
  3. Search the app's tests for `page-went` and for a 303 expected from a sign-out sent as the page goes. The page now sends `?page-went=posted` after its form and `?page-went=1` when a tab closes during the wait, and a request that changes nothing is answered 204, not 303.
  - An app with a session cookie of its own, not Auth.js's, has nothing to pass: such a request acts there as before.
  - An app that gave Auth.js's cookie another name (`next-auth.session-token`, say) goes back to the library's own, `authjs.session-token`, before step 1: with another name the route opens nothing, and such a request acts there as before. The "ended sessions" test says so. The "Sign Out holds" test says so only when it is given `refused` with a `sessionCookie` under the app's own name; an app with no list and no `refused` is told by neither. Everybody signs in once more when a cookie's name changes.
  - **Who stays signed in.** Only the person who signed in after the Sign Out. The session that was signed out stays refused in that browser and is on the app's list. End Sessions, the list and the seven days are as they were.
- **Saves stay in place, disabled until dirty.** A successful save never navigates away (toast + SaveState chip confirm in place; redirects are for create flows), Save buttons disable until the form actually changed, and on a form long enough to scroll the commit row follows the user while there is something to save (`FloatingSaveBar`, or `SectionSaveBar float`, v0.50.0) — §3's save conventions, with the code in `ui/SectionSave.tsx`.
- **List filters take several values.** A filter bar's set-valued filters (entity, type, priority, sponsor, status) are `<MultiSelectFilter>`s, chained with `passesMulti`: OR within one filter, AND across filters, nothing ticked = off. §3 in DESIGN-CONVENTIONS.md.
- **List filters are remembered.** Every control in a filter bar (search box, filters, sort, group-by, on/off flags) is `useRememberedState("<list>.<control>", initial)` instead of `useState`, and the bar has a **Clear Filters** button whenever anything is set. Opening an item and coming back shows the list as it was left. §3 in DESIGN-CONVENTIONS.md.
- **Popovers stay on screen.** Every menu, bell or popover panel takes `useFitInViewport(open)`'s ref so it never opens off the edge of the window, at any width. §3 in DESIGN-CONVENTIONS.md.
- **Dropdowns over 12 items are searchable.** Render any select whose list can grow (people, projects, entities, sites) as `<AdaptiveSelect>` — it stays a native `<select>` up to 12 options and becomes the fuzzy `SearchCombobox` beyond that, automatically. Hard-coded enums stay native. The `id` you pass is the one to focus after a refused save in both renderings (since v0.49.3: the search input, or the chosen card's Change button). §3 in DESIGN-CONVENTIONS.md.
- **Every action confirms; no page dead-ends.** Mutations pop a `toastSaved` confirmation — with an action link (`{ action: { label, href } }`) when there's a natural next step, or `toastUndo(message, restore)` when the action is reversible — and every leaf page links onward. Before shipping a PR that adds or moves a screen, run the §5a nav/flow review checklist in DESIGN-CONVENTIONS.md.
- **An in-flight button says busy.** A button whose request is on its way uses `<Button busy>` or sets `aria-busy` next to `disabled` — never `disabled` alone. From v0.30.0 a disabled button that isn't busy turns grey (a neutral zinc ground, muted label), so after taking this pin a `disabled={saving}` control without `aria-busy` greys out while it saves: grep your app for `disabled={saving` / `disabled={busy` / `disabled={pending` on `buttonClasses` or `Button` and switch them to `busy` (or add `aria-busy`). §1 in DESIGN-CONVENTIONS.md.
- **Never copy foundation code into your app.** To change anything shared, make the change in this repo with a version bump (CI tags the release on merge), then bump the pin in each app with `scripts/pin-foundation.sh <app-dir> vX.Y.Z`. That's what keeps every tool consistent.
- **At the v0.62.2 pin (four messages, the notes check and the slim script).** Nothing to wire, nothing a person using the app sees, and no reason to pin by itself: take it with the next release you want. `claudeMdIssues` now also reports an entry of `docs/claude/` that has two index lines in `CLAUDE.md` (until then only a missing one): keep one of the two. *An engineering choice, not an owner ruling.*
- **Pin a tag, not main.** Your `package.json` references a version tag (e.g. `#v0.62.2`), so foundation changes never reach your app until you choose to take them.
- **AI calls follow the pattern.** Models come from configuration (`modelFor` + `withModelFallback`), input passes the gate (`gateLlmInput`) before the call, responses stream with progress stages (`streamJob` / `consumeLlmStream`), structured output passes the contract (`parseLlmJson` + your type guard), errors are typed, and every call has a time budget. The template's `ai-demo` route is the reference. Before an AI feature reaches beta, it passes the 5-gate audit in [AI-CRAFT.md](docs/AI-CRAFT.md) — identity-filtered retrieval, a golden eval set (`runGoldenSet` + your cases), a rendered failure path, known unit economics with the route metered (`checkRateBudget` + your store), and replayable traces (`startLlmTrace` + your sink).

## Links

- [sequel-foundation](https://github.com/SequelOrtho/sequel-foundation) — this package + the three convention docs
- [sequel-app-template](https://github.com/SequelOrtho/sequel-app-template) — the new-app starter (GitHub template repo)
- Live examples: [Project Hub](https://sequelorthoprojects.com) and the [Acquisition Hub](https://sequelorthoplaybook.com) both run on the foundation in production.

*Questions or a change you need in the shared layer? Bring it to the platform owner — small foundation releases ship same-day.*
