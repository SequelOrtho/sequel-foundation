# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Where the rulings are (read this first)

This file is the part every session loads. Its long entries live under `docs/claude/`, moved word for word, because a session cannot load a very large CLAUDE.md beside its work. One index line stays here in each entry's place, in the same order: the entry's first words, cut short, ending `→ `name``, which means the file `docs/claude/name.md`. *The layout is an engineering choice, not an owner ruling.*

- **Those files bind exactly as this one does.** "A ruling in this file", here, in the skills and in a review, includes them. An index line is a pointer, never the rule. A code comment, test or document that cites "CLAUDE.md" for a rule means this file and those files together.
- **Before you plan, build or review a change, read the entries it touches, whole.** Scan the index lines in the sections below, and search for the screen, route, file, model, role or message you are changing: `grep -rn -i -o '.\{0,80\}<word>.\{0,80\}' docs/claude/` (an entry can be one long line, so a plain `grep` prints pages). Then read the entry itself.
- **A new ruling or note** longer than a few lines goes in the `docs/claude/` file where its neighbours are (a new numbered file once that one passes about 100 KB), with one index line here; an entry starts at a bullet or at an unindented line after a blank line, so a paragraph that continues an entry is indented. A fact of a line or two may stay here in full. Keep this file under about 150 KB.

## What this repo is

`@sequel/foundation` — the shared platform layer every Sequel family application builds on: per-entity brand theme (Sequel Ortho `SEQ` default, Fox Valley Orthopedics `FVO`, OrthoNebraska `ON` — `brand/entities.ts`, `brand/BRAND.md`), UI primitives, UX conventions, deck/docs export kits, LLM plumbing. Consumed as a git dependency pinned to a version tag. **Read [docs/DESIGN-CONVENTIONS.md](docs/DESIGN-CONVENTIONS.md) before any UI work, [docs/DECK-CRAFT.md](docs/DECK-CRAFT.md) before deck/exporter work, and [docs/AI-CRAFT.md](docs/AI-CRAFT.md) before any AI-feature work** — they carry the accumulated family rules; new conventions land there in the same PR as the code that embodies them. **Every app serves exactly one entity, and which one is the first question when a new app is started** (template `CLAUDE.md` step 0 → `scripts/set-entity.mjs`); brand facts come from the registry, never retyped hexes or names. The `/ai-production-audit` skill (`.claude/skills/`) runs AI-CRAFT's 5-gate scorecard against an app; it is stack-aware (Postgres/Neon vs Azure SQL / MS SQL, Netlify vs Azure), so audits stay valid as hubs migrate infrastructure. The `/foundation-release` skill runs the release flow below end to end (version-bump PR → auto-tag → fleet pin-bump PRs).

## Commands

- `npm test` — vitest (node env by default; component tests opt into jsdom with a `// @vitest-environment jsdom` pragma).
- `npm run typecheck` — tsc. CI runs both plus an iCloud-conflict-copy guard; keep them green locally before pushing.
- `npm run check:browser` — the floating Save row in headless Chromium. Local only: Playwright is not a dependency, so CI does not run it. `node scripts/theme-stamp-browser-check.mjs`: the first theme stamp, likewise.

## Releasing

The version bump **is** the release. Everything else is automatic or scripted (`/foundation-release` skill).

1. **One PR** carries the code, tests, and every doc surface: the README contents table, the ADOPTING.md "what's in the box" row (and layout step if wiring changed), and the DESIGN-CONVENTIONS entry when the change is a convention.
2. **Version in the same PR**: bump `package.json` `"version"` (patch = additive prop/fix, minor = new primitive or convention, major = breaking) and the `#vX.Y.Z` pin examples in README.md/ADOPTING.md.
3. **Squash-merge** (history convention: one-line `type(scope): subject (#N)`). The `tag` job in `.github/workflows/ci.yml` then cuts `vX.Y.Z` as a GitHub Release on the merge commit whenever `package.json`'s version has no tag yet (idempotent; a merge without a bump is a no-op). Confirm with `git ls-remote --tags origin vX.Y.Z`.
   - **A release pull request is reviewed like any other here** (since v0.53.1; "The review gate" below). Once this repository's ruleset requires `independent-review`, it merges only with a finished review record on its exact head. Until that ruleset exists a red or missing status does not block anything: look at the setting, and do not merge on red or missing either way. **Here the status comes from comments only** (since v0.53.2; "The review gate" below): after every push, the record or its merge-main delta comment must be posted before the new head has any status.
   - **The auto-merge order** (the session's process rule since v0.53.1, an engineering choice, not an owner ruling; here and in every hub's pull requests, pin-bumps included): open the pull request with auto-merge **off**; run the `sequel-hub-independent-review` skill and post the record; switch auto-merge **on** only once `independent-review` and `test` are green on the exact head (in this repository a new head has no status until a comment is posted); switch it **off** before any push to such a pull request, and back on only when the new record is green on the new head. While the rules that apply to the default branch (`gh api repos/<owner>/<repo>/rules/branches/main`) do not list `independent-review`, leave auto-merge off and merge by hand after green, because auto-merge would wait for `test` alone. That is this repository's case until the owner creates its ruleset. The hubs' rulesets required `independent-review` as read on 2026-12-19; look before relying on it.
   - Remote Claude Code sessions cannot push tags or delete branches (the git proxy limits pushes to work branches) — that is why CI tags. If the job ever fails, the owner fallback is `git tag vX.Y.Z <merge-sha> && git push origin vX.Y.Z` from a local clone, or a Release from the web UI targeting main.
   - Interim trick while a tag is missing: pin apps to the **full merge-commit SHA** (`github:SequelOrtho/sequel-foundation#<40-char sha>`), then swap the spec to `#vX.Y.Z` later — the lockfile's resolved SHA does not change.
4. **Fleet pin-bumps** go through `scripts/pin-foundation.sh <app-dir> vX.Y.Z`, which runs the explicit `npm install "@sequel/foundation@github:…#vX.Y.Z"` and fails unless the lockfile re-resolved to the tag's SHA. A plain `npm install` after a hand-edited spec reports "up to date" and silently keeps the old SHA. A hub that has the review gate's caller (`.github/workflows/review-gate.yml`) pins the same release there: move that one line by hand in the same pull request, only to a release that has the gate (v0.38.0 or later), and only after checking that the tag names the release's merge commit on `main` (the two commands in docs/REVIEW-GATE.md, "Adding it to a hub" step 1: fetch `main` and every tag into a namespace of their own, then `git merge-base --is-ancestor` on the exact tag).
5. **Rulesets require up-to-date branches**: a green PR whose branch is behind main is refused with "Required status check 'test' is expected" — merge `origin/main` into the branch (merge commit, never rebase a shared branch), let CI re-run, then merge. The new head needs its own review coverage too: a `merge-main` delta on the record whose `to` is the full 40-character merge SHA, or a fresh round; otherwise `independent-review` is red. **Switch auto-merge off before pushing anything to an approved pull request (the merge of `origin/main` included), and back on, or merge by hand under the order in step 3, only once the new record is green**: on 2026-12-19 the Project Hub's #792 auto-merged while its status was red, because its ruleset had no target branch and auto-merge had been left on.

## The review gate

`independent-review` is a commit status every hub, and since v0.53.1 this repository (from comments only since v0.53.2), sets on its pull requests: green only when a finished independent review record covers the exact head. The rules live here once ([review-gate/review-gate.mjs](review-gate/review-gate.mjs), `tests/review-gate.test.ts`), hubs call the reusable workflow [.github/workflows/review-gate.yml](.github/workflows/review-gate.yml) from a copy of [review-gate/caller.yml](review-gate/caller.yml) pinned to an exact release tag. That pin is safe only because release tags (`v*`) are protected by a tag ruleset that blocks updating and deleting them (owner, 2026-11-10: "yes I want protected v* tags", then "I added the tag ruleset"; a repository setting that cannot be seen from the code — look before relying on it, and keep its bypass list empty). The ruleset does not stop a release's tag being created early on another commit, which is why the pin is checked against the release's merge commit each time it moves: the called job holds a token that sets the hub's review status. A first version of this release carried scripts to install and move the pin; three review rounds each found a new defect in them, and the owner chose to drop them ("drop the tooling and pin by release tag"). **[docs/REVIEW-GATE.md](docs/REVIEW-GATE.md) is the whole guide** (adding it to a hub, the rules a hub's `CLAUDE.md` carries, what it cannot catch, taking it out). The workflow holds a token that can write statuses on a hub, on `pull_request_target`: never add a checkout of the calling repository or a pull request's head, an install, an input or a secret to it (`tests/review-gate-workflow.test.ts`). Never add a `cache:` to its setup step either (a cache restored on `pull_request_target` can be one a pull request's run wrote).

**Which repositories are gated.** Asked which repositories count, the owner (Mike, 2026-11-10) listed "Project-Insights, Sequel_Ortho, incident-event-hub, schduler-hub, sequel-doc-hub, sequel-app-template, missed-punch-hub, sequel-audit-hub, outreach-directory", and this one was not among them; leaving it out was recorded here as the author's reading of that list, not a ruling against gating it. That changed on 2026-12-19 (below). What the session READ on 2026-12-19, not his ruling: `zilretta-order-hub` and `Sequel-Continuity-Hub` also run the gate's caller and have a "main: independent review" ruleset; `inventory-usage-forecaster` is an empty repository.

**This repository's own pull requests are judged too (since v0.53.1).** The owner's words (Mike, 2026-12-19), in his message after the session read the fleet's rulesets: "I noticed that Foundation, Zilretta Order, and Continuity don't have independent-review in place (they probably should)"; then, asked "Do you want the foundation gated as I've described, with a pre-build pass first?": "Zilretta and Continuity are saved and yes on the foundation gated question"; then, shown two questions (an empty bypass list on the foundation's ruleset, or himself on it; outside interaction on this public repository left as it is, or limited to collaborators) and asked "do you want my recommendation on both foundation questions, an empty bypass list and no change for outside contributors?": "I will take your recommendations". That replaces the 2026-11-10 reading above for this repository. **Comments only, since v0.53.2.** This repository is public, and GitHub blocks `pull_request_target` on public repositories by default: v0.53.1's caller had that trigger, and the first gated pull request's run on it ended in startup failure (#134, run 50519181339; the run page: "GitHub restricts `pull_request_target` on public repositories by default. To allow the event trigger, configure an Actions policy."). Asked "Do you want option 2, judging the foundation's pull requests by the comment trigger only, or option 1, allowing the trigger in the repository's settings?", the owner answered (Mike, 2026-12-19): "Option 2". So here a pushed commit has **no** status until a comment on the pull request is posted, edited or deleted: post the review record, or its merge-main delta, after every push. A push usually leaves a missing status, not a red one (a comment's run queued before the push but started after it judges the new head, so it can be red); no green carries over; with the ruleset a missing status blocks the merge, without it nothing does. Never put `pull_request_target` back without the settings change he declined. **Engineering choices, not his rulings** (the design was shown to him, not asked; no objection is not a ruling): the caller is a second file, [.github/workflows/review-gate-self.yml](.github/workflows/review-gate-self.yml), the hub caller line for line except its trigger block, its job filter and its last line, which calls the reusable workflow by path (`uses: ./.github/workflows/review-gate.yml`) instead of a release tag. A comment's run loads it from `main`, and a `./` call loads from the same commit (observed at 9a0805042: run 50521882363, a comment edit on #133, already merged, loaded the gate and stopped at "Pull request 133 is closed; nothing to set"; run 50523741645, a comment on open #134, set `independent-review` to failure on its head c1decd0; a counted record and a green status are not yet seen, docs/REVIEW-GATE.md), so `main`'s caller, reusable workflow and `review-gate.mjs` judge every pull request here, including one that changes the gate (judged by the rules already on `main`). No pin moves at a release. The review tiers for this repository's own changes are in [.sequel-review.json](.sequel-review.json) (the gate, its workflows, `access/`, `session/`, the three tests that hold the gate and its tiers, and that file itself at tier 3), also an engineering choice; `tests/review-gate-workflow.test.ts` and `tests/sequel-review-config.test.ts` hold both files.

**The rulesets are the owner's, and they decide whether red blocks a merge.** On 2026-12-19, after the Project Hub's #792 auto-merged while its `independent-review` was red (its "main: independent review" ruleset had no target branch, and auto-merge had been left on), the owner attached a "main: independent review" ruleset requiring `independent-review` on the default branch of every hub that runs the gate, Zilretta Order and Continuity included (as the session read them that day; the Inventory Forecaster had no code yet). This repository's ruleset is his to create once the self-caller is on `main` (docs/REVIEW-GATE.md, "The foundation's own pull requests"), with an empty bypass list (his "I will take your recommendations" above). A session cannot see or change a ruleset from the code and does not change one: look at the setting (Settings → Rules → Rulesets, or `gh api repos/<owner>/<repo>/rules/branches/main`) before relying on it. The gate stops accidents, not a determined person with write access: docs/REVIEW-GATE.md, "What it cannot catch".

## Working with the owner

Two rules hold in this repository and in every hub (owner, Mike, 2026-12-08: "I agree with both rules."): **a pre-build pass** on every batch of his answers (acceptance criteria, then an independent agent looks for what the answers leave open, and he gets those once, up front, each with a recommended default), and **ask, or decide** (a choice goes to him only when it changes access, data kept, what staff are sent or money, cannot be taken back, or contradicts a ruling; every other choice is built to the session's recommendation and reported as decided). Production settings, secrets, production data scripts and anything sent to real staff are never "decided". Since his standing rule of 2026-12-28 a choice that has a recommendation is built to it and reported, with a few things still held back for him: his words and the session's reading are in the full copy. The one full copy is [docs/WORKING-WITH-THE-OWNER.md](docs/WORKING-WITH-THE-OWNER.md); each hub's `CLAUDE.md`, and the template's for new hubs, is to carry a short section that points to it (added hub by hub after v0.46.4; a hub without the section yet is still held to the rules). The wording of the rules is the author's; his agreement is to the rules as written there. Change them there, only on the owner's word, never in a hub's copy.

**Two things the owner has asked not to be asked again (2026-12-08).** *Greeting questions:* "I no longer want to answer questions from this ... there has been way too much effort on how a greeting should work". Do not bring him a question about how a greeting should read; a complaint from him about a specific greeting is fixed as that case. *Release-tag protection:* he confirmed the `v*` tag ruleset on 2026-11-10 ("I added the tag ruleset"), and on 2026-12-08, asked once more: "E3-confirmed please stop asking". Look at the setting where a step depends on it; do not ask him to confirm it again.

## The fleet (apps pinning this package)

A shared-behavior change is one PR here + tag, then one pin-bump PR per app, each validated with that app's `npm run build`. The template repo is part of the fleet — fix it in the same sweep so new apps inherit.

**Repo settings (owner, Sep 2026):** every fleet repo has **auto-merge** and **automatically delete head branches** enabled. So: open the PR, enable auto-merge with the repo's method (merge commit for `Sequel_Ortho` / `sequel-doc-hub`, squash elsewhere), and GitHub merges it the moment the required `test` check passes and deletes the branch — no polling, no local-clone cleanup. Confirm afterwards (`merged_at` + the branch gone). **Auto-merge does not always fire** (Sep 29 2026: a dozen green, `clean` PRs sat unmerged across four repos): when a PR reads `mergeable_state: clean` with `test` green and still hasn't merged, merge it by hand with the same method. The API refuses a merge while `test` is in progress or the branch is behind main, so a manual merge can never bypass the gate.
*Corrected 2026-12-19 (v0.53.1; the session's process rule, not an owner ruling):* the paragraph above was written when `test` was the only required check, and "open the PR, enable auto-merge" then waited only for `test`. Since the review gate, auto-merge is switched on only once the review record is posted and `independent-review` is green on the exact head, switched off before any push, and left off (merge by hand after green) where the default branch's rules (`gh api repos/<owner>/<repo>/rules/branches/main`) do not list `independent-review` ("Releasing", step 3, "The auto-merge order"). As read on 2026-12-19 every gated hub's ruleset lists it; look before relying on it. The manual-merge fallback above still holds, after green on both.

| Repo | App | Rollout notes |
|---|---|---|
| `project-insights` | Project Hub | PR template enforces the §5a checklist + full local gate (typecheck · lint · test · build); guide-regen rule applies only when the guide's prose covers the changed surface. Squash merges. Largest CI (~6 min); forms use a local uppercase `labelCls` — pass it as `labelClassName` on converted dropdowns. |
| `Sequel_Ortho` | Market Expansion Hub (formerly Acquisition Hub) | Imports UI through the `components/ui/index.ts` shim — a new foundation export used by this app must be re-exported there. Phase editors' `Select<T>` wrapper in `editors/_shared.tsx` fronts ~70 dropdowns (`EDITOR_SELECT_CLASS` / `EDITOR_LABEL_CLASS`) — change it once, not per site. **Merge commits**, not squash. |
| `sequel-doc-hub` | Document Hub | **Merge commits**, not squash. |
| `scheduler-hub` | Scheduler Hub | Squash. Header title hidden on phones — keep that treatment when touching the brand link. Apex is Cloudflare-fronted — validate live via the deploy permalink. |
| `incident-event-hub` | Incident & Event Hub | Squash. |
| `missed-punch-hub` | Missed Punch Hub | Squash. **npm 11 lockfile** — run `pin-foundation.sh` with npm 11 first on PATH (the container ships npm 10, which strips ~48–148 `libc` lines); a correct pin diff is 3 lines. Reference implementation of the in-app alerts inbox (§3). |
| `sequel-audit-hub` | Audit Hub | Squash. Apex domain is Cloudflare-fronted — validate live via the Netlify deploy permalink. |
| `sequel-app-template` | new-app starter | Squash. ADOPTING.md points here for canonical layout wiring — keep `app/layout.tsx` current. |
| `outreach-directory` | Outreach Directory | Squash. Sequel Ortho (`SEQ`). Read that hub's access rulings (owner, 2026-11-06, recorded in its `CLAUDE.md`) before a sweep changes anything about sign-in there. |
| `zilretta-order-hub` | Zilretta Order Hub | Squash. OrthoNebraska (`ON`). Read that hub's own rules before touching anything that logs, records or prints. The hub the dark-blue main button was first asked for (v0.48.0). |
| `Sequel-Continuity-Hub` | Continuity Hub | Squash. Its build bundles an offline copy (`scripts/build-offline.mjs`, esbuild) and takes the foundation's `ui/` folder by allow-list: a new foundation folder a `ui/` file imports breaks that build (the reason `dates` lives in `ui/dates.ts`, v0.53.0). Its long notes are under `docs/claude/`. |

The last three rows were added on 2026-12-19 (owner, Mike, asked whether the session should add Zilretta, Continuity and Outreach to this table: "Please add them"). Their notes are what the session read in each repository that day, not rollout experience: the commits on `main` are single-parent with `(#N)` titles, i.e. squash merges (each repository allows every merge method, so "Squash" is read from its history, not from a setting); each pinned v0.53.0 and runs the review gate's caller; and the two settings the paragraph above names, auto-merge and automatically delete head branches, were read as on for all three (that paragraph's owner statement of Sep 2026 was made about the hubs then in the table). Correct the rows after the first sweep that reaches them. `inventory-usage-forecaster` exists and was empty on that date; add it when it has code. **This repository is public: a fleet row says how to roll out to a hub, never what the hub holds or how it guards access** (the first version of two of these rows did; the independent review of the pull request caught it, and the rows were trimmed before merge).

`workers-comp-portal` is not in the fleet (owner, 2026-11-17, Mike: it "has been moved to a new organization and IP address restricted (it's being managed by a 3rd party offshore) and can be excluded going forward"). Leave it out of pin sweeps and fleet audits.

## Lessons learned (Aug 2026, HomeLink rollout)

- **Reuse the pure predicates.** `HomeLink`'s should-this-toast gating reuses `clickStartsNavigation` from `ui/nav-progress` instead of a second click-classification implementation — one tested definition of "this click actually navigates".
- **Audit the fleet before shipping a convention.** The home-nav toast request surfaced that workers-comp-portal's header logo sat in a bare `<div>` (the §5 defect) — a fleet grep costs minutes and turns "add a toast" into "and fix the app where it couldn't fire at all".
- **Stale pins are usually safe to jump** when every intervening release was additive; verify with `git diff vOld vNew -- . ':!docs' ':!*.md'` before bumping (v0.4.5 → v0.8.0 was clean this way).
- **A wedged Actions re-run doesn't heal itself.** A PR run that hangs and gets cancelled can leave its requested re-run stuck pre-queue for hours — cancel returns 409 "not yet queued" and the UI offers no Re-run button — while *fresh* `pull_request` runs schedule fine. Retrigger by pushing the next real commit to the branch (never an empty commit) instead of waiting on the re-run.

## Lessons learned (Aug 2026, AI production rollout)

- **Check for repo-specific schema guards before adding models.** Project Hub's CI runs a data-dictionary guard: every Prisma table/column needs curated prose in `scripts/build-data-dictionary.mjs` and the generated xlsx is a committed artifact — a new model without its dictionary entries fails `test`. Reproduce the guard locally (`node scripts/build-data-dictionary.mjs`) before pushing.
- The trace/rate seams have three wiring shapes — pick by the app's own bundle doctrine, never one-size-fits-all. (1) Direct DB sink where everything is one bundle (Incident Hub).… → `lessons-learned-s2`
- **§6 works in practice.** The Acquisition Hub landed the same `FixedWindowStore`/`LlmTraceSink` contracts on MS SQL (conditional `UPDATE` + `MERGE` reset; `dbo` tables). Where an app has no schema-push lane, transient infra tables (counters, telemetry) may self-create via `IF OBJECT_ID … CREATE TABLE` — an explicit, commented divergence from operator-run schema, justified only for tables that expire and reference nothing.
- **Golden sets select fixtures, never hardcode them.** Derive cases from the app's own deterministic generators/taxonomies (work items by topic regex, categories from the taxonomy module) with loud-fail selectors, so template drift breaks the run visibly instead of silently emptying the set. Enforce distinct fixtures per case — one catch-all item will otherwise absorb several topics.

## Lessons learned (Sep 2026, searchable-dropdown rollout — v0.11.0)

- Encode a size rule as an adaptive control, not a per-site judgment. "More than 12 items → searchable" shipped as AdaptiveSelect (counts options at render time) so every… → `lessons-learned-s3`
- **A hidden `<input>` fires no DOM event.** Dirty-tracking that snapshots a form on `input`/`change` misses a combobox pick in searchable mode; forms that mix `name`-posted pickers with `useFormDirty` must track those pickers in state and OR them into the dirty flag (Project Hub `EditProjectForm`). Native constraint validation also skips hidden inputs — guard `required` in code.
- **`<label htmlFor>` is slow in jsdom.** Moving labels from wrapping to `htmlFor` made `getByLabelText` walk the whole document per label; a 130-dropdown questionnaire went from ~50 ms to ~8 s (Acquisition Hub). Query by control id/role in such tests; it is a jsdom artifact, not a runtime cost.
- **Foundation label geometry is fixed** (`text-xs text-brand-muted`, `mt-0.5`). Hubs with their own uppercase `labelCls` show a mixed-case inconsistency on converted fields; a `labelClassName` prop on `AdaptiveSelect`/`SearchCombobox` is the fix if the owner wants parity.
- **Live validation from a remote session:** Netlify's `get-project` → `currentDeploy` plus `get-deploy` `title` ("gh-actions: <sha> on main") proves which commit is live; fetch the deploy permalink, not the apex — Cloudflare bot-challenges the container (403) on some hub domains while the site is healthy.

## Lessons learned (Sep 2026, v0.11.1 label pass + release automation)

- **A hand-edited git-dep spec does not re-resolve.** After changing `"@sequel/foundation": "github:…#v0.11.1"` in package.json, `npm install` prints "up to date" and keeps the previous resolved SHA in the lockfile. Only `npm install "@sequel/foundation@github:…#v0.11.1"` re-resolves — `scripts/pin-foundation.sh` wraps that and asserts the SHA.
- **CI tags, humans don't.** Sessions can't push tags or delete branches through the git proxy; the `tag` job now cuts `v<version>` on merge, so the version bump in the PR is the whole release action. Branch cleanup is GitHub's too (auto-delete head branches, fleet-wide since Sep 2026).
- **"Required status check 'test' is expected" on a green PR means the branch is behind main** under a strict ruleset — merge main into it and let CI re-run; nothing is wrong with the check.
- **Squash-merged branches read "1 ahead, 1 behind" forever.** That is the squash SHA differing, not unmerged work; verify with the PR's `merged_at` before deleting, and inspect any branch with no PR (the Azure resource audit sat unmerged that way).
- Match sibling label typography, don't restyle the control. labelClassName exists so a converted dropdown's label matches its neighbours (Field = text-sm text-zinc-600… → `lessons-learned-s4`
- **Hub `Field` labels vs. foundation control labels differ by design** (`text-sm` vs `text-xs`); a form that mixes `Field`-wrapped inputs with foundation controls will look uneven unless the control is told which style to match.
- **Two primitives, one geometry.** `Field` shipped as a flex column (`gap-1`) while `AdaptiveSelect`/`SearchCombobox` kept the hubs' inline-label + `mt-0.5` idiom (v0.7.1); the first form to mix them (Project Hub, Onboard a Resource) had its pickers ~5px lower than its inputs. Every label-bearing primitive now uses the native idiom (DESIGN-CONVENTIONS §3 "Field label geometry") — when adding one, copy that stack, never invent a gap.

## Lessons learned (Sep 2026, dark `<select>` options — v0.15.1)

- color-scheme: dark does not darken a native <select> popup everywhere. Chrome/Edge on Windows paint the open list on a light ground while each <option> inherits the dark… → `lessons-learned-s5`
- **Match the app's npm major before running `pin-foundation.sh`.** Missed Punch Hub's lockfile is npm 11. The container's npm 10 re-resolved it and stripped ~148 `libc` lines. A pin-bump lockfile diff is exactly 3 lines (spec, version, resolved SHA), so anything larger means the wrong npm: discard it and rerun with the repo's npm on PATH.
- **The targeted install skips postinstall codegen.** `pin-foundation.sh`'s `npm install <spec>` does not run the `npm ci` postinstall that generates the Prisma client (`lib/generated`), so `tsc` and tests fail locally until `npx prisma generate` runs (Doc Hub). CI is unaffected. Run the app's CI steps in order, codegen included.
- **`next/font/google` "module-not-found" on Montserrat is a network fetch, not the pin.** `next build` downloads the font files. A blip fails the build with `module-not-found` pointing at `[next]/internal/font/google/montserrat_*.module.css` (template CI and an Acquisition Hub local build, same day). One re-run on the same commit went green. It is the one legitimate re-run, not a reason to touch code.

## Lessons learned (Sep 2026, `INPUT_CLASS` rollout — v0.16.0 / v0.16.1)

- A shared class constant beats N local copies, and the survey finds the bug. The fleet held ~100 hand-rolled inputCls/fieldCls copies; only the Project Hub's lacked bg-white… → `lessons-learned-s6`
- Tailwind v4 has no class-order precedence — the stylesheet decides. .w-full is emitted after .w-24/.w-32, so "… w-full … w-32" renders full width; ${cls} mt-0 next to an… → `lessons-learned-s6`
- **Three independent agents found the `w-*` bug from compiled CSS** before any hub shipped it; each worked around it with `max-w-*` / `min-w-N max-w-N`. When an adoption brief promotes a helper, have the agents check its documented example in built output — the doc example itself was the bug.
- Seeded local Postgres makes hub screenshots possible. The Project Hub 500s without a DB; prisma db push + seed into a throwaway cluster, next start, then headless Chromium… → `lessons-learned-s6-02`
- **Proxy/API outages are transient; build retries into agent briefs.** The git proxy returned 503 "credential service temporarily unavailable" and the GitHub MCP returned "token store temporarily unavailable" for ~20 minutes; pushes sometimes printed "Everything up-to-date" without landing. Retry with backoff (5s→60s, 6+ tries) and confirm with `git ls-remote` before trusting a push.
- **A permission-classifier refusal is not a GitHub refusal.** `add_repo` for two fleet repos was denied by the session's auto-mode classifier while GitHub access was fine; the owner's explicit "attach X and Y" in chat cleared it. Read `read_documentation github.access` only when GitHub itself refuses.


## Lessons learned (Oct 2026, entity brands — v0.17.0)

- **One app, one entity, asked first.** The family is three brands (Sequel Ortho `SEQ`, Fox Valley Orthopedics `FVO`, OrthoNebraska `ON`); `brand/entities.ts` is the registry and `<html data-entity>` the switch. No attribute = Sequel, so a theme-level entity change is additive for the existing fleet. Status colors stay family-wide on purpose.
- **Equal-specificity theme blocks leak across modes.** `:root[data-entity=X]` and `:root[data-theme="dark"]` tie, so an entity's light value wins in dark mode by source order unless the entity's dark block restates it. `tests/palette.test.ts` enforces "every var shared with the Sequel dark block is re-declared".
- **A custom property resolves its `var()`s where it is declared.** `--brand-font-body: var(--font-montserrat)` on `:root` collapsed to the bare fallback because next/font defines `--font-montserrat` on `<body>` — the page still looked right (the family name matched) but lost next/font's metric fallback. Declare roles that wrap next/font vars on `body`. Caught by reading computed `font-family` in a real browser, not by a unit test.
- **The dark-mode contrast rescue also hits intentional dark ink.** An unpaired `text-zinc-900` on a bright fill (the accent Button) was remapped to near-white in dark mode in every app; a `dark:text-*` twin is the opt-out. Screenshot both themes when touching any bright-fill component.
- **Watch template media against the 6 MB function cap.** The ON cover photo was a fully opaque 5.7 MB PNG; an ON deck came out at 6.2 MB (over Netlify's response limit) the first time anything rendered the ON layouts. Re-encoding it as JPEG dropped the template from 10.9 to 4.6 MB. Check `alpha.getextrema()` before keeping a photo as PNG.
- **Brand guides without logo packages:** cut logos from the guide PDF's vector pages (`pdftocairo -transp -r 1200`) and recolor to the published HEX — poppler's CMYK→RGB drifts (FVO light green rendered `#4CC06D` against the stated `#14C579`). `scripts/extract-entity-logos.py` records the crop boxes. Don't commit the guides themselves; this repo is public.

## Lessons learned (Oct 2026, no-role gate — v0.19.0)

- A status set in proxy.ts does not survive Netlify. NextResponse.next({ status: 403 }) from the proxy served a real 403 under next start and a 200 in production (Netlify's… → `lessons-learned-s8`
- **Auth.js signIn can redirect, and jwt can end a session.** A string returned from `signIn` goes through the `redirect` callback (relative paths resolve against `AUTH_URL`); `null` from `jwt` clears the session cookie on the next `auth()`, so a versioned marker set on first sign-in retires every pre-gate session once without a DB call in the proxy.
- **Lazy-import DB code from callbacks in `lib/auth/index.ts`.** `proxy.ts` imports that file, so a static Prisma import there lands in the proxy bundle; `await import("@/lib/access/gate")` inside `signIn` keeps it in the route handler only. The foundation's `access/policy` subpath exists for the same reason (no React in the proxy).
- **"Has a role" is per hub, and "unmapped → default role" was a design, not an accident.** The survey found four hubs admitting unknown users on purpose (Requestor, Provider, Reporter, Team Member) and three admitting people by an identity link with no role row (provider email, measure ownership, team roster). Ask the owner which links count and which hubs are open intake *before* writing the gate.
- **Throwaway Postgres in the container**: `runuser -u postgres -- initdb` needs a directory the postgres user can traverse — the session scratchpad sits under a root-only `/tmp/claude-0`, so use `/var/tmp/<name>` and delete it after. And never `pkill -f "next start …"`: the pattern matches the invoking shell's own command line and kills it; kill `next-server` PIDs from `ps` instead.

## Lessons learned (Oct 2026, sign-out on Netlify — v0.24.1)

- The proxy's rolling-session refresh undid every sign-out on Netlify. Auth.js's auth(…) proxy wrapper re-issues the session cookie on every request it sees, POST /auth/sign-out… → `lessons-learned-s9`
- **Read the platform adapter, not just Next.** The ordering lives in Netlify's runtime, not in Next.js; `npm pack @netlify/plugin-nextjs@<version>` and reading `edge-runtime/lib/middleware.ts` settled it in minutes where a local repro could not.

## Lessons learned (Nov 2026, Graph sender + in-app alerts lift — v0.39.0)

- "Copy now, lift later" has a date. The Graph app-only sender went project-insights → scheduler-hub → incident-event-hub → Sequel_Ortho by copy, each copy a little different (two… → `lessons-learned-s10`
- **Lift the rules, not the routes.** `alerts/` takes the receipt write (`markAlerts`) over a two-method store seam and the client feed + components, and leaves the hub its alert type, its store adapters and its three routes — the same split as `access/` (rules here, lookup + storage + transport per hub). A hub's own `tests/api/alerts.test.ts` keeps testing its routes against its store; the rules' tests live here once.
- **A client feed is module state, so it is a factory.** `createAlertsFeed()` is called once per hub in a module of its own; a second call for the same endpoint would poll twice and the bell and the list would disagree. Tests call `feed.resetForTests()` and `resetUnreadBadgeForTests()` between cases.

## Lessons learned (Nov 2026, the dirty baseline — v0.39.3)

- "Loaded" means what the server sent, not what the form holds at mount. Project Hub's owner changed a project's Type to JDI and it kept coming back as Sprint with Save switched… → `lessons-learned-s11`
- **Test it the way it happens.** A client-only `render()` can never show this: `renderToString` into the page, change the DOM, then `hydrateRoot` (`tests/form-dirty-server-baseline.test.tsx`).
- A default is not always what the control reads back. A text box reads CRLF as LF, and a number or date box reads a default it cannot parse as "". Comparing the raw default with… → `lessons-learned-s11`
- **A controlled field needs its own step.** React puts state back over an early pick with no event, so the form must read the control's value on attach and adopt it into state (Project Hub `EditProjectForm`). The hook cannot do that for a form: it does not own the state.
- The DOM cannot say whether a form came from server HTML, and one case needs to know. A select with no option marked selected starts on the browser's first option when it came… → `lessons-learned-s9-02`

## Lessons learned (Nov 2026, frozen table headers — v0.40.0)

- **A sticky header cannot follow the page out of a sideways scroller.** `overflow-x-auto` makes the box the sticky container on both axes, so the fleet's wide tables never had a header that followed the page. `FrozenTableHeaders` (mounted once per app) translates the header cells instead; the rules are `ui/frozen-header.ts`, the styling is unlayered in `brand/theme.css`.
- Lifting a hub's CSS means reading the other hubs' markup first. Project Hub's copy set position: relative on every frozen header cell not marked data-sticky-column, and… → `lessons-learned-s12`
- "Every table" includes the tables the source hub's own check never met. Four shapes the Project Hub's copy got wrong, each from another hub's markup or a second page of the same… → `lessons-learned-s12`
- A bar fixed to the top of the window has to be marked, and no hub is yet. Headers freeze under a bar that carries data-frozen-inset and behind one that does not. Project Hub's… → `lessons-learned-s10-02`
- **jsdom cannot see any of it.** The component test drives the real listeners with stubbed boxes; the stacking, the held column and the focus scroll were checked in headless Chromium against the compiled theme (a bundle of the real component, light and dark), with no script kept for it. Each hub's own browser suite is where a lasting check lives.

## Lessons learned (Nov 2026, the browser check in a cloud session — v0.41.0)

- A pinned Playwright asks for one exact Chromium build, and a cloud session has a different one. Every hub pins @playwright/test; the session machine ships a single Chromium at… → `lessons-learned-s13`
- **Don't chase the machine's version with the pin.** Bumping every hub to the session's Playwright would work until the machine image moves again, and CI's runner image limits which pins can install at all (the template's `ubuntu-24.04` note).
- **The helper takes the pinned path as an argument.** The foundation does not depend on Playwright, and a config-time helper must load from node_modules as plain JavaScript (`.mjs` + `.d.mts`, like `a11y`), so the hub passes `chromium.executablePath()` in.

## Lessons learned (Dec 2026, status tones — v0.44.0)

- Lift a hub helper onto the theme's tokens, not its palette picks. The Scheduler Hub's status-tone helper spelled out emerald / red / amber pairs with dark: twins and a second… → `lessons-learned-s14`
- **The audit decides what "adopt" means per hub.** Most hubs' status labels are tinted pills already in their meaning's colour; the ruling's targets were the few labels reading in navy or grey. A sweep that rewrote every pill would have been churn with no visible gain.
- **A security fix in one hub is a grep in the others, and "none found" is a finding.** Scheduler's body-keyed preferences write had no twin in the routes read elsewhere; the rule still went into DESIGN-CONVENTIONS §4 so the next self-service route is written from the session.
- A greeting helper returns nothing when in doubt. The first firstNameOf here still greeted "Nguyen" for "Nguyen, Do" and "ONC" for "DANA LEE, ONC" (independent read of the… → `lessons-learned-s14`

## Lessons learned (Dec 2026, the v0.44.0 fleet sweep)

- **A pin diff can be four lines once.** The foundation gained a `license` field in v0.44.0 (#106), so every hub's lockfile took spec, version, resolved AND one added `"license": "Apache-2.0"` line. The "exactly 3 lines" rule is about `libc` churn from the wrong npm major: check the `libc` count is unchanged and read the extra lines; a new field in the foundation's own `package.json` shows up in each lockfile the first time it is pinned.
- **The review-gate pin line makes every pin-bump a full review.** A hub's `.github/workflows/review-gate.yml` is a CI file, so the one-line move to the new tag puts the pull request at the review skill's top tier: four reviewers and a coordinator per hub, even for a pin-only change (Project Hub: 5 changed lines). Budget for it; do not split the line into its own pull request to dodge it.
- **Give each builder its own database port.** Eight builders ran at once, each with a throwaway Postgres; two picked the same port and one ran `psql` against the other's cluster before noticing (no harm: both were throwaway, and the second gate still passed). Name the port in the brief (one per repo), and have the builder check the cluster it reached is its own data directory before any statement.
- **A colour change is a screen change where a hub keeps pictures.** The Missed Punch Hub's guides are screenshots under a version pin; recolouring four labels meant retaking 38 pictures and bumping the guide version in the same pull request. Text-only guides that name no colour (Document Hub, Market Expansion Hub) were left as they were. Read the hub's guide rule before deciding, not after a reviewer asks.
- **Do not delete a helper another branch imports.** The Scheduler Hub kept `lib/status-tone.ts` as a re-export of the foundation's, so thirty-five importing files and an open pull request on another branch kept working; the overlap came down to four lines of `CLAUDE.md` and six test assertions, named to the other session before the merge.

## Lessons learned (Dec 2026, landing band and cards — v0.45.0)

- **A gradient passes at both ends and fails in between, or under what is drawn over it.** White on OrthoNebraska's `brand` is 4.89:1; under the band's decorative ring (white at 10%) it is 4.14:1. The contrast test walks the whole run the way the browser mixes it (oklab, and the sRGB fallback) and repeats each step under the ring. The band ends on `brand-600` for that reason. Check a ground with everything painted on it, not its tokens.
- **A primitive has no default words for a claim only a hub's data can back.** The page the owner liked first said "You were here last" and was corrected to "Your Current Role" in review, because no visit was recorded (DESIGN-CONVENTIONS §7). The lifted card takes the mark's words from the hub and ships none.
- Run the source hub's test table against the lift before promising a swap with no change. The clock, date and week rules pass the Scheduler's own cases unchanged. The greeting does not: it uses the foundation's firstNameOf, which answers differently from the Scheduler's local copy on 8 of that hub's 63 name cases… → `lessons-learned-s12-02`
- **A card's inner layout follows the card's width, not the window's.** A card is narrow on a phone, wide alone on a tablet and narrow again when three share a row, so "three numbers in one row" is a container query (`@container` on the card, `@md:grid-cols-3` on the row), not a breakpoint.
- **A screenshot taken at load can catch a colour transition halfway.** The first dark-mode pictures showed the Open button dim with blue words: `transition-colors` was still running from the browser's default link colours when the stylesheet landed. Computed styles were right. Wait about half a second before the picture, and read computed styles before believing one.
- **Never point vitest at `/`.** A throwaway test run with `--root /` to reach a file outside the repository walked the whole disk and held 11 GB before it was killed. Put the throwaway file under `tests/`, run it by path, delete it.

## Lessons learned (Dec 2026, the Approved chip — v0.45.1)

- **A convention ships with the foundation's own components brought to it.** The pill-outline rule went into DESIGN-CONVENTIONS (#109) while `ApprovedBadge`, the one tinted status pill the foundation itself renders, stayed unbordered. The Scheduler Hub's sweep then outlined Denied / Pending / Cancelled beside an Approved chip it could not change, and its independent review blocked on it. When a rule about a look lands here, grep `ui/` for that look in the same pull request.

## Lessons learned (Dec 2026, greeting names — v0.46.0)

- **A helper named for one thing is not asked to answer another.** The owner ruled "MD Anderson" is greeted "Dr. Anderson". `firstNameOf` is also an email salutation in the hubs, and "Dr. Anderson" is not a first name, so it gives null there and a second export, `greetingNameOf`, answers "what follows Good Morning". `greetingFor` calls the new one, so every landing band takes the ruling from a pin bump.
- **A ruling by example is built with its neighbours named.** "MD Anderson → Dr. Anderson" left open DO against the given name Do, "Dr. Lee", "RN Smith", "MD Van Dyke" and "MD MCALLISTER". Each got a choice, a test and a line in the pull request marked as a choice, and where the record cannot say (capitals only, a capitalised particle) the answer is nobody.
- **A word list used two ways is two lists.** The credential list is right for setting "MA" aside after a comma and wrong for popping it off "DR. JORDAN MA", where Ma is the surname: the new "Dr." path greeted "Dr. Jordan" (independent read of the release pull request, before merge). A credential that is also a surname, with no comma before it, is nobody's name.
- **Port the source hub's property tests, not only its table.** The Scheduler's 63 rows all passed here while its property test (no greeting is ever a credential) failed on the v0.46.0 pin: "Smith, MD John" greeted "MD", in v0.45.1 too. A table shows the cases someone thought of; the property found the one nobody had. Fixed in v0.46.1.
- Four independent reads, four defects: stop widening. The v0.46.1 fix was too narrow, then took "MARY-JO" for a credential, then "Smith, JOHN Lee", then (with 19 list entries… → `lessons-learned-s13-02`
- **A builder's guide sentence is a choice until the owner reads it.** Three hubs' guides were regenerated to spell out the "Dr." case; asked, the owner said "your first name is fine", and each guide went back in the next sweep. A guide's wording about a rule is listed as a question before the guide is regenerated, not after.
- **Keep the source hub's table as a test, with both answers in each row.** The Scheduler's 63 name cases live in `tests/greeting-name.test.ts` with that hub's answer beside this one's and the reason on each row that differs (nine), so the next change to the rule shows which hub answers move.

## Lessons learned (Dec 2026, the second sweep: pill outlines, entity limits, the landing page)

- **Cite a convention by where it is, not where it will be.** Five hubs' `CLAUDE.md` notes pointed at DESIGN-CONVENTIONS §2 "A status pill is outlined…" while they pinned v0.44.0, which did not have it; each independent review flagged it. Until a rule is in the release a hub pins, the hub's note says "on the foundation's `main` since its pull request #N and in the release after the vX.Y.Z pinned here".
- **A coloured number is a status too.** The pill sweep brief said "pills, chips and coloured status words"; the Incident Hub's review then found red and amber *numbers* (days open, overdue counts, tinted Stat tiles) with no glyph. A brief for a colour-alone sweep names digits as well as words, and says what a tinted tile is (a label, not a pill: ground and text, no outline).
- **Reusing a predicate brings its open branches along.** Project Hub's time-off rule reused the resource-profile rule, whose "nobody manages this person, so any Resource Manager may" branch is right for filling in a profile and wrong for a decision; the review blocked it and the owner ruled the stricter way. Read every branch of a predicate before reusing it for a stricter question, and write the rule out when one branch does not carry over.
- **Fail closed or fail open is the owner's call, asked before the build.** The Audit Hub's entity limit shipped hiding untagged projects (fail closed); the owner's answer was "untagged show for everyone". The first build would have emptied the list for every entity-limited user until three other steps landed. When a new limit meets data that is not tagged yet, ask which way the gap falls, and say what each choice shows on day one.
- A key a seed owns is renamed by that seed. The Audit Hub's entity code is the seed's upsert key and the seed runs on every deploy, so a hand rename would have made a second entity… → `lessons-learned-s18`
- **A data sweep a session cannot run is a job a person starts.** The Project Hub's first-pass entity tagging ships as a dispatch-only workflow that previews by default, fills blanks only, audits each write and is safe to run twice, plus a live list for the people who finish what it could not place. Rules that guess return nothing when signals disagree: a wrong tag hides a record from the right people.
- **Two pull requests in one hub that both regenerate a versioned guide land one after the other.** Project Hub #590 and #591 both took guide 4.166; the second merged main, took the next number and regenerated, and its re-review covered only that. Say in each builder's brief which number is taken, or expect the merge.
- **Agents share one scratchpad.** Two builders wrote `a11y.log` to the same session scratch folder and one truncated the other's. Give each builder its own scratch folder in the brief, as each already gets its own database port.


## Lessons learned (Dec 2026, a list's two events — v0.46.3)

- A <select> sends input, then change, and state set in between loses the pick. Project Hub's owner could not change a project's entity: the form's onInput recheck set state… → `lessons-learned-s19`
- The documented example was the defect, and no test could see it. fireEvent.change and Playwright's selectOption send both events in one step, so every existing test passed.… → `lessons-learned-s19`
- **Audit the fleet before deciding how far a fix goes.** A search of all seven other hubs at their `origin/main` (for `onInput` props, `input` listeners and `useFormDirty`; a search, not a reading of every form) found no form-level `onInput` at all, so the release is preventive and needed no sweep: hubs take it at their next pin bump. Project Hub keeps its local guard until then (`lib/forms/recheck-on-input.ts`, to be replaced by the foundation's `isListEvent`).

## Lessons learned (Dec 2026, lifting a hub's guard — v0.46.4)

- **A lifted guard is compared with the rule it guards over a generated set before it lands.** The Scheduler Hub's guard for "Avery, Dr. MD" (which greeted "MD") was lifted with its tests, and all of them passed. A comparison of old rule, hub guard and new rule over 1.5 million generated names (scratch script, not kept) then showed the guard reaching past its shape: "MS" is on the title list and the credential list, so the guard greeted "Jordan Avery, MS RN" as "Ms. Jordan Avery", where the old rule greeted Jordan. The lift reads "MS" in capitals with no dot as the degree and leaves those names as they were. A word on two lists is checked in every rule that reads either.

## Lessons learned (Dec 2026, two marks on the landing card — v0.47.0)

- **The owner's words.** Question D2: "Scheduler Hub: should the shared landing card take a second mark? The Scheduler's role chooser keeps its own card because it shows two marks, "Your Current Role" and "Opened Last". The shared card has room for one. Yes: the shared card gains a second mark and the Scheduler's chooser moves onto it, so there is one card design. No: the Scheduler keeps its own." Answer (Mike, 2026-12-08): "D2-Yes". Everything else in the release is an engineering choice.
- A question about a hub's page is checked against that page on the day of the build. The question assumed the second mark was the one thing the shared card lacked. By the time it… → `lessons-learned-s20`
- **Additive, so no sweep.** `marks` sits beside `mark`; `glyph` is a named set (`"check"` | `"return"`), not a free character; two marks at most (`LANDING_MARK_MAX`); a single `waiting` object is drawn and named as in v0.46.4. None of the seven hubs on `LandingCard` passes `mark` (fleet search at each `origin/main`, in the pre-build pass), so they take the release at their next pin bump with no visible change. The Scheduler's move onto the card is its own pull request.
- **A list entry's name puts the number back.** The badge is `aria-hidden`, so a line with the hub's own label would be spoken without its count. In a list the link is named "count + label"; the single form keeps its v0.46.4 name, so no hub's existing label doubles its number.
- What a browser showed that jsdom cannot. Headless Chromium against the compiled theme with Montserrat loaded, light and dark, at 390px and 1280px, in a two-card and a three-card… → `lessons-learned-s20`

## Lessons learned (Dec 2026, the empty searchable dropdown — v0.47.1)

- Reproduce before fixing, and scan every state, not the one in the report. The owner's ask named the dropdown "opened empty". A headless Chromium run of the real component with… → `lessons-learned-s21`
- **The suspected cause was half right.** The pre-build pass suspected a dangling `aria-activedescendant`. There was none: the attribute was already left off with nothing to point at. The whole failure was what sat inside the listbox. Record the rule ids and nodes first; fix what they name.
- "No listbox" is a smaller change than "an empty listbox done right". With nothing to list the input says it is not expanded and a plain note takes the list's place. "Open" stays… → `lessons-learned-s21`
- **A presentational row must carry no `aria-*`.** `aria-disabled` beside `role="presentation"` makes a browser ignore the presentational role, and the row is a list item again.
- The same scan found a contrast failure in a state with options, and it went into the same release. Sequel's muted gray on the active row's tint is 4.32:1 in the light theme: a… → `lessons-learned-s21`
- A class a hub's test queries is part of the markup, and "no hub test asserts this text" is not the same search. The first hand-off said no hub test was affected. The independent… → `lessons-learned-s21`
- **Expanded is tied to the list being drawn, by the same condition.** `aria-expanded={open && hasOptions}` still read "true" when `disabled` turned on while the box was open, with no list on the page (independent read; jsdom with a rerender. In Chromium a focused input that becomes disabled is blurred, so the box closed itself 150 ms later). It is now the expression the list is drawn under.
- **A note that is not a live region is tied to the control.** Tabbing into an empty box drew the polite line with "No results" already in it, which a screen reader often does not announce. While the note is shown the input's `aria-describedby` names it, after the help line and the error, and loses it when the note goes.
- **One thing the scan found is left alone.** A group header's `<li role="group">` gets a minor best-practice note (`aria-allowed-role`), outside the tags the hubs scan.
- **A default's format follows the thing drawn beside it.** The card's badge grouped thousands and its default words did not ("1,500" beside "1500 items waiting for you"); the Scheduler had patched it locally. `waitingWords` now uses the badge's format from 1,000 up and is unchanged below, so no hub's test of a small count moves.

## Lessons learned (Dec 2026, main buttons in the entity's dark blue — v0.48.0)

- A hub cannot restyle what the foundation draws, so "this hub only" met "every button". The Zilretta Order Hub's owner picked dark-blue main buttons for that hub alone. The hub… → `lessons-learned-s22`
- **One token beats a prop per component.** A `variant` prop on each of four components would have been four APIs, a fifth at the next component, and nothing for a hub's own buttons. The `primary` variant now reads `--brand-button`; one attribute on `<html>` re-points it. The attribute goes on every `<html>` the app renders: `app/global-error.tsx` has its own.
- **A token used by one switch is declared in exactly two places.** `:root` and `:root[data-main-button]`. An entity or dark block that restated it would tie with the switch on specificity (the v0.17.0 lesson); the defaults are `var()` references, resolved on the element, so they follow every entity and dark block without being restated. `tests/main-button.test.ts` counts the declarations.
- **A class a test queries is markup.** The `primary` class string changed (`bg-brand` to `bg-brand-button`), with the same colours by default. Three foundation tests asserted the old class. A hub test that finds a main button by `.bg-brand` fails at the pin bump; find it by role and name.

## Lessons learned (Dec 2026, the landing page on the hubs)

- A server-rendered home can drop a side effect of the fetch it replaces. The Market Expansion Hub's old home fetched /api/pipeline from the browser, and that route also erased… → `lessons-learned-s23`
- **A card follows the hub's own rulings, not the foundation's defaults.** The Incident & Event Hub's attention markers are amber by ruling, so its cards do not use the card's red `alert` box; the red "waiting for you" badge stays (owner, 2026-12-06). Read the hub's `CLAUDE.md` for colour rulings before wiring `alert`.
- **Card, tile and menu must come from one list.** Each hub built its cards from the registry its tiles and header already use, with the page's own gate deciding each shortcut, and a test that reads each landed page's gate. A second list of destinations is where a card for a refused page comes from.
- **A new limit on a value needs every writer found first.** Limiting the Project Hub's Short Code to the family keys, then to one holder per key, touched the create route, the edit route, the first-pass sweep and (found by review, still open) Undo's restore. List every path that writes the column before writing the rule, the jobs and restores included, and put the rule in the mutation, not the route.
- **"One per X" without a schema change is an advisory lock plus a check in the same transaction.** A unique index was not safe to add (the deploy runs `db push` and existing rows may already clash). `pg_advisory_xact_lock` on the key, taken by every writer before its holder check, held under three saves at once on real Postgres; the test failed with the lock removed, which is the proof it tests the lock.
- **Ask the question the right way round.** "May two entities hold the same Short Code?" was read as "why would one entity have several codes?". Say which thing there is one of, give a concrete example of each answer, and ask the fact that decides it ("is any brand more than one row today?").
- **A restarted session loses its publish history, not its files.** After a worker restart, publishing the report from the same file made a second page; pass the page's `url` (after a read) when the session has restarted. Background agents that finished during the restart are read from their output file's last message.
- **Many builders at once make local timeouts.** With six builds running, full local suites showed 5-second timeouts in untouched files, and each passed alone. Re-run the file alone, report which run was which, and let CI decide; never raise a timeout or skip the test to get a green local run.

## Lessons learned (Dec 2026, a CLAUDE.md too large to load: v0.49.0)

- A file every session loads has a size limit, and nothing was holding it. The Project Hub's and the Scheduler Hub's CLAUDE.md passed 1.2 MB each, one dated entry at a time. A… → `lessons-learned-s18-02`
- **A move of rulings proves it lost nothing before it writes.** The split rebuilds the original from its own output and compares it byte for byte, in the function, every time. The first one-off script took an index line from an entry's first line and stopped on a hub where two entries opened with the same words; the lifted version lengthens the line until it fits one entry only, and refuses two entries that are the same text.
- Byte for byte is not the same as rightly filed. The independent read of the release found a ##  line inside a quoted code block taken for a heading: the entry was cut in two and… → `lessons-learned-s24`
- A moved entry keeps its links, so the file says where they start (v0.49.1). Entries move word for word, and their links were written from the repository root; from inside… → `lessons-learned-s18-02`
- **A task that reads many repositories attaches none of them.** Attaching a repository loads its `CLAUDE.md`. A task that only needs to look clones during the run and reads with `grep` or a bounded range.


## Lessons learned (Dec 2026, a hover colour with no dark twin: v0.49.2)

- A plain hover: colour beats a dark: colour by specificity, wherever it is emitted. "Show fewer" was text-red-700 dark:text-red-400 hover:text-red-800: the dark variant is a… → `lessons-learned-s25`
- **The grep was small, and that is the finding.** Every `hover:text-*` in `ui/` without a `dark:hover:` twin: four class strings, one defect. The others hover to a token that follows the theme (`hover:text-brand` in `tabs.ts`) or to white on a fill that is the same in both themes (`Toast.tsx`). A raw palette step in a `hover:` beside a `dark:` resting colour is the shape to look for.

## Lessons learned (Dec 2026, the chosen card in a table cell: v0.49.3)

- white-space is inherited, so a component's text lives under its host's rule. The chosen card's name and second line set break-words and nothing else; inside the Project Hub's… → `lessons-learned-s26`
- Fixing the overlap alone uncovers the next defect. With the nowrap gone, a 176px box leaves the name 64px beside the links and ordinary names break mid-word ("Pembert / on"); the… → `lessons-learned-s26`
- A flex line breaks on the basis, not on the text. The first version gave the column a fixed basis-40 (10rem). The independent review measured what that does: every short name… → `lessons-learned-s26`
- "Looks exactly as today" is a pixel comparison, not a reading. Headless Chromium against the compiled theme (Montserrat, deviceScaleFactor 1, light and dark), each wide card (320… → `lessons-learned-s26`
- **An id passed to a wrapper must land somewhere in every rendering.** `AdaptiveSelect` gave `id` to its native select and dropped it in searchable mode, so a hub's `getElementById(id)?.focus()` after a refused save found the select up to 12 options and nothing past them. It now goes to the control that takes focus in the state drawn (the input; Change once chosen; the card when disabled), one element at a time.
- An id on a button lets a label rename it. A button is labelable, so once Change carried the id, a <label for> pointing at it renamed it with the label's whole text: inside… → `lessons-learned-s26`
- Why no test caught any of it: the seeded lists never passed 12 names. The hubs' fixtures and browser seeds stayed under the searchable threshold, so the searchable card was never… → `lessons-learned-s19-02`

## Lessons learned (Dec 2026, the floating Save bar — v0.50.0)

- Make the real row sticky; do not float a copy. The owner's ask (2026-12-14, Edit Project from Projects Cleanup) was met with position: sticky; bottom: 0 on the form's own commit… → `lessons-learned-s27`
- **"Held at the bottom" needs no scroll listener.** An IntersectionObserver on the bar itself, with the root's bottom pulled in by 1px: a stuck bar always has its last pixel outside that root, a bar in its place is wholly inside it. Only then do the shadow, the scroll-padding and `--seq-floating-save-h` go on.
- **The scroll-padding is what keeps focus clear, and the browser proved it.** With the padding forced to 0, a Tab walk through a 27-field form left 9 focused fields under the bar at 390px and 5 at 1280px; with it, none. jsdom cannot see any of this: the unit tests feed the observers the entries a browser would send, and the layout was checked in headless Chromium (no script kept).
- **A row that wraps is a tall bar.** Three buttons and the chip wrapped to 145px at 390px wide. The bar now stays in place when it is taller than a quarter of the window, not only under 400px of window height; its padding and border are the same floating or not, so reading its height to decide cannot make it flicker.
- **A jsdom `overflow` shorthand does not fill `overflowX` / `overflowY`** (independent read of #128). `style={{ overflow: "hidden" }}` reads back "visible" on both axes, so the "says nothing in production" test passed with the production check deleted: no trapping ancestor was ever found. Set the axis itself (`overflowX`) and prove each negative test fails with the code under test removed.
- **A base utility on a wrapper beats a caller's colour by compiled order** (same read). The bar's always-on `border-transparent` is emitted after `border-amber-*`, `border-gray-*` and `border-slate-*`, and `py-3` after `py-2`, so a hub row's own line or padding silently lost.
- A fix that infers intent from class names grew two defects in one round (second read). Dropping the bar's border when the row "had a border colour" also fired on border-b-… → `lessons-learned-s27`
- The third read's three advisories are known limits, not more cases (DESIGN-CONVENTIONS §3 "The Save row follows you…", item 7): padding written as a variable shorthand, a… → `lessons-learned-s27`
- **Lift what sits at the same corner in the same release.** `BackToTop` and the toast stack add `--seq-floating-save-h` to their `bottom` (classes changed from `bottom-6` / `bottom-4`); the registry keeps the tallest bar and puts the page's own inline values back exactly, so two forms cannot overwrite each other the way the two hand-rolled hub copies would have.

## Lessons learned (Dec 2026, tables without sideways scroll — v0.51.0)

- The owner's words. Mike, 2026-12-17: "audit each connected hub in this session for tables that \"side-scroll\". I'd like to fully eliminate the need to table side scrolling. Conduct the audit, conduct research externally, and apply the fixes." His four answers, each by option label: "Fewer at a time (Recommended)" for the wide grids, "Replace all five (Recommended)" for the five earlier decisions that chose scrolling, "Hold for her (Recommended)" for the compliance scorecard, "Shared component (Recommended)" for where the card-per-row behaviour lives.… → `lessons-learned-s28`
- Two patterns, both CSS over one DOM, both keyed to the box's width. A record table stacks under its box's stack width (TableBox, StackCell, data-stack); a true grid windows… → `lessons-learned-s21-02`
- **A container query cannot read a variable, so the rules are generated.** Five stack widths and 30 column-count bands each need a block of their own: 22.2 KB of theme source (1.7 KB gzipped; `brand/theme.css` went from 22.6 to 46.7 KB). `scripts/table-css.mjs` writes them between two markers and `tests/table-css.test.ts` fails when the file and the generator disagree. Edit the generator, never the block.
- What the browser showed (headless Chromium 158, the theme compiled with the pinned Tailwind, Montserrat loaded, light and dark, boxes of 358 / 720 / 976 / 1232px, fixtures with… → `lessons-learned-s28`
- A container query measures the content box, which is how a grid says how much room its held columns take. The window's box has padding-inline-end: var(--col-held), so the bands… → `lessons-learned-s21-02`
- **Two `max-width` / `min-width` bands that meet leave a gap.** `(max-width: 15.99rem)` then `(min-width: 16rem)` is no band at all for a box 15.995rem wide, and for that sliver every column would show. Each band ends with `not (min-width: …)`, the next one's own start.
- The end of the axis is clamped in CSS, or the first paint is wrong. With only "distance from the start" on each cell, a week that starts on Sunday draws one column and a gap at a… → `lessons-learned-s28`
- **`overflow-wrap: anywhere` makes a column the first to give up width.** In a 6-column table at 976px the address column was drawn 96px wide, a 50-character address on seven lines, and `fitsItsBox` said the table fitted. A fit check does not say a table reads well: the stack width is chosen by looking, with real values, and a `wrap` column is given a width.
- **A cell spanning a windowed grid keeps the hidden columns' room under `table-fixed`.** A band row's `colSpan={15}` left the four days drawn with 487 of 720px. One cell per unit, each with its unit's window marks, fits; under automatic layout the single spanning cell is fine. Checked both ways before the docs said so.
- **`aria-disabled` keeps focus and makes Playwright wait.** A Next that turned `disabled` at the end of the axis would drop the focus that pressed it. Playwright's `click()` treats `aria-disabled="true"` as not enabled and waits out its timeout: a hub test asserts the attribute or presses the key.
- **A size container did not capture `position: fixed` in the Chromium checked** (a fixed child of a cell stayed at the window's 10px / 10px after a 300px scroll; `contain` computed to `none`). Older engines applied layout containment to a size container; a hub with a fixed popover inside a table looks at it in its own browser check.
- Not done, and said in the docs: no screen reader, no Safari or Firefox, no phone, no users. Windowing a column axis has no source behind it in the research; it is the owner's… → `lessons-learned-s28`
- Three advisories from the independent review, each settled in the browser before the release. - A 288px box (a 320px window) and the wide preset. The held 11rem plus one 8rem… → `lessons-learned-s28`
- The review's second round: the fix for the wide box took the whole grid from an axis that fits, and a console line broke a page with no process. - An open-ended last band… → `lessons-learned-s28`

## Lessons learned (Dec 2026, print as a table and cards in columns: v0.52.0)

- The owner's words. Mike, 2026-12-18. Shown, under "Follow-ups": "Shared package candidates: the print-as-table rule and Missed Punch's three-across card layout live in that hub for now; they belong in the shared package if another hub wants them.", he wrote: "Then after these, take this on: • Shared package candidates: the print-as-table rule and Missed Punch's three-across card layout live in that hub for now; they belong in the shared package if another hub wants them." Earlier the same day, of the print rule itself, asked whether the printed Workday Entry list should be forced to a table: "4-forced to a table for printing (only for printing - please keep the cards on the screen)".… → `lessons-learned-s29`
- Owning the rules changes the answer. The hub could only undo the theme's card rules from outside, so its print rule handed back each property with revert-layer: seventeen… → `lessons-learned-s29`
- Taking the container away also answers the hub's own classes, which is the better print. The hub needed a padding reset on paper because its @max-[45rem]:px-3 wrapper class… → `lessons-learned-s29`
- **A hub rule written for one stack width is generalised by its bounds, and one of them makes it a no-op.** Cards in columns applies from 36rem of box up to the table's stack width, so the generator writes a band for 40, 45, 61 and 76 and none for 30. The hub's rule puts the actions cell in the grid at the foot of its line, not across the card; that was kept, because the adopter must draw as before, and `span` on the cell gives the other.
- What the browser showed (headless Chromium 158, the theme compiled with the pinned Tailwind 4.3.2, Montserrat loaded and checked, light and dark; fixtures written from the Missed… → `lessons-learned-s29`
- **Two faults were the fixtures', and are worth the note.** A seven-column table given stack 45 does not fit a 720px box as a table, and a five-column one given 30 does not fit 480px: the fit check said so at once. Neither rule makes a table fit; the stack width is still chosen by measuring. And a hand-written primary button without the Button's `dark:text-zinc-900` failed contrast in dark: build fixtures from `buttonClasses`, not from memory.
- **Not done:** no screen reader, no Safari or Firefox, no paper from a printer (print media and one PDF from Chromium). `container-type: normal` on a named container not answering size queries is the specified behaviour and what Chromium does; another engine was not checked. The Missed Punch Hub is not changed by this release: its adoption is its own pull request (ADOPTING.md, "The Missed Punch Hub's adoption").

## Lessons learned (Dec 2026, one set of date helpers and a clock guard: v0.53.0)

- The owner's words. Sixteen date items were put to him, each with a recommendation. Item 13, as put: "On-screen timestamps in Market Expansion, and the shared "Approved" badge. Today these show in the viewer's device zone, and the badge can show tomorrow's date for a moment on first paint. I recommend Central everywhere except Missed Punch, which keeps your viewer-zone ruling. The badge change reaches every hub." Item 14, as put: "One shared set of date helpers and a guard test. Incident, Scheduler and Missed Punch each wrote their own; the other hubs have none. I recommend lifting Incident's into the shared package so a new clock fault fails a test in every hub. It is a larger piece of work: a release plus a pin per hub." His answer (Mike, 2026-12-19): "I will take your recommendations on all 16".… → `lessons-learned-s30`
- Seven hubs had written the same function seven ways, so the lift was read against all of them first. centralDay, centralDayKey, centralDayOf, calendarDateIn, ymdIn… → `lessons-learned-s30`
- Naming a zone made "midnight" a question. Incident's centralDayStart tried the two Central offsets, which is right for one zone. With any zone allowed, midnight does not exist… → `lessons-learned-s23-02`
- A badge that takes "a date" was being handed both kinds. The Scheduler passes a picked day as local noon ( ${day}T12:00:00 ) so the device's zone would show that day, and… → `lessons-learned-s30`
- A type that says "or a "YYYY-MM-DD" string" is a promise every helper keeps. DateLike named day text, and the instant helpers handed it to new Date, which reads it as UTC… → `lessons-learned-s30`
- **A cache keyed by a caller's string is bounded, and "only valid ones" is not a bound.** The zone-validity cache kept every name it was asked about, and a zone can come from a viewer's cookie (same review). Keeping only known zones was not enough: zone names match in any letter case, so one zone has thousands of valid spellings, and the formatter cache is keyed by the name too. Both caches stop at a cap and answer past it without remembering.
- **A hydration mismatch has two halves: the zone and the language.** `toLocaleDateString()` differed between server and browser by zone (the owner's "tomorrow's date for a moment") and by locale (a device in another language drew another order). Fixing the zone alone would have left the second. The badge names both ("en-US", the zone), and the test renders it to a string with the machine in UTC and hydrates it with the machine in Auckland.
- The guard found the foundation's own reads, and most were right. Run on this repository it reported 26 lines: the badge (fixed), the holiday calendar (machine-local Dates on both… → `lessons-learned-s30`
- The module is ui/dates.ts, behind the ./dates subpath, because a hub bundles ui/ by allow-list. The first build put it in a dates/ folder. The badge imports it, the badge… → `lessons-learned-s30`
- **One report per line and rule.** Incident's guard reported `d.getUTCFullYear()`, `d.getUTCMonth()` and `d.getUTCDate()` on one line as three hits. Its allow-list matched by snippet, so nothing depended on the count; the shared one reports the line once.
- **Not done, and said in the docs:** no hub is changed by this release; the Project Hub is not attached to the session and its uses of the badge were not read; Safari and Firefox were not run (the tests run in Node's ICU and jsdom); the guard does not see a comparison written with `<`.

## Lessons learned (Dec 2026, the review gate on the foundation: v0.53.1)

- A ruleset that targets nothing requires nothing. The Project Hub's "main: independent review" ruleset existed with no target branch, so its #792 auto-merged on 2026-12-19 while… → `lessons-learned-s31`
- The repository that holds the gate judges itself from main, not from a tag (an engineering choice). A pinned tag here would have meant a second pull request after every release… → `lessons-learned-s31`
- **Writing the gate's limits down plainly is part of shipping it.** Anyone with write access can post `independent-review: success` from a workflow on their own branch, and requiring the status to come from GitHub Actions does not stop that, because that workflow is Actions too. On a public repository a stranger can turn a pull request red or stall it, never green. The guide says so in "What it cannot catch".

## Lessons learned (Dec 2026, the gate on a public repository: v0.53.2)

- A workflow that runs only once it is on the default branch is proven by its first real run, not by reading. v0.53.1's caller for this repository's own pull requests was read by… → `lessons-learned-s32`
- Read the run page's annotation first. A startup failure has no job and no log, and the API returns no reason (referenced_workflows: [], no annotation). The reason was on the… → `lessons-learned-s32`
- **A public repository is not a private one with the lights on.** Every hub is private or internal; the foundation is public, so wiring copied from a hub met a platform default the hubs never see. Check the platform's defaults for public repositories before copying a hub's wiring here. The owner chose comments only ("Option 2", 2026-12-19), so a push here usually leaves a missing status, not a red one, until the record is posted.
- Say what each run proved, on which pull request. The first comment run (50521882363) was an edit on #133, already merged: it proved the trigger fires and main's copy loads, then… → `lessons-learned-s32`

## Lessons learned (Dec 2026, a field error's red on a tinted ground: v0.53.3)

- A colour checked on white is not checked on the grounds forms sit on. FieldError, both required asterisks and the idle dialog's failure line were text-brand-danger: #e51919… → `lessons-learned-s33`
- **`brand-danger` is a fill, border and icon colour, never ink.** v0.44.0 said it of `brand-success` and the RYG fill tokens; the red was the one left. A source test now refuses the danger token as a text utility, in any spelling, in every source folder (`tests/field-error-contrast.test.ts`).
- **One class, no `dark:` twin, and that is read from the compiled stylesheet.** The token carries its own dark value on `:root[data-theme="dark"]`; the only rule that paints the element is `.text-ryg-red-text`, and no unlayered rule of the theme (the dark-mode contrast rescue among them) names it. The token replaced the old one; it was not appended beside it.
- **A status test that reads one entity's ground does not hold the others.** `tests/ryg-contrast.test.ts` read the Sequel surface only; Fox Valley's is a different, darker tint. The token happened to pass there. The test now reads every entity's surface.
- **A hub's stopgap repeated on a second form is the signal to fix the default here** (the v0.15.1 lesson again). A local darker-red error line cannot be given to `Field error=` or a picker's `error=`, so each use had to be untied from the component and its `aria-describedby` wired by hand.
- At the pin bump a hub does three things. (a) Delete any local darker-red stopgap for field errors (a wrapper component, or an inline color: var(--ryg-red-text) beside… → `lessons-learned-s33`
- The rule was brought to the foundation's own field and save error words in the same pull request, and one line is named as left (the v0.45.1 lesson; independent read of the… → `lessons-learned-s33`
- **A source guard says which spellings it reads, and compiles each one.** The first guard missed `text-(color:--brand-danger)` and an inline `var(--brand-danger, #e51919)` (same read). The list of spellings is now compiled in the test, so "Tailwind paints text with this" is shown and not assumed.
- A fix for one ground is checked on the others before it is made. With scripts off on a dark device the fallback darkens the page ground only, and the new red is 3.06:1 on the bare… → `lessons-learned-s33`
- **Known limits, measured and left.** The new red is still under 4.5:1 on a 30% brand tint (`bg-brand/30`: 4.07 to 4.22 by entity), and in the dark theme on zinc-700 and on a solid 900-step fill, as the old one was. A field error is not for those grounds. They are named cases in the test, expected under 4.5, so a later change that lifts one shows.

## Lessons learned (Dec 2026, a Sign Out taken back: v0.53.4)

- A form's submit is not yet a leave. SignOutForm told the other tabs, cleared the list filters and marked its own tab as signing out when the form was submitted; the browser's… → `lessons-learned-s34`
- **The tempting fix was worse.** Telling the other tabs only when the page really goes (`pagehide`) leaves them polling while the sign-out is answered, and a poll answered after it re-issues the session cookie on a shared computer. The message stays at the submit; the question moved in front of it.
- **Hold the click, not the submit.** Four hubs stop their waiting count, and two forget a saved draft, on the form's `submit` event; a submit that is raised and then prevented would have run those for a person who stayed.
- **A module flag that means "about to leave" needs an end.** The mark lapses after a minute, for the ways of staying nobody listed (the browser's Stop button).
- **jsdom has no "Leave site?" prompt.** The before and after were run in Chromium with two tabs of a small page (old code: the other tab showed the signed-out screen after a cancel, and the first tab did not show it when a third signed out; new code: neither). The unit tests hold the order of events, not the prompt.
- **At the pin bump a hub does nothing**, unless one of its tests clicks Sign Out with an edit open. A hub that left `useUnsavedGuard` off an editor because of this (Incident & Event Hub, People & access) can put it back.

## Lessons learned (Dec 2026, Sign In Again with unsaved edits: v0.53.5)

- The same fault had a second door. The countdown's signed-out screen posts the same sign-out as the header, tells the other tabs at the submit, and then met the browser's "Leave… → `lessons-learned-s35`
- "Does it ask?" has more than one asker. The first version silenced only the browser. UnsavedLeaveGuard still held the link and opened its question over the signed-out screen… → `lessons-learned-s35`
- **A signal ignored for a while must be kept, not dropped.** `SessionWatch` ignores a signed-out message while its own tab is signing out; a tab that then stayed never heard it again, because the other tab says it once.
- **At the pin bump a hub does nothing**, unless it has a guard over links of its own: that must let `data-discard` through.

## Lessons learned (Dec 2026, names in an index line: v0.53.6)

- A line that people search must keep the names they search for. The split wrote each index line from its entry's first words with every back-quote, asterisk and underscore taken… → `lessons-learned-s36`
- Three heads, and what shipped is the part every read agreed on. The first head also kept code spans as written, with its own pairing of back-quotes. An independent read found a… → `lessons-learned-s36`
- Say the change as a property, and test exactly that. Take the inside-a-word underscores out of a new index line and it must be, character for character, the line the old rule… → `lessons-learned-s36`
- **The check did not move, and that is why no hub has to.** `claudeMdIssues` compares an index line with its entry through `plainText`, which takes every mark off both. A line in the old form and one in the new are the same text to it, so files slimmed by an earlier release pass unchanged, and the script never rewrites a line that is already there. Loosen what is written and leave what is read alone when the two can be separated.
- Known limits, left alone. A code span's back-quotes are still dropped. An underscore that starts or ends a name is still dropped ("shared.tsx" reads "shared.tsx"), and so is one… → `lessons-learned-s27-02`

## Lessons learned (Dec 2026, a Sign Out that holds: v0.54.0)

- The v0.24.1 fix kept one answer clean, and the race is between two. bypassOnSignOut stopped the proxy from adding a session cookie to the sign-out answer. But a proxy wrapped… → `lessons-learned-s37`
- State the rule as something the server can hold. "No answer after sign-out sets a session cookie" can't be met: that answer was decided before the sign-out. What can be held is… → `lessons-learned-s37`
- Compare what was seen, not two servers' clocks. The first head refused a session whose sign-in time was not later than the marker. An independent review ran its own clock test… → `lessons-learned-s37`
- **An `if` around an assertion is a hole with a test's name on it.** The skipped cases were the ones that failed, under a test called "whatever the servers' clocks say". Assert the rule in every case and count the cases; where a table must stop somewhere, hold what lies beyond it with a test of its own.
- The same cookie order had a second victim. On Netlify the proxy's cookie lands after the route's on the sign-in callback too, so a person signing in over the last person's… → `lessons-learned-s28-02`
- **"Nobody is signed out by the release" depends on the order of the steps.** A session with no sign-in record is refused only where there is a marker. The pin alone starts setting markers, so a hub that wraps its callback in a later pull request signs out, once, whoever signed out and in again in between. The pin and the wrap go in one pull request.
- **A guard that can be off without a word ships with the test that says so.** An unwrapped callback, a reader that returns nothing and a framed hub's Lax marker all build and pass a hub's tests. `testing/sign-out` runs the hub's real pieces through one Sign Out; ADOPTING.md makes it a required test. Tried once against a real hub's sign-in file as it was and wrapped (scratch copy, not kept): it named the missing wrap, then passed.
- What is closed, and what is not. Closed: this browser, after its own Sign Out, while the servers' clocks are within five minutes of each other and the marker is left alone. Not… → `lessons-learned-s37`
- What the tests show and what they can't. tests/sign-out-holds.test.ts runs the whole sequence against a small model of Auth.js's session step in both cookie orders, and shows… → `lessons-learned-s37`
- **Left for later:** the shared alerts feed (`createAlertsFeed`) does not stop polling when Sign Out is pressed. That is tidiness now, not the fix.

## Lessons learned (Dec 2026, the first press on a dialog: v0.54.1)

- A callback copied into a ref by a passive effect is one render old for a moment, and a press can land in it. Dialog kept the caller's onClose in a ref and updated it in a… → `lessons-learned-s29-02`
- **The fix is to have no copy.** Only the dialog's own handlers read the ref, and React hands an element its new handlers in the same step that changes the page. So the handlers call `onClose` themselves. *An engineering choice:* a layout effect would also close the gap, but keeps a copy nobody needs. A ref is for a listener added by hand or a timer that must outlive a render; there, update it in a layout effect.
- **No existing test could see it.** Testing Library runs the passive effects before `render`, `rerender` and `fireEvent` return, so a press in a test always came after the ref was right. `tests/dialog-current-onclose.test.tsx` presses from the host's layout effect, which React always runs after the page changes and before any passive effect, and its log proves that order. Test a gap between two steps from inside the gap, never with a timer.

## Lessons learned (Dec 2026, CI without a downloaded database)

- A required check that downloads an image fails when the registry says so. On 2026-12-25 the test job failed before its checkout: the public mirror refused the postgres:16 pull… → `lessons-learned-s39`
- The ruling, and what it covers. His "Option A" (2026-12-19) moved the Project Hub's CI to the runner's own Postgres and his "C1-all" (2026-12-20) moved the other hubs'; neither question named this repository. Asked about this one, the owner (Mike, 2026-12-25) answered: "Use runner Postgres". That replaces "Use the mirror" for this job.… → `lessons-learned-s39`

## Lessons learned (Dec 2026, check what is returned: v0.54.2)

- **Check the value you return, with the same rule as the value you were given.** The after-sign-in address and the Ask the Hub links are held to one small rule in one place (`session/own-path.ts`, private to the package), so the checks cannot drift apart. A rule about a returned value is tested on what is returned.
- **Compared old against new over a generated set before it was settled.** Two things to show: every answer is the fallback or an address on this site, and a hub's own addresses give the same answer as before. The scripts are not kept; smaller sets with a fixed seed are in `tests/session-policy.test.ts` and `tests/assistant-core.test.ts`.

## Lessons learned (Dec 2026, a sign-in button that survives a deploy: v0.55.0)

- **What happened.** A hub's sign-in button did nothing when it was pressed, until the page was reloaded. The button was a form with an inline Server Action, whose id changes with every fresh build, and the tab had been open since before a deploy. Sign Out had been moved off Server Actions for exactly this in October; the other button on the same flow was not looked at. When a fix names one button, search the flow for the same shape.
- **No test could see it.** Every test loads the page and presses in one build, where the id is always right. What shows it is a page from one build and a server from another, or a check that the page holds no Server Action at all. `testing/sign-in-start` is the second kind, and also runs the hub's real route and config through the sign-in library.
- **The rule.** A button that must work in a tab of any age is a plain form to a fixed address (DESIGN-CONVENTIONS §4). `signInStartRoute` is the route; the button's words and look stay the hub's, so there is no form component.
- Two routes, one question, two thresholds. "Did this press come from the hub's own pages?" lives once, in session/own-site.ts, and gives three answers. Starting a sign-in takes… → `lessons-learned-s40`
- Old against new, every combination. Sign Out's answer over 2,016 header and setting combinations: 36 change, each an Origin naming another host with no Sec-Fetch-Site where… → `lessons-learned-s40`
- **Tried on real hubs' source before release.** Scratch copies, not kept: a hub's own page and Auth.js config through the helper, over the real library. It fails on the page the button was reported on and passes on the one that replaced it. This package does not depend on the library, so its own tests use a stand-in.
- Ask the library what a failure looks like before writing the failure branch. The first version took a throw, or no address, for a failed start. Two independent reviews ran the… → `lessons-learned-s40`
- **Not seen:** the hosting platform's cookie order, Safari, Firefox and a real identity provider. ADOPTING.md has the checks after a deploy.

## Lessons learned (Dec 2026, ending a session on the server: v0.56.0)

- **What it is.** The rules for a hub's list of ended sessions, off until a hub passes a store (DESIGN-CONVENTIONS §4 "A session can be ended on the server", with the owner's words; ADOPTING.md "Ending a session on the server"). Each hub takes it in a pull request of its own, with its table.
- **Never throw, and never answer `null`, from the `jwt` callback because of an outage.** The library deletes the session cookie on either, so a short database fault would sign everybody out. The check catches everything, lets people carry on and logs one line a minute.
- "Slow" is not "down", up to ten seconds (changed in v0.60.0: until then the read had no limit, and a page waited for as long as the list did not answer).… → `lessons-learned-s32-02`
- **Wait for a read, never for a write that stands before a way out.** Sign Out awaited its row with no limit, so a database that never answered would have kept the person signed in (independent review). The write now has four seconds.
- **An insert that skips a key does not hold the row.** The store snippet's insert-then-update could lose an administrator's end to the erase job running at the same moment, and still say it was kept (independent review, on a real Postgres). Update, insert, update. A snippet hubs copy is tested like code.
- **A check the page makes for itself must not look like the person.** The session re-check after a refused call re-reads the session, which the idle countdown counts as activity: a page whose calls are refused for another reason would never have reached its idle end. The check carries a mark on its address and the countdown skips it (`tests/session-refusal-recheck.test.tsx`).
- **A shared clock for two times that are compared.** The sign-in time came from `Date.now()` and the first draft's end time from `new Date()`: the same clock in a hub, not in the wiring test, which moves only the first so that a week-old cookie still opens. That test failed on a right wiring until both read one.
- **Additive, shown and not assumed.** v0.55.0's own modules beside the new ones over 220,000 generated tokens, markers, callbacks and requests: no difference with nothing wired (script not kept; a table of 5,040 is in `tests/ended-sessions.test.ts`). The wiring test was run over the real library with a hub's real sign-in files in a scratch copy, right and wrong in several ways, and named each.
- **Not seen:** any hub's own wiring, the hosting platform, a real identity provider, and a real database outage.

## Lessons learned (Dec 2026, an end that can't be confirmed: v0.56.1)

- A write that follows a saved change needs a limit too. v0.56.0 limited Sign Out's write and left an administrator's end to wait for ever. The first hub to use it had to add its… → `lessons-learned-s42`
- **A rule here says no more than the question he answered.** His "G1-agree" was about End Sessions; §4 stretched it to every kind of end. Asked about a change of roles, he said "No. (Agree)" (Mike, 2026-12-25). Name the case an answer covers, and leave the others open, before other hubs build from the text.
- **A list of what a check can't see is held by a test.** The two shapes the review of v0.56.0 left unlisted are in ADOPTING.md step 7 and in `tests/testing-ended-sessions.test.ts`, so whoever closes one is sent to the words.

## Lessons learned (Dec 2026, the line in a session's last hour: v0.57.0)

- **What it is.** A line during the last hour before the seven-day end, off until a hub passes `secondsLeft` (DESIGN-CONVENTIONS §4 "A line warns in the last hour", with the owner's words; ADOPTING.md "Ending a session on the server", steps 2 and 4). A hub that already keeps the list fails its wiring test at this pin until it passes them.
- **Order readings by when the answer arrived, not by what it says.** "The latest end wins" looks right and is wrong: an answer already on its way can put the older cookie back, and the tab would promise a week the browser no longer has. (Since v0.57.1 by when it was asked for: the older cookie no longer decides.)
- **A long timer stands still while the computer sleeps.** The time left is worked out again every half minute from the clock, not waited for in one go.
- **An announced sentence must not follow every reading.** Two readings of one sign-in differ by the time their answers took, enough to turn 3:42 into 3:41 and have it read out again. The first value is kept while it is ahead.
- **A notice that stays must leave the page's end reachable.** The first version stood over a Save row settled at the end of the page, which can be scrolled no further, while its own words said to save (independent review). A floating Save row was clear of it, so the check made only with that one passed. Check a docked notice against the page scrolled to its end.
- Three rounds of moving the page, then a rule that can't jump. The first fix moved anyone near the end, and a floating Save row settled behind the line. The second measured which… → `lessons-learned-s43`

## Lessons learned (Dec 2026, a newer sign-in wins: v0.57.1)

- The first sign-in's rolling refresh races a second one. Sign In Again starts a sign-in while the old session is still good, and each background answer re-issues the cookie it was… → `lessons-learned-s44`
- **Refusing the old cookie is not enough when the new one was overwritten.** A time marker, enough for Sign Out, would have signed the person out: the new cookie was gone from the browser. The newer session needs a second place that nothing else writes.
- A second copy of a session needs every limit of the first. The first draft kept it for a day and honoured it for any older session, so it could open a sign-in after its idle end… → `lessons-learned-s33-02`
- **Next's proxy replaces the answer's cookies when code inside it sets one through `next/headers`.** A callback that runs in the proxy too must not set a cookie there; the proxy's own wrapper adds the deletion to the answer.
- **A cookie deleted with `Max-Age=0` alone can come out as an empty cookie that stays.** When a route also changes a cookie through Next, Next writes the answer's cookies out anew and drops a zero. `expireCookie` says `Expires` too. No unit test could show it; the real app did, in the first run.
- **"Asked" and "arrived" are two different orders.** The line's readings were ordered by arrival because the last cookie to land used to be the true one. Once the server decides, the last question is. When a rule changes, look for what was built on the old one.
- **A generated run found the case the list missed:** signed out and in again at once, where the browser holds no session cookie at the sign-in and a late answer from before the Sign Out still ended the new session.
- Two limits of the same length lose the thing between them. The foundation stops waiting for an administrator's end at five seconds, and the example store left Prisma at its own… → `lessons-learned-s44`
- **A check that reads source says only what is certain.** The first one read `15 * 1000` as 15 ms and took any long timeout in the file for the write's. It now reads the call's own arguments, reports plain numbers and absence, and lists the rest as not seen.

## Lessons learned (Dec 2026, sign-out follow-ups: v0.58.0)

- **The same local file in four hubs is a lift that is late.** "Signed out here" was one text four times (six by the release); `signedOutHere` takes the library's reader as a parameter, since this package does not depend on the library. Compared with the hubs' copy over generated requests, in a scratch copy with the real library too.
- **Two findings that disagree are one finding not yet read closely.** One browser run said an unread refused answer is never reported to the page, another that it always is. Both were right: it is lost when the answer says `no-store`, and any refusal is lost when the call is aborted after its status was read. Say which header and which caller a browser result was seen with.
- **A variable that is deliberately unset in one state needs a twin.** `--seq-floating-save-h` is not set while a notice shows, so "add the notice's room" alone left Back to Top inside a Save bar standing on the line.
- **A source reader passes only what it is certain of.** What it cannot read is listed as not read, never passed and never guessed.
- **A mutation pass finds the rules nobody tested; most survivors are not rules.** Each survivor gets a test or a one-line reason (the pull request lists them).

## Lessons learned (Dec 2026, this file slimmed: v0.58.1)

- **The script wanted to move standing sections too.** Run as it stood, it took entries out of "Releasing" and "The fleet". It gained `--keep` and `--under`; the command for this file is in the script's header. Run it that way again, with a larger `--under` once the short entries that stay have added up.
- **An index line cut before a ruling can read as its opposite.** One ended at "neither…", short of the owner's answer. Four were lengthened by hand to carry the ruling; the check accepts a longer line, and the script never rewrites or moves one, whatever its length.

## Lessons learned (Dec 2026, the top bar and Next's Link: v0.58.2)

- **The bar had never shown for a `<Link>`.** Its click listener is on the document and runs after React's; Next's `<Link>` has by then prevented the default to navigate itself, and the listener took that for a cancelled click. The same on Next 14, 15 and 16 (Chromium, a small app; no script kept): not an upgrade.
- **A click listener cannot tell "Next took it" from "a handler cancelled it".** Both are one `preventDefault` inside React's dispatch. What tells them apart is whether a navigation then begins, and only Next knows: `onRouterTransitionStart`, read from the hub's `instrumentation-client.ts`. So the pin alone changes nothing; the hub adds that one-line file.
- **A plausible shortcut was measured and dropped.** Starting the bar and keeping it while a React transition of our own stayed pending: React finished ours in 6 ms while Next's ran on. Measure a scheduling assumption before building on it.
- A start needs its end in every sequel. The first head started the bar and left it crawling for the fail-safe's 15 seconds when a pending navigation was replaced by one to the page… → `lessons-learned-s36-02`
- **The Home toast was never affected:** `HomeLink`'s handler runs before Next's.

## Lessons learned (Dec 2026, Sign Out waits for a save: v0.58.3)

- **Ending a session on the server made an old race lose data.** A save sent a moment before Sign Out and handled after it used to go through; once the sign-out is recorded on the server it is refused, and the edit goes with the page. A box that saves as it is left always sends its save just before the click. When a release makes the server stricter, list what the browser may still have on its way.
- The press is held; the rule is that it still signs out (engineering choices, not owner rulings). Five seconds at most from the press, a busy button, then the sign-out whatever the save answered (since v0.58.6 a refusal calls it off)… → `lessons-learned-s37-02`
- **No browser API lists requests under way, so `fetch` is wrapped, and the wrap changes nothing about a request or its answer.** It reads only the address and the method, counts until the answer begins (a stream is not held to its end), keeps its state on the window (one wrapper across remounts and module copies), and is undone on unmount. `ignoreSavePaths` and `trackSaves={false}` are the hub's ways out.
- **Nothing under way is the old path, to the letter.** The click is not prevented, so the plain form post still works before the script loads; no hub test that this would move was found by search (no hub was run).
- **jsdom has no blur-before-click and no page that leaves.** The order was driven by hand in the unit tests and measured in Chromium against a small app (the pull request has the table). A press still held when a test ends leaks its listener into the next test: finish it in `afterEach`.
- **A press taken clean must stay taken.** The first head checked for unsaved changes at the press and posted up to five seconds later; a page that turned unsaved in between met the browser's "Leave site?", and the person stayed signed in while the other tabs said signed out (two independent reviews, in Chromium). The post now says first that the leave is agreed. When an action is split in time, re-read every check made at its start.
- **Zero in flight is not quiet.** A page that reads one answer and then sends its next save has nothing under way in between, and looking again at once lost that race half the time. The wait ends only after the page has stayed quiet for 150 ms.
- **Watching a promise marks it handled,** so a failed write the page never looks at stopped being reported as unhandled. Shadowing its `then` to see whether the page handles it does not work (an `await` does not call it). What does: the wrapper is the only holder of the promise it watches, so it hands the page another that follows it (independent review, measured in Chromium). `trackSave` cannot, because its caller keeps the original.
- **A prompt that stops the page stops what the page owes.** With the leave agreed only at the post, a tab closed during the wait on a page that had turned unsaved met "Leave site?"; unanswered, nothing was sent. The leave is agreed for the whole wait, the listeners stay for the moments after the post, and the agreement is taken back when the page stays or a hub's listener cancels the post.
- A request sent "in case" is sent in the ordinary case too. Keeping the page-going listener up through the post made every held Sign Out post twice; the second arrived with no… → `lessons-learned-s16`
- **Six reads on one path: the special case came out at the cap, and the limit is written down.** A hidden page now sends nothing early and the form is always posted when the wait ends. What is left: a sign-in made in another tab while an old tab's Sign Out is still under way can be ended by it (DESIGN-CONVENTIONS §4, "What it does not cover"). When each fix to a rare path opens the next fault, take the path out and say what is not covered.
- **Not covered:** a press before the script loads, a save in another tab, a sign-out sent by anything but `SignOutForm`, a save refused for its own reason (covered since v0.58.6), one slower than five seconds, one sent without `fetch` and not wrapped.

## Lessons learned (Dec 2026, the question while a form is being sent: v0.58.4)

- A question about something still under way can be overtaken by its answer. "Your changes are still being saved" is true when the question opens and may be false a second later, with the dialog in front of the page's own message. The words follow the page while the question is up: refused, they turn into the ordinary ones; saved, the question closes and, since v0.58.5, the Sign Out that was pressed goes ahead. The owner's ruling (2026-12-27)… → `lessons-learned-s17`
- **"Busy" is not "everything here is being sent".** The first documented wiring was `saving: busy`; in a form that stays editable, words typed after the send were in no request and the question called them "still being saved" (independent review, two readers). The flag means the page holds exactly what was sent, so the recipe compares the two. A documented example is tested by doing what a person can do next, not only by its happy path.
- **An additive option on a shared hook is proved by driving old and new code with the same generated steps,** not by the option's own tests: v0.58.3 and this release gave the same page, focus, posts and browser prompts for every caller shape without `saving` (the pull request has the numbers; no script kept). Break the new code on purpose once, to see that the comparison can tell.
- "No longer unsaved" is not "saved" (v0.58.5). While the question only closed, every way for the page to become clean could be treated alike. Once a saved answer signs a person out they part: an editor that said so, one that left the page while its edit was being sent, and one refused and then dropped. Only the first signs anyone out. The first build remembered only the page's last state, so with two editors the refusal was forgotten once the other was all that was left (three of four independent readers); it now goes by everything seen since the question opened, kept in the guard and not in a render. The readers also found the action firing under the signed-out screen, where it could end the next person's session, and over a saved answer that had something to say (`toRead`). And another save could be refused in the five seconds it then waited, with nobody told. The owner's ruling (2026-12-28)… → `lessons-learned-s17`

## Lessons learned (Dec 2026, a pressed Sign Out is called off by a refused save: v0.58.6)

- **Decide at the end of a wait, not at the first bad news in it.** Acting at the refusal would have covered the page before it showed its own words, and disarmed the request that signs out a tab closed during the wait.
- **A page can cause the failure by leaving.** One hub's page aborts its own save as it goes. Counted as a refusal, the person would have stayed signed in with nobody told. `pagehide` was covered first; review found the same abort at `beforeunload`, where a slow next page means no `pagehide` inside the wait. List every moment a page can start to go.
- **"Stop and let them try again" needs a way out.** A page that sends a refused edit again at every press could never have been signed out of. Sign Out Without Saving calls no flush and is never called off.
- **Words shown for a count are true of everything that opens them.** A 401 means the session is over, so "You are still signed in" was false over it (three of four reviewers); it signs out as before. A lost answer may have been saved, so the words do not say "lost".
- **When "it always happens" stops being true, look for what was cleared or switched off because of it.** One hub keeps its own leave prompt quiet for fifteen seconds from the press.
- **A dialog that opens by itself does not open on a button** (`Dialog focusTitle`): the person may still be pressing Enter.
- **A guard that ends a race early must also leave its reason behind.** With the note removed every test passed, because each left the page in a state still visible at the end. Test the case where only the note is left.

## Lessons learned (Dec 2026, six small follow-ups: v0.58.7)

Six session follow-ups logged 2026-12-17 to 2026-12-26. Each is an engineering choice, not an owner ruling; none was put to the owner. DESIGN-CONVENTIONS and the code's comments… → `lessons-learned-s40-02`

- **A test with `act()` cannot see a gap between a commit and its passive effects.** `act()` runs them at once; a browser runs them a task later. The gap showed only with a root rendered without `act()` and a click sent from a layout effect of the same commit.
- **Dim the ground, not the ink.** Lowering a white mark's opacity on hover fails first on the lightest fill; darkening the ground passes on all.
- A message about a button belongs where the button is. A seventh fix, words for an Undo whose request got no answer, was built as a toast and taken out before release: in four… → `lessons-learned-s39-02`
- **"Announce it" belongs to the call site.** Only the page knows whether a box is the result of a press, so the prop is opt-in.

## Lessons learned (Dec 2026, an Undo that got no answer: v0.59.0)

`ui/UndoDelete.tsx`: an Undo whose request got no answer says so in the strip beside Undo Delete, tied to its ticket; where the page has no button for that delete, a toast names the record and no button. No list of notices. DESIGN-CONVENTIONS §3 "Deletes can be undone for 30 minutes" has the rule, the three sentences and the limits. **An engineering choice, not an owner ruling;** the words are under the owner's standing approval of wording and were not shown to him. Not verified: a real browser, a screen reader, a hub's suite against it.

## Lessons learned (Dec 2026, the focus kept clear of the Save row: v0.60.1)

DESIGN-CONVENTIONS §3 "The Save row follows you…", items 3 and 8: the rule and its limits. **Engineering choices, not owner rulings.**

- **Scroll-padding acts only when the browser scrolls,** so while held the bar scrolls the page itself, at three moments only.
- **An observer is a scroll listener too.** The IntersectionObserver reports a scroll, and the page fought one. A move needs a cause that is not the person's scrolling.
- **A press runs from its first down to its click; on touch `pointerup` comes before `mousedown`.** A page moved in between loses the click.
- **A focusin is not always a focus that moved:** the window getting its focus back sends one to the same element.
- **Not fixed:** focus on a button inside the held row can move the page (item 8(h)).

## Lessons learned (Dec 2026, the top bar and file links: v0.60.2)

Only a plain `<a>` whose answer is an attachment (`Content-Disposition: attachment`) carries `{...NAV_PROGRESS_OFF}`, never `download`; never a file shown in the tab, a `<Link>` or a link to a page (DESIGN-CONVENTIONS "Navigation shows pending state too"). Since v0.60.3 `ExportBar` has no `download` and `SessionWatch` counts a marked click. **An engineering choice, not an owner ruling.**

- **A constant a server component spreads lives outside `"use client"`** (`ui/nav-progress-off.ts`): from a client module the spread adds nothing.
- **The browser asks "Leave site?" before it sends the request,** so nobody knows yet whether a file comes: while edits are unsaved the answer opens in a new tab (v0.60.3).

## Lessons learned (Dec 2026, notes and a known limit pinned: v0.60.4)

No shipped code changed. The owner's standing rule of 2026-12-28 is in docs/WORKING-WITH-THE-OWNER.md; the `nosniff` rule is DESIGN-CONVENTIONS §4, "A browser runs only what the hub says a response is". **Engineering choices, not owner rulings.**

- **The slim script had nothing left to move:** its smallest step moves entries over 500 bytes, and none it may move was left. Its own split (`splitClaudeMd` in `testing/claude-md.mjs`) was run once with `entryBytes: 450`, the same kept sections, and one more kept because its index line would have stopped short of the owner's answer. One index line (`lessons-learned-s12-02`) was lengthened by hand, because the cut fell before "not".
- **A test can pin a limit.** `tests/sign-out-page-went.test.ts` holds what a sign-out sent as the page went does to a newer sign-in, and says it is not wanted, so a later change has to say so.

## Lessons learned (Dec 2026, the nosniff header shown on one deploy: v0.60.5)

Notes only: no shipped code, test or workflow changed. DESIGN-CONVENTIONS §4 "A browser runs only what the hub says a response is" and ADOPTING "At the v0.60.4 pin", step 1, said no deploy had shown the platform half; they now say what one did. **Engineering choices, not owner rulings,** except that the header check itself was allowed by the owner on 2026-12-28, as the coordinating session reported it (none of his words were handed on, so none are quoted).

- Shown, and by whom. On 2026-12-28 one hub that had taken the three places was deployed on the hosting platform, and the coordinating session made that one check: six… → `lessons-learned-s40-03`
- **Not checked on any deploy:** an image resized under `/_next/image`; Next's bare 500; any signed-in page or signed-in API answer; whether the path-tidying 308 occurs on the platform for a doubled slash or for a path the proxy lets through.
- **Two more answers without the header, seen under `next start` only:** Next's bare 500 and the HTTP server's own refusals before Next is reached (400, 417, 431). §4 lists them; the list is what has been found, not a claim that there are no others.

## Lessons learned (Dec 2026, a browser check's server and idle connections: v0.60.6)

A hub's browser check starts `next start` with a keep-alive timeout longer than the run, on Playwright's `webServer` command only: `keepAliveFlag()` from `testing/browser`. See DESIGN-CONVENTIONS §8; ADOPTING "At the v0.60.6 pin". *An engineering choice, not an owner ruling.*

- **The fault.** On one hub's main the link check failed once with "read ECONNRESET" and passed on its retry, which with `failOnFlakyTests` skips the deploy. A keep-alive race: the default server closes an idle connection after about 6 s, and Playwright's `page.request` reuses an idle socket in that instant.
- **Never answer such a failure with a retry.** One in the link helper was built and withdrawn before release: some hubs of the family already ran with the flag.
- **The cost.** The test server differs from a default `next start` in this one setting.
- **Not verified:** whether CI's Node has the same 1 s buffer; the rate on a real runner.

## Lessons learned (Dec 2026, the first theme stamp and a scan at rest: v0.61.0)

- A theme stamped after the page is painted fades every control, and a scan can read the fade. ThemeToggle stamps before the paint and holds transitions off for that one stamp… → `lessons-learned-s17-02`

## Lessons learned (Dec 2026, the browser check sends nothing: v0.62.0)

- A browser check starts real servers, and they take the developer's settings unless the check says otherwise. noSend (testing/no-send) holds two locks: every server the check… → `lessons-learned-s17-03`

## Lessons learned (Dec 2026, the second post of a held Sign Out: v0.62.1)

- An ordinary held Sign Out posts twice, and a late answer can hand the second one the ended session back. It then deleted a new sign-in's cookie. The route now opens the… → `lessons-learned-s17-04`
