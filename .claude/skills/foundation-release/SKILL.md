---
name: foundation-release
description: Ship a @sequel/foundation release end to end — version bump in the PR, squash-merge, automatic vX.Y.Z tag via CI, then fleet pin-bump PRs with the lockfile correctly re-resolved. Use when asked to release, tag, cut a version, bump the foundation across the hubs, or roll a shared change out to the fleet.
---

# Foundation Release

The release action is the **version bump inside the PR**. Merging to main tags it; nothing is pushed by hand.

## How tagging works (no owner step)

`.github/workflows/ci.yml` has a `tag` job that runs after `test` on every push to `main`. It reads `package.json` `"version"`; if `refs/tags/v<version>` does not exist it creates a GitHub Release `v<version>` targeting the merge commit (`gh release create --generate-notes`, `contents: write` via the workflow token). A merge that does not change the version is a no-op. Remote Claude Code sessions cannot push tags themselves (the git proxy limits pushes to work branches), so never try `git push origin vX.Y.Z` from a session — let the job do it.

## Step 1 — The release PR

One PR carries everything (CLAUDE.md "Releasing"):

1. Code + tests.
2. Every doc surface: README contents table, ADOPTING "what's in the box" row (and layout step if wiring changed), DESIGN-CONVENTIONS / DECK-CRAFT / AI-CRAFT entry when the change is a convention.
3. `package.json` `"version"` bumped (patch = additive prop/fix, minor = new primitive or convention, major = breaking), and every `#vX.Y.Z` pin example in README.md / ADOPTING.md moved to the new version.
4. `npm run typecheck` and `npm test` green locally.

**Review it before it merges (since v0.53.1).** This repository's own pull requests are judged by the review gate (`.github/workflows/review-gate-self.yml`, CLAUDE.md "The review gate"): run the `sequel-hub-independent-review` skill and post its record on the PR. **The status here comes from comments only** (since v0.53.2: this repository is public and GitHub blocks `pull_request_target` on public repositories by default): opening or pushing to the PR sets no status, and the new head has none until a comment is posted, edited or deleted. After every push, post the record or its `merge-main` delta: that comment runs the gate. A push usually leaves a missing status, not a red one (a comment's run that starts after the push can also judge the new head red); no green carries over. docs/REVIEW-GATE.md "The foundation's own pull requests" has the account of why and what has been seen run. Its tiers come from `.sequel-review.json` (`review-gate/`, the gate's workflows, `access/`, `session/`, the gate's three tests and the file itself at tier 3). Once the owner's "main: independent review" ruleset exists here, the PR merges only when `test` passes **and** `independent-review` is green on its exact head; look at the setting (`gh api repos/SequelOrtho/sequel-foundation/rules/branches/main`) rather than assuming, and never merge on red either way.

**The auto-merge order (since v0.53.1; the session's process rule, an engineering choice, not an owner ruling).** (1) Open the PR with auto-merge **off**. (2) Run the review and post the record. (3) Switch auto-merge **on** only once `independent-review` is green on the PR's exact head (and `test` is green). (4) Before any push to such a PR (a fix, a merge of `origin/main`), switch auto-merge **off** first; switch it back on only when the new record is green on the new head. (5) While the rules that apply to the default branch (`gh api repos/<owner>/<repo>/rules/branches/main`) do not list `independent-review`, leave auto-merge off altogether and merge by hand once both are green: auto-merge would wait for `test` alone. Until the owner creates this repository's "main: independent review" ruleset, that is the case here. On 2026-12-19 the Project Hub's #792 auto-merged while its status was red, because its ruleset had no target branch and auto-merge had been left on.

Merge method: `SQUASH` (GitHub `enable_pr_auto_merge`, or a manual squash merge; the squash title follows `type(scope): subject (#N)`). GitHub deletes the branch (auto-delete head branches is on fleet-wide). Confirm with `pull_request_read get` (`merged_at` set). If enabling auto-merge is refused, or a manual merge is refused with "Required status check 'test' is expected" while the check is green, the branch is behind main (the ruleset requires up-to-date branches): switch auto-merge off, merge `origin/main` into the branch (a merge commit, never a rebase on a shared branch) and push. That merge is a new head: the record needs a `merge-main` delta whose `to` is the full 40-character merge SHA, or a fresh round, or `independent-review` goes red. Switch auto-merge back on (where the rules list `independent-review`) or merge by hand only once that new record is green.

## Step 2 — Confirm the tag

Wait for the main-branch run (test + tag, ≈1 min), then:

```
git ls-remote --tags origin vX.Y.Z
```

Expect one line ending in `refs/tags/vX.Y.Z` whose SHA is the squash-merge commit. If the `tag` job failed, read its log; the fallback is the owner running `git tag vX.Y.Z <merge-sha> && git push origin vX.Y.Z` from a local clone, or cutting a Release from the GitHub UI targeting main. Until the tag exists, fleet PRs may pin the **full 40-char merge SHA** (`github:SequelOrtho/sequel-foundation#<sha>`) and swap the spec later.

## Step 3 — Fleet pin-bump PRs

For every repo in the fleet table (CLAUDE.md), including `sequel-app-template`:

1. `git fetch origin main && git checkout -B claude/pin-foundation-vX.Y.Z origin/main`
2. Check the lockfile's npm major first (`grep -c '"libc"' package-lock.json` > 0 ⇒ npm 11, e.g. `missed-punch-hub`) and put that npm first on PATH. Then `bash <foundation>/scripts/pin-foundation.sh <app-dir> vX.Y.Z` — edits the spec, runs the **explicit** `npm install "@sequel/foundation@github:…#vX.Y.Z"`, and fails unless the lockfile's resolved SHA matches the tag. (A plain `npm install` after a hand-edited spec reports "up to date" and keeps the old SHA — that is why the script exists.) The lockfile diff must be exactly 3 lines (spec, version, resolved); anything larger is the wrong npm — discard and redo.
3. A hub with the review gate's caller (`.github/workflows/review-gate.yml`) moves that file's one `uses: …@vX.Y.Z` line to the same release by hand, in the same PR, only to a release that has the gate (v0.38.0 or later), and only after the tag check in docs/REVIEW-GATE.md ("Adding it to a hub", step 1). It is a CI file, so the PR is reviewed at the top tier; the hub's ruleset requires `independent-review` before it merges (owner's setting, 2026-12-19).
4. If the release changes shared behaviour, apply it in the app in the same PR (new exports go through the Acquisition Hub's `components/ui/index.ts` shim; regenerate committed guides where the repo requires it — Project Hub `build:user-guide` with version bump, Document Hub `build:user-guide`, Acquisition Hub `build:reviewer-guide`; Scheduler's testers guide is gitignored; Incident/Audit have none).
5. Run the app's full gate as its CI does (`prisma generate` / `next typegen` first where CI does — the script's targeted install skips the postinstall Prisma codegen, so run it by hand; typecheck · lint · test · build with CI's placeholder `DATABASE_URL`).
6. Commit with the session trailers, push, open the PR with auto-merge off, run the hub's independent review and post its record on the PR (the hub's `CLAUDE.md`), then follow the auto-merge order in Step 1: auto-merge on only once `independent-review` and `test` are green on the exact head, off before any further push, and left off (merge by hand after green) wherever the hub's rules for its default branch do not list `independent-review`. As read on 2026-12-19, every gated hub's ruleset requires `independent-review`; look before relying on it (`gh api repos/<owner>/<repo>/rules/branches/main`). Method: **`MERGE`** for `Sequel_Ortho` and `sequel-doc-hub`, `SQUASH` everywhere else. GitHub deletes the branch; confirm `merged_at` afterwards. If a PR is `clean` with both checks green and auto-merge on and it is still open, auto-merge didn't fire — merge it by hand with the same method. `next/font` "module-not-found" on `montserrat_*.module.css` is a Google Fonts fetch blip: one re-run.
7. Live check for Netlify-hosted hubs: Netlify `get-project` → `currentDeploy`, then `get-deploy` — its `title` reads `gh-actions: <sha> on main`; fetch the deploy **permalink** (`https://<deploy-id>--<site>.netlify.app`), not the apex, which Cloudflare bot-challenges from a container.

Run independent repos in parallel (one subagent per hub is fine); the npm git-dep cache is shared, so bump one small repo first to warm it. Tell each subagent: open the PR but don't merge (you review diffs, then merge); retry fetch/push on proxy 503s with backoff and verify pushes with `git ls-remote`; stop any dev server or DB it starts. Two green PRs in one repo race the strict ruleset — after the first merges, merge `origin/main` into the second before merging it.

## Step 4 — Close out

- Record any new lesson in CLAUDE.md "Lessons learned" (same PR as the change that taught it, or a docs-only follow-up).
- Branch cleanup is automatic (auto-delete head branches); only branches merged before Sep 2026 or never PR'd need a local `git push origin --delete`.
- Report: release SHA + tag, one row per fleet repo (PR, merge SHA, live deploy id), anything deliberately left out.
