# The review gate

A hub's pull request can merge with no independent review, because the review is a skill
(`sequel-hub-independent-review`) that a session may or may not run. It happened in
`outreach-directory` in November 2026: two pull requests merged on "CI green" alone. The review
gate makes a missing review visible: a commit status, **`independent-review`**, that is green only
when a finished review record covers the pull request's exact head.

It was built and reviewed in `outreach-directory` (pull requests 5 and 6 there, 2026-11-10) and
moved here the same day so every hub runs one copy (owner, asked whether to copy the script into
each hub or keep it here once: "Yes put the gate script and reusable workflow in
sequel-foundation").

- The rules: [`review-gate/review-gate.mjs`](../review-gate/review-gate.mjs), tested by
  `tests/review-gate.test.ts`. Every rule fails closed: what can't be read is a reason for red.
- The workflow hubs call: [`.github/workflows/review-gate.yml`](../.github/workflows/review-gate.yml).
- The file a hub copies: [`review-gate/caller.yml`](../review-gate/caller.yml).
- This repository's own caller, for its own pull requests (since v0.53.1; on comments only since
  v0.53.2): [`.github/workflows/review-gate-self.yml`](../.github/workflows/review-gate-self.yml).
  Below, "The foundation's own pull requests".

## Adding it to a hub

1. Copy `review-gate/caller.yml` to the hub's `.github/workflows/review-gate.yml`. If the hub's
   default branch is not `main`, change `branches: [main]` to its name. Change nothing else. Its
   last line is the pin, an exact release tag:

   ```yaml
       uses: SequelOrtho/sequel-foundation/.github/workflows/review-gate.yml@v0.38.0
   ```

   **The pin is safe only while release tags here are protected, and only for a tag that names
   the release's real commit.** The called workflow runs with a token that sets the hub's
   `independent-review` status and can read the hub, so whoever could change what a release tag
   names could change what every hub runs. Two things cover that:

   - **A tag ruleset on this repository for `v*` that blocks updating and deleting** (owner,
     2026-11-10, asked whether to protect release tags: "yes I want protected v* tags"; then "I
     added the tag ruleset"). It is a repository setting that cannot be seen from the code: look
     at Settings → Rules → Rulesets before relying on it, and keep its bypass list empty. Once a
     release tag exists, it cannot be moved.
   - **A check each time a hub pins or moves to a release**, because that ruleset does not stop
     someone with write access here from creating a release's tag early, on a commit of their
     own (the release job leaves an existing tag alone). Before pinning `vX.Y.Z`, confirm the tag
     names that release's merge commit on `main`, in a checkout of this repository:

     ```bash
     git fetch --prune origin "+refs/heads/main:refs/remotes/origin/main" "+refs/tags/*:refs/gatecheck/tags/*"
     ```

     ```bash
     T=$(git show-ref --verify --hash refs/gatecheck/tags/vX.Y.Z) && git merge-base --is-ancestor "$T^{commit}" refs/remotes/origin/main && git log -1 --format='%H %s' "$T^{commit}"
     ```

     The fetch copies every tag, under its exact name, into a namespace of its own
     (`refs/gatecheck/tags/`), and `git show-ref --verify` then reads the one ref with exactly
     that full name, or fails. Both halves matter: asked for a tag or a ref by name in the usual
     way, git quietly falls back to a branch or tag whose name merely ends the same way when the
     real one does not exist yet, and a listing such as `git ls-remote` shows such look-alikes
     too. The second command must succeed and print a line. If it fails, either the release's
     tag does not exist yet or its commit is not in `main`'s history: stop. The line it prints
     must be that release's merge, the squash-merge of the pull request that set the version
     (`… (vX.Y.Z) (#N)`). Anything else: do not pin, and tell the owner.

   Never pin a branch.
2. Add the "Working with the gate" rules below to the hub's `CLAUDE.md`, so a session knows to run
   the review, what the record must carry and what red means.
3. The gate judges a pull request only once the caller is on the hub's default branch, so the pull
   request that adds it is not judged by it. The next one is.
4. **It only colors a status until the hub's default-branch protection (ruleset) requires
   `independent-review`.** That is a repository setting for the owner, available where the
   repository's plan allows required status checks. Until then a red status does not stop a merge.

The caller runs on `pull_request_target` (pull requests into the default branch) and on PR
comments, so the hub's default branch decides which copy runs, and the called workflow checks out
`sequel-foundation` only, at the commit of the release the hub pinned. No code from the hub or from
a pull request runs, and the job's token can write commit statuses and nothing else. Never add a
step, a checkout, an install or a `workflow_dispatch` trigger to the caller, and never a `cache:` to
the called workflow's setup step: a cache restored on `pull_request_target` can be one that a pull
request's own run wrote.

## The foundation's own pull requests

Since v0.53.1 this repository judges its own pull requests with the same gate. The owner's words
(Mike, 2026-12-19), after the session read the fleet's rulesets: "I noticed that Foundation,
Zilretta Order, and Continuity don't have independent-review in place (they probably should)";
asked "Do you want the foundation gated as I've described, with a pre-build pass first?": "Zilretta
and Continuity are saved and yes on the foundation gated question"; and asked "do you want my
recommendation on both foundation questions, an empty bypass list and no change for outside
contributors?": "I will take your recommendations".

How it differs from a hub:

- **It is public, so its status comes from comments only (since v0.53.2).** GitHub blocks
  `pull_request_target` on public repositories by default ("Securely using pull_request_target":
  "GitHub provides a default event policy that blocks the `pull_request_target` event in public
  repositories."; private and internal repositories, which every hub is, are not affected). So
  the caller has one trigger, a pull-request comment created, edited or deleted. What that means
  for a session:
  - **After every push** (a fix, a merge of `main`) the new head has **no** `independent-review`
    status until a comment on the pull request is posted, edited or deleted. Post the record, or
    its `merge-main` delta, after every push: that comment runs the gate.
  - **A missing status is the usual signal here, not a red one.** Once the ruleset below requires
    the status, a commit without it cannot merge (fails closed). Until then nothing blocks. One
    edge: a comment's run that was queued before a push but starts after it judges the NEW head
    (it reads the head when it starts), so a push can also leave a red status. Either way no green
    carries over.
  - A green status never carries over to a new commit: a status belongs to a commit.
  - Each run reads the pull request's head when it starts and posts on that commit
    (`review-gate/review-gate.mjs`, `const head = pr.head.sha`), so a run started by an older
    comment judges the current head, never an earlier one.

  The owner chose this. Asked "Do you want option 2, judging the foundation's pull requests by the
  comment trigger only, or option 1, allowing the trigger in the repository's settings?", he
  answered (Mike, 2026-12-19): "Option 2". Option 1, an Actions policy allowing
  `pull_request_target`, was declined: no security setting changes.

  *How it was found (2026-12-19).* v0.53.1 shipped the caller with both triggers. On the first
  gated pull request (#134) the `pull_request_target` run ended in "Startup failure" in 0 seconds,
  with no job and no referenced workflow (run 50519181339). The run page's annotation says why: "GitHub restricts
  `pull_request_target` on public repositories by default. To allow the event trigger, configure
  an Actions policy." The API does not return that text; read the run page first. #133's review,
  four reviewers and a coordinator, had judged it would run from pages that do not mention this
  policy. A workflow that runs only once it is on the default branch is proven by its first real
  run, not by reading.

  *What has been seen run, and what not (2026-12-19).* Run 50521882363 (a comment edited on #133,
  already merged) showed the comment trigger fires and that `main`'s caller and the `./` reusable
  workflow load at 9a0805042, with the pin and checkout steps passing; it then stopped ("Pull
  request 133 is closed; nothing to set") and judged nothing. Run 50523741645 (a comment posted on
  #134, open, at 18:29 UTC) read that pull request and set `independent-review` to failure on its
  head c1decd0 ("Independent review: no review record on this pull request."), from
  `github-actions[bot]`, with `GATE_SHA` 9a0805042. **Not yet seen:** a record by someone with write
  access being counted (the collaborator-permission lookup) and a green status; the first review
  record posted on an open pull request here will show it.
- **It runs `main`'s copy, and has no pin to move** (an engineering choice, shown to the owner as
  the design, not asked). The caller, `.github/workflows/review-gate-self.yml` (shown in the
  Actions list as "Review gate"), is `review-gate/caller.yml` line for line except its trigger
  block, its job filter (a comment on a pull request) and its last line, `uses:
  ./.github/workflows/review-gate.yml`. A comment's run loads the caller from the default branch,
  `main`, and a `./` reusable workflow is loaded "from the same commit as the caller workflow",
  so `job.workflow_sha` is `main`'s commit at the event, and the called job checks out this
  repository at that commit and runs its `review-gate/review-gate.mjs` (observed: runs
  50521882363 and 50523741645 loaded `main` at 9a0805042; above for what each showed). A pull request that changes the gate (the rules, the
  reusable workflow or this caller) is therefore judged by the rules already on `main`; its own
  rules take effect on the first comment after it merges. A pinned tag was the other choice:
  each release that changed the gate would have needed a second pull request after its tag
  existed.
- **Its review tiers are its own.** The review skill's built-in triage rules are shaped for a hub,
  so `.sequel-review.json` at the root puts `review-gate/`, the gate's workflows, `access/`,
  `session/`, the three tests that hold the gate and its tiers (`tests/review-gate.test.ts`,
  `tests/review-gate-workflow.test.ts`, `tests/sequel-review-config.test.ts`) and the file itself
  at tier 3; `graph/`, `notify/`, `llm/`, `assistant/` and `connector/` at tier 2 with
  the runtime and access lenses; `undo/` at tier 2 with the data lens; and `.claude/skills/` at
  tier 1. Every other path keeps the skill's defaults (`.github/workflows/` tier 3, `package.json`
  tier 2, code tier 1, docs tier 0).
- **A release pull request is reviewed like any other.** Once the ruleset below exists, a release
  merges only with a record on its exact head; after a merge of `main` into its branch the record
  needs a `merge-main` delta with the full `to` SHA, or a fresh round; until that comment is
  posted the new head has no status at all.
  Auto-merge goes on only once the record is green on the exact head, off before any push, and
  stays off (merge by hand after green) while the default branch's rules do not list
  `independent-review` (CLAUDE.md "Releasing", "The auto-merge order"; the session's process
  rule, not an owner ruling).

**The owner's step, once the caller is on `main`.** The pull request that adds the caller is not
judged by it (as in "Adding it to a hub", step 3): wait until a later pull request shows an
`independent-review` status, then create the ruleset: Settings → Rules → Rulesets → New branch
ruleset; name "main: independent review"; enforcement Active; target the default branch ("Include
default branch"); require status checks: `independent-review` (from GitHub Actions, as on the hubs);
bypass list empty. A ruleset with no target branch requires nothing (the Project Hub's #792 merged
on red that way on 2026-12-19). The session reads rulesets and never changes them.

## Working with the gate (paste into a hub's `CLAUDE.md`)

These are working rules for sessions, not owner rulings, except where a ruling is quoted. The
quoted rulings were made by the owner for `outreach-directory` on 2026-11-10 and travel with the
gate.

- **Run the review.** Before telling the owner a pull request is ready, and before any merge, run
  the `sequel-hub-independent-review` skill and post its record on the pull request. "CI green, no
  review comments" is not a review. If the owner gives a go-ahead while `independent-review` is red
  or missing, say what it is waiting on and let them decide.
- **What the record must carry**, beyond the skill's format up to v2.2 (skill v2.3 writes these
  itself):
  - `triageLenses`: the `lenses` array triage printed (`[]` at tier 0), next to `reviewers`.
  - `headSha`, and the `to` of a delta that ends at the head, as the **full 40-character** commit
    id. A short one never matches. Other ids in the record may be short.
  - `reviewers` is the roster of the full review and stays that way. The agents of a later round
    or of a delta review go in `history` or on the delta, never appended to it (a repeated lens
    there reads as a missing reviewer).
  - Every tier posts the full comment with the JSON block, tier 0 included. `repo` and `pr` are
    this pull request's.
- **One record comment per pull request, marker first.** The comment has
  `<!-- sequel-review v1 -->` at the start of a line (the first line, alone, as the skill posts
  it) and the gate reads the first fenced `json` block after it. It must be an ordinary PR
  comment, not a review comment. **Any comment by someone with write access that has the marker at
  the start of a line is taken as a record**, whatever else is on that line and even inside a code
  block (owner: "the marker rule is fine"). To talk about the marker in a comment, put it inside a
  sentence, in backticks or in a `>` quote, never at the start of a line.
- **Who may post a record:** someone with **write access** to the repository (owner, asked whether
  read-only members and collaborators should count: "write access only"). GitHub's "member" or
  "collaborator" label is not enough; the gate looks up the poster's permission. Sessions post
  from the owner's login (owner: "my own login").
- **Red means one of** (the status line says which):
  - no record from someone with write access;
  - a record for another pull request or an older commit;
  - a change after the review that is not recorded as reviewed (only a clean merge of the default
    branch may be `reviewed: false`);
  - a verdict other than `clear` / `clear-with-advisories` (`blocked` and `escalated` are red; an
    escalated review turns green when a newer record, written after the owner answered, passes);
  - a blocker or should-fix not `fixed`, `superseded` or `accepted-risk`;
  - no `triageLenses`, or one that isn't what triage would name (`correctness` at tier 1 and up,
    `access` too at tier 3, `[]` at tier 0); a named lens nobody read; fewer reviewers than
    triage's rule names (tier 1: one; tier 2: one for the risk lenses and one for the behavior
    lenses, where each is named; tier 3: one per lens, each lens once);
  - the newest record can't be read (no fenced `json` block, a typo in it, another schema). The
    newest record decides, newest meaning **edited last**, and an unreadable one is never skipped
    for an older one: edit or delete that comment.
- **`error` instead of red or green** means the gate could not finish once it had read the pull
  request (GitHub kept failing, or it could not find out who posted a record). Re-run the "Review
  gate" workflow or post any comment.

## What it cannot catch

- **A false record.** The tier and the verdict are the record's own claims, and anyone with write
  access can post a status by hand. The gate catches a review that was forgotten, cut short or
  left stale.
- **Someone with write access who means to get round it.** Anyone with write access to a
  repository can add a workflow on their own branch that posts `independent-review: success` on
  their own commit. Requiring the status to come from GitHub Actions in the ruleset does not stop
  it, because that workflow also runs as GitHub Actions. The gate stops accidents, not a
  determined person with write access.
- **Strangers on a public repository can turn a pull request red or stall it, never green.** This
  repository is public. Anyone can open a pull request from a fork at the same commit as an open
  pull request here and comment on it (a status belongs to the commit, so the gate's red on theirs
  is red on ours until our next comment), or post more than 3000 comments (the gate then stops reading and sets
  `error`; hiding a comment does not take it out of the count, so delete them and lock the
  conversation). Neither lets anything merge. No one
  without write access can post a record that counts. The owner chose to leave outside
  interaction as it is (his "I will take your recommendations", 2026-12-19, above).
- **A run that writes nothing.** A run that never learns which commit it is judging (the pull
  request can't be read at all), whose error status can't be posted, whose job is killed, or
  that stops at "Pin the gate to this workflow's own commit" leaves the status from the earlier
  run in place. **A red "Review gate" run must be re-run before a green `independent-review` is
  trusted.**
- **A change to the two GitHub actions the job uses.** `actions/checkout@v4` and
  `actions/setup-node@v4` are pinned by GitHub's own major-version tags, as in every other
  workflow in the family, and setup-node downloads Node at run time. Whoever controls those runs
  code in the gate's job. The protected release tag covers the gate's own code, not these.
- **Two open pull requests at the same commit** share one status (a status belongs to a commit;
  owner, asked whether that is acceptable: "yes").
- **A merge while the status is red**, until the repository's ruleset requires it, and while a
  ruleset of the right name targets no branch: look at what the branch's rules return, not only at
  the ruleset's name. Auto-merge left on then merges on red.

## Releasing a change to the gate

The gate ships with the package: a change here is a normal release (version bump, CI tags it).
A hub keeps running the release its caller pins until a pull request in that hub changes the
pin: one line, by hand, normally in the same pin-bump pull request that moves the package
(`scripts/pin-foundation.sh` moves the package only), after the check in "Adding it to a hub"
step 1 that the tag names the release's merge commit. Move it only to a release that has the gate
(v0.38.0 or later); a release from before it has no workflow to call, and the status would stop
being set. Keep `review-gate/caller.yml` on the newest release that changed the gate.
This repository's own pull requests take a change to the gate at the first comment after it merges
(above, "The foundation's own pull requests"), with no pin.

## Taking it out

- **One hub:** remove any branch-protection requirement on `independent-review` first (or every
  pull request waits forever for a status nothing sets), then delete the hub's
  `.github/workflows/review-gate.yml`. Statuses already posted stay; they are harmless.
- **This repository's own pull requests:** remove the requirement on `independent-review` from its
  "main: independent review" ruleset first (the owner's setting), then delete
  `.github/workflows/review-gate-self.yml`. The hubs are not affected: they call a release tag.
- **Reverting it here** does not stop hubs that pinned a release: the tag still names a commit
  that has the workflow. Take it out hub by hub as above. A reverted release's tag also stays, so
  the next release takes the next version number, never the reverted one again.
